import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Soft delete unit inventaris.
 *
 * Alasan: `inventory_units` direferensikan oleh `item_bookings`,
 * `handover_items`, dan `repair_records` dengan ON DELETE RESTRICT. Unit yang
 * sudah memiliki riwayat tidak boleh dihapus fisik karena akan memblokir
 * delete atau memaksa menghapus riwayat. Karena itu unit beriwayat ditandai
 * lewat `deleted_at`, sedangkan unit tanpa riwayat tetap boleh hard delete
 * melalui service.
 *
 * Tidak ada tabel baru dan data lama tetap valid (kolom nullable).
 */
export class AddInventoryUnitSoftDelete1794130000000
  implements MigrationInterface
{
  name = 'AddInventoryUnitSoftDelete1794130000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "inventory_units" ADD "deleted_at" TIMESTAMP WITH TIME ZONE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "inventory_units" DROP COLUMN "deleted_at"`,
    );
  }
}
