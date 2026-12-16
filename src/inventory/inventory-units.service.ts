import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  IsNull,
  Repository,
  SelectQueryBuilder,
} from 'typeorm';
import { Paginated, toPaginated } from '../common/dto/pagination-query.dto';
import {
  AvailabilityStatus,
  BarcodeMode,
  ItemClass,
  ItemCondition,
  RepairStatus,
} from '../common/enums';
import {
  generateBarcode,
  isValidManualBarcode,
  normalizeBarcode,
} from '../common/utils/barcode.util';
import {
  getPgErrorDetail,
  isUniqueViolation,
} from '../common/utils/pg-error.util';
import { escapeLike } from '../common/utils/sql.util';
import { ItemType } from '../master-data/entities/item-type.entity';
import { Location } from '../master-data/entities/location.entity';
import { RepairRecord } from '../repairs/entities/repair-record.entity';
import { ItemBooking } from '../borrowings/entities/item-booking.entity';
import { HandoverItem } from '../handovers/entities/handover-item.entity';
import {
  CreateInventoryUnitDto,
  ListInventoryUnitsQueryDto,
  UpdateInventoryUnitDto,
} from './dto/inventory-unit.dto';
import { InventoryUnit } from './entities/inventory-unit.entity';

export type InventoryUnitDeleteMode = 'HARD' | 'SOFT';

export interface InventoryUnitDeleteResult {
  id: string;
  mode: InventoryUnitDeleteMode;
}

@Injectable()
export class InventoryUnitsService {
  constructor(
    @InjectRepository(InventoryUnit) private readonly repo: Repository<InventoryUnit>,
    @InjectRepository(ItemType) private readonly itemTypes: Repository<ItemType>,
    @InjectRepository(Location) private readonly locations: Repository<Location>,
    private readonly dataSource: DataSource,
  ) {}

  async create(dto: CreateInventoryUnitDto): Promise<InventoryUnit> {
    const itemType = await this.itemTypes.findOne({ where: { id: dto.itemTypeId } });
    if (!itemType) throw new NotFoundException('Tipe barang tidak ditemukan');

    // Unit fisik hanya untuk PER_UNIT; consumable memakai consumable_stocks.
    if (itemType.itemClass !== ItemClass.PER_UNIT) {
      throw new ConflictException(
        'Unit inventaris hanya dapat dibuat untuk tipe barang PER_UNIT. Barang CONSUMABLE menggunakan stok.',
      );
    }
    await this.assertLocationExists(dto.locationId);
    await this.assertUnique(dto.inventoryCode, undefined);

    const currentCondition = dto.currentCondition ?? ItemCondition.LAYAK_PAKAI;
    const derivedAvailability =
      this.defaultAvailabilityForCondition(currentCondition);

    // Satu sumber kebenaran: status ketersediaan mengikuti kondisi fisik.
    // (BOOKED/BORROWED sudah ditolak DTO karena bukan status manual.)
    if (
      dto.availabilityStatus !== undefined &&
      dto.availabilityStatus !== derivedAvailability
    ) {
      throw new ConflictException({
        message: `Kondisi ${currentCondition} mensyaratkan status ${derivedAvailability}`,
        code: 'INCONSISTENT_UNIT_STATE',
        details: {
          currentCondition,
          derivedAvailability,
          requestedAvailability: dto.availabilityStatus,
        },
      });
    }

    const base = {
      itemTypeId: dto.itemTypeId,
      locationId: dto.locationId,
      inventoryCode: dto.inventoryCode,
      serialNumber: dto.serialNumber ?? null,
      currentCondition,
      availabilityStatus: dto.availabilityStatus ?? derivedAvailability,
      purchaseDate: dto.purchaseDate ?? null,
      notes: dto.notes ?? null,
    };

    if (dto.barcodeMode === BarcodeMode.AUTO) {
      // Barcode dibuat backend, bukan dipercaya dari frontend. Bila dua request
      // bersamaan menghasilkan nilai sama, unique constraint DB menjadi pengaman
      // terakhir dan proses diulang dengan kandidat baru.
      const saved = await this.saveWithGeneratedBarcode(base);
      return this.findOne(saved.id);
    }

    const barcode = this.resolveManualBarcode(dto.barcode);
    await this.assertUnique(undefined, barcode);
    try {
      const saved = await this.repo.save(
        this.repo.create({ ...base, barcode }),
      );
      return this.findOne(saved.id);
    } catch (error) {
      throw this.mapUniqueViolation(error);
    }
  }

