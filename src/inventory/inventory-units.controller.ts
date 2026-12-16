import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import {
  CreateInventoryUnitDto, ListInventoryUnitsQueryDto, UpdateInventoryUnitDto,
} from './dto/inventory-unit.dto';
import {
  InventoryUnitHistoryFilterDto,
  ListInventoryUnitHistoryQueryDto,
} from './dto/inventory-unit-history.dto';
import {
  INVENTORY_EXPORT_ROLES,
  INVENTORY_READ_ROLES,
  INVENTORY_WRITE_ROLES,
} from './inventory.access';
import {
  INVENTORY_EXPORT_MIME,
  InventoryExportService,
} from './inventory-export.service';
import {
  INVENTORY_UNIT_HISTORY_EXPORT_MIME,
  InventoryUnitHistoryExportService,
} from './inventory-unit-history-export.service';
import { InventoryUnitHistoryService } from './inventory-unit-history.service';
import { InventoryUnitsService } from './inventory-units.service';

@Controller('inventory-units')
@Roles(...INVENTORY_READ_ROLES)
export class InventoryUnitsController {
  constructor(
    private readonly service: InventoryUnitsService,
    private readonly exporter: InventoryExportService,
    private readonly history: InventoryUnitHistoryService,
    private readonly historyExporter: InventoryUnitHistoryExportService,
  ) {}

  @Post()
  @Roles(...INVENTORY_WRITE_ROLES)
  create(@Body() dto: CreateInventoryUnitDto) {
    return this.service.create(dto);
  }

  @Get()
  findAll(@Query() query: ListInventoryUnitsQueryDto) {
    return this.service.findAll(query);
  }

  /**
   * Ekspor unit aktif yang cocok dengan filter katalog ke file .xlsx asli.
   * Harus dideklarasikan SEBELUM ':id' agar tidak dianggap UUID.
   */
  @Get('export/excel')
  @Roles(...INVENTORY_EXPORT_ROLES)
  async exportExcel(
    @Query() query: ListInventoryUnitsQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { buffer, filename } = await this.exporter.export(query);
    res.set({
      'Content-Type': INVENTORY_EXPORT_MIME,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buffer.length.toString(),
    });
    return new StreamableFile(buffer);
  }

  /**
   * Cari unit aktif berdasarkan barcode tersimpan (scan / input manual).
   * Harus dideklarasikan SEBELUM ':id'.
   */
  @Get('barcode/:barcode')
  findByBarcode(@Param('barcode') barcode: string) {
    return this.service.findByBarcode(barcode);
  }

  /**
   * Riwayat satu unit fisik (handover, return, perbaikan, pembuatan unit).
   * Dibaca dari tabel transaksi nyata; SAPRAS & ADMIN read-only.
   * Harus dideklarasikan SEBELUM ':id'.
   */
  @Get(':id/history')
  findHistory(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListInventoryUnitHistoryQueryDto,
  ) {
    return this.history.findByUnitId(id, query);
  }

  /** Ekspor seluruh riwayat unit sesuai filter ke .xlsx asli. SAPRAS saja. */
  @Get(':id/history/export/excel')
  @Roles(...INVENTORY_EXPORT_ROLES)
  async exportHistory(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: InventoryUnitHistoryFilterDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { buffer, filename } = await this.historyExporter.export(id, query);
    res.set({
      'Content-Type': INVENTORY_UNIT_HISTORY_EXPORT_MIME,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buffer.length.toString(),
    });
    return new StreamableFile(buffer);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.findOne(id);
  }

  @Patch(':id')
  @Roles(...INVENTORY_WRITE_ROLES)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateInventoryUnitDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.update(id, dto, user.userId);
  }

  @Delete(':id')
  @Roles(...INVENTORY_WRITE_ROLES)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(id);
  }
}
