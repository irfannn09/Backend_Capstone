import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { Trim } from '../../common/decorators/trim.decorator';
import { BARCODE_MAX_LENGTH } from '../../common/utils/barcode.util';

/** Query untuk memindai/mencari barcode unit pada konteks handover. */
export class ResolveHandoverBarcodeQueryDto {
  @Trim()
  @IsNotEmpty({ message: 'Barcode wajib diisi' })
  @IsString({ message: 'Barcode harus berupa teks' })
  @MaxLength(BARCODE_MAX_LENGTH, {
    message: `Barcode maksimal ${BARCODE_MAX_LENGTH} karakter`,
  })
  barcode!: string;
}
