import { describe, it, expect } from 'vitest';
import { buildUserCsv, canExportUsers, escapeCsvField, USER_EXPORT_HEADERS, userExportFilename } from '../utils/userExport';
import { User, UserRole, VerificationStatus, PolicyConfig } from '../types';

const policy = {
  isPassportRequired: true,
  isIdRequired: true,
  flightNoticeDays: 15,
  trainNoticeDays: 7,
  busNoticeDays: 7,
  autoApproveBelowAmount: 5000,
  isEnforcementEnabled: true,
  temporaryUnlockDays: 7,
  tatApprovalHours: 24,
  tatProcessingHours: 48
} as PolicyConfig;

const base: User = {
  id: 'u1',
  name: 'Asha Verma',
  email: 'asha@navgurukul.org',
  role: UserRole.EMPLOYEE,
  department: 'Outreach',
  campus: 'Pune',
  managerName: 'Rohit Kumar',
  managerEmail: 'rohit@navgurukul.org',
  phone: '9876543210'
};

describe('canExportUsers', () => {
  it('allows PNC and above', () => {
    expect(canExportUsers({ role: UserRole.PNC })).toBe(true);
    expect(canExportUsers({ role: UserRole.PNC_ADMIN })).toBe(true);
    expect(canExportUsers({ role: UserRole.ADMIN })).toBe(true);
  });

  it('refuses Employee and Finance, which hold no directory duties', () => {
    expect(canExportUsers({ role: UserRole.EMPLOYEE })).toBe(false);
    expect(canExportUsers({ role: UserRole.FINANCE })).toBe(false);
  });

  it('refuses a missing user', () => {
    expect(canExportUsers(null)).toBe(false);
    expect(canExportUsers(undefined)).toBe(false);
  });
});

describe('escapeCsvField', () => {
  it('leaves plain values untouched', () => {
    expect(escapeCsvField('Asha Verma')).toBe('Asha Verma');
  });

  it('quotes a value containing a comma, so later columns do not shift', () => {
    expect(escapeCsvField('Tech, Product & Design')).toBe('"Tech, Product & Design"');
  });

  it('doubles embedded quotes', () => {
    expect(escapeCsvField('Priya "Pri" Singh')).toBe('"Priya ""Pri"" Singh"');
  });

  it('quotes values containing newlines', () => {
    expect(escapeCsvField('Line one\nLine two')).toBe('"Line one\nLine two"');
  });

  it('neutralises spreadsheet formula injection', () => {
    expect(escapeCsvField('=SUM(A1:A9)')).toBe("'=SUM(A1:A9)");
    expect(escapeCsvField('+1234')).toBe("'+1234");
    expect(escapeCsvField('@someone')).toBe("'@someone");
    expect(escapeCsvField('-5')).toBe("'-5");
  });

  it('renders empty values as empty, not as "null" or "undefined"', () => {
    expect(escapeCsvField(null)).toBe('');
    expect(escapeCsvField(undefined)).toBe('');
    expect(escapeCsvField('')).toBe('');
  });
});

describe('buildUserCsv', () => {
  it('writes a header row followed by one row per user', () => {
    const csv = buildUserCsv([base], policy);
    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(USER_EXPORT_HEADERS.join(','));
    expect(lines[1]).toContain('Asha Verma');
    expect(lines[1]).toContain('asha@navgurukul.org');
  });

  it('reports verification status in the same words the queue uses', () => {
    const notSubmitted = buildUserCsv([base], policy);
    expect(notSubmitted).toContain('Not Submitted');

    const verified = buildUserCsv([{
      ...base,
      passportPhoto: { status: VerificationStatus.APPROVED, fileUrl: 'a.jpg' },
      idProof: { status: VerificationStatus.APPROVED, fileUrl: 'b.jpg' }
    }], policy);
    expect(verified).toContain('Verified');
  });

  it('marks deactivated accounts, so a resigned employee is identifiable', () => {
    expect(buildUserCsv([base], policy)).toContain('Active');
    expect(buildUserCsv([{ ...base, isActive: false }], policy)).toContain('Deactivated');
  });

  it('keeps a comma in a department from breaking the row', () => {
    const csv = buildUserCsv([{ ...base, department: 'Tech, Product' }], policy);
    expect(csv).toContain('"Tech, Product"');
    expect(csv.split('\r\n')[1].split(',').length).toBeGreaterThan(USER_EXPORT_HEADERS.length - 1);
  });

  it('produces a header-only file for an empty list', () => {
    expect(buildUserCsv([], policy)).toBe(USER_EXPORT_HEADERS.join(','));
  });
});

describe('userExportFilename', () => {
  it('stamps the file with the export date', () => {
    expect(userExportFilename(new Date('2026-11-30T10:00:00Z'))).toBe('navgurukul_users_2026-11-30.csv');
  });
});
