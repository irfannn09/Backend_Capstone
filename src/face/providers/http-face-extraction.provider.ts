import {
  BadRequestException,
  HttpException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  FaceExtractionInput,
  FaceExtractionOutcome,
  FaceExtractionProvider,
} from './face-extraction.provider';
import {
  parseFaceImage,
  readFaceServiceErrorDetail,
} from './face-image.util';

const FACE_TEMPLATE_BINS = 10;

/**
 * Adapter ke FastAPI `POST /face/extract-template`.
 *
 *   body     : multipart/form-data, field `image`
 *   response : { success, faceTemplate: number[10], facesDetected, warning }
 *
 * NestJS TIDAK menghitung LBP; template berasal sepenuhnya dari FastAPI.
 * Gambar hanya berada di memori dan tidak pernah dicatat ke log.
 */
export class HttpFaceExtractionProvider extends FaceExtractionProvider {
  private readonly logger = new Logger('FaceExtraction');

  constructor(
    private readonly baseUrl: string | undefined,
    private readonly token: string | undefined,
    private readonly timeoutMs: number,
  ) {
    super();
  }

  async extract(input: FaceExtractionInput): Promise<FaceExtractionOutcome> {
    if (!this.baseUrl) {
      throw this.unavailable('Layanan ekstraksi wajah belum dikonfigurasi');
    }

    const image = parseFaceImage(input.faceImage);
    const form = new FormData();
    form.append(
      'image',
      new Blob([image.bytes as unknown as BlobPart], { type: image.mimeType }),
      image.filename,
    );

    const timeout =
      Number.isFinite(this.timeoutMs) && this.timeoutMs > 0
        ? this.timeoutMs
        : 10_000;

    try {
      const response = await fetch(
        `${this.baseUrl.replace(/\/+$/, '')}/face/extract-template`,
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
        faceTemplate?: unknown;
        facesDetected?: unknown;
        warning?: unknown;
      };

      if (!this.isValidTemplate(body.faceTemplate)) {
        throw new Error('Face service mengembalikan template tidak valid');
      }

      const facesDetected =
        typeof body.facesDetected === 'number' &&
        Number.isFinite(body.facesDetected)
          ? body.facesDetected
          : 1;

      this.logger.debug(
        `Face extraction: facesDetected=${facesDetected} templateLength=${body.faceTemplate.length}`,
      );

      return {
        faceTemplate: body.faceTemplate.map((value) => Number(value)),
        facesDetected,
        warning: typeof body.warning === 'string' ? body.warning : null,
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      // Jangan pernah mencatat faceImage/base64 ke log.
      this.logger.error(
        `Face extraction tidak dapat diproses: ${(error as Error).message}`,
      );
      throw this.unavailable('Layanan ekstraksi wajah tidak dapat dihubungi');
    }
  }

  private isValidTemplate(value: unknown): value is number[] {
    return (
      Array.isArray(value) &&
      value.length === FACE_TEMPLATE_BINS &&
      value.every(
        (item) => typeof item === 'number' && Number.isFinite(item),
      )
    );
  }

  private async mapHttpError(response: Response): Promise<HttpException> {
    if (response.status >= 400 && response.status < 500) {
      const detail = await readFaceServiceErrorDetail(response);
      return new BadRequestException({
        message:
          detail ?? 'Gambar wajah tidak dapat diproses oleh layanan wajah.',
        code: 'FACE_IMAGE_INVALID',
      });
    }
    return this.unavailable('Layanan ekstraksi wajah tidak dapat dihubungi');
  }

  private unavailable(message: string): ServiceUnavailableException {
    return new ServiceUnavailableException({
      message,
      code: 'FACE_SERVICE_UNAVAILABLE',
    });
  }
}
