import { UserRole } from '../common/enums';

/**
 * Nama tipe barang yang tetap ada di master data dan terlihat SAPRAS/ADMIN,
 * tetapi tidak boleh muncul di katalog SISWA/GURU dan tidak dapat dipinjam.
 *
 * Disimpan sebagai daftar di backend (bukan hanya filter UI) agar API tetap
 * menolak walaupun request dibuat langsung. Perubahan daftar cukup di sini.
 */
export const NON_BORROWABLE_ITEM_TYPE_NAMES = ['kunci inggris'];

export function normalizeItemTypeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Hanya peminjam (SISWA/GURU) yang tidak melihat barang terbatas. */
export function isBorrowerRole(role?: UserRole): boolean {
  return role === UserRole.SISWA || role === UserRole.GURU;
}

/** Kunci Inggris dan varian dengan akhiran (mis. ukuran) dianggap terbatas. */
export function isItemTypeBorrowable(name: string): boolean {
  const normalized = normalizeItemTypeName(name);
  return !NON_BORROWABLE_ITEM_TYPE_NAMES.some(
    (restricted) =>
      normalized === restricted || normalized.startsWith(`${restricted} `),
  );
}
