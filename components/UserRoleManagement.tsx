import React, { useState, useMemo, useEffect } from 'react';
import { User, UserRole, VerificationStatus, PNCStatus, TravelRequest, PolicyConfig } from '../types';
import Card from './Card';
import StatusBadge from './StatusBadge';
import { supabase } from '../supabaseClient';
import { toast } from 'sonner';
import { PageBanner } from './PageBanner';
import { deactivationBlockedReason as canChangeAccountStatus, isAccountActive, PROTECTED_ADMIN_EMAIL as PROTECTED_EMAIL } from '../utils/accountStatus';
import { buildUserCsv, canExportUsers, userExportFilename } from '../utils/userExport';
import { getVerificationBucket } from '../utils/verificationUtils';

interface UserRoleManagementProps {
  users: User[];
  onUpdateRole: (user: User, newRole: UserRole) => void;
  onSetUserActive?: (user: User, nextActive: boolean) => void | Promise<void>;
  currentUser: User;
  policy: PolicyConfig;
  requests?: TravelRequest[];
  onRefreshUsers?: () => void;
}

/** Wording shared with the Verification Queue tabs and the CSV export. */
const VERIFICATION_BADGE_LABEL: Record<string, string> = {
  VERIFIED: 'Verified',
  PENDING: 'Pending',
  REJECTED: 'Rejected',
  INCOMPLETE: 'Not Submitted'
};

const ROLE_TABS = [
  { id: 'ALL', label: 'All Roles', icon: 'fa-users' },
  { id: UserRole.EMPLOYEE, label: 'Employees', icon: 'fa-user' },
  { id: UserRole.PNC, label: 'PNC Team', icon: 'fa-plane-departure' },
  { id: UserRole.PNC_ADMIN, label: 'PNC Admin', icon: 'fa-user-shield' },
  { id: UserRole.FINANCE, label: 'Finance', icon: 'fa-wallet' },
  { id: UserRole.ADMIN, label: 'Admins', icon: 'fa-shield-halved' },
];

