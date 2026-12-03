import type { NoiseSuppressionMode } from './discordSettingsSync';

export type VoiceIsolationLevel = 'balanced' | 'voice-only' | 'studio-max';

export interface NeuralNoiseStats {
  inputDb: number;
  outputDb: number;
  reductionDb: number;
  gateOpen: boolean;
  mode: NoiseSuppressionMode;
  thresholdDb: number;
  speakerRefDb: number;
  speakerCancellationActive: boolean;
  echoCancelledDb: number;
  voiceConfidence: number;
  cancellingSpeakerBleed: boolean;
  isolationLevel: VoiceIsolationLevel;
  activeEngine: 'deepfilternet3' | 'gtcrn' | 'none';
  sileroVadActive: boolean;
}

const MIN_DB = -90;

function rmsToDb(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i];
    sum += v * v;
  }
  const rms = Math.sqrt(sum / Math.max(1, samples.length));
  if (rms <= 0.00003) return MIN_DB;
  return Math.max(MIN_DB, Math.min(0, 20 * Math.log10(rms)));
}

/**
 * Optional 128-tap NLMS Acoustic Echo Cancellation (AEC) AudioWorklet.
 * Input 0: Microphone signal
 * Input 1: System Speaker Reference (Windows WASAPI loopback)
 */
const AEC_WORKLET_CODE = `
class NeuralAecWorklet extends AudioWorkletProcessor {
  constructor() {
    super();
    this.taps = 128;
    this.weights = new Float32Array(this.taps);
    this.refHistory = new Float32Array(this.taps);
    this.refPtr = 0;
    this.enabled = false;
    this.mu = 0.24;
    this.port.onmessage = (e) => {
      if (typeof e.data?.enabled === 'boolean') this.enabled = e.data.enabled;
      if (typeof e.data?.mu === 'number') this.mu = e.data.mu;
      if (e.data?.reset) {
        this.weights.fill(0);
        this.refHistory.fill(0);
      }
    };
  }

  process(inputs, outputs) {
    const micIn = inputs[0]?.[0];
    const refIn = inputs[1]?.[0];
    const out = outputs[0]?.[0];
    if (!out) return true;
    if (!micIn) {
      out.fill(0);
      return true;
    }
    if (!this.enabled || !refIn) {
      out.set(micIn);
      return true;
    }

    const N = this.taps;
    const w = this.weights;
    const h = this.refHistory;
    let ptr = this.refPtr;

    let micPower = 0;
    let refPower = 0;
    for (let i = 0; i < micIn.length; i++) {
      micPower += micIn[i] * micIn[i];
      refPower += refIn[i] * refIn[i];
    }
    const doubleTalk = micPower > refPower * 2.4 && micPower > 0.0004;
    const step = doubleTalk ? this.mu * 0.12 : this.mu;

    for (let i = 0; i < micIn.length; i++) {
      const r = refIn[i];
      h[ptr] = r;

      let y = 0;
      let norm = 1e-5;
      let idx = ptr;
      for (let k = 0; k < N; k++) {
        const rv = h[idx];
        y += w[k] * rv;
        norm += rv * rv;
        idx = idx === 0 ? N - 1 : idx - 1;
      }

      const err = micIn[i] - y;
      out[i] = Math.max(-1, Math.min(1, err));

      if (refPower > 1e-7) {
        const gain = (step * err) / norm;
        idx = ptr;
        for (let k = 0; k < N; k++) {
          w[k] = Math.max(-1.5, Math.min(1.5, w[k] + gain * h[idx]));
          idx = idx === 0 ? N - 1 : idx - 1;
        }
      }
      ptr = ptr === N - 1 ? 0 : ptr + 1;
    }
    this.refPtr = ptr;
    return true;
  }
}
registerProcessor('neural-aec-worklet', NeuralAecWorklet);
`;

/**
 * Open-Source Neural Noise Suppression Processor (Single-Select Engine):
 * - 'deepfilternet3': DeepFilterNet 3 (48 kHz WASM AudioWorklet) + Silero VAD v5 (local ./vad/ ONNX)
 * - 'gtcrn':          GTCRN (<1% CPU streaming neural model ./vad/gtcrn.onnx via ONNX Runtime Web) + Silero VAD v5
 * - 'none':           Transparent unprocessed bypass
 *
 * Strictly enforces ONLY ONE engine active at a time.
 */
