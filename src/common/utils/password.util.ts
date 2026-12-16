import * as bcrypt from 'bcryptjs';
import { randomInt } from 'crypto';

const UPPER_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER_CHARS = 'abcdefghijkmnopqrstuvwxyz';
const DIGIT_CHARS = '23456789';
const SYMBOL_CHARS = '!@#$%&*?';
const ALL_TEMP_CHARS = UPPER_CHARS + LOWER_CHARS + DIGIT_CHARS + SYMBOL_CHARS;

function rounds(): number {
  const n = parseInt(process.env.BCRYPT_ROUNDS ?? '', 10);
  return Number.isInteger(n) && n >= 4 && n <= 15 ? n : 10;
}

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, rounds());
}

export function comparePassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/**
 * Membuat password sementara acak secara kriptografis (crypto.randomInt).
 * Mengandung huruf besar, huruf kecil, angka, dan simbol; menghindari karakter ambigu.
 */
export function generateTemporaryPassword(length = 12): string {
  const targetLength = Math.max(length, 8);
  const chars = [
    UPPER_CHARS[randomInt(UPPER_CHARS.length)],
    LOWER_CHARS[randomInt(LOWER_CHARS.length)],
    DIGIT_CHARS[randomInt(DIGIT_CHARS.length)],
    SYMBOL_CHARS[randomInt(SYMBOL_CHARS.length)],
  ];

  while (chars.length < targetLength) {
    chars.push(ALL_TEMP_CHARS[randomInt(ALL_TEMP_CHARS.length)]);
  }

  // Fisher-Yates shuffle dengan crypto.randomInt
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }

  return chars.join('');
}

let dummyHash: string | undefined;
/** Hash palsu untuk menyamakan waktu respons saat user tidak ditemukan (anti user-enumeration). */
export async function getDummyHash(): Promise<string> {
  dummyHash ??= await hashPassword('dummy-password-for-timing');
  return dummyHash;
}
