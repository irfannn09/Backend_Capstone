import {
  IsDateString,
  IsEnum,
  IsOptional,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';

/**
 * Filter jenis aktivitas riwayat unit PER_UNIT.
 *
 * Nilai disimpan sebagai grup, bukan status internal tabel, agar UI tidak
 * bergantung pada nama status teknis (mis. SELESAI_DIPERBAIKI).
 */
export enum InventoryUnitHistoryFilterType {
  UNIT_CREATED = 'UNIT_CREATED',
  HANDOVER = 'HANDOVER',
  RETURN = 'RETURN',
  REPAIR = 'REPAIR',
}

/** Filter tanggal untuk riwayat unit (inklusif). */
export class InventoryUnitHistoryFilterDto {
  @IsOptional()
  @IsEnum(InventoryUnitHistoryFilterType, {
    message:
      'Jenis riwayat harus salah satu dari UNIT_CREATED, HANDOVER, RETURN, atau REPAIR',
  })
  type?: InventoryUnitHistoryFilterType;

  /** Tanggal awal (YYYY-MM-DD atau ISO 8601). */
  @IsOptional()
  @IsDateString({}, { message: 'Tanggal awal tidak valid' })
  from?: string;

  /** Tanggal akhir (YYYY-MM-DD atau ISO 8601). */
  @IsOptional()
  @IsDateString({}, { message: 'Tanggal akhir tidak valid' })
  to?: string;
}

export class ListInventoryUnitHistoryQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(InventoryUnitHistoryFilterType, {
    message:
      'Jenis riwayat harus salah satu dari UNIT_CREATED, HANDOVER, RETURN, atau REPAIR',
  })
  type?: InventoryUnitHistoryFilterType;

  @IsOptional()
  @IsDateString({}, { message: 'Tanggal awal tidak valid' })
  from?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Tanggal akhir tidak valid' })
  to?: string;
}
