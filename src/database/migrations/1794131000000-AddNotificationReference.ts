import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Referensi notifikasi ke data terkait (mis. request peminjaman).
 *
 * Additive saja: kolom nullable sehingga seluruh baris notifikasi lama tetap
 * valid dan tidak ada tabel/data yang dihapus.
 */
export class AddNotificationReference1794131000000
  implements MigrationInterface
{
  name = 'AddNotificationReference1794131000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD "reference_id" uuid`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_notifications_reference" ON "notifications" ("reference_id") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."IDX_notifications_reference"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP COLUMN "reference_id"`,
    );
  }
}
