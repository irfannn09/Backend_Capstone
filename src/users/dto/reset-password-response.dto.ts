import { UserResponseDto } from './user-response.dto';

/**
 * Response satu kali untuk POST /users/:id/reset-password.
 * temporaryPassword hanya dikembalikan di sini dan tidak pernah disimpan plaintext.
 */
export class ResetPasswordResponseDto {
  message!: string;
  temporaryPassword!: string;
  mustChangePassword!: boolean;
  user!: UserResponseDto;
}
