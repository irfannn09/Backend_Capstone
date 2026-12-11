import 'reflect-metadata';
import { DataSource, Repository } from 'typeorm';
import {
  AvailabilityStatus,
  ItemCondition,
  RepairStatus,
} from '../common/enums';
import { InMemoryDb } from '../common/testing/in-memory-db';
import { Location } from '../master-data/entities/location.entity';
import { ItemType } from '../master-data/entities/item-type.entity';
import { RepairRecord } from '../repairs/entities/repair-record.entity';
import { InventoryUnit } from './entities/inventory-unit.entity';
import { InventoryUnitsService } from './inventory-units.service';

const SAPRAS_ID = 'sapras-1';

async function expectRejectCode(
  promise: Promise<unknown>,
  code: string,
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeDefined();
  const response = (caught as { getResponse(): unknown }).getResponse();
  expect(response).toMatchObject({ code });
}

/**
 * Sinkronisasi kondisi fisik -> status ketersediaan.
 * Unit BOOKED/BORROWED tidak boleh diubah menjadi AVAILABLE/REPAIR manual.
 */
describe('Inventory condition-status sync', () => {
  let db: InMemoryDb;
  let service: InventoryUnitsService;
  let unit: InventoryUnit;

  function buildService(): InventoryUnitsService {
    const dataSource = {
      transaction: (callback: Parameters<InMemoryDb['transaction']>[0]) =>
        db.transaction(callback),
    } as unknown as DataSource;
    const repo = {
      findOne: jest.fn(
        async (options: { where: { id: string } }) =>
          db.all(InventoryUnit).find((row) => row.id === options.where.id) ??
          null,
      ),
    } as unknown as Repository<InventoryUnit>;

    return new InventoryUnitsService(
      repo,
      {} as Repository<ItemType>,
      {} as Repository<Location>,
      dataSource,
    );
  }

  function seedUnit(state: {
    currentCondition?: ItemCondition;
    availabilityStatus?: AvailabilityStatus;
  } = {}): InventoryUnit {
    return db.seed(InventoryUnit, [
      {
        itemTypeId: 'type-1',
        locationId: 'loc-1',
        inventoryCode: 'MM-02-LTP',
        barcode: 'BC-MM-02-LTP',
        currentCondition:
          state.currentCondition ?? ItemCondition.LAYAK_PAKAI,
        availabilityStatus:
          state.availabilityStatus ?? AvailabilityStatus.AVAILABLE,
      },
    ])[0];
  }

  function seedActiveRepair(
    inventoryUnitId: string,
    status = RepairStatus.MENUNGGU_PERBAIKAN,
  ): RepairRecord {
    return db.seed(RepairRecord, [
      {
        inventoryUnitId,
        problemDescription: 'Layar retak',
        repairStatus: status,
        startedAt: new Date('2026-12-07T01:00:00.000Z'),
        completedAt: null,
        repairNotes: null,
        handledBy: SAPRAS_ID,
      },
    ])[0];
  }

  beforeEach(() => {
    db = new InMemoryDb();
    service = buildService();
    unit = seedUnit();
  });

  it('PERLU_DIPERBAIKI -> status REPAIR dan repair record dibuat', async () => {
    const result = await service.update(
      unit.id,
      { currentCondition: ItemCondition.PERLU_DIPERBAIKI },
      SAPRAS_ID,
    );

    expect(result.currentCondition).toBe(ItemCondition.PERLU_DIPERBAIKI);
    expect(result.availabilityStatus).toBe(AvailabilityStatus.REPAIR);

    const records = db.all(RepairRecord);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      inventoryUnitId: unit.id,
      repairStatus: RepairStatus.MENUNGGU_PERBAIKAN,
      handledBy: SAPRAS_ID,
      completedAt: null,
    });
  });

  it('RUSAK_TOTAL -> status UNAVAILABLE tanpa membuat repair record', async () => {
    const result = await service.update(
      unit.id,
      { currentCondition: ItemCondition.RUSAK_TOTAL },
      SAPRAS_ID,
    );

    expect(result.currentCondition).toBe(ItemCondition.RUSAK_TOTAL);
    expect(result.availabilityStatus).toBe(AvailabilityStatus.UNAVAILABLE);
    expect(db.all(RepairRecord)).toHaveLength(0);
  });

  it('LAYAK_PAKAI -> status kembali AVAILABLE', async () => {
    unit.currentCondition = ItemCondition.PERLU_DIPERBAIKI;
    unit.availabilityStatus = AvailabilityStatus.REPAIR;

    const result = await service.update(
      unit.id,
      { currentCondition: ItemCondition.LAYAK_PAKAI },
      SAPRAS_ID,
    );

    expect(result.currentCondition).toBe(ItemCondition.LAYAK_PAKAI);
    expect(result.availabilityStatus).toBe(AvailabilityStatus.AVAILABLE);
  });

  it.each([
    [ItemCondition.PERLU_DIPERBAIKI, AvailabilityStatus.AVAILABLE],
    [ItemCondition.RUSAK_TOTAL, AvailabilityStatus.REPAIR],
    [ItemCondition.LAYAK_PAKAI, AvailabilityStatus.REPAIR],
  ])(
    'kondisi %s + status %s yang tidak konsisten ditolak',
    async (condition, availability) => {
      await expectRejectCode(
        service.update(
          unit.id,
          {
            currentCondition: condition,
            availabilityStatus: availability,
          },
          SAPRAS_ID,
        ),
        'INCONSISTENT_UNIT_STATE',
      );

      expect(unit.currentCondition).toBe(ItemCondition.LAYAK_PAKAI);
      expect(unit.availabilityStatus).toBe(AvailabilityStatus.AVAILABLE);
      expect(db.all(RepairRecord)).toHaveLength(0);
    },
  );

  it.each([
    AvailabilityStatus.BOOKED,
    AvailabilityStatus.BORROWED,
  ])('unit %s tidak dapat diubah kondisinya secara manual', async (status) => {
    unit.availabilityStatus = status;

    await expectRejectCode(
      service.update(
        unit.id,
        { currentCondition: ItemCondition.PERLU_DIPERBAIKI },
        SAPRAS_ID,
      ),
      'UNIT_LOCKED',
    );

    expect(unit.currentCondition).toBe(ItemCondition.LAYAK_PAKAI);
    expect(unit.availabilityStatus).toBe(status);
    expect(db.all(RepairRecord)).toHaveLength(0);
  });

  it('repair aktif tidak boleh ditutup dengan mengubah kondisi ke LAYAK_PAKAI', async () => {
    unit.currentCondition = ItemCondition.PERLU_DIPERBAIKI;
    unit.availabilityStatus = AvailabilityStatus.REPAIR;
    const repair = seedActiveRepair(unit.id);

    await expectRejectCode(
      service.update(
        unit.id,
        { currentCondition: ItemCondition.LAYAK_PAKAI },
        SAPRAS_ID,
      ),
      'ACTIVE_REPAIR_EXISTS',
    );

    expect(db.all(RepairRecord)).toHaveLength(1);
    expect(db.all(RepairRecord)[0].repairStatus).toBe(
      RepairStatus.MENUNGGU_PERBAIKAN,
    );
    expect(unit.availabilityStatus).toBe(AvailabilityStatus.REPAIR);
    expect(repair.id).toBeDefined();
  });

  it('menandai PERLU_DIPERBAIKI berulang tidak membuat repair record ganda', async () => {
    unit.currentCondition = ItemCondition.PERLU_DIPERBAIKI;
    unit.availabilityStatus = AvailabilityStatus.REPAIR;
    seedActiveRepair(unit.id);

    await service.update(
      unit.id,
      { currentCondition: ItemCondition.PERLU_DIPERBAIKI },
      SAPRAS_ID,
    );

    expect(db.all(RepairRecord)).toHaveLength(1);
    expect(unit.availabilityStatus).toBe(AvailabilityStatus.REPAIR);
  });

  it('PATCH status saja tidak boleh melawan kondisi unit', async () => {
    unit.currentCondition = ItemCondition.PERLU_DIPERBAIKI;
    unit.availabilityStatus = AvailabilityStatus.REPAIR;

    await expectRejectCode(
      service.update(
        unit.id,
        { availabilityStatus: AvailabilityStatus.AVAILABLE },
        SAPRAS_ID,
      ),
      'INCONSISTENT_UNIT_STATE',
    );

    expect(unit.availabilityStatus).toBe(AvailabilityStatus.REPAIR);
    expect(db.all(RepairRecord)).toHaveLength(0);
  });

  it('PATCH status saja yang sesuai kondisi tetap diterima', async () => {
    unit.currentCondition = ItemCondition.PERLU_DIPERBAIKI;
    unit.availabilityStatus = AvailabilityStatus.AVAILABLE;

    const result = await service.update(unit.id, {
      availabilityStatus: AvailabilityStatus.REPAIR,
    });

    expect(result.currentCondition).toBe(ItemCondition.PERLU_DIPERBAIKI);
    expect(result.availabilityStatus).toBe(AvailabilityStatus.REPAIR);
  });

  it('tanpa aktor, status tetap disinkronkan tetapi record tidak dibuat', async () => {
    const result = await service.update(unit.id, {
      currentCondition: ItemCondition.PERLU_DIPERBAIKI,
    });

    expect(result.availabilityStatus).toBe(AvailabilityStatus.REPAIR);
    expect(db.all(RepairRecord)).toHaveLength(0);
  });
});
