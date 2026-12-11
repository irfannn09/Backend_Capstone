import { BadRequestException } from '@nestjs/common';

/** Prefix Data URL: `data:image/jpeg;base64,....` */
const DATA_URL_PATTERN =
  /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+)?(?:;[^,]*)?;base64,([\s\S]*)$/i;

const DEFAULT_MIME_TYPE = 'image/jpeg';

export interface ParsedFaceImage {
  bytes: Buffer;
  mimeType: string;
  filename: string;
}

/**
 * Mengubah faceImage (Data URL atau raw base64) menjadi bytes untuk multipart.
 * File hanya berada di memori dan tidak pernah ditulis ke disk oleh NestJS.
 */
export function parseFaceImage(faceImage: string): ParsedFaceImage {
  const match = DATA_URL_PATTERN.exec(faceImage);
  const mimeType = normalizeMimeType(match?.[1]);
  const rawBase64 = (match ? match[2] : faceImage).replace(/\s+/g, '');

  if (!rawBase64 || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(rawBase64)) {
    throw invalidFaceImage();
  }

  let normalized = rawBase64.replace(/-/g, '+').replace(/_/g, '/');
  if (normalized.length % 4 !== 0) {
    if (normalized.length % 4 === 1) {
      throw invalidFaceImage();
    }
    normalized += '='.repeat(4 - (normalized.length % 4));
  }

  const bytes = Buffer.from(normalized, 'base64');
  if (bytes.length === 0) {
    throw invalidFaceImage();
  }

  return {
    bytes,
    mimeType,
    filename: filenameFor(mimeType),
  };
}

function normalizeMimeType(mimeType: string | undefined): string {
  const normalized = (mimeType ?? DEFAULT_MIME_TYPE).trim().toLowerCase();
  if (!normalized) return DEFAULT_MIME_TYPE;
  return normalized === 'image/jpg' ? 'image/jpeg' : normalized;
}

function filenameFor(mimeType: string): string {
  if (mimeType === 'image/png') return 'face.png';
  if (mimeType === 'image/webp') return 'face.webp';
  return 'face.jpg';
}

function invalidFaceImage(): BadRequestException {
  return new BadRequestException({
    message: 'Foto wajah bukan base64 yang valid',
    code: 'FACE_IMAGE_INVALID',
  });
}

/** Ambil pesan `detail` dari response error FastAPI (string atau array validasi). */
export async function readFaceServiceErrorDetail(
  response: Response,
): Promise<string | undefined> {
  try {
    const body = (await response.json()) as {
      detail?: unknown;
      message?: unknown;
    };
    return normalizeDetail(body?.detail ?? body?.message);
  } catch {
    return undefined;
  }
}

function normalizeDetail(detail: unknown): string | undefined {
  if (typeof detail === 'string' && detail.trim().length > 0) {
    return detail.trim();
  }
  if (Array.isArray(detail)) {
    const text = detail
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object' && 'msg' in item) {
          return String((item as { msg: unknown }).msg);
        }
        return '';
      })
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
      .join('; ');
    return text || undefined;
  }
  return undefined;
}
