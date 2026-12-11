/**
 * Mode pengisian barcode unit inventaris.
 * AUTO   = backend menghasilkan barcode unik saat unit disimpan.
 * MANUAL = pengguna mengisi barcode sendiri dan wajib unik.
 */
export enum BarcodeMode {
  AUTO = 'AUTO',
  MANUAL = 'MANUAL',
}
