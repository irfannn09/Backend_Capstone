import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { SearchQueryDto } from '../../common/dto/search-query.dto';
import { Trim } from '../../common/decorators/trim.decorator';

export class CreateConsumableStockDto {
  @IsUUID('all', { message: 'Tipe barang harus berupa UUID yang valid' })
  itemTypeId: string;

  /** Stok awal. Tidak boleh negatif. */
  @IsInt({ message: 'Stok saat ini harus berupa bilangan bulat' })
  @Min(0, { message: 'Stok saat ini tidak boleh kurang dari 0' })
  currentStock: number;

  @IsInt({ message: 'Stok minimum harus berupa bilangan bulat' })
  @Min(0, { message: 'Stok minimum tidak boleh kurang dari 0' })
  minimumStock: number;
}

/**
 * current_stock SENGAJA tidak dapat diubah di sini: perubahan stok harus lewat
 * stock_movements (Sprint 9) agar tercatat.
 */
export class UpdateConsumableStockDto {
  @IsInt({ message: 'Stok minimum harus berupa bilangan bulat' })
  @Min(0, { message: 'Stok minimum tidak boleh kurang dari 0' })
  minimumStock: number;
}

/**
 * Body penyesuaian stok manual (stok masuk/keluar).
 * `type` dan `createdBy` TIDAK diterima dari body: jenis movement ditentukan
 * endpoint dan user diambil dari JWT. Jumlah wajib bilangan bulat positif.
 */
export class AdjustConsumableStockDto {
  @IsInt({ message: 'Jumlah stok harus berupa bilangan bulat' })
  @Min(1, { message: 'Jumlah stok harus lebih dari 0' })
  quantity: number;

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
