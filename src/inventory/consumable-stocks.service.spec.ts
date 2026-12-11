import { NotFoundException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { ItemClass, StockMovementType } from '../common/enums';
import { InMemoryDb } from '../common/testing/in-memory-db';
import { ItemType } from '../master-data/entities/item-type.entity';
import { StockMovement } from '../stock/entities/stock-movement.entity';
import { ConsumableStocksService } from './consumable-stocks.service';
import { ConsumableStock } from './entities/consumable-stock.entity';

type Row = Record<string, any>;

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

describe('ConsumableStocksService stock adjustment', () => {
  let db: InMemoryDb;
  let service: ConsumableStocksService;

  beforeEach(() => {
    db = new InMemoryDb();

    const rowsFor = (entity: Function): Row[] =>
      (db as unknown as { tables: Map<Function, Row[]> }).tables.get(entity) ??
      [];

    const stockRepo = {
      findOne: async (options: { where: Row }) =>
        rowsFor(ConsumableStock).find((row) => row.id === options.where.id) ??
        null,
    } as unknown as Repository<ConsumableStock>;

    const itemTypesRepo = {
      findOne: async (options: { where: Row }) =>
        rowsFor(ItemType).find((row) => row.id === options.where.id) ?? null,
    } as unknown as Repository<ItemType>;

    const dataSource = {
      transaction: (callback: Parameters<InMemoryDb['transaction']>[0]) =>
        db.transaction(callback),
    } as unknown as DataSource;

    service = new ConsumableStocksService(stockRepo, itemTypesRepo, dataSource);
  });

  function seedStock(currentStock: number, itemClass = ItemClass.CONSUMABLE) {
    const itemType = db.seed(ItemType, [
      {
        name: itemClass === ItemClass.CONSUMABLE ? 'Spidol' : 'Laptop',
        itemClass,
        unitName: 'pcs',
      },
    ])[0];
    const stock = db.seed(ConsumableStock, [
      { itemTypeId: itemType.id, currentStock, minimumStock: 5 },
    ])[0];
    return { itemType, stock };
  }

  it('stok masuk menambah currentStock dan mencatat STOCK_IN manual', async () => {
    const { stock } = seedStock(190);

    const result = await service.addStock('sapras-1', stock.id, {
      quantity: 10,
      notes: 'Restock dari gudang',
    });

    expect(result.currentStock).toBe(200);
    const movements = db.all(StockMovement);
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({
      consumableStockId: stock.id,
      type: StockMovementType.STOCK_IN,
      quantity: 10,
      referenceId: null,
      notes: 'Restock dari gudang',
      createdBy: 'sapras-1',
    });
  });

  it('stok keluar mengurangi currentStock dan mencatat STOCK_OUT manual', async () => {
    const { stock } = seedStock(200);

    const result = await service.removeStock('sapras-2', stock.id, {
      quantity: 5,
    });

    expect(result.currentStock).toBe(195);
    const movement = db.all(StockMovement)[0];
    expect(movement).toMatchObject({
      type: StockMovementType.STOCK_OUT,
      quantity: 5,
      referenceId: null,
      notes: 'Penyesuaian manual stok keluar',
      createdBy: 'sapras-2',
    });
  });

  it('stok keluar melebihi stok ditolak tanpa mengubah data', async () => {
    const { stock } = seedStock(3);

    await expectRejectCode(
      service.removeStock('sapras-1', stock.id, { quantity: 5 }),
      'INSUFFICIENT_STOCK',
    );

    expect(stock.currentStock).toBe(3);
    expect(db.all(StockMovement)).toHaveLength(0);
  });

  it('stok yang bukan CONSUMABLE ditolak', async () => {
    const { stock } = seedStock(10, ItemClass.PER_UNIT);

    await expectRejectCode(
      service.addStock('sapras-1', stock.id, { quantity: 1 }),
      'INVALID_ITEM_CLASS',
    );

    expect(stock.currentStock).toBe(10);
    expect(db.all(StockMovement)).toHaveLength(0);
  });

  it('stok tidak ditemukan -> 404', async () => {
    await expect(
      service.addStock('sapras-1', '00000000-0000-4000-8000-000000000099', {
        quantity: 1,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
