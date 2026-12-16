import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '../enums';
import { JwtAuthGuard } from './jwt-auth.guard';
import { ALLOW_MUST_CHANGE_PASSWORD_KEY } from '../decorators/allow-must-change-password.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

describe('JwtAuthGuard (tokenVersion & must_change_password)', () => {
  const userId = '3b241101-e2bb-4255-8caf-4136c566a962';
  let jwt: JwtService;

  beforeAll(() => {
    jwt = new JwtService({
      secret: 'unit-test-secret-yang-sangat-panjang-minimal-32-karakter',
      signOptions: { algorithm: 'HS256', expiresIn: '1h' },
    });
  });

  function makeContext(token: string, opts?: { isPublic?: boolean; allowMustChange?: boolean }) {
    const req: { headers: Record<string, string>; user?: unknown } = {
      headers: { authorization: `Bearer ${token}` },
    };
    const reflector = {
      getAllAndOverride: jest.fn((key: string) => {
        if (key === IS_PUBLIC_KEY) return opts?.isPublic ?? false;
        if (key === ALLOW_MUST_CHANGE_PASSWORD_KEY) return opts?.allowMustChange ?? false;
        return false;
      }),
    } as unknown as Reflector;
    const context = {
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext;
    return { context, reflector, req };
  }

  it('menolak token lama ketika tokenVersion di DB sudah naik setelah reset password', async () => {
    const oldToken = await jwt.signAsync({ userId, role: UserRole.SISWA, tokenVersion: 0 });
    const users = {
      findAuthUser: jest.fn().mockResolvedValue({
        userId,
        role: UserRole.SISWA,
        mustChangePassword: true,
        tokenVersion: 1,
      }),
    };
    const { context, reflector } = makeContext(oldToken, { allowMustChange: true });
    const guard = new JwtAuthGuard(reflector, jwt, users as any);

    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it('menolak token tanpa klaim tokenVersion', async () => {
    const legacyToken = await jwt.signAsync({ userId, role: UserRole.SISWA });
    const users = { findAuthUser: jest.fn() };
    const { context, reflector } = makeContext(legacyToken);
    const guard = new JwtAuthGuard(reflector, jwt, users as any);

    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    expect(users.findAuthUser).not.toHaveBeenCalled();
  });

  it('memblokir endpoint biasa bila mustChangePassword = true meski tokenVersion cocok', async () => {
    const token = await jwt.signAsync({ userId, role: UserRole.SISWA, tokenVersion: 1 });
    const users = {
      findAuthUser: jest.fn().mockResolvedValue({
        userId,
        role: UserRole.SISWA,
        mustChangePassword: true,
        tokenVersion: 1,
      }),
    };
    const { context, reflector } = makeContext(token, { allowMustChange: false });
    const guard = new JwtAuthGuard(reflector, jwt, users as any);

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('mengizinkan endpoint @AllowMustChangePassword bila tokenVersion cocok', async () => {
    const token = await jwt.signAsync({ userId, role: UserRole.SISWA, tokenVersion: 1 });
    const users = {
      findAuthUser: jest.fn().mockResolvedValue({
        userId,
        role: UserRole.SISWA,
        mustChangePassword: true,
        tokenVersion: 1,
      }),
    };
    const { context, reflector, req } = makeContext(token, { allowMustChange: true });
    const guard = new JwtAuthGuard(reflector, jwt, users as any);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.user).toEqual({
      userId,
      role: UserRole.SISWA,
      mustChangePassword: true,
      tokenVersion: 1,
    });
  });
});
