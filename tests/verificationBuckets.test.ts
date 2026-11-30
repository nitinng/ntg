import { describe, it, expect } from 'vitest';
import { getVerificationBucket } from '../utils/verificationUtils';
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

const user = (passport?: VerificationStatus, id?: VerificationStatus): User => ({
  id: 'u1',
  name: 'Test User',
  email: 'test@navgurukul.org',
  role: UserRole.EMPLOYEE,
  passportPhoto: passport ? { status: passport, fileUrl: 'passport.jpg' } : undefined,
  idProof: id ? { status: id, fileUrl: 'id.jpg' } : undefined
});

describe('getVerificationBucket', () => {
  it('puts someone who uploaded nothing in INCOMPLETE — the case the queue used to hide', () => {
    expect(getVerificationBucket(user(), policy)).toBe('INCOMPLETE');
  });

  it('treats a half-finished upload as INCOMPLETE', () => {
    expect(getVerificationBucket(user(VerificationStatus.APPROVED, undefined), policy)).toBe('INCOMPLETE');
  });

  it('reports PENDING when anything awaits a decision', () => {
    expect(getVerificationBucket(user(VerificationStatus.PENDING, VerificationStatus.PENDING), policy)).toBe('PENDING');
    expect(getVerificationBucket(user(VerificationStatus.APPROVED, VerificationStatus.PENDING), policy)).toBe('PENDING');
  });

  it('ranks a pending document above a rejected one, since that is the actionable item', () => {
    expect(getVerificationBucket(user(VerificationStatus.REJECTED, VerificationStatus.PENDING), policy)).toBe('PENDING');
  });

  it('reports REJECTED when a rejection is outstanding and nothing is pending', () => {
    expect(getVerificationBucket(user(VerificationStatus.APPROVED, VerificationStatus.REJECTED), policy)).toBe('REJECTED');
  });

  it('reports VERIFIED only when every required document is approved', () => {
    expect(getVerificationBucket(user(VerificationStatus.APPROVED, VerificationStatus.APPROVED), policy)).toBe('VERIFIED');
  });

  it('ignores a document the policy does not require', () => {
    const idOnly = { ...policy, isPassportRequired: false } as PolicyConfig;
    expect(getVerificationBucket(user(undefined, VerificationStatus.APPROVED), idOnly)).toBe('VERIFIED');
    expect(getVerificationBucket(user(undefined, VerificationStatus.PENDING), idOnly)).toBe('PENDING');
  });

  it('reports VERIFIED when the policy requires no documents at all', () => {
    const noDocs = { ...policy, isPassportRequired: false, isIdRequired: false } as PolicyConfig;
    expect(getVerificationBucket(user(), noDocs)).toBe('VERIFIED');
  });

  it('treats an INCOMPLETE status the same as a missing upload', () => {
    expect(getVerificationBucket(user(VerificationStatus.INCOMPLETE, VerificationStatus.INCOMPLETE), policy)).toBe('INCOMPLETE');
  });
});
