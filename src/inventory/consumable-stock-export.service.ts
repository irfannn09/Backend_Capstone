import { Injectable } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { StockMovementType } from '../common/enums';
import { ConsumableStocksService } from './consumable-stocks.service';
import { ExportConsumableStocksQueryDto } from './dto/consumable-stock.dto';
import { ConsumableStock } from './entities/consumable-stock.entity';

export const CONSUMABLE_EXPORT_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const MOVEMENT_LABEL: Record<StockMovementType, string> = {
  [StockMovementType.STOCK_IN]: 'STOK MASUK',
  [StockMovementType.STOCK_OUT]: 'STOK KELUAR',
  [StockMovementType.ADJUSTMENT]: 'PENYESUAIAN',
};

/**
 * Ekspor stok BHP ke file Excel (.xlsx) asli.
 *
 * - Seluruh stok yang lolos filter aktif diekspor (bukan hanya satu halaman UI).
 * - Kolom hanya yang datanya tersedia di database: ConsumableStock tidak punya
 *   lokasi/catatan sendiri, sehingga kolom itu tidak dikarang.
 * - Worksheet riwayat memakai stock_movements dan urutan terbaru dulu.
 * - Stok sebelum/sesudah hanya diisi bila dapat direkonstruksi dengan pasti.
 */
@Injectable()
export class ConsumableStockExportService {
  constructor(private readonly stocks: ConsumableStocksService) {}

  async export(query: ExportConsumableStocksQueryDto): Promise<{
    buffer: Buffer;
    filename: string;
  }> {
    const rows = await this.stocks.findAllForExport(query);
    const includeMovements = query.includeMovements === true;
    const buffer = await this.buildWorkbook(rows, {
      includeMovements,
      movementType: query.movementType,
    });
    return { buffer, filename: this.filename(includeMovements) };
  }

  async buildWorkbook(
    rows: ConsumableStock[],
    options: {
      includeMovements?: boolean;
      movementType?: StockMovementType;
    } = {},
  ): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'inventarisMuhamka';
    workbook.created = new Date();

    this.addStockSheet(workbook, rows);
    if (options.includeMovements) {
      await this.addMovementSheet(workbook, rows, options.movementType);
    }

    const data = await workbook.xlsx.writeBuffer();
    return Buffer.from(data);
  }

  private addStockSheet(
    workbook: ExcelJS.Workbook,
    rows: ConsumableStock[],
  ): void {
    const sheet = workbook.addWorksheet('Data Stok BHP', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });

    sheet.columns = [
      { header: 'No', key: 'no', width: 6 },
      { header: 'Nama Bahan', key: 'name', width: 30 },
      { header: 'Kategori', key: 'category', width: 22 },
      { header: 'Spesifikasi', key: 'specification', width: 32 },
      { header: 'Satuan', key: 'unit', width: 12 },
      { header: 'Stok Saat Ini', key: 'currentStock', width: 14 },
      { header: 'Batas Minimum', key: 'minimumStock', width: 14 },
      { header: 'Status Stok', key: 'status', width: 14 },
    ];

    this.formatHeader(sheet);

    rows.forEach((stock, index) => {
      sheet.addRow({
        no: index + 1,
        name: stock.itemType?.name ?? '',
        category: stock.itemType?.category?.name ?? '',
        specification: stock.itemType?.description ?? '',
        unit: stock.itemType?.unitName ?? '',
        currentStock: stock.currentStock,
        minimumStock: stock.minimumStock,
        status: this.stockStatus(stock),
      });
    });
  }

  private async addMovementSheet(
    workbook: ExcelJS.Workbook,
    rows: ConsumableStock[],
    movementType?: StockMovementType,
  ): Promise<void> {
    const sheet = workbook.addWorksheet('Riwayat Stok Masuk-Keluar', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });

    sheet.columns = [
      { header: 'No', key: 'no', width: 6 },
      { header: 'Nama Bahan', key: 'name', width: 30 },
      { header: 'Tanggal/Waktu (UTC)', key: 'date', width: 22 },
      { header: 'Jenis', key: 'type', width: 14 },
      { header: 'Jumlah', key: 'quantity', width: 10 },
      { header: 'Satuan', key: 'unit', width: 12 },
      { header: 'Stok Sebelum', key: 'before', width: 14 },
      { header: 'Stok Sesudah', key: 'after', width: 14 },
      { header: 'Petugas', key: 'officer', width: 26 },
      { header: 'Catatan', key: 'notes', width: 36 },
    ];

    this.formatHeader(sheet);

    let no = 0;
    for (const stock of rows) {
      const movements = await this.stocks.findMovementsForExport(
        stock,
        movementType,
      );
      for (const movement of movements) {
        no += 1;
        sheet.addRow({
          no,
          name: stock.itemType?.name ?? '',
          date: this.formatUtc(movement.createdAt),
          type: MOVEMENT_LABEL[movement.type] ?? movement.type,
          quantity: movement.quantity,
          unit: stock.itemType?.unitName ?? '',
          before: movement.stockBefore ?? '',
          after: movement.stockAfter ?? '',
          officer: movement.createdByUser?.name ?? '',
          notes: movement.notes ?? '',
        });
      }
    }
  }

  private formatHeader(sheet: ExcelJS.Worksheet): void {
    const header = sheet.getRow(1);
    header.font = { bold: true };
    header.alignment = { vertical: 'middle' };
    header.height = 22;
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: sheet.columns.length },
    };
  }

  private stockStatus(stock: ConsumableStock): string {
    return stock.currentStock <= stock.minimumStock ? 'MENIPIS' : 'AMAN';
  }

  private formatUtc(value: Date): string {
    const pad = (part: number) => part.toString().padStart(2, '0');
    return (
      `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}` +
      `-${pad(value.getUTCDate())} ${pad(value.getUTCHours())}` +
      `:${pad(value.getUTCMinutes())}:${pad(value.getUTCSeconds())}`
    );
  }

  private filename(withMovements: boolean, now: Date = new Date()): string {
    const pad = (value: number) => value.toString().padStart(2, '0');
    const stamp =
      `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
      `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    return `${withMovements ? 'riwayat-stok-bhp' : 'stok-bhp'}-${stamp}.xlsx`;
  }
}