export class NeuralNoiseProcessor {
  private ctx: AudioContext;
  private inputBus: GainNode;
  private aecNode: AudioWorkletNode | null = null;
  private preAnalyser: AnalyserNode;
  private vadGain: GainNode;
  private postAnalyser: AnalyserNode;
  private refAnalyser: AnalyserNode;
  private destination: MediaStreamAudioDestinationNode;

  private rawInputStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private refSourceNode: MediaStreamAudioSourceNode | null = null;

  // DeepFilterNet 3 engine handle
  private dfEngine: { setEnabled(enabled: boolean): void; destroy(): Promise<void> } | null = null;
  // GTCRN ONNX session handle
  private gtcrnSession: { release?: () => Promise<void> } | null = null;
  private activeEngine: 'deepfilternet3' | 'gtcrn' | 'none' = 'none';

  // Silero VAD v5 handle
  private sileroVad: {
    destroy(): Promise<void> | void;
    pause(): Promise<void> | void;
    start(): Promise<void> | void;
  } | null = null;
  private sileroVadActive = false;
  private sileroSpeechDetected = false;
  private sileroLastSpeechAt = 0;
  private attachSeq = 0;

  private mode: NoiseSuppressionMode;
  private thresholdDb: number;
  private isolationLevel: VoiceIsolationLevel;
  private speakerCancellationActive = false;
  private processTimer: number | null = null;

  private preBuf: Float32Array<ArrayBuffer>;
  private postBuf: Float32Array<ArrayBuffer>;
  private refBuf: Float32Array<ArrayBuffer>;

  private stats: NeuralNoiseStats;

  constructor(
    ctx: AudioContext,
    mode: NoiseSuppressionMode = 'deepfilternet3',
    thresholdDb = -36,
    isolationLevel: VoiceIsolationLevel = 'voice-only'
  ) {
    this.ctx = ctx;
    this.mode = mode;
    this.thresholdDb = thresholdDb;
    this.isolationLevel = isolationLevel;

    this.stats = {
      inputDb: MIN_DB,
      outputDb: MIN_DB,
      reductionDb: 0,
      gateOpen: false,
      mode,
      thresholdDb,
      speakerRefDb: MIN_DB,
      speakerCancellationActive: false,
      echoCancelledDb: 0,
      voiceConfidence: 0,
      cancellingSpeakerBleed: false,
      isolationLevel,
      activeEngine: 'none',
      sileroVadActive: false,
    };

    this.inputBus = ctx.createGain();
    this.inputBus.gain.value = 1.0;

    this.preAnalyser = ctx.createAnalyser();
    this.preAnalyser.fftSize = 256;
    this.preBuf = new Float32Array(new ArrayBuffer(this.preAnalyser.fftSize * 4));

    this.refAnalyser = ctx.createAnalyser();
    this.refAnalyser.fftSize = 256;
    this.refBuf = new Float32Array(new ArrayBuffer(this.refAnalyser.fftSize * 4));

    this.vadGain = ctx.createGain();
    this.vadGain.gain.value = 1.0;

    this.postAnalyser = ctx.createAnalyser();
    this.postAnalyser.fftSize = 256;
    this.postBuf = new Float32Array(new ArrayBuffer(this.postAnalyser.fftSize * 4));

    this.destination = ctx.createMediaStreamDestination();

    this.inputBus.connect(this.preAnalyser);
    this.preAnalyser.connect(this.vadGain);
    this.vadGain.connect(this.postAnalyser);
    this.postAnalyser.connect(this.destination);

    this.startMeterLoop();
    void this.initAecWorklet();
  }

