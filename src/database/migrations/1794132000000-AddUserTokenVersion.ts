import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Menambahkan kolom token_version pada tabel users untuk invalidasi JWT lama
 * ketika password di-reset oleh Admin atau diganti oleh pengguna.
 */
export class AddUserTokenVersion1794132000000 implements MigrationInterface {
  name = 'AddUserTokenVersion1794132000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD "token_version" integer NOT NULL DEFAULT 0`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "token_version"`);
  }
}
