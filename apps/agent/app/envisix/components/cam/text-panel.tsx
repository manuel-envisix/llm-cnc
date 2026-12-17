import { AlignCenter, AlignJustify, AlignLeft, AlignRight, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/envisix/lib/utils';
import { Button } from '@/envisix/components/ui/button';
import { Input } from '@/envisix/components/ui/input';
import {
  TEXT_FONTS,
  type Artwork,
  type ArtworkText,
  type TextFont,
} from '@/envisix/components/artwork/model';
import { NumberField } from '@/envisix/components/cam/number-field';
import { QrCode, type QrRequest } from '@/envisix/components/cam/qr-code';

/** Estlcam's text styles for outline fonts, in the order of its buttons. */
export const OUTLINE_STYLES = [
  ['engraving', 'Engraving', 'The tool runs centred on the outline of the letters; their inside stays hollow.'],
  ['inner', 'Inner shape', 'The tool runs inside the outline of the letters.'],
  ['outer', 'Outer shape', 'The tool runs outside the outline of the letters.'],
  ['pocket', 'Pocket', 'The inside of the letters is cleared completely.'],
  ['pocket-outside', 'Pocket, outside', 'A negative: the area round the text is cleared, the letters stay. Needs no pointed tool.'],
  ['carve', 'Carve', 'The letters are V-carved. Needs a tool with a pointed tip.'],
  ['carve-outside', 'Carve, outside', 'A negative: the area round the text is V-carved, the letters stay.'],
  ['layer', 'Drawing layer', 'The letters are added as drawn contours without an operation; the text cannot be changed afterwards.'],
] as const;
export type OutlineStyle = (typeof OUTLINE_STYLES)[number][0];

export interface OutlineTextRequest {
  text: string;
  sizeMm: number;
  xMm: number;
  yMm: number;
  style: OutlineStyle;
  align: 'left' | 'centre' | 'right';
  frame?: 'rectangle' | 'rounded';
  depthMm?: number;
}

/**
 * Text in an engraving font, upright or italic (Estlcam: Text, Schriftart, kursiv). A click on the drawing sets where it starts; it can
 * also follow an open line of the drawing. Text becomes open lines that are engraved at the job
 * depth.
 */
export function TextPanel({
  data,
  at,
  picked,
  busy,
  className,
  onChange,
  onOutline,
  onQr,
  onClose,
}: {
  data: Artwork;
  at: [number, number] | null;
  /** The open line the text click landed on, and whether the text starts at its end. */
  picked: { line: number; reverse: boolean } | null;
  busy: boolean;
  className?: string;
  onChange(texts: ArtworkText[]): void;
  /** Text in an outline font with one of Estlcam's styles; its contours are added as objects. */
  onOutline(text: OutlineTextRequest): void;
  /** A QR code from a PNG: one area per dark module. */
  onQr(request: QrRequest): void;
  onClose(): void;
}) {
  const texts = data.texts ?? [];
  const [text, setText] = useState('');
  const [height, setHeight] = useState<number | null>(10);
  const [angle, setAngle] = useState<number | null>(0);
  const [line, setLine] = useState('');
  const [font, setFont] = useState<TextFont>('sans');
  const [italic, setItalic] = useState(false);
  // Estlcam starts left aligned, at the end of the line nearest the click.
  const [align, setAlign] = useState<NonNullable<ArtworkText['align']>>('left');
  const [reverse, setReverse] = useState(false);
  // 'lines': the single-stroke fonts (open lines); else an outline style.
  const [style, setStyle] = useState<OutlineStyle | 'lines'>('lines');
  const [frame, setFrame] = useState<'rectangle' | 'rounded'>('rounded');
  const [depth, setDepth] = useState<number | null>(null);
  const outline = style !== 'lines';
  useEffect(() => {
    setLine(picked ? String(picked.line) : '');
    setReverse(picked?.reverse ?? false);
  }, [picked]);
  // Lines of the drawing itself (text lines come after them).
  const own = (data.openLines ?? []).filter((l) => l.fromText === undefined);
  const add = () => {
    if (!text.trim() || !height) return;
    if (style !== 'lines') {
      onOutline({
        text: text.trim(),
        sizeMm: height,
        xMm: at?.[0] ?? 0,
        yMm: at?.[1] ?? 0,
        style,
        align: align === 'justify' ? 'left' : align,
        ...(style.endsWith('-outside') ? { frame } : {}),
        ...(depth ? { depthMm: depth } : {}),
      });
      setText('');
      return;
    }
    const look = { font, ...(italic ? { italic } : {}), align };
    const entry: ArtworkText = line
      ? {
          text: text.trim(),
          heightMm: height,
          line: Number(line),
          ...look,
          ...(reverse ? { reverse } : {}),
        }
      : {
          text: text.trim(),
          heightMm: height,
          ...look,
          xMm: at?.[0] ?? 0,
          yMm: at?.[1] ?? 0,
          ...(angle ? { angleDeg: angle } : {}),
        };
    onChange([...texts, entry]);
    setText('');
  };
  return (
    <section className={className} aria-label="Text">
      <div className="mb-1 flex items-center">
        <h3 className="flex-1 text-xs font-semibold">Text</h3>
        <Button size="sm" variant="ghost" className="h-6 px-1" onClick={onClose} aria-label="Close">
          <X className="size-3.5" />
        </Button>
      </div>
      <div className="grid grid-cols-[auto_1fr] items-center gap-1 text-xs">
        <span>Text</span>
        <Input
          aria-label="Text to engrave"
          className="h-7 text-xs"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add();
            e.stopPropagation();
          }}
        />
        <span>Size mm</span>
        <NumberField aria-label="Text height" value={height} onCommit={setHeight} />
        <span>Style</span>
        <select
          aria-label="Text style"
          title="Estlcam's text styles for outline fonts; the single stroke fonts are always engraved as lines"
          className="h-7 rounded border px-1 text-xs"
          value={style}
          onChange={(e) => {
            setStyle(e.target.value as OutlineStyle | 'lines');
            if (e.target.value !== 'lines') setLine('');
          }}
        >
          <option value="lines">Single stroke font, engraved lines</option>
          {OUTLINE_STYLES.map(([id, label, hint]) => (
            <option key={id} value={id} title={hint}>
              {`Outline font: ${label}`}
            </option>
          ))}
        </select>
        {outline && (
          <>
            <span>Depth mm</span>
            <NumberField
              aria-label="Text depth"
              value={depth}
              placeholder="job depth"
              onCommit={setDepth}
            />
            {style.endsWith('-outside') && (
              <>
                <span>Frame</span>
                <select
                  aria-label="Text frame"
                  title="The area that is cut round the text (Estlcam: select frame)"
                  className="h-7 rounded border px-1 text-xs"
                  value={frame}
                  onChange={(e) => setFrame(e.target.value as 'rectangle' | 'rounded')}
                >
                  <option value="rounded">Rounded rectangle</option>
                  <option value="rectangle">Rectangle</option>
                </select>
              </>
            )}
          </>
        )}
        {!outline && <span>Font</span>}
        {!outline && (
        <div className="flex items-center gap-2">
          <select
            aria-label="Font"
            title="Single-stroke engraving fonts: the tool follows the centre line"
            className="h-7 flex-1 rounded border px-1 text-xs"
            value={font}
            onChange={(e) => setFont(e.target.value as TextFont)}
          >
            {TEXT_FONTS.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1" title="Slanted by 12° (Estlcam: kursiv)">
            <input
              type="checkbox"
              aria-label="Italic"
              checked={italic}
              onChange={(e) => setItalic(e.target.checked)}
            />
            <span className="italic">Italic</span>
          </label>
        </div>
        )}
        {!outline && <span>Along</span>}
        {!outline && (
        <select
          aria-label="Text along an open line"
          className="h-7 rounded border px-1 text-xs"
          value={line}
          onChange={(e) => {
            setLine(e.target.value);
            setReverse(false);
          }}
        >
          <option value="">Straight, from the clicked point</option>
          {own.map((l) => (
            <option key={l.index} value={l.index}>
              {`Line ${l.index + 1} (${l.bounds.map((v) => v.toFixed(0)).join(', ')})`}
            </option>
          ))}
        </select>
        )}
        <span>Align</span>
        <div className="flex items-center gap-1" role="group" aria-label="Text alignment">
          {(
            [
              ['left', AlignLeft, 'Left: from the point, or from the start of the line'],
              ['centre', AlignCenter, 'Centred on the point or the line'],
              ['right', AlignRight, 'Right: ending at the point, or at the end of the line'],
              ['justify', AlignJustify, 'Justify: spread over the whole line (only along a line)'],
            ] as const
          ).map(([id, Icon, hint]) => (
            <button
              key={id}
              type="button"
              aria-label={`Align ${id}`}
              aria-pressed={align === id}
              title={hint}
              disabled={id === 'justify' && (!line || outline)}
              onClick={() => setAlign(id)}
              className={cn(
                'flex size-7 items-center justify-center rounded border disabled:opacity-40',
                align === id ? 'border-teal-ink bg-teal/15' : 'bg-white',
              )}
            >
              <Icon className="size-4" aria-hidden />
            </button>
          ))}
          {line && (
            <label
              className="ml-2 flex items-center gap-1"
              title="Run the text from the end of the line backwards: it reads the other way and sits on the other side. A click on the line picks the end nearest to it (Estlcam)."
            >
              <input
                type="checkbox"
                aria-label="From the end of the line"
                checked={reverse}
                onChange={(e) => setReverse(e.target.checked)}
              />
              From the end
            </label>
          )}
        </div>
        {!line && (
          <>
            {!outline && <span>Angle °</span>}
            {!outline && (
              <NumberField aria-label="Text angle" value={angle} min={-360} onCommit={setAngle} />
            )}
            <span>Start</span>
            <span className="font-mono">
              {at ? `X ${at[0].toFixed(1)} Y ${at[1].toFixed(1)}` : 'click on the drawing'}
            </span>
          </>
        )}
      </div>
      <Button size="sm" className="mt-1" disabled={busy || !text.trim()} onClick={add}>
        Add text
      </Button>
      <QrCode at={at} busy={busy} onAdd={onQr} />
      {texts.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-xs">
          {texts.map((t, i) => (
            <li key={i} className="flex items-center gap-1">
              <span className="flex-1 truncate">
                {`"${t.text}", ${t.heightMm} mm, ${TEXT_FONTS.find(([id]) => id === (t.font ?? 'stroke'))?.[1] ?? t.font}${t.italic ? ' italic' : ''}${t.line !== undefined ? `, along line ${t.line + 1}` : ''}`}
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="h-5 px-1"
                aria-label={`Remove text ${t.text}`}
                disabled={busy}
                onClick={() => onChange(texts.filter((_, j) => j !== i))}
              >
                <X className="size-3" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
