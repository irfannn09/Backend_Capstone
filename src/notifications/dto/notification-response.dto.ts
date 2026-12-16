import { Notification } from '../entities/notification.entity';

/** Response notifikasi. Hanya data milik penerima yang dikembalikan. */
export class NotificationResponseDto {
  id!: string;
  title!: string;
  message!: string;
  type!: string;
  referenceId!: string | null;
  isRead!: boolean;
  createdAt!: Date;

  static from(n: Notification): NotificationResponseDto {
    return {
      id: n.id,
      title: n.title,
      message: n.message,
      type: n.type,
      referenceId: n.referenceId ?? null,
      isRead: n.isRead,
      createdAt: n.createdAt,
    };
  }
}