  async findAll(query: ListInventoryUnitsQueryDto): Promise<Paginated<InventoryUnit>> {
    const qb = this.buildFilteredQuery(query)
      .orderBy('u.inventoryCode', 'ASC')
      .skip((query.page - 1) * query.limit)
      .take(query.limit);

    const [data, total] = await qb.getManyAndCount();
    return toPaginated(data, total, query.page, query.limit);
  }

  /**
   * Seluruh unit aktif yang cocok dengan filter katalog (tanpa paginasi).
   * Dipakai ekspor Excel agar file berisi semua baris yang sesuai filter,
   * bukan hanya halaman yang sedang tampil.
   */
  async findAllForExport(
    query: ListInventoryUnitsQueryDto,
  ): Promise<InventoryUnit[]> {
    return this.buildFilteredQuery(query, { includeRelationNames: true })
      .orderBy('u.inventoryCode', 'ASC')
      .getMany();
  }

  /**
   * Cari unit berdasarkan barcode tersimpan (scan kamera / input manual).
   * Barcode adalah nilai otoritatif di database; unit terarsip tidak ditemukan.
   */
  async findByBarcode(barcode: string): Promise<InventoryUnit> {
    const value = normalizeBarcode(barcode ?? '');
    if (!value) {
      throw new BadRequestException('Barcode wajib diisi');
    }

    const unit = await this.repo.findOne({
      where: { barcode: value, deletedAt: IsNull() },
      relations: { itemType: { category: true }, location: true },
    });
    if (!unit) {
      throw new NotFoundException({
        message: `Tidak ada unit inventaris dengan barcode ${value}`,
        code: 'BARCODE_NOT_FOUND',
      });
    }
    return unit;
  }

  async findOne(id: string): Promise<InventoryUnit> {
    const unit = await this.repo.findOne({
      where: { id, deletedAt: IsNull() },
      relations: { itemType: true, location: true },
    });
    if (!unit) throw new NotFoundException('Unit inventaris tidak ditemukan');
    return unit;
  }

