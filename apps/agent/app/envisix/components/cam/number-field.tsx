import { useState } from 'react';
import { Input } from '@/envisix/components/ui/input';
import { evalNumber } from '@/envisix/lib/calc';
import { cn } from '@/envisix/lib/utils';

/**
 * Numeric field that commits on Enter or blur and cancels on Escape. Empty commits null
 * ("use the default"); a comma counts as a decimal point. A calculation such as `19-10,5` is
 * worked out first, as in Estlcam.
 */
export function NumberField({
  id,
  value,
  placeholder,
  disabled,
  integer,
  min = 0,
  className,
  onCommit,
  ...aria
}: {
  id?: string | undefined;
  value: number | null;
  placeholder?: string | undefined;
  disabled?: boolean | undefined;
  integer?: boolean;
  /** Smallest accepted value (exclusive for non-integers above 0). */
  min?: number;
  className?: string | undefined;
  onCommit(value: number | null): void;
  'aria-label'?: string;
  title?: string | undefined;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    if (draft.trim() === '') {
      if (value !== null) onCommit(null);
      return;
    }
    const v = evalNumber(draft);
    if (v === null || v < min || (integer && !Number.isInteger(v))) return;
    if (!integer && min === 0 && v === 0) return;
    if (v !== value) onCommit(v);
  };
  return (
    <Input
      id={id}
      className={cn('h-7 font-mono text-xs', className)}
      inputMode="decimal"
      disabled={disabled}
      placeholder={placeholder}
      value={draft ?? (value === null ? '' : String(value))}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          commit();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(null);
          e.currentTarget.blur();
        }
        e.stopPropagation();
      }}
      {...aria}
    />
  );
}
