import { INestApplication } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import request = require('supertest');
import { DataSource } from 'typeorm';
import { StockMovementType, AvailabilityStatus, ItemCondition, UserRole } from '../src/common/enums';
import { ConsumableStock } from '../src/inventory/entities/consumable-stock.entity';
import { InventoryUnit } from '../src/inventory/entities/inventory-unit.entity';
import { RepairRecord } from '../src/repairs/entities/repair-record.entity';
import { StockMovement } from '../src/stock/entities/stock-movement.entity';
import { createTestApp, loginAs, resetDatabase, seedUser } from './utils/test-app';

describe('Inventory (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let admin: string;
  let sapras: string;
  let siswa: string;
  let saprasId: string;
  let categoryId: string;
  let laptopId: string;
  let spidolId: string;
  let locationId: string;
  const http = () => request(app.getHttpServer());
  const as = (t: string, r: request.Test) => r.set('Authorization', `Bearer ${t}`);

  beforeAll(async () => {
    app = await createTestApp();
    ds = app.get(DataSource);
    await resetDatabase(app);
    await seedUser(app, { role: UserRole.ADMIN, email: 'admin@sekolah.id' });
    const saprasUser = await seedUser(app, { role: UserRole.SAPRAS, email: 'sapras@sekolah.id' });
    saprasId = saprasUser.id;
    await seedUser(app, { role: UserRole.SISWA, nis: '1001', className: 'X-A' });
    admin = await loginAs(app, 'admin@sekolah.id');
    sapras = await loginAs(app, 'sapras@sekolah.id');
    siswa = await loginAs(app, '1001');

    const cat = await as(admin, http().post('/item-categories')).send({ name: 'Elektronik' });
    categoryId = cat.body.id;
    locationId = (await as(admin, http().post('/locations')).send({ name: 'Gudang A' })).body.id;
    laptopId = (await as(admin, http().post('/item-types')).send({ categoryId: cat.body.id, name: 'Laptop', itemClass: 'PER_UNIT', unitName: 'unit' })).body.id;
    spidolId = (await as(admin, http().post('/item-types')).send({ categoryId: cat.body.id, name: 'Spidol', itemClass: 'CONSUMABLE', unitName: 'pcs' })).body.id;
  });
  afterAll(async () => app.close());

  const unit = (over: object = {}) => ({
    itemTypeId: laptopId, locationId, inventoryCode: 'LPT-001', barcode: 'BC-001', ...over,
  });

  describe('inventory units', () => {
    let unitId: string;

    it('SAPRAS membuat unit PER_UNIT dengan default condition & availability', async () => {
      const res = await as(sapras, http().post('/inventory-units')).send(unit({ serialNumber: 'SN-1', purchaseDate: '2025-01-15', notes: 'Baru' })).expect(201);
      expect(res.body).toMatchObject({
        inventoryCode: 'LPT-001', barcode: 'BC-001', serialNumber: 'SN-1', purchaseDate: '2025-01-15',
        currentCondition: 'LAYAK_PAKAI', availabilityStatus: 'AVAILABLE',
        itemType: { id: laptopId }, location: { id: locationId },
      });
      unitId = res.body.id;
    });

    it('serial_number boleh kosong', async () => {
      const res = await as(sapras, http().post('/inventory-units')).send(unit({ inventoryCode: 'LPT-002', barcode: 'BC-002' })).expect(201);
      expect(res.body.serialNumber).toBeNull();
    });

    it('inventory unit untuk item CONSUMABLE ditolak (409)', async () => {
      await as(sapras, http().post('/inventory-units')).send(unit({ itemTypeId: spidolId, inventoryCode: 'SPD-1', barcode: 'BC-S1' })).expect(409);
    });

    it('duplikat inventory_code / barcode -> 409', async () => {
      await as(sapras, http().post('/inventory-units')).send(unit({ barcode: 'BC-BARU' })).expect(409);
      await as(sapras, http().post('/inventory-units')).send(unit({ inventoryCode: 'LPT-BARU' })).expect(409);
    });

    it('validasi: UUID, enum, tanggal, field asing; relasi tidak ada -> 404', async () => {
      const post = (b: object) => as(sapras, http().post('/inventory-units')).send(b);
      await post(unit({ itemTypeId: 'x', inventoryCode: 'A1', barcode: 'B1' })).expect(400);
      await post(unit({ inventoryCode: 'A2', barcode: 'B2', currentCondition: 'BAGUS' })).expect(400);
      await post(unit({ inventoryCode: 'A3', barcode: 'B3', purchaseDate: '15/01/2025' })).expect(400);
      await post(unit({ inventoryCode: 'A4', barcode: 'B4', id: 'x' })).expect(400);
      await post(unit({ inventoryCode: '', barcode: 'B5' })).expect(400);
      await post(unit({ inventoryCode: 'A6', barcode: 'B6', locationId: '3b241101-e2bb-4255-8caf-4136c566a962' })).expect(404);
    });

    it('availability BOOKED/BORROWED tidak boleh diset manual', async () => {
      await as(sapras, http().post('/inventory-units')).send(unit({ inventoryCode: 'A7', barcode: 'B7', availabilityStatus: 'BORROWED' })).expect(400);
      await as(sapras, http().patch(`/inventory-units/${unitId}`)).send({ availabilityStatus: 'BOOKED' }).expect(400);
    });

    it('kondisi dan status yang tidak konsisten ditolak saat membuat unit', async () => {
      await as(sapras, http().post('/inventory-units')).send(unit({
        inventoryCode: 'A8', barcode: 'B8', availabilityStatus: 'REPAIR',
      })).expect(409);
      await as(sapras, http().post('/inventory-units')).send(unit({
        inventoryCode: 'A9', barcode: 'B9',
        currentCondition: 'PERLU_DIPERBAIKI', availabilityStatus: 'AVAILABLE',
      })).expect(409);
      const ok = await as(sapras, http().post('/inventory-units')).send(unit({
        inventoryCode: 'A10', barcode: 'B10',
        currentCondition: 'PERLU_DIPERBAIKI', availabilityStatus: 'REPAIR',
      })).expect(201);
      expect(ok.body).toMatchObject({
        currentCondition: 'PERLU_DIPERBAIKI',
        availabilityStatus: 'REPAIR',
      });
    });

    it('kondisi non-layak otomatis tersinkron ke status REPAIR dan hanya bisa ditutup lewat workflow repair', async () => {
      const res = await as(sapras, http().patch(`/inventory-units/${unitId}`))
        .send({ currentCondition: 'PERLU_DIPERBAIKI' })
        .expect(200);
      expect(res.body).toMatchObject({
        currentCondition: 'PERLU_DIPERBAIKI',
        availabilityStatus: 'REPAIR',
      });

      // PATCH kondisi PERLU_DIPERBAIKI membuat antrean repair agar tidak ada
      // unit REPAIR tanpa riwayat perbaikan.
      const repairs = await as(
        sapras,
        http().get(`/repairs?inventoryUnitId=${unitId}`),
      ).expect(200);
      const active = repairs.body.data.find(
        (r: { repairStatus: string }) =>
          r.repairStatus === 'MENUNGGU_PERBAIKAN' ||
          r.repairStatus === 'SEDANG_DIPERBAIKI',
      );
      expect(active).toBeDefined();

      // Mengubah kondisi kembali ke LAYAK_PAKAI secara manual ditolak selama
      // perbaikan masih aktif; gunakan endpoint complete.
      const conflict = await as(
        sapras,
        http().patch(`/inventory-units/${unitId}`),
      )
        .send({ currentCondition: 'LAYAK_PAKAI' })
        .expect(409);
      expect(conflict.body.code).toBe('ACTIVE_REPAIR_EXISTS');

      await as(sapras, http().post(`/repairs/${active.id}/start`))
        .send({})
        .expect(200);
      await as(sapras, http().post(`/repairs/${active.id}/complete`))
        .send({})
        .expect(200);

      const after = await as(
        admin,
        http().get(`/inventory-units/${unitId}`),
      ).expect(200);
      expect(after.body).toMatchObject({
        currentCondition: 'LAYAK_PAKAI',
        availabilityStatus: 'AVAILABLE',
      });
    });

    it('update: itemType tidak bisa dipindah; duplikat barcode 409; kode milik sendiri OK', async () => {
      await as(sapras, http().patch(`/inventory-units/${unitId}`)).send({ itemTypeId: spidolId }).expect(400);
      await as(sapras, http().patch(`/inventory-units/${unitId}`)).send({ barcode: 'BC-002' }).expect(409);
      await as(sapras, http().patch(`/inventory-units/${unitId}`)).send({ barcode: 'BC-001', notes: null }).expect(200);
    });

    it('unit yang sedang BOOKED/BORROWED dikunci dari perubahan manual (409)', async () => {
      const ds = (await import('typeorm')).DataSource;
      await app.get(ds).query(`UPDATE inventory_units SET availability_status = 'BORROWED' WHERE id = $1`, [unitId]);
      await as(sapras, http().patch(`/inventory-units/${unitId}`)).send({ availabilityStatus: 'AVAILABLE' }).expect(409);
      await as(sapras, http().patch(`/inventory-units/${unitId}`)).send({ notes: 'catatan boleh' }).expect(200);
      await app.get(ds).query(`UPDATE inventory_units SET availability_status = 'AVAILABLE' WHERE id = $1`, [unitId]);
    });

    it('PATCH field lain tidak mengembalikan availability/condition ke snapshot lama', async () => {
      const runner = ds.createQueryRunner();
      await runner.connect();
      await runner.startTransaction();
      // Meniru transaksi handover/return/repair yang mengubah row yang sama.
      await runner.manager.update(
        InventoryUnit,
        { id: unitId },
        {
          availabilityStatus: AvailabilityStatus.BORROWED,
          currentCondition: ItemCondition.PERLU_DIPERBAIKI,
        },
      );

      const patch = as(sapras, http().patch(`/inventory-units/${unitId}`))
        .send({ notes: 'catatan setelah transaksi lain' })
        .expect(200)
        .then((res) => res);

      await new Promise((resolve) => setTimeout(resolve, 150));
      await runner.commitTransaction();
      await runner.release();
      await patch;

      const after = await ds
        .getRepository(InventoryUnit)
        .findOneByOrFail({ id: unitId });
      expect(after.availabilityStatus).toBe(AvailabilityStatus.BORROWED);
      expect(after.currentCondition).toBe(ItemCondition.PERLU_DIPERBAIKI);
      expect(after.notes).toBe('catatan setelah transaksi lain');

      await ds.query(
        `UPDATE inventory_units SET availability_status = 'AVAILABLE', current_condition = 'LAYAK_PAKAI' WHERE id = $1`,
        [unitId],
      );
    });

    it('read: ADMIN boleh (monitoring), filter & search bekerja', async () => {
      const list = await as(admin, http().get('/inventory-units?search=LPT-00')).expect(200);
      expect(list.body.meta.total).toBe(2);
      const f = await as(admin, http().get(`/inventory-units?itemTypeId=${laptopId}&availabilityStatus=AVAILABLE`)).expect(200);
      expect(f.body.data.length).toBeGreaterThan(0);
      await as(admin, http().get(`/inventory-units/${unitId}`)).expect(200);
      await as(admin, http().get('/inventory-units?availabilityStatus=SALAH')).expect(400);
    });

    it('ADMIN tidak boleh menjalankan fungsi SAPRAS (403) dan SISWA tidak boleh mengakses (403)', async () => {
      await as(admin, http().post('/inventory-units')).send(unit({ inventoryCode: 'ADM-1', barcode: 'ADM-1' })).expect(403);
      await as(admin, http().patch(`/inventory-units/${unitId}`)).send({ notes: 'x' }).expect(403);
      await as(siswa, http().get('/inventory-units')).expect(403);
      await http().get('/inventory-units').expect(401);
    });
  });

  describe('inventory unit barcode & delete', () => {
    let deleteTypeId: string;
    const window = {
      startAt: '2027-01-01T08:00:00.000Z',
      endAt: '2027-01-01T10:00:00.000Z',
    };

    const createAuto = (code: string) =>
      as(sapras, http().post('/inventory-units')).send({
        itemTypeId: deleteTypeId,
        locationId,
        inventoryCode: code,
        barcodeMode: 'AUTO',
      });

    const createManual = (code: string, barcode: string) =>
      as(sapras, http().post('/inventory-units')).send({
        itemTypeId: deleteTypeId,
        locationId,
        inventoryCode: code,
        barcode,
        barcodeMode: 'MANUAL',
      });

    const availability = () =>
      as(
        admin,
        http().get(
          `/item-types/${deleteTypeId}/availability?startAt=${window.startAt}&endAt=${window.endAt}`,
        ),
      ).expect(200);

    beforeAll(async () => {
      const type = await as(admin, http().post('/item-types')).send({
        categoryId,
        name: 'Laptop Uji Hapus',
        itemClass: 'PER_UNIT',
        unitName: 'unit',
      });
      expect(type.status).toBe(201);
      deleteTypeId = type.body.id;
    });

    it('mode AUTO: barcode dibuat backend, unik, dan tidak duplikat saat dibuat bersamaan', async () => {
      const [first, second] = await Promise.all([
        createAuto('DEL-AUTO-1'),
        createAuto('DEL-AUTO-2'),
      ]);

      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      expect(first.body.barcode).toMatch(/^BC-[A-Z0-9]+-[A-F0-9]{8}$/);
      expect(second.body.barcode).toMatch(/^BC-[A-Z0-9]+-[A-F0-9]{8}$/);
      expect(first.body.barcode).not.toBe(second.body.barcode);
      // Label barcode dari backend harus bisa ditemukan kembali oleh proses
      // pencarian yang dipakai alur scan/manual lookup.
      const found = await as(
        admin,
        http().get(`/inventory-units?search=${encodeURIComponent(first.body.barcode)}`),
      ).expect(200);
      expect(found.body.data.map((u: { id: string }) => u.id)).toContain(first.body.id);
    });

    it('mode MANUAL: barcode yang dikirim disimpan; duplikat dan format salah ditolak', async () => {
      const created = await createManual('DEL-MAN-1', 'BC-DEL-MANUAL-1');
      expect(created.status).toBe(201);
      expect(created.body.barcode).toBe('BC-DEL-MANUAL-1');

      const duplicate = await createManual('DEL-MAN-2', 'BC-DEL-MANUAL-1');
      expect(duplicate.status).toBe(409);
      expect(JSON.stringify(duplicate.body)).toContain('Barcode');

      await as(sapras, http().post('/inventory-units')).send({
        itemTypeId: deleteTypeId,
        locationId,
        inventoryCode: 'DEL-MAN-3',
        barcodeMode: 'MANUAL',
      }).expect(400);

      await createManual('DEL-MAN-4', 'BC MANUAL').expect(400);
      await createManual('DEL-MAN-5', 'BC/MANUAL').expect(400);
    });

    it('edit unit mempertahankan barcode kecuali pengguna meminta regenerate', async () => {
      const created = await createAuto('DEL-EDIT-1');
      expect(created.status).toBe(201);
      const original = created.body.barcode;

      const patched = await as(
        sapras,
        http().patch(`/inventory-units/${created.body.id}`),
      ).send({ notes: 'catatan baru' }).expect(200);
      expect(patched.body.barcode).toBe(original);

      const regenerated = await as(
        sapras,
        http().patch(`/inventory-units/${created.body.id}`),
      ).send({ barcodeMode: 'AUTO' }).expect(200);
      expect(regenerated.body.barcode).not.toBe(original);
      expect(regenerated.body.barcode).toMatch(/^BC-[A-Z0-9]+-[A-F0-9]{8}$/);
    });

    it('unit tanpa riwayat dihapus permanen dan hilang dari katalog', async () => {
      const created = await createManual('DEL-HARD-1', 'BC-DEL-HARD-1');
      const id = created.body.id;

      const deleted = await as(
        sapras,
        http().delete(`/inventory-units/${id}`),
      ).expect(200);
      expect(deleted.body).toMatchObject({ id, mode: 'HARD' });

      expect(await ds.getRepository(InventoryUnit).findOneBy({ id })).toBeNull();
      await as(admin, http().get(`/inventory-units/${id}`)).expect(404);
      const list = await as(admin, http().get('/inventory-units?search=DEL-HARD-1')).expect(200);
      expect(list.body.data).toHaveLength(0);
    });

    it('unit bersejarah hanya diarsipkan; repair record tetap ada dan unit hilang dari katalog', async () => {
      const created = await createAuto('DEL-SOFT-1');
      const id = created.body.id;

      // Menandai perlu diperbaiki membuat repair record (riwayat).
      await as(sapras, http().patch(`/inventory-units/${id}`))
        .send({ currentCondition: 'PERLU_DIPERBAIKI' })
        .expect(200);
      expect(
        await ds.getRepository(RepairRecord).count({ where: { inventoryUnitId: id } }),
      ).toBe(1);

      const deleted = await as(
        sapras,
        http().delete(`/inventory-units/${id}`),
      ).expect(200);
      expect(deleted.body).toMatchObject({ id, mode: 'SOFT' });

      const row = await ds.getRepository(InventoryUnit).findOneBy({ id });
      expect(row).not.toBeNull();
      expect(row!.deletedAt).toBeInstanceOf(Date);
      expect(
        await ds.getRepository(RepairRecord).count({ where: { inventoryUnitId: id } }),
      ).toBe(1);

      await as(admin, http().get(`/inventory-units/${id}`)).expect(404);
      const list = await as(admin, http().get('/inventory-units?search=DEL-SOFT-1')).expect(200);
      expect(list.body.data).toHaveLength(0);
    });

    it('unit BOOKED/BORROWED tidak dapat dihapus (409) dan barisnya tetap ada', async () => {
      const created = await createAuto('DEL-BUSY-1');
      const id = created.body.id;

      for (const status of ['BORROWED', 'BOOKED']) {
        await ds.query(
          `UPDATE inventory_units SET availability_status = $1 WHERE id = $2`,
          [status, id],
        );
        const res = await as(
          sapras,
          http().delete(`/inventory-units/${id}`),
        ).expect(409);
        expect(res.body.code).toBe('UNIT_IN_USE');
        expect(await ds.getRepository(InventoryUnit).findOneBy({ id })).not.toBeNull();
      }
    });

    it('unit yang dihapus tidak lagi dihitung tersedia untuk peminjaman', async () => {
      const before = (await availability()).body;
      const created = await createAuto('DEL-AVAIL-1');
      expect(created.status).toBe(201);
      const afterCreate = (await availability()).body;
      expect(afterCreate.totalUnits).toBe(before.totalUnits + 1);
      expect(afterCreate.usableUnits).toBe(before.usableUnits + 1);

      await as(sapras, http().delete(`/inventory-units/${created.body.id}`)).expect(200);
      const afterDelete = (await availability()).body;
      expect(afterDelete.totalUnits).toBe(before.totalUnits);
      expect(afterDelete.usableUnits).toBe(before.usableUnits);
      expect(afterDelete.available).toBe(before.available);
    });

    it('hanya SAPRAS yang boleh menghapus; ADMIN dan SISWA ditolak', async () => {
      const created = await createAuto('DEL-RBAC-1');
      const id = created.body.id;
      await as(admin, http().delete(`/inventory-units/${id}`)).expect(403);
      await as(siswa, http().delete(`/inventory-units/${id}`)).expect(403);
      await as(sapras, http().delete(`/inventory-units/${id}`)).expect(200);
    });

    it('menghapus unit yang sama dua kali menghasilkan 404', async () => {
      const created = await createAuto('DEL-TWICE-1');
      const id = created.body.id;
      await as(sapras, http().delete(`/inventory-units/${id}`)).expect(200);
      await as(sapras, http().delete(`/inventory-units/${id}`)).expect(404);
    });
  });

  describe('consumable stocks', () => {
    let stockId: string;

    it('SAPRAS membuat stok untuk CONSUMABLE', async () => {
      const res = await as(sapras, http().post('/consumable-stocks')).send({ itemTypeId: spidolId, currentStock: 50, minimumStock: 10 }).expect(201);
      expect(res.body).toMatchObject({ currentStock: 50, minimumStock: 10, itemType: { id: spidolId, name: 'Spidol' } });
      stockId = res.body.id;
    });

    it('stok awal dicatat sebagai STOCK_IN; quantity = currentStock; createdBy dari JWT', async () => {
      const movements = await ds.getRepository(StockMovement).find({ where: { consumableStockId: stockId } });
      expect(movements).toHaveLength(1);
      expect(movements[0]).toMatchObject({
        type: StockMovementType.STOCK_IN,
        quantity: 50,
        referenceId: null,
        createdBy: saprasId,
      });
    });

    it('stok untuk item PER_UNIT ditolak (409)', async () => {
      await as(sapras, http().post('/consumable-stocks')).send({ itemTypeId: laptopId, currentStock: 1, minimumStock: 0 }).expect(409);
    });

    it('stok ganda untuk satu item type ditolak (409)', async () => {
      await as(sapras, http().post('/consumable-stocks')).send({ itemTypeId: spidolId, currentStock: 5, minimumStock: 1 }).expect(409);
    });

    it('stok negatif / pecahan / bukan angka ditolak (400)', async () => {
      const post = (b: object) => as(sapras, http().post('/consumable-stocks')).send(b);
      await post({ itemTypeId: spidolId, currentStock: -1, minimumStock: 0 }).expect(400);
      await post({ itemTypeId: spidolId, currentStock: 1, minimumStock: -5 }).expect(400);
      await post({ itemTypeId: spidolId, currentStock: 1.5, minimumStock: 0 }).expect(400);
      await post({ itemTypeId: spidolId, currentStock: '10', minimumStock: 0 }).expect(400);
      await post({ itemTypeId: 'x', currentStock: 1, minimumStock: 0 }).expect(400);
    });

    it('item type tidak ada -> 404', async () => {
      await as(sapras, http().post('/consumable-stocks')).send({ itemTypeId: '3b241101-e2bb-4255-8caf-4136c566a962', currentStock: 1, minimumStock: 0 }).expect(404);
    });

    it('update hanya minimum_stock; current_stock tidak bisa diubah langsung', async () => {
      await as(sapras, http().patch(`/consumable-stocks/${stockId}`)).send({ minimumStock: 20 }).expect(200);
      await as(sapras, http().patch(`/consumable-stocks/${stockId}`)).send({ minimumStock: -1 }).expect(400);
      await as(sapras, http().patch(`/consumable-stocks/${stockId}`)).send({ minimumStock: 5, currentStock: 999 }).expect(400);
      const one = await as(sapras, http().get(`/consumable-stocks/${stockId}`)).expect(200);
      expect(one.body.currentStock).toBe(50);
      // Update tidak boleh membuat STOCK_IN baru.
      expect(await ds.getRepository(StockMovement).count({ where: { consumableStockId: stockId } })).toBe(1);
    });

    it('PATCH minimumStock tidak menimpa currentStock saat STOCK_OUT bersamaan', async () => {
      const before = (
        await ds.getRepository(ConsumableStock).findOneByOrFail({ id: stockId })
      ).currentStock;

      const runner = ds.createQueryRunner();
      await runner.connect();
      await runner.startTransaction();
      await runner.manager.update(
        ConsumableStock,
        { id: stockId },
        { currentStock: before - 1 },
      );

      const patch = as(sapras, http().patch(`/consumable-stocks/${stockId}`))
        .send({ minimumStock: 13 })
        .expect(200)
        .then((res) => res);

      await new Promise((resolve) => setTimeout(resolve, 150));
      await runner.commitTransaction();
      await runner.release();
      await patch;

      const after = await ds
        .getRepository(ConsumableStock)
        .findOneByOrFail({ id: stockId });
      expect(after.currentStock).toBe(before - 1);
      expect(after.minimumStock).toBe(13);
    });

    it('filter lowStock; ADMIN read-only; SISWA ditolak', async () => {
      await as(sapras, http().patch(`/consumable-stocks/${stockId}`)).send({ minimumStock: 60 }).expect(200);
      const low = await as(admin, http().get('/consumable-stocks?lowStock=true')).expect(200);
      expect(low.body.data).toHaveLength(1);
      await as(admin, http().post('/consumable-stocks')).send({ itemTypeId: spidolId, currentStock: 1, minimumStock: 0 }).expect(403);
      await as(siswa, http().get('/consumable-stocks')).expect(403);
    });

    it('createdBy dari body ditolak; movement tetap memakai user JWT', async () => {
      const type = await as(admin, http().post('/item-types')).send({
        categoryId, name: 'Pulpen', itemClass: 'CONSUMABLE', unitName: 'pcs',
      }).expect(201);

      await as(sapras, http().post('/consumable-stocks')).send({
        itemTypeId: type.body.id, currentStock: 3, minimumStock: 0, createdBy: 'user-lain',
      }).expect(400);
      expect(await ds.getRepository(ConsumableStock).count({ where: { itemTypeId: type.body.id } })).toBe(0);

      const created = await as(sapras, http().post('/consumable-stocks')).send({
        itemTypeId: type.body.id, currentStock: 3, minimumStock: 0,
      }).expect(201);
      const movement = await ds.getRepository(StockMovement).findOneByOrFail({
        consumableStockId: created.body.id,
      });
      expect(movement.createdBy).toBe(saprasId);
    });

    it('currentStock = 0 tetap dicatat sebagai STOCK_IN quantity 0', async () => {
      const type = await as(admin, http().post('/item-types')).send({
        categoryId, name: 'Map', itemClass: 'CONSUMABLE', unitName: 'pcs',
      }).expect(201);

      const created = await as(sapras, http().post('/consumable-stocks')).send({
        itemTypeId: type.body.id, currentStock: 0, minimumStock: 0,
      }).expect(201);
      const movements = await ds.getRepository(StockMovement).find({
        where: { consumableStockId: created.body.id },
      });
      expect(movements).toHaveLength(1);
      expect(movements[0]).toMatchObject({ type: StockMovementType.STOCK_IN, quantity: 0 });
    });

    describe('manual stock adjustment', () => {
      let adjustStockId: string;
      let adjustStockTypeId: string;

      beforeAll(async () => {
        const type = await as(admin, http().post('/item-types')).send({
          categoryId, name: 'Kertas HVS', itemClass: 'CONSUMABLE', unitName: 'rim',
        }).expect(201);
        adjustStockTypeId = type.body.id;

        const created = await as(sapras, http().post('/consumable-stocks')).send({
          itemTypeId: adjustStockTypeId, currentStock: 190, minimumStock: 10,
        }).expect(201);
        adjustStockId = created.body.id;
      });

      it('SAPRAS menambah stok 190 + 10 = 200 dan mencatat STOCK_IN manual', async () => {
        const res = await as(
          sapras,
          http().post(`/consumable-stocks/${adjustStockId}/stock-in`),
        )
          .send({ quantity: 10, notes: 'Restock gudang' })
          .expect(200);

        expect(res.body).toMatchObject({
          id: adjustStockId,
          currentStock: 200,
          minimumStock: 10,
        });

        const movement = await ds.getRepository(StockMovement).findOneOrFail({
          where: {
            consumableStockId: adjustStockId,
            type: StockMovementType.STOCK_IN,
            quantity: 10,
          },
        });
        expect(movement).toMatchObject({
          referenceId: null,
          notes: 'Restock gudang',
          createdBy: saprasId,
        });
      });

      it('SAPRAS mengurangi stok 200 - 5 = 195 dan mencatat STOCK_OUT manual', async () => {
        const res = await as(
          sapras,
          http().post(`/consumable-stocks/${adjustStockId}/stock-out`),
        )
          .send({ quantity: 5, notes: 'Pemakaian praktikum' })
          .expect(200);

        expect(res.body.currentStock).toBe(195);

        const movement = await ds.getRepository(StockMovement).findOneOrFail({
          where: {
            consumableStockId: adjustStockId,
            type: StockMovementType.STOCK_OUT,
            quantity: 5,
          },
        });
        // Manual adjustment tidak punya reference dokumen; berbeda dari handover.
        expect(movement.referenceId).toBeNull();
        expect(movement.notes).toBe('Pemakaian praktikum');
      });

      it('stok keluar melebihi stok ditolak (409) tanpa mengubah stok', async () => {
        const res = await as(
          sapras,
          http().post(`/consumable-stocks/${adjustStockId}/stock-out`),
        )
          .send({ quantity: 999 })
          .expect(409);

        expect(res.body.code).toBe('INSUFFICIENT_STOCK');
        const after = await as(
          admin,
          http().get(`/consumable-stocks/${adjustStockId}`),
        ).expect(200);
        expect(after.body.currentStock).toBe(195);
      });

      it('jumlah nol, negatif, pecahan, string, atau field asing ditolak (400)', async () => {
        const postIn = (body: object) =>
          as(sapras, http().post(`/consumable-stocks/${adjustStockId}/stock-in`)).send(body);
        const postOut = (body: object) =>
          as(sapras, http().post(`/consumable-stocks/${adjustStockId}/stock-out`)).send(body);

        await postIn({ quantity: 0 }).expect(400);
        await postIn({ quantity: -1 }).expect(400);
        await postIn({ quantity: 1.5 }).expect(400);
        await postIn({ quantity: '10' }).expect(400);
        await postOut({ quantity: 0 }).expect(400);
        await postIn({ quantity: 1, currentStock: 999 }).expect(400);
        await postOut({ quantity: 1, createdBy: 'user-lain' }).expect(400);
        await postIn({ quantity: 1, notes: 'x'.repeat(501) }).expect(400);
      });

      it('hanya SAPRAS yang boleh menyesuaikan stok', async () => {
        const body = { quantity: 1 };
        await as(
          admin,
          http().post(`/consumable-stocks/${adjustStockId}/stock-in`),
        ).send(body).expect(403);
        await as(
          siswa,
          http().post(`/consumable-stocks/${adjustStockId}/stock-out`),
        ).send(body).expect(403);
        await http()
          .post(`/consumable-stocks/${adjustStockId}/stock-in`)
          .send(body)
          .expect(401);
      });

      it('GET tetap menampilkan stok terbaru setelah penyesuaian', async () => {
        const list = await as(admin, http().get('/consumable-stocks?search=Kertas')).expect(200);
        const row = list.body.data.find((s: { id: string }) => s.id === adjustStockId);
        expect(row.currentStock).toBe(195);
      });

      it('riwayat stok berisi stok awal, stok masuk, dan stok keluar manual', async () => {
        const res = await as(
          admin,
          http().get(`/consumable-stocks/${adjustStockId}/movements?limit=50`),
        ).expect(200);

        expect(res.body.meta.total).toBe(3);
        const movements = res.body.data as Array<{
          type: string; quantity: number; referenceId: string | null;
        }>;
        expect(movements).toHaveLength(3);
        expect(movements).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              type: StockMovementType.STOCK_IN,
              quantity: 190,
              referenceId: null,
            }),
            expect.objectContaining({
              type: StockMovementType.STOCK_IN,
              quantity: 10,
              referenceId: null,
            }),
            expect.objectContaining({
              type: StockMovementType.STOCK_OUT,
              quantity: 5,
              referenceId: null,
            }),
          ]),
        );

        await as(
          siswa,
          http().get(`/consumable-stocks/${adjustStockId}/movements`),
        ).expect(403);
      });

      it('PATCH minimumStock tetap tidak mengubah currentStock', async () => {
        await as(sapras, http().patch(`/consumable-stocks/${adjustStockId}`))
          .send({ minimumStock: 50 })
          .expect(200);
        const after = await as(
          admin,
          http().get(`/consumable-stocks/${adjustStockId}`),
        ).expect(200);
        expect(after.body).toMatchObject({ currentStock: 195, minimumStock: 50 });
      });

      it('riwayat mendukung filter jenis, pagination, petugas, dan stok sebelum/sesudah', async () => {
        const res = await as(
          admin,
          http().get(
            `/consumable-stocks/${adjustStockId}/movements?type=STOCK_IN&limit=1&page=2`,
          ),
        ).expect(200);

        expect(res.body.meta).toMatchObject({ total: 2, page: 2, limit: 1 });
        expect(res.body.data).toHaveLength(1);
        const oldestIn = res.body.data[0];
        expect(oldestIn).toMatchObject({
          type: 'STOCK_IN',
          quantity: 190,
          stockBefore: 0,
          stockAfter: 190,
          createdByUser: { name: expect.any(String) },
        });

        const all = await as(
          admin,
          http().get(`/consumable-stocks/${adjustStockId}/movements?limit=50`),
        ).expect(200);
        // Terbaru dulu: OUT 5, IN 10, IN awal 190.
        expect(all.body.data.map((m: { quantity: number }) => m.quantity)).toEqual([
          5, 10, 190,
        ]);
        expect(
          all.body.data.map(
            (m: { stockBefore: number | null; stockAfter: number | null }) => [
              m.stockBefore,
              m.stockAfter,
            ],
          ),
        ).toEqual([
          [200, 195],
          [190, 200],
          [0, 190],
        ]);
      });

      describe('export excel stok BHP', () => {
        const parseBinary = (
          response: request.Response,
          callback: (error: Error | null, body?: Buffer) => void,
        ) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => callback(null, Buffer.concat(chunks)));
        };

        const exportRequest = (query: Record<string, string>) =>
          as(
            sapras,
            http()
              .get('/consumable-stocks/export/excel')
              .query(query)
              .buffer(true)
              .parse(parseBinary),
          );

        it('hanya SAPRAS yang boleh mengekspor (401/403)', async () => {
          await http().get('/consumable-stocks/export/excel').expect(401);
          await as(admin, http().get('/consumable-stocks/export/excel')).expect(403);
          await as(siswa, http().get('/consumable-stocks/export/excel')).expect(403);
        });

        it('membuat .xlsx valid dengan seluruh data sesuai filter, bukan hanya halaman UI', async () => {
          const res = await exportRequest({
            search: 'Kertas HVS',
            stockStatus: 'SAFE',
          }).expect(200);

          expect(res.headers['content-type']).toContain(
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          );
          expect(res.headers['content-disposition']).toMatch(
            /attachment; filename="stok-bhp-\d{8}-\d{6}\.xlsx"/,
          );

          const workbook = new ExcelJS.Workbook();
          await workbook.xlsx.load(res.body as unknown as ExcelJS.Buffer);
          expect(workbook.worksheets.map((s) => s.name)).toEqual([
            'Data Stok BHP',
          ]);

          const sheet = workbook.getWorksheet('Data Stok BHP')!;
          expect((sheet.getRow(1).values as unknown[]).slice(1)).toEqual([
            'No',
            'Nama Bahan',
            'Kategori',
            'Spesifikasi',
            'Satuan',
            'Stok Saat Ini',
            'Batas Minimum',
            'Status Stok',
          ]);
          expect(sheet.rowCount).toBe(2);
          expect((sheet.getRow(2).values as unknown[]).slice(1)).toEqual([
            1,
            'Kertas HVS',
            'Elektronik',
            '',
            'rim',
            195,
            50,
            'AMAN',
          ]);
        });

        it('mengekspor 2 worksheet: data stok + riwayat stok masuk/keluar terbaru dulu', async () => {
          const res = await exportRequest({
            search: 'Kertas HVS',
            stockStatus: 'ALL',
            includeMovements: 'true',
          }).expect(200);

          expect(res.headers['content-disposition']).toMatch(
            /attachment; filename="riwayat-stok-bhp-\d{8}-\d{6}\.xlsx"/,
          );

          const workbook = new ExcelJS.Workbook();
          await workbook.xlsx.load(res.body as unknown as ExcelJS.Buffer);
          expect(workbook.worksheets.map((s) => s.name)).toEqual([
            'Data Stok BHP',
            'Riwayat Stok Masuk-Keluar',
          ]);

          const history = workbook.getWorksheet('Riwayat Stok Masuk-Keluar')!;
          expect((history.getRow(1).values as unknown[]).slice(1)).toEqual([
            'No',
            'Nama Bahan',
            'Tanggal/Waktu (UTC)',
            'Jenis',
            'Jumlah',
            'Satuan',
            'Stok Sebelum',
            'Stok Sesudah',
            'Petugas',
            'Catatan',
          ]);
          expect(history.rowCount).toBe(4);
          expect(
            (history.getRow(2).values as unknown[]).slice(4, 9),
          ).toEqual(['STOK KELUAR', 5, 'rim', 200, 195]);
          expect(
            (history.getRow(4).values as unknown[]).slice(4, 9),
          ).toEqual(['STOK MASUK', 190, 'rim', 0, 190]);
          expect((history.getRow(2).values as unknown[])[10]).toBe(
            'Pemakaian praktikum',
          );
        });
      });
    });
  });

  describe('barcode lookup & excel export', () => {
    let exportTypeId: string;
    let activeId: string;
    let activeBarcode: string;
    let deletedBarcode: string;

    beforeAll(async () => {
      const type = await as(admin, http().post('/item-types')).send({
        categoryId,
        name: 'Kamera Uji Ekspor',
        itemClass: 'PER_UNIT',
        unitName: 'unit',
      }).expect(201);
      exportTypeId = type.body.id;

      const active = await as(sapras, http().post('/inventory-units')).send({
        itemTypeId: exportTypeId,
        locationId,
        inventoryCode: 'EXP-001',
        barcode: 'BC-EXP-001',
        serialNumber: 'SN-EXP-1',
        notes: 'unit ekspor',
      }).expect(201);
      activeId = active.body.id;
      activeBarcode = active.body.barcode;

      const deleted = await as(sapras, http().post('/inventory-units')).send({
        itemTypeId: exportTypeId,
        locationId,
        inventoryCode: 'EXP-DEL-1',
        barcode: 'BC-EXP-DEL-1',
      }).expect(201);
      deletedBarcode = deleted.body.barcode;
      await as(
        sapras,
        http().delete(`/inventory-units/${deleted.body.id}`),
      ).expect(200);
    });

    it('lookup barcode mengembalikan unit aktif beserta tipe, kategori, dan lokasi', async () => {
      const res = await as(
        admin,
        http().get(`/inventory-units/barcode/${encodeURIComponent(activeBarcode)}`),
      ).expect(200);

      expect(res.body).toMatchObject({
        id: activeId,
        inventoryCode: 'EXP-001',
        barcode: activeBarcode,
        currentCondition: 'LAYAK_PAKAI',
        availabilityStatus: 'AVAILABLE',
        itemType: { id: exportTypeId, name: 'Kamera Uji Ekspor' },
        location: { id: locationId, name: 'Gudang A' },
      });
      expect(res.body.itemType.category.name).toBe('Elektronik');
    });

    it('barcode tidak dikenal dan unit terarsip -> 404 BARCODE_NOT_FOUND', async () => {
      const missing = await as(
        admin,
        http().get('/inventory-units/barcode/BC-TIDAK-ADA'),
      ).expect(404);
      expect(missing.body.code).toBe('BARCODE_NOT_FOUND');

      const archived = await as(
        admin,
        http().get(`/inventory-units/barcode/${encodeURIComponent(deletedBarcode)}`),
      ).expect(404);
      expect(archived.body.code).toBe('BARCODE_NOT_FOUND');
    });

    it('lookup barcode butuh autentikasi dan menolak SISWA', async () => {
      await http().get('/inventory-units/barcode/BC-EXP-001').expect(401);
      await as(siswa, http().get('/inventory-units/barcode/BC-EXP-001')).expect(403);
    });

    it('export excel: hanya SAPRAS, file .xlsx valid, filter aktif, unit terarsip dikecualikan', async () => {
      await http().get('/inventory-units/export/excel').expect(401);
      await as(admin, http().get('/inventory-units/export/excel')).expect(403);
      await as(siswa, http().get('/inventory-units/export/excel')).expect(403);

      const res = await as(
        sapras,
        http()
          .get('/inventory-units/export/excel')
          .query({ search: 'EXP-', itemTypeId: exportTypeId })
          .buffer(true)
          .parse((response, callback) => {
            const chunks: Buffer[] = [];
            response.on('data', (chunk: Buffer) => chunks.push(chunk));
            response.on('end', () => callback(null, Buffer.concat(chunks)));
          }),
      ).expect(200);

      expect(res.headers['content-type']).toContain(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      expect(res.headers['content-disposition']).toMatch(
        /attachment; filename="inventaris-\d{8}-\d{6}\.xlsx"/,
      );

      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(res.body as unknown as ExcelJS.Buffer);
      const sheet = workbook.getWorksheet('Inventaris');
      expect(sheet).toBeDefined();

      const header = (sheet!.getRow(1).values as unknown[]).slice(1);
      expect(header).toEqual([
        'No',
        'Kode Inventaris',
        'Barcode',
        'Nama Barang',
        'Kategori',
        'Satuan',
        'Lokasi Simpan',
        'Nomor Seri',
        'Kondisi',
        'Status Ketersediaan',
        'Tanggal Pembelian',
        'Catatan',
      ]);

      // Hanya unit aktif yang cocok filter; unit yang dihapus tidak ikut.
      expect(sheet!.rowCount).toBe(2);
      expect((sheet!.getRow(2).values as unknown[]).slice(1)).toEqual([
        1,
        'EXP-001',
        'BC-EXP-001',
        'Kamera Uji Ekspor',
        'Elektronik',
        'unit',
        'Gudang A',
        'SN-EXP-1',
        'Layak Pakai',
        'Tersedia',
        '',
        'unit ekspor',
      ]);
    });

    it('export excel memakai filter status ketersediaan yang aktif', async () => {
      const res = await as(
        sapras,
        http()
          .get('/inventory-units/export/excel')
          .query({ itemTypeId: exportTypeId, availabilityStatus: 'BORROWED' })
          .buffer(true)
          .parse((response, callback) => {
            const chunks: Buffer[] = [];
            response.on('data', (chunk: Buffer) => chunks.push(chunk));
            response.on('end', () => callback(null, Buffer.concat(chunks)));
          }),
      ).expect(200);

      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(res.body as unknown as ExcelJS.Buffer);
      const sheet = workbook.getWorksheet('Inventaris')!;
      expect(sheet.rowCount).toBe(1);
    });
  });
});
