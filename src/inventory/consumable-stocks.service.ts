import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import {
  Paginated,
  toPaginated,
} from '../common/dto/pagination-query.dto';
import { ItemClass, StockMovementType } from '../common/enums';
import { escapeLike } from '../common/utils/sql.util';
import { ItemType } from '../master-data/entities/item-type.entity';
import { StockMovement } from '../stock/entities/stock-movement.entity';
import {
  AdjustConsumableStockDto,
  CreateConsumableStockDto,
  ExportConsumableStocksQueryDto,
  ListConsumableStockMovementsQueryDto,
  ListConsumableStocksQueryDto,
  UpdateConsumableStockDto,
} from './dto/consumable-stock.dto';
import { ConsumableStock } from './entities/consumable-stock.entity';

/** Movement + stok sebelum/sesudah bila dapat direkonstruksi dengan pasti. */
export type StockMovementWithBalance = StockMovement & {
  stockBefore: number | null;
  stockAfter: number | null;
};

@Injectable()
export class ConsumableStocksService {
  constructor(
    @InjectRepository(ConsumableStock)
    private readonly repo: Repository<ConsumableStock>,
    @InjectRepository(ItemType)
    private readonly itemTypes: Repository<ItemType>,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * currentStock saat pembuatan pertama = stok masuk awal, dicatat sebagai STOCK_IN.
   * ConsumableStock + StockMovement dibuat dalam satu transaksi agar tidak setengah jadi.
   * `createdBy` berasal dari user yang login (controller), bukan body request.
   */
  async create(
    userId: string,
    dto: CreateConsumableStockDto,
  ): Promise<ConsumableStock> {
    const itemType = await this.itemTypes.findOne({
      where: { id: dto.itemTypeId },
    });
    if (!itemType) throw new NotFoundException('Tipe barang tidak ditemukan');

    if (itemType.itemClass !== ItemClass.CONSUMABLE) {
      throw new ConflictException(
        'Stok hanya dapat dibuat untuk tipe barang CONSUMABLE. Barang PER_UNIT menggunakan unit inventaris.',
      );
    }
    if (await this.repo.exists({ where: { itemTypeId: dto.itemTypeId } })) {
      throw new ConflictException('Stok untuk tipe barang ini sudah ada');
    }

    const stockId = await this.dataSource.transaction(async (manager) => {
      const stock = await manager.save(
        manager.create(ConsumableStock, {
          itemTypeId: dto.itemTypeId,
          currentStock: dto.currentStock,
          minimumStock: dto.minimumStock,
        }),
      );
      await manager.save(
        manager.create(StockMovement, {
          consumableStockId: stock.id,
          type: StockMovementType.STOCK_IN,
          quantity: dto.currentStock, // selalu non-negatif, sama dengan stok awal
          referenceId: null, // tidak ada dokumen referensi untuk stok awal
          notes: 'Stok awal',
          createdBy: userId,
        }),
      );
      return stock.id;
    });

    return this.findOne(stockId);
  }

  async findAll(
    query: ListConsumableStocksQueryDto,
  ): Promise<Paginated<ConsumableStock>> {
    const qb = this.buildListQuery(query);
    qb.orderBy('t.name', 'ASC')
      .skip((query.page - 1) * query.limit)
      .take(query.limit);
    const [data, total] = await qb.getManyAndCount();
    return toPaginated(data, total, query.page, query.limit);
  }

  /**
   * Seluruh stok yang cocok dengan filter UI (tanpa pagination) untuk ekspor.
   * Pencarian mengikuti UI: nama bahan, spesifikasi, atau kategori.
   */
  async findAllForExport(
    query: ExportConsumableStocksQueryDto,
  ): Promise<ConsumableStock[]> {
    const qb = this.buildListQuery(query, query.stockStatus);
    return qb.orderBy('t.name', 'ASC').getMany();
  }

  private buildListQuery(
    query: ListConsumableStocksQueryDto,
    stockStatus?: ExportConsumableStocksQueryDto['stockStatus'],
  ) {
    const qb = this.repo
      .createQueryBuilder('s')
      .leftJoinAndSelect('s.itemType', 't')
      .leftJoinAndSelect('t.category', 'c');
    if (query.itemTypeId)
      qb.andWhere('s.itemTypeId = :tid', { tid: query.itemTypeId });
    if (query.lowStock) qb.andWhere('s.currentStock <= s.minimumStock');
    if (stockStatus === 'LOW') {
      qb.andWhere('s.currentStock <= s.minimumStock');
    } else if (stockStatus === 'SAFE') {
      qb.andWhere('s.currentStock > s.minimumStock');
    }
    if (query.search) {
      qb.andWhere(
        '(t.name ILIKE :q OR t.description ILIKE :q OR c.name ILIKE :q)',
        { q: `%${escapeLike(query.search)}%` },
      );
    }
    return qb;
  }

  async findOne(id: string): Promise<ConsumableStock> {
    const stock = await this.repo.findOne({
      where: { id },
      relations: { itemType: true },
    });
    if (!stock) throw new NotFoundException('Stok tidak ditemukan');
    return stock;
  }

  async update(
    id: string,
    dto: UpdateConsumableStockDto,
  ): Promise<ConsumableStock> {
    await this.dataSource.transaction(async (manager) => {
      // Kunci baris agar STOCK_OUT/handover bersamaan tidak tertimpa snapshot lama.
      const stock = await manager.findOne(ConsumableStock, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!stock) throw new NotFoundException('Stok tidak ditemukan');

      // Hanya minimum_stock yang boleh diubah PATCH; current_stock tidak pernah
      // ditulis ulang dari snapshot (perubahan stok hanya lewat stock movement).
      await manager.update(
        ConsumableStock,
        { id },
        { minimumStock: dto.minimumStock },
      );
    });
    return this.findOne(id);
  }

  /** Stok masuk manual: menambah current_stock dan mencatat STOCK_IN. */
  async addStock(
    userId: string,
    id: string,
    dto: AdjustConsumableStockDto,
  ): Promise<ConsumableStock> {
    return this.adjustStock(userId, id, StockMovementType.STOCK_IN, dto);
  }

  /** Stok keluar manual: mengurangi current_stock dan mencatat STOCK_OUT. */
  async removeStock(
    userId: string,
    id: string,
    dto: AdjustConsumableStockDto,
  ): Promise<ConsumableStock> {
    return this.adjustStock(userId, id, StockMovementType.STOCK_OUT, dto);
  }

  /**
   * Penyesuaian stok manual dalam satu transaksi:
   *  - kunci baris consumable_stocks agar aman dari handover bersamaan;
   *  - pastikan item type masih CONSUMABLE;
   *  - STOCK_OUT tidak boleh membuat current_stock negatif;
   *  - catat stock_movements dengan reference_id NULL (berbeda dari handover).
   */
  private async adjustStock(
    userId: string,
    id: string,
    type: StockMovementType.STOCK_IN | StockMovementType.STOCK_OUT,
    dto: AdjustConsumableStockDto,
  ): Promise<ConsumableStock> {
    await this.dataSource.transaction(async (manager) => {
      const stock = await manager.findOne(ConsumableStock, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!stock) throw new NotFoundException('Stok tidak ditemukan');

      const itemType = await manager.findOne(ItemType, {
        where: { id: stock.itemTypeId },
      });
      if (!itemType) throw new NotFoundException('Tipe barang tidak ditemukan');
      if (itemType.itemClass !== ItemClass.CONSUMABLE) {
        throw new ConflictException({
          message:
            'Penyesuaian stok hanya berlaku untuk tipe barang CONSUMABLE. Barang PER_UNIT menggunakan unit inventaris.',
          code: 'INVALID_ITEM_CLASS',
        });
      }

      if (
        type === StockMovementType.STOCK_OUT &&
        stock.currentStock < dto.quantity
      ) {
        throw new ConflictException({
          message: `Stok ${itemType.name} tidak mencukupi. Stok tersedia ${stock.currentStock} ${itemType.unitName}.`,
          code: 'INSUFFICIENT_STOCK',
          details: [
            {
              itemTypeId: stock.itemTypeId,
              name: itemType.name,
              requested: dto.quantity,
              available: stock.currentStock,
            },
          ],
        });
      }

      stock.currentStock +=
        type === StockMovementType.STOCK_IN ? dto.quantity : -dto.quantity;
      await manager.save(stock);

      await manager.save(
        manager.create(StockMovement, {
          consumableStockId: stock.id,
          type,
          quantity: dto.quantity,
          // Penyesuaian manual tidak terikat dokumen transaksi (berbeda dari handover).
          referenceId: null,
          notes:
            dto.notes?.trim() ||
            (type === StockMovementType.STOCK_IN
              ? 'Penyesuaian manual stok masuk'
              : 'Penyesuaian manual stok keluar'),
          createdBy: userId,
        }),
      );
    });

    return this.findOne(id);
  }

  /** Riwayat perubahan stok (stock_movements) untuk satu consumable stock. */
  async findMovements(
    id: string,
    query: ListConsumableStockMovementsQueryDto,
  ): Promise<Paginated<StockMovementWithBalance>> {
    const stock = await this.findOne(id);
    const [all, balances] = await Promise.all([
      this.loadMovements(id),
      this.buildMovementBalances(stock),
    ]);

    const filtered = query.type
      ? all.filter((movement) => movement.type === query.type)
      : all;
    const total = filtered.length;
    const start = (query.page - 1) * query.limit;
    const data = filtered.slice(start, start + query.limit).map((movement) =>
      this.withBalance(movement, balances),
    );
    return toPaginated(data, total, query.page, query.limit);
  }

  /**
   * Seluruh movement untuk ekspor (tanpa pagination), dengan stok
   * sebelum/sesudah bila urutannya deterministik.
   */
  async findMovementsForExport(
    stock: ConsumableStock,
    type?: StockMovementType,
  ): Promise<StockMovementWithBalance[]> {
    const [all, balances] = await Promise.all([
      this.loadMovements(stock.id),
      this.buildMovementBalances(stock),
    ]);
    return all
      .filter((movement) => !type || movement.type === type)
      .map((movement) => this.withBalance(movement, balances));
  }

  private loadMovements(stockId: string): Promise<StockMovement[]> {
    return this.dataSource.getRepository(StockMovement).find({
      where: { consumableStockId: stockId },
      relations: { createdByUser: true },
      // Terbaru dulu; id sebagai tie-break agar urutan stabil.
      order: { createdAt: 'DESC', id: 'DESC' },
    });
  }

  private withBalance(
    movement: StockMovement,
    balances: Map<string, { before: number; after: number }>,
  ): StockMovementWithBalance {
    const balance = balances.get(movement.id);
    return Object.assign(movement, {
      stockBefore: balance?.before ?? null,
      stockAfter: balance?.after ?? null,
    });
  }

  /**
   * Rekonstruksi stok sebelum/sesudah dari seluruh movement + current_stock.
   *
   * Hanya dianggap pasti bila tidak ada dua movement dengan timestamp identik
   * (urutan antar keduanya tidak dapat dipastikan) dan stok awal hasil hitung
   * tidak negatif. Bila tidak pasti, nilai null dikembalikan dan tidak
   * ditampilkan/diisi, bukan dikarang.
   */
  private async buildMovementBalances(
    stock: ConsumableStock,
  ): Promise<Map<string, { before: number; after: number }>> {
    const repo = this.dataSource.getRepository(StockMovement);
    const all = await repo.find({
      where: { consumableStockId: stock.id },
      order: { createdAt: 'ASC', id: 'ASC' },
    });

    const result = new Map<string, { before: number; after: number }>();
    if (all.length === 0) return result;

    const timestamps = new Set<number>();
    for (const movement of all) {
      const time = movement.createdAt.getTime();
      if (timestamps.has(time)) return result; // ambigu, jangan mengarang
      timestamps.add(time);
    }

    const delta = (movement: StockMovement) =>
      movement.type === StockMovementType.STOCK_IN
        ? movement.quantity
        : -movement.quantity;
    const netChange = all.reduce((sum, movement) => sum + delta(movement), 0);
    let running = stock.currentStock - netChange;
    if (running < 0) return result; // snapshot tidak konsisten

    for (const movement of all) {
      const before = running;
      running += delta(movement);
      result.set(movement.id, { before, after: running });
    }
    if (running !== stock.currentStock) return result;
    return result;
  }
}
