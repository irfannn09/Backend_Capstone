import { Injectable } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { AvailabilityStatus, ItemCondition } from '../common/enums';
import { ListInventoryUnitsQueryDto } from './dto/inventory-unit.dto';
import { InventoryUnit } from './entities/inventory-unit.entity';
import { InventoryUnitsService } from './inventory-units.service';

const AVAILABILITY_LABEL: Record<AvailabilityStatus, string> = {
  [AvailabilityStatus.AVAILABLE]: 'Tersedia',
  [AvailabilityStatus.BOOKED]: 'Dipesan',
  [AvailabilityStatus.BORROWED]: 'Dipinjam',
  [AvailabilityStatus.REPAIR]: 'Perbaikan',
  [AvailabilityStatus.UNAVAILABLE]: 'Tidak Tersedia',
};

const CONDITION_LABEL: Record<ItemCondition, string> = {
  [ItemCondition.LAYAK_PAKAI]: 'Layak Pakai',
  [ItemCondition.PERLU_DIPERBAIKI]: 'Perlu Diperbaiki',
  [ItemCondition.RUSAK_TOTAL]: 'Rusak Total',
};

export const INVENTORY_EXPORT_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Ekspor inventaris ke file Excel (.xlsx) asli.
 *
 * - Hanya unit aktif (deleted_at IS NULL), sama seperti katalog.
 * - Filter mengikuti query katalog yang sedang aktif di UI.
 * - Nilai kolom berasal langsung dari database; label enum hanya diterjemahkan
 *   ke istilah yang dipakai UI, bukan data baru.
 */
@Injectable()
export class InventoryExportService {
  constructor(private readonly units: InventoryUnitsService) {}

  async export(query: ListInventoryUnitsQueryDto): Promise<{
    buffer: Buffer;
    filename: string;
  }> {
    const rows = await this.units.findAllForExport(query);
    const buffer = await this.buildWorkbook(rows);
    return { buffer, filename: this.filename() };
  }

  async buildWorkbook(rows: InventoryUnit[]): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'inventarisMuhamka';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Inventaris', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });

    sheet.columns = [
      { header: 'No', key: 'no', width: 6 },
      { header: 'Kode Inventaris', key: 'inventoryCode', width: 22 },
      { header: 'Barcode', key: 'barcode', width: 24 },
      { header: 'Nama Barang', key: 'itemName', width: 28 },
      { header: 'Kategori', key: 'category', width: 20 },
      { header: 'Satuan', key: 'unitName', width: 12 },
      { header: 'Lokasi Simpan', key: 'location', width: 24 },
      { header: 'Nomor Seri', key: 'serialNumber', width: 20 },
      { header: 'Kondisi', key: 'condition', width: 20 },
      { header: 'Status Ketersediaan', key: 'availability', width: 20 },
      { header: 'Tanggal Pembelian', key: 'purchaseDate', width: 18 },
      { header: 'Catatan', key: 'notes', width: 32 },
    ];

    const header = sheet.getRow(1);
    header.font = { bold: true };
    header.alignment = { vertical: 'middle' };
    header.height = 22;
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: sheet.columns.length },
    };

    rows.forEach((unit, index) => {
      sheet.addRow({
        no: index + 1,
        inventoryCode: unit.inventoryCode,
        barcode: unit.barcode,
        itemName: unit.itemType?.name ?? '',
        category: unit.itemType?.category?.name ?? '',
        unitName: unit.itemType?.unitName ?? '',
        location: unit.location?.name ?? '',
        serialNumber: unit.serialNumber ?? '',
        condition: CONDITION_LABEL[unit.currentCondition] ?? unit.currentCondition,
        availability:
          AVAILABILITY_LABEL[unit.availabilityStatus] ?? unit.availabilityStatus,
        purchaseDate: unit.purchaseDate ?? '',
        notes: unit.notes ?? '',
      });
    });

    const data = await workbook.xlsx.writeBuffer();
    return Buffer.from(data);
  }

  private filename(now: Date = new Date()): string {
    const pad = (value: number) => value.toString().padStart(2, '0');
    const stamp =
      `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
      `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    return `inventaris-${stamp}.xlsx`;
  }
}
