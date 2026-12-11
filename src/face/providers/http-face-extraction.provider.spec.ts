import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { HttpFaceExtractionProvider } from './http-face-extraction.provider';

const TEMPLATE = [0.03, 0.06, 0.05, 0.1, 0.12, 0.14, 0.16, 0.18, 0.1, 0.16];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function dataUrl(bytes: Buffer, mimeType = 'image/jpeg'): string {
  return `data:${mimeType};base64,${bytes.toString('base64')}`;
}

describe('HttpFaceExtractionProvider', () => {
  afterEach(() => jest.restoreAllMocks());

  it('mengirim multipart/form-data ke /face/extract-template dan mengembalikan template', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({
        success: true,
        faceTemplate: TEMPLATE,
        facesDetected: 1,
        warning: null,
      }),
    );
    const provider = new HttpFaceExtractionProvider(
      'http://127.0.0.1:8000/',
      'rahasia',
      5000,
    );

    const result = await provider.extract({
      faceImage: dataUrl(Buffer.from('gambar-wajah'), 'image/png'),
    });

    expect(result).toEqual({
      faceTemplate: TEMPLATE,
      facesDetected: 1,
      warning: null,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:8000/face/extract-template');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({ Authorization: 'Bearer rahasia' });
    expect(init?.body).toBeInstanceOf(FormData);

    const image = (init?.body as FormData).get('image') as File;
    expect(image.type).toBe('image/png');
    expect(image.name).toBe('face.png');
    expect(Buffer.from(await image.arrayBuffer()).toString()).toBe(
      'gambar-wajah',
    );
  });

  it('HTTP 400 dari FastAPI (tanpa wajah) -> 400 dengan detail', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        jsonResponse({ detail: 'Wajah tidak ditemukan pada gambar.' }, 400),
      );
    const provider = new HttpFaceExtractionProvider(
      'http://127.0.0.1:8000',
      undefined,
      5000,
    );

    const error = await provider
      .extract({ faceImage: dataUrl(Buffer.from('x')) })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      message: 'Wajah tidak ditemukan pada gambar.',
      code: 'FACE_IMAGE_INVALID',
    });
  });

  it('template bukan 10 angka -> FACE_SERVICE_UNAVAILABLE', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({
        success: true,
        faceTemplate: [0.1, 0.2],
        facesDetected: 1,
      }),
    );
    const provider = new HttpFaceExtractionProvider(
      'http://127.0.0.1:8000',
      undefined,
      5000,
    );

    await expect(
      provider.extract({ faceImage: dataUrl(Buffer.from('x')) }),
    ).rejects.toMatchObject({
      response: { code: 'FACE_SERVICE_UNAVAILABLE' },
    });
  });

  it('service mati / fetch gagal -> FACE_SERVICE_UNAVAILABLE', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('ECONNREFUSED'));
    const provider = new HttpFaceExtractionProvider(
      'http://127.0.0.1:8000',
      undefined,
      5000,
    );

    await expect(
      provider.extract({ faceImage: dataUrl(Buffer.from('x')) }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('FACE_SERVICE_URL kosong -> 503 tanpa memanggil fetch', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const provider = new HttpFaceExtractionProvider(
      undefined,
      undefined,
      5000,
    );

    await expect(
      provider.extract({ faceImage: dataUrl(Buffer.from('x')) }),
    ).rejects.toMatchObject({
      response: { code: 'FACE_SERVICE_UNAVAILABLE' },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('faceImage bukan base64 -> 400 FACE_IMAGE_INVALID', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const provider = new HttpFaceExtractionProvider(
      'http://127.0.0.1:8000',
      undefined,
      5000,
    );

    const error = await provider
      .extract({ faceImage: 'bukan base64!!' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: 'FACE_IMAGE_INVALID',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
