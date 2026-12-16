import {
  Body,
  Controller,
  Get,
  HttpCode,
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
import {
  CONSUMABLE_EXPORT_MIME,
  ConsumableStockExportService,
} from './consumable-stock-export.service';
import { ConsumableStocksService } from './consumable-stocks.service';
import {
  AdjustConsumableStockDto,
  CreateConsumableStockDto,
  ExportConsumableStocksQueryDto,
  ListConsumableStockMovementsQueryDto,
  ListConsumableStocksQueryDto,
  UpdateConsumableStockDto,
} from './dto/consumable-stock.dto';
import {
  INVENTORY_EXPORT_ROLES,
  INVENTORY_READ_ROLES,
  INVENTORY_WRITE_ROLES,
} from './inventory.access';

@Controller('consumable-stocks')
@Roles(...INVENTORY_READ_ROLES)
export class ConsumableStocksController {
  constructor(
    private readonly service: ConsumableStocksService,
    private readonly exporter: ConsumableStockExportService,
  ) {}

  /** Stok awal dicatat sebagai STOCK_IN oleh service, memakai user JWT sebagai createdBy. */
  @Post()
  @Roles(...INVENTORY_WRITE_ROLES)
  create(
    @CurrentUser('userId') userId: string,
    @Body() dto: CreateConsumableStockDto,
  ) {
    return this.service.create(userId, dto);
  }

  @Get()
  findAll(@Query() query: ListConsumableStocksQueryDto) {
    return this.service.findAll(query);
  }

  /**
   * Ekspor stok BHP (dan opsional riwayat) ke .xlsx asli.
   * Harus dideklarasikan SEBELUM ':id/movements' agar tidak dianggap UUID.
   */
  @Get('export/excel')
  @Roles(...INVENTORY_EXPORT_ROLES)
  async exportExcel(
    @Query() query: ExportConsumableStocksQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { buffer, filename } = await this.exporter.export(query);
    res.set({
      'Content-Type': CONSUMABLE_EXPORT_MIME,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buffer.length.toString(),
    });
    return new StreamableFile(buffer);
  }

  /** Riwayat perubahan stok. SAPRAS & ADMIN (read-only untuk ADMIN). */
  @Get(':id/movements')
  findMovements(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListConsumableStockMovementsQueryDto,
  ) {
    return this.service.findMovements(id, query);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.findOne(id);
  }

  /** Stok masuk manual. Hanya SAPRAS. */
  @Post(':id/stock-in')
  @HttpCode(200)
  @Roles(...INVENTORY_WRITE_ROLES)
  addStock(
    @CurrentUser('userId') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdjustConsumableStockDto,
  ) {
    return this.service.addStock(userId, id, dto);
  }

  /** Stok keluar manual. Hanya SAPRAS; tidak boleh membuat stok negatif. */
  @Post(':id/stock-out')
  @HttpCode(200)
  @Roles(...INVENTORY_WRITE_ROLES)
  removeStock(
    @CurrentUser('userId') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdjustConsumableStockDto,
  ) {
    return this.service.removeStock(userId, id, dto);
  }

  /** Hanya minimum_stock. Perubahan stok aktual lewat stock movement. */
  @Patch(':id')
  @Roles(...INVENTORY_WRITE_ROLES)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateConsumableStockDto,
  ) {
    return this.service.update(id, dto);
  }
}