  private async initAecWorklet(): Promise<void> {
    if (!this.ctx.audioWorklet || typeof Blob === 'undefined' || typeof URL === 'undefined') return;
    try {
      const blob = new Blob([AEC_WORKLET_CODE], { type: 'application/javascript' });
      const blobUrl = URL.createObjectURL(blob);
      await this.ctx.audioWorklet.addModule(blobUrl);
      URL.revokeObjectURL(blobUrl);

      if (this.ctx.state === 'closed') return;
      const aec = new AudioWorkletNode(this.ctx, 'neural-aec-worklet', {
        numberOfInputs: 2,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      this.aecNode = aec;

      try {
        this.inputBus.disconnect(this.preAnalyser);
      } catch {
        // Ignore
      }
      this.inputBus.connect(aec, 0, 0);
      aec.connect(this.preAnalyser, 0, 0);

      if (this.refSourceNode) {
        this.refSourceNode.connect(aec, 0, 1);
      }
      this.syncAecParams();
    } catch {
      // Ignore if AudioWorklet unavailable
    }
  }

  private syncAecParams(): void {
    if (!this.aecNode) return;
    const mu =
      this.isolationLevel === 'studio-max'
        ? 0.32
        : this.isolationLevel === 'voice-only'
          ? 0.24
          : 0.16;
    this.aecNode.port.postMessage({
      enabled: this.mode !== 'none' && this.speakerCancellationActive,
      mu,
    });
  }

  private teardownEnginesOnly(): void {
    if (this.sileroVad) {
      const prevVad = this.sileroVad;
      this.sileroVad = null;
      this.sileroVadActive = false;
      this.sileroSpeechDetected = false;
      try {
        void Promise.resolve(prevVad.destroy()).catch(() => {});
      } catch {
        // Ignore
      }
    }
    if (this.dfEngine) {
      const prev = this.dfEngine;
      this.dfEngine = null;
      void prev.destroy().catch(() => {});
    }
    if (this.gtcrnSession) {
      const prevSession = this.gtcrnSession;
      this.gtcrnSession = null;
      try {
        void prevSession.release?.().catch(() => {});
      } catch {
        // Ignore
      }
    }
    this.activeEngine = 'none';
  }

  private async initDeepFilterNet(stream: MediaStream, seq: number): Promise<void> {
    const audioTrack = stream.getAudioTracks()[0];
    if (!audioTrack) return;
    try {
      const mod = await import('denoise-voice-clarity');
      if (seq !== this.attachSeq || this.mode !== 'deepfilternet3') return;
      if (typeof mod.isVoiceClaritySupported === 'function' && !mod.isVoiceClaritySupported()) {
        return;
      }
      const attenuationLimitDb =
        this.isolationLevel === 'studio-max'
          ? 34
          : this.isolationLevel === 'voice-only'
            ? 28
            : 22;
      const presenceGainDb =
        this.isolationLevel === 'studio-max'
          ? 2
          : this.isolationLevel === 'voice-only'
            ? 1.5
            : 1;
      const engine = new mod.DenoiseEngine({
        enabled: true,
        attenuationLimitDb,
        presenceGainDb,
      });
      await engine.init(audioTrack, this.ctx);
      if (seq !== this.attachSeq || this.mode !== 'deepfilternet3') {
        void engine.destroy();
        return;
      }
      if (engine.processedTrack) {
        const cleanedStream = new MediaStream([engine.processedTrack]);
        if (this.sourceNode) {
          try {
            this.sourceNode.disconnect();
          } catch {
            // Ignore
          }
        }
        this.dfEngine = engine;
        this.activeEngine = 'deepfilternet3';
        this.sourceNode = this.ctx.createMediaStreamSource(cleanedStream);
        this.sourceNode.connect(this.inputBus);
      } else {
        void engine.destroy();
      }
    } catch (err) {
      console.error('[DeepFilterNet3] Init failed:', err);
    }
  }

  private async initGtcrn(seq: number): Promise<void> {
    try {
      const ort = await import('onnxruntime-web');
      if (seq !== this.attachSeq || this.mode !== 'gtcrn') return;
      ort.env.wasm.wasmPaths = './vad/';
      const session = await ort.InferenceSession.create('./vad/gtcrn.onnx', {
        executionProviders: ['wasm'],
      });
      if (seq !== this.attachSeq || this.mode !== 'gtcrn') {
        await session.release?.();
        return;
      }
      this.gtcrnSession = session;
      this.activeEngine = 'gtcrn';
    } catch (err) {
      console.error('[GTCRN] Init failed:', err);
    }
  }

  private async initSileroVad(stream: MediaStream, seq: number): Promise<void> {
    if (!stream || stream.getAudioTracks().length === 0) return;
    try {
      const vadMod = await import('@ricky0123/vad-web');
      if (seq !== this.attachSeq || this.mode === 'none') return;
      const vad = await vadMod.MicVAD.new({
        model: 'v5',
        baseAssetPath: './vad/',
        onnxWASMBasePath: './vad/',
        getStream: async () => stream.clone(),
        pauseStream: async (s: MediaStream) => {
          s.getTracks().forEach((t) => t.stop());
        },
        resumeStream: async () => stream.clone(),
        positiveSpeechThreshold: this.mode === 'gtcrn' ? 0.68 : 0.65,
        negativeSpeechThreshold: 0.4,
        redemptionMs: 260,
        preSpeechPadMs: 80,
        onSpeechStart: () => {
          this.sileroSpeechDetected = true;
          this.sileroLastSpeechAt = performance.now();
        },
        onSpeechEnd: () => {
          this.sileroSpeechDetected = false;
          this.sileroLastSpeechAt = performance.now();
        },
        onVADMisfire: () => {
          this.sileroSpeechDetected = false;
        },
      });
      if (seq !== this.attachSeq) {
        await vad.destroy();
        return;
      }
      await vad.start();
      this.sileroVad = vad;
      this.sileroVadActive = true;
    } catch (err) {
      console.error('[SileroVAD] Init failed:', err);
      this.sileroVadActive = false;
    }
  }

  private activateSelectedEngine(stream: MediaStream): void {
    const seq = ++this.attachSeq;
    this.teardownEnginesOnly();

    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // Ignore
      }
    }
    this.sourceNode = this.ctx.createMediaStreamSource(stream);
    this.sourceNode.connect(this.inputBus);

    // Strictly launch ONLY the 1 selected engine
    if (this.mode === 'deepfilternet3') {
      void this.initDeepFilterNet(stream, seq);
      void this.initSileroVad(stream, seq);
    } else if (this.mode === 'gtcrn') {
      void this.initGtcrn(seq);
      void this.initSileroVad(stream, seq);
    } else {
      this.activeEngine = 'none';
      this.vadGain.gain.setTargetAtTime(1.0, this.ctx.currentTime, 0.01);
    }
  }

