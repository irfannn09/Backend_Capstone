import 'reflect-metadata';
import { EntityManager } from 'typeorm';
import {
  AvailabilityStatus,
  ItemClass,
  ItemCondition,
} from '../common/enums';
import { UNUSABLE_AVAILABILITY } from './borrowings.constants';
import { AvailabilityService } from './availability.service';

/**
 * Unit yang sedang REPAIR/UNAVAILABLE tidak boleh dihitung sebagai unit layak
 * untuk peminjaman. Test ini mengunci filter yang dipakai AvailabilityService.
 */
describe('AvailabilityService - unit tidak layak', () => {
  it('usableUnitsQuery hanya mengambil LAYAK_PAKAI dan mengecualikan REPAIR/UNAVAILABLE', () => {
    const qb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
    };
    const manager = {
      createQueryBuilder: jest.fn().mockReturnValue(qb),
    };

    const service = new AvailabilityService({} as never);
    service.usableUnitsQuery(manager as unknown as EntityManager, 'type-1');

    expect(qb.where).toHaveBeenCalledWith('u.itemTypeId = :itemTypeId', {
      itemTypeId: 'type-1',
    });
    expect(qb.andWhere).toHaveBeenCalledWith('u.currentCondition = :ok', {
      ok: ItemCondition.LAYAK_PAKAI,
    });
    expect(qb.andWhere).toHaveBeenCalledWith(
      'u.availabilityStatus NOT IN (:...unusable)',
      {
        unusable: [AvailabilityStatus.REPAIR, AvailabilityStatus.UNAVAILABLE],
      },
    );
    expect(UNUSABLE_AVAILABILITY).toEqual([
      AvailabilityStatus.REPAIR,
      AvailabilityStatus.UNAVAILABLE,
    ]);
  });

  it('assertAvailable menolak permintaan saat available = 0', async () => {
    const service = new AvailabilityService({} as never);
    const window = {
      startAt: new Date('2026-12-07T08:00:00.000Z'),
      endAt: new Date('2026-12-07T10:00:00.000Z'),
    };

    jest.spyOn(service, 'forItemType').mockResolvedValue({
      itemTypeId: 'type-1',
      name: 'Laptop',
      itemClass: ItemClass.PER_UNIT,
      unitName: 'unit',
      window: {
        startAt: window.startAt.toISOString(),
        endAt: window.endAt.toISOString(),
      },
      totalUnits: 1,
      usableUnits: 0,
      currentStock: null,
      reserved: 0,
      available: 0,
    });

    let caught: unknown;
    try {
      await service.assertAvailable(
        {} as EntityManager,
        [{ itemTypeId: 'type-1', quantity: 1 }],
        window,
        new Date('2026-12-07T07:00:00.000Z'),
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeDefined();
    expect(
      (caught as { getResponse(): unknown }).getResponse(),
    ).toMatchObject({
      code: 'INSUFFICIENT_AVAILABILITY',
      details: [
        {
          itemTypeId: 'type-1',
          name: 'Laptop',
          requested: 1,
          available: 0,
        },
      ],
    });
  });
});
