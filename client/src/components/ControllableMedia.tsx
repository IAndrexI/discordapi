import React, { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Download, ExternalLink, Play, Pause } from 'lucide-react';

export const BlurrableImage: React.FC<{
  src: string;
  alt: string;
  blurByDefault: boolean;
  onOpenOriginal: () => void;
  onDownload: () => void;
}> = ({ src, alt, blurByDefault, onOpenOriginal, onDownload }) => {
  const [blurred, setBlurred] = useState(blurByDefault);

  useEffect(() => {
    setBlurred(blurByDefault);
  }, [blurByDefault]);

  return (
    <div className="mt-1.5 max-w-md rounded-md overflow-hidden border border-[var(--border-subtle)] inline-block relative group">
      <img
        src={src}
        alt={alt}
        onClick={() => {
          if (blurred) {
            setBlurred(false);
          } else {
            onOpenOriginal();
          }
        }}
        className={`max-h-[320px] rounded object-cover cursor-pointer transition-all duration-200 ${
          blurred ? 'blur-xl scale-105 brightness-75' : 'hover:opacity-95'
        }`}
      />
      {blurred && (
        <button
          type="button"
          onClick={() => setBlurred(false)}
          className="absolute inset-0 flex items-center justify-center bg-black/35 text-white text-xs font-bold gap-1.5 cursor-pointer"
        >
          <Eye className="w-4 h-4" />
          <span>Click to Reveal</span>
        </button>
      )}
      <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity bg-black/75 backdrop-blur-sm rounded-md p-1 border border-white/10 shadow-md">
        <button
          type="button"
          title={blurred ? 'Unblur image' : 'Blur image'}
          onClick={(e) => {
            e.stopPropagation();
            setBlurred((v) => !v);
          }}
          className="p-1 rounded text-white/85 hover:text-white hover:bg-white/15 transition-colors cursor-pointer"
        >
          {blurred ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
        </button>
        <button
          type="button"
          title="Download image"
          onClick={(e) => {
            e.stopPropagation();
            onDownload();
          }}
          className="flex items-center gap-1 px-2 py-1 rounded text-xs font-medium text-white hover:bg-white/15 transition-colors cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Download</span>
        </button>
        <button
          type="button"
          title="Open original"
          onClick={(e) => {
            e.stopPropagation();
            onOpenOriginal();
          }}
          className="p-1 rounded text-white/80 hover:text-white hover:bg-white/15 transition-colors cursor-pointer"
        >
          <ExternalLink className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

export const ControllableGif: React.FC<{
  src: string;
  alt?: string;
  isVideo?: boolean;
  autoPlayGifs: boolean;
  blurByDefault?: boolean;
}> = ({ src, alt = 'GIF', isVideo = false, autoPlayGifs, blurByDefault = false }) => {
  const [playing, setPlaying] = useState(autoPlayGifs);
  const [videoFailed, setVideoFailed] = useState(false);
  const [blurred, setBlurred] = useState(blurByDefault);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [frozenFrame, setFrozenFrame] = useState<string | null>(null);

  useEffect(() => {
    setBlurred(blurByDefault);
  }, [blurByDefault]);

  useEffect(() => {
    setVideoFailed(false);
  }, [src]);

  useEffect(() => {
    setPlaying(autoPlayGifs);
  }, [autoPlayGifs]);

  useEffect(() => {
    if (isVideo && videoRef.current) {
      if (playing) {
        void videoRef.current.play().catch(() => {});
      } else {
        videoRef.current.pause();
      }
    }
  }, [playing, isVideo]);

  useEffect(() => {
    if (isVideo || playing || frozenFrame) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth || 320;
        c.height = img.naturalHeight || 240;
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0);
          setFrozenFrame(c.toDataURL('image/png'));
        }
      } catch {
        // Ignore CORS canvas taint
      }
    };
    img.src = src;
  }, [src, isVideo, playing, frozenFrame]);

  const useVideoTag = isVideo && !videoFailed;

  return (
    <div
      onClick={() => {
        if (blurred) setBlurred(false);
        else setPlaying((p) => !p);
      }}
      className="mt-1.5 max-w-md rounded-md overflow-hidden border border-[var(--border-subtle)] bg-black relative inline-block cursor-pointer group"
      title={blurred ? 'Click to reveal' : playing ? 'Click to pause GIF' : 'Click to play GIF'}
    >
      {useVideoTag ? (
        <video
          ref={videoRef}
          src={src}
          autoPlay={playing}
          loop
          muted
          playsInline
          onError={() => setVideoFailed(true)}
          className={`w-full max-h-[340px] object-contain ${blurred ? 'blur-xl scale-105 brightness-75' : ''}`}
        />
      ) : (
        <img
          src={playing ? src : frozenFrame || src}
          alt={alt}
          className={`max-h-[320px] object-cover ${blurred ? 'blur-xl scale-105 brightness-75' : ''}`}
        />
      )}
      <div
        className={`absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 border border-white/15 text-[10px] font-bold text-white flex items-center gap-1 transition-opacity ${
          playing ? 'opacity-0 group-hover:opacity-100' : 'opacity-100'
        }`}
      >
        {playing ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
        <span>GIF</span>
      </div>
    </div>
  );
};
