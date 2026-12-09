import { useCallback, useRef, useState } from 'react';
import { api } from '@/envisix/lib/api';
import { useStore } from '@/envisix/state/store';

const IMAGE_TYPES = ['image/png', 'image/jpeg'];
const isDxf = (file: File) => /\.dxf$/i.test(file.name);

function replacedText(name: string, r: { kept: number; lost: number[]; added: number[] }) {
  const lost = r.lost.length ? ` Lost: shape ${r.lost.map((i) => i + 1).join(', ')}.` : '';
  const added = r.added.length ? ` New without operation: ${r.added.length}.` : '';
  return `${name}: drawing replaced, ${r.kept} object(s) kept.${lost}${added}`;
}

/** Reads a PNG/JPEG file as base64 (without the data: prefix). */
export function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file'));
    reader.readAsDataURL(file);
  });
}

/**
 * Load a logo from disk (button or drag & drop), the same action the chat uses for pasted images.
 * With `replaceArtworkId` the file replaces that drawing and its objects are kept.
 */
export function useImageOpen(options: { replaceArtworkId?: string | undefined } = {}) {
  const replace = options.replaceArtworkId;
  const { act, notify } = useStore();
  const input = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const open = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      const extra = replace ? { replaceArtworkId: replace } : {};
      if (isDxf(file)) {
        if (file.size > 10_000_000) {
          notify('error', 'The DXF file is larger than 10 MB.');
          return;
        }
        setLoading(true);
        try {
          const dxf = await file.text();
          const name =
            file.name
              .replace(/\.[^.]+$/, '')
              .trim()
              .slice(0, 100) || 'Drawing';
          const r = await act(
            () =>
              api.action<{ replaced?: { kept: number; lost: number[]; added: number[] } }>(
                'stage_engraving_artwork',
                { name, dxf, ...extra },
              ),
            replace ? undefined : `Opened ${name}`,
          );
          if (r?.replaced) notify('info', replacedText(name, r.replaced));
        } finally {
          setLoading(false);
        }
        return;
      }
      if (!IMAGE_TYPES.includes(file.type)) {
        notify('error', 'Choose a PNG or JPEG image, or a DXF drawing.');
        return;
      }
      if (file.size > 8_000_000) {
        notify('error', 'The image is larger than 8 MB.');
        return;
      }
      setLoading(true);
      try {
        const image = await readBase64(file);
        const name =
          file.name
            .replace(/\.[^.]+$/, '')
            .trim()
            .slice(0, 100) || 'Logo';
        const r = await act(
          () =>
            api.action<{ replaced?: { kept: number; lost: number[]; added: number[] } }>(
              'stage_engraving_artwork',
              { name, image, ...extra },
            ),
          replace ? undefined : `Traced ${name}`,
        );
        if (r?.replaced) notify('info', replacedText(name, r.replaced));
      } finally {
        setLoading(false);
      }
    },
    [act, notify, replace],
  );
  const element = (
    <input
      ref={input}
      type="file"
      accept={[...IMAGE_TYPES, '.dxf'].join(',')}
      hidden
      onChange={(e) => {
        void open(e.target.files?.[0]);
        e.target.value = '';
      }}
    />
  );
  const dropProps = {
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes('Files')) e.preventDefault();
    },
    onDrop: (e: React.DragEvent) => {
      const file = e.dataTransfer.files[0];
      if (!file) return;
      e.preventDefault();
      void open(file);
    },
  };
  return { element, choose: () => input.current?.click(), loading, dropProps };
}

/** Pre-processing of a logo: choose per shape how it is cut, then create the job. */
