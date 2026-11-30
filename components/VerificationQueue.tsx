import React, { useState, useEffect, useMemo } from 'react';
import { User, VerificationStatus, PolicyConfig } from '../types';
import { getVerificationBucket, VerificationBucket } from '../utils/verificationUtils';
import { toast } from 'sonner';
import { PageBanner } from './PageBanner';
import { SignedImage, SignedLink } from './SignedMedia';

interface VerificationQueueProps {
  users: User[];
  onUpdateUser: (u: User) => void;
  policy: PolicyConfig;
}

const TABS: { id: VerificationBucket; label: string; icon: string; blurb: string }[] = [
  { id: 'PENDING', label: 'Pending Review', icon: 'fa-hourglass-half', blurb: 'Documents uploaded and waiting on your decision.' },
  { id: 'INCOMPLETE', label: 'Not Submitted', icon: 'fa-circle-exclamation', blurb: 'Nothing uploaded yet — these people are waiting on themselves, not on you.' },
  { id: 'REJECTED', label: 'Rejected', icon: 'fa-circle-xmark', blurb: 'Rejected earlier and still awaiting a fresh upload.' },
  { id: 'VERIFIED', label: 'Verified', icon: 'fa-circle-check', blurb: 'Fully verified. Nothing to do.' }
];

/** Whether there is any uploaded document for PnC to actually act on. */
const hasReviewableDocument = (u: User): boolean =>
  Boolean(u.passportPhoto?.fileUrl || u.idProof?.fileUrl);

/** One line per person saying where their documents actually stand. */
const describeDocuments = (u: User, policy: PolicyConfig): string => {
  const parts: string[] = [];

  const describe = (label: string, doc?: { status?: VerificationStatus; fileUrl?: string }) => {
    if (!doc?.fileUrl) return `${label}: not uploaded`;
    switch (doc.status) {
      case VerificationStatus.APPROVED: return `${label}: verified`;
      case VerificationStatus.PENDING: return `${label}: awaiting review`;
      case VerificationStatus.REJECTED: return `${label}: rejected`;
      default: return `${label}: uploaded`;
    }
  };

  if (policy.isPassportRequired) parts.push(describe('Passport photo', u.passportPhoto));
  if (policy.isIdRequired) parts.push(describe('ID proof', u.idProof));

  return parts.length > 0 ? parts.join('  ·  ') : 'No documents required by current policy';
};

