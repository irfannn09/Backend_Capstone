import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Paginated, toPaginated } from '../common/dto/pagination-query.dto';
import {
  AvailabilityStatus,
  ItemCondition,
  RepairStatus,
} from '../common/enums';
import { HandoverItem } from '../handovers/entities/handover-item.entity';
import { RepairRecord } from '../repairs/entities/repair-record.entity';
import { ReturnItem } from '../returns/entities/return-item.entity';
import {
  InventoryUnitHistoryFilterDto,
  InventoryUnitHistoryFilterType,
  ListInventoryUnitHistoryQueryDto,
} from './dto/inventory-unit-history.dto';
import { InventoryUnit } from './entities/inventory-unit.entity';

export type InventoryUnitHistoryEventType =
  | 'UNIT_CREATED'
  | 'HANDOVER'
  | 'RETURN'
  | 'REPAIR_STARTED'
  | 'REPAIR_COMPLETED'
  | 'REPAIR_UNREPAIRABLE';

/**
 * Satu baris riwayat unit fisik PER_UNIT.
 *
 * Semua nilai berasal dari tabel yang benar-benar menyimpan data transaksi.
 * Bila suatu field tidak pernah dicatat pada transaksi tersebut, nilainya
 * `null` dan UI/ekspor tidak menampilkan/mengisi apa pun (tidak dikarang).
 */
export interface InventoryUnitHistoryEvent {
  /** ID stabil per event, mis. `handover:<handover_item_id>`. */
  id: string;
  type: InventoryUnitHistoryEventType;
  occurredAt: Date;
  conditionBefore: ItemCondition | null;
  conditionAfter: ItemCondition | null;
  statusBefore: AvailabilityStatus | null;
  statusAfter: AvailabilityStatus | null;
  borrowerName: string | null;
  officerName: string | null;
  locationName: string | null;
  notes: string | null;
  reference: string | null;
}

export interface InventoryUnitHistoryExportData {
  unit: InventoryUnit;
  events: InventoryUnitHistoryEvent[];
}

/**
 * Riwayat unit inventaris PER_UNIT.
 *
 * Sumber data (tanpa tabel history baru):
 *  - inventory_units.created_at          -> unit dicatat
 *  - handover_items + handover_records   -> penyerahan barang
 *  - return_items + return_records       -> pengembalian + kondisi inspeksi
 *  - repair_records                      -> perbaikan dimulai/selesai
 *
 * `item_bookings` dipakai sebagai konteks transaksi handover/return (unit
 * fisik baru terhubung ke booking saat handover), bukan sebagai event
 * tersendiri agar satu transaksi tidak tampil dua kali.
 *
 * Perubahan lokasi/kondisi/status manual tidak memiliki tabel log, sehingga
 * tidak dibuat event palsu. Unit terarsip diperlakukan sebagai tidak ada,
 * sama seperti katalog.
 */
@Injectable()
export class InventoryUnitHistoryService {
  constructor(private readonly dataSource: DataSource) {}

  async findByUnitId(
    id: string,
    query: ListInventoryUnitHistoryQueryDto,
  ): Promise<Paginated<InventoryUnitHistoryEvent>> {
    const unit = await this.findActiveUnit(id);
    const events = this.applyFilters(await this.loadEvents(unit), query);
    const start = (query.page - 1) * query.limit;
    return toPaginated(
      events.slice(start, start + query.limit),
      events.length,
      query.page,
      query.limit,
    );
  }

  /** Seluruh event sesuai filter (tanpa pagination) untuk ekspor Excel. */
  async findAllForExport(
    id: string,
    query: InventoryUnitHistoryFilterDto,
  ): Promise<InventoryUnitHistoryExportData> {
    const unit = await this.findActiveUnit(id);
    return {
      unit,
      events: this.applyFilters(await this.loadEvents(unit), query),
    };
  }

  private async findActiveUnit(id: string): Promise<InventoryUnit> {
    const unit = await this.dataSource.getRepository(InventoryUnit).findOne({
      where: { id },
      relations: { itemType: true, location: true },
    });
    if (!unit || unit.deletedAt) {
      throw new NotFoundException('Unit inventaris tidak ditemukan');
    }
    return unit;
  }

