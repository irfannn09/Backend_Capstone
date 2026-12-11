import { randomBytes } from 'crypto';

export const BARCODE_MAX_LENGTH = 150;

/**
 * Format barcode manual yang diterima.
 * Huruf, angka, titik, garis bawah, dan tanda hubung aman untuk scanner
 * barcode 1D (Code 128) maupun QR. Spasi dan karakter khusus seperti `/`,
 * `\\`, `#`, `?` ditolak agar nilai dapat dipindai dan dicari dengan aman.
 */
export const MANUAL_BARCODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function normalizeBarcode(value: string): string {
  return value.trim();
}

export function isValidManualBarcode(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= BARCODE_MAX_LENGTH &&
    MANUAL_BARCODE_PATTERN.test(value)
  );
}

/**
 * Barcode otomatis dengan pola yang konsisten dengan data project (`BC-...`).
 * Contoh: BC-M9X2K1-8F3A2C7D
 *
 * - Prefix `BC-` membedakan barcode dari inventory_code dan ID database.
 * - Timestamp base36 + byte acak membuat nilai unik dan sulit ditebak.
 * - Hanya A-Z, 0-9, dan tanda hubung sehingga aman dibaca scanner.
 */
export function generateBarcode(now: number = Date.now()): string {
  const timestamp = now.toString(36).toUpperCase();
  const random = randomBytes(4).toString('hex').toUpperCase();
  return `BC-${timestamp}-${random}`;
}
