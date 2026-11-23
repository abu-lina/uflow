import 'server-only';
import { randomBytes } from 'node:crypto';

/**
 * Generate a secure random token for waitlist entries.
 * Used to authenticate waitlist updates without requiring user authentication.
 */
export function generateWaitlistToken(): string {
  return randomBytes(32).toString('hex');
}
