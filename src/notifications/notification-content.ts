import { ItemClass } from '../common/enums';

/** Bentuk minimum yang dibutuhkan untuk klasifikasi; bukan entity penuh. */
export interface ClassifiableRequestItem {
  quantityRequested: number;
  quantityHandedOver: number | null;
  itemType: { name: string; itemClass: ItemClass } | null;
}

export interface PerUnitItemSummary {
  /** Nama barang PER_UNIT unik, urut sesuai data request. */
  names: string[];
  /** Jumlah baris request item PER_UNIT. */
  lineCount: number;
  /** Total kuantitas yang diserahkan/diminta untuk item PER_UNIT. */
  quantity: number;
  requiresPhysicalReturn: boolean;
}

/**
 * Ringkasan item fisik dari sebuah request. Hanya `itemType.itemClass` yang
 * dipakai sebagai sumber klasifikasi; nama/kategori barang tidak ditebak.
 */
export function summarizePerUnitItems(
  items: ClassifiableRequestItem[],
): PerUnitItemSummary {
  const names: string[] = [];
  let lineCount = 0;
  let quantity = 0;

  for (const item of items) {
    if (item.itemType?.itemClass !== ItemClass.PER_UNIT) continue;
    lineCount += 1;
    quantity += item.quantityHandedOver ?? item.quantityRequested;
    const name = item.itemType.name?.trim();
    if (name && !names.includes(name)) names.push(name);
  }

  return {
    names,
    lineCount,
    quantity,
    requiresPhysicalReturn: lineCount > 0,
  };
}

export interface BorrowReminderContentInput {
  requestCode: string;
  endAt: Date;
  itemNames: string[];
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

/** Format tanggal ringkas dalam WIB tanpa bergantung pada timezone server. */
export function formatReminderDate(value: Date): string {
  const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
  const date = new Date(new Date(value).getTime() + WIB_OFFSET_MS);
  const hh = date.getUTCHours().toString().padStart(2, '0');
  const mm = date.getUTCMinutes().toString().padStart(2, '0');
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()} ${hh}.${mm} WIB`;
}

export const BORROW_REMINDER_TITLE = 'Pengingat Pengembalian Barang';

/** Isi pengingat aktual dari data request. Tidak memuat nama CONSUMABLE. */
export function buildBorrowReminderMessage(
  input: BorrowReminderContentInput,
): string {
  const names = input.itemNames.filter((name) => name.trim().length > 0);
  const itemText = names.length ? names.join(', ') : 'barang per unit';
  return (
    `Peminjaman ${input.requestCode} mendekati atau telah melewati batas waktu ` +
    `pengembalian (${formatReminderDate(input.endAt)}). ` +
    `Barang yang perlu dikembalikan: ${itemText}. ` +
    'Silakan segera mengembalikan barang kepada petugas Sarana dan Prasarana.'
  );
}
