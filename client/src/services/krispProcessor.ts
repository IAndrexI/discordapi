import type { NoiseSuppressionMode } from './discordSettingsSync';

export type VoiceIsolationLevel = 'balanced' | 'voice-only' | 'studio-max';

export interface KrispStats {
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
  neuralEngineActive?: boolean;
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
 * Inline AudioWorklet source for real-time 128-tap NLMS Acoustic Echo Cancellation (AEC).
 * Input 0: Microphone signal
 * Input 1: System Speaker Reference (WASAPI / display loopback)
 * Subtracts speaker bleed sample-by-sample with a Double-Talk Detector so near-end human voice is preserved.
 */
const AEC_WORKLET_CODE = `
class KrispAecWorklet extends AudioWorkletProcessor {
  constructor() {
    super();
    this.taps = 128;
    this.weights = new Float32Array(this.taps);
    this.refHistory = new Float32Array(this.taps);
    this.head = 0;
    this.enabled = true;
    this.mu = 0.25;
    this.port.onmessage = (e) => {
      if (e.data && typeof e.data.enabled === 'boolean') this.enabled = e.data.enabled;
      if (e.data && typeof e.data.mu === 'number') this.mu = e.data.mu;
      if (e.data && e.data.reset) {
        this.weights.fill(0);
        this.refHistory.fill(0);
      }
    };
  }
  process(inputs, outputs) {
    const micIn = inputs[0] && inputs[0][0];
    const refIn = inputs[1] && inputs[1][0];
    const out = outputs[0] && outputs[0][0];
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
    let head = this.head;
    const eps = 1e-5;
    const mu = this.mu;

    for (let i = 0; i < micIn.length; i++) {
      const micSample = micIn[i];
      const refSample = refIn[i] || 0;
      head = (head + 1) % N;
      h[head] = refSample;

      let predictedEcho = 0;
      let refPower = eps;
      for (let k = 0; k < N; k++) {
        const idx = (head - k + N) % N;
        const xk = h[idx];
        predictedEcho += w[k] * xk;
        refPower += xk * xk;
      }

      const err = micSample - predictedEcho;
      out[i] = err;

      // Double-Talk Detector: adapt filter weights primarily when speaker audio is active and not drowned by loud near-end voice
      if (refPower > 0.0002 && Math.abs(micSample) < Math.sqrt(refPower) * 2.4) {
        const step = (mu * err) / refPower;
        for (let k = 0; k < N; k++) {
          const idx = (head - k + N) % N;
          w[k] = Math.max(-2.0, Math.min(2.0, w[k] + step * h[idx]));
        }
      }
    }
    this.head = head;
    return true;
  }
}
registerProcessor('krisp-aec-worklet', KrispAecWorklet);
`;

/**
 * Real-time Web Audio DSP noise suppression & Acoustic Echo Cancellation processor ("Krisp" / "Standard" / "Off").
 * Applies:
 *   1. Real-time 128-tap NLMS System Speaker Echo Canceller (AudioWorklet) subtracting speaker loopback from mic
 *   2. Sub-bass & rumble High-Pass filter (120 Hz in Krisp, 80 Hz in Standard)
 *   3. Ultrasonic hiss Low-Pass filter (7.2 kHz in Krisp, 12 kHz in Standard)
 *   4. Vocal presence EQ (+2.5 dB @ 2.8 kHz in Krisp)
 *   5. Spectral Voice-Formant Classifier (250Hz–3.4kHz) + Speaker-Mic Spectral Cross-Correlation Gate
 *   6. Dynamics Compressor for consistent speech levels
 */
export class KrispAudioProcessor {
  private ctx: AudioContext;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private refSourceNode: MediaStreamAudioSourceNode | null = null;
  private aecNode: AudioWorkletNode | null = null;
  private inputBus: GainNode;
  private refAnalyser: AnalyserNode;
  private highPass: BiquadFilterNode;
  private lowPass: BiquadFilterNode;
  private presenceEq: BiquadFilterNode;
  private preAnalyser: AnalyserNode;
  private gateGain: GainNode;
  private compressor: DynamicsCompressorNode;
  private postAnalyser: AnalyserNode;
  private destination: MediaStreamAudioDestinationNode;