export const UserRoleManagement: React.FC<UserRoleManagementProps> = ({
  users,
  onUpdateRole,
  onSetUserActive,
  currentUser,
  policy,
  requests = [],
  onRefreshUsers
}) => {
  const [selectedRoleTab, setSelectedRoleTab] = useState<string>('ALL');
  const [accountStatusFilter, setAccountStatusFilter] = useState<'ACTIVE' | 'INACTIVE' | 'ALL'>('ACTIVE');
  const [userPendingStatusChange, setUserPendingStatusChange] = useState<{ user: User; nextActive: boolean } | null>(null);
  const [isSavingStatus, setIsSavingStatus] = useState(false);
  const [departmentFilter, setDepartmentFilter] = useState<string>('ALL');
  const [verificationFilter, setVerificationFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);
  const [isAddUserModalOpen, setIsAddUserModalOpen] = useState(false);
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [isInviting, setIsInviting] = useState(false);

  // Demotion Guard Modal State
  const [blockedDemotion, setBlockedDemotion] = useState<{ user: User; openRequests: TravelRequest[] } | null>(null);

  // Edit Manager Modal State
  const [editingManagerUser, setEditingManagerUser] = useState<User | null>(null);
  const [newMgrName, setNewMgrName] = useState('');
  const [newMgrEmail, setNewMgrEmail] = useState('');
  const [isSavingManager, setIsSavingManager] = useState(false);

  const departmentOptions = useMemo(() => {
    const depts = new Set<string>();
    users.forEach(u => {
      if (u.department && u.department.trim()) {
        depts.add(u.department.trim());
      }
    });
    return Array.from(depts).sort();
  }, [users]);

  const getRoleCount = (roleId: string) => {
    if (roleId === 'ALL') return users.length;
    return users.filter(u => u.role === roleId).length;
  };

  const allowedRoles = useMemo(() => {
    if (currentUser.role === UserRole.PNC) {
      return [UserRole.EMPLOYEE, UserRole.PNC];
    }
    if (currentUser.role === UserRole.PNC_ADMIN) {
      return [UserRole.EMPLOYEE, UserRole.PNC, UserRole.PNC_ADMIN];
    }
    return Object.values(UserRole);
  }, [currentUser]);

  const isSelectDisabled = (targetUser: User) => {
    if (targetUser.id === currentUser.id) return true;
    if (currentUser.role === UserRole.PNC) {
      return targetUser.role !== UserRole.EMPLOYEE && targetUser.role !== UserRole.PNC;
    }
    if (currentUser.role === UserRole.PNC_ADMIN) {
      return targetUser.role !== UserRole.EMPLOYEE && targetUser.role !== UserRole.PNC && targetUser.role !== UserRole.PNC_ADMIN;
    }
    return false;
  };

  const deactivationBlockedReason = (targetUser: User) => canChangeAccountStatus(currentUser, targetUser);

  const handleExportUsers = () => {
    if (!canExportUsers(currentUser)) {
      toast.error('You do not have permission to export the user list.');
      return;
    }
    if (filteredUsers.length === 0) {
      toast.error('Nothing to export with the current filters.');
      return;
    }

    // Exports exactly what the filters are showing, so the file matches the
    // screen rather than silently dumping every user.
    const csv = buildUserCsv(filteredUsers, policy);
    // The BOM makes Excel open UTF-8 names correctly instead of mojibake.
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = userExportFilename();
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    toast.success(`Exported ${filteredUsers.length} user${filteredUsers.length === 1 ? '' : 's'} to CSV`);
  };

  const confirmStatusChange = async () => {
    if (!userPendingStatusChange || !onSetUserActive) return;
    setIsSavingStatus(true);
    try {
      await onSetUserActive(userPendingStatusChange.user, userPendingStatusChange.nextActive);
      setUserPendingStatusChange(null);
    } finally {
      setIsSavingStatus(false);
    }
  };

  const getUserRoleOptions = (targetUser: User) => {
    const disabled = isSelectDisabled(targetUser);
    const targetRole = targetUser.role || UserRole.EMPLOYEE;
    if (disabled) {
      // When modification is disabled, guarantee the user's actual role is present so the select displays accurately
      return [targetRole];
    }
    // When enabled, provide the roles this caller is allowed to assign.
    // Ensure target user's current role is included if not already present.
    if (!allowedRoles.includes(targetRole)) {
      return [targetRole, ...allowedRoles];
    }
    return allowedRoles;
  };

  const filteredUsers = useMemo(() => {
    return users.filter(user => {
      // Role filter tab
      if (selectedRoleTab !== 'ALL' && user.role !== selectedRoleTab) {
        return false;
      }
      // Account status filter. Deactivated users are hidden by default so the
      // list keeps showing who is actually on the platform.
      const isActive = user.isActive !== false;
      if (accountStatusFilter === 'ACTIVE' && !isActive) return false;
      if (accountStatusFilter === 'INACTIVE' && isActive) return false;
      // Department filter
      if (departmentFilter !== 'ALL' && (user.department || 'General') !== departmentFilter) {
        return false;
      }
      // Verification status filter, using the same buckets as the badge so the
      // dropdown and the column can never disagree.
      if (verificationFilter !== 'ALL' && getVerificationBucket(user, policy) !== verificationFilter) {
        return false;
      }
      // Search query (name, email, or phone)
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesName = user.name?.toLowerCase().includes(q);
        const matchesEmail = user.email?.toLowerCase().includes(q);
        const matchesPhone = user.phone?.toLowerCase().includes(q);
        if (!matchesName && !matchesEmail && !matchesPhone) {
          return false;
        }
      }
      return true;
    });
  }, [users, policy, selectedRoleTab, accountStatusFilter, departmentFilter, verificationFilter, searchQuery]);

  const totalPages = Math.ceil(filteredUsers.length / itemsPerPage);
  const paginatedUsers = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return filteredUsers.slice(start, start + itemsPerPage);
  }, [filteredUsers, currentPage, itemsPerPage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, selectedRoleTab, departmentFilter, verificationFilter, itemsPerPage]);

  const handleInviteUser = async () => {
    if (!newUserEmail.trim()) {
      toast.error('Please enter an email address');
      return;
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(newUserEmail.trim())) {
      toast.error('Please enter a valid email address');
      return;
    }
    setIsInviting(true);
    try {
      // Step 1: Send a magic link / signup invite via Supabase OTP
      const { error: otpError } = await supabase.auth.signInWithOtp({
        email: newUserEmail.trim(),
        options: {
          shouldCreateUser: true,
          emailRedirectTo: window.location.origin,
          data: { name: newUserName.trim() || undefined }
        }
      });
      if (otpError) throw otpError;

      toast.success(`Invite sent to ${newUserEmail.trim()}! They will receive a magic link to sign in.`);
      setNewUserName('');
      setNewUserEmail('');
      setIsAddUserModalOpen(false);
    } catch (err: any) {
      toast.error('Failed to send invite: ' + err.message);
    } finally {
      setIsInviting(false);
    }
  };

  const handleRoleSelectChange = (targetUser: User, newRole: UserRole) => {
    // Demotion check: if demoting from PnC/PnC Admin to Employee, verify no active tickets are assigned
    if (
      (targetUser.role === UserRole.PNC || targetUser.role === UserRole.PNC_ADMIN) &&
      newRole === UserRole.EMPLOYEE
    ) {
      const closedStatuses = [
        PNCStatus.BOOKED,
        PNCStatus.REJECTED_BY_PNC,
        PNCStatus.REJECTED_BY_MANAGER,
        PNCStatus.CANCELLED_BY_EMPLOYEE,
        PNCStatus.CANCELLED_BY_PNC,
        PNCStatus.CLOSED
      ];
      const openAssigned = (requests || []).filter(
        r => r.assignedPncId === targetUser.id && !closedStatuses.includes(r.pncStatus)
      );

      if (openAssigned.length > 0) {
        setBlockedDemotion({ user: targetUser, openRequests: openAssigned });
        return;
      }
    }
    onUpdateRole(targetUser, newRole);
  };

  const handleSaveManagerChange = async () => {
    if (!editingManagerUser) return;
    if (!newMgrName.trim() || !newMgrEmail.trim()) {
      toast.error("Manager name and email are required");
      return;
    }
    setIsSavingManager(true);
    try {
      // 1. Update profiles table
      const { error: profErr } = await supabase
        .from('profiles')
        .update({
          manager_name: newMgrName.trim(),
          manager_email: newMgrEmail.trim(),
          updated_at: new Date().toISOString()
        })
        .eq('id', editingManagerUser.id);

      if (profErr) throw profErr;

      // 2. Insert into manager_change_logs audit table
      await supabase
        .from('manager_change_logs')
        .insert({
          employee_id: editingManagerUser.id,
          old_manager_name: editingManagerUser.managerName || null,
          old_manager_email: editingManagerUser.managerEmail || null,
          new_manager_name: newMgrName.trim(),
          new_manager_email: newMgrEmail.trim(),
          changed_by: currentUser.id,
          changed_by_name: currentUser.name || currentUser.email
        });

      toast.success(`Manager updated to ${newMgrName.trim()} with audit trail.`);
      editingManagerUser.managerName = newMgrName.trim();
      editingManagerUser.managerEmail = newMgrEmail.trim();
      setEditingManagerUser(null);
      if (onRefreshUsers) onRefreshUsers();
    } catch (err: any) {
      toast.error("Failed to update manager: " + err.message);
    } finally {
      setIsSavingManager(false);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <PageBanner
        title="User Management"
        description="Manage organization users, team roles, system access permissions, and onboard new colleagues."
        icon="fa-users-gear"
      >
        <button
          onClick={() => window.location.reload()}
          className="p-3 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-all backdrop-blur-sm border border-white/20"
          title="Refresh Data"
        >
          <i className="fa-solid fa-sync"></i>
        </button>
        <button
          onClick={() => setIsAddUserModalOpen(true)}
          className="flex items-center gap-2 px-5 py-3 bg-white text-indigo-700 hover:bg-indigo-50 rounded-lg text-sm font-black shadow-lg transition-all"
        >
          <i className="fa-solid fa-user-plus"></i>
          Add User
        </button>
      </PageBanner>

      {/* Role Navigation Tabs */}
      <div className="flex gap-1 bg-slate-100 dark:bg-slate-800/80 p-1.5 rounded-lg w-fit border border-slate-200 dark:border-slate-700 overflow-x-auto max-w-full scrollbar-none">
        {ROLE_TABS.map(tab => {
          const count = getRoleCount(tab.id);
          const isActive = selectedRoleTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setSelectedRoleTab(tab.id)}
              className={`px-4 py-2 rounded-md text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap ${
                isActive
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
              }`}
            >
              <i className={`fa-solid ${tab.icon} text-xs ${isActive ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}`}></i>
              <span>{tab.label}</span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full min-w-[1.25rem] text-center transition-colors ${
                  isActive
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300/60 dark:border-slate-600'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Multi-Column Filter Bar (User, Department, Verification) */}
      <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        {/* User Search Input */}
        <div className="relative flex-1 max-w-md">
          <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
          <input
            type="text"
            placeholder="Search by name, email, or phone..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-8 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all placeholder:text-slate-400"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs"
            >
              <i className="fa-solid fa-xmark"></i>
            </button>
          )}
        </div>

        {/* Dropdown Filters */}
        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Department Filter */}
          <div className="flex items-center gap-1.5">
            <span className="text-2xs font-bold text-slate-400 uppercase tracking-wider hidden sm:inline">Dept:</span>
            <select
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 outline-none focus:border-indigo-500"
            >
              <option value="ALL">All Departments</option>
              {departmentOptions.map(dept => (
                <option key={dept} value={dept}>{dept}</option>
              ))}
            </select>
          </div>

          {/* Verification Filter */}
          <div className="flex items-center gap-1.5">
            <span className="text-2xs font-bold text-slate-400 uppercase tracking-wider hidden sm:inline">Verification:</span>
            <select
              value={verificationFilter}
              onChange={(e) => setVerificationFilter(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 outline-none focus:border-indigo-500"
            >
              <option value="ALL">All Verification</option>
              <option value="VERIFIED">Verified</option>
              <option value="PENDING">Pending Review</option>
              <option value="INCOMPLETE">Not Submitted</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </div>

          {/* Account Status Filter */}
          <div className="flex items-center gap-1.5">
            <span className="text-2xs font-bold text-slate-400 uppercase tracking-wider hidden sm:inline">Account:</span>
            <select
              value={accountStatusFilter}
              onChange={(e) => setAccountStatusFilter(e.target.value as 'ACTIVE' | 'INACTIVE' | 'ALL')}
              className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 outline-none focus:border-indigo-500"
            >
              <option value="ACTIVE">Active only</option>
              <option value="INACTIVE">Deactivated only</option>
              <option value="ALL">Active + deactivated</option>
            </select>
          </div>

          {/* Reset Filters */}
          {(selectedRoleTab !== 'ALL' || departmentFilter !== 'ALL' || verificationFilter !== 'ALL' || accountStatusFilter !== 'ACTIVE' || searchQuery) && (
            <button
              onClick={() => {
                setSelectedRoleTab('ALL');
                setDepartmentFilter('ALL');
                setVerificationFilter('ALL');
                setAccountStatusFilter('ACTIVE');
                setSearchQuery('');
              }}
              className="text-xs text-rose-500 hover:text-rose-600 font-semibold px-2 py-1.5 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg transition-colors flex items-center gap-1"
              title="Reset all filters"
            >
              <i className="fa-solid fa-rotate-left text-[10px]"></i>
              <span>Reset</span>
            </button>
          )}

          {canExportUsers(currentUser) && (
            <button
              onClick={handleExportUsers}
              title="Download the users currently shown, as a CSV you can open in Excel or Google Sheets"
              className="ml-auto flex items-center gap-2 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-sm shadow-emerald-600/20 transition-all active:scale-95"
            >
              <i className="fa-solid fa-file-csv text-[11px]"></i>
              <span>Export CSV</span>
              <span className="px-1.5 py-0.5 rounded-full bg-white/20 text-[10px] font-black">{filteredUsers.length}</span>
            </button>
          )}
        </div>
      </div>

      <Card className="overflow-hidden border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/60 text-2xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider border-b border-slate-200 dark:border-slate-800">
                <th className="px-4 py-2.5">User</th>
                <th className="px-4 py-2.5">Department / Campus</th>
                <th className="px-4 py-2.5">Contact / Manager</th>
                <th className="px-4 py-2.5">Verification</th>
                <th className="px-4 py-2.5 text-right">Role & Access</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {paginatedUsers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-slate-400">
                    <i className="fa-solid fa-user-slash text-2xl text-slate-300 dark:text-slate-700 mb-2 block"></i>
                    <p className="font-semibold text-xs text-slate-500">No users match your filters.</p>
                    <button
                      onClick={() => {
                        setSelectedRoleTab('ALL');
                        setDepartmentFilter('ALL');
                        setVerificationFilter('ALL');
                        setSearchQuery('');
                      }}
                      className="mt-2 text-xs text-indigo-600 dark:text-indigo-400 font-bold hover:underline"
                    >
                      Clear all filters
                    </button>
                  </td>
                </tr>
              ) : (
                paginatedUsers.map(user => {
                const isProtectedAdmin = user.email?.toLowerCase() === 'nitin@navgurukul.org';
                // Same classifier the Verification Queue and the CSV export use, so
                // all three agree. The old version read only idProof, so someone
                // with an approved passport and no ID still showed as Incomplete
                // without saying which document was missing.
                const bucket = getVerificationBucket(user, policy);
                return (
                  <tr key={user.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30 bg-white dark:bg-slate-900 transition-colors">
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 bg-indigo-50 dark:bg-slate-800 rounded-lg flex items-center justify-center font-bold text-indigo-600 border border-slate-100 dark:border-slate-700 shadow-2xs shrink-0 text-xs">
                          {user.avatar ? <img src={user.avatar} className="w-full h-full object-cover rounded-lg" /> : (user.name?.charAt(0) || 'U')}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="font-bold text-slate-800 dark:text-white leading-tight truncate">{user.name}</p>
                            {isProtectedAdmin && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-black px-1.5 py-0.2 rounded-full bg-indigo-100 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-700 select-none">
                                <i className="fa-solid fa-lock text-[9px]"></i>
                                FIXED
                              </span>
                            )}
                            {user.isActive === false && (
                              <span
                                className="inline-flex items-center gap-1 text-[10px] font-black px-1.5 py-0.2 rounded-full bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800/50 select-none"
                                title={user.deactivatedBy ? `Deactivated by ${user.deactivatedBy}` : 'Deactivated'}
                              >
                                <i className="fa-solid fa-user-slash text-[9px]"></i>
                                INACTIVE
                              </span>
                            )}
                          </div>
                          <p className="text-2xs text-slate-500 font-medium truncate">{user.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      {user.department || user.campus ? (
                        <div className="space-y-0.5">
                          <p className="font-bold text-slate-800 dark:text-white">{user.department || 'General'}</p>
                          {user.campus && (
                            <p className="text-2xs text-slate-500 flex items-center gap-1">
                              <i className="fa-solid fa-location-dot text-[9px] text-slate-400"></i>
                              {user.campus}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400 italic text-2xs">Not specified</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="space-y-0.5">
                        <p className="font-mono text-2xs text-slate-700 dark:text-slate-300 flex items-center gap-1">
                          <i className="fa-solid fa-phone text-[9px] text-slate-400"></i>
                          {user.phone || <span className="text-slate-400 italic font-sans">No phone</span>}
                        </p>
                        <div className="flex items-center justify-between gap-1 text-2xs text-slate-500">
                          <span className="truncate" title={user.managerEmail ? `Manager: ${user.managerEmail}` : undefined}>
                            <span className="text-slate-400 font-normal">Mgr:</span>{' '}
                            {user.managerName || user.managerEmail ? (
                              <span className="font-medium text-slate-700 dark:text-slate-300">
                                {user.managerName || user.managerEmail}
                              </span>
                            ) : (
                              <span className="text-slate-400 italic">None assigned</span>
                            )}
                          </span>
                          {(currentUser.role === UserRole.ADMIN || currentUser.role === UserRole.PNC_ADMIN) && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingManagerUser(user);
                                setNewMgrName(user.managerName || '');
                                setNewMgrEmail(user.managerEmail || '');
                              }}
                              className="text-indigo-600 hover:text-indigo-800 dark:text-indigo-400 p-0.5 rounded text-[10px] shrink-0"
                              title="Edit Reporting Manager"
                            >
                              <i className="fa-solid fa-pen"></i>
                            </button>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                        bucket === 'VERIFIED'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800/40'
                          : bucket === 'PENDING'
                          ? 'bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-400 dark:border-amber-800/40'
                          : bucket === 'REJECTED'
                          ? 'bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-400 dark:border-rose-800/40'
                          : 'bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                      }`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${
                          bucket === 'VERIFIED' ? 'bg-emerald-500' : bucket === 'PENDING' ? 'bg-amber-500 animate-pulse' : bucket === 'REJECTED' ? 'bg-rose-500' : 'bg-slate-400'
                        }`} />
                        {VERIFICATION_BADGE_LABEL[bucket]}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        {isProtectedAdmin ? (
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-2xs font-bold text-slate-500 select-none">
                            <i className="fa-solid fa-lock text-3xs"></i>
                            Admin
                          </div>
                        ) : (
                          <select
                            value={user.role}
                            onChange={(e) => handleRoleSelectChange(user, e.target.value as UserRole)}
                            className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-2xs font-bold text-slate-700 dark:text-slate-300 outline-none focus:border-indigo-500 transition-all cursor-pointer shadow-2xs hover:border-slate-300 disabled:opacity-50 disabled:cursor-not-allowed"
                            disabled={isSelectDisabled(user) || user.isActive === false}
                            title={user.isActive === false ? 'Reactivate this account to change its role' : (isSelectDisabled(user) ? (user.id === currentUser.id ? 'You cannot change your own role' : `${currentUser.role} cannot modify ${user.role} accounts`) : undefined)}
                          >
                            {getUserRoleOptions(user).map(role => (
                              <option key={role} value={role}>{role}</option>
                            ))}
                          </select>
                        )}

                        {onSetUserActive && (() => {
                          const blocked = deactivationBlockedReason(user);
                          const isActive = isAccountActive(user);
                          return (
                            <button
                              type="button"
                              disabled={!!blocked}
                              onClick={() => setUserPendingStatusChange({ user, nextActive: !isActive })}
                              title={blocked || (isActive ? 'Deactivate this account' : 'Reactivate this account')}
                              className={`p-1.5 rounded-lg text-2xs transition-all disabled:opacity-30 disabled:cursor-not-allowed ${
                                isActive
                                  ? 'text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30'
                                  : 'text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                              }`}
                            >
                              <i className={`fa-solid ${isActive ? 'fa-user-slash' : 'fa-user-check'}`}></i>
                            </button>
                          );
                        })()}
                      </div>
                    </td>
                  </tr>
                );
              }))}
            </tbody>
          </table>
        </div>

        {/* Pagination & Controls */}
        <div className="px-4 py-2.5 bg-slate-50/50 dark:bg-slate-800/30 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-4">
            <p className="text-2xs font-bold text-slate-400 uppercase tracking-widest whitespace-nowrap">
              {filteredUsers.length > 0 ? (
                <>Showing <span className="text-slate-700 dark:text-white font-bold">{(currentPage - 1) * itemsPerPage + 1}-{Math.min(currentPage * itemsPerPage, filteredUsers.length)}</span> of {filteredUsers.length}</>
              ) : "No users found"}
            </p>
            <div className="flex items-center gap-1.5">
              <span className="text-2xs font-bold text-slate-400 uppercase">Rows</span>
              <select
                value={itemsPerPage}
                onChange={(e) => setItemsPerPage(parseInt(e.target.value))}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded px-1.5 py-0.5 text-2xs font-bold text-slate-600 dark:text-white outline-none"
              >
                {[10, 25, 50, 100].map(v => <option key={v} value={v}>{v}</option>)}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              disabled={currentPage === 1}
              onClick={() => setCurrentPage(prev => prev - 1)}
              className="w-7 h-7 rounded flex items-center justify-center border border-slate-200 dark:border-slate-800 text-slate-500 hover:bg-white dark:hover:bg-slate-900 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
            >
              <i className="fa-solid fa-chevron-left text-2xs"></i>
            </button>
            <div className="flex items-center gap-1">
              {Array.from({ length: totalPages }, (_, i) => i + 1).map(page => (
                <button
                  key={page}
                  onClick={() => setCurrentPage(page)}
                  className={`w-7 h-7 rounded text-2xs font-bold transition-all ${currentPage === page ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
                >
                  {page}
                </button>
              ))}
            </div>
            <button
              disabled={currentPage === totalPages || totalPages === 0}
              onClick={() => setCurrentPage(prev => prev + 1)}
              className="w-7 h-7 rounded flex items-center justify-center border border-slate-200 dark:border-slate-800 text-slate-500 hover:bg-white dark:hover:bg-slate-900 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
            >
              <i className="fa-solid fa-chevron-right text-2xs"></i>
            </button>
          </div>
        </div>
      </Card>

      {/* Add User Modal */}
      {isAddUserModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={() => setIsAddUserModalOpen(false)}></div>
          <div className="relative w-[90vw] h-[90vh] bg-white dark:bg-slate-900 rounded-lg shadow-2xl animate-in zoom-in-95 duration-200 z-10 overflow-hidden flex flex-col">
            {/* Modal Header */}
            <div className="px-8 py-6 border-b dark:border-slate-800 bg-gradient-to-r from-indigo-50 to-white dark:from-indigo-950/20 dark:to-slate-900 flex-shrink-0">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 bg-indigo-600 text-white rounded-lg flex items-center justify-center text-xl shadow-lg shadow-indigo-600/20">
                    <i className="fa-solid fa-user-plus"></i>
                  </div>
                  <div>
                    <h3 className="text-xl font-black text-slate-900 dark:text-white tracking-tight">Add New User</h3>
                    <p className="text-xs text-slate-500 mt-0.5 font-medium">Send an invitation to a new team member</p>
                  </div>
                </div>
                <button
                  onClick={() => setIsAddUserModalOpen(false)}
                  className="w-9 h-9 flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-all"
                >
                  <i className="fa-solid fa-xmark text-lg"></i>
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="px-8 py-8 space-y-6 flex-1 overflow-y-auto max-w-xl mx-auto w-full">
              <div className="space-y-2">
                <label className="text-xs font-black text-slate-500 uppercase tracking-widest">Full Name</label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                    <i className="fa-solid fa-user text-slate-400"></i>
                  </div>
                  <input
                    type="text"
                    placeholder="Enter full name"
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                    className="w-full pl-11 pr-4 py-3.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-sm font-medium text-slate-800 dark:text-white placeholder-slate-400 focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 outline-none transition-all"
                    disabled={isInviting}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-xs font-black text-slate-500 uppercase tracking-widest">Email Address <span className="text-rose-500">*</span></label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                    <i className="fa-solid fa-envelope text-slate-400"></i>
                  </div>
                  <input
                    type="email"
                    placeholder="Enter email address"
                    value={newUserEmail}
                    onChange={(e) => setNewUserEmail(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleInviteUser()}
                    className="w-full pl-11 pr-4 py-3.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-sm font-medium text-slate-800 dark:text-white placeholder-slate-400 focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 outline-none transition-all"
                    disabled={isInviting}
                  />
                </div>
              </div>

              <div className="p-4 bg-indigo-50 dark:bg-indigo-900/10 border border-indigo-100 dark:border-indigo-800/30 rounded-lg flex gap-3">
                <i className="fa-solid fa-circle-info text-indigo-500 mt-0.5 flex-shrink-0"></i>
                <p className="text-xs text-indigo-700 dark:text-indigo-400/80 leading-relaxed font-medium">
                  An invitation magic link will be sent to the user's email. They can click it to sign in and complete their profile. Their default role will be <span className="font-black">Employee</span>.
                </p>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-8 py-6 border-t dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 flex gap-3 justify-end">
              <button
                onClick={() => { setIsAddUserModalOpen(false); setNewUserName(''); setNewUserEmail(''); }}
                className="px-6 py-2.5 text-sm font-black text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-all"
                disabled={isInviting}
              >
                Cancel
              </button>
              <button
                onClick={handleInviteUser}
                disabled={isInviting || !newUserEmail.trim()}
                className="flex items-center gap-2 px-6 py-2.5 bg-indigo-600 text-white text-sm font-black rounded-lg shadow-lg shadow-indigo-600/20 hover:bg-indigo-700 active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isInviting ? (
                  <><i className="fa-solid fa-spinner fa-spin"></i> Sending...</>
                ) : (
                  <><i className="fa-solid fa-paper-plane"></i> Send Invite</>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Blocked Demotion Modal */}
      {blockedDemotion && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={() => setBlockedDemotion(null)}></div>
          <div className="relative w-full max-w-lg bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-rose-200 dark:border-rose-900/50 p-6 space-y-4">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="w-10 h-10 rounded-full bg-rose-100 dark:bg-rose-950/40 flex items-center justify-center text-lg">
                <i className="fa-solid fa-triangle-exclamation"></i>
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Cannot Remove PnC Access</h3>
                <p className="text-xs text-slate-500">Active tickets are currently assigned to this administrator</p>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              <strong>{blockedDemotion.user.name || blockedDemotion.user.email}</strong> is currently assigned to{' '}
              <strong>{blockedDemotion.openRequests.length} active travel request(s)</strong>. To prevent tickets from becoming orphaned or hidden from the queue, please reassign these requests to another team member before demoting to Employee.
            </p>

            <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg border border-slate-200 dark:border-slate-800 max-h-48 overflow-y-auto space-y-2 text-xs">
              {blockedDemotion.openRequests.map(r => (
                <div key={r.id} className="p-2 bg-white dark:bg-slate-900 rounded border border-slate-200/80 dark:border-slate-800 flex items-center justify-between">
                  <div>
                    <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{r.submissionId || r.id.slice(0, 8)}</span>
                    <span className="text-slate-700 dark:text-slate-300 ml-2 font-medium">{r.requesterName}</span>
                    <span className="text-slate-400 text-2xs block">{r.from} → {r.to}</span>
                  </div>
                  <span className="px-2 py-0.5 rounded text-3xs font-bold uppercase bg-amber-50 text-amber-700 border border-amber-200">
                    {r.pncStatus}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setBlockedDemotion(null)}
                className="px-5 py-2 bg-slate-800 text-white dark:bg-slate-700 hover:bg-slate-900 rounded-lg text-xs font-bold shadow-sm"
              >
                Understood, Keep PnC Role
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Reporting Manager Modal */}
      {editingManagerUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={() => setEditingManagerUser(null)}></div>
          <div className="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-indigo-100 dark:bg-indigo-900/40 text-indigo-600 flex items-center justify-center">
                <i className="fa-solid fa-user-tie"></i>
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Update Reporting Manager</h3>
                <p className="text-xs text-slate-500">For {editingManagerUser.name || editingManagerUser.email}</p>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-2xs font-bold uppercase tracking-wider text-slate-400 mb-1">
                  Current Manager
                </label>
                <div className="text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700">
                  {editingManagerUser.managerName || 'None'} ({editingManagerUser.managerEmail || 'None'})
                </div>
              </div>

              <div>
                <label className="block text-2xs font-bold uppercase tracking-wider text-slate-400 mb-1">
                  New Manager Name
                </label>
                <input
                  type="text"
                  value={newMgrName}
                  onChange={e => setNewMgrName(e.target.value)}
                  placeholder="Full Name"
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-2xs font-bold uppercase tracking-wider text-slate-400 mb-1">
                  New Manager Email
                </label>
                <input
                  type="email"
                  value={newMgrEmail}
                  onChange={e => setNewMgrEmail(e.target.value)}
                  placeholder="manager@navgurukul.org"
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingManagerUser(null)}
                className="px-4 py-2 text-xs font-bold text-slate-500 hover:text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveManagerChange}
                disabled={isSavingManager}
                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold shadow-md shadow-indigo-600/20"
              >
                {isSavingManager ? 'Saving...' : 'Save & Log Change'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Deactivate / Reactivate confirmation */}
      {userPendingStatusChange && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={() => !isSavingStatus && setUserPendingStatusChange(null)}></div>
          <div className="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-lg shadow-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4 animate-in zoom-in-95">
            <div className="flex items-start gap-3">
              <div className={`w-10 h-10 rounded-lg flex items-center justify-center text-lg shrink-0 ${
                userPendingStatusChange.nextActive
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600'
                  : 'bg-rose-50 dark:bg-rose-950/40 text-rose-600'
              }`}>
                <i className={`fa-solid ${userPendingStatusChange.nextActive ? 'fa-user-check' : 'fa-user-slash'}`}></i>
              </div>
              <div>
                <h3 className="text-base font-black text-slate-900 dark:text-white tracking-tight">
                  {userPendingStatusChange.nextActive ? 'Reactivate account?' : 'Deactivate account?'}
                </h3>
                <p className="text-xs font-bold text-slate-500 mt-0.5">
                  {userPendingStatusChange.user.name} &middot; {userPendingStatusChange.user.email}
                </p>
              </div>
            </div>

            <div className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800 rounded-lg p-3.5 space-y-2">
              {userPendingStatusChange.nextActive ? (
                <p>They will be able to sign in again and will reappear in manager and approver lists.</p>
              ) : (
                <>
                  <p>They will no longer be able to sign in, and will be hidden from manager and approver lists.</p>
                  <p className="font-bold text-slate-700 dark:text-slate-200">
                    Nothing is deleted. Their past travel requests, approvals and invoices stay exactly as they are, and you can reactivate them at any time.
                  </p>
                </>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setUserPendingStatusChange(null)}
                disabled={isSavingStatus}
                className="px-4 py-2 text-xs font-bold text-slate-500 hover:text-slate-700 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmStatusChange}
                disabled={isSavingStatus}
                className={`px-5 py-2 text-white rounded-lg text-xs font-bold shadow-md disabled:opacity-50 ${
                  userPendingStatusChange.nextActive
                    ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20'
                    : 'bg-rose-600 hover:bg-rose-700 shadow-rose-600/20'
                }`}
              >
                {isSavingStatus
                  ? 'Saving...'
                  : userPendingStatusChange.nextActive ? 'Reactivate' : 'Deactivate'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default UserRoleManagement;
