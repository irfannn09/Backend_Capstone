import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Soft delete akun user.
 *
 * Alasan: seluruh FK ke `users` memakai ON DELETE RESTRICT dan riwayat
 * peminjaman/handover/return/stok wajib dipertahankan. Menghapus baris user
 * secara fisik akan memblokir delete atau memaksa menghapus riwayat. Karena itu
 * akun yang "dihapus" hanya ditandai lewat deleted_at.
 */
export class AddUserSoftDelete1794125000000 implements MigrationInterface {
  name = 'AddUserSoftDelete1794125000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD "deleted_at" TIMESTAMP WITH TIME ZONE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "deleted_at"`);
  }
}
