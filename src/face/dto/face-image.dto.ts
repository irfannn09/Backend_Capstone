import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

/**
 * Foto wajah (base64 / data URL) untuk ekstraksi template maupun verifikasi.
 * Gambar hanya diteruskan ke service face dan tidak pernah disimpan di database.
 */
export class FaceImageDto {
  @IsString({ message: 'Foto wajah harus berupa teks base64' })
  @IsNotEmpty({ message: 'Foto wajah tidak boleh kosong' })
  @MaxLength(5_000_000, {
    message: 'Foto wajah terlalu besar (maksimal 5.000.000 karakter)',
  })
  readonly faceImage!: string;
}
