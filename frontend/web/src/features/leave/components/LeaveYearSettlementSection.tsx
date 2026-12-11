import { useCallback, useEffect, useMemo, useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Checkbox from '@mui/material/Checkbox';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Divider from '@mui/material/Divider';
import FormControl from '@mui/material/FormControl';
import FormControlLabel from '@mui/material/FormControlLabel';
import InputLabel from '@mui/material/InputLabel';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Radio from '@mui/material/Radio';
import Select from '@mui/material/Select';
import Stack from '@mui/material/Stack';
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
import AutorenewIcon from '@mui/icons-material/Autorenew';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import DownloadIcon from '@mui/icons-material/Download';
import EditIcon from '@mui/icons-material/Edit';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import PaidIcon from '@mui/icons-material/Paid';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PreviewIcon from '@mui/icons-material/Preview';
import SaveIcon from '@mui/icons-material/Save';
import TrendingFlatIcon from '@mui/icons-material/TrendingFlat';
import type { Employee } from '../../../types/employee';
import { downloadCsv } from '../../attendance/utils/csvExport';
import {
  executeYearEndSettlement,
  fetchEmployeeEncashmentRates,
  fetchLeaveConfigAuditLogs,
  fetchLeaveYearConfig,
  fetchYearEndRuns,
  fetchYearEndTransactions,
  previewYearEndSettlement,
  saveEmployeeEncashmentRate,
  saveLeaveYearConfig,
  updateEncashmentPaymentStatus,
} from '../services/leaveService';
import type {
  EmployeeEncashmentRateItem,
  EncashmentFormulaType,
  EncashmentPaymentStatus,
  LeaveSettlementPolicyType,
  LeaveYearConfigAuditItem,
  LeaveYearConfigItem,
  LeaveYearEndRunItem,
  LeaveYearEndTransactionItem,
  SettlementPreviewResponse,
} from '../types/leave';

interface Props {
  employees: Employee[];
  adminName: string;
  onFeedback: (message: string) => void;
  onError: (message: string) => void;
}

const POLICY_CARDS: Array<{
  type: LeaveSettlementPolicyType;
  title: string;
  badge: string;
  explanation: string;
  handling: string[];
}> = [
  {
    type: 'RESET_LAPSE',
    title: 'Year-End Reset (Lapse)',
    badge: 'Policy 1',
    explanation:
      'All eligible remaining leave balances expire automatically at the end of the company leave year.',
    handling: [
      'Unused eligible leaves do not carry forward.',
      'Employees begin the next leave year with fresh allocations.',
      'Expired balances are logged in settlement history for audit.',
    ],
  },
  {
    type: 'CARRY_FORWARD',
    title: 'Year-End Carry Forward',
    badge: 'Policy 2',
    explanation:
      'Eligible unused leave balances automatically carry forward and add onto the next year allocation.',
    handling: [
      'Next year balance = Carried Forward + New Allocation.',
      'Newly allocated and carried-forward days are tracked separately.',
      'Protected against duplicate carry-forward runs.',
    ],
  },
  {
    type: 'ENCASHMENT',
    title: 'Year-End Encashment',
    badge: 'Policy 3',
    explanation:
      'Eligible unused leave balances are settled monetarily using your configured calculation rules.',
    handling: [
      'Generates employee-wise encashment payout records.',
      'Uses admin-configured rate or salary divisor (never hardcoded).',
      'Tracks payroll approval & payment status per employee.',
    ],
  },
];

function policyLabel(type: LeaveSettlementPolicyType): string {
  switch (type) {
    case 'RESET_LAPSE':
      return 'Year-End Reset (Lapse)';
    case 'CARRY_FORWARD':
      return 'Year-End Carry Forward';
    case 'ENCASHMENT':
      return 'Year-End Encashment';
  }
}

function getErrorMessage(err: unknown, fallback: string): string {
  const maybeErr = err as { response?: { data?: { message?: string | string[] } }; message?: string };
  const msg = maybeErr?.response?.data?.message;
  if (Array.isArray(msg)) return msg.join(', ');
  if (typeof msg === 'string' && msg.trim()) return msg;
  if (typeof maybeErr?.message === 'string' && maybeErr.message.trim()) return maybeErr.message;
  return fallback;
}

const MONTHS = [
  { value: 1, label: 'January', short: 'Jan', maxDays: 31 },
  { value: 2, label: 'February', short: 'Feb', maxDays: 29 },
  { value: 3, label: 'March', short: 'Mar', maxDays: 31 },
  { value: 4, label: 'April', short: 'Apr', maxDays: 30 },
  { value: 5, label: 'May', short: 'May', maxDays: 31 },
  { value: 6, label: 'June', short: 'Jun', maxDays: 30 },
  { value: 7, label: 'July', short: 'Jul', maxDays: 31 },
  { value: 8, label: 'August', short: 'Aug', maxDays: 31 },
  { value: 9, label: 'September', short: 'Sep', maxDays: 30 },
  { value: 10, label: 'October', short: 'Oct', maxDays: 31 },
  { value: 11, label: 'November', short: 'Nov', maxDays: 30 },
  { value: 12, label: 'December', short: 'Dec', maxDays: 31 },
] as const;

function maxDaysForMonth(month: number): number {
  return MONTHS.find((m) => m.value === month)?.maxDays ?? 31;
}

function monthName(month: number): string {
  return MONTHS.find((m) => m.value === month)?.label ?? String(month);
}

function formatMonthDayPeriod(
  startMonth: number,
  startDay: number,
  endMonth: number,
  endDay: number,
): string {
  return `${monthName(startMonth)} ${startDay} – ${monthName(endMonth)} ${endDay}`;
}

function clampDateIso(year: number, month: number, day: number): string {
  const maxInYear = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(day, maxInYear)).padStart(2, '0')}`;
}

function computeMonthDayPreview(
  startMonth: number,
  startDay: number,
  endMonth: number,
  endDay: number,
  startYear: number,
): {
  valid: boolean;
  error?: string;
  start: string;
  end: string;
  label: string;
  nextStart: string;
  nextEnd: string;
  nextLabel: string;
} {
  if (startMonth === endMonth && startDay === endDay) {
    return {
      valid: false,
      error: 'Start date and end date cannot be the same month and day.',
      start: '—',
      end: '—',
      label: '—',
      nextStart: '—',
      nextEnd: '—',
      nextLabel: '—',
    };
  }
  if (!Number.isFinite(startYear) || startYear < 2020 || startYear > 2100) {
    return {
      valid: false,
      error: 'Starting year must be between 2020 and 2100.',
      start: '—',
      end: '—',
      label: '—',
      nextStart: '—',
      nextEnd: '—',
      nextLabel: '—',
    };
  }
  const y = Math.trunc(startYear);
  const crossesYear = endMonth < startMonth || (endMonth === startMonth && endDay < startDay);
  const endYear = crossesYear ? y + 1 : y;
  const start = clampDateIso(y, startMonth, startDay);
  const end = clampDateIso(endYear, endMonth, endDay);
  const label = y === endYear ? `${y}` : `${y}–${endYear}`;

  const nextStartYear = y + 1;
  const nextEndYear = crossesYear ? nextStartYear + 1 : nextStartYear;
  const nextStart = clampDateIso(nextStartYear, startMonth, startDay);
  const nextEnd = clampDateIso(nextEndYear, endMonth, endDay);
  const nextLabel = nextStartYear === nextEndYear ? `${nextStartYear}` : `${nextStartYear}–${nextEndYear}`;

  return { valid: true, start, end, label, nextStart, nextEnd, nextLabel };
}

export function LeaveYearSettlementSection({
  employees,
  adminName,
  onFeedback,
  onError,
}: Props) {
  const [config, setConfig] = useState<LeaveYearConfigItem | null>(null);
  const [runs, setRuns] = useState<LeaveYearEndRunItem[]>([]);
  const [transactions, setTransactions] = useState<LeaveYearEndTransactionItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<LeaveYearConfigAuditItem[]>([]);
  const [empRates, setEmpRates] = useState<EmployeeEncashmentRateItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Leave Year edit state
  const [isEditingYear, setIsEditingYear] = useState(false);
  const [draftStartMonth, setDraftStartMonth] = useState<number>(1);
  const [draftStartDay, setDraftStartDay] = useState<number>(1);
  const [draftEndMonth, setDraftEndMonth] = useState<number>(12);
  const [draftEndDay, setDraftEndDay] = useState<number>(31);
  const [draftRefYear, setDraftRefYear] = useState<number>(new Date().getUTCFullYear());

  // Policy & Encashment draft state
  const [draftPolicy, setDraftPolicy] = useState<LeaveSettlementPolicyType>('RESET_LAPSE');
  const [draftFormulaType, setDraftFormulaType] = useState<EncashmentFormulaType>('FIXED_DAILY_RATE');
  const [draftDailyRate, setDraftDailyRate] = useState<string>('');
  const [draftMonthlySalary, setDraftMonthlySalary] = useState<string>('');
  const [draftSalaryDivisor, setDraftSalaryDivisor] = useState<string>('');
  const [draftMultiplier, setDraftMultiplier] = useState<string>('1');
  const [draftCurrency, setDraftCurrency] = useState<string>('INR');
  const [changeReason, setChangeReason] = useState('');

  // Confirmation modal state
  const [confirmSaveKind, setConfirmSaveKind] = useState<'YEAR' | 'POLICY' | null>(null);

  // Employee Encashment Rate modal
  const [ratesDialogOpen, setRatesDialogOpen] = useState(false);
  const [rateEmployeeId, setRateEmployeeId] = useState('');
  const [rateMonthlySalary, setRateMonthlySalary] = useState('');
  const [rateDailyOverride, setRateDailyOverride] = useState('');

  // Preview & Year-End Run dialogs
  const [previewData, setPreviewData] = useState<SettlementPreviewResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [runDialogOpen, setRunDialogOpen] = useState(false);
  const [confirmEarlyClose, setConfirmEarlyClose] = useState(false);
  const [runningSettlement, setRunningSettlement] = useState(false);

  // History sub-tabs & filters
  const [historyTab, setHistoryTab] = useState<'runs' | 'transactions' | 'audit'>('runs');
  const [txYearFilter, setTxYearFilter] = useState<string>('ALL');
  const [txTypeFilter, setTxTypeFilter] = useState<string>('ALL');

  // Payment status modal
  const [editingPaymentTx, setEditingPaymentTx] = useState<LeaveYearEndTransactionItem | null>(null);
  const [paymentStatusDraft, setPaymentStatusDraft] = useState<EncashmentPaymentStatus>('PAID');
  const [paymentRefDraft, setPaymentRefDraft] = useState('');

  const syncDraftsFromConfig = useCallback((cfg: LeaveYearConfigItem) => {
    setDraftStartMonth(cfg.startMonth || 1);
    setDraftStartDay(cfg.startDay || 1);
    setDraftEndMonth(cfg.endMonth || 12);
    setDraftEndDay(cfg.endDay || 31);
    setDraftRefYear(cfg.currentLeaveYear);
    setDraftPolicy(cfg.settlementPolicy);
    setDraftFormulaType(cfg.encashmentFormulaType || 'FIXED_DAILY_RATE');
    setDraftDailyRate(cfg.encashmentDailyRate != null ? String(cfg.encashmentDailyRate) : '');
    setDraftMonthlySalary(cfg.encashmentMonthlySalary != null ? String(cfg.encashmentMonthlySalary) : '');
    setDraftSalaryDivisor(cfg.encashmentSalaryDivisor != null ? String(cfg.encashmentSalaryDivisor) : '');
    setDraftMultiplier(cfg.encashmentMultiplier != null ? String(cfg.encashmentMultiplier) : '1');
    setDraftCurrency(cfg.encashmentCurrency || 'INR');
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const active = await fetchLeaveYearConfig();
      setConfig(active);
      syncDraftsFromConfig(active);
      const [runsRes, txRes, auditRes, ratesRes] = await Promise.all([
        fetchYearEndRuns(active.companyId),
        fetchYearEndTransactions({ companyId: active.companyId }),
        fetchLeaveConfigAuditLogs(active.companyId),
        fetchEmployeeEncashmentRates(active.companyId),
      ]);
      setRuns(runsRes);
      setTransactions(txRes);
      setAuditLogs(auditRes);
      setEmpRates(ratesRes);
    } catch (err: unknown) {
      onError(
        getErrorMessage(err, 'Could not load Leave Year & Settlement Policy configuration.'),
      );
    } finally {
      setLoading(false);
    }
  }, [onError, syncDraftsFromConfig]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadAll();
    });
    return () => {
      active = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const draftPreview = useMemo(
    () =>
      computeMonthDayPreview(
        draftStartMonth,
        draftStartDay,
        draftEndMonth,
        draftEndDay,
        draftRefYear,
      ),
    [draftStartMonth, draftStartDay, draftEndMonth, draftEndDay, draftRefYear],
  );

  const policyHasChanges = useMemo(() => {
    if (!config) return false;
    if (draftPolicy !== config.settlementPolicy) return true;
    if (draftPolicy === 'ENCASHMENT') {
      if ((config.encashmentFormulaType || 'FIXED_DAILY_RATE') !== draftFormulaType) return true;
      if (String(config.encashmentDailyRate ?? '') !== draftDailyRate) return true;
      if (String(config.encashmentMonthlySalary ?? '') !== draftMonthlySalary) return true;
      if (String(config.encashmentSalaryDivisor ?? '') !== draftSalaryDivisor) return true;
      if (String(config.encashmentMultiplier ?? 1) !== draftMultiplier) return true;
      if ((config.encashmentCurrency || 'INR') !== draftCurrency) return true;
    }
    return false;
  }, [
    config,
    draftCurrency,
    draftDailyRate,
    draftFormulaType,
    draftMonthlySalary,
    draftMultiplier,
    draftPolicy,
    draftSalaryDivisor,
  ]);

  const validatePolicyBeforeConfirm = () => {
    if (draftPolicy === 'ENCASHMENT') {
      if (draftFormulaType === 'FIXED_DAILY_RATE') {
        const rate = parseFloat(draftDailyRate);
        if (isNaN(rate) || rate <= 0) {
          onError('Enter a valid Daily Encashment Rate (> 0) before saving Year-End Encashment.');
          return false;
        }
      } else {
        const div = parseFloat(draftSalaryDivisor);
        if (isNaN(div) || div <= 0) {
          onError('Enter a valid Salary Divisor (> 0) before saving Year-End Encashment.');
          return false;
        }
        if (draftMonthlySalary.trim() !== '') {
          const sal = parseFloat(draftMonthlySalary);
          if (isNaN(sal) || sal <= 0) {
            onError('Org Default Monthly Salary must be greater than 0 when provided (or leave blank to use employee overrides).');
            return false;
          }
        }
      }
      const mult = draftMultiplier.trim() === '' ? 1 : parseFloat(draftMultiplier);
      if (isNaN(mult) || mult < 0.01 || mult > 10) {
        onError('Encashment Multiplier must be between 0.01 and 10.');
        return false;
      }
    }
    return true;
  };

  const handleConfirmedSave = async () => {
    if (!config || !confirmSaveKind) return;
    setSaving(true);
    try {
      if (confirmSaveKind === 'YEAR') {
        if (!draftPreview.valid) {
          onError(draftPreview.error || 'Invalid financial year dates.');
          setSaving(false);
          return;
        }
        const saved = await saveLeaveYearConfig({
          companyId: config.companyId,
          startMonth: draftStartMonth,
          startDay: draftStartDay,
          endMonth: draftEndMonth,
          endDay: draftEndDay,
          referenceYear: draftRefYear,
          changeReason: changeReason.trim() || 'Updated leave year configuration',
          updatedByName: adminName,
        });
        setConfig(saved);
        syncDraftsFromConfig(saved);
        setIsEditingYear(false);
        onFeedback(`Leave year configuration updated (${saved.currentLeaveYearLabel}).`);
      } else {
        const saved = await saveLeaveYearConfig({
          companyId: config.companyId,
          settlementPolicy: draftPolicy,
          encashmentFormulaType: draftPolicy === 'ENCASHMENT' ? draftFormulaType : config.encashmentFormulaType,
          encashmentDailyRate:
            draftPolicy === 'ENCASHMENT' && draftFormulaType === 'FIXED_DAILY_RATE'
              ? parseFloat(draftDailyRate)
              : config.encashmentDailyRate,
          encashmentMonthlySalary:
            draftPolicy === 'ENCASHMENT' && draftFormulaType === 'SALARY_DIVISOR'
              ? draftMonthlySalary.trim() !== ''
                ? parseFloat(draftMonthlySalary)
                : null
              : config.encashmentMonthlySalary,
          encashmentSalaryDivisor:
            draftPolicy === 'ENCASHMENT' && draftFormulaType === 'SALARY_DIVISOR'
              ? parseFloat(draftSalaryDivisor)
              : config.encashmentSalaryDivisor,
          encashmentMultiplier: draftMultiplier.trim() !== '' ? parseFloat(draftMultiplier) : 1,
          encashmentCurrency: draftCurrency.trim().toUpperCase() || 'INR',
          changeReason: changeReason.trim() || `Selected ${policyLabel(draftPolicy)}`,
          updatedByName: adminName,
        });
        setConfig(saved);
        syncDraftsFromConfig(saved);
        onFeedback(`Active settlement policy saved: ${policyLabel(saved.settlementPolicy)}.`);
      }
      setChangeReason('');
      setConfirmSaveKind(null);
      await loadAll();
    } catch (err: unknown) {
      onError(getErrorMessage(err, 'Failed to save configuration.'));
    } finally {
      setSaving(false);
    }
  };

  const handleOpenPreview = async () => {
    if (!config) return;
    setLoadingPreview(true);
    try {
      const res = await previewYearEndSettlement(config.companyId);
      setPreviewData(res);
    } catch (err: unknown) {
      onError(getErrorMessage(err, 'Could not generate year-end settlement preview.'));
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleRunSettlement = async (leaveYearKeyOverride?: string) => {
    if (!config) return;
    setRunningSettlement(true);
    try {
      const run = await executeYearEndSettlement({
        companyId: config.companyId,
        leaveYearKey: leaveYearKeyOverride || config.currentLeaveYearKey,
        allowEarlyClose: !config.isCurrentPeriodEnded ? confirmEarlyClose : false,
        triggeredByName: adminName,
      });
      setRunDialogOpen(false);
      setConfirmEarlyClose(false);
      onFeedback(
        `Year-end settlement (${run.leaveYearLabel}) finished with status ${run.status}. Processed: ${run.processedEntries}, Skipped: ${run.skippedEntries}, Failed: ${run.failedEntries}.`,
      );
      await loadAll();
    } catch (err: unknown) {
      onError(getErrorMessage(err, 'Failed to execute year-end settlement.'));
    } finally {
      setRunningSettlement(false);
    }
  };

  const handleSaveEmployeeRate = async () => {
    if (!config || !rateEmployeeId) return;
    try {
      await saveEmployeeEncashmentRate({
        companyId: config.companyId,
        employeeId: rateEmployeeId,
        monthlySalary: rateMonthlySalary ? parseFloat(rateMonthlySalary) : null,
        dailyRateOverride: rateDailyOverride ? parseFloat(rateDailyOverride) : null,
        currency: config.encashmentCurrency,
      });
      setRateEmployeeId('');
      setRateMonthlySalary('');
      setRateDailyOverride('');
      onFeedback('Saved employee encashment rate.');
      const updated = await fetchEmployeeEncashmentRates(config.companyId);
      setEmpRates(updated);
    } catch (err: unknown) {
      onError(getErrorMessage(err, 'Failed to save employee encashment rate.'));
    }
  };

  const handleSavePaymentStatus = async () => {
    if (!editingPaymentTx) return;
    try {
      await updateEncashmentPaymentStatus(editingPaymentTx.id, {
        paymentStatus: paymentStatusDraft,
        paymentReference: paymentRefDraft.trim() || undefined,
      });
      setEditingPaymentTx(null);
      setPaymentRefDraft('');
      onFeedback('Encashment payment status updated.');
      if (config) {
        const txRes = await fetchYearEndTransactions({ companyId: config.companyId });
        setTransactions(txRes);
      }
    } catch (err: unknown) {
      onError(getErrorMessage(err, 'Failed to update payment status.'));
    }
  };

  const distinctTxYears = useMemo(
    () => Array.from(new Set(transactions.map((t) => t.leaveYearKey))),
    [transactions],
  );

  const filteredTransactions = useMemo(
    () =>
      transactions.filter((t) => {
        if (txYearFilter !== 'ALL' && t.leaveYearKey !== txYearFilter) return false;
        if (txTypeFilter !== 'ALL' && t.transactionType !== txTypeFilter) return false;
        return true;
      }),
    [transactions, txTypeFilter, txYearFilter],
  );

  if (loading && !config) {
    return (
      <Box sx={{ py: 6, display: 'flex', justifyContent: 'center' }}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Stack spacing={3}>
      {config && (
        <>
          {/* A. LEAVE YEAR SETTINGS */}
          <Card variant="outlined" sx={{ borderRadius: 3 }}>
            <CardContent sx={{ p: 3 }}>
              <Box
                sx={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 2,
                  mb: 2.5,
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <CalendarMonthIcon color="primary" />
                  <Box>
                    <Typography variant="h6" sx={{ fontWeight: 700 }}>
                      Leave Year Settings
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      Configure the financial year start and end dates for leave tracking and year-end settlement
                    </Typography>
                  </Box>
                </Box>
                <Stack direction="row" spacing={1}>
                  {!isEditingYear ? (
                    <Button
                      variant="outlined"
                      startIcon={<EditIcon />}
                      onClick={() => setIsEditingYear(true)}
                    >
                      Edit
                    </Button>
                  ) : (
                    <>
                      <Button
                        variant="outlined"
                        onClick={() => {
                          syncDraftsFromConfig(config);
                          setIsEditingYear(false);
                        }}
                      >
                        Cancel
                      </Button>
                      <Button
                        variant="contained"
                        startIcon={<SaveIcon />}
                        disabled={!draftPreview.valid}
                        onClick={() => setConfirmSaveKind('YEAR')}
                      >
                        Save Configuration
                      </Button>
                    </>
                  )}
                </Stack>
              </Box>

              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' },
                  gap: 2.5,
                }}
              >
                <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5 }}>
                    Financial Year Start Date
                  </Typography>
                  <Box sx={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1.2fr', gap: 1.25 }}>
                    <FormControl size="small" disabled={!isEditingYear}>
                      <InputLabel>Month</InputLabel>
                      <Select
                        label="Month"
                        value={draftStartMonth}
                        onChange={(e) => {
                          const m = Number(e.target.value);
                          setDraftStartMonth(m);
                          setDraftStartDay((prev) => Math.min(prev, maxDaysForMonth(m)));
                        }}
                      >
                        {MONTHS.map((m) => (
                          <MenuItem key={m.value} value={m.value}>
                            {m.label}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                    <FormControl size="small" disabled={!isEditingYear}>
                      <InputLabel>Day</InputLabel>
                      <Select
                        label="Day"
                        value={draftStartDay}
                        onChange={(e) => setDraftStartDay(Number(e.target.value))}
                      >
                        {Array.from({ length: maxDaysForMonth(draftStartMonth) }, (_, i) => i + 1).map((d) => (
                          <MenuItem key={d} value={d}>
                            {d}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                    <TextField
                      size="small"
                      type="number"
                      label="Year"
                      disabled={!isEditingYear}
                      value={draftRefYear}
                      onChange={(e) => setDraftRefYear(Number(e.target.value))}
                      slotProps={{ htmlInput: { min: 2020, max: 2100 } }}
                    />
                  </Box>
                </Paper>

                <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5 }}>
                    Financial Year End Date
                  </Typography>
                  <Box sx={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 1.25 }}>
                    <FormControl size="small" disabled={!isEditingYear}>
                      <InputLabel>Month</InputLabel>
                      <Select
                        label="Month"
                        value={draftEndMonth}
                        onChange={(e) => {
                          const m = Number(e.target.value);
                          setDraftEndMonth(m);
                          setDraftEndDay((prev) => Math.min(prev, maxDaysForMonth(m)));
                        }}
                      >
                        {MONTHS.map((m) => (
                          <MenuItem key={m.value} value={m.value}>
                            {m.label}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                    <FormControl size="small" disabled={!isEditingYear}>
                      <InputLabel>Day</InputLabel>
                      <Select
                        label="Day"
                        value={draftEndDay}
                        onChange={(e) => setDraftEndDay(Number(e.target.value))}
                      >
                        {Array.from({ length: maxDaysForMonth(draftEndMonth) }, (_, i) => i + 1).map((d) => (
                          <MenuItem key={d} value={d}>
                            {d}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                  </Box>
                </Paper>

                <Paper variant="outlined" sx={{ p: 2, borderRadius: 2, bgcolor: 'background.default' }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
                    Calculated Financial Years
                  </Typography>
                  {draftPreview.valid ? (
                    <Stack spacing={0.75}>
                      <Box>
                        <Typography variant="caption" color="text.secondary">
                          Current Financial Year
                        </Typography>
                        <Typography variant="body2" sx={{ fontWeight: 800 }}>
                          {draftPreview.label}{' '}
                          <Typography component="span" variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                            ({draftPreview.start} → {draftPreview.end})
                          </Typography>
                        </Typography>
                      </Box>
                      <Box>
                        <Typography variant="caption" color="text.secondary">
                          Next Financial Year
                        </Typography>
                        <Typography variant="body2" sx={{ fontWeight: 700 }}>
                          {draftPreview.nextLabel}{' '}
                          <Typography component="span" variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                            ({draftPreview.nextStart} → {draftPreview.nextEnd})
                          </Typography>
                        </Typography>
                      </Box>
                    </Stack>
                  ) : (
                    <Alert severity="error" sx={{ py: 0.5 }}>
                      {draftPreview.error}
                    </Alert>
                  )}
                </Paper>
              </Box>
            </CardContent>
          </Card>

          {/* C. POLICY SUMMARY */}
          <Card
            variant="outlined"
            sx={{
              borderRadius: 3,
              borderColor: 'primary.light',
              bgcolor: 'primary.light',
              backgroundImage: 'none',
            }}
          >
            <CardContent sx={{ p: 3 }}>
              <Box
                sx={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  flexWrap: 'wrap',
                  gap: 2,
                  mb: 2,
                }}
              >
                <Box>
                  <Typography variant="overline" color="primary.dark" sx={{ fontWeight: 800 }}>
                    Active Policy Summary
                  </Typography>
                  <Typography variant="h6" sx={{ fontWeight: 800 }}>
                    {policyLabel(config.settlementPolicy)}
                  </Typography>
                </Box>
                <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
                  <Chip
                    size="small"
                    color="primary"
                    label={formatMonthDayPeriod(
                      config.startMonth,
                      config.startDay,
                      config.endMonth,
                      config.endDay,
                    )}
                    sx={{ fontWeight: 700 }}
                  />
                  <Chip
                    size="small"
                    variant="outlined"
                    label={`Year-End Processing: ${config.yearEndProcessingDate || config.leaveYearEndDate}`}
                    sx={{ bgcolor: 'background.paper', fontWeight: 600 }}
                  />
                </Stack>
              </Box>

              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(5, 1fr)' },
                  gap: 2,
                }}
              >
                <Paper variant="outlined" sx={{ p: 1.75, borderRadius: 2 }}>
                  <Typography variant="caption" color="text.secondary">
                    Current Financial Year
                  </Typography>
                  <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                    {config.currentLeaveYearLabel}
                  </Typography>
                </Paper>
                <Paper variant="outlined" sx={{ p: 1.75, borderRadius: 2 }}>
                  <Typography variant="caption" color="text.secondary">
                    Financial Year Start Date
                  </Typography>
                  <Typography variant="subtitle2" sx={{ fontWeight: 800, fontFamily: 'monospace' }}>
                    {config.leaveYearStartDate}
                  </Typography>
                </Paper>
                <Paper variant="outlined" sx={{ p: 1.75, borderRadius: 2 }}>
                  <Typography variant="caption" color="text.secondary">
                    Financial Year End Date
                  </Typography>
                  <Typography variant="subtitle2" sx={{ fontWeight: 800, fontFamily: 'monospace' }}>
                    {config.leaveYearEndDate}
                  </Typography>
                </Paper>
                <Paper variant="outlined" sx={{ p: 1.75, borderRadius: 2 }}>
                  <Typography variant="caption" color="text.secondary">
                    Next Financial Year
                  </Typography>
                  <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                    {config.nextLeaveYearLabel}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                    {config.nextLeaveYearStartDate} → {config.nextLeaveYearEndDate}
                  </Typography>
                </Paper>
                <Paper variant="outlined" sx={{ p: 1.75, borderRadius: 2 }}>
                  <Typography variant="caption" color="text.secondary">
                    Selected Settlement Policy
                  </Typography>
                  <Typography variant="subtitle2" color="primary.main" sx={{ fontWeight: 800 }}>
                    {policyLabel(config.settlementPolicy)}
                  </Typography>
                  {config.settlementPolicy === 'ENCASHMENT' && (
                    <Typography variant="caption" color="text.secondary">
                      {config.encashmentFormulaType === 'FIXED_DAILY_RATE'
                        ? `${config.encashmentDailyRate ?? 0} ${config.encashmentCurrency}/day`
                        : `Salary ÷ ${config.encashmentSalaryDivisor ?? '—'} (${config.encashmentCurrency})`}
                    </Typography>
                  )}
                </Paper>
              </Box>
            </CardContent>
          </Card>

          {/* B. LEAVE SETTLEMENT POLICY CARDS */}
          <Card variant="outlined" sx={{ borderRadius: 3 }}>
            <CardContent sx={{ p: 3 }}>
              <Box
                sx={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 2,
                  mb: 2.5,
                }}
              >
                <Box>
                  <Typography variant="h6" sx={{ fontWeight: 700 }}>
                    Leave Settlement Policy
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    Select exactly ONE year-end policy for {config.companyName}. Multiple policies cannot be active simultaneously.
                  </Typography>
                </Box>
                <Button
                  variant="contained"
                  startIcon={<SaveIcon />}
                  disabled={!policyHasChanges && draftPolicy === config.settlementPolicy}
                  onClick={() => {
                    if (validatePolicyBeforeConfirm()) {
                      setConfirmSaveKind('POLICY');
                    }
                  }}
                >
                  Save Settlement Policy
                </Button>
              </Box>

              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' },
                  gap: 2.5,
                }}
              >
                {POLICY_CARDS.map((card) => {
                  const selected = draftPolicy === card.type;
                  const isActiveSaved = config.settlementPolicy === card.type;
                  const icon =
                    card.type === 'RESET_LAPSE' ? (
                      <EventBusyIcon color={selected ? 'primary' : 'action'} />
                    ) : card.type === 'CARRY_FORWARD' ? (
                      <TrendingFlatIcon color={selected ? 'primary' : 'action'} />
                    ) : (
                      <PaidIcon color={selected ? 'primary' : 'action'} />
                    );

                  return (
                    <Paper
                      key={card.type}
                      variant="outlined"
                      onClick={() => setDraftPolicy(card.type)}
                      sx={{
                        p: 2.5,
                        borderRadius: 2.5,
                        cursor: 'pointer',
                        borderWidth: selected ? 2 : 1,
                        borderColor: selected ? 'primary.main' : 'divider',
                        bgcolor: selected ? 'primary.light' : 'background.paper',
                        transition: 'all 0.15s ease',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                      }}
                    >
                      <Box>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.25 }}>
                          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                            {icon}
                            <Chip size="small" label={card.badge} variant="outlined" />
                          </Stack>
                          <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
                            {isActiveSaved && (
                              <Chip size="small" color="success" label="Active" sx={{ fontWeight: 700 }} />
                            )}
                            <Radio
                              checked={selected}
                              onChange={() => setDraftPolicy(card.type)}
                              size="small"
                            />
                          </Stack>
                        </Box>

                        <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 0.75 }}>
                          {card.title}
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                          {card.explanation}
                        </Typography>

                        <Divider sx={{ my: 1.25 }} />
                        <Typography variant="caption" sx={{ fontWeight: 700, display: 'block', mb: 0.75 }}>
                          How unused leaves are handled:
                        </Typography>
                        <Stack spacing={0.5}>
                          {card.handling.map((line) => (
                            <Typography key={line} variant="caption" color="text.secondary">
                              • {line}
                            </Typography>
                          ))}
                        </Stack>
                      </Box>

                      <Button
                        fullWidth
                        size="small"
                        variant={selected ? 'contained' : 'outlined'}
                        sx={{ mt: 2 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setDraftPolicy(card.type);
                        }}
                      >
                        {selected ? 'Selected Policy' : 'Select Policy'}
                      </Button>
                    </Paper>
                  );
                })}
              </Box>

              {/* ENCASHMENT CALCULATION RULES PANEL */}
              {draftPolicy === 'ENCASHMENT' && (
                <Paper variant="outlined" sx={{ p: 2.5, mt: 3, borderRadius: 2.5, bgcolor: 'background.default' }}>
                  <Box
                    sx={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: 1.5,
                      mb: 2,
                    }}
                  >
                    <Box>
                      <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                        Leave Encashment Calculation Rules
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        Configure your organization’s encashment formula explicitly (no hardcoded salary divisors).
                      </Typography>
                    </Box>
                    <Button
                      size="small"
                      variant="outlined"
                      onClick={() => setRatesDialogOpen(true)}
                    >
                      Employee Salary / Rate Overrides ({empRates.length})
                    </Button>
                  </Box>

                  <Box
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(4, 1fr)' },
                      gap: 2,
                    }}
                  >
                    <FormControl size="small">
                      <InputLabel>Calculation Method</InputLabel>
                      <Select
                        label="Calculation Method"
                        value={draftFormulaType}
                        onChange={(e) => setDraftFormulaType(e.target.value as EncashmentFormulaType)}
                      >
                        <MenuItem value="FIXED_DAILY_RATE">Fixed Rate Per Leave Day</MenuItem>
                        <MenuItem value="SALARY_DIVISOR">Monthly Salary ÷ Configured Divisor</MenuItem>
                      </Select>
                    </FormControl>

                    {draftFormulaType === 'FIXED_DAILY_RATE' ? (
                      <TextField
                        size="small"
                        type="number"
                        label="Daily Encashment Rate"
                        placeholder="e.g. 1500"
                        value={draftDailyRate}
                        onChange={(e) => setDraftDailyRate(e.target.value)}
                      />
                    ) : (
                      <>
                        <TextField
                          size="small"
                          type="number"
                          label="Default Monthly Salary Base"
                          placeholder="Optional if per-employee rates set"
                          value={draftMonthlySalary}
                          onChange={(e) => setDraftMonthlySalary(e.target.value)}
                        />
                        <TextField
                          size="small"
                          type="number"
                          label="Salary Divisor (Days)"
                          placeholder="e.g. 26 or 30"
                          value={draftSalaryDivisor}
                          onChange={(e) => setDraftSalaryDivisor(e.target.value)}
                        />
                      </>
                    )}

                    <TextField
                      size="small"
                      type="number"
                      label="Rate Multiplier"
                      value={draftMultiplier}
                      onChange={(e) => setDraftMultiplier(e.target.value)}
                    />
                    <TextField
                      size="small"
                      label="Currency"
                      value={draftCurrency}
                      onChange={(e) => setDraftCurrency(e.target.value.toUpperCase())}
                    />
                  </Box>
                </Paper>
              )}
            </CardContent>
          </Card>

          {/* E. YEAR-END PROCESSING & HISTORY */}
          <Card variant="outlined" sx={{ borderRadius: 3 }}>
            <CardContent sx={{ p: 3 }}>
              <Box
                sx={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 2,
                  mb: 2,
                }}
              >
                <Box>
                  <Typography variant="h6" sx={{ fontWeight: 700 }}>
                    Year-End Automated Processing & History
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    Runs automatically at year-end ({config.leaveYearEndDate} in {config.timezone}). Never executes on page open.
                  </Typography>
                </Box>
                <Stack direction="row" spacing={1.25} sx={{ flexWrap: 'wrap' }}>
                  <Button
                    variant="outlined"
                    startIcon={loadingPreview ? <CircularProgress size={16} /> : <PreviewIcon />}
                    disabled={loadingPreview}
                    onClick={() => void handleOpenPreview()}
                  >
                    Preview Year-End Impact
                  </Button>
                  <Button
                    variant="contained"
                    color="primary"
                    startIcon={<PlayArrowIcon />}
                    onClick={() => {
                      setConfirmEarlyClose(false);
                      setRunDialogOpen(true);
                    }}
                  >
                    Run Year-End Settlement
                  </Button>
                </Stack>
              </Box>

              <Tabs
                value={historyTab}
                onChange={(_, v) => setHistoryTab(v)}
                sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}
              >
                <Tab value="runs" label={`Processing Runs (${runs.length})`} sx={{ textTransform: 'none', fontWeight: 700 }} />
                <Tab
                  value="transactions"
                  label={`Employee Settlement Ledger (${transactions.length})`}
                  sx={{ textTransform: 'none', fontWeight: 700 }}
                />
                <Tab
                  value="audit"
                  label={`Config Audit Logs (${auditLogs.length})`}
                  sx={{ textTransform: 'none', fontWeight: 700 }}
                />
              </Tabs>

              {historyTab === 'runs' && (
                runs.length === 0 ? (
                  <Paper variant="outlined" sx={{ p: 4, textAlign: 'center', borderRadius: 2 }}>
                    <Typography variant="body2" color="text.secondary">
                      No year-end processing runs have been executed yet for {config.companyName}.
                    </Typography>
                  </Paper>
                ) : (
                  <TableContainer>
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          <TableCell sx={{ fontWeight: 700 }}>Leave Year</TableCell>
                          <TableCell sx={{ fontWeight: 700 }}>Policy Applied</TableCell>
                          <TableCell sx={{ fontWeight: 700 }}>Status</TableCell>
                          <TableCell sx={{ fontWeight: 700 }}>Trigger</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 700 }}>Processed / Skipped / Failed</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 700 }}>Lapsed / Carried / Encashed</TableCell>
                          <TableCell sx={{ fontWeight: 700 }}>Timestamp</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 700 }}>Action</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {runs.map((r) => (
                          <TableRow key={r.id} hover>
                            <TableCell>
                              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                                {r.leaveYearLabel}
                              </Typography>
                              <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                                {String(r.periodStartDate).slice(0, 10)} → {String(r.periodEndDate).slice(0, 10)}
                              </Typography>
                            </TableCell>
                            <TableCell>{policyLabel(r.policyApplied)}</TableCell>
                            <TableCell>
                              <Chip
                                size="small"
                                label={r.status}
                                color={
                                  r.status === 'COMPLETED'
                                    ? 'success'
                                    : r.status === 'FAILED'
                                    ? 'error'
                                    : 'warning'
                                }
                              />
                            </TableCell>
                            <TableCell>{r.triggeredByName || r.triggeredBy}</TableCell>
                            <TableCell align="right">
                              {r.processedEntries} / {r.skippedEntries} / {r.failedEntries}
                            </TableCell>
                            <TableCell align="right">
                              {r.totalLapsedDays}d / {r.totalCarriedForwardDays}d / {r.totalEncashedDays}d
                              {r.totalEncashmentAmount > 0 && ` (${r.totalEncashmentAmount})`}
                            </TableCell>
                            <TableCell>
                              <Typography variant="caption">
                                {new Date(r.completedAt || r.startedAt).toLocaleString()}
                              </Typography>
                            </TableCell>
                            <TableCell align="right">
                              {(r.status === 'FAILED' || r.status === 'PARTIAL') && (
                                <Button
                                  size="small"
                                  startIcon={<AutorenewIcon />}
                                  onClick={() => void handleRunSettlement(r.leaveYearKey)}
                                >
                                  Retry
                                </Button>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                )
              )}

              {historyTab === 'transactions' && (
                <Box>
                  <Stack direction="row" spacing={1.5} sx={{ mb: 2, flexWrap: 'wrap', alignItems: 'center' }}>
                    <FormControl size="small" sx={{ minWidth: 200 }}>
                      <InputLabel>Leave Year</InputLabel>
                      <Select
                        label="Leave Year"
                        value={txYearFilter}
                        onChange={(e) => setTxYearFilter(e.target.value)}
                      >
                        <MenuItem value="ALL">All Leave Years</MenuItem>
                        {distinctTxYears.map((yk) => (
                          <MenuItem key={yk} value={yk}>
                            {yk}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                    <FormControl size="small" sx={{ minWidth: 180 }}>
                      <InputLabel>Transaction Type</InputLabel>
                      <Select
                        label="Transaction Type"
                        value={txTypeFilter}
                        onChange={(e) => setTxTypeFilter(e.target.value)}
                      >
                        <MenuItem value="ALL">All Types</MenuItem>
                        <MenuItem value="LAPSED">Lapsed</MenuItem>
                        <MenuItem value="CARRIED_FORWARD">Carried Forward</MenuItem>
                        <MenuItem value="ENCASHED">Encashed</MenuItem>
                        <MenuItem value="SKIPPED_INELIGIBLE">Ineligible / Skipped</MenuItem>
                        <MenuItem value="FAILED">Failed</MenuItem>
                      </Select>
                    </FormControl>
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<DownloadIcon />}
                      disabled={filteredTransactions.length === 0}
                      onClick={() =>
                        downloadCsv(
                          `leave_settlement_${config.companyId}.csv`,
                          [
                            'Leave Year',
                            'Employee ID',
                            'Employee Name',
                            'Leave Type',
                            'Transaction Type',
                            'Remaining Days',
                            'New Year Allocation',
                            'Carried Forward Days',
                            'Lapsed Days',
                            'Encashed Days',
                            'Daily Rate',
                            'Encashment Amount',
                            'Currency',
                            'Payment Status',
                            'Notes',
                          ],
                          filteredTransactions.map((t) => [
                            t.leaveYearKey,
                            t.employeeId,
                            t.employeeName || '',
                            t.leaveType,
                            t.transactionType,
                            t.remainingDays,
                            t.newlyAllocatedDays,
                            t.carriedForwardDays,
                            t.lapsedDays,
                            t.encashedDays,
                            t.dailyRateUsed ?? '',
                            t.encashmentAmount,
                            t.currency || '',
                            t.paymentStatus || '',
                            t.notes || '',
                          ]),
                        )
                      }
                    >
                      Export CSV
                    </Button>
                  </Stack>

                  {filteredTransactions.length === 0 ? (
                    <Paper variant="outlined" sx={{ p: 4, textAlign: 'center', borderRadius: 2 }}>
                      <Typography variant="body2" color="text.secondary">
                        No settlement transactions match the selected filters.
                      </Typography>
                    </Paper>
                  ) : (
                    <TableContainer>
                      <Table size="small">
                        <TableHead>
                          <TableRow>
                            <TableCell sx={{ fontWeight: 700 }}>Employee</TableCell>
                            <TableCell sx={{ fontWeight: 700 }}>Leave Type</TableCell>
                            <TableCell sx={{ fontWeight: 700 }}>Outcome</TableCell>
                            <TableCell align="right" sx={{ fontWeight: 700 }}>Closing Rem.</TableCell>
                            <TableCell align="right" sx={{ fontWeight: 700 }}>New Alloc.</TableCell>
                            <TableCell align="right" sx={{ fontWeight: 700 }}>Carried</TableCell>
                            <TableCell align="right" sx={{ fontWeight: 700 }}>Lapsed</TableCell>
                            <TableCell align="right" sx={{ fontWeight: 700 }}>Encashed / Amount</TableCell>
                            <TableCell sx={{ fontWeight: 700 }}>Payout Status</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {filteredTransactions.map((t) => (
                            <TableRow key={t.id} hover>
                              <TableCell>
                                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                                  {t.employeeName || t.employeeId}
                                </Typography>
                                <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                                  {t.employeeId} • {t.leaveYear} → {t.nextLeaveYear}
                                </Typography>
                              </TableCell>
                              <TableCell>{t.leaveType}</TableCell>
                              <TableCell>
                                <Chip
                                  size="small"
                                  label={t.transactionType}
                                  color={
                                    t.transactionType === 'CARRIED_FORWARD'
                                      ? 'info'
                                      : t.transactionType === 'ENCASHED'
                                      ? 'success'
                                      : t.transactionType === 'FAILED'
                                      ? 'error'
                                      : 'default'
                                  }
                                />
                              </TableCell>
                              <TableCell align="right">{t.remainingDays}d</TableCell>
                              <TableCell align="right">{t.newlyAllocatedDays}d</TableCell>
                              <TableCell align="right" sx={{ fontWeight: 700 }}>
                                {t.carriedForwardDays}d
                              </TableCell>
                              <TableCell align="right">{t.lapsedDays}d</TableCell>
                              <TableCell align="right">
                                {t.encashedDays > 0
                                  ? `${t.encashedDays}d (${t.encashmentAmount} ${t.currency || ''})`
                                  : '—'}
                              </TableCell>
                              <TableCell>
                                {t.transactionType === 'ENCASHED' && t.encashedDays > 0 ? (
                                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                                    <Chip
                                      size="small"
                                      label={t.paymentStatus || 'PENDING'}
                                      color={
                                        t.paymentStatus === 'PAID'
                                          ? 'success'
                                          : t.paymentStatus === 'APPROVED'
                                          ? 'info'
                                          : 'warning'
                                      }
                                    />
                                    <Button
                                      size="small"
                                      onClick={() => {
                                        setEditingPaymentTx(t);
                                        setPaymentStatusDraft(t.paymentStatus || 'APPROVED');
                                        setPaymentRefDraft(t.paymentReference || '');
                                      }}
                                    >
                                      Update
                                    </Button>
                                  </Stack>
                                ) : (
                                  <Typography variant="caption" color="text.secondary">
                                    {t.notes || '—'}
                                  </Typography>
                                )}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  )}
                </Box>
              )}

              {historyTab === 'audit' && (
                auditLogs.length === 0 ? (
                  <Paper variant="outlined" sx={{ p: 4, textAlign: 'center', borderRadius: 2 }}>
                    <Typography variant="body2" color="text.secondary">
                      No configuration changes logged yet.
                    </Typography>
                  </Paper>
                ) : (
                  <TableContainer>
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          <TableCell sx={{ fontWeight: 700 }}>Timestamp</TableCell>
                          <TableCell sx={{ fontWeight: 700 }}>Action</TableCell>
                          <TableCell sx={{ fontWeight: 700 }}>Changed By</TableCell>
                          <TableCell sx={{ fontWeight: 700 }}>Details</TableCell>
                          <TableCell sx={{ fontWeight: 700 }}>Reason</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {auditLogs.map((a) => (
                          <TableRow key={a.id} hover>
                            <TableCell>
                              <Typography variant="caption">
                                {new Date(a.createdAt).toLocaleString()}
                              </Typography>
                            </TableCell>
                            <TableCell>
                              <Chip size="small" label={a.action} variant="outlined" />
                            </TableCell>
                            <TableCell>{a.changedByName || a.changedByUserId || 'Admin'}</TableCell>
                            <TableCell>
                              <Typography variant="caption" sx={{ display: 'block' }}>
                                FY: {String(a.newValue?.financialYearType ?? '')} (
                                {String(a.newValue?.activePeriodStart ?? '')} →{' '}
                                {String(a.newValue?.activePeriodEnd ?? '')}) • Policy:{' '}
                                {String(a.newValue?.settlementPolicy ?? '')}
                              </Typography>
                            </TableCell>
                            <TableCell>{a.reason || '—'}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                )
              )}
            </CardContent>
          </Card>
        </>
      )}

      {/* CONFIRMATION DIALOG FOR POLICY OR LEAVE YEAR CHANGE */}
      <Dialog
        open={Boolean(confirmSaveKind)}
        onClose={() => setConfirmSaveKind(null)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle sx={{ fontWeight: 800 }}>
          {confirmSaveKind === 'YEAR'
            ? 'Confirm Leave Year Configuration Change'
            : 'Confirm Leave Settlement Policy Change'}
        </DialogTitle>
        <DialogContent>
          <Alert severity="warning" sx={{ mb: 2 }}>
            Changing the {confirmSaveKind === 'YEAR' ? 'financial leave year' : 'active settlement policy'} may
            affect employee leave balances and future year-end processing. Existing completed financial years
            and historical transactions will remain untouched, and current employee balances will not be
            silently altered.
          </Alert>
          <TextField
            fullWidth
            size="small"
            label="Audit Reason / Note (Optional)"
            placeholder="e.g. Adopting April–March financial year for FY 2026-27"
            value={changeReason}
            onChange={(e) => setChangeReason(e.target.value)}
          />
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setConfirmSaveKind(null)} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="contained"
            startIcon={saving ? <CircularProgress size={16} color="inherit" /> : <CheckCircleIcon />}
            disabled={saving}
            onClick={() => void handleConfirmedSave()}
          >
            Confirm & Save
          </Button>
        </DialogActions>
      </Dialog>

      {/* EMPLOYEE ENCASHMENT RATES DIALOG */}
      <Dialog open={ratesDialogOpen} onClose={() => setRatesDialogOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>Employee Salary / Encashment Rate Overrides</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', sm: '2fr 1fr 1fr auto' },
                gap: 1.5,
                alignItems: 'center',
              }}
            >
              <FormControl size="small">
                <InputLabel>Employee</InputLabel>
                <Select
                  label="Employee"
                  value={rateEmployeeId}
                  onChange={(e) => setRateEmployeeId(e.target.value)}
                >
                  {employees.map((e) => (
                    <MenuItem key={e.id} value={e.employeeCode}>
                      {e.firstName} {e.lastName} ({e.employeeCode})
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <TextField
                size="small"
                type="number"
                label="Monthly Salary"
                value={rateMonthlySalary}
                onChange={(e) => setRateMonthlySalary(e.target.value)}
              />
              <TextField
                size="small"
                type="number"
                label="Daily Override"
                value={rateDailyOverride}
                onChange={(e) => setRateDailyOverride(e.target.value)}
              />
              <Button variant="contained" onClick={() => void handleSaveEmployeeRate()} disabled={!rateEmployeeId}>
                Save
              </Button>
            </Box>

            <TableContainer component={Paper} variant="outlined">
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 700 }}>Employee ID</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>Monthly Salary</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>Daily Rate Override</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Currency</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {empRates.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} align="center">
                        No per-employee overrides configured. Organization defaults will apply.
                      </TableCell>
                    </TableRow>
                  ) : (
                    empRates.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell sx={{ fontFamily: 'monospace', fontWeight: 700 }}>{r.employeeId}</TableCell>
                        <TableCell align="right">{r.monthlySalary ?? '—'}</TableCell>
                        <TableCell align="right">{r.dailyRateOverride ?? '—'}</TableCell>
                        <TableCell>{r.currency}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setRatesDialogOpen(false)}>Close</Button>
        </DialogActions>
      </Dialog>

      {/* YEAR-END PREVIEW DIALOG */}
      <Dialog open={Boolean(previewData)} onClose={() => setPreviewData(null)} maxWidth="lg" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>
          Year-End Settlement Preview — {previewData?.config.currentLeaveYearLabel}
        </DialogTitle>
        <DialogContent dividers>
          {previewData && (
            <Stack spacing={2}>
              <Alert severity="info">
                Read-only dry run for <strong>{policyLabel(previewData.config.settlementPolicy)}</strong>. Employees:{' '}
                <strong>{previewData.summary.totalEmployees}</strong> • Lapsed:{' '}
                <strong>{previewData.summary.totalLapsedDays}d</strong> • Carry Forward:{' '}
                <strong>{previewData.summary.totalCarriedForwardDays}d</strong> • Encashed:{' '}
                <strong>{previewData.summary.totalEncashedDays}d</strong> (
                {previewData.summary.totalEncashmentAmount} {previewData.summary.currency})
              </Alert>
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 700 }}>Employee</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Leave Type</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>Remaining</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Projected Action</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>New Alloc.</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>Carried</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>Lapsed</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>Encashed</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Notes</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {previewData.items.map((item, idx) => (
                      <TableRow key={`${item.employeeId}-${item.leaveType}-${idx}`} hover>
                        <TableCell>
                          <Typography variant="body2" sx={{ fontWeight: 700 }}>
                            {item.employeeName}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {item.employeeId}
                          </Typography>
                        </TableCell>
                        <TableCell>{item.leaveTypeDisplayName}</TableCell>
                        <TableCell align="right">{item.remainingDays}d</TableCell>
                        <TableCell>
                          <Chip size="small" label={item.projectedAction} />
                        </TableCell>
                        <TableCell align="right">{item.newlyAllocatedDays}d</TableCell>
                        <TableCell align="right">{item.carriedForwardDays}d</TableCell>
                        <TableCell align="right">{item.lapsedDays}d</TableCell>
                        <TableCell align="right">
                          {item.encashedDays > 0
                            ? `${item.encashedDays}d (${item.encashmentAmount} ${item.currency})`
                            : '0d'}
                        </TableCell>
                        <TableCell>
                          <Typography variant="caption" color="text.secondary">
                            {item.eligibilityReason}
                          </Typography>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setPreviewData(null)}>Close</Button>
        </DialogActions>
      </Dialog>

      {/* RUN YEAR-END SETTLEMENT DIALOG */}
      <Dialog open={runDialogOpen} onClose={() => setRunDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>Execute Year-End Leave Settlement</DialogTitle>
        <DialogContent>
          {config && (
            <Stack spacing={2} sx={{ mt: 0.5 }}>
              <Alert severity="warning">
                This will execute <strong>{policyLabel(config.settlementPolicy)}</strong> for{' '}
                <strong>{config.companyName}</strong> ({config.currentLeaveYearLabel}, ending{' '}
                {config.leaveYearEndDate}) inside atomic database transactions and advance the company leave
                year to <strong>{config.nextLeaveYearLabel}</strong> upon completion. Duplicate runs for the
                same leave year are blocked automatically.
              </Alert>
              {!config.isCurrentPeriodEnded && (
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={confirmEarlyClose}
                      onChange={(e) => setConfirmEarlyClose(e.target.checked)}
                    />
                  }
                  label={`The current leave year ends on ${config.leaveYearEndDate} (today in ${config.timezone} is ${config.todayInCompanyTimezone}). I explicitly confirm settling this period early.`}
                />
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setRunDialogOpen(false)} disabled={runningSettlement}>
            Cancel
          </Button>
          <Button
            variant="contained"
            disabled={
              runningSettlement || Boolean(config && !config.isCurrentPeriodEnded && !confirmEarlyClose)
            }
            onClick={() => void handleRunSettlement()}
          >
            {runningSettlement ? 'Processing...' : 'Execute Settlement'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* UPDATE ENCASHMENT PAYMENT STATUS DIALOG */}
      <Dialog open={Boolean(editingPaymentTx)} onClose={() => setEditingPaymentTx(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>Update Encashment Payment</DialogTitle>
        <DialogContent>
          {editingPaymentTx && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Typography variant="body2">
                {editingPaymentTx.employeeName || editingPaymentTx.employeeId} — {editingPaymentTx.encashedDays}d (
                <strong>
                  {editingPaymentTx.encashmentAmount} {editingPaymentTx.currency}
                </strong>
                )
              </Typography>
              <FormControl size="small" fullWidth>
                <InputLabel>Payment Status</InputLabel>
                <Select
                  label="Payment Status"
                  value={paymentStatusDraft}
                  onChange={(e) => setPaymentStatusDraft(e.target.value as EncashmentPaymentStatus)}
                >
                  <MenuItem value="PENDING">PENDING</MenuItem>
                  <MenuItem value="APPROVED">APPROVED</MenuItem>
                  <MenuItem value="PAID">PAID</MenuItem>
                  <MenuItem value="CANCELLED">CANCELLED</MenuItem>
                </Select>
              </FormControl>
              <TextField
                size="small"
                label="Payroll Reference"
                placeholder="e.g. PAYROLL-2027-04-001"
                value={paymentRefDraft}
                onChange={(e) => setPaymentRefDraft(e.target.value)}
              />
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setEditingPaymentTx(null)}>Cancel</Button>
          <Button variant="contained" onClick={() => void handleSavePaymentStatus()}>
            Save Status
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