  async update(
    id: string,
    dto: UpdateInventoryUnitDto,
    actorUserId?: string,
  ): Promise<InventoryUnit> {
    try {
      await this.dataSource.transaction(async (manager) => {
        // Lock baris: handover/return/repair bisa mengubah row yang sama.
        const unit = await manager.findOne(InventoryUnit, {
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        // Sengaja cek deletedAt manual (bukan operator IsNull) agar unit yang
        // sudah diarsipkan tidak dapat diedit/dihidupkan kembali.
        if (!unit || unit.deletedAt) {
          throw new NotFoundException('Unit inventaris tidak ditemukan');
        }

        const isLocked =
          unit.availabilityStatus === AvailabilityStatus.BOOKED ||
          unit.availabilityStatus === AvailabilityStatus.BORROWED;

        if (dto.locationId !== undefined && dto.locationId !== unit.locationId) {
          await this.assertLocationExists(dto.locationId);
        }

        // Barcode hanya berubah bila pengguna secara eksplisit meminta mode
        // auto/manual atau mengirim nilai barcode. Tanpa itu barcode lama tetap.
        let nextBarcode: string | undefined;
        if (dto.barcodeMode === BarcodeMode.AUTO) {
          nextBarcode = await this.generateUniqueBarcode(manager);
        } else if (dto.barcodeMode === BarcodeMode.MANUAL) {
          nextBarcode = this.resolveManualBarcode(dto.barcode);
        } else if (dto.barcode !== undefined) {
          nextBarcode = this.resolveManualBarcode(dto.barcode);
        }

        if (dto.inventoryCode !== undefined || nextBarcode !== undefined) {
          await this.assertUnique(
            dto.inventoryCode !== unit.inventoryCode
              ? dto.inventoryCode
              : undefined,
            nextBarcode !== unit.barcode ? nextBarcode : undefined,
            id,
          );
        }

        // Unit yang sedang BOOKED/BORROWED dikunci oleh proses peminjaman.
        if (
          dto.availabilityStatus !== undefined &&
          dto.availabilityStatus !== unit.availabilityStatus &&
          isLocked
        ) {
          throw new ConflictException(
            `Status unit ${unit.availabilityStatus} dikelola oleh proses peminjaman dan tidak dapat diubah manual`,
          );
        }

        // Kondisi fisik unit yang sedang keluar tidak boleh diubah manual;
        // kondisi final ditentukan oleh proses pengembalian.
        if (
          dto.currentCondition !== undefined &&
          dto.currentCondition !== unit.currentCondition &&
          isLocked
        ) {
          throw new ConflictException({
            message: `Kondisi unit ${unit.availabilityStatus} ditentukan oleh proses pengembalian dan tidak dapat diubah manual`,
            code: 'UNIT_LOCKED',
            details: {
              inventoryUnitId: unit.id,
              availabilityStatus: unit.availabilityStatus,
            },
          });
        }

        let derivedAvailability: AvailabilityStatus | undefined;
        let activeRepair: RepairRecord | null = null;

        if (dto.currentCondition !== undefined && !isLocked) {
          derivedAvailability = this.defaultAvailabilityForCondition(
            dto.currentCondition,
          );

          // Satu sumber kebenaran: kondisi non-layak tidak boleh berstatus tersedia.
          if (
            dto.availabilityStatus !== undefined &&
            dto.availabilityStatus !== derivedAvailability
          ) {
            throw new ConflictException({
              message: `Kondisi ${dto.currentCondition} mensyaratkan status ${derivedAvailability}`,
              code: 'INCONSISTENT_UNIT_STATE',
              details: {
                currentCondition: dto.currentCondition,
                derivedAvailability,
                requestedAvailability: dto.availabilityStatus,
              },
            });
          }

          // Perbaikan yang masih aktif hanya boleh ditutup lewat aksi repair
          // (complete/unrepairable), bukan dengan mengubah kondisi manual.
          if (dto.currentCondition !== ItemCondition.PERLU_DIPERBAIKI) {
            activeRepair = await this.findActiveRepair(manager, unit.id);
            if (activeRepair) {
              throw new ConflictException({
                message: `Unit ${unit.inventoryCode} masih memiliki perbaikan aktif; selesaikan melalui halaman perbaikan`,
                code: 'ACTIVE_REPAIR_EXISTS',
                details: {
                  repairId: activeRepair.id,
                  repairStatus: activeRepair.repairStatus,
                },
              });
            }
          }
        } else if (dto.availabilityStatus !== undefined && !isLocked) {
          // PATCH status saja juga harus konsisten dengan kondisi yang tersimpan.
          const expected = this.defaultAvailabilityForCondition(
            unit.currentCondition,
          );
          if (dto.availabilityStatus !== expected) {
            throw new ConflictException({
              message: `Kondisi ${unit.currentCondition} mensyaratkan status ${expected}`,
              code: 'INCONSISTENT_UNIT_STATE',
              details: {
                currentCondition: unit.currentCondition,
                derivedAvailability: expected,
                requestedAvailability: dto.availabilityStatus,
              },
            });
          }
        }

        // Hanya field yang dikirim DTO yang ditulis. Field lain (availability,
        // condition, dll.) tidak boleh dikembalikan ke snapshot lama.
        const patch: Partial<InventoryUnit> = {};
        if (dto.locationId !== undefined) patch.locationId = dto.locationId;
        if (dto.inventoryCode !== undefined) patch.inventoryCode = dto.inventoryCode;
        if (dto.serialNumber !== undefined) patch.serialNumber = dto.serialNumber;
        if (nextBarcode !== undefined) patch.barcode = nextBarcode;
        if (dto.currentCondition !== undefined) {
          patch.currentCondition = dto.currentCondition;
          if (!isLocked) patch.availabilityStatus = derivedAvailability;
        } else if (dto.availabilityStatus !== undefined) {
          patch.availabilityStatus = dto.availabilityStatus;
        }
        if (dto.purchaseDate !== undefined) patch.purchaseDate = dto.purchaseDate;
        if (dto.notes !== undefined) patch.notes = dto.notes;

        if (Object.keys(patch).length) {
          await manager.update(InventoryUnit, { id }, patch);
        }

        // Menandai unit perlu diperbaiki juga membuat antrean perbaikan agar
        // riwayat dan filter inventaris tetap konsisten. Record aktif yang sudah
        // ada (mis. dari return) tidak diduplikasi.
        if (
          !isLocked &&
          dto.currentCondition === ItemCondition.PERLU_DIPERBAIKI &&
          actorUserId
        ) {
          activeRepair =
            activeRepair ?? (await this.findActiveRepair(manager, unit.id));
          if (!activeRepair) {
            await manager.save(
              manager.create(RepairRecord, {
                inventoryUnitId: unit.id,
                problemDescription:
                  dto.notes?.trim() ||
                  'Ditandai perlu diperbaiki melalui halaman inventaris',
                repairStatus: RepairStatus.MENUNGGU_PERBAIKAN,
                startedAt: new Date(),
                completedAt: null,
                repairNotes: null,
                handledBy: actorUserId,
              }),
            );
          }
        }
      });
    } catch (error) {
      throw this.mapUniqueViolation(error);
    }
    return this.findOne(id);
  }

  /**
   * Hapus unit inventaris.
   *
   * - BOOKED/BORROWED selalu ditolak.
   * - Unit tanpa riwayat (repair/booking/handover) dihapus fisik karena aman
   *   dan tidak ada FK yang akan rusak.
   * - Unit bersejarah hanya diarsipkan (soft delete) agar riwayat tetap utuh.
   */
  async remove(id: string): Promise<InventoryUnitDeleteResult> {
    return this.dataSource.transaction(async (manager) => {
      const unit = await manager.findOne(InventoryUnit, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!unit || unit.deletedAt) {
        throw new NotFoundException('Unit inventaris tidak ditemukan');
      }

      if (
        unit.availabilityStatus === AvailabilityStatus.BOOKED ||
        unit.availabilityStatus === AvailabilityStatus.BORROWED
      ) {
        throw new ConflictException({
          message: `Unit ${unit.inventoryCode} sedang ${unit.availabilityStatus} dan tidak dapat dihapus`,
          code: 'UNIT_IN_USE',
          details: {
            inventoryUnitId: unit.id,
            availabilityStatus: unit.availabilityStatus,
          },
        });
      }

      const [repairs, bookings, handovers] = await Promise.all([
        manager.count(RepairRecord, { where: { inventoryUnitId: id } }),
        manager.count(ItemBooking, { where: { inventoryUnitId: id } }),
        manager.count(HandoverItem, { where: { inventoryUnitId: id } }),
      ]);

      if (repairs + bookings + handovers > 0) {
        await manager.update(
          InventoryUnit,
          { id },
          { deletedAt: new Date() },
        );
        return { id, mode: 'SOFT' as const };
      }

      await manager.delete(InventoryUnit, { id });
      return { id, mode: 'HARD' as const };
    });
  }

  /**
   * Status ketersediaan yang konsisten dengan kondisi fisik unit.
   * BOOKED/BORROWED tidak pernah diturunkan dari kondisi.
   */
  private defaultAvailabilityForCondition(
    condition: ItemCondition,
  ): AvailabilityStatus {
    switch (condition) {
      case ItemCondition.PERLU_DIPERBAIKI:
        return AvailabilityStatus.REPAIR;
      case ItemCondition.RUSAK_TOTAL:
        return AvailabilityStatus.UNAVAILABLE;
      case ItemCondition.LAYAK_PAKAI:
        return AvailabilityStatus.AVAILABLE;
    }
  }

  private async findActiveRepair(
    manager: EntityManager,
    inventoryUnitId: string,
  ): Promise<RepairRecord | null> {
    const records = await manager.find(RepairRecord, {
      where: { inventoryUnitId },
    });
    return (
      records.find(
        (record) =>
          record.repairStatus === RepairStatus.MENUNGGU_PERBAIKAN ||
          record.repairStatus === RepairStatus.SEDANG_DIPERBAIKI,
      ) ?? null
    );
  }

  private async assertLocationExists(locationId: string): Promise<void> {
    if (!(await this.locations.exists({ where: { id: locationId } }))) {
      throw new NotFoundException('Lokasi tidak ditemukan');
    }
  }

  /**
   * Simpan unit mode otomatis. Barcode dihasilkan backend; bila terjadi
   * tabrakan unique constraint (dua request bersamaan), coba kandidat baru.
   */
  private async saveWithGeneratedBarcode(
    data: Partial<InventoryUnit>,
  ): Promise<InventoryUnit> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const barcode = generateBarcode();
      try {
        return await this.repo.save(this.repo.create({ ...data, barcode }));
      } catch (error) {
        const detail = getPgErrorDetail(error);
        if (isUniqueViolation(error) && detail.includes('(barcode)')) {
          continue;
        }
        throw this.mapUniqueViolation(error);
      }
    }
    throw new ConflictException(
      'Gagal membuat barcode otomatis yang unik. Silakan coba lagi.',
    );
  }