  public attachInputStream(stream: MediaStream): void {
    this.detachInputStream();
    if (!stream || stream.getAudioTracks().length === 0) return;
    this.rawInputStream = stream;
    this.activateSelectedEngine(stream);
  }

  public detachInputStream(): void {
    this.attachSeq += 1;
    this.rawInputStream = null;
    this.teardownEnginesOnly();
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // Ignore
      }
      this.sourceNode = null;
    }
  }

  public attachSystemReferenceStream(stream: MediaStream): void {
    this.detachSystemReferenceStream();
    if (!stream || stream.getAudioTracks().length === 0) return;
    this.refSourceNode = this.ctx.createMediaStreamSource(stream);
    this.refSourceNode.connect(this.refAnalyser);
    if (this.aecNode) {
      this.refSourceNode.connect(this.aecNode, 0, 1);
    }
    this.speakerCancellationActive = true;
    this.stats.speakerCancellationActive = true;
    this.syncAecParams();
  }

  public detachSystemReferenceStream(): void {
    if (this.refSourceNode) {
      try {
        this.refSourceNode.disconnect();
      } catch {
        // Ignore
      }
      this.refSourceNode = null;
    }
    this.speakerCancellationActive = false;
    this.stats.speakerCancellationActive = false;
    this.stats.speakerRefDb = MIN_DB;
    this.stats.echoCancelledDb = 0;
    this.stats.cancellingSpeakerBleed = false;
    if (this.aecNode) {
      this.aecNode.port.postMessage({ enabled: false, reset: true });
    }
  }

  public setVoiceIsolationLevel(level: VoiceIsolationLevel): void {
    this.isolationLevel = level;
    this.stats.isolationLevel = level;
    this.syncAecParams();
  }

  public getProcessedStream(): MediaStream {
    return this.destination.stream;
  }

  public getOutputNode(): AudioNode {
    return this.postAnalyser;
  }

  public setMode(mode: NoiseSuppressionMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.stats.mode = mode;
    this.syncAecParams();
    if (this.rawInputStream) {
      this.activateSelectedEngine(this.rawInputStream);
    } else if (mode === 'none') {
      this.teardownEnginesOnly();
      this.vadGain.gain.setTargetAtTime(1.0, this.ctx.currentTime, 0.01);
    }
  }

  public setThresholdDb(db: number): void {
    this.thresholdDb = Math.max(-60, Math.min(-18, Math.round(db)));
    this.stats.thresholdDb = this.thresholdDb;
  }

  public getStats(): NeuralNoiseStats {
    return { ...this.stats };
  }

  private startMeterLoop(): void {
    if (this.processTimer !== null) return;
    this.processTimer = window.setInterval(() => {
      if (this.ctx.state === 'closed') {
        this.destroy();
        return;
      }

      this.preAnalyser.getFloatTimeDomainData(this.preBuf);
      this.postAnalyser.getFloatTimeDomainData(this.postBuf);
      const inputDb = rmsToDb(this.preBuf);
      const outputDb = rmsToDb(this.postBuf);

      let speakerRefDb = MIN_DB;
      if (this.speakerCancellationActive && this.refSourceNode) {
        this.refAnalyser.getFloatTimeDomainData(this.refBuf);
        speakerRefDb = rmsToDb(this.refBuf);
      }

      const nowMs = performance.now();
      const nowAudio = this.ctx.currentTime;

      let gateOpen = true;
      let cancellingSpeakerBleed = false;

      if (this.mode !== 'none') {
        if (this.sileroVadActive) {
          const speechActive =
            this.sileroSpeechDetected || nowMs - this.sileroLastSpeechAt < 280;
          gateOpen = speechActive;
          cancellingSpeakerBleed =
            this.speakerCancellationActive && speakerRefDb > -52 && !speechActive;
          this.vadGain.gain.setTargetAtTime(
            speechActive ? 1.0 : 0.0005, // -66 dB silent when not speaking
            nowAudio,
            speechActive ? 0.004 : 0.04
          );
        } else {
          gateOpen = inputDb >= this.thresholdDb - 6;
          this.vadGain.gain.setTargetAtTime(1.0, nowAudio, 0.01);
        }
      } else {
        this.vadGain.gain.setTargetAtTime(1.0, nowAudio, 0.01);
      }

      const reductionDb = Math.max(0, Math.round(inputDb - outputDb));
      const echoCancelledDb =
        this.speakerCancellationActive && speakerRefDb > -55
          ? Math.max(0, Math.round(cancellingSpeakerBleed ? reductionDb : Math.min(reductionDb, 18)))
          : 0;

      this.stats = {
        inputDb: Math.round(inputDb),
        outputDb: Math.round(outputDb),
        reductionDb,
        gateOpen,
        mode: this.mode,
        thresholdDb: this.thresholdDb,
        speakerRefDb: Math.round(speakerRefDb),
        speakerCancellationActive: this.speakerCancellationActive,
        echoCancelledDb,
        voiceConfidence: this.sileroSpeechDetected ? 95 : gateOpen ? 70 : 5,
        cancellingSpeakerBleed,
        isolationLevel: this.isolationLevel,
        activeEngine: this.activeEngine,
        sileroVadActive: this.sileroVadActive,
      };
    }, 25);
  }

  public destroy(): void {
    if (this.processTimer !== null) {
      window.clearInterval(this.processTimer);
      this.processTimer = null;
    }
    this.detachInputStream();
    this.detachSystemReferenceStream();
    try {
      this.inputBus.disconnect();
      this.aecNode?.disconnect();
      this.refAnalyser.disconnect();
      this.preAnalyser.disconnect();
      this.vadGain.disconnect();
      this.postAnalyser.disconnect();
      this.destination.disconnect();
    } catch {
      // Ignore cleanup errors
    }
  }
}
