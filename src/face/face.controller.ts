import { Body, Controller, Get, Post, Put } from '@nestjs/common';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { UserRole } from '../common/enums';
import { FaceImageDto } from './dto/face-image.dto';
import { RegisterFaceProfileDto } from './dto/register-face-profile.dto';
import { FaceExtractionService } from './face-extraction.service';
import { FaceVerificationService } from './face-verification.service';
import { FaceService } from './face.service';

@Controller('face')
@Roles(UserRole.SISWA, UserRole.GURU)
export class FaceController {
  constructor(
    private readonly face: FaceService,
    private readonly extraction: FaceExtractionService,
    private readonly verification: FaceVerificationService,
  ) {}

  /** Dipakai frontend setelah login: belum ada face profile -> arahkan ke Face Registration. */
  @Get('profile/status')
  async status(@CurrentUser('userId') userId: string) {
    return { hasFaceProfile: await this.face.hasFaceProfile(userId) };
  }

  /**
   * Proxy registrasi: meneruskan foto ke FastAPI `/face/extract-template`.
   * Template berasal dari FastAPI; NestJS tidak menghitung LBP.
   * Raw image hanya berada di memori dan tidak disimpan.
   */
  @Post('extract-template')
  extractTemplate(@Body() dto: FaceImageDto) {
    return this.extraction.extract(dto.faceImage);
  }

  /**
   * Verifikasi mandiri sebelum borrowing. `verified` berasal dari FastAPI
   * (Chi-Square distance <= threshold). `score`/`distance` bukan similarity.
   */
  @Post('verify')
  async verify(
    @CurrentUser('userId') userId: string,
    @Body() dto: FaceImageDto,
  ) {
    const outcome = await this.verification.verify(userId, dto.faceImage);
    return {
      verified: outcome.success,
      distance: outcome.score ?? null,
    };
  }

  /**
   * Registrasi wajah milik user yang login. `userId` SELALU dari JWT, bukan body,
   * sehingga user tidak dapat mendaftarkan wajah user lain (IDOR).
   */
  @Post('profile')
  register(
    @CurrentUser('userId') userId: string,
    @Body() dto: RegisterFaceProfileDto,
  ) {
    return this.face.register(userId, dto.faceTemplate);
  }

  /** Perbarui template wajah user yang sudah punya profile (tombol Perbarui Wajah). */
  @Put('profile')
  update(
    @CurrentUser('userId') userId: string,
    @Body() dto: RegisterFaceProfileDto,
  ) {
    return this.face.update(userId, dto.faceTemplate);
  }
}
