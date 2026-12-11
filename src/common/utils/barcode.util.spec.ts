import {
  generateBarcode,
  isValidManualBarcode,
  MANUAL_BARCODE_PATTERN,
} from './barcode.util';

describe('barcode util', () => {
  it('barcode otomatis mengikuti pola BC-<timestamp>-<acak> yang aman untuk scanner', () => {
    const first = generateBarcode(1794072620134);
    const second = generateBarcode(1794072620134);

    expect(first).toMatch(/^BC-[A-Z0-9]+-[A-F0-9]{8}$/);
    expect(second).toMatch(/^BC-[A-Z0-9]+-[A-F0-9]{8}$/);
    expect(first).not.toBe(second);
  });

  it('barcode manual menerima huruf, angka, titik, garis bawah, dan hubung', () => {
    for (const value of [
      'BC-001',
      '8991234567890',
      'BC-LPT-001',
      'INV_2026.01',
    ]) {
      expect(isValidManualBarcode(value)).toBe(true);
    }
  });

  it('barcode manual menolak nilai kosong, spasi, dan karakter khusus', () => {
    for (const value of [
      '',
      '   ',
      'BC 001',
      'BC/001',
      'BC#001',
      'BC?001',
      '-BC-001',
      'x'.repeat(151),
    ]) {
      expect(isValidManualBarcode(value)).toBe(false);
    }
    expect(MANUAL_BARCODE_PATTERN.test('BC-001')).toBe(true);
  });
});
