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
  onClose,
}: {
  data: Artwork;
  at: [number, number] | null;
  /** The open line the text click landed on, and whether the text starts at its end. */
  picked: { line: number; reverse: boolean } | null;
  busy: boolean;
  className?: string;
  onChange(texts: ArtworkText[]): void;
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
  useEffect(() => {
    setLine(picked ? String(picked.line) : '');
    setReverse(picked?.reverse ?? false);
  }, [picked]);
  // Lines of the drawing itself (text lines come after them).
  const own = (data.openLines ?? []).filter((l) => l.fromText === undefined);
  const add = () => {
    if (!text.trim() || !height) return;
    const style = { font, ...(italic ? { italic } : {}), align };
    const entry: ArtworkText = line
      ? {
          text: text.trim(),
          heightMm: height,
          line: Number(line),
          ...style,
          ...(reverse ? { reverse } : {}),
        }
      : {
          text: text.trim(),
          heightMm: height,
          ...style,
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
        <span>Height mm</span>
        <NumberField aria-label="Text height" value={height} onCommit={setHeight} />
        <span>Font</span>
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
        <span>Along</span>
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
              disabled={id === 'justify' && !line}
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
            <span>Angle °</span>
            <NumberField aria-label="Text angle" value={angle} min={-360} onCommit={setAngle} />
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
