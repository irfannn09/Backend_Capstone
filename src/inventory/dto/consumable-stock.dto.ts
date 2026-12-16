import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { SearchQueryDto } from '../../common/dto/search-query.dto';
import { Trim } from '../../common/decorators/trim.decorator';
import { StockMovementType } from '../../common/enums';

export class CreateConsumableStockDto {
  @IsUUID('all', { message: 'Tipe barang harus berupa UUID yang valid' })
  itemTypeId!: string;

  /** Stok awal. Tidak boleh negatif. */
  @IsInt({ message: 'Stok saat ini harus berupa bilangan bulat' })
  @Min(0, { message: 'Stok saat ini tidak boleh kurang dari 0' })
  currentStock!: number;

  @IsInt({ message: 'Stok minimum harus berupa bilangan bulat' })
  @Min(0, { message: 'Stok minimum tidak boleh kurang dari 0' })
  minimumStock!: number;
}

/**
 * current_stock SENGAJA tidak dapat diubah di sini: perubahan stok harus lewat
 * stock_movements (Sprint 9) agar tercatat.
 */
export class UpdateConsumableStockDto {
  @IsInt({ message: 'Stok minimum harus berupa bilangan bulat' })
  @Min(0, { message: 'Stok minimum tidak boleh kurang dari 0' })
  minimumStock!: number;
}

/**
 * Body penyesuaian stok manual (stok masuk/keluar).
 * `type` dan `createdBy` TIDAK diterima dari body: jenis movement ditentukan
 * endpoint dan user diambil dari JWT. Jumlah wajib bilangan bulat positif.
 */
export class AdjustConsumableStockDto {
  @IsInt({ message: 'Jumlah stok harus berupa bilangan bulat' })
  @Min(1, { message: 'Jumlah stok harus lebih dari 0' })
  quantity!: number;

  @IsOptional()
  @Trim()
  @IsString({ message: 'Keterangan harus berupa teks' })
  @MaxLength(500, { message: 'Keterangan maksimal 500 karakter' })
  notes?: string | null;
}

export class ListConsumableStocksQueryDto extends SearchQueryDto {
  @IsOptional()
  @IsUUID('all', { message: 'Tipe barang harus berupa UUID yang valid' })
  itemTypeId?: string;

  /** true = hanya stok yang <= minimum_stock */
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'Filter stok menipis harus berupa boolean' })
  lowStock?: boolean;
}

export type ConsumableStockStatusFilter = 'ALL' | 'LOW' | 'SAFE';

/**
 * Query ekspor stok BHP. Tidak memakai pagination: seluruh baris yang lolos
 * filter diekspor. `stockStatus` memetakan filter UI Semua/Menipis/Aman.
 */
export class ExportConsumableStocksQueryDto extends SearchQueryDto {
  @IsOptional()
  @IsUUID('all', { message: 'Tipe barang harus berupa UUID yang valid' })
  itemTypeId?: string;

  @IsOptional()
  @IsIn(['ALL', 'LOW', 'SAFE'], {
    message: 'Status stok harus salah satu dari: ALL, LOW, SAFE',
  })
  stockStatus?: ConsumableStockStatusFilter;

  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' || value === true
      ? true
      : value === 'false' || value === false
        ? false
        : value,
  )
  @IsBoolean({ message: 'Sertakan riwayat harus berupa boolean' })
  includeMovements?: boolean;

  /** Filter jenis movement pada worksheet riwayat (opsional). */
  @IsOptional()
  @IsEnum(StockMovementType, {
    message: 'Jenis movement harus STOCK_IN atau STOCK_OUT',
  })
  movementType?: StockMovementType;
}

/** Riwayat stok dengan filter jenis dan pagination. */
export class ListConsumableStockMovementsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(StockMovementType, {
    message: 'Jenis movement harus STOCK_IN atau STOCK_OUT',
  })
  type?: StockMovementType;
}
