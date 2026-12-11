import {
  classifyBorrowReminderTiming,
  REMINDER_WINDOW_MS,
} from './borrow-reminder-window';

const HOUR = 60 * 60 * 1000;

describe('classifyBorrowReminderTiming', () => {
  // 11 Des 2026 10:00 WIB == 03:00 UTC.
  const now = new Date('2026-12-11T10:00:00+07:00');

  it('menganggap 12 jam lagi sebagai mendekati jatuh tempo', () => {
    expect(
      classifyBorrowReminderTiming(new Date(now.getTime() + 12 * HOUR), now),
    ).toBe('DUE_SOON');
  });

  it('tepat 24 jam lagi masih mendekati jatuh tempo', () => {
    expect(
      classifyBorrowReminderTiming(
        new Date(now.getTime() + REMINDER_WINDOW_MS),
        now,
      ),
    ).toBe('DUE_SOON');
  });

  it('30 jam lagi belum waktunya dan tidak dikirimi pengingat', () => {
    expect(
      classifyBorrowReminderTiming(new Date(now.getTime() + 30 * HOUR), now),
    ).toBe('NOT_YET');
  });

  it('batas yang sudah lewat dianggap terlambat', () => {
    expect(classifyBorrowReminderTiming(new Date(now.getTime() - 1), now)).toBe(
      'OVERDUE',
    );
    expect(
      classifyBorrowReminderTiming(new Date(now.getTime() - 12 * HOUR), now),
    ).toBe('OVERDUE');
  });

  it('memakai instant yang sama untuk WIB dan UTC', () => {
    // 12 Des 2026 09:00 WIB == 12 Des 2026 02:00 UTC -> 23 jam dari now.
    const wib = new Date('2026-12-12T09:00:00+07:00');
    const utc = new Date('2026-12-12T02:00:00Z');
    expect(wib.getTime()).toBe(utc.getTime());
    expect(classifyBorrowReminderTiming(wib, now)).toBe('DUE_SOON');
    expect(classifyBorrowReminderTiming(utc, now)).toBe('DUE_SOON');
  });

  it('tepat pada waktu sekarang tidak dianggap terlambat', () => {
    expect(classifyBorrowReminderTiming(now, now)).toBe('DUE_SOON');
  });
});
