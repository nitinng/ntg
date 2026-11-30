import { describe, it, expect } from 'vitest';
import { deactivationBlockedReason, isAccountActive, PROTECTED_ADMIN_EMAIL } from '../utils/accountStatus';
import { User, UserRole } from '../types';

const makeUser = (overrides: Partial<User> & { id: string }): User => ({
  name: 'Test User',
  email: `${overrides.id}@navgurukul.org`,
  role: UserRole.EMPLOYEE,
  ...overrides
});

const admin = makeUser({ id: 'admin-1', role: UserRole.ADMIN, email: 'admin1@navgurukul.org' });
const pncAdmin = makeUser({ id: 'pnc-admin-1', role: UserRole.PNC_ADMIN });
const pnc = makeUser({ id: 'pnc-1', role: UserRole.PNC });
const employee = makeUser({ id: 'emp-1', role: UserRole.EMPLOYEE });
const finance = makeUser({ id: 'fin-1', role: UserRole.FINANCE });
const protectedAdmin = makeUser({ id: 'protected', role: UserRole.ADMIN, email: PROTECTED_ADMIN_EMAIL });

describe('deactivationBlockedReason', () => {
  it('lets an Admin deactivate an employee', () => {
    expect(deactivationBlockedReason(admin, employee)).toBeNull();
  });

  it('lets a PNC Admin deactivate an employee and a PNC member', () => {
    expect(deactivationBlockedReason(pncAdmin, employee)).toBeNull();
    expect(deactivationBlockedReason(pncAdmin, pnc)).toBeNull();
  });

  it('blocks roles below PNC Admin entirely', () => {
    expect(deactivationBlockedReason(pnc, employee)).toMatch(/only admin or pnc admin/i);
    expect(deactivationBlockedReason(employee, pnc)).toMatch(/only admin or pnc admin/i);
    expect(deactivationBlockedReason(finance, employee)).toMatch(/only admin or pnc admin/i);
  });

  it('never allows the protected admin account to be deactivated', () => {
    expect(deactivationBlockedReason(admin, protectedAdmin)).toMatch(/protected admin/i);
    expect(deactivationBlockedReason(pncAdmin, protectedAdmin)).toMatch(/protected admin/i);
  });

  it('matches the protected admin case-insensitively', () => {
    const upperCased = makeUser({ id: 'protected-2', role: UserRole.ADMIN, email: PROTECTED_ADMIN_EMAIL.toUpperCase() });
    expect(deactivationBlockedReason(admin, upperCased)).toMatch(/protected admin/i);
  });

  it('blocks self-deactivation so nobody locks themselves out', () => {
    expect(deactivationBlockedReason(admin, admin)).toMatch(/your own account/i);
    expect(deactivationBlockedReason(pncAdmin, pncAdmin)).toMatch(/your own account/i);
  });

  it('stops a PNC Admin from deactivating Admin or Finance accounts', () => {
    expect(deactivationBlockedReason(pncAdmin, admin)).toMatch(/cannot deactivate Admin/i);
    expect(deactivationBlockedReason(pncAdmin, finance)).toMatch(/cannot deactivate Finance/i);
  });

  it('still lets a full Admin deactivate Admin and Finance accounts', () => {
    expect(deactivationBlockedReason(admin, makeUser({ id: 'admin-2', role: UserRole.ADMIN }))).toBeNull();
    expect(deactivationBlockedReason(admin, finance)).toBeNull();
  });
});

describe('isAccountActive', () => {
  it('treats an unset flag as active, so existing rows are unaffected', () => {
    expect(isAccountActive({})).toBe(true);
    expect(isAccountActive({ isActive: undefined })).toBe(true);
  });

  it('reads an explicit flag', () => {
    expect(isAccountActive({ isActive: true })).toBe(true);
    expect(isAccountActive({ isActive: false })).toBe(false);
  });
});
