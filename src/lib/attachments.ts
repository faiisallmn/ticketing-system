import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { del, put } from "@vercel/blob";

export const DEFAULT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_FILES_PER_UPLOAD = 10;

export function maxUploadBytes(): number {
  const raw = Number(process.env.MAX_UPLOAD_BYTES);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_MAX_UPLOAD_BYTES;
}

const ALLOWED_MIME_PREFIXES = ["image/", "text/"];

const ALLOWED_MIME_EXACT = new Set([
  "application/pdf",
  "application/zip",
  "application/json",
  "application/rtf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

export function isAllowedMimeType(mimeType: string): boolean {
  const normalized = mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
  if (normalized === "") return false;
  if (ALLOWED_MIME_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return true;
  return ALLOWED_MIME_EXACT.has(normalized);
}

export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop()?.trim() ?? "";
  const cleaned = base
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 120);
  return cleaned === "" ? "file" : cleaned;
}

/** Stored posix-style, e.g. "uploads/cm123/uuid_screenshot.png". */
export function buildStorageRelativePath(ticketId: string, uniqueName: string): string {
  const safeTicket = ticketId.replace(/[^a-zA-Z0-9_-]/g, "");
  return ["uploads", safeTicket, uniqueName].join("/");
}

export function storageAbsolutePath(relativePath: string): string {
  return path.join(process.cwd(), "storage", ...relativePath.split("/"));
}

/** Serverless has no writable persistent filesystem, so use Blob when configured. */
function useBlob(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

function isBlobPath(storagePath: string): boolean {
  return storagePath.startsWith("http://") || storagePath.startsWith("https://");
}

export async function readAttachmentFile(storagePath: string): Promise<Buffer> {
  if (isBlobPath(storagePath)) {
    const response = await fetch(storagePath);
    if (!response.ok) throw new Error(`Blob fetch failed: ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  }
  return await readFile(storageAbsolutePath(storagePath));
}

export async function deleteAttachmentFile(storagePath: string): Promise<void> {
  if (isBlobPath(storagePath)) {
    await del(storagePath);
    return;
  }
  await unlink(storageAbsolutePath(storagePath));
}

export type IncomingFile = {
  filename: string;
  mimeType: string;
  size: number;
  bytes: Buffer;
};

export type StoredFile = IncomingFile & { storagePath: string };

/** Shared validation for web uploads and inbound-email attachments. */
export function validateIncomingFiles(
  files: IncomingFile[],
  limitBytes: number = maxUploadBytes(),
): { ok: true } | { ok: false; error: string } {
  if (files.length === 0) return { ok: false, error: "No files provided." };
  if (files.length > MAX_FILES_PER_UPLOAD) {
    return { ok: false, error: `Upload at most ${MAX_FILES_PER_UPLOAD} files at a time.` };
  }
  for (const file of files) {
    if (!file.filename) return { ok: false, error: "A file is missing its name." };
    if (file.size > limitBytes) {
      return {
        ok: false,
        error: `"${file.filename}" exceeds the ${(limitBytes / 1024 / 1024).toFixed(0)} MB limit.`,
      };
    }
    if (!isAllowedMimeType(file.mimeType)) {
      return {
        ok: false,
        error: `"${file.filename}" has an unsupported file type (${file.mimeType || "unknown"}).`,
      };
    }
  }
  return { ok: true };
}

/** Writes files to Blob in production, or storage/<ticket> for local dev. */
export async function storeAttachmentFiles(
  ticketId: string,
  files: IncomingFile[],
): Promise<StoredFile[]> {
  const stored: StoredFile[] = [];
  try {
    for (const file of files) {
      const uniqueName = `${randomUUID()}_${sanitizeFilename(file.filename)}`;
      const relativePath = buildStorageRelativePath(ticketId, uniqueName);
      let storagePath = relativePath;
      if (useBlob()) {
        const blob = await put(relativePath, file.bytes, {
          access: "public",
          contentType: file.mimeType,
          addRandomSuffix: false,
        });
        storagePath = blob.url;
      } else {
        const absolutePath = storageAbsolutePath(relativePath);
        await mkdir(path.dirname(absolutePath), { recursive: true });
        await writeFile(absolutePath, file.bytes);
      }
      stored.push({ ...file, storagePath });
    }
    return stored;
  } catch (error) {
    await Promise.allSettled(
      stored.map((file) => deleteAttachmentFile(file.storagePath).catch(() => undefined)),
    );
    throw error;
  }
}
