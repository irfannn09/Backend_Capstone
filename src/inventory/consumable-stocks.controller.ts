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
} from '@nestjs/common';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { ConsumableStocksService } from './consumable-stocks.service';
import {
  AdjustConsumableStockDto,
  CreateConsumableStockDto,
  ListConsumableStocksQueryDto,
  UpdateConsumableStockDto,
} from './dto/consumable-stock.dto';
import {
  INVENTORY_READ_ROLES,
  INVENTORY_WRITE_ROLES,
} from './inventory.access';

@Controller('consumable-stocks')
@Roles(...INVENTORY_READ_ROLES)
export class ConsumableStocksController {
  constructor(private readonly service: ConsumableStocksService) {}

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

  /** Riwayat perubahan stok. SAPRAS & ADMIN (read-only untuk ADMIN). */
  @Get(':id/movements')
  findMovements(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQueryDto,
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
