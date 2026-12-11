import { useCallback, useEffect, useMemo, useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import FormControl from '@mui/material/FormControl';
import FormControlLabel from '@mui/material/FormControlLabel';
import IconButton from '@mui/material/IconButton';
import InputLabel from '@mui/material/InputLabel';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Select from '@mui/material/Select';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import useMediaQuery from '@mui/material/useMediaQuery';
import { useTheme } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';
import { DashboardLayout } from '../../../components/DashboardLayout';
import { useAuth } from '../../../context/AuthContext';
import { fetchEmployees } from '../../../services/employeeService';
import { fetchOffices } from '../../geofence/services/geofenceService';
import { filterEmployeesForViewerScope, resolveHrAssignedOffices } from '../../../utils/officeJurisdiction';
import type { Employee } from '../../../types/employee';
import {
  adjustLeaveBalance,
  deleteHoliday,
  fetchHolidays,
  fetchLeaveBalances,
  fetchLeavePolicies,
  fetchTeamLeaveCalendar,
  saveHoliday,
  updateLeavePolicy,
} from '../services/leaveService';
import type {
  CompOffSummary,
  LeaveBalanceItem,
  LeavePolicy,
  LeaveRequestItem,
  PublicHolidayItem,
} from '../types/leave';
import { LeaveYearSettlementSection } from '../components/LeaveYearSettlementSection';

export default function LeaveManagementPage() {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const { user } = useAuth();
  const isAdmin = user?.appRole === 'ADMIN';
  const [tab, setTab] = useState<'calendar' | 'balances' | 'policies' | 'settlement'>('calendar');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isHrScoped, setIsHrScoped] = useState(false);
  const [jurisdictionLabel, setJurisdictionLabel] = useState('');

  // Calendar state
  const [monthStr, setMonthStr] = useState(() => new Date().toISOString().slice(0, 7));
  const [calendarLeaves, setCalendarLeaves] = useState<LeaveRequestItem[]>([]);
  const [calendarHolidays, setCalendarHolidays] = useState<PublicHolidayItem[]>([]);
  const [loadingCal, setLoadingCal] = useState(false);

  // Balances state
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [selectedEmpCode, setSelectedEmpCode] = useState('');
  const [balances, setBalances] = useState<LeaveBalanceItem[]>([]);
  const [balanceYear, setBalanceYear] = useState<number | null>(null);
  const [compOffSummary, setCompOffSummary] = useState<CompOffSummary | null>(null);
  const [loadingBal, setLoadingBal] = useState(false);
  const [adjusting, setAdjusting] = useState<LeaveBalanceItem | null>(null);
  const [adjustQuota, setAdjustQuota] = useState('');

  // Policies & Holidays state
  const [policies, setPolicies] = useState<LeavePolicy[]>([]);
  const [holidays, setHolidays] = useState<PublicHolidayItem[]>([]);
  const [editingPolicy, setEditingPolicy] = useState<LeavePolicy | null>(null);
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayName, setHolidayName] = useState('');

  const loadCalendar = useCallback(async () => {
    setLoadingCal(true);
    try {
      const [y, m] = monthStr.split('-').map(Number);
      const start = `${monthStr}-01`;
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const end = `${monthStr}-${String(lastDay).padStart(2, '0')}`;
      const res = await fetchTeamLeaveCalendar(start, end);
      setCalendarLeaves(res.leaves || []);
      setCalendarHolidays(res.holidays || []);
    } catch {
      setError('Could not load team leave calendar.');
    } finally {
      setLoadingCal(false);
    }
  }, [monthStr]);

  const loadPoliciesAndHolidays = useCallback(async () => {
    try {
      const [pols, hols] = await Promise.all([fetchLeavePolicies(true), fetchHolidays()]);
      setPolicies(pols);
      setHolidays(hols);
    } catch {
      setError('Could not load leave policies.');
    }
  }, []);

  useEffect(() => {
    void loadCalendar();
  }, [loadCalendar]);

  useEffect(() => {
    void loadPoliciesAndHolidays();
    let mounted = true;
    Promise.all([fetchEmployees({ all: true }), fetchOffices({ summary: true })])
      .then(async ([res, offices]) => {
        if (!mounted) return;
        const rawList = res.data || [];
        const scope = await resolveHrAssignedOffices(user, offices as any);
        if (!mounted) return;

        const scoped = (user?.appRole === 'HR' || user?.appRole === 'MANAGER') && scope.isScoped;
        setIsHrScoped(scoped);
        setJurisdictionLabel(scoped ? scope.jurisdictionLabel : '');

        const list = scoped
          ? filterEmployeesForViewerScope(rawList, scope)
          : rawList;
        setEmployees(list);
        if (list.length > 0 && (!selectedEmpCode || !list.some((e) => e.employeeCode === selectedEmpCode))) {
          setSelectedEmpCode(list[0].employeeCode);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [loadPoliciesAndHolidays, selectedEmpCode, user]);

  const scopedEmployeeIds = useMemo(
    () => new Set(employees.flatMap((e) => [e.employeeCode, e.id].filter(Boolean))),
    [employees],
  );

  const visibleCalendarLeaves = useMemo(
    () =>
      isHrScoped
        ? calendarLeaves.filter((lv) => scopedEmployeeIds.has(lv.employeeId))
        : calendarLeaves,
    [calendarLeaves, isHrScoped, scopedEmployeeIds],
  );

  const loadEmployeeBalances = useCallback(async (empCode: string) => {
    if (!empCode) return;
    setLoadingBal(true);
    try {
      const res = await fetchLeaveBalances(empCode);
      setBalances(res.balances || []);
      setBalanceYear(res.year ?? res.balances?.[0]?.year ?? null);
      setCompOffSummary(res.compOffSummary || null);
    } catch {
      setError('Could not load employee leave balances.');
    } finally {
      setLoadingBal(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'balances' && selectedEmpCode) {
      void loadEmployeeBalances(selectedEmpCode);
    }
  }, [tab, selectedEmpCode, loadEmployeeBalances]);

  const effectiveTab = !isAdmin && tab === 'settlement' ? 'calendar' : tab;

  const handleSavePolicy = async () => {
    if (!editingPolicy) return;
    try {
      await updateLeavePolicy(editingPolicy.leaveType, {
        displayName: editingPolicy.displayName,
        description: editingPolicy.description,
        annualQuotaDays: editingPolicy.annualQuotaDays,
        allowHalfDay: editingPolicy.allowHalfDay,
        minAdvanceNoticeDays: editingPolicy.minAdvanceNoticeDays,
        maxConsecutiveDays: editingPolicy.maxConsecutiveDays,
        excludeWeekends: editingPolicy.excludeWeekends,
        excludeHolidays: editingPolicy.excludeHolidays,
        compOffExpiryDays: editingPolicy.compOffExpiryDays,
        isActive: editingPolicy.isActive,
      });
      setFeedback(`Updated policy for ${editingPolicy.displayName}.`);
      setEditingPolicy(null);
      await loadPoliciesAndHolidays();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to update leave policy.');
    }
  };

  const handleAddHoliday = async () => {
    if (!holidayDate || !holidayName.trim()) return;
    try {
      await saveHoliday({ date: holidayDate, name: holidayName.trim() });
      setHolidayDate('');
      setHolidayName('');
      setFeedback('Public holiday saved.');
      await Promise.all([loadPoliciesAndHolidays(), loadCalendar()]);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to save holiday.');
    }
  };

  const handleSaveQuota = async () => {
    if (!adjusting || !selectedEmpCode) return;
    const num = parseFloat(adjustQuota);
    if (isNaN(num) || num < 0) return;
    try {
      await adjustLeaveBalance({
        employeeId: selectedEmpCode,
        year: adjusting.year,
        leaveType: adjusting.leaveType,
        allocatedDays: num,
      });
      setFeedback(`Updated ${adjusting.displayName} quota for ${selectedEmpCode} to ${num} days.`);
      setAdjusting(null);
      await loadEmployeeBalances(selectedEmpCode);
    } catch {
      setError('Failed to adjust employee quota.');
    }
  };

  return (
    <DashboardLayout
      title="Leave & Comp-Off Management"
      subtitle="Team leave calendar, employee leave & Comp-Off balances, leave policies, and public holidays"
    >
      <Tabs
        value={effectiveTab}
        onChange={(_, val) => setTab(val)}
        variant="scrollable"
        scrollButtons="auto"
        allowScrollButtonsMobile
        sx={{ mb: 3, borderBottom: 1, borderColor: 'divider', maxWidth: '100%' }}
      >
        <Tab value="calendar" label="Team Leave Calendar" sx={{ textTransform: 'none', fontWeight: 700 }} />
        <Tab value="balances" label="Employee Balances & Wallet" sx={{ textTransform: 'none', fontWeight: 700 }} />
        <Tab value="policies" label="Leave Policies & Holidays" sx={{ textTransform: 'none', fontWeight: 700 }} />
        {isAdmin && (
          <Tab
            value="settlement"
            label="Leave Year & Settlement Policy"
            sx={{ textTransform: 'none', fontWeight: 700 }}
          />
        )}
      </Tabs>

      {isHrScoped && jurisdictionLabel && (
        <Alert severity="info" sx={{ mb: 2.5 }}>
          Scoped to: <strong>{jurisdictionLabel}</strong>. Leave policies & public holidays are read-only.
        </Alert>
      )}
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

      {/* TAB 1: TEAM LEAVE CALENDAR */}
      {effectiveTab === 'calendar' && (
        <Card variant="outlined" sx={{ borderRadius: 3 }}>
          <CardContent sx={{ p: 3 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 2, mb: 2.5 }}>
              <Box>
                <Typography variant="h6" sx={{ fontWeight: 700 }}>
                  Monthly Leave & Holiday Schedule
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Approved and pending leaves overlapping the selected month
                </Typography>
              </Box>
              <TextField
                type="month"
                size="small"
                value={monthStr}
                onChange={(e) => setMonthStr(e.target.value)}
              />
            </Box>

            {calendarHolidays.length > 0 && (
              <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', mb: 2 }}>
                {calendarHolidays.map((h) => (
                  <Chip
                    key={h.id}
                    size="small"
                    color="secondary"
                    variant="outlined"
                    label={`Holiday: ${String(h.date).slice(0, 10)} — ${h.name}`}
                  />
                ))}
              </Stack>
            )}

            {loadingCal ? (
              <Box sx={{ py: 5, display: 'flex', justifyContent: 'center' }}>
                <CircularProgress />
              </Box>
            ) : visibleCalendarLeaves.length === 0 ? (
              <Paper variant="outlined" sx={{ p: 4, textAlign: 'center', borderRadius: 2 }}>
                <Typography variant="body2" color="text.secondary">
                  No scheduled leaves for {monthStr}.
                </Typography>
              </Paper>
            ) : isMobile ? (
              <Stack spacing={1.5}>
                {visibleCalendarLeaves.map((lv) => (
                  <Paper key={lv.id} variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1, mb: 0.75 }}>
                      <Box>
                        <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                          {String(lv.metadata?.employeeName || lv.employeeId)}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                          {lv.employeeId}
                        </Typography>
                      </Box>
                      <Chip
                        size="small"
                        label={lv.status}
                        color={lv.status === 'APPROVED' ? 'success' : 'warning'}
                      />
                    </Box>
                    <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', mb: 0.75 }}>
                      <Chip
                        size="small"
                        label={lv.leaveType === 'COMP_OFF' ? 'Comp-Off' : lv.leaveType}
                        color={lv.leaveType === 'COMP_OFF' ? 'info' : 'default'}
                      />
                      <Chip size="small" variant="outlined" label={`${lv.totalDays} day(s)`} />
                    </Stack>
                    <Typography variant="caption" sx={{ display: 'block', fontWeight: 600 }}>
                      {String(lv.startDate).slice(0, 10)} → {String(lv.endDate).slice(0, 10)}
                    </Typography>
                    {lv.reason && (
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                        {lv.reason}
                      </Typography>
                    )}
                  </Paper>
                ))}
              </Stack>
            ) : (
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 700 }}>Employee</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Leave Type</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Dates</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>Days</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Status</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Reason</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {visibleCalendarLeaves.map((lv) => (
                      <TableRow key={lv.id} hover>
                        <TableCell>
                          <Typography variant="body2" sx={{ fontWeight: 700 }}>
                            {String(lv.metadata?.employeeName || lv.employeeId)}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                            {lv.employeeId}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            label={lv.leaveType === 'COMP_OFF' ? 'Comp-Off' : lv.leaveType}
                            color={lv.leaveType === 'COMP_OFF' ? 'info' : 'default'}
                          />
                        </TableCell>
                        <TableCell>
                          {String(lv.startDate).slice(0, 10)} → {String(lv.endDate).slice(0, 10)}
                        </TableCell>
                        <TableCell align="right" sx={{ fontWeight: 700 }}>
                          {lv.totalDays}
                        </TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            label={lv.status}
                            color={lv.status === 'APPROVED' ? 'success' : 'warning'}
                          />
                        </TableCell>
                        <TableCell sx={{ maxWidth: 260 }}>
                          <Typography variant="caption" noWrap sx={{ display: 'block' }}>
                            {lv.reason}
                          </Typography>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 2: EMPLOYEE BALANCES & COMP-OFF WALLET */}
      {effectiveTab === 'balances' && (
        <Box>
          <Card variant="outlined" sx={{ p: 2.5, mb: 3, borderRadius: 2.5 }}>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 2 }}>
              <FormControl size="small" sx={{ minWidth: { xs: '100%', sm: 340 } }}>
                <InputLabel>Select Employee</InputLabel>
                <Select
                  label="Select Employee"
                  value={selectedEmpCode}
                  onChange={(e) => setSelectedEmpCode(e.target.value)}
                >
                  {employees.map((e) => (
                    <MenuItem key={e.id} value={e.employeeCode}>
                      {e.firstName} {e.lastName} ({e.employeeCode})
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              {balanceYear !== null && (
                <Chip
                  size="small"
                  color="primary"
                  variant="outlined"
                  label={`Active Leave Year: ${balanceYear}`}
                  sx={{ fontWeight: 700 }}
                />
              )}
            </Box>
          </Card>

          {loadingBal ? (
            <Box sx={{ py: 5, display: 'flex', justifyContent: 'center' }}>
              <CircularProgress />
            </Box>
          ) : (
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(3, 1fr)' },
                gap: 2.5,
              }}
            >
              {balances.map((b) => (
                <Card key={b.leaveType} variant="outlined" sx={{ borderRadius: 2.5 }}>
                  <CardContent>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                      <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                        {b.displayName}
                      </Typography>
                      {isAdmin && b.leaveType !== 'COMP_OFF' && b.leaveType !== 'UNPAID' && (
                        <IconButton
                          size="small"
                          onClick={() => {
                            setAdjusting(b);
                            setAdjustQuota(String(b.allocatedDays));
                          }}
                          title="Adjust annual quota"
                        >
                          <EditIcon fontSize="small" />
                        </IconButton>
                      )}
                    </Box>

                    <Typography variant="h4" color="primary.main" sx={{ fontWeight: 800, mb: 0.5 }}>
                      {b.availableDays === null ? 'Unlimited' : `${b.availableDays}d`}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {b.leaveType === 'COMP_OFF' && compOffSummary
                        ? `Earned: ${compOffSummary.totalEarned}d • Remaining Credits: ${compOffSummary.remainingCredits}d • Pending: ${compOffSummary.pendingLeaveDays}d`
                        : b.carriedForwardDays && b.carriedForwardDays > 0
                        ? `Allocated: ${b.allocatedDays}d (New: ${b.newlyAllocatedDays ?? 0}d + Carried: ${b.carriedForwardDays}d) • Used: ${b.usedDays}d • Pending: ${b.pendingDays}d`
                        : `Allocated: ${b.allocatedDays}d • Used: ${b.usedDays}d • Pending: ${b.pendingDays}d`}
                    </Typography>
                  </CardContent>
                </Card>
              ))}
            </Box>
          )}
        </Box>
      )}

      {/* TAB 3: LEAVE POLICIES & PUBLIC HOLIDAYS */}
      {effectiveTab === 'policies' && (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '2fr 1fr' }, gap: 3 }}>
          <Card variant="outlined" sx={{ borderRadius: 3 }}>
            <CardContent sx={{ p: 3 }}>
              <Typography variant="h6" sx={{ fontWeight: 700, mb: 2 }}>
                Leave Policy Rules
              </Typography>
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 700 }}>Leave Type</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>Annual Quota</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Half-Day</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Skip Weekends/Holidays</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Status</TableCell>
                      {isAdmin && <TableCell align="right" sx={{ fontWeight: 700 }}>Edit</TableCell>}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {policies.map((p) => (
                      <TableRow key={p.id} hover>
                        <TableCell>
                          <Typography variant="body2" sx={{ fontWeight: 700 }}>{p.displayName}</Typography>
                          <Typography variant="caption" color="text.secondary">{p.leaveType}</Typography>
                        </TableCell>
                        <TableCell align="right">
                          {p.leaveType === 'COMP_OFF'
                            ? 'Earned Credits'
                            : p.annualQuotaDays === null
                            ? 'Unlimited'
                            : `${p.annualQuotaDays}d`}
                        </TableCell>
                        <TableCell>{p.allowHalfDay ? 'Allowed' : 'Full-day only'}</TableCell>
                        <TableCell>
                          {p.excludeWeekends ? 'Weekends ' : ''}
                          {p.excludeHolidays ? '• Holidays' : ''}
                        </TableCell>
                        <TableCell>
                          <Chip size="small" label={p.isActive ? 'Active' : 'Disabled'} color={p.isActive ? 'success' : 'default'} />
                        </TableCell>
                        {isAdmin && (
                          <TableCell align="right">
                            <IconButton size="small" onClick={() => setEditingPolicy({ ...p })}>
                              <EditIcon fontSize="small" />
                            </IconButton>
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </CardContent>
          </Card>

          <Card variant="outlined" sx={{ borderRadius: 3 }}>
            <CardContent sx={{ p: 3 }}>
              <Typography variant="h6" sx={{ fontWeight: 700, mb: 2 }}>
                Public Holidays
              </Typography>

              {isAdmin && (
                <Stack spacing={1.5} sx={{ mb: 2.5 }}>
                  <TextField
                    type="date"
                    size="small"
                    label="Holiday Date"
                    value={holidayDate}
                    onChange={(e) => setHolidayDate(e.target.value)}
                    slotProps={{ inputLabel: { shrink: true } }}
                  />
                  <TextField
                    size="small"
                    label="Holiday Name"
                    placeholder="e.g. Republic Day"
                    value={holidayName}
                    onChange={(e) => setHolidayName(e.target.value)}
                  />
                  <Button
                    variant="contained"
                    startIcon={<AddIcon />}
                    onClick={() => void handleAddHoliday()}
                    disabled={!holidayDate || !holidayName.trim()}
                  >
                    Add Public Holiday
                  </Button>
                </Stack>
              )}

              <Stack spacing={1}>
                {holidays.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    No public holidays configured yet.
                  </Typography>
                ) : (
                  holidays.map((h) => (
                    <Paper
                      key={h.id}
                      variant="outlined"
                      sx={{ p: 1.25, borderRadius: 2, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
                    >
                      <Box>
                        <Typography variant="body2" sx={{ fontWeight: 700 }}>{h.name}</Typography>
                        <Typography variant="caption" color="text.secondary">{String(h.date).slice(0, 10)}</Typography>
                      </Box>
                      {isAdmin && (
                        <IconButton
                          size="small"
                          color="error"
                          onClick={async () => {
                            await deleteHoliday(h.id);
                            await Promise.all([loadPoliciesAndHolidays(), loadCalendar()]);
                          }}
                        >
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      )}
                    </Paper>
                  ))
                )}
              </Stack>
            </CardContent>
          </Card>
        </Box>
      )}

      {/* TAB 4: LEAVE YEAR & SETTLEMENT POLICY (ADMIN ONLY) */}
      {isAdmin && effectiveTab === 'settlement' && (
        <LeaveYearSettlementSection
          employees={employees}
          adminName={user?.fullName || user?.username || 'Administrator'}
          onFeedback={(msg) => setFeedback(msg)}
          onError={(msg) => setError(msg)}
        />
      )}

      {/* Policy Edit Dialog */}
      <Dialog
        open={Boolean(editingPolicy)}
        onClose={() => setEditingPolicy(null)}
        maxWidth="xs"
        fullWidth
        fullScreen={isMobile}
      >
        <DialogTitle sx={{ fontWeight: 800 }}>Edit {editingPolicy?.displayName}</DialogTitle>
        <DialogContent>
          {editingPolicy && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField
                label="Display Name"
                size="small"
                value={editingPolicy.displayName}
                onChange={(e) => setEditingPolicy({ ...editingPolicy, displayName: e.target.value })}
              />
              {editingPolicy.leaveType !== 'COMP_OFF' && editingPolicy.leaveType !== 'UNPAID' && (
                <TextField
                  label="Annual Quota (Days)"
                  type="number"
                  size="small"
                  value={editingPolicy.annualQuotaDays ?? 0}
                  onChange={(e) =>
                    setEditingPolicy({ ...editingPolicy, annualQuotaDays: Number(e.target.value) })
                  }
                />
              )}
              <TextField
                label="Min Advance Notice (Days)"
                type="number"
                size="small"
                value={editingPolicy.minAdvanceNoticeDays}
                onChange={(e) =>
                  setEditingPolicy({ ...editingPolicy, minAdvanceNoticeDays: Number(e.target.value) })
                }
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={editingPolicy.allowHalfDay}
                    onChange={(e) => setEditingPolicy({ ...editingPolicy, allowHalfDay: e.target.checked })}
                  />
                }
                label="Allow Half-Day Leave"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={editingPolicy.excludeWeekends}
                    onChange={(e) => setEditingPolicy({ ...editingPolicy, excludeWeekends: e.target.checked })}
                  />
                }
                label="Exclude Weekends from Deduction"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={editingPolicy.excludeHolidays}
                    onChange={(e) => setEditingPolicy({ ...editingPolicy, excludeHolidays: e.target.checked })}
                  />
                }
                label="Exclude Public Holidays"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={editingPolicy.isActive}
                    onChange={(e) => setEditingPolicy({ ...editingPolicy, isActive: e.target.checked })}
                  />
                }
                label="Policy Active"
              />
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setEditingPolicy(null)}>Cancel</Button>
          <Button variant="contained" onClick={() => void handleSavePolicy()}>Save</Button>
        </DialogActions>
      </Dialog>

      {/* Quota Adjustment Dialog */}
      <Dialog
        open={Boolean(adjusting)}
        onClose={() => setAdjusting(null)}
        maxWidth="xs"
        fullWidth
        fullScreen={isMobile}
      >
        <DialogTitle sx={{ fontWeight: 800 }}>Adjust Annual Quota</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {selectedEmpCode} — {adjusting?.displayName} ({adjusting?.year})
          </Typography>
          <TextField
            fullWidth
            type="number"
            label="Allocated Days"
            value={adjustQuota}
            onChange={(e) => setAdjustQuota(e.target.value)}
          />
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setAdjusting(null)}>Cancel</Button>
          <Button variant="contained" onClick={() => void handleSaveQuota()}>Save Quota</Button>
        </DialogActions>
      </Dialog>
    </DashboardLayout>
  );
}

