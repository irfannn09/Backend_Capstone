export interface FaceExtractionInput {
  /** Foto wajah dari client (base64 / data URL). Tidak pernah disimpan. */
  faceImage: string;
}

export interface FaceExtractionOutcome {
  /** 10 nilai histogram LBP yang dihasilkan service face. */
  faceTemplate: number[];
  facesDetected: number;
  warning?: string | null;
}

/**
 * Titik integrasi ekstraksi template wajah. Backend TIDAK menghitung LBP;
 * seluruh proses tetap dilakukan oleh service face (FastAPI).
 */
export abstract class FaceExtractionProvider {
  abstract extract(input: FaceExtractionInput): Promise<FaceExtractionOutcome>;
}
