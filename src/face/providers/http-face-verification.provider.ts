import {
  BadRequestException,
  HttpException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  FaceVerificationInput,
  FaceVerificationOutcome,
  FaceVerificationProvider,
} from './face-verification.provider';
import {
  parseFaceImage,
  readFaceServiceErrorDetail,
} from './face-image.util';

/**
 * Adapter ke FastAPI face verification service (Stage 6).
 *
 *   POST {FACE_SERVICE_URL}/face/verify   Authorization: Bearer {FACE_SERVICE_TOKEN} (opsional)
 *   body     : multipart/form-data
 *              - image        : file gambar wajah
 *              - faceTemplate : JSON string berisi 10 nilai histogram LBP
 *   response : { success, verified, distance, threshold, facesDetected, warning }
 *
 * NestJS TIDAK menghitung deteksi/preprocessing/LBP/Chi-Square. Semua proses
 * tetap di FastAPI; provider hanya mengirim gambar + template tersimpan.
 *
 * Catatan mapping: `distance` (Chi-Square, semakin kecil semakin mirip) dipetakan
 * ke `FaceVerificationOutcome.score` agar kontrak provider yang sudah ada tidak
 * berubah. Tidak ada kode lain yang menganggap `score` sebagai similarity 0..1.
 */
export class HttpFaceVerificationProvider extends FaceVerificationProvider {
  private readonly logger = new Logger('FaceVerification');

  constructor(
    private readonly baseUrl: string | undefined,
    private readonly token: string | undefined,
    private readonly timeoutMs: number,
  ) {
    super();
  }

  async verify(input: FaceVerificationInput): Promise<FaceVerificationOutcome> {
    if (!this.baseUrl) {
      throw this.unavailable('Layanan verifikasi wajah belum dikonfigurasi');
    }

    const image = parseFaceImage(input.faceImage);
    const form = new FormData();
    form.append(
      'image',
      new Blob([image.bytes as unknown as BlobPart], { type: image.mimeType }),
      image.filename,
    );
    form.append('faceTemplate', input.faceTemplate);

    const timeout =
      Number.isFinite(this.timeoutMs) && this.timeoutMs > 0
        ? this.timeoutMs
        : 10_000;

    try {
      const response = await fetch(
        `${this.baseUrl.replace(/\/+$/, '')}/face/verify`,
        {
          method: 'POST',
          headers: this.token
            ? { Authorization: `Bearer ${this.token}` }
            : undefined,
          body: form,
          signal: AbortSignal.timeout(timeout),
        },
      );

      if (!response.ok) {
        throw await this.mapHttpError(response);
      }

      const body = (await response.json()) as {
        verified?: unknown;
        distance?: unknown;
        threshold?: unknown;
      };
      if (
        typeof body?.verified !== 'boolean' ||
        typeof body.distance !== 'number' ||
        !Number.isFinite(body.distance)
      ) {
        throw new Error('Face service mengembalikan response tidak valid');
      }

      this.logger.debug(
        `Face verification: verified=${body.verified} distance=${body.distance}`,
      );
      return { success: body.verified, score: body.distance };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      // Jangan pernah mencatat faceImage/base64 ke log.
      this.logger.error(
        `Face service tidak dapat diproses: ${(error as Error).message}`,
      );
      throw this.unavailable('Layanan verifikasi wajah tidak dapat dihubungi');
    }
  }

  /**
   * FastAPI mengembalikan 400 untuk gambar tanpa wajah / template tidak valid.
   * Pesan `detail` diteruskan agar Flutter dapat menampilkan error yang jelas.
   * Error 5xx / koneksi tetap dipetakan ke 503 FACE_SERVICE_UNAVAILABLE.
   */
  private async mapHttpError(response: Response): Promise<HttpException> {
    if (response.status >= 400 && response.status < 500) {
      const detail = await readFaceServiceErrorDetail(response);
      return new BadRequestException({
        message:
          detail ?? 'Gambar wajah tidak dapat diproses oleh layanan wajah.',
        code: 'FACE_IMAGE_INVALID',
      });
    }
    return this.unavailable('Layanan verifikasi wajah tidak dapat dihubungi');
  }

  private unavailable(message: string): ServiceUnavailableException {
    return new ServiceUnavailableException({
      message,
      code: 'FACE_SERVICE_UNAVAILABLE',
    });
  }
}
