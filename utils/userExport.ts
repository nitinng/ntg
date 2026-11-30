import { User, UserRole, PolicyConfig } from '../types';
import { getVerificationBucket } from './verificationUtils';
import { isAccountActive } from './accountStatus';

/**
 * Roles allowed to export the user directory: PNC and above.
 *
 * The file carries personal data (phone numbers, reporting lines), so Finance
 * and Employee are deliberately left out even though Finance outranks PNC in
 * other parts of the app.
 */
export const canExportUsers = (user: Pick<User, 'role'> | null | undefined): boolean =>
  user?.role === UserRole.PNC ||
  user?.role === UserRole.PNC_ADMIN ||
  user?.role === UserRole.ADMIN;

/**
 * Escapes one CSV field per RFC 4180.
 *
 * Names and departments routinely contain commas, and a stray quote or newline
 * would otherwise shift every later column in the row. A leading =, +, - or @
 * is prefixed with a single quote so Excel and Sheets treat the value as text
 * rather than executing it as a formula.
 */
export const escapeCsvField = (value: unknown): string => {
  if (value === null || value === undefined) return '';

  let text = String(value);

  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }

  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }

  return text;
};

export const USER_EXPORT_HEADERS = [
  'Name',
  'Email',
  'Role',
  'Department',
  'Campus',
  'Reporting Manager',
  'Manager Email',
  'Phone',
  'Verification Status',
  'Account Status',
  'Emergency Contact',
  'Emergency Phone',
  'Blood Group'
] as const;

const VERIFICATION_LABEL: Record<string, string> = {
  PENDING: 'Pending Review',
  INCOMPLETE: 'Not Submitted',
  REJECTED: 'Rejected',
  VERIFIED: 'Verified'
};

/** Builds the CSV text for the given users, headers included. */
export const buildUserCsv = (users: User[], policy: PolicyConfig): string => {
  const rows = users.map(u => [
    u.name,
    u.email,
    u.role,
    u.department || '',
    u.campus || '',
    u.managerName || '',
    u.managerEmail || '',
    u.phone || '',
    VERIFICATION_LABEL[getVerificationBucket(u, policy)] || '',
    isAccountActive(u) ? 'Active' : 'Deactivated',
    u.emergencyContactName || '',
    u.emergencyContactPhone || '',
    u.bloodGroup || ''
  ]);

  return [USER_EXPORT_HEADERS, ...rows]
    .map(row => row.map(escapeCsvField).join(','))
    .join('\r\n');
};

export const userExportFilename = (date: Date = new Date()): string =>
  `navgurukul_users_${date.toISOString().split('T')[0]}.csv`;