  private async generateUniqueBarcode(
    manager: EntityManager,
  ): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = generateBarcode();
      const existing = await manager.findOne(InventoryUnit, {
        where: { barcode: candidate },
      });
      if (!existing) return candidate;
    }
    throw new ConflictException(
      'Gagal membuat barcode otomatis yang unik. Silakan coba lagi.',
    );
  }

  private resolveManualBarcode(barcode?: string): string {
    const value = normalizeBarcode(barcode ?? '');
    if (!isValidManualBarcode(value)) {
      throw new BadRequestException(
        'Barcode manual wajib diisi dan hanya boleh berisi huruf, angka, titik, garis bawah, serta tanda hubung',
      );
    }
    return value;
  }

  /** Petakan pelanggaran unique constraint menjadi 409 yang informatif. */
  private mapUniqueViolation(error: unknown): never {
    if (isUniqueViolation(error)) {
      const detail = getPgErrorDetail(error);
      if (detail.includes('(barcode)')) {
        throw new ConflictException('Barcode sudah digunakan unit lain');
      }
      if (detail.includes('(inventory_code)')) {
        throw new ConflictException('Kode inventaris sudah digunakan unit lain');
      }
      throw new ConflictException(
        'Kode inventaris atau barcode sudah digunakan unit lain',
      );
    }
    throw error;
  }

  private buildFilteredQuery(
    query: ListInventoryUnitsQueryDto,
    options: { includeRelationNames?: boolean } = {},
  ): SelectQueryBuilder<InventoryUnit> {
    const qb = this.repo
      .createQueryBuilder('u')
      .leftJoinAndSelect('u.itemType', 't')
      .leftJoinAndSelect('u.location', 'l')
      .where('u.deletedAt IS NULL');

    if (query.itemTypeId) {
      qb.andWhere('u.itemTypeId = :tid', { tid: query.itemTypeId });
    }
    if (query.locationId) {
      qb.andWhere('u.locationId = :lid', { lid: query.locationId });
    }
    if (query.availabilityStatus) {
      qb.andWhere('u.availabilityStatus = :av', { av: query.availabilityStatus });
    }
    if (query.currentCondition) {
      qb.andWhere('u.currentCondition = :cc', { cc: query.currentCondition });
    }
    if (query.search) {
      // Pencarian katalog mencakup kode, barcode, dan nomor seri. Ekspor juga
      // mencocokkan nama barang/kategori/lokasi agar hasil file sama dengan
      // filter yang terlihat di UI (UI memfilter nama & lokasi di klien).
      const clauses = [
        'u.inventoryCode ILIKE :s',
        'u.barcode ILIKE :s',
        'u.serialNumber ILIKE :s',
      ];
      if (options.includeRelationNames) {
        qb.leftJoinAndSelect('t.category', 'c');
        clauses.push('t.name ILIKE :s', 'c.name ILIKE :s', 'l.name ILIKE :s');
      }
      qb.andWhere(`(${clauses.join(' OR ')})`, {
        s: `%${escapeLike(query.search)}%`,
      });
    }

    return qb;
  }

  private async assertUnique(code?: string, barcode?: string, excludeId?: string): Promise<void> {
    const conflicts: string[] = [];
    for (const [field, value, label] of [
      ['inventoryCode', code, 'Inventory code'],
      ['barcode', barcode, 'Barcode'],
    ] as const) {
      if (!value) continue;
      const qb = this.repo.createQueryBuilder('u').where(`u.${field} = :v`, { v: value });
      if (excludeId) qb.andWhere('u.id <> :id', { id: excludeId });
      if (await qb.getExists()) conflicts.push(`${label} sudah digunakan`);
    }
    if (conflicts.length) throw new ConflictException(conflicts);
  }
}