  private mode: NoiseSuppressionMode = 'krisp';
  private isolationLevel: VoiceIsolationLevel = 'voice-only';
  private thresholdDb: number = -36;
  private adaptiveFloorDb: number = -62;
  private gateOpen: boolean = false;
  private lastAboveThresholdAt: number = 0;
  private holdMs: number = 220;
  private processTimer: number | null = null;
  private preBuf: Float32Array<ArrayBuffer>;
  private postBuf: Float32Array<ArrayBuffer>;
  private refBuf: Float32Array<ArrayBuffer>;
  private micFreqBuf: Uint8Array<ArrayBuffer>;
  private refFreqBuf: Uint8Array<ArrayBuffer>;
  private speakerCancellationActive: boolean = false;

  private stats: KrispStats = {
    inputDb: MIN_DB,
    outputDb: MIN_DB,
    reductionDb: 0,
    gateOpen: false,
    mode: 'krisp',
    thresholdDb: -36,
    speakerRefDb: MIN_DB,
    speakerCancellationActive: false,
    echoCancelledDb: 0,
    voiceConfidence: 0,
    cancellingSpeakerBleed: false,
    isolationLevel: 'voice-only',
  };

  constructor(
    ctx: AudioContext,
    initialMode: NoiseSuppressionMode = 'krisp',
    initialThresholdDb = -36,
    initialIsolation: VoiceIsolationLevel = 'voice-only'
  ) {
    this.ctx = ctx;
    this.mode = initialMode;
    this.isolationLevel = initialIsolation;
    this.thresholdDb = Math.max(-60, Math.min(-18, initialThresholdDb));

    this.inputBus = ctx.createGain();
    this.inputBus.gain.value = 1;

    this.refAnalyser = ctx.createAnalyser();
    this.refAnalyser.fftSize = 256;
    this.refBuf = new Float32Array(new ArrayBuffer(this.refAnalyser.fftSize * 4));
    this.refFreqBuf = new Uint8Array(new ArrayBuffer(this.refAnalyser.frequencyBinCount));

    this.highPass = ctx.createBiquadFilter();
    this.highPass.type = 'highpass';

    this.lowPass = ctx.createBiquadFilter();
    this.lowPass.type = 'lowpass';

    this.presenceEq = ctx.createBiquadFilter();
    this.presenceEq.type = 'peaking';
    this.presenceEq.frequency.value = 2800;
    this.presenceEq.Q.value = 1.1;

    this.preAnalyser = ctx.createAnalyser();
    this.preAnalyser.fftSize = 256;
    this.preBuf = new Float32Array(new ArrayBuffer(this.preAnalyser.fftSize * 4));
    this.micFreqBuf = new Uint8Array(new ArrayBuffer(this.preAnalyser.frequencyBinCount));

    this.gateGain = ctx.createGain();
    this.gateGain.gain.value = 1;

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -20;
    this.compressor.knee.value = 18;
    this.compressor.ratio.value = 3.5;
    this.compressor.attack.value = 0.005;
    this.compressor.release.value = 0.15;

    this.postAnalyser = ctx.createAnalyser();
    this.postAnalyser.fftSize = 256;
    this.postBuf = new Float32Array(new ArrayBuffer(this.postAnalyser.fftSize * 4));

    this.destination = ctx.createMediaStreamDestination();

    // Wire base DSP chain (inputBus -> highPass -> lowPass -> presenceEq -> preAnalyser -> gateGain -> compressor -> postAnalyser -> destination)
    this.inputBus.connect(this.highPass);
    this.highPass.connect(this.lowPass);
    this.lowPass.connect(this.presenceEq);
    this.presenceEq.connect(this.preAnalyser);
    this.preAnalyser.connect(this.gateGain);
    this.gateGain.connect(this.compressor);
    this.compressor.connect(this.postAnalyser);
    this.postAnalyser.connect(this.destination);

    this.applyModeParams();
    this.startGateLoop();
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
      const aec = new AudioWorkletNode(this.ctx, 'krisp-aec-worklet', {
        numberOfInputs: 2,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      this.aecNode = aec;

      // Splice AEC worklet in front of highPass
      try {
        this.inputBus.disconnect(this.highPass);
      } catch {
        // Ignore
      }
      this.inputBus.connect(aec, 0, 0);
      aec.connect(this.highPass, 0, 0);

      if (this.refSourceNode) {
        this.refSourceNode.connect(aec, 0, 1);
      }
      this.syncAecParams();
    } catch {
      // Fallback gracefully to spectral speaker cancellation without worklet
    }
  }

  private syncAecParams(): void {
    if (!this.aecNode) return;
    const mu =
      this.isolationLevel === 'studio-max'
        ? 0.35
        : this.isolationLevel === 'voice-only'
          ? 0.25
          : 0.16;
    this.aecNode.port.postMessage({
      enabled: this.mode === 'krisp' && this.speakerCancellationActive,
      mu,
    });
  }

  private denoiseEngine: { setEnabled(enabled: boolean): void; destroy(): Promise<void> } | null = null;
  private neuralEngineActive = false;
  private sileroVad: { destroy(): Promise<void> | void; pause(): Promise<void> | void; start(): Promise<void> | void } | null = null;
  private sileroVadActive = false;
  private sileroSpeechDetected = false;
  private sileroLastSpeechAt = 0;
  private attachSeq = 0;

  private async initSileroVad(stream: MediaStream, seq: number): Promise<void> {
    if (!stream || stream.getAudioTracks().length === 0) return;
    try {
      const vadMod = await import('@ricky0123/vad-web');
      if (seq !== this.attachSeq) return;
      const vad = await vadMod.MicVAD.new({
        getStream: async () => stream.clone(),
        pauseStream: async (s: MediaStream) => {
          s.getTracks().forEach(t => t.stop());
        },
        resumeStream: async () => stream.clone(),
        positiveSpeechThreshold: 0.65,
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
    } catch {
      this.sileroVadActive = false;
    }
  }

  private async initDeepFilterNet(stream: MediaStream, seq: number): Promise<void> {
    const audioTrack = stream.getAudioTracks()[0];
    if (!audioTrack || this.ctx.state === 'closed') return;
    try {
      const mod = await import('denoise-voice-clarity');
      if (seq !== this.attachSeq) return;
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
        enabled: this.mode === 'krisp',
        attenuationLimitDb,
        presenceGainDb,
      });
      await engine.init(audioTrack, this.ctx);
      if (seq !== this.attachSeq) {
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
        this.denoiseEngine = engine;
        this.neuralEngineActive = this.mode === 'krisp';
        this.sourceNode = this.ctx.createMediaStreamSource(cleanedStream);
        this.sourceNode.connect(this.inputBus);
      } else {
        void engine.destroy();
      }
    } catch {
      // Gracefully continue with DSP + NLMS AEC if WASM fails to load
      this.neuralEngineActive = false;
    }
  }

  public attachInputStream(stream: MediaStream): void {
    this.detachInputStream();
    if (!stream || stream.getAudioTracks().length === 0) return;
    const seq = ++this.attachSeq;
    // Immediately attach raw stream for zero startup latency
    this.sourceNode = this.ctx.createMediaStreamSource(stream);
    this.sourceNode.connect(this.inputBus);
    // Lazily upgrade input stream through DeepFilterNet 3 (WASM) + Silero VAD (Neural Voice Detector)
    void this.initDeepFilterNet(stream, seq);
    void this.initSileroVad(stream, seq);
  }

  public detachInputStream(): void {
    this.attachSeq += 1;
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
    if (this.denoiseEngine) {
      const prev = this.denoiseEngine;
      this.denoiseEngine = null;
      this.neuralEngineActive = false;
      void prev.destroy().catch(() => {});
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // Ignore disconnect errors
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
    this.applyModeParams();
    this.syncAecParams();
  }

  public getProcessedStream(): MediaStream {
    return this.destination.stream;
  }

  public getOutputNode(): AudioNode {
    return this.postAnalyser;
  }

  public setMode(mode: NoiseSuppressionMode): void {
    this.mode = mode;
    this.applyModeParams();
    this.syncAecParams();
    if (this.denoiseEngine) {
      try {
        this.denoiseEngine.setEnabled(mode === 'krisp');
        this.neuralEngineActive = mode === 'krisp';
      } catch {
        // Ignore
      }
    }
  }

  public setThresholdDb(db: number): void {
    this.thresholdDb = Math.max(-60, Math.min(-18, Math.round(db)));
    this.stats.thresholdDb = this.thresholdDb;
  }

  public getStats(): KrispStats {
    return { ...this.stats };
  }

  private applyModeParams(): void {
    const now = this.ctx.currentTime;
    if (this.mode === 'krisp') {
      // Transparent studio curve: gentle 70Hz rumble cut, FULL 20kHz bandwidth (no telephone muffling!)
      // DeepFilterNet 3 WASM handles all transient/background noise suppression cleanly.
      this.highPass.frequency.setTargetAtTime(70, now, 0.02);
      this.lowPass.frequency.setTargetAtTime(20000, now, 0.02);
      this.presenceEq.gain.setTargetAtTime(0, now, 0.02);
      this.compressor.ratio.setTargetAtTime(1.6, now, 0.02);
    } else if (this.mode === 'standard') {
      this.highPass.frequency.setTargetAtTime(75, now, 0.02);
      this.lowPass.frequency.setTargetAtTime(18000, now, 0.02);
      this.presenceEq.gain.setTargetAtTime(0, now, 0.02);
      this.compressor.ratio.setTargetAtTime(1.5, now, 0.02);
    } else {
      // 'none' — transparent bypass
      this.highPass.frequency.setTargetAtTime(10, now, 0.02);
      this.lowPass.frequency.setTargetAtTime(22000, now, 0.02);
      this.presenceEq.gain.setTargetAtTime(0, now, 0.02);
      this.compressor.ratio.setTargetAtTime(1, now, 0.02);
      this.gateGain.gain.setTargetAtTime(1.0, now, 0.01);
      this.gateOpen = true;
    }
    this.stats.mode = this.mode;
    this.stats.thresholdDb = this.thresholdDb;
    this.stats.isolationLevel = this.isolationLevel;
  }

  private computeVoiceConfidence(freqBins: Uint8Array): number {
    // Bin spacing ~ sampleRate / 256 (~187.5 Hz at 48kHz)
    // Vocal formant band: bins 1..18 (~190 Hz – 3.4 kHz)
    // Non-voice highs/clicks/hiss: bins 24..90 (~4.5 kHz – 16.8 kHz)
    let vocalEnergy = 0;
    let totalEnergy = 1;
    for (let i = 0; i < freqBins.length; i += 1) {
      const val = freqBins[i];
      totalEnergy += val;
      if (i >= 1 && i <= 18) vocalEnergy += val;
    }
    const ratio = vocalEnergy / totalEnergy;
    return Math.max(0, Math.min(100, Math.round(ratio * 145)));
  }

  private computeSpectralCorrelation(a: Uint8Array, b: Uint8Array): number {
    let dot = 0;
    let magA = 0;
    let magB = 0;
    const len = Math.min(a.length, b.length, 48);
    for (let i = 1; i < len; i += 1) {
      dot += a[i] * b[i];
      magA += a[i] * a[i];
      magB += b[i] * b[i];
    }
    if (magA < 100 || magB < 100) return 0;
    return dot / (Math.sqrt(magA) * Math.sqrt(magB));
  }

  private startGateLoop(): void {
    if (this.processTimer !== null) return;
    this.processTimer = window.setInterval(() => {
      if (this.ctx.state === 'closed') {
        this.destroy();
        return;
      }
      this.preAnalyser.getFloatTimeDomainData(this.preBuf);
      this.postAnalyser.getFloatTimeDomainData(this.postBuf);
      this.preAnalyser.getByteFrequencyData(this.micFreqBuf);

      const inputDb = rmsToDb(this.preBuf);
      const outputDb = rmsToDb(this.postBuf);
      const voiceConfidence = this.computeVoiceConfidence(this.micFreqBuf);

      let speakerRefDb = MIN_DB;
      let speakerCorrelation = 0;
      if (this.speakerCancellationActive && this.refSourceNode) {
        this.refAnalyser.getFloatTimeDomainData(this.refBuf);
        this.refAnalyser.getByteFrequencyData(this.refFreqBuf);
        speakerRefDb = rmsToDb(this.refBuf);
        if (speakerRefDb > -58) {
          speakerCorrelation = this.computeSpectralCorrelation(this.micFreqBuf, this.refFreqBuf);
        }
      }

      const nowMs = performance.now();
      const nowAudio = this.ctx.currentTime;

      if (this.mode === 'none') {
        this.gateOpen = true;
        this.stats = {
          inputDb: Math.round(inputDb),
          outputDb: Math.round(outputDb),
          reductionDb: 0,
          gateOpen: true,
          mode: this.mode,
          thresholdDb: this.thresholdDb,
          speakerRefDb: Math.round(speakerRefDb),
          speakerCancellationActive: this.speakerCancellationActive,
          echoCancelledDb: 0,
          voiceConfidence,
          cancellingSpeakerBleed: false,
          isolationLevel: this.isolationLevel,
        };
        return;
      }

      // Track slow ambient noise floor when below threshold
      if (inputDb < this.thresholdDb) {
        this.adaptiveFloorDb = this.adaptiveFloorDb * 0.96 + inputDb * 0.04;
      }

      let effectiveThreshold =
        this.mode === 'krisp'
          ? Math.max(this.thresholdDb, this.adaptiveFloorDb + 7)
          : this.thresholdDb - 6;

      // Dynamic speaker bleed rejection: raise gate threshold when system speakers are loud and correlated with mic
      let cancellingSpeakerBleed = false;
      const corrCutoff =
        this.isolationLevel === 'studio-max' ? 0.42 : this.isolationLevel === 'voice-only' ? 0.52 : 0.65;
      if (this.mode === 'krisp' && this.speakerCancellationActive && speakerRefDb > -52) {
        const speakerBoost = Math.max(0, (speakerRefDb + 52) * 0.42);
        effectiveThreshold = Math.min(-14, effectiveThreshold + speakerBoost);
        if (speakerCorrelation >= corrCutoff && inputDb < speakerRefDb + 8) {
          cancellingSpeakerBleed = true;
        }
      }

      // A1: DeepFilterNet 3 + Silero VAD Neural Speech Gate
      // DeepFilterNet 3 cleans speech at full 48kHz while Silero VAD mutes non-speech (keyboard/mouse clicks, snaps)
      if (this.mode === 'krisp' && (this.neuralEngineActive || this.sileroVadActive)) {
        if (cancellingSpeakerBleed) {
          this.gateOpen = false;
          this.gateGain.gain.setTargetAtTime(0.002, nowAudio, 0.015);
        } else if (this.sileroVadActive) {
          const speechActive =
            this.sileroSpeechDetected || nowMs - this.sileroLastSpeechAt < 280;
          this.gateOpen = speechActive;
          this.gateGain.gain.setTargetAtTime(
            speechActive ? 1.0 : 0.0005, // -66 dB dead-silent on keyboard/mouse clicks when not speaking!
            nowAudio,
            speechActive ? 0.004 : 0.045
          );
        } else {
          this.gateOpen = inputDb >= this.thresholdDb - 8;
          this.gateGain.gain.setTargetAtTime(1.0, nowAudio, 0.01);
        }
      } else {
        // Fallback gentle DSP gate only when neural engine isn't active
        const looksLikeHumanVoice = this.mode !== 'krisp' || voiceConfidence >= 18;
        if (!cancellingSpeakerBleed && inputDb >= effectiveThreshold && looksLikeHumanVoice) {
          this.lastAboveThresholdAt = nowMs;
          if (!this.gateOpen) {
            this.gateOpen = true;
            this.gateGain.gain.setTargetAtTime(1.0, nowAudio, 0.008);
          }
        } else if (cancellingSpeakerBleed || nowMs - this.lastAboveThresholdAt > this.holdMs) {
          if (this.gateOpen) {
            this.gateOpen = false;
            const closedGain = cancellingSpeakerBleed ? 0.02 : 0.08;
            this.gateGain.gain.setTargetAtTime(closedGain, nowAudio, 0.05);
          }
        }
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
        gateOpen: this.gateOpen,
        mode: this.mode,
        thresholdDb: this.thresholdDb,
        speakerRefDb: Math.round(speakerRefDb),
        speakerCancellationActive: this.speakerCancellationActive,
        echoCancelledDb,
        voiceConfidence,
        cancellingSpeakerBleed,
        isolationLevel: this.isolationLevel,
        neuralEngineActive: this.neuralEngineActive,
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
      this.highPass.disconnect();
      this.lowPass.disconnect();
      this.presenceEq.disconnect();
      this.preAnalyser.disconnect();
      this.gateGain.disconnect();
      this.compressor.disconnect();
      this.postAnalyser.disconnect();
      this.destination.disconnect();
    } catch {
      // Ignore cleanup errors
    }
  }
}
