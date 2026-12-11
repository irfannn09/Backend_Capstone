import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Paginated, toPaginated } from '../common/dto/pagination-query.dto';
import { BorrowRequestStatus, UserRole } from '../common/enums';
import { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { BorrowRequest } from '../borrowings/entities/borrow-request.entity';
import { NotificationResponseDto } from './dto/notification-response.dto';
import { Notification } from './entities/notification.entity';
import {
  BORROW_REMINDER_TITLE,
  buildBorrowReminderMessage,
  summarizePerUnitItems,
} from './notification-content';
import { classifyBorrowReminderTiming } from './borrow-reminder-window';

/** Jenis notifikasi in-app yang dibuat oleh pengingat pengembalian fisik. */
export const BORROW_RETURN_REMINDER = 'BORROW_RETURN_REMINDER';

export interface SendBorrowRemindersResult {
  /** Seluruh request HANDED_OVER yang diperiksa. */
  totalActiveRequests: number;
  /** Request HANDED_OVER yang memiliki minimal satu item PER_UNIT. */
  totalPerUnitRequests: number;
  /** Request PER_UNIT yang batas kembalinya <= 24 jam lagi. */
  dueSoonCount: number;
  /** Request PER_UNIT yang batas kembalinya sudah lewat. */
  overdueCount: number;
  /** Request PER_UNIT yang batas kembalinya > 24 jam lagi. */
  notYetDueSkipped: number;
  /** Request BHP murni yang tidak boleh mendapat pengingat fisik. */
  consumableOnlySkipped: number;
  /** Notifikasi baru yang benar-benar tersimpan. */
  sentCount: number;
  /** Request yang sudah punya pengingat belum dibaca untuk request yang sama. */
  alreadyRemindedSkipped: number;
  /** Request yang peminjamnya tidak tersedia/nonaktif. */
  recipientUnavailableSkipped: number;
  /** Ringkasan hasil siap tampil, termasuk saat tidak ada yang memenuhi syarat. */
  message: string;
  notifications: NotificationResponseDto[];
}

@Injectable()
export class NotificationsService {
  constructor(
    @InjectRepository(Notification)
    private readonly notifications: Repository<Notification>,
    private readonly dataSource: DataSource,
  ) {}

  /** Riwayat notifikasi milik user yang sedang login saja. */
  async list(
    user: AuthenticatedUser,
    page: number,
    limit: number,
  ): Promise<Paginated<NotificationResponseDto>> {
    const [rows, total] = await this.notifications.findAndCount({
      where: { userId: user.userId },
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return toPaginated(
      rows.map(NotificationResponseDto.from),
      total,
      page,
      limit,
    );
  }

  async unreadCount(user: AuthenticatedUser): Promise<{ count: number }> {
    const count = await this.notifications.count({
      where: { userId: user.userId, isRead: false },
    });
    return { count };
  }

  /** Tandai satu notifikasi milik sendiri. Notifikasi orang lain -> 404. */
  async markRead(
    user: AuthenticatedUser,
    id: string,
  ): Promise<NotificationResponseDto> {
    const notification = await this.notifications.findOne({
      where: { id, userId: user.userId },
    });
    if (!notification) {
      throw new NotFoundException('Notifikasi tidak ditemukan');
    }
    if (!notification.isRead) {
      notification.isRead = true;
      await this.notifications.save(notification);
    }
    return NotificationResponseDto.from(notification);
  }

  async markAllRead(user: AuthenticatedUser): Promise<{ updated: number }> {
    const result = await this.notifications.update(
      { userId: user.userId, isRead: false },
      { isRead: true },
    );
    return { updated: result.affected ?? 0 };
  }

  /**
   * Kirim pengingat pengembalian fisik massal kepada peminjam.
   *
   * Hanya request HANDED_OVER yang memiliki item PER_UNIT dan batas
   * pengembaliannya <= 24 jam lagi atau sudah lewat yang diproses.
   * Penerima selalu `borrow_requests.user_id` (peminjam), bukan akun SAPRAS.
   * Waktu acuan diambil sekali dari server agar seluruh request memakai
   * perbandingan yang konsisten. Seluruh penyimpanan berjalan dalam satu
   * transaksi.
   */
  async sendBorrowReminders(
    actor: AuthenticatedUser,
  ): Promise<SendBorrowRemindersResult> {
    if (actor.role !== UserRole.SAPRAS) {
      throw new ForbiddenException(
        'Hanya petugas Sarana dan Prasarana yang dapat mengirim pengingat massal',
      );
    }

    const now = new Date();

    return this.dataSource.transaction(async (manager) => {
      const requests = await manager.find(BorrowRequest, {
        where: { status: BorrowRequestStatus.HANDED_OVER },
        relations: { user: true, items: { itemType: true } },
        order: { endAt: 'ASC', createdAt: 'ASC' },
      });

      let totalPerUnitRequests = 0;
      let dueSoonCount = 0;
      let overdueCount = 0;
      let notYetDueSkipped = 0;
      let consumableOnlySkipped = 0;
      let alreadyRemindedSkipped = 0;
      let recipientUnavailableSkipped = 0;
      const created: Notification[] = [];

      for (const request of requests) {
        const summary = summarizePerUnitItems(request.items ?? []);
        if (!summary.requiresPhysicalReturn) {
          consumableOnlySkipped += 1;
          continue;
        }
        totalPerUnitRequests += 1;

        const timing = classifyBorrowReminderTiming(request.endAt, now);
        if (timing === 'NOT_YET') {
          notYetDueSkipped += 1;
          continue;
        }
        if (timing === 'OVERDUE') {
          overdueCount += 1;
        } else {
          dueSoonCount += 1;
        }

        // Penerima harus peminjam yang benar dan masih aktif.
        if (
          !request.user ||
          request.user.deletedAt ||
          request.user.isActive === false
        ) {
          recipientUnavailableSkipped += 1;
          continue;
        }

        // Hindari duplikasi: satu pengingat belum dibaca per request.
        const existing = await manager.findOne(Notification, {
          where: {
            userId: request.userId,
            type: BORROW_RETURN_REMINDER,
            referenceId: request.id,
            isRead: false,
          },
        });
        if (existing) {
          alreadyRemindedSkipped += 1;
          continue;
        }

        const notification = manager.create(Notification, {
          userId: request.userId,
          title: BORROW_REMINDER_TITLE,
          message: buildBorrowReminderMessage({
            requestCode: request.requestCode,
            endAt: request.endAt,
            itemNames: summary.names,
          }),
          type: BORROW_RETURN_REMINDER,
          referenceId: request.id,
          isRead: false,
        });
        created.push(await manager.save(notification));
      }

      const timingEligible = dueSoonCount + overdueCount;
      const message =
        created.length > 0
          ? `${created.length} pengingat berhasil dibuat.`
          : timingEligible > 0 && alreadyRemindedSkipped > 0
            ? `Tidak ada pengingat baru. ${alreadyRemindedSkipped} pengingat sudah ada dan belum dibaca.`
            : timingEligible > 0 && recipientUnavailableSkipped > 0
              ? 'Tidak ada pengingat baru karena peminjam tidak aktif.'
              : 'Tidak ada peminjaman PER_UNIT yang mendekati atau melewati jatuh tempo. Tidak ada pengingat yang perlu dikirim.';

      return {
        totalActiveRequests: requests.length,
        totalPerUnitRequests,
        dueSoonCount,
        overdueCount,
        notYetDueSkipped,
        consumableOnlySkipped,
        sentCount: created.length,
        alreadyRemindedSkipped,
        recipientUnavailableSkipped,
        message,
        notifications: created.map(NotificationResponseDto.from),
      };
    });
  }
}
