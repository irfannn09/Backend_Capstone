import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { Paginated, toPaginated } from '../common/dto/pagination-query.dto';
import {
  AvailabilityStatus,
  ItemCondition,
  RepairStatus,
} from '../common/enums';
import { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { InventoryUnit } from '../inventory/entities/inventory-unit.entity';
import { CreateRepairDto } from './dto/create-repair.dto';
import { ListRepairsQueryDto } from './dto/list-repairs-query.dto';
import { RepairActionDto } from './dto/repair-action.dto';
import { RepairResponseDto } from './dto/repair-response.dto';
import { RepairRecord } from './entities/repair-record.entity';

/**
 * Workflow perbaikan barang per unit.
 *
 * Transisi yang diizinkan (tidak ada reopen/rework):
 *   MENUNGGU_PERBAIKAN -> SEDANG_DIPERBAIKI
 *   SEDANG_DIPERBAIKI  -> SELESAI_DIPERBAIKI
 *   SEDANG_DIPERBAIKI  -> TIDAK_DAPAT_DIPERBAIKI
 *
 * Status repair dan kondisi unit fisik diubah dalam satu transaksi.
 * Status akhir ditentukan oleh endpoint aksi, bukan dari body request.
 * `handledBy` selalu berasal dari user JWT.
 */
@Injectable()
export class RepairsService {
  private readonly logger = new Logger(RepairsService.name);

  constructor(private readonly dataSource: DataSource) {}

  /**
   * Catat kerusakan unit secara langsung dan buat repair record baru.
   *
   * Aturan:
   *  - Unit harus ada dan tidak sedang BOOKED/BORROWED (barang sedang keluar).
   *  - Unit RUSAK_TOTAL/UNAVAILABLE tidak dapat dibuka perbaikan baru.
   *  - Satu unit hanya boleh punya satu repair record aktif
   *    (MENUNGGU_PERBAIKAN/SEDANG_DIPERBAIKI). Ini mencegah duplikasi dengan
   *    RepairRecord yang dibuat otomatis oleh proses pengembalian.
   *  - Unit dan repair record diubah dalam satu transaksi.
   */
  async create(
    actor: AuthenticatedUser,
    dto: CreateRepairDto,
  ): Promise<RepairResponseDto> {
    const repairId = await this.dataSource.transaction(async (manager) => {
      const unit = await manager.findOne(InventoryUnit, {
        where: { id: dto.inventoryUnitId },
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
          message: `Unit ${unit.inventoryCode} sedang ${unit.availabilityStatus} dan belum dapat dicatat untuk perbaikan`,
          code: 'UNIT_NOT_IN_RACK',
          details: {
            inventoryUnitId: unit.id,
            availabilityStatus: unit.availabilityStatus,
          },
        });
      }

      if (
        unit.currentCondition === ItemCondition.RUSAK_TOTAL ||
        unit.availabilityStatus === AvailabilityStatus.UNAVAILABLE
      ) {
        throw new ConflictException({
          message: `Unit ${unit.inventoryCode} sudah berstatus tidak tersedia/rusak total`,
          code: 'UNIT_ALREADY_UNUSABLE',
          details: {
            inventoryUnitId: unit.id,
            currentCondition: unit.currentCondition,
            availabilityStatus: unit.availabilityStatus,
          },
        });
      }

      const active = await this.findActiveRepair(manager, unit.id);
      if (active) {
        throw new ConflictException({
          message: `Unit ${unit.inventoryCode} sudah memiliki perbaikan aktif`,
          code: 'REPAIR_ALREADY_EXISTS',
          details: {
            repairId: active.id,
            repairStatus: active.repairStatus,
          },
        });
      }

      const record = await manager.save(
        manager.create(RepairRecord, {
          inventoryUnitId: unit.id,
          problemDescription: dto.problemDescription,
          repairStatus: RepairStatus.MENUNGGU_PERBAIKAN,
          startedAt: new Date(),
          completedAt: null,
          repairNotes: dto.repairNotes ?? null,
          handledBy: actor.userId,
        }),
      );

      unit.currentCondition = ItemCondition.PERLU_DIPERBAIKI;
      unit.availabilityStatus = AvailabilityStatus.REPAIR;
      await manager.save(unit);

      return record.id;
    });

    this.logger.log(
      `Repair baru untuk unit ${dto.inventoryUnitId} dicatat oleh sapras ${actor.userId}`,
    );
    return this.findOne(repairId);
  }

  /** MENUNGGU_PERBAIKAN -> SEDANG_DIPERBAIKI. */
  async start(
    actor: AuthenticatedUser,
    id: string,
    dto?: RepairActionDto,
  ): Promise<RepairResponseDto> {
    return this.transition(
      actor,
      id,
      RepairStatus.MENUNGGU_PERBAIKAN,
      RepairStatus.SEDANG_DIPERBAIKI,
      dto,
    );
  }

  /** SEDANG_DIPERBAIKI -> SELESAI_DIPERBAIKI. */
  async complete(
    actor: AuthenticatedUser,
    id: string,
    dto?: RepairActionDto,
  ): Promise<RepairResponseDto> {
    return this.transition(
      actor,
      id,
      RepairStatus.SEDANG_DIPERBAIKI,
      RepairStatus.SELESAI_DIPERBAIKI,
      dto,
    );
  }

  /** SEDANG_DIPERBAIKI -> TIDAK_DAPAT_DIPERBAIKI. */
  async markUnrepairable(
    actor: AuthenticatedUser,
    id: string,
    dto?: RepairActionDto,
  ): Promise<RepairResponseDto> {
    return this.transition(
      actor,
      id,
      RepairStatus.SEDANG_DIPERBAIKI,
      RepairStatus.TIDAK_DAPAT_DIPERBAIKI,
      dto,
    );
  }

  async findOne(id: string): Promise<RepairResponseDto> {
    const record = await this.dataSource.manager.findOne(RepairRecord, {
      where: { id },
      relations: { inventoryUnit: true },
    });
    if (!record) {
      throw new NotFoundException('Data perbaikan tidak ditemukan');
    }
    return RepairResponseDto.from(record);
  }

  /**
   * Discovery repair record (mis. yang baru dibuat dari return PERLU_DIPERBAIKI)
   * tanpa perlu mengakses database langsung.
   */
  async findAll(query: ListRepairsQueryDto): Promise<Paginated<RepairResponseDto>> {
    const qb = this.dataSource.manager
      .createQueryBuilder(RepairRecord, 'r')
      .leftJoinAndSelect('r.inventoryUnit', 'u');

    if (query.inventoryUnitId) {
      qb.andWhere('r.inventoryUnitId = :inventoryUnitId', {
        inventoryUnitId: query.inventoryUnitId,
      });
    }
    if (query.repairStatus) {
      qb.andWhere('r.repairStatus = :repairStatus', {
        repairStatus: query.repairStatus,
      });
    }
    qb.orderBy('r.createdAt', 'DESC')
      .addOrderBy('r.id', 'ASC')
      .skip((query.page - 1) * query.limit)
      .take(query.limit);

    const [data, total] = await qb.getManyAndCount();
    return toPaginated(
      data.map((record) => RepairResponseDto.from(record)),
      total,
      query.page,
      query.limit,
    );
  }

  private async transition(
    actor: AuthenticatedUser,
    id: string,
    expected: RepairStatus,
    next: RepairStatus,
    dto?: RepairActionDto,
  ): Promise<RepairResponseDto> {
    const repairId = await this.dataSource.transaction(async (manager) => {
      const record = await manager.findOne(RepairRecord, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!record) {
        throw new NotFoundException('Data perbaikan tidak ditemukan');
      }

      if (record.repairStatus !== expected) {
        throw new ConflictException({
          message: `Perbaikan berstatus ${record.repairStatus} tidak dapat diubah menjadi ${next}`,
          code: 'INVALID_REPAIR_TRANSITION',
          details: {
            currentStatus: record.repairStatus,
            requestedStatus: next,
          },
        });
      }

      const unit = await manager.findOne(InventoryUnit, {
        where: { id: record.inventoryUnitId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!unit || unit.deletedAt) {
        throw new NotFoundException(
          `Unit inventaris ${record.inventoryUnitId} tidak ditemukan`,
        );
      }

      // Jangan pernah mengembalikan unit ke AVAILABLE saat unit masih
      // dipinjam/dipesan. Barang baru boleh masuk rak setelah kembali.
      if (
        next === RepairStatus.SELESAI_DIPERBAIKI &&
        (unit.availabilityStatus === AvailabilityStatus.BOOKED ||
          unit.availabilityStatus === AvailabilityStatus.BORROWED)
      ) {
        throw new ConflictException({
          message: `Unit ${unit.inventoryCode} masih ${unit.availabilityStatus} dan belum dapat dikembalikan ke rak`,
          code: 'UNIT_NOT_IN_RACK',
          details: {
            inventoryUnitId: unit.id,
            availabilityStatus: unit.availabilityStatus,
          },
        });
      }

      const target = this.unitStateFor(next);

      record.repairStatus = next;
      record.handledBy = actor.userId;
      if (dto?.repairNotes !== undefined) {
        record.repairNotes = dto.repairNotes ?? null;
      }
      if (
        next === RepairStatus.SELESAI_DIPERBAIKI ||
        next === RepairStatus.TIDAK_DAPAT_DIPERBAIKI
      ) {
        record.completedAt = new Date();
      }
      await manager.save(record);

      unit.currentCondition = target.currentCondition;
      unit.availabilityStatus = target.availabilityStatus;
      await manager.save(unit);

      return record.id;
    });

    this.logger.log(
      `Repair ${id} diubah ke ${next} oleh sapras ${actor.userId}`,
    );
    return this.findOne(repairId);
  }

  /** Repair aktif = belum selesai dan belum dinyatakan tidak dapat diperbaiki. */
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

  private unitStateFor(status: RepairStatus): {
    currentCondition: ItemCondition;
    availabilityStatus: AvailabilityStatus;
  } {
    switch (status) {
      case RepairStatus.SEDANG_DIPERBAIKI:
        return {
          currentCondition: ItemCondition.PERLU_DIPERBAIKI,
          availabilityStatus: AvailabilityStatus.REPAIR,
        };
      case RepairStatus.SELESAI_DIPERBAIKI:
        return {
          currentCondition: ItemCondition.LAYAK_PAKAI,
          availabilityStatus: AvailabilityStatus.AVAILABLE,
        };
      case RepairStatus.TIDAK_DAPAT_DIPERBAIKI:
        return {
          currentCondition: ItemCondition.RUSAK_TOTAL,
          availabilityStatus: AvailabilityStatus.UNAVAILABLE,
        };
      case RepairStatus.MENUNGGU_PERBAIKAN:
        return {
          currentCondition: ItemCondition.PERLU_DIPERBAIKI,
          availabilityStatus: AvailabilityStatus.REPAIR,
        };
    }
  }
}
