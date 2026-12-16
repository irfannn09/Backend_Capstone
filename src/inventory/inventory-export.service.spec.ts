import * as ExcelJS from 'exceljs';
import { AvailabilityStatus, ItemCondition } from '../common/enums';
import { InventoryUnit } from './entities/inventory-unit.entity';
import { InventoryExportService } from './inventory-export.service';
import { InventoryUnitsService } from './inventory-units.service';

function unit(overrides: Partial<InventoryUnit> = {}): InventoryUnit {
  return {
    id: 'unit-1',
    inventoryCode: 'LPT-001',
    barcode: 'BC-LPT-001',
    serialNumber: 'SN-1',
    currentCondition: ItemCondition.LAYAK_PAKAI,
    availabilityStatus: AvailabilityStatus.AVAILABLE,
    purchaseDate: '2025-01-15',
    notes: 'Catatan',
    itemType: {
      id: 'type-1',
      name: 'Laptop',
      unitName: 'unit',
      itemClass: 'PER_UNIT',
      category: { id: 'cat-1', name: 'Elektronik' },
    },
    location: { id: 'loc-1', name: 'Gudang A' },
    ...overrides,
  } as unknown as InventoryUnit;
}

async function readSheet(buffer: Buffer): Promise<ExcelJS.Worksheet> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  return workbook.getWorksheet('Inventaris')!;
}

describe('InventoryExportService', () => {
  const exporter = new InventoryExportService(
    {} as InventoryUnitsService,
  );

  it('menulis header dan nilai unit apa adanya ke sheet Inventaris', async () => {
    const sheet = await readSheet(
      await exporter.buildWorkbook([unit()]),
    );

    expect(sheet.rowCount).toBe(2);
    expect((sheet.getRow(1).values as unknown[]).slice(1)).toEqual([
      'No',
      'Kode Inventaris',
      'Barcode',
      'Nama Barang',
      'Kategori',
      'Satuan',
      'Lokasi Simpan',
      'Nomor Seri',
      'Kondisi',
      'Status Ketersediaan',
      'Tanggal Pembelian',
      'Catatan',
    ]);
    expect((sheet.getRow(2).values as unknown[]).slice(1)).toEqual([
      1,
      'LPT-001',
      'BC-LPT-001',
      'Laptop',
      'Elektronik',
      'unit',
      'Gudang A',
      'SN-1',
      'Layak Pakai',
      'Tersedia',
      '2025-01-15',
      'Catatan',
    ]);
  });

  it('menerjemahkan kondisi/status dan mengosongkan field nullable', async () => {
    const sheet = await readSheet(
      await exporter.buildWorkbook([
        unit({
          id: 'unit-2',
          inventoryCode: 'LPT-002',
          barcode: 'BC-LPT-002',
          serialNumber: null,
          purchaseDate: null,
          notes: null,
          currentCondition: ItemCondition.PERLU_DIPERBAIKI,
          availabilityStatus: AvailabilityStatus.REPAIR,
          itemType: {
            name: 'Laptop',
            unitName: 'unit',
            category: { name: 'Elektronik' },
          } as unknown as InventoryUnit['itemType'],
          location: null as unknown as InventoryUnit['location'],
        }),
      ]),
    );

    const values = (sheet.getRow(2).values as unknown[]).slice(1);
    expect(values).toEqual([
      1,
      'LPT-002',
      'BC-LPT-002',
      'Laptop',
      'Elektronik',
      'unit',
      '',
      '',
      'Perlu Diperbaiki',
      'Perbaikan',
      '',
      '',
    ]);
  });

  it('file kosong tetap memiliki header tanpa baris data', async () => {
    const sheet = await readSheet(await exporter.buildWorkbook([]));
    expect(sheet.rowCount).toBe(1);
  });

  it('export memakai filter query dan nama file .xlsx bertimestamp', async () => {
    const findAllForExport = jest.fn().mockResolvedValue([unit()]);
    const service = new InventoryExportService({
      findAllForExport,
    } as unknown as InventoryUnitsService);

    const query = { search: 'LPT', availabilityStatus: 'AVAILABLE' };
    const result = await service.export(
      query as unknown as Parameters<InventoryUnitsService['findAllForExport']>[0],
    );

    expect(findAllForExport).toHaveBeenCalledWith(query);
    expect(result.filename).toMatch(/^inventaris-\d{8}-\d{6}\.xlsx$/);
    expect(result.buffer.length).toBeGreaterThan(0);
  });
});
