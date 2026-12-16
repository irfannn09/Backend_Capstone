import { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { DataSource } from 'typeorm';
import { BorrowRequestStatus, UserRole } from '../src/common/enums';
import { BorrowRequest } from '../src/borrowings/entities/borrow-request.entity';
import { User } from '../src/users/entities/user.entity';
import { createTestApp, loginAs, resetDatabase, seedUser } from './utils/test-app';

describe('User management (e2e)', () => {
  let app: INestApplication;
  let admin: string;
  const http = () => request(app.getHttpServer());
  const asAdmin = (r: request.Test) => r.set('Authorization', `Bearer ${admin}`);

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase(app);
    await seedUser(app, { role: UserRole.ADMIN, email: 'admin@sekolah.id' });
    admin = await loginAs(app, 'admin@sekolah.id');
  });
  afterAll(async () => app.close());

  const siswa = { role: 'SISWA', name: 'Budi', password: 'Rahasia123', nis: '5001', className: 'X-A' };
  const guru = { role: 'GURU', name: 'Bu Sari', password: 'Rahasia123', nik: '7001', subject: 'IPA' };
  const sapras = { role: 'SAPRAS', name: 'Pak Dedi', password: 'Rahasia123', email: 'dedi@sekolah.id' };

  it('endpoint users tidak bisa diakses tanpa login', async () => {
    await http().post('/users').send(siswa).expect(401);
    await http().get('/users').expect(401);
  });

  it('Admin membuat SISWA (profile NIS + kelas, must_change_password = true, hash tersimpan)', async () => {
    const res = await asAdmin(http().post('/users')).send(siswa).expect(201);
    expect(res.body).toMatchObject({
      name: 'Budi', role: 'SISWA', isActive: true, mustChangePassword: true,
      profile: { nis: '5001', className: 'X-A', nik: null, subject: null },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|password_hash|Rahasia123/);

    const stored = await app.get(DataSource).getRepository(User)
      .createQueryBuilder('u').addSelect('u.passwordHash').where('u.id = :id', { id: res.body.id }).getOneOrFail();
    expect(stored.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(stored.passwordHash).not.toContain('Rahasia123');
  });

  it('Admin membuat GURU dan SAPRAS', async () => {
    const g = await asAdmin(http().post('/users')).send(guru).expect(201);
    expect(g.body.profile).toMatchObject({ nik: '7001', subject: 'IPA', nis: null });
    const s = await asAdmin(http().post('/users')).send(sapras).expect(201);
    expect(s.body).toMatchObject({ role: 'SAPRAS', email: 'dedi@sekolah.id', profile: null });
  });

  it('user baru bisa login dengan password awal lalu dipaksa ganti', async () => {
    const res = await http().post('/auth/login').send({ identifier: '5001', password: 'Rahasia123' }).expect(200);
    expect(res.body.mustChangePassword).toBe(true);
  });

  it('role ADMIN tidak bisa dibuat lewat API; role tak dikenal ditolak', async () => {
    await asAdmin(http().post('/users')).send({ role: 'ADMIN', name: 'x', password: 'Rahasia123', email: 'a2@s.id' }).expect(400);
    await asAdmin(http().post('/users')).send({ role: 'KEPSEK', name: 'x', password: 'Rahasia123' }).expect(400);
  });

  it('validasi data sesuai role (field wajib / mismatch ditolak)', async () => {
    const post = (b: object) => asAdmin(http().post('/users')).send(b);
    await post({ ...siswa, nis: undefined, name: 'a' }).expect(400); // NIS wajib
    await post({ ...siswa, nis: '5100', className: undefined }).expect(400); // kelas wajib
    await post({ ...guru, nik: undefined }).expect(400); // NIK wajib
    await post({ ...guru, nik: '7100', subject: undefined }).expect(400);
    await post({ role: 'SAPRAS', name: 'x', password: 'Rahasia123' }).expect(400); // email wajib
    await post({ ...siswa, nis: '5101', nik: '999' }).expect(400); // siswa + NIK = mismatch
    await post({ ...guru, nik: '7101', nis: '999' }).expect(400);
    await post({ ...sapras, email: 'z@s.id', nis: '1' }).expect(400); // sapras tanpa profile
    await post({ ...siswa, nis: '5102', password: 'pendek' }).expect(400);
    await post({ ...siswa, nis: '5103', isActive: false }).expect(400); // field asing
    await post({ ...siswa, nis: '5104', email: 'bukan-email' }).expect(400);
  });

  it('duplikat NIS / NIK / email -> 409', async () => {
    await asAdmin(http().post('/users')).send({ ...siswa, name: 'Dup' }).expect(409);
    await asAdmin(http().post('/users')).send({ ...guru, name: 'Dup' }).expect(409);
    await asAdmin(http().post('/users')).send({ ...sapras, name: 'Dup' }).expect(409);
    await asAdmin(http().post('/users')).send({ ...siswa, nis: '5200', email: 'DEDI@sekolah.id' }).expect(409); // email case-insensitive
  });

  it('list (filter, pagination), detail, UUID invalid, tidak ditemukan', async () => {
    const all = await asAdmin(http().get('/users')).expect(200);
    expect(all.body.meta.total).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(all.body)).not.toMatch(/passwordHash|password_hash/);
    const onlyGuru = await asAdmin(http().get('/users?role=GURU')).expect(200);
    expect(onlyGuru.body.data.every((u: { role: string }) => u.role === 'GURU')).toBe(true);
    const search = await asAdmin(http().get('/users?search=5001')).expect(200);
    expect(search.body.data).toHaveLength(1);
    await asAdmin(http().get('/users?limit=1000')).expect(400);
    await asAdmin(http().get('/users?role=HACKER')).expect(400);

    const id = search.body.data[0].id;
    await asAdmin(http().get(`/users/${id}`)).expect(200);
    await asAdmin(http().get('/users/bukan-uuid')).expect(400);
    await asAdmin(http().get('/users/3b241101-e2bb-4255-8caf-4136c566a962')).expect(404);
  });

  it('update: nama/profile sesuai role; ganti role & mismatch ditolak; duplikat 409', async () => {
    const list = await asAdmin(http().get('/users?search=5001')).expect(200);
    const id = list.body.data[0].id;
    const ok = await asAdmin(http().patch(`/users/${id}`)).send({ name: 'Budi Santoso', className: 'XI-B' }).expect(200);
    expect(ok.body).toMatchObject({ name: 'Budi Santoso', profile: { className: 'XI-B', nis: '5001' } });
    await asAdmin(http().patch(`/users/${id}`)).send({ role: 'ADMIN' }).expect(400);
    await asAdmin(http().patch(`/users/${id}`)).send({ subject: 'IPA' }).expect(400);
    await asAdmin(http().patch(`/users/${id}`)).send({ isActive: false }).expect(400);
    await asAdmin(http().patch(`/users/${id}`)).send({ passwordHash: 'x' }).expect(400);
    await asAdmin(http().patch(`/users/${id}`)).send({ nis: '5001' }).expect(200); // NIS milik sendiri
    await asAdmin(http().post('/users')).send({ ...siswa, nis: '5300', name: 'Lain' }).expect(201);
    await asAdmin(http().patch(`/users/${id}`)).send({ nis: '5300' }).expect(409);
  });

  it('SAPRAS: email tidak boleh dikosongkan, siswa boleh', async () => {
    const s = (await asAdmin(http().get('/users?role=SAPRAS')).expect(200)).body.data[0];
    await asAdmin(http().patch(`/users/${s.id}`)).send({ email: null }).expect(400);
    const sw = (await asAdmin(http().get('/users?search=5300')).expect(200)).body.data[0];
    await asAdmin(http().patch(`/users/${sw.id}`)).send({ email: 'lain@sekolah.id' }).expect(200);
    const cleared = await asAdmin(http().patch(`/users/${sw.id}`)).send({ email: null }).expect(200);
    expect(cleared.body.email).toBeNull();
  });

  it('nonaktifkan user: tidak bisa login, data tidak dihapus; aktifkan kembali', async () => {
    await asAdmin(http().post('/users')).send({ ...siswa, nis: '5400', name: 'Nonaktif' }).expect(201);
    const id = (await asAdmin(http().get('/users?search=5400'))).body.data[0].id;
    await asAdmin(http().patch(`/users/${id}/status`)).send({ isActive: false }).expect(200);
    await http().post('/auth/login').send({ identifier: '5400', password: 'Rahasia123' }).expect(403);
    const still = await asAdmin(http().get(`/users/${id}`)).expect(200); // masih ada di DB
    expect(still.body.isActive).toBe(false);
    await asAdmin(http().patch(`/users/${id}/status`)).send({ isActive: true }).expect(200);
    await http().post('/auth/login').send({ identifier: '5400', password: 'Rahasia123' }).expect(200);
    await asAdmin(http().patch(`/users/${id}/status`)).send({ isActive: 'ya' }).expect(400);
  });

  it('Admin tidak bisa menonaktifkan akunnya sendiri', async () => {
    const me = (await asAdmin(http().get('/auth/me')).expect(200)).body.user;
    await asAdmin(http().patch(`/users/${me.id}/status`)).send({ isActive: false }).expect(400);
  });

  describe('reset password oleh Admin (POST /users/:id/reset-password)', () => {
    it('alur lengkap: reset user aktif -> invalidasi token lama -> wajib ganti password -> login password baru, tanpa bocor di GET/DB', async () => {
      const created = await asAdmin(http().post('/users'))
        .send({ ...siswa, nis: '5500', name: 'Reset Target', className: 'XII-RPL' })
        .expect(201);
      const id = created.body.id as string;

      // User mengganti password awal agar must_change_password = false terlebih dahulu
      const initialToken = await loginAs(app, '5500', 'Rahasia123');
      const changedInitial = await http()
        .post('/auth/change-password')
        .set('Authorization', `Bearer ${initialToken}`)
        .send({ currentPassword: 'Rahasia123', newPassword: 'Sudahganti99' })
        .expect(200);
      const oldValidToken = changedInitial.body.accessToken as string;
      await http().get('/profiles/me').set('Authorization', `Bearer ${oldValidToken}`).expect(200);

      // 1. Admin mereset password pengguna aktif
      const resetRes = await asAdmin(http().post(`/users/${id}/reset-password`)).expect(200);
      const tempPassword = resetRes.body.temporaryPassword as string;
      expect(typeof tempPassword).toBe('string');
      expect(tempPassword.length).toBeGreaterThanOrEqual(8);
      expect(resetRes.body.mustChangePassword).toBe(true);
      expect(resetRes.body.user).toMatchObject({
        id,
        name: 'Reset Target',
        role: 'SISWA',
        isActive: true,
        mustChangePassword: true,
        profile: { nis: '5500', className: 'XII-RPL', nik: null, subject: null },
      });

      // Sesi Admin tetap aktif setelah mereset pengguna lain
      await asAdmin(http().get('/auth/me')).expect(200);

      // 16. Password sementara tidak muncul di GET /users, GET /users/:id, dan tidak disimpan plaintext di DB
      const detail = await asAdmin(http().get(`/users/${id}`)).expect(200);
      expect(JSON.stringify(detail.body)).not.toContain(tempPassword);
      expect(JSON.stringify(detail.body)).not.toMatch(/passwordHash|temporaryPassword/);
      const listed = await asAdmin(http().get('/users?search=5500')).expect(200);
      expect(JSON.stringify(listed.body)).not.toContain(tempPassword);
      const stored = await app.get(DataSource).getRepository(User)
        .createQueryBuilder('u')
        .addSelect('u.passwordHash')
        .where('u.id = :id', { id })
        .getOneOrFail();
      expect(stored.passwordHash).toMatch(/^\$2[aby]\$/);
      expect(stored.passwordHash).not.toContain(tempPassword);
      expect(stored.mustChangePassword).toBe(true);

      // 15. Token lama langsung invalid setelah reset (termasuk /auth/me dan /auth/change-password)
      await http().get('/auth/me').set('Authorization', `Bearer ${oldValidToken}`).expect(401);
      await http().get('/profiles/me').set('Authorization', `Bearer ${oldValidToken}`).expect(401);
      await http()
        .post('/auth/change-password')
        .set('Authorization', `Bearer ${oldValidToken}`)
        .send({ currentPassword: tempPassword, newPassword: 'PasswordBaru789' })
        .expect(401);

      // 9. Password lama tidak dapat digunakan untuk login
      await http().post('/auth/login').send({ identifier: '5500', password: 'Sudahganti99' }).expect(401);

      // 8 & 10. Password sementara bisa login dan mustChangePassword = true
      const tempLogin = await http()
        .post('/auth/login')
        .send({ identifier: '5500', password: tempPassword })
        .expect(200);
      expect(tempLogin.body.mustChangePassword).toBe(true);
      const tempToken = tempLogin.body.accessToken as string;

      // 11. Pengguna tidak dapat mengakses fitur utama sebelum mengganti password
      const blockedProfile = await http()
        .get('/profiles/me')
        .set('Authorization', `Bearer ${tempToken}`)
        .expect(403);
      expect(blockedProfile.body.code).toBe('MUST_CHANGE_PASSWORD');
      await http().get('/item-types').set('Authorization', `Bearer ${tempToken}`).expect(403);
      // Endpoint /auth/me tetap diizinkan selama wajib ganti password
      await http().get('/auth/me').set('Authorization', `Bearer ${tempToken}`).expect(200);

      // 12 & 13. Pengguna mengganti password -> must_change_password = false, dapat token baru
      const changeRes = await http()
        .post('/auth/change-password')
        .set('Authorization', `Bearer ${tempToken}`)
        .send({ currentPassword: tempPassword, newPassword: 'PasswordBaru789' })
        .expect(200);
      expect(changeRes.body.mustChangePassword).toBe(false);
      expect(changeRes.body.accessToken).toEqual(expect.any(String));

      // Token sementara sebelum ganti password sudah tidak berlaku; token baru bisa akses fitur normal
      await http().get('/profiles/me').set('Authorization', `Bearer ${tempToken}`).expect(401);
      await http()
        .get('/profiles/me')
        .set('Authorization', `Bearer ${changeRes.body.accessToken}`)
        .expect(200);

      // 14. Password baru dapat dipakai login (mustChangePassword = false), password sementara ditolak
      await http().post('/auth/login').send({ identifier: '5500', password: tempPassword }).expect(401);
      const newLogin = await http()
        .post('/auth/login')
        .send({ identifier: '5500', password: 'PasswordBaru789' })
        .expect(200);
      expect(newLogin.body.mustChangePassword).toBe(false);
    });

    it('SISWA, GURU, dan SAPRAS tidak dapat mereset password (403)', async () => {
      const target = await seedUser(app, {
        role: UserRole.SISWA,
        nis: '5501',
        className: 'XI-A',
        mustChangePassword: false,
      });
      await seedUser(app, { role: UserRole.SISWA, nis: '5502', className: 'XI-B', mustChangePassword: false });
      await seedUser(app, { role: UserRole.GURU, nik: '7502', subject: 'Fisika', mustChangePassword: false });
      await seedUser(app, { role: UserRole.SAPRAS, email: 'sapras.reset@sekolah.id', mustChangePassword: false });

      const siswaToken = await loginAs(app, '5502');
      const guruToken = await loginAs(app, '7502');
      const saprasToken = await loginAs(app, 'sapras.reset@sekolah.id');

      await http().post(`/users/${target.id}/reset-password`).set('Authorization', `Bearer ${siswaToken}`).expect(403);
      await http().post(`/users/${target.id}/reset-password`).set('Authorization', `Bearer ${guruToken}`).expect(403);
      await http().post(`/users/${target.id}/reset-password`).set('Authorization', `Bearer ${saprasToken}`).expect(403);
      await http().post(`/users/${target.id}/reset-password`).expect(401);
    });

    it('menolak user tidak ditemukan (404), user sudah dihapus (404), dan user nonaktif (400 tanpa mengaktifkan kembali)', async () => {
      // 5. Tidak ditemukan
      await asAdmin(http().post('/users/3b241101-e2bb-4255-8caf-4136c566a962/reset-password')).expect(404);
      await asAdmin(http().post('/users/bukan-uuid/reset-password')).expect(400);

      // 6. User sudah dihapus (soft delete)
      const deletedTarget = await seedUser(app, {
        role: UserRole.SISWA,
        nis: '5503',
        className: 'XI-C',
        mustChangePassword: false,
      });
      await asAdmin(http().delete(`/users/${deletedTarget.id}`)).expect(204);
      await asAdmin(http().post(`/users/${deletedTarget.id}/reset-password`)).expect(404);

      // 7. User nonaktif ditolak dan TIDAK diaktifkan kembali
      const inactiveTarget = await seedUser(app, {
        role: UserRole.GURU,
        nik: '7504',
        subject: 'Kimia',
        isActive: false,
        mustChangePassword: false,
      });
      await asAdmin(http().post(`/users/${inactiveTarget.id}/reset-password`)).expect(400);

      const stillInactive = await app.get(DataSource).getRepository(User).findOneByOrFail({ id: inactiveTarget.id });
      expect(stillInactive.isActive).toBe(false);
      expect(stillInactive.mustChangePassword).toBe(false);
    });
  });

  it('hapus user tanpa riwayat: hilang dari list, login ditolak, hapus ulang ditolak', async () => {
    await asAdmin(http().post('/users')).send({ ...siswa, nis: '5600', name: 'Hapus Tanpa Riwayat' }).expect(201);
    const id = (await asAdmin(http().get('/users?search=5600')).expect(200)).body.data[0].id;

    await asAdmin(http().delete(`/users/${id}`)).expect(204);

    await asAdmin(http().get(`/users/${id}`)).expect(404);
    expect((await asAdmin(http().get('/users?search=5600')).expect(200)).body.data).toHaveLength(0);
    await http().post('/auth/login').send({ identifier: '5600', password: 'Rahasia123' }).expect(401);

    // Penghapusan berulang tidak boleh berhasil.
    await asAdmin(http().delete(`/users/${id}`)).expect(404);
    await asAdmin(http().delete('/users/bukan-uuid')).expect(400);
  });

  it('hapus user dengan riwayat peminjaman: riwayat & identitas peminjam tetap ada', async () => {
    const created = await asAdmin(http().post('/users'))
      .send({ ...siswa, nis: '5700', name: 'Hapus Dengan Riwayat' }).expect(201);
    const id = created.body.id as string;

    const ds = app.get(DataSource);
    const request = await ds.getRepository(BorrowRequest).save(
      ds.getRepository(BorrowRequest).create({
        userId: id,
        requestCode: 'REQ-DELETE-5700',
        startAt: new Date(Date.now() + 3_600_000),
        endAt: new Date(Date.now() + 7_200_000),
        purpose: 'Uji retensi riwayat setelah user dihapus',
        status: BorrowRequestStatus.WAITING_APPROVAL,
      }),
    );

    await asAdmin(http().delete(`/users/${id}`)).expect(204);

    const history = await ds.getRepository(BorrowRequest).findOne({
      where: { id: request.id },
      relations: { user: true },
    });
    expect(history).not.toBeNull();
    expect(history!.user.name).toBe('Hapus Dengan Riwayat');
    expect(history!.userId).toBe(id);

    const deletedUser = await ds.getRepository(User).findOneByOrFail({ id });
    expect(deletedUser.deletedAt).not.toBeNull();
    expect(deletedUser.isActive).toBe(false);
    await http().post('/auth/login').send({ identifier: '5700', password: 'Rahasia123' }).expect(401);
  });

  it('token lama milik user yang dihapus langsung ditolak', async () => {
    const victim = await seedUser(app, {
      role: UserRole.GURU,
      name: 'Token Hapus',
      nik: '7800',
      mustChangePassword: false,
    });
    const token = await loginAs(app, '7800');
    await http().get('/auth/me').set('Authorization', `Bearer ${token}`).expect(200);

    await asAdmin(http().delete(`/users/${victim.id}`)).expect(204);

    await http().get('/auth/me').set('Authorization', `Bearer ${token}`).expect(401);
  });

  it('hapus user: tanpa login 401, selain ADMIN 403, data tetap ada', async () => {
    await asAdmin(http().post('/users')).send({ ...siswa, nis: '5800', name: 'Tidak Boleh Dihapus' }).expect(201);
    const id = (await asAdmin(http().get('/users?search=5800')).expect(200)).body.data[0].id;

    await http().delete(`/users/${id}`).expect(401);

    const saprasToken = await loginAs(app, 'dedi@sekolah.id', 'Rahasia123');
    await http().delete(`/users/${id}`).set('Authorization', `Bearer ${saprasToken}`).expect(403);

    await asAdmin(http().get(`/users/${id}`)).expect(200);
  });

  it('Admin tidak bisa menghapus akunnya sendiri', async () => {
    const me = (await asAdmin(http().get('/auth/me')).expect(200)).body.user;
    await asAdmin(http().delete(`/users/${me.id}`)).expect(400);
  });

  it('administrator aktif terakhir tetap terlindungi dari penghapusan', async () => {
    const me = (await asAdmin(http().get('/auth/me')).expect(200)).body.user;
    const ds = app.get(DataSource);
    const otherAdmins = await ds.getRepository(User)
      .createQueryBuilder('u')
      .where('u.deletedAt IS NULL')
      .andWhere('u.id <> :id', { id: me.id })
      .andWhere('u.roleId = (SELECT id FROM roles WHERE name = :role)', { role: UserRole.ADMIN })
      .getCount();
    expect(otherAdmins).toBe(0);

    await asAdmin(http().delete(`/users/${me.id}`)).expect(400);
    const stillActive = await ds.getRepository(User).findOneByOrFail({ id: me.id });
    expect(stillActive.deletedAt).toBeNull();
    expect(stillActive.isActive).toBe(true);
  });
});
