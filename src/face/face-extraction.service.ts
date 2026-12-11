import { Injectable } from '@nestjs/common';
import {
  FaceExtractionOutcome,
  FaceExtractionProvider,
} from './providers/face-extraction.provider';

/** Menjalankan ekstraksi template wajah lewat provider (FastAPI), tanpa menyimpan gambar. */
@Injectable()
export class FaceExtractionService {
  constructor(private readonly provider: FaceExtractionProvider) {}

  extract(faceImage: string): Promise<FaceExtractionOutcome> {
    return this.provider.extract({ faceImage });
  }
}