export const VerificationQueue: React.FC<VerificationQueueProps> = ({ users, onUpdateUser, policy }) => {
  const [activeTab, setActiveTab] = useState<VerificationBucket>('PENDING');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedUser, setSelectedUser] = useState<User | null>(null);

  // Deactivated accounts are not chased for documents.
  const activeUsers = useMemo(() => users.filter(u => u.isActive !== false), [users]);

  const counts = useMemo(() => {
    const tally: Record<VerificationBucket, number> = { PENDING: 0, INCOMPLETE: 0, REJECTED: 0, VERIFIED: 0 };
    activeUsers.forEach(u => { tally[getVerificationBucket(u, policy)] += 1; });
    return tally;
  }, [activeUsers, policy]);

  const visibleUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeUsers
      .filter(u => getVerificationBucket(u, policy) === activeTab)
      .filter(u => !q || u.name?.toLowerCase().includes(q) || u.email?.toLowerCase().includes(q))
      .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [activeUsers, policy, activeTab, searchQuery]);

  // Track individual statuses and reasons in local state for the modal
  const [reviewState, setReviewState] = useState({
    passportStatus: VerificationStatus.PENDING,
    passportReason: '',
    idStatus: VerificationStatus.PENDING,
    idReason: ''
  });

  useEffect(() => {
    if (selectedUser) {
      setReviewState({
        passportStatus: selectedUser.passportPhoto?.status || VerificationStatus.PENDING,
        passportReason: selectedUser.passportPhoto?.rejectionReason || '',
        idStatus: selectedUser.idProof?.status || VerificationStatus.PENDING,
        idReason: selectedUser.idProof?.rejectionReason || ''
      });
    }
  }, [selectedUser]);

  const handleSaveAll = () => {
    if (!selectedUser) return;
    const updated = { ...selectedUser };

    if (updated.passportPhoto) {
      updated.passportPhoto = {
        ...updated.passportPhoto,
        status: reviewState.passportStatus,
        rejectionReason: reviewState.passportStatus === VerificationStatus.REJECTED ? reviewState.passportReason : ''
      };
    }

    if (updated.idProof) {
      updated.idProof = {
        ...updated.idProof,
        status: reviewState.idStatus,
        rejectionReason: reviewState.idStatus === VerificationStatus.REJECTED ? reviewState.idReason : ''
      };
    }

    onUpdateUser(updated);
    setSelectedUser(null);
    toast.success("Verification updates saved for " + selectedUser.name);
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-500 transition-all duration-300">
      <PageBanner
        title="Verification Queue"
        description="Review and verify employee identity credentials, passport documents, and compliance records."
        icon="fa-id-card-clip"
      />
      {/* Tabs */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2 flex flex-col lg:flex-row lg:items-center gap-2">
        <div className="flex items-center gap-1.5 flex-wrap flex-1">
          {TABS.map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition-all ${
                activeTab === tab.id
                  ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20'
                  : 'text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <i className={`fa-solid ${tab.icon} text-[11px]`}></i>
              <span>{tab.label}</span>
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                activeTab === tab.id ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
              }`}>
                {counts[tab.id]}
              </span>
            </button>
          ))}
        </div>

        <div className="relative lg:w-64 shrink-0">
          <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name or email..."
            className="w-full pl-8 pr-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      <p className="text-2xs text-slate-500 font-medium px-1 -mt-3">
        {TABS.find(t => t.id === activeTab)?.blurb}
      </p>

      {visibleUsers.length === 0 ? (
        <div className="py-24 text-center text-slate-400 font-medium bg-white dark:bg-slate-900 rounded-lg border dark:border-slate-800 shadow-sm transition-colors duration-300 italic">
          {searchQuery.trim()
            ? 'No one here matches that search.'
            : activeTab === 'PENDING'
              ? 'All caught up! No pending verifications.'
              : 'Nobody in this category.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 transition-all duration-300">
          {visibleUsers.map(u => (
            <div key={u.id} onClick={() => setSelectedUser(u)} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 rounded-lg flex items-center gap-4 hover:shadow-lg hover:border-indigo-100 dark:hover:border-indigo-900/30 transition-all duration-300 cursor-pointer group">
              <div className="w-14 h-14 bg-indigo-50 dark:bg-slate-800 rounded-lg flex items-center justify-center font-bold text-indigo-600 text-xl shadow-inner transition-colors duration-300 overflow-hidden">
                {u.avatar ? (
                  <img src={u.avatar} className="w-full h-full object-cover rounded-lg transition-all duration-300" />
                ) : u.passportPhoto?.fileUrl ? (
                  <SignedImage storedUrl={u.passportPhoto.fileUrl} className="w-full h-full object-cover rounded-lg transition-all duration-300" alt="Passport photo" fallback={<>{u.name.charAt(0)}</>} />
                ) : (
                  u.name.charAt(0)
                )}
              </div>
              <div className="flex-1 min-w-0 transition-colors duration-300">
                <h4 className="font-bold text-slate-800 dark:text-white transition-colors duration-300 truncate">{u.name}</h4>
                <p className="text-2xs text-slate-400 font-medium truncate">{u.email}</p>
                <p className="text-xs text-slate-500 font-medium mt-1 transition-colors duration-300">{describeDocuments(u, policy)}</p>
              </div>
              <button className={`px-6 py-2.5 rounded-lg text-xs font-bold active:scale-95 transition-all duration-300 shadow-lg shrink-0 ${
                activeTab === 'PENDING'
                  ? 'bg-indigo-600 text-white shadow-indigo-600/10'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shadow-none hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}>
                {activeTab === 'PENDING' ? 'Review Submission' : 'Open Record'}
              </button>
            </div>
          ))}
        </div>
      )}

      {selectedUser && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 transition-all duration-500 animate-in fade-in">
          <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={() => setSelectedUser(null)}></div>
          <div className="relative w-[90vw] h-[90vh] bg-white dark:bg-slate-900 rounded-lg shadow-2xl overflow-hidden animate-in zoom-in-95 border border-slate-200 dark:border-slate-800 flex flex-col">
            <header className="px-6 py-5 border-b dark:border-slate-800 flex justify-between items-center bg-slate-50/50 dark:bg-slate-800/30 flex-shrink-0">
              <div>
                <h3 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white">{hasReviewableDocument(selectedUser) ? 'Review Submissions' : 'Verification Record'}</h3>
                <div className="flex items-center gap-2 mt-1">
                  <span className="text-xs font-bold text-indigo-600 uppercase tracking-widest">{selectedUser.name}</span>
                  <span className="w-1 h-1 bg-slate-300 rounded-full"></span>
                  <span className="text-xs font-medium text-slate-500">{selectedUser.email}</span>
                </div>
              </div>
              <button onClick={() => setSelectedUser(null)} className="p-3 hover:bg-white dark:hover:bg-slate-800 rounded-lg transition-all text-slate-400 border border-transparent hover:border-slate-100 dark:hover:border-slate-700"><i className="fa-solid fa-xmark text-xl"></i></button>
            </header>

            <div className="p-6 md:p-10 grid grid-cols-1 md:grid-cols-2 gap-8 flex-1 overflow-y-auto custom-scrollbar">
              {/* Passport Section */}
              <div className="space-y-6">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest">1. Passport Photo</h4>
                </div>
                <div className="h-48 aspect-video mx-auto bg-slate-100 dark:bg-slate-800 rounded-lg overflow-hidden border-2 border-slate-50 dark:border-slate-700 shadow-inner group relative">
                  {selectedUser.passportPhoto?.fileUrl ? (
                    <>
                      <SignedImage storedUrl={selectedUser.passportPhoto.fileUrl} className="w-full h-full object-cover transition-all" alt="Passport photo" />
                      <SignedLink storedUrl={selectedUser.passportPhoto.fileUrl} className="absolute top-4 right-4 bg-white/90 dark:bg-slate-900/90 p-2 rounded-lg opacity-0 group-hover:opacity-100 transition-all text-indigo-600 shadow-md"><i className="fa-solid fa-expand"></i></SignedLink>
                    </>
                  ) : (
                    <div className="h-full flex flex-col items-center justify-center text-slate-300 gap-3"><i className="fa-solid fa-camera text-4xl"></i><span className="text-xs font-bold uppercase">Not Provided</span></div>
                  )}
                </div>

                {selectedUser.passportPhoto?.fileUrl && (
                  <div className="space-y-4 pt-2">
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        onClick={() => setReviewState({ ...reviewState, passportStatus: VerificationStatus.APPROVED })}
                        className={`py-3 rounded-lg font-bold text-xs transition-all ${reviewState.passportStatus === VerificationStatus.APPROVED ? 'bg-emerald-600 text-white shadow-lg' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 hover:bg-emerald-500/10 hover:text-emerald-600'}`}
                      >
                        Approve
                      </button>
                      <button
                        onClick={() => setReviewState({ ...reviewState, passportStatus: VerificationStatus.REJECTED })}
                        className={`py-3 rounded-lg font-bold text-xs transition-all ${reviewState.passportStatus === VerificationStatus.REJECTED ? 'bg-rose-600 text-white shadow-lg' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 hover:bg-rose-500/10 hover:text-rose-600'}`}
                      >
                        Reject
                      </button>
                    </div>
                    {reviewState.passportStatus === VerificationStatus.REJECTED && (
                      <textarea
                        className="w-full p-4 bg-rose-50/50 dark:bg-rose-950/10 border border-rose-100 dark:border-rose-900/30 rounded-lg text-xs font-medium focus:ring-1 focus:ring-rose-500 outline-none transition-all"
                        placeholder="Rejection reason (visible to user)..."
                        rows={3}
                        value={reviewState.passportReason}
                        onChange={(e) => setReviewState({ ...reviewState, passportReason: e.target.value })}
                      />
                    )}
                  </div>
                )}
              </div>

              {/* ID Proof Section */}
              <div className="space-y-6">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest">2. Government ID ({selectedUser.idProof?.type || 'Not Set'})</h4>
                </div>
                <div className="h-48 aspect-video mx-auto bg-slate-100 dark:bg-slate-800 rounded-lg overflow-hidden border-2 border-slate-50 dark:border-slate-700 shadow-inner group relative">
                  {selectedUser.idProof?.fileUrl ? (
                    <>
                      <SignedImage storedUrl={selectedUser.idProof.fileUrl} className="w-full h-full object-cover transition-all" alt="ID proof" />
                      <SignedLink storedUrl={selectedUser.idProof.fileUrl} className="absolute top-4 right-4 bg-white/90 dark:bg-slate-900/90 p-2 rounded-lg opacity-0 group-hover:opacity-100 transition-all text-violet-600 shadow-md"><i className="fa-solid fa-expand"></i></SignedLink>
                    </>
                  ) : (
                    <div className="h-full flex flex-col items-center justify-center text-slate-300 gap-3"><i className="fa-solid fa-id-card text-4xl"></i><span className="text-xs font-bold uppercase">Not Provided</span></div>
                  )}
                </div>

                {selectedUser.idProof?.fileUrl && (
                  <div className="space-y-4 pt-2">
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        onClick={() => setReviewState({ ...reviewState, idStatus: VerificationStatus.APPROVED })}
                        className={`py-3 rounded-lg font-bold text-xs transition-all ${reviewState.idStatus === VerificationStatus.APPROVED ? 'bg-emerald-600 text-white shadow-lg' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 hover:bg-emerald-500/10 hover:text-emerald-600'}`}
                      >
                        Approve
                      </button>
                      <button
                        onClick={() => setReviewState({ ...reviewState, idStatus: VerificationStatus.REJECTED })}
                        className={`py-3 rounded-lg font-bold text-xs transition-all ${reviewState.idStatus === VerificationStatus.REJECTED ? 'bg-rose-600 text-white shadow-lg' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 hover:bg-rose-500/10 hover:text-rose-600'}`}
                      >
                        Reject
                      </button>
                    </div>
                    {reviewState.idStatus === VerificationStatus.REJECTED && (
                      <textarea
                        className="w-full p-4 bg-rose-50/50 dark:bg-rose-950/10 border border-rose-100 dark:border-rose-900/30 rounded-lg text-xs font-medium focus:ring-1 focus:ring-rose-500 outline-none transition-all"
                        placeholder="Rejection reason (visible to user)..."
                        rows={3}
                        value={reviewState.idReason}
                        onChange={(e) => setReviewState({ ...reviewState, idReason: e.target.value })}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="p-10 border-t dark:border-slate-800 bg-slate-50/30 dark:bg-slate-800/20 space-y-4">
              {!hasReviewableDocument(selectedUser) && (
                <div className="flex items-start gap-3 px-4 py-3 bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/40 rounded-lg">
                  <i className="fa-solid fa-circle-info text-amber-500 mt-0.5 shrink-0"></i>
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300 leading-relaxed">
                    This person has not uploaded anything yet, so there is nothing to approve or reject.
                    They need to complete it from their own profile — you can reach them at{' '}
                    <a href={`mailto:${selectedUser.email}`} className="font-bold text-indigo-600 dark:text-indigo-400 hover:underline">{selectedUser.email}</a>.
                  </p>
                </div>
              )}
              <div className="flex gap-4">
                <button onClick={() => setSelectedUser(null)} className="flex-1 py-4 text-slate-500 font-bold rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-all border border-transparent hover:border-slate-200 dark:border-slate-700 text-sm">
                  {hasReviewableDocument(selectedUser) ? 'Cancel Review' : 'Close'}
                </button>
                {hasReviewableDocument(selectedUser) && (
                  <button
                    onClick={handleSaveAll}
                    className="flex-[2] py-4 bg-indigo-600 text-white font-bold rounded-lg shadow-xl shadow-indigo-600/20 hover:bg-indigo-700 active:scale-95 transition-all text-sm uppercase tracking-widest"
                  >
                    Save Decisions &amp; Close
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default VerificationQueue;
