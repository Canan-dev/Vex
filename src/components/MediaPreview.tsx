import { useEffect, useMemo, useState } from 'react';
import { Maximize2, X } from 'lucide-react';

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg|avif|ico)$/i;

export function isImageFile(name: string, mimeType?: string): boolean {
  if (mimeType && mimeType.toLowerCase().startsWith('image/')) return true;
  return IMAGE_EXT_RE.test(name);
}

interface MediaPreviewProps {
  bytes: Uint8Array;
  name: string;
  mimeType: string;
}

export function MediaPreview({ bytes, name, mimeType }: MediaPreviewProps) {
  const [expanded, setExpanded] = useState(false);

  const objectUrl = useMemo(() => {
    if (!isImageFile(name, mimeType)) return null;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const type =
      mimeType && mimeType.startsWith('image/') ? mimeType : guessImageMime(name);
    return URL.createObjectURL(new Blob([copy], { type }));
  }, [bytes, name, mimeType]);

  useEffect(() => {
    if (!objectUrl) return;
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [objectUrl]);

  if (!objectUrl) return null;

  return (
    <>
      <div className="media-preview-wrap">
        <button
          type="button"
          className="media-preview-btn"
          onClick={() => setExpanded(true)}
          aria-label={`View ${name} full size`}
          title="Tap to expand"
        >
          <img src={objectUrl} alt={name} className="media-preview-img" />
          <span className="media-preview-expand" aria-hidden="true">
            <Maximize2 size={14} />
          </span>
        </button>
      </div>

      {expanded && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={name}
          onClick={() => setExpanded(false)}
        >
          <button
            type="button"
            className="glass-icon-btn lightbox-close"
            onClick={() => setExpanded(false)}
            aria-label="Close preview"
          >
            <X size={20} />
          </button>
          <img
            src={objectUrl}
            alt={name}
            className="lightbox-img"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </>
  );
}

function guessImageMime(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.avif')) return 'image/avif';
  return 'image/png';
}
