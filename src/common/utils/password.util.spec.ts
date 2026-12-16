import {
  comparePassword,
  generateTemporaryPassword,
  hashPassword,
} from './password.util';

describe('password util (bcrypt & temporary password)', () => {
  beforeAll(() => {
    process.env.BCRYPT_ROUNDS = '4';
  });

  it('hash bukan plaintext, dapat diverifikasi, dan salt berbeda', async () => {
    const a = await hashPassword('Rahasia123');
    const b = await hashPassword('Rahasia123');
    expect(a).not.toContain('Rahasia123');
    expect(a).toMatch(/^\$2[aby]\$/);
    expect(a).not.toBe(b);
    expect(await comparePassword('Rahasia123', a)).toBe(true);
    expect(await comparePassword('salah', a)).toBe(false);
  });

  it('generateTemporaryPassword menghasilkan password acak kuat minimal 12 karakter', () => {
    const samples = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const pw = generateTemporaryPassword();
      expect(pw.length).toBe(12);
      expect(pw).toMatch(/[A-Z]/);
      expect(pw).toMatch(/[a-z]/);
      expect(pw).toMatch(/[0-9]/);
      expect(pw).toMatch(/[!@#$%&*?]/);
      expect(pw).not.toMatch(/[0OlI1]/);
      samples.add(pw);
    }
    expect(samples.size).toBe(20);
  });
});
