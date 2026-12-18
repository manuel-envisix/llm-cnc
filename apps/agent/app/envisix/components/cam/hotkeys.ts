import { useEffect, useRef } from 'react';
import { PALETTE, type PaletteTool } from '@/envisix/components/cam/operations';
import { FIELDS } from '@/envisix/components/cam/properties';

export interface CamKeys {
  onTool(tool: PaletteTool): void;
  onEscape(): void;
  onSelectAll(): void;
  /** Delete: the selected objects get no operation. */
  onRemove(): void;
  onUndo(): void;
  onRedo(): void;
  /** Ctrl+C and Ctrl+V: Copy and Paste of the edit bar. */
  onCopy?(): void;
  onPaste?(): void;
  /** Enter: finish what is being drawn (a manual contour); with Shift it stays open. */
  onEnter?(open: boolean): void;
}

/** True while the operator types somewhere (chat, a field, a menu). */
function typing(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return (
    el.isContentEditable ||
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) ||
    Boolean(el.closest('[role="dialog"], [contenteditable="true"]'))
  );
}

/** True when Enter on the target already does something: follow a link, press a button. */
function activates(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  return Boolean(el?.closest('a[href], button, summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"]'));
}

/**
 * Estlcam-style keys on the CAM page: tool letters (T, A, G, C, B, W, U, R), Escape, Ctrl+A,
 * Ctrl+C and Ctrl+V, Delete, Ctrl+Z or Backspace for undo, Ctrl+Y or Ctrl+Backspace for redo, and Z, L, H to jump to the depth and tab fields.
 * Keys are ignored while the operator types in a field or the chat.
 */
export function useCamHotkeys(keys: CamKeys) {
  const ref = useRef(keys);
  ref.current = keys;
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.defaultPrevented || typing(e.target)) return;
      const k = ref.current;
      const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && key === 'A') {
        e.preventDefault();
        k.onSelectAll();
        return;
      }
      // Ctrl+C only with nothing marked as text, so copying text from the page still works.
      if (ctrl && key === 'C' && k.onCopy && !window.getSelection()?.toString()) {
        e.preventDefault();
        k.onCopy();
        return;
      }
      if (ctrl && key === 'V' && k.onPaste) {
        e.preventDefault();
        k.onPaste();
        return;
      }
      if ((ctrl && key === 'Y') || (ctrl && key === 'Backspace')) {
        e.preventDefault();
        k.onRedo();
        return;
      }
      if ((ctrl && key === 'Z') || (key === 'Backspace' && !ctrl && !e.altKey)) {
        e.preventDefault();
        k.onUndo();
        return;
      }
      if (ctrl || e.altKey) return;
      if (key === 'Escape') {
        k.onEscape();
        return;
      }
      if (key === 'Enter' && k.onEnter && !activates(e.target)) {
        e.preventDefault();
        k.onEnter(e.shiftKey);
        return;
      }
      if (key === 'Delete') {
        e.preventDefault();
        k.onRemove();
        return;
      }
      const field = FIELDS.find((f) => f.hotkey === key && f.status === 'ready');
      if (field) {
        const input = document.getElementById(`cam-field-${field.id}`);
        if (input instanceof HTMLInputElement && !input.disabled) {
          e.preventDefault();
          input.focus();
          input.select();
          return;
        }
      }
      const tool = PALETTE.find((t) => t.hotkey === key && t.status === 'ready');
      if (tool) {
        e.preventDefault();
        k.onTool(tool);
      }
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, []);
}
