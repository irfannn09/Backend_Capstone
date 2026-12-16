import { Injectable } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { AvailabilityStatus, ItemCondition } from '../common/enums';
import {
  InventoryUnitHistoryEvent,
  InventoryUnitHistoryEventType,
  InventoryUnitHistoryService,
} from './inventory-unit-history.service';
import { InventoryUnitHistoryFilterDto } from './dto/inventory-unit-history.dto';

export const INVENTORY_UNIT_HISTORY_EXPORT_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const EVENT_LABEL: Record<InventoryUnitHistoryEventType, string> = {
  UNIT_CREATED: 'UNIT DIBUAT',
  HANDOVER: 'HANDOVER / DISERAHKAN',
  RETURN: 'PENGEMBALIAN',
  REPAIR_STARTED: 'PERBAIKAN DICATAT',
  REPAIR_COMPLETED: 'PERBAIKAN SELESAI',
  REPAIR_UNREPAIRABLE: 'TIDAK DAPAT DIPERBAIKI',
};

const CONDITION_LABEL: Record<ItemCondition, string> = {
  [ItemCondition.LAYAK_PAKAI]: 'Layak Pakai',
  [ItemCondition.PERLU_DIPERBAIKI]: 'Perlu Diperbaiki',
  [ItemCondition.RUSAK_TOTAL]: 'Rusak Total',
};

const STATUS_LABEL: Record<AvailabilityStatus, string> = {
  [AvailabilityStatus.AVAILABLE]: 'Tersedia',
  [AvailabilityStatus.BOOKED]: 'Dipesan',
  [AvailabilityStatus.BORROWED]: 'Dipinjam',
  [AvailabilityStatus.REPAIR]: 'Perbaikan',
  [AvailabilityStatus.UNAVAILABLE]: 'Tidak Tersedia',
};

/**
 * Ekspor riwayat satu unit inventaris PER_UNIT ke file Excel (.xlsx) asli.
 *
 * - Seluruh event yang lolos filter diekspor, bukan hanya satu halaman UI.
 * - Kolom kondisi/status/peminjam/petugas/catatan hanya diisi bila nilainya
 *   tercatat pada transaksi (lihat InventoryUnitHistoryService).
 * - Lokasi unit diberi judul "Lokasi Unit (saat ini)" karena lokasi historis
 *   per transaksi tidak disimpan oleh skema.
 */
@Injectable()
export class InventoryUnitHistoryExportService {
  constructor(private readonly history: InventoryUnitHistoryService) {}

  async export(
    id: string,
    query: InventoryUnitHistoryFilterDto,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const { unit, events } = await this.history.findAllForExport(id, query);
    const buffer = await this.buildWorkbook(unit, events);
    return { buffer, filename: this.filename(unit) };
  }

  async buildWorkbook(
    unit: {
      inventoryCode: string;
      barcode: string;
      itemType?: { name?: string | null } | null;
      location?: { name?: string | null } | null;
    },
    events: InventoryUnitHistoryEvent[],
  ): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'inventarisMuhamka';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Riwayat Unit Inventaris', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });

    sheet.columns = [
      { header: 'No', key: 'no', width: 6 },
      { header: 'Nama Barang', key: 'name', width: 30 },
      { header: 'Kode Inventaris', key: 'code', width: 18 },
      { header: 'Barcode', key: 'barcode', width: 24 },
      { header: 'Tanggal/Waktu (UTC)', key: 'date', width: 22 },
      { header: 'Jenis Aktivitas', key: 'type', width: 24 },
      { header: 'Kondisi Sebelum', key: 'conditionBefore', width: 20 },
      { header: 'Kondisi Sesudah', key: 'conditionAfter', width: 20 },
      { header: 'Status Sebelum', key: 'statusBefore', width: 18 },
      { header: 'Status Sesudah', key: 'statusAfter', width: 18 },
      { header: 'Peminjam', key: 'borrower', width: 26 },
      { header: 'Petugas', key: 'officer', width: 26 },
      { header: 'Lokasi Unit (saat ini)', key: 'location', width: 24 },
      { header: 'Catatan', key: 'notes', width: 40 },
      { header: 'Referensi', key: 'reference', width: 20 },
    ];

    const header = sheet.getRow(1);
    header.font = { bold: true };
    header.alignment = { vertical: 'middle' };
    header.height = 22;
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: sheet.columns.length },
    };

    const location = unit.location?.name ?? '';
    events.forEach((event, index) => {
      sheet.addRow({
        no: index + 1,
        name: unit.itemType?.name ?? '',
        code: unit.inventoryCode,
        barcode: unit.barcode,
        date: this.formatUtc(event.occurredAt),
        type: EVENT_LABEL[event.type] ?? event.type,
        conditionBefore: event.conditionBefore
          ? CONDITION_LABEL[event.conditionBefore]
          : '',
        conditionAfter: event.conditionAfter
          ? CONDITION_LABEL[event.conditionAfter]
          : '',
        statusBefore: event.statusBefore
          ? STATUS_LABEL[event.statusBefore]
          : '',
        statusAfter: event.statusAfter ? STATUS_LABEL[event.statusAfter] : '',
        borrower: event.borrowerName ?? '',
        officer: event.officerName ?? '',
        location,
        notes: event.notes ?? '',
        reference: event.reference ?? '',
      });
    });

    const data = await workbook.xlsx.writeBuffer();
    return Buffer.from(data);
  }

  private formatUtc(value: Date): string {
    const pad = (part: number) => part.toString().padStart(2, '0');
    return (
      `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}` +
      `-${pad(value.getUTCDate())} ${pad(value.getUTCHours())}` +
      `:${pad(value.getUTCMinutes())}:${pad(value.getUTCSeconds())}`
    );
  }

  private filename(
    unit: { inventoryCode: string },
    now: Date = new Date(),
  ): string {
    const pad = (value: number) => value.toString().padStart(2, '0');
    const stamp =
      `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
      `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const code = unit.inventoryCode
      .trim()
      .replace(/[^A-Za-z0-9._-]/g, '-');
    return `riwayat-unit-${code || 'inventaris'}-${stamp}.xlsx`;
  }
}
