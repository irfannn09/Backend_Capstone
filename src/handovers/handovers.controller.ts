import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { UserRole } from '../common/enums';
import { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { CreateHandoverDto } from './dto/create-handover.dto';
import { ResolveHandoverBarcodeQueryDto } from './dto/resolve-handover-barcode.dto';
import { HandoversService } from './handovers.service';

@Controller('handovers')
@Roles(UserRole.SAPRAS, UserRole.ADMIN)
export class HandoversController {
  constructor(private readonly handovers: HandoversService) {}

  /** Penyerahan barang. Hanya SAPRAS (ADMIN tidak menjalankan operasional). */
  @Post()
  @Roles(UserRole.SAPRAS)
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateHandoverDto,
  ) {
    return this.handovers.create(user, dto);
  }

  /**
   * Unit yang layak dipilih untuk satu item permintaan. Hanya SAPRAS karena
   * ini bagian dari operasional penyerahan barang.
   * Harus dideklarasikan SEBELUM ':id'.
   */
  @Get('eligible-units/:requestItemId')
  @Roles(UserRole.SAPRAS)
  eligibleUnits(
    @Param('requestItemId', ParseUUIDPipe) requestItemId: string,
  ) {
    return this.handovers.listEligibleUnits(requestItemId);
  }

  /**
   * Validasi barcode hasil scan/input manual pada konteks handover.
   * Tidak mengubah status unit maupun menyelesaikan handover.
   */
  @Get('eligible-units/:requestItemId/resolve')
  @Roles(UserRole.SAPRAS)
  resolveBarcode(
    @Param('requestItemId', ParseUUIDPipe) requestItemId: string,
    @Query() query: ResolveHandoverBarcodeQueryDto,
  ) {
    return this.handovers.resolveBarcodeForHandover(
      requestItemId,
      query.barcode,
    );
  }

  /**
   * Detail handover berdasarkan request. Dipakai SAPRAS untuk memperoleh
   * `handoverItemId` (items[].id) sebelum mengirim return.
   * Harus dideklarasikan SEBELUM ':id'.
   */
  @Get('request/:requestId')
  findByRequest(@Param('requestId', ParseUUIDPipe) requestId: string) {
    return this.handovers.findByRequestId(requestId);
  }

  /** Riwayat handover. SAPRAS & ADMIN (read-only untuk ADMIN). */
  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.handovers.findOne(id);
  }
}
