/**
 * Jendela pengingat pengembalian fisik: batas kembali dalam 24 jam ke depan.
 * Perbandingan memakai instant (epoch ms) sehingga konsisten dengan kolom
 * `timestamptz` dan tidak terpengaruh timezone server (WIB/UTC).
 */
export const REMINDER_WINDOW_MS = 24 * 60 * 60 * 1000;

export type BorrowReminderTiming = 'DUE_SOON' | 'OVERDUE' | 'NOT_YET';

/**
 * Klasifikasi waktu pengembalian terhadap waktu server.
 *
 * - OVERDUE: endAt < now
 * - DUE_SOON: now <= endAt <= now + 24 jam
 * - NOT_YET: endAt > now + 24 jam
 *
 * Tepat di batas 24 jam masih dianggap mendekati jatuh tempo.
 */
export function classifyBorrowReminderTiming(
  endAt: Date,
  now: Date = new Date(),
): BorrowReminderTiming {
  const end = endAt.getTime();
  const current = now.getTime();
  if (end < current) return 'OVERDUE';
  if (end <= current + REMINDER_WINDOW_MS) return 'DUE_SOON';
  return 'NOT_YET';
}
