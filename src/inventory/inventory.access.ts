import { UserRole } from '../common/enums';

/** SAPRAS mengelola inventaris & stok. ADMIN hanya memantau (read-only). */
export const INVENTORY_WRITE_ROLES: UserRole[] = [UserRole.SAPRAS];
export const INVENTORY_READ_ROLES: UserRole[] = [UserRole.SAPRAS, UserRole.ADMIN];

/**
 * Ekspor inventaris adalah aksi operasional SAPRAS. ADMIN tetap boleh
 * membaca katalog, tetapi tidak otomatis mendapat akses ekspor.
 */
export const INVENTORY_EXPORT_ROLES: UserRole[] = [UserRole.SAPRAS];
