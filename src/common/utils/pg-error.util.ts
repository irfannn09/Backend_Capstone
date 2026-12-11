import { QueryFailedError } from 'typeorm';

export const PG_UNIQUE_VIOLATION = '23505';
export const PG_FOREIGN_KEY_VIOLATION = '23503';

export function getPgErrorCode(error: unknown): string | undefined {
  if (error instanceof QueryFailedError) {
    return (error.driverError as { code?: string } | undefined)?.code;
  }
  return undefined;
}

/** Detail pesan PostgreSQL, mis. `Key (barcode)=(BC-1) already exists.` */
export function getPgErrorDetail(error: unknown): string {
  if (error instanceof QueryFailedError) {
    return (
      (error.driverError as { detail?: string } | undefined)?.detail ?? ''
    );
  }
  return '';
}

export function isForeignKeyViolation(error: unknown): boolean {
  return getPgErrorCode(error) === PG_FOREIGN_KEY_VIOLATION;
}

export function isUniqueViolation(error: unknown): boolean {
  return getPgErrorCode(error) === PG_UNIQUE_VIOLATION;
}