  private async loadEvents(
    unit: InventoryUnit,
  ): Promise<InventoryUnitHistoryEvent[]> {
    const [handovers, returns, repairs] = await Promise.all([
      this.dataSource.getRepository(HandoverItem).find({
        where: { inventoryUnitId: unit.id },
        relations: {
          handover: {
            handedOverByUser: true,
            request: { user: true },
          },
        },
      }),
      this.dataSource.getRepository(ReturnItem).find({
        where: { handoverItem: { inventoryUnitId: unit.id } },
        relations: {
          handoverItem: true,
          return: {
            returnedByUser: true,
            request: { user: true },
          },
        },
      }),
      this.dataSource.getRepository(RepairRecord).find({
        where: { inventoryUnitId: unit.id },
        relations: { handler: true },
      }),
    ]);

    const events: InventoryUnitHistoryEvent[] = [
      {
        id: `unit-created:${unit.id}`,
        type: 'UNIT_CREATED',
        occurredAt: unit.createdAt,
        conditionBefore: null,
        conditionAfter: null,
        statusBefore: null,
        statusAfter: null,
        borrowerName: null,
        officerName: null,
        locationName: null,
        notes: null,
        reference: null,
      },
    ];

    for (const item of handovers) {
      const record = item.handover;
      if (!record) continue;
      events.push({
        id: `handover:${item.id}`,
        type: 'HANDOVER',
        occurredAt: record.handedOverAt,
        // Handover tidak menyimpan snapshot kondisi; hanya unit LAYAK_PAKAI
        // yang boleh diserahkan, tetapi nilai itu tidak ditulis per transaksi.
        conditionBefore: null,
        conditionAfter: null,
        statusBefore: null,
        // Handover service selalu mengubah unit menjadi BORROWED.
        statusAfter: AvailabilityStatus.BORROWED,
        borrowerName: record.request?.user?.name ?? null,
        officerName: record.handedOverByUser?.name ?? null,
        locationName: null,
        notes: record.notes ?? null,
        reference: record.request?.requestCode ?? null,
      });
    }

    for (const item of returns) {
      const record = item.return;
      if (!record) continue;
      events.push({
        id: `return:${item.id}`,
        type: 'RETURN',
        occurredAt: record.returnedAt,
        conditionBefore: null,
        conditionAfter: item.returnCondition,
        statusBefore: null,
        statusAfter: this.statusForReturnCondition(item.returnCondition),
        borrowerName: record.request?.user?.name ?? null,
        officerName: record.returnedByUser?.name ?? null,
        locationName: null,
        notes: item.notes ?? record.notes ?? null,
        reference: record.request?.requestCode ?? null,
      });
    }

    for (const record of repairs) {
      const completed = record.completedAt !== null;
      const startedEvent: InventoryUnitHistoryEvent = {
        id: `repair-start:${record.id}`,
        type: 'REPAIR_STARTED',
        occurredAt: record.startedAt,
        conditionBefore: null,
        // Pembuatan repair selalu menetapkan unit PERLU_DIPERBAIKI/REPAIR.
        conditionAfter: ItemCondition.PERLU_DIPERBAIKI,
        statusBefore: null,
        statusAfter: AvailabilityStatus.REPAIR,
        borrowerName: null,
        // handled_by diperbarui setiap transisi, sehingga hanya pasti sebagai
        // petugas pembuatan saat repair belum berpindah status.
        officerName: completed ? null : record.handler?.name ?? null,
        locationName: null,
        notes: record.problemDescription ?? null,
        reference: null,
      };
      events.push(startedEvent);

      if (!record.completedAt) continue;
      const isDone = record.repairStatus === RepairStatus.SELESAI_DIPERBAIKI;
      events.push({
        id: `repair-finish:${record.id}`,
        type: isDone ? 'REPAIR_COMPLETED' : 'REPAIR_UNREPAIRABLE',
        occurredAt: record.completedAt,
        conditionBefore: ItemCondition.PERLU_DIPERBAIKI,
        conditionAfter: isDone
          ? ItemCondition.LAYAK_PAKAI
          : ItemCondition.RUSAK_TOTAL,
        statusBefore: AvailabilityStatus.REPAIR,
        statusAfter: isDone
          ? AvailabilityStatus.AVAILABLE
          : AvailabilityStatus.UNAVAILABLE,
        borrowerName: null,
        officerName: record.handler?.name ?? null,
        locationName: null,
        notes: record.repairNotes ?? null,
        reference: null,
      });
    }

    return events.sort(
      (a, b) =>
        b.occurredAt.getTime() - a.occurredAt.getTime() ||
        a.id.localeCompare(b.id),
    );
  }

  private applyFilters(
    events: InventoryUnitHistoryEvent[],
    query: InventoryUnitHistoryFilterDto,
  ): InventoryUnitHistoryEvent[] {
    const from = this.parseBoundary(query.from, false);
    const to = this.parseBoundary(query.to, true);
    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException(
        'Tanggal awal tidak boleh setelah tanggal akhir',
      );
    }

    return events.filter((event) => {
      if (query.type && !this.matchesType(event.type, query.type)) {
        return false;
      }
      if (from && event.occurredAt.getTime() < from.getTime()) return false;
      if (to && event.occurredAt.getTime() > to.getTime()) return false;
      return true;
    });
  }

  private matchesType(
    eventType: InventoryUnitHistoryEventType,
    filter: InventoryUnitHistoryFilterType,
  ): boolean {
    if (filter === InventoryUnitHistoryFilterType.REPAIR) {
      return eventType.startsWith('REPAIR_');
    }
    return eventType === filter;
  }

  /**
   * Tanggal tanpa jam diperlakukan sebagai hari penuh UTC. Nilai dengan jam
   * dipakai apa adanya. Format sudah divalidasi `@IsDateString`.
   */
  private parseBoundary(value: string | undefined, endOfDay: boolean): Date | null {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      date.setUTCHours(endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0, endOfDay ? 999 : 0);
    }
    return date;
  }

  private statusForReturnCondition(
    condition: ItemCondition,
  ): AvailabilityStatus {
    switch (condition) {
      case ItemCondition.LAYAK_PAKAI:
        return AvailabilityStatus.AVAILABLE;
      case ItemCondition.PERLU_DIPERBAIKI:
        return AvailabilityStatus.REPAIR;
      case ItemCondition.RUSAK_TOTAL:
        return AvailabilityStatus.UNAVAILABLE;
    }
  }
}
