import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { Trim } from '../../common/decorators/trim.decorator';

/**
 * Body untuk mencatat kerusakan unit dan membuat repair record baru.
 *
 * Status repair TIDAK diterima dari body: record baru selalu berstatus
 * MENUNGGU_PERBAIKAN, dan `handledBy` diambil dari JWT.
 */
export class CreateRepairDto {
  @IsUUID('all', { message: 'Unit inventaris harus berupa UUID yang valid' })
  inventoryUnitId!: string;

  @Trim()
  @IsString({ message: 'Deskripsi kerusakan harus berupa teks' })
  @IsNotEmpty({ message: 'Deskripsi kerusakan wajib diisi' })
  @MaxLength(1000, { message: 'Deskripsi kerusakan maksimal 1000 karakter' })
  problemDescription!: string;

  @IsOptional()
  @Trim()
  @IsString({ message: 'Catatan perbaikan harus berupa teks' })
  @MaxLength(1000, { message: 'Catatan perbaikan maksimal 1000 karakter' })
  repairNotes?: string | null;
}
