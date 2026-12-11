import { useCallback, useEffect, useMemo, useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import InputAdornment from '@mui/material/InputAdornment';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import useMediaQuery from '@mui/material/useMediaQuery';
import { useTheme } from '@mui/material/styles';
import CancelIcon from '@mui/icons-material/Cancel';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import RefreshIcon from '@mui/icons-material/Refresh';
import SearchIcon from '@mui/icons-material/Search';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import { DashboardLayout } from '../../../components/DashboardLayout';
import { useAuth } from '../../../context/AuthContext';
import { attendanceApi } from '../../../api/attendanceApi';
import { fetchEmployees } from '../../../services/employeeService';
import { fetchOffices } from '../../geofence/services/geofenceService';
import { filterEmployeesForViewerScope, resolveHrAssignedOffices } from '../../../utils/officeJurisdiction';
import { approveAttendanceException } from '../../attendance/services/attendanceService';
import {
  fetchCompOffRequests,
  fetchLeaves,
  reviewCompOffRequest,
  reviewLeaveRequest,
} from '../services/leaveService';
import type { CompOffGrantRequestItem, LeaveRequestItem } from '../types/leave';

type RequestCategory = 'ALL' | 'LEAVE' | 'COMP_OFF' | 'HOURS';
type StatusFilter = 'PENDING' | 'APPROVED' | 'REJECTED' | 'ALL';

interface UnifiedApprovalItem {
  uid: string;
  id: string;
  category: 'LEAVE' | 'COMP_OFF' | 'HOURS';
  employeeId: string;
  employeeName: string;
  employeeEmail: string;
  title: string;
  subtitle: string;
  reason: string;
  status: string;
  createdAt: string;
  overlapWarning?: number;
  verifiedSessionId?: string | null;
  raw: any;
}

export default function ApprovalsInboxPage() {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const { user } = useAuth();
  const [category, setCategory] = useState<RequestCategory>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('PENDING');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [leaves, setLeaves] = useState<LeaveRequestItem[]>([]);
  const [compOffs, setCompOffs] = useState<CompOffGrantRequestItem[]>([]);
  const [exceptions, setExceptions] = useState<any[]>([]);
  const [jurisdictionLabel, setJurisdictionLabel] = useState<string | null>(null);

  // Review modal state
  const [activeItem, setActiveItem] = useState<{
    item: UnifiedApprovalItem;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);
  const [reviewComment, setReviewComment] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const isHrOrManager = user?.appRole === 'HR' || user?.appRole === 'MANAGER';
      const reviewerParam =
        isHrOrManager && user?.email ? { hrEmail: user.email } : undefined;
      const [lvRes, coRes, exRes, empRes, officeRes] = await Promise.allSettled([
        fetchLeaves(reviewerParam),
        fetchCompOffRequests(reviewerParam),
        attendanceApi.listExceptions(reviewerParam),
        isHrOrManager ? fetchEmployees({ all: true }) : Promise.resolve({ data: [] as any[] }),
        isHrOrManager ? fetchOffices({ summary: true }) : Promise.resolve([]),
      ]);

      let rawLeaves = lvRes.status === 'fulfilled' ? lvRes.value : [];
      let rawCompOffs = coRes.status === 'fulfilled' ? coRes.value : [];
      let rawExceptions = exRes.status === 'fulfilled' ? exRes.value : [];

      if (isHrOrManager) {
        const allOffices = officeRes.status === 'fulfilled' && Array.isArray(officeRes.value) ? officeRes.value : [];
        const allEmployees =
          empRes.status === 'fulfilled' && Array.isArray((empRes.value as any)?.data)
            ? (empRes.value as any).data
            : [];
        const scope = await resolveHrAssignedOffices(user, allOffices as any);
        const scopedEmployeeIds = new Set<string>();
        const visibleEmps = filterEmployeesForViewerScope(allEmployees, scope);
        if (scope.isScoped) {
          setJurisdictionLabel(scope.jurisdictionLabel);
          for (const emp of visibleEmps) {
            if (emp.employeeCode) scopedEmployeeIds.add(emp.employeeCode);
            if (emp.id) scopedEmployeeIds.add(emp.id);
          }
        } else {
          setJurisdictionLabel(null);
        }

        const selfEmp = scope.managerEmployee || scope.hrEmployee;
        const selfIds = new Set(
          [selfEmp?.id, selfEmp?.employeeCode, user?.id, user?.username]
            .filter(Boolean)
            .map((v) => String(v).trim()),
        );
        const userEmailLower = (user?.email || '').trim().toLowerCase();

        const allowForReviewer = (item: any) => {
          // Never allow approving own request
          if (selfIds.has(String(item.employeeId || '').trim())) {
            return false;
          }
          const reqRole = String(item?.metadata?.requesterRole || '').toUpperCase();
          const approverScope = String(item?.metadata?.approverScope || '').toUpperCase();
          const targetEmail = String(
            item?.metadata?.targetHrEmail || item?.metadata?.hrEmail || item?.metadata?.recipientEmail || '',
          )
            .trim()
            .toLowerCase();

          // ADMIN_ONLY requests (HR requests) are strictly hidden from both HR and Managers
          if (
            approverScope === 'ADMIN_ONLY' ||
            reqRole === 'HR' ||
            targetEmail === 'admin' ||
            targetEmail.includes('admin@') ||
            targetEmail.startsWith('admin.')
          ) {
            return false;
          }

          if (user?.appRole === 'MANAGER') {
            // Managers never see Manager/HR requests
            if (approverScope === 'HR_AND_ADMIN' || reqRole === 'MANAGER') {
              return false;
            }
            const targetMgr = String(item?.metadata?.targetManagerEmail || '').trim().toLowerCase();
            if (targetMgr && userEmailLower && targetMgr === userEmailLower) {
              return true;
            }
            return scopedEmployeeIds.has(item.employeeId);
          }

          // HR: scoped to office jurisdiction; Employee requests (MANAGER_AND_ADMIN) go to Manager + Admin only
          if (approverScope === 'MANAGER_AND_ADMIN') {
            return false;
          }
          if (scope.isScoped && !scopedEmployeeIds.has(item.employeeId)) {
            return false;
          }
          return true;
        };

        rawLeaves = rawLeaves.filter(allowForReviewer);
        rawCompOffs = rawCompOffs.filter(allowForReviewer);
        rawExceptions = rawExceptions.filter(allowForReviewer);
      } else {
        setJurisdictionLabel(null);
      }

      setLeaves(rawLeaves);
      setCompOffs(rawCompOffs);
      setExceptions(rawExceptions);
    } catch {
      setError('Failed to load approvals queue.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const unifiedItems = useMemo<UnifiedApprovalItem[]>(() => {
    const items: UnifiedApprovalItem[] = [];

    for (const l of leaves) {
      const start = String(l.startDate).slice(0, 10);
      const end = String(l.endDate).slice(0, 10);
      const dayLabel = l.dayType === 'FULL_DAY' ? `${l.totalDays} day(s)` : `${l.dayType.replace('_', ' ')} (0.5d)`;
      items.push({
        uid: `LEAVE-${l.id}`,
        id: l.id,
        category: 'LEAVE',
        employeeId: l.employeeId,
        employeeName: String(l.metadata?.employeeName || l.employeeId),
        employeeEmail: String(l.metadata?.employeeEmail || ''),
        title: `${l.leaveType.replace('_', '-')} Leave • ${dayLabel}`,
        subtitle: start === end ? `Date: ${start}` : `Dates: ${start} to ${end}`,
        reason: l.reason,
        status: l.status,
        createdAt: l.createdAt,
        overlapWarning: Number(l.metadata?.overlappingPeersCount || 0),
        raw: l,
      });
    }

    for (const c of compOffs) {
      const worked = String(c.workedDate).slice(0, 10);
      items.push({
        uid: `COMPOFF-${c.id}`,
        id: c.id,
        category: 'COMP_OFF',
        employeeId: c.employeeId,
        employeeName: String(c.metadata?.employeeName || c.employeeId),
        employeeEmail: String(c.metadata?.employeeEmail || ''),
        title: `Comp-Off Grant • +${c.daysRequested} day(s)`,
        subtitle: `Worked on ${worked}${c.workedHours ? ` (${c.workedHours}h logged)` : ''}`,
        reason: c.reason,
        status: c.status,
        createdAt: c.createdAt,
        verifiedSessionId: c.attendanceSessionId,
        raw: c,
      });
    }

    for (const ex of exceptions) {
      const meta = ex.metadata || {};
      const hrs = meta.additionalHours || (meta.additionalMinutes ? meta.additionalMinutes / 60 : 0);
      const dateStr = String(meta.dateStr || ex.attendanceDate || '').slice(0, 10);
      items.push({
        uid: `HOURS-${ex.id}`,
        id: ex.id,
        category: 'HOURS',
        employeeId: ex.employeeId,
        employeeName: String(meta.employeeName || ex.employeeId),
        employeeEmail: String(meta.employeeEmail || ''),
        title: `Special Working Hours • +${hrs}h`,
        subtitle: `Applicable Date: ${dateStr}`,
        reason: ex.reason,
        status: ex.status,
        createdAt: ex.createdAt || ex.requestedAt || new Date().toISOString(),
        raw: ex,
      });
    }

    return items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [leaves, compOffs, exceptions]);

  const pendingCounts = useMemo(() => {
    const pending = unifiedItems.filter((i) => i.status === 'PENDING');
    return {
      ALL: pending.length,
      LEAVE: pending.filter((i) => i.category === 'LEAVE').length,
      COMP_OFF: pending.filter((i) => i.category === 'COMP_OFF').length,
      HOURS: pending.filter((i) => i.category === 'HOURS').length,
    };
  }, [unifiedItems]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return unifiedItems.filter((item) => {
      if (category !== 'ALL' && item.category !== category) return false;
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.employeeName.toLowerCase().includes(q) ||
        item.employeeId.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.reason.toLowerCase().includes(q)
      );
    });
  }, [unifiedItems, category, statusFilter, search]);

  const handleConfirmDecision = async () => {
    if (!activeItem) return;
    setSubmitting(true);
    setError(null);
    const { item, decision } = activeItem;
    const reviewerName = user?.fullName || user?.username || user?.email || 'HR Administrator';
    const reviewerEmail = user?.email || undefined;

    try {
      if (item.category === 'LEAVE') {
        await reviewLeaveRequest(item.id, {
          status: decision,
          comment: reviewComment.trim() || undefined,
          reviewerName,
          reviewerEmail,
        });
      } else if (item.category === 'COMP_OFF') {
        await reviewCompOffRequest(item.id, {
          status: decision,
          comment: reviewComment.trim() || undefined,
          reviewerName,
          reviewerEmail,
        });
      } else {
        await approveAttendanceException(item.id, {
          status: decision,
          comment: reviewComment.trim() || `Reviewed by ${reviewerName}`,
          approverName: reviewerName,
          approverEmail: reviewerEmail,
        });
      }

      setFeedback(`${item.title} for ${item.employeeName} marked as ${decision}.`);
      setActiveItem(null);
      setReviewComment('');
      await loadAll();
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || 'Failed to record decision.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <DashboardLayout
      title="Approvals Inbox"
      subtitle="Review employee Leave requests, Comp-Off grant claims, and Special Working Hours in one place"
    >
      {jurisdictionLabel && (
        <Alert severity="info" sx={{ mb: 2.5 }}>
          Scoped to: <strong>{jurisdictionLabel}</strong>.
        </Alert>
      )}
      {/* Top Filters & Search */}
      <Card variant="outlined" sx={{ p: 2, mb: 3, borderRadius: 2.5 }}>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 2 }}>
          <Tabs
            value={category}
            onChange={(_, val: RequestCategory) => setCategory(val)}
            variant="scrollable"
            scrollButtons="auto"
            allowScrollButtonsMobile
            sx={{ minHeight: 38, maxWidth: '100%' }}
          >
            <Tab value="ALL" label={`All (${pendingCounts.ALL} pending)`} sx={{ textTransform: 'none', fontWeight: 700 }} />
            <Tab value="LEAVE" label={`Leaves (${pendingCounts.LEAVE})`} sx={{ textTransform: 'none', fontWeight: 700 }} />
            <Tab value="COMP_OFF" label={`Comp-Off Grants (${pendingCounts.COMP_OFF})`} sx={{ textTransform: 'none', fontWeight: 700 }} />
            <Tab value="HOURS" label={`Special Hours (${pendingCounts.HOURS})`} sx={{ textTransform: 'none', fontWeight: 700 }} />
          </Tabs>

          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <TextField
              size="small"
              placeholder="Search employee or reason..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon fontSize="small" sx={{ color: 'text.secondary' }} />
                    </InputAdornment>
                  ),
                },
              }}
              sx={{ width: { xs: '100%', sm: 230 } }}
            />
            <Button
              variant="outlined"
              size="small"
              startIcon={<RefreshIcon />}
              onClick={() => void loadAll()}
              disabled={loading}
              sx={{ height: 38 }}
            >
              Refresh
            </Button>
          </Stack>
        </Box>

        <Stack direction="row" spacing={1} sx={{ mt: 2, flexWrap: 'wrap' }}>
          {(['PENDING', 'APPROVED', 'REJECTED', 'ALL'] as StatusFilter[]).map((st) => (
            <Chip
              key={st}
              label={st === 'ALL' ? 'All Statuses' : st}
              size="small"
              clickable
              color={statusFilter === st ? 'primary' : 'default'}
              variant={statusFilter === st ? 'filled' : 'outlined'}
              onClick={() => setStatusFilter(st)}
              sx={{ fontWeight: 700 }}
            />
          ))}
        </Stack>
      </Card>

      {error && (
        <Alert severity="error" sx={{ mb: 2.5 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      {feedback && (
        <Alert severity="success" sx={{ mb: 2.5 }} onClose={() => setFeedback(null)}>
          {feedback}
        </Alert>
      )}

      {loading ? (
        <Box sx={{ py: 8, display: 'flex', justifyContent: 'center' }}>
          <CircularProgress />
        </Box>
      ) : filteredItems.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 6, textAlign: 'center', borderRadius: 3 }}>
          <CheckCircleIcon sx={{ fontSize: 42, color: 'success.main', mb: 1 }} />
          <Typography variant="h6" sx={{ fontWeight: 700 }}>
            No matching requests
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Everything in this filter has already been reviewed.
          </Typography>
        </Paper>
      ) : (
        <Stack spacing={2}>
          {filteredItems.map((item) => (
            <Paper
              key={item.uid}
              variant="outlined"
              sx={{
                p: 2.5,
                borderRadius: 2.5,
                display: 'flex',
                flexDirection: { xs: 'column', md: 'row' },
                alignItems: { xs: 'flex-start', md: 'center' },
                justifyContent: 'space-between',
                gap: 2,
              }}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', mb: 0.75 }}>
                  <Chip
                    size="small"
                    label={item.category === 'COMP_OFF' ? 'Comp-Off Grant' : item.category === 'LEAVE' ? 'Leave Request' : 'Special Hours'}
                    color={item.category === 'COMP_OFF' ? 'info' : item.category === 'LEAVE' ? 'primary' : 'secondary'}
                    sx={{ fontWeight: 700 }}
                  />
                  <Chip
                    size="small"
                    label={item.status}
                    color={
                      item.status === 'APPROVED'
                        ? 'success'
                        : item.status === 'REJECTED'
                        ? 'error'
                        : 'warning'
                    }
                    variant="outlined"
                    sx={{ fontWeight: 700 }}
                  />
                  {item.verifiedSessionId && (
                    <Chip size="small" color="success" variant="outlined" label={`Session Linked: ${item.verifiedSessionId}`} />
                  )}
                  {item.overlapWarning && item.overlapWarning > 0 ? (
                    <Chip
                      size="small"
                      color="warning"
                      icon={<WarningAmberIcon />}
                      label={`${item.overlapWarning} other staff already on leave`}
                    />
                  ) : null}
                </Stack>

                <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                  {item.employeeName}{' '}
                  <Typography component="span" variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                    ({item.employeeId})
                  </Typography>{' '}
                  — {item.title}
                </Typography>

                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
                  {item.subtitle} • Requested {new Date(item.createdAt).toLocaleString()}
                </Typography>

                <Typography
                  variant="body2"
                  sx={{
                    mt: 1,
                    p: 1.25,
                    bgcolor: '#f8fafc',
                    borderRadius: 1.5,
                    border: '1px solid #e2e8f0',
                    fontStyle: 'italic',
                  }}
                >
                  "{item.reason}"
                </Typography>
              </Box>

              {item.status === 'PENDING' ? (
                <Stack direction="row" spacing={1.25} sx={{ flexShrink: 0, width: { xs: '100%', md: 'auto' } }}>
                  <Button
                    variant="contained"
                    color="success"
                    fullWidth={isMobile}
                    startIcon={<CheckCircleIcon />}
                    onClick={() => {
                      setReviewComment('');
                      setActiveItem({ item, decision: 'APPROVED' });
                    }}
                  >
                    Approve
                  </Button>
                  <Button
                    variant="outlined"
                    color="error"
                    fullWidth={isMobile}
                    startIcon={<CancelIcon />}
                    onClick={() => {
                      setReviewComment('');
                      setActiveItem({ item, decision: 'REJECTED' });
                    }}
                  >
                    Reject
                  </Button>
                </Stack>
              ) : (
                <Box sx={{ textAlign: { xs: 'left', md: 'right' }, minWidth: 160 }}>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontWeight: 700 }}>
                    Reviewed by {item.raw?.reviewedByName || item.raw?.metadata?.approvedByName || 'HR'}
                  </Typography>
                  {(item.raw?.reviewComment || item.raw?.metadata?.comment) && (
                    <Typography variant="caption" color="text.secondary" sx={{ fontStyle: 'italic' }}>
                      "{item.raw?.reviewComment || item.raw?.metadata?.comment}"
                    </Typography>
                  )}
                </Box>
              )}
            </Paper>
          ))}
        </Stack>
      )}

      {/* Decision Confirmation Dialog */}
      <Dialog
        open={Boolean(activeItem)}
        onClose={() => !submitting && setActiveItem(null)}
        maxWidth="xs"
        fullWidth
        fullScreen={isMobile}
      >
        <DialogTitle sx={{ fontWeight: 800 }}>
          {activeItem?.decision === 'APPROVED' ? 'Approve Request' : 'Reject Request'}
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {activeItem?.decision === 'APPROVED'
              ? `Confirm approving ${activeItem?.item.title} for ${activeItem?.item.employeeName}.`
              : `Provide an optional note for rejecting ${activeItem?.item.employeeName}'s request.`}
          </Typography>
          <TextField
            fullWidth
            multiline
            minRows={2}
            label="HR Comment (optional)"
            value={reviewComment}
            onChange={(e) => setReviewComment(e.target.value)}
          />
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setActiveItem(null)} disabled={submitting}>
            Cancel
          </Button>
          <Button
            variant="contained"
            color={activeItem?.decision === 'APPROVED' ? 'success' : 'error'}
            onClick={() => void handleConfirmDecision()}
            disabled={submitting}
          >
            {submitting ? 'Saving...' : activeItem?.decision === 'APPROVED' ? 'Confirm Approve' : 'Confirm Reject'}
          </Button>
        </DialogActions>
      </Dialog>
    </DashboardLayout>
  );
}

