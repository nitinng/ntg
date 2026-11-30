import { User, UserRole } from '../types';

/**
 * The one account that must always stay reachable, so the platform can never be
 * locked out of its own admin console.
 */
export const PROTECTED_ADMIN_EMAIL = 'nitin@navgurukul.org';

/**
 * Whether `caller` may activate or deactivate `target`.
 *
 * Returns null when the action is allowed, or a human-readable reason when it
 * is blocked. These rules mirror the guard_profile_deactivation trigger in
 * 20261130090000_profile_deactivation.sql — the database is the real
 * enforcement point, and this exists so the UI can explain itself and disable
 * the control before a request is sent.
 */
export const deactivationBlockedReason = (caller: User, target: User): string | null => {
  if (caller.role !== UserRole.ADMIN && caller.role !== UserRole.PNC_ADMIN) {
    return 'Only Admin or PNC Admin can change account status';
  }

  if (target.email?.toLowerCase() === PROTECTED_ADMIN_EMAIL) {
    return 'The protected admin account cannot be deactivated';
  }

  if (target.id === caller.id) {
    return 'You cannot deactivate your own account';
  }

  if (caller.role === UserRole.PNC_ADMIN && (target.role === UserRole.ADMIN || target.role === UserRole.FINANCE)) {
    return `PNC Admin cannot deactivate ${target.role} accounts`;
  }

  return null;
};

/** An account with no explicit flag is active — the column defaults to true. */
export const isAccountActive = (user: Pick<User, 'isActive'>): boolean => user.isActive !== false;
