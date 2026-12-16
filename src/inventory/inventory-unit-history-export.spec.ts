import * as ExcelJS from 'exceljs';
import {
  AvailabilityStatus,
  ItemCondition,
} from '../common/enums';
import { InventoryUnitHistoryExportService } from './inventory-unit-history-export.service';
import {
  InventoryUnitHistoryEvent,
  InventoryUnitHistoryService,
} from './inventory-unit-history.service';
import { InventoryUnitHistoryFilterType } from './dto/inventory-unit-history.dto';
import { InventoryUnit } from './entities/inventory-unit.entity';

const unit = {
  id: 'unit-1',
  inventoryCode: 'INV-LPT-001',
  barcode: 'BC-LPT-001',
  itemType: { name: 'Laptop Lenovo' },
  location: { name: 'Lab Komputer 1' },
} as InventoryUnit;

const events: InventoryUnitHistoryEvent[] = [
  {
    id: 'return:1',
    type: 'RETURN',
    occurredAt: new Date('2026-05-01T02:03:04.000Z'),
    conditionBefore: null,
    conditionAfter: ItemCondition.LAYAK_PAKAI,
    statusBefore: null,
    statusAfter: AvailabilityStatus.AVAILABLE,
    borrowerName: 'Siswa',
    officerName: 'Petugas SAPRAS',
    locationName: null,
    notes: 'Dikembalikan lengkap',
    reference: 'REQ-001',
  },
  {
    id: 'unit-created:unit-1',
    type: 'UNIT_CREATED',
    occurredAt: new Date('2026-04-01T01:00:00.000Z'),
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

function exporter(history: Partial<InventoryUnitHistoryService>) {
  return new InventoryUnitHistoryExportService(
    (history as unknown) as InventoryUnitHistoryService,
  );
}

describe('InventoryUnitHistoryExportService', () => {
  it('membuat workbook .xlsx dengan kolom lengkap dan nilai kosong tetap kosong', async () => {
    const service = exporter({
      findAllForExport: jest.fn().mockResolvedValue({ unit, events }),
    });

    const { buffer, filename } = await service.export('unit-1', {});

    expect(filename).toMatch(
      /^riwayat-unit-INV-LPT-001-\d{8}-\d{6}\.xlsx$/,
    );

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const sheet = workbook.getWorksheet('Riwayat Unit Inventaris');

    expect(sheet).toBeDefined();
    expect((sheet!.getRow(1).values as unknown[]).slice(1)).toEqual([
      'No',
      'Nama Barang',
      'Kode Inventaris',
      'Barcode',
      'Tanggal/Waktu (UTC)',
      'Jenis Aktivitas',
      'Kondisi Sebelum',
      'Kondisi Sesudah',
      'Status Sebelum',
      'Status Sesudah',
      'Peminjam',
      'Petugas',
      'Lokasi Unit (saat ini)',
      'Catatan',
      'Referensi',
    ]);
    expect(sheet!.rowCount).toBe(3);

    const first = sheet!.getRow(2);
    expect(first.getCell(5).value).toBe('2026-05-01 02:03:04');
    expect(first.getCell(6).value).toBe('PENGEMBALIAN');
    expect(first.getCell(7).value).toBe('');
    expect(first.getCell(8).value).toBe('Layak Pakai');
    expect(first.getCell(9).value).toBe('');
    expect(first.getCell(10).value).toBe('Tersedia');
    expect(first.getCell(11).value).toBe('Siswa');
    expect(first.getCell(12).value).toBe('Petugas SAPRAS');
    expect(first.getCell(13).value).toBe('Lab Komputer 1');
    expect(first.getCell(14).value).toBe('Dikembalikan lengkap');
    expect(first.getCell(15).value).toBe('REQ-001');

    const created = sheet!.getRow(3);
    expect(created.getCell(6).value).toBe('UNIT DIBUAT');
    expect(created.getCell(7).value).toBe('');
    expect(created.getCell(8).value).toBe('');
    expect(created.getCell(11).value).toBe('');
  });

  it('meneruskan filter ke agregasi riwayat', async () => {
    const findAllForExport = jest.fn().mockResolvedValue({ unit, events });
    const service = exporter({ findAllForExport });

    await service.export('unit-1', {
      type: InventoryUnitHistoryFilterType.RETURN,
    });

    expect(findAllForExport).toHaveBeenCalledWith('unit-1', {
      type: InventoryUnitHistoryFilterType.RETURN,
    });
  });
});
