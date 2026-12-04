import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { FileUploadProvider } from '@agent-native/core/file-upload';

/**
 * Local disk storage for chat attachments (images, PDFs, text files).
 *
 * Agent-Native stores pasted or attached files through a registered upload provider; without one
 * they are only sent with the current message and are gone after a reload. Envisix runs for a
 * single local operator, so files go to a folder next to the agent's database instead of S3 or
 * Builder. Served under {@link LOCAL_UPLOAD_ROUTE} on the agent's own (loopback) origin.
 */
export const LOCAL_UPLOAD_ROUTE = '/envisix-uploads/';

const TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/csv': 'csv',
  'application/json': 'json',
};
const EXTENSION_TYPES = Object.fromEntries(Object.entries(TYPES).map(([type, ext]) => [ext, type]));
const FILE_NAME = /^[0-9a-f-]{36}\.(png|jpg|gif|webp|svg|pdf|txt|md|csv|json|bin)$/;
const MAX_BYTES = 25 * 1024 * 1024;

export function uploadDirectory(): string {
  return resolve(process.env.ENVISIX_UPLOAD_DIR ?? 'data/uploads');
}

function publicOrigin(): string {
  const configured = process.env.ENVISIX_AGENT_PUBLIC_URL?.replace(/\/+$/, '');
  if (configured) return configured;
  const port = process.env.NITRO_PORT ?? process.env.PORT ?? '4200';
  return `http://127.0.0.1:${port}`;
}

export function localUploadProvider(): FileUploadProvider {
  return {
    id: 'envisix-local',
    name: 'Local disk (Envisix)',
    isConfigured: () => process.env.ENVISIX_UPLOAD_DIR !== 'off',
    isOwnedUrl: (url) => url.startsWith(`${publicOrigin()}${LOCAL_UPLOAD_ROUTE}`),
    async upload({ data, mimeType }) {
      if (data.byteLength > MAX_BYTES) throw new Error('Attachments are limited to 25 MB');
      const ext = TYPES[(mimeType ?? '').split(';')[0]!.trim().toLowerCase()] ?? 'bin';
      const id = randomUUID();
      const name = `${id}.${ext}`;
      await mkdir(uploadDirectory(), { recursive: true });
      await writeFile(join(uploadDirectory(), name), data, { flag: 'wx', mode: 0o600 });
      return {
        id,
        url: `${publicOrigin()}${LOCAL_UPLOAD_ROUTE}${name}`,
        provider: 'envisix-local',
      };
    },
    async delete({ url }) {
      const name = url.split(LOCAL_UPLOAD_ROUTE)[1];
      if (!name || !FILE_NAME.test(name)) return false;
      await rm(join(uploadDirectory(), name), { force: true });
      return true;
    },
  };
}

/** Reads a stored upload for the serving route; null for unknown or malformed names. */
export async function readLocalUpload(
  name: string,
): Promise<{ bytes: Buffer; contentType: string } | null> {
  if (!FILE_NAME.test(name)) return null;
  try {
    const bytes = await readFile(join(uploadDirectory(), name));
    const ext = name.slice(name.lastIndexOf('.') + 1);
    return { bytes, contentType: EXTENSION_TYPES[ext] ?? 'application/octet-stream' };
  } catch {
    return null;
  }
}
