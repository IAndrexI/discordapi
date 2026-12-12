import React, { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { matrix } from '../services/matrix';
import { mediaPrefs } from '../services/mediaPrefs';

interface LinkPreviewData {
  url: string;
  domain: string;
  title: string;
  description: string;
  image: string;
  screenshot: string;
  favicon: string;
}

const previewCache = new Map<string, LinkPreviewData>();

const DIRECT_MEDIA_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg|mp4|webm|mov|mp3|wav|ogg|m4a)(\?.*)?$/i;

export function extractUrlsFromText(text: string): string[] {
  if (!text) return [];
  const matches = text.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/g) || [];
  const unique: string[] = [];
  for (const raw of matches) {
    const clean = raw.replace(/[.,!?;:)\]]+$/, '');
    if (!clean || DIRECT_MEDIA_EXT_RE.test(clean)) continue;
    if (!unique.includes(clean)) {
      unique.push(clean);
      if (unique.length >= 2) break;
    }
  }
  return unique;
}

export const LinkPreviewCard: React.FC<{ url: string }> = ({ url }) => {
  const [data, setData] = useState<LinkPreviewData | null>(() => previewCache.get(url) || null);
  const [imgFailed, setImgFailed] = useState(false);
  const [enabled, setEnabled] = useState(() => mediaPrefs.getPrefs().linkPreviews);

  useEffect(() => {
    return mediaPrefs.subscribe((p) => setEnabled(p.linkPreviews));
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (previewCache.has(url)) {
      setData(previewCache.get(url)!);
      return;
    }
    const baseUrl = matrix.getCustomServerUrl().replace(/\/$/, '');
    fetch(`${baseUrl}/api/link-preview?url=${encodeURIComponent(url)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json: LinkPreviewData | null) => {
        if (cancelled || !json || !json.domain) return;
        previewCache.set(url, json);
        setData(json);
      })
      .catch(() => {
        // Ignore preview fetch errors
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (!enabled || !data) return null;

  const previewImg = data.image || data.screenshot;

  return (
    <div className="mt-1.5 max-w-md rounded-md border-l-4 border-[var(--discord-blurple)] bg-[var(--bg-card)] border border-white/[0.08] p-3 shadow-sm">
      <div className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] mb-1">
        {data.favicon && (
          <img
            src={data.favicon}
            alt=""
            className="w-3.5 h-3.5 rounded-sm flex-shrink-0"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).style.display = 'none';
            }}
          />
        )}
        <span className="truncate font-medium">{data.domain}</span>
        <ExternalLink className="w-3 h-3 ml-auto flex-shrink-0 opacity-70" />
      </div>
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        className="block text-sm font-semibold text-[#00a8fc] hover:underline line-clamp-2 break-words"
      >
        {data.title || data.domain}
      </a>
      {data.description && (
        <p className="mt-1 text-xs text-[var(--text-normal)] line-clamp-2 break-words">
          {data.description}
        </p>
      )}
      {previewImg && !imgFailed && (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="block mt-2 rounded overflow-hidden border border-[var(--border-subtle)] bg-black/20"
        >
          <img
            src={previewImg}
            alt={data.title || data.domain}
            loading="lazy"
            onError={() => setImgFailed(true)}
            className="w-full max-h-[200px] object-cover hover:opacity-95 transition-opacity"
          />
        </a>
      )}
    </div>
  );
};
