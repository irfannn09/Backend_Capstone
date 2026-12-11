import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { HttpFaceVerificationProvider } from './http-face-verification.provider';
import { MockFaceVerificationProvider } from './mock-face-verification.provider';

const TEMPLATE = '[0.03,0.06,0.05,0.1,0.12,0.14,0.16,0.18,0.1,0.16]';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function dataUrl(bytes: Buffer, mimeType = 'image/jpeg'): string {
  return `data:${mimeType};base64,${bytes.toString('base64')}`;
}

describe('HttpFaceVerificationProvider', () => {
  afterEach(() => jest.restoreAllMocks());

  it('mengirim multipart/form-data ke /face/verify dan memetakan distance ke score', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({
        success: true,
        verified: true,
        distance: 0.006,
        threshold: 0.01,
        facesDetected: 1,
        warning: null,
      }),
    );
    const provider = new HttpFaceVerificationProvider(
      'http://127.0.0.1:8000/',
      'rahasia',
      5000,
    );

    const result = await provider.verify({
      faceTemplate: TEMPLATE,
      faceImage: dataUrl(Buffer.from('gambar-wajah'), 'image/png'),
    });

    expect(result).toEqual({ success: true, score: 0.006 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:8000/face/verify');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({ Authorization: 'Bearer rahasia' });
    expect(init?.body).toBeInstanceOf(FormData);

    const form = init?.body as FormData;
    expect(form.get('faceTemplate')).toBe(TEMPLATE);
    const image = form.get('image') as File;
    expect(image.type).toBe('image/png');
    expect(image.name).toBe('face.png');
    expect(Buffer.from(await image.arrayBuffer()).toString()).toBe(
      'gambar-wajah',
    );
  });

  it('menerima raw base64 tanpa prefix dan memakai image/jpeg default', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsonResponse({ verified: false, distance: 0.033 }));
    const provider = new HttpFaceVerificationProvider(
      'http://127.0.0.1:8000',
      undefined,
      5000,
    );

    const result = await provider.verify({
      faceTemplate: TEMPLATE,
      faceImage: Buffer.from('gambar-raw').toString('base64'),
    });

    expect(result).toEqual({ success: false, score: 0.033 });
    const init = fetchSpy.mock.calls[0][1];
    const image = (init?.body as FormData).get('image') as File;
    expect(image.type).toBe('image/jpeg');
    expect(image.name).toBe('face.jpg');
    expect(Buffer.from(await image.arrayBuffer()).toString()).toBe('gambar-raw');
  });

  it('HTTP 400 dari FastAPI (mis. tanpa wajah) -> 400 dengan detail', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsonResponse({ detail: 'Wajah tidak ditemukan pada gambar.' }, 400));
    const provider = new HttpFaceVerificationProvider(
      'http://127.0.0.1:8000',
      undefined,
      5000,
    );

    const error = await provider
      .verify({ faceTemplate: TEMPLATE, faceImage: dataUrl(Buffer.from('x')) })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      message: 'Wajah tidak ditemukan pada gambar.',
      code: 'FACE_IMAGE_INVALID',
    });
  });

  it('response tidak valid -> FACE_SERVICE_UNAVAILABLE', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        jsonResponse({ success: true, verified: 'ya', distance: 0.1 }),
      );
    const provider = new HttpFaceVerificationProvider(
      'http://127.0.0.1:8000',
      undefined,
      5000,
    );

    const error = await provider
      .verify({ faceTemplate: TEMPLATE, faceImage: dataUrl(Buffer.from('x')) })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).getResponse()).toMatchObject({
      code: 'FACE_SERVICE_UNAVAILABLE',
    });
  });

  it('service mati / fetch gagal -> FACE_SERVICE_UNAVAILABLE, bukan verified', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('ECONNREFUSED'));
    const provider = new HttpFaceVerificationProvider(
      'http://127.0.0.1:8000',
      undefined,
      5000,
    );

    await expect(
      provider.verify({
        faceTemplate: TEMPLATE,
        faceImage: dataUrl(Buffer.from('x')),
      }),
    ).rejects.toMatchObject({
      response: { code: 'FACE_SERVICE_UNAVAILABLE' },
    });
  });

  it('FACE_SERVICE_URL kosong -> FACE_SERVICE_UNAVAILABLE tanpa memanggil fetch', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const provider = new HttpFaceVerificationProvider(undefined, undefined, 5000);

    await expect(
      provider.verify({
        faceTemplate: TEMPLATE,
        faceImage: dataUrl(Buffer.from('x')),
      }),
    ).rejects.toMatchObject({
      response: { code: 'FACE_SERVICE_UNAVAILABLE' },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('faceImage bukan base64 -> 400 FACE_IMAGE_INVALID', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const provider = new HttpFaceVerificationProvider(
      'http://127.0.0.1:8000',
      undefined,
      5000,
    );

    const error = await provider
      .verify({ faceTemplate: TEMPLATE, faceImage: 'bukan base64!!' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: 'FACE_IMAGE_INVALID',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('MockFaceVerificationProvider', () => {
  it('tetap tersedia untuk development/test', async () => {
    const provider = new MockFaceVerificationProvider();

    await expect(
      provider.verify({ faceTemplate: TEMPLATE, faceImage: 'MOCK_FACE_OK' }),
    ).resolves.toEqual({ success: true, score: 1 });
    await expect(
      provider.verify({ faceTemplate: TEMPLATE, faceImage: 'lain' }),
    ).resolves.toEqual({ success: false, score: 0 });
  });
});
