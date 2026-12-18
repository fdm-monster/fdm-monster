import { MigrationInterface, QueryRunner } from "typeorm";

export class AddUserLanguage1796860800000 implements MigrationInterface {
  name = "AddUserLanguage1796860800000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "user" ADD COLUMN "language" varchar DEFAULT NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "user" DROP COLUMN "language"`);
  }
}
