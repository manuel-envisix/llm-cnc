import { LOCAL_UPLOAD_ROUTE, readLocalUpload } from './local-uploads.js';

export interface ChatAttachment {
  type: string;
  name: string;
  data?: string | undefined;
  url?: string | undefined;
  text?: string | undefined;
  mediaType?: string | undefined;
}

const isDxf = (a: ChatAttachment) =>
  /\.dxf$/i.test(a.name) || /dxf/i.test(a.mediaType ?? '') || /^\s*0\s*\r?\n\s*SECTION/.test(a.text ?? '');

/** The text of a data URL or of plain text. */
function decode(data: string): string {
  const m = /^data:[^,]*?(;base64)?,(.*)$/s.exec(data);
  if (!m) return data;
  return m[1] ? Buffer.from(m[2]!, 'base64').toString('utf8') : decodeURIComponent(m[2]!);
}

/**
 * The DXF attached to the chat: the named one, else the last one. Its text comes from the
 * attachment itself (text or data) or from the local upload store.
 */
export async function drawingFromAttachments(
  attachments: readonly ChatAttachment[],
  fileName?: string,
): Promise<{ name: string; text: string } | null> {
  const dxfs = attachments.filter(isDxf);
  const match = fileName ? dxfs.find((a) => a.name === fileName) : dxfs[dxfs.length - 1];
  if (!match) return null;
  const name = match.name.replace(/\.[^.]+$/, '').trim().slice(0, 100) || 'Drawing';
  const text = match.text ?? (match.data ? decode(match.data) : null);
  if (text) return { name, text };
  if (match.url?.includes(LOCAL_UPLOAD_ROUTE)) {
    const stored = await readLocalUpload(match.url.split(LOCAL_UPLOAD_ROUTE)[1]!.split(/[?#]/)[0]!);
    if (stored) return { name, text: stored.bytes.toString('utf8') };
  }
  return null;
}
