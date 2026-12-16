import { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { DataSource } from 'typeorm';
import { BorrowRequestItem } from '../src/borrowings/entities/borrow-request-item.entity';
import { BorrowRequest } from '../src/borrowings/entities/borrow-request.entity';
import { BorrowRequestStatus, ItemClass, UserRole } from '../src/common/enums';
import { ConsumableStock } from '../src/inventory/entities/consumable-stock.entity';
import { InventoryUnit } from '../src/inventory/entities/inventory-unit.entity';
import { ItemCategory } from '../src/master-data/entities/item-category.entity';
import { ItemType } from '../src/master-data/entities/item-type.entity';
import { Location } from '../src/master-data/entities/location.entity';
import { Notification } from '../src/notifications/entities/notification.entity';
import {
  createTestApp,
  loginAs,
  resetDatabase,
  seedUser,
} from './utils/test-app';

const HOUR = 3600_000;

interface Line {
  type: ItemType;
  quantity: number;
}

/** Instant `hours` jam dari sekarang; dipakai untuk skenario batas waktu. */
const inHours = (hours: number): Date => new Date(Date.now() + hours * HOUR);

/**
 * Representasi ISO dengan offset WIB (+07:00) untuk instant yang sama.
 * Memastikan parsing tanggal berzona tidak mengubah instant yang disimpan.
 */
function toWibIso(value: Date): string {
  const shifted = new Date(value.getTime() + 7 * HOUR);
  return `${shifted.toISOString().slice(0, 19)}+07:00`;
}

describe('Dashboard filter & notifications (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let tokens: {
    siswaA: string;
    siswaB: string;
    guru: string;
    sapras: string;
    admin: string;
  };
  let ids: { siswaA: string; siswaB: string; guru: string };
  let laptop: ItemType;
  let spidol: ItemType;

  const http = () => request(app.getHttpServer());
  const as = (token: string, req: request.Test) =>
    req.set('Authorization', `Bearer ${token}`);
  const notificationCount = async () => ds.getRepository(Notification).count();

  async function seedHandedOver(
    userId: string,
    lines: Line[],
    status = BorrowRequestStatus.HANDED_OVER,
    endAt = new Date(Date.now() + 2 * HOUR),
  ): Promise<{ request: BorrowRequest; items: BorrowRequestItem[] }> {
    return ds.transaction(async (manager) => {
      const startAt = new Date(endAt.getTime() - 2 * HOUR);
      const request = await manager.save(
        manager.create(BorrowRequest, {
          userId,
          requestCode: `BR-NOTIF-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
          startAt,
          endAt,
          purpose: 'Praktikum',
          status,
        }),
      );
      const items: BorrowRequestItem[] = [];
      for (const line of lines) {
        items.push(
          await manager.save(
            manager.create(BorrowRequestItem, {
              requestId: request.id,
              itemTypeId: line.type.id,
              quantityRequested: line.quantity,
              quantityHandedOver: line.quantity,
            }),
          ),
        );
      }
      return { request, items };
    });
  }

  beforeAll(async () => {
    app = await createTestApp();
    ds = app.get(DataSource);
    await resetDatabase(app);

    const siswaA = await seedUser(app, {
      role: UserRole.SISWA,
      name: 'Siswa A',
      nis: '3001',
      className: 'XI-A',
    });
    const siswaB = await seedUser(app, {
      role: UserRole.SISWA,
      name: 'Siswa B',
      nis: '3002',
      className: 'XI-B',
    });
    const guru = await seedUser(app, {
      role: UserRole.GURU,
      name: 'Guru',
      nik: '3501',
      subject: 'TIK',
    });
    ids = { siswaA: siswaA.id, siswaB: siswaB.id, guru: guru.id };

    await seedUser(app, {
      role: UserRole.SAPRAS,
      email: 'sapras-notif@sekolah.id',
    });
    await seedUser(app, {
      role: UserRole.ADMIN,
      email: 'admin-notif@sekolah.id',
    });

    const category = await ds
      .getRepository(ItemCategory)
      .save({ name: 'Perlengkapan' });
    const location = await ds.getRepository(Location).save({ name: 'Gudang' });
    laptop = await ds.getRepository(ItemType).save({
      categoryId: category.id,
      name: 'Laptop',
      itemClass: ItemClass.PER_UNIT,
      unitName: 'unit',
    });
    spidol = await ds.getRepository(ItemType).save({
      categoryId: category.id,
      name: 'Spidol',
      itemClass: ItemClass.CONSUMABLE,
      unitName: 'pcs',
    });
    await ds.getRepository(InventoryUnit).save({
      itemTypeId: laptop.id,
      locationId: location.id,
      inventoryCode: 'LPT-NOTIF-1',
      barcode: 'BC-LPT-NOTIF-1',
    });
    await ds
      .getRepository(ConsumableStock)
      .save({ itemTypeId: spidol.id, currentStock: 50, minimumStock: 5 });

    tokens = {
      siswaA: await loginAs(app, '3001'),
      siswaB: await loginAs(app, '3002'),
      guru: await loginAs(app, '3501'),
      sapras: await loginAs(app, 'sapras-notif@sekolah.id'),
      admin: await loginAs(app, 'admin-notif@sekolah.id'),
    };
  });

  afterAll(async () => app.close());

  beforeEach(async () => {
    await ds.query(
      `TRUNCATE TABLE notifications, return_items, return_records, handover_items,
        handover_records, stock_movements, item_bookings, borrow_request_items,
        borrow_requests RESTART IDENTITY CASCADE`,
    );
    await ds.query(`UPDATE consumable_stocks SET current_stock = 50`);
  });

  describe('filter dashboard PER_UNIT', () => {
    it('hanya menampilkan request yang memiliki item PER_UNIT', async () => {
      const perUnit = await seedHandedOver(ids.siswaA, [
        { type: laptop, quantity: 1 },
      ]);
      const consumable = await seedHandedOver(ids.siswaA, [
        { type: spidol, quantity: 10 },
      ]);
      const mixed = await seedHandedOver(ids.guru, [
        { type: laptop, quantity: 1 },
        { type: spidol, quantity: 5 },
      ]);

      const res = await as(
        tokens.sapras,
        http().get(
          '/borrow-requests?status=HANDED_OVER&itemClass=PER_UNIT&limit=100',
        ),
      ).expect(200);

      expect(res.body.meta.total).toBe(2);
      expect(res.body.data).toHaveLength(2);
      const codes = res.body.data.map(
        (row: { requestCode: string }) => row.requestCode,
      );
      expect(codes).toContain(perUnit.request.requestCode);
      expect(codes).toContain(mixed.request.requestCode);
      expect(codes).not.toContain(consumable.request.requestCode);

      // Request campuran tetap membawa item CONSUMABLE di response; frontend
      // hanya menghitung/menampilkan bagian PER_UNIT untuk pengembalian fisik.
      const mixedRow = res.body.data.find(
        (row: { id: string }) => row.id === mixed.request.id,
      );
      expect(mixedRow.items).toHaveLength(2);
    });

    it('tanpa filter itemClass tetap mengembalikan semua request HANDED_OVER', async () => {
      await seedHandedOver(ids.siswaA, [{ type: laptop, quantity: 1 }]);
      await seedHandedOver(ids.siswaA, [{ type: spidol, quantity: 10 }]);
      await seedHandedOver(ids.guru, [
        { type: laptop, quantity: 1 },
        { type: spidol, quantity: 5 },
      ]);

      const res = await as(
        tokens.sapras,
        http().get('/borrow-requests?status=HANDED_OVER&limit=100'),
      ).expect(200);
      expect(res.body.meta.total).toBe(3);
    });

    it('menolak itemClass yang tidak valid', async () => {
      await as(
        tokens.sapras,
        http().get('/borrow-requests?itemClass=BARANG_ANEh'),
      ).expect(400);
    });

    it('SISWA hanya melihat request miliknya saat filter PER_UNIT', async () => {
      const own = await seedHandedOver(ids.siswaA, [
        { type: laptop, quantity: 1 },
      ]);
      await seedHandedOver(ids.siswaA, [{ type: spidol, quantity: 10 }]);
      await seedHandedOver(ids.guru, [{ type: laptop, quantity: 1 }]);

      const res = await as(
        tokens.siswaA,
        http().get(
          '/borrow-requests?status=HANDED_OVER&itemClass=PER_UNIT&limit=100',
        ),
      ).expect(200);
      expect(res.body.meta.total).toBe(1);
      expect(res.body.data[0].id).toBe(own.request.id);
    });
  });

  describe('pengingat massal', () => {
    let perUnit: { request: BorrowRequest; items: BorrowRequestItem[] };
    let consumable: { request: BorrowRequest; items: BorrowRequestItem[] };
    let mixed: { request: BorrowRequest; items: BorrowRequestItem[] };

    beforeEach(async () => {
      perUnit = await seedHandedOver(ids.siswaA, [
        { type: laptop, quantity: 1 },
      ]);
      consumable = await seedHandedOver(ids.siswaA, [
        { type: spidol, quantity: 10 },
      ]);
      mixed = await seedHandedOver(ids.guru, [
        { type: laptop, quantity: 1 },
        { type: spidol, quantity: 5 },
      ]);
    });

    it('SISWA dan ADMIN tidak boleh mengirim pengingat massal', async () => {
      await as(
        tokens.siswaA,
        http().post('/notifications/borrow-reminders'),
      ).expect(403);
      await as(
        tokens.admin,
        http().post('/notifications/borrow-reminders'),
      ).expect(403);
      expect(await notificationCount()).toBe(0);
    });

    it('SAPRAS mengirim hanya untuk request PER_UNIT ke peminjam yang benar', async () => {
      const res = await as(
        tokens.sapras,
        http().post('/notifications/borrow-reminders'),
      ).expect(200);

      expect(res.body.totalActiveRequests).toBe(3);
      expect(res.body.totalPerUnitRequests).toBe(2);
      expect(res.body.dueSoonCount).toBe(2);
      expect(res.body.overdueCount).toBe(0);
      expect(res.body.notYetDueSkipped).toBe(0);
      expect(res.body.consumableOnlySkipped).toBe(1);
      expect(res.body.sentCount).toBe(2);
      expect(res.body.alreadyRemindedSkipped).toBe(0);
      expect(res.body.message).toContain('2 pengingat berhasil dibuat');
      expect(await notificationCount()).toBe(2);

      const rows = await ds.getRepository(Notification).find();
      const recipients = rows.map((row) => row.userId).sort();
      expect(recipients).toEqual([ids.siswaA, ids.guru].sort());
      expect(recipients).not.toContain(ids.siswaB);

      const mixedNotification = rows.find(
        (row) => row.referenceId === mixed.request.id,
      )!;
      expect(mixedNotification.userId).toBe(ids.guru);
      expect(mixedNotification.message).toContain('Laptop');
      expect(mixedNotification.message).not.toContain('Spidol');
      expect(mixedNotification.message).toContain(mixed.request.requestCode);
      expect(mixedNotification.type).toBe('BORROW_RETURN_REMINDER');

      const consumableNotification = rows.find(
        (row) => row.referenceId === consumable.request.id,
      );
      expect(consumableNotification).toBeUndefined();
      const perUnitNotification = rows.find(
        (row) => row.referenceId === perUnit.request.id,
      )!;
      expect(perUnitNotification.userId).toBe(ids.siswaA);
    });

    it('tidak membuat duplikat pengingat yang belum dibaca', async () => {
      await as(
        tokens.sapras,
        http().post('/notifications/borrow-reminders'),
      ).expect(200);
      const second = await as(
        tokens.sapras,
        http().post('/notifications/borrow-reminders'),
      ).expect(200);

      expect(second.body.sentCount).toBe(0);
      expect(second.body.alreadyRemindedSkipped).toBe(2);
      expect(second.body.message).toContain('Tidak ada pengingat baru');
      expect(await notificationCount()).toBe(2);
    });

    it('request RETURNED tidak menjadi penerima pengingat', async () => {
      await seedHandedOver(
        ids.siswaB,
        [{ type: laptop, quantity: 1 }],
        BorrowRequestStatus.RETURNED,
      );
      const res = await as(
        tokens.sapras,
        http().post('/notifications/borrow-reminders'),
      ).expect(200);

      expect(res.body.totalActiveRequests).toBe(3);
      const rows = await ds.getRepository(Notification).find();
      expect(rows.map((row) => row.userId)).not.toContain(ids.siswaB);
    });
  });

  describe('filter waktu 24 jam pengingat', () => {
    it('hanya mengirim untuk mendekati jatuh tempo (<=24 jam) dan yang terlambat', async () => {
      const dueSoon12h = await seedHandedOver(
        ids.siswaA,
        [{ type: laptop, quantity: 1 }],
        BorrowRequestStatus.HANDED_OVER,
        new Date(toWibIso(inHours(12))),
      );
      // Tepat 24 jam saat seed; saat endpoint berjalan selisihnya tinggal
      // beberapa detik sehingga tetap dianggap <= 24 jam.
      const dueSoon24h = await seedHandedOver(
        ids.siswaB,
        [{ type: laptop, quantity: 1 }],
        BorrowRequestStatus.HANDED_OVER,
        new Date(toWibIso(inHours(24))),
      );
      const notYet30h = await seedHandedOver(
        ids.siswaA,
        [{ type: laptop, quantity: 1 }],
        BorrowRequestStatus.HANDED_OVER,
        new Date(toWibIso(inHours(30))),
      );
      const overdue = await seedHandedOver(
        ids.guru,
        [{ type: laptop, quantity: 1 }],
        BorrowRequestStatus.HANDED_OVER,
        new Date(toWibIso(inHours(-2))),
      );
      const consumable = await seedHandedOver(
        ids.siswaB,
        [{ type: spidol, quantity: 10 }],
        BorrowRequestStatus.HANDED_OVER,
        new Date(toWibIso(inHours(10))),
      );

      const res = await as(
        tokens.sapras,
        http().post('/notifications/borrow-reminders'),
      ).expect(200);

      expect(res.body.totalActiveRequests).toBe(5);
      expect(res.body.totalPerUnitRequests).toBe(4);
      expect(res.body.dueSoonCount).toBe(2);
      expect(res.body.overdueCount).toBe(1);
      expect(res.body.notYetDueSkipped).toBe(1);
      expect(res.body.consumableOnlySkipped).toBe(1);
      expect(res.body.sentCount).toBe(3);
      expect(res.body.alreadyRemindedSkipped).toBe(0);

      const rows = await ds.getRepository(Notification).find();
      const referenceIds = rows.map((row) => row.referenceId).sort();
      expect(referenceIds).toEqual(
        [
          dueSoon12h.request.id,
          dueSoon24h.request.id,
          overdue.request.id,
        ].sort(),
      );
      expect(referenceIds).not.toContain(notYet30h.request.id);
      expect(referenceIds).not.toContain(consumable.request.id);

      const lateNotification = rows.find(
        (row) => row.referenceId === overdue.request.id,
      )!;
      expect(lateNotification.userId).toBe(ids.guru);
      expect(lateNotification.message).toContain(overdue.request.requestCode);
    });

    it('mengembalikan angka nol dan tidak menyimpan notifikasi jika belum ada yang memenuhi syarat', async () => {
      await seedHandedOver(
        ids.siswaA,
        [{ type: laptop, quantity: 1 }],
        BorrowRequestStatus.HANDED_OVER,
        inHours(30),
      );
      await seedHandedOver(
        ids.siswaB,
        [{ type: spidol, quantity: 10 }],
        BorrowRequestStatus.HANDED_OVER,
        inHours(2),
      );

      const res = await as(
        tokens.sapras,
        http().post('/notifications/borrow-reminders'),
      ).expect(200);

      expect(res.body.totalActiveRequests).toBe(2);
      expect(res.body.totalPerUnitRequests).toBe(1);
      expect(res.body.dueSoonCount).toBe(0);
      expect(res.body.overdueCount).toBe(0);
      expect(res.body.notYetDueSkipped).toBe(1);
      expect(res.body.consumableOnlySkipped).toBe(1);
      expect(res.body.sentCount).toBe(0);
      expect(res.body.notifications).toEqual([]);
      expect(res.body.message).toContain(
        'Tidak ada pengingat yang perlu dikirim',
      );
      expect(await notificationCount()).toBe(0);
    });

    it('request selain HANDED_OVER tidak diperiksa dan tidak menerima pengingat', async () => {
      for (const status of [
        BorrowRequestStatus.RETURNED,
        BorrowRequestStatus.APPROVED,
        BorrowRequestStatus.WAITING_APPROVAL,
        BorrowRequestStatus.REJECTED,
      ]) {
        await seedHandedOver(
          ids.siswaA,
          [{ type: laptop, quantity: 1 }],
          status,
          inHours(-5),
        );
      }

      const res = await as(
        tokens.sapras,
        http().post('/notifications/borrow-reminders'),
      ).expect(200);

      expect(res.body.totalActiveRequests).toBe(0);
      expect(res.body.totalPerUnitRequests).toBe(0);
      expect(res.body.dueSoonCount).toBe(0);
      expect(res.body.overdueCount).toBe(0);
      expect(res.body.sentCount).toBe(0);
      expect(await notificationCount()).toBe(0);
    });
  });

  describe('riwayat & status baca notifikasi', () => {
    let siswaNotificationId: string;
    let guruNotificationId: string;

    beforeEach(async () => {
      await seedHandedOver(ids.siswaA, [{ type: laptop, quantity: 1 }]);
      await seedHandedOver(ids.guru, [{ type: laptop, quantity: 1 }]);
      await as(
        tokens.sapras,
        http().post('/notifications/borrow-reminders'),
      ).expect(200);

      const rows = await ds.getRepository(Notification).find();
      siswaNotificationId = rows.find((row) => row.userId === ids.siswaA)!.id;
      guruNotificationId = rows.find((row) => row.userId === ids.guru)!.id;
    });

    it('pengguna hanya dapat membaca notifikasi miliknya sendiri', async () => {
      const siswa = await as(
        tokens.siswaA,
        http().get('/notifications?limit=100'),
      ).expect(200);
      expect(siswa.body.meta.total).toBe(1);
      expect(siswa.body.data[0].id).toBe(siswaNotificationId);
      expect(siswa.body.data[0].title).toContain('Pengingat');

      const siswaB = await as(
        tokens.siswaB,
        http().get('/notifications?limit=100'),
      ).expect(200);
      expect(siswaB.body.meta.total).toBe(0);
    });

    it('tidak dapat menandai notifikasi milik pengguna lain', async () => {
      await as(
        tokens.siswaA,
        http().patch(`/notifications/${guruNotificationId}/read`),
      ).expect(404);
      const guru = await ds
        .getRepository(Notification)
        .findOneByOrFail({ id: guruNotificationId });
      expect(guru.isRead).toBe(false);
    });

    it('menandai satu dan semua notifikasi sebagai dibaca', async () => {
      const before = await as(
        tokens.siswaA,
        http().get('/notifications/unread-count'),
      ).expect(200);
      expect(before.body.count).toBe(1);

      const read = await as(
        tokens.siswaA,
        http().patch(`/notifications/${siswaNotificationId}/read`),
      ).expect(200);
      expect(read.body.isRead).toBe(true);

      const after = await as(
        tokens.siswaA,
        http().get('/notifications/unread-count'),
      ).expect(200);
      expect(after.body.count).toBe(0);

      const all = await as(
        tokens.guru,
        http().patch('/notifications/read-all'),
      ).expect(200);
      expect(all.body.updated).toBe(1);
      const guruUnread = await as(
        tokens.guru,
        http().get('/notifications/unread-count'),
      ).expect(200);
      expect(guruUnread.body.count).toBe(0);
    });
  });
});
