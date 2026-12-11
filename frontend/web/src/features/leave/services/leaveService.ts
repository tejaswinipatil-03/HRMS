import { api } from '../../../api/client';
import type {
  ApprovalStatus,
  CompOffGrantRequestItem,
  CompOffSummary,
  EmployeeEncashmentRateItem,
  EncashmentPaymentStatus,
  LeaveBalanceItem,
  LeavePolicy,
  LeaveRequestItem,
  LeaveType,
  LeaveYearConfigAuditItem,
  LeaveYearConfigItem,
  LeaveYearEndRunItem,
  LeaveYearEndTransactionItem,
  PublicHolidayItem,
  ReviewDecisionPayload,
  SettlementPreviewResponse,
  UpsertLeaveYearConfigPayload,
  YearEndTransactionType,
} from '../types/leave';

function unwrap<T>(resData: any): T {
  if (resData && typeof resData === 'object' && 'data' in resData) {
    return resData.data as T;
  }
  return resData as T;
}

export async function fetchLeaves(params?: {
  status?: ApprovalStatus;
  employeeId?: string;
  hrEmail?: string;
}): Promise<LeaveRequestItem[]> {
  const res = await api.get('/leaves', { params });
  return unwrap<LeaveRequestItem[]>(res.data) ?? [];
}

export async function fetchTodayApprovedLeaves(date?: string): Promise<LeaveRequestItem[]> {
  try {
    const res = await api.get('/leaves/today', { params: date ? { date } : undefined });
    return unwrap<LeaveRequestItem[]>(res.data) ?? [];
  } catch {
    return [];
  }
}

export async function reviewLeaveRequest(id: string, payload: ReviewDecisionPayload): Promise<LeaveRequestItem> {
  const res = await api.post(`/leaves/${encodeURIComponent(id)}/review`, payload);
  return unwrap<LeaveRequestItem>(res.data);
}

export async function fetchLeaveBalances(employeeId: string, year?: number): Promise<{
  employeeId: string;
  year: number;
  balances: LeaveBalanceItem[];
  compOffSummary: CompOffSummary;
}> {
  const res = await api.get('/leaves/balances', { params: { employeeId, year } });
  return unwrap(res.data);
}

export async function adjustLeaveBalance(payload: {
  employeeId: string;
  year: number;
  leaveType: LeaveType;
  allocatedDays: number;
}) {
  const res = await api.post('/leaves/balances/adjust', payload);
  return unwrap(res.data);
}

export async function fetchLeavePolicies(includeInactive = true): Promise<LeavePolicy[]> {
  const res = await api.get('/leaves/policies', { params: { includeInactive } });
  return unwrap<LeavePolicy[]>(res.data) ?? [];
}

export async function updateLeavePolicy(
  leaveType: LeaveType,
  payload: Partial<Omit<LeavePolicy, 'id' | 'leaveType'>>,
): Promise<LeavePolicy> {
  const res = await api.patch(`/leaves/policies/${encodeURIComponent(leaveType)}`, payload);
  return unwrap<LeavePolicy>(res.data);
}

export async function fetchTeamLeaveCalendar(startDate: string, endDate: string): Promise<{
  leaves: LeaveRequestItem[];
  holidays: PublicHolidayItem[];
}> {
  const res = await api.get('/leaves/calendar', { params: { startDate, endDate } });
  return unwrap(res.data);
}

export async function fetchHolidays(year?: number): Promise<PublicHolidayItem[]> {
  const res = await api.get('/leaves/holidays', { params: year ? { year } : undefined });
  return unwrap<PublicHolidayItem[]>(res.data) ?? [];
}

export async function saveHoliday(payload: { date: string; name: string; officeId?: string }): Promise<PublicHolidayItem> {
  const res = await api.post('/leaves/holidays', payload);
  return unwrap<PublicHolidayItem>(res.data);
}

export async function deleteHoliday(id: string): Promise<void> {
  await api.delete(`/leaves/holidays/${encodeURIComponent(id)}`);
}

export async function fetchCompOffRequests(params?: {
  status?: ApprovalStatus;
  employeeId?: string;
  hrEmail?: string;
}): Promise<CompOffGrantRequestItem[]> {
  const res = await api.get('/comp-offs', { params });
  return unwrap<CompOffGrantRequestItem[]>(res.data) ?? [];
}

export async function reviewCompOffRequest(
  id: string,
  payload: ReviewDecisionPayload,
): Promise<CompOffGrantRequestItem> {
  const res = await api.post(`/comp-offs/${encodeURIComponent(id)}/review`, payload);
  return unwrap<CompOffGrantRequestItem>(res.data);
}

// ---------------------------------------------------------------------------
// Leave Year & Settlement Policy (ADMIN ONLY)
// ---------------------------------------------------------------------------

export async function fetchLeaveYearConfig(companyId = 'DEFAULT'): Promise<LeaveYearConfigItem> {
  const res = await api.get('/leaves/settlement/config', { params: { companyId } });
  return unwrap<LeaveYearConfigItem>(res.data);
}

export async function saveLeaveYearConfig(
  payload: UpsertLeaveYearConfigPayload,
): Promise<LeaveYearConfigItem> {
  const res = await api.put('/leaves/settlement/config', payload);
  return unwrap<LeaveYearConfigItem>(res.data);
}

export async function fetchEmployeeEncashmentRates(
  companyId = 'DEFAULT',
): Promise<EmployeeEncashmentRateItem[]> {
  const res = await api.get('/leaves/settlement/encashment-rates', { params: { companyId } });
  return unwrap<EmployeeEncashmentRateItem[]>(res.data) ?? [];
}

export async function saveEmployeeEncashmentRate(payload: {
  companyId?: string;
  employeeId: string;
  monthlySalary?: number | null;
  dailyRateOverride?: number | null;
  currency?: string;
}): Promise<EmployeeEncashmentRateItem> {
  const res = await api.put('/leaves/settlement/encashment-rates', payload);
  return unwrap<EmployeeEncashmentRateItem>(res.data);
}

export async function previewYearEndSettlement(
  companyId = 'DEFAULT',
): Promise<SettlementPreviewResponse> {
  const res = await api.get('/leaves/settlement/preview', { params: { companyId } });
  return unwrap<SettlementPreviewResponse>(res.data);
}

export async function executeYearEndSettlement(payload: {
  companyId?: string;
  leaveYearKey?: string;
  allowEarlyClose?: boolean;
  triggeredByName?: string;
}): Promise<LeaveYearEndRunItem> {
  const res = await api.post('/leaves/settlement/run', payload);
  return unwrap<LeaveYearEndRunItem>(res.data);
}

export async function fetchYearEndRuns(companyId = 'DEFAULT'): Promise<LeaveYearEndRunItem[]> {
  const res = await api.get('/leaves/settlement/runs', { params: { companyId } });
  return unwrap<LeaveYearEndRunItem[]>(res.data) ?? [];
}

export async function fetchYearEndTransactions(params: {
  companyId?: string;
  leaveYearKey?: string;
  employeeId?: string;
  transactionType?: YearEndTransactionType;
}): Promise<LeaveYearEndTransactionItem[]> {
  const res = await api.get('/leaves/settlement/transactions', { params });
  return unwrap<LeaveYearEndTransactionItem[]>(res.data) ?? [];
}

export async function updateEncashmentPaymentStatus(
  transactionId: string,
  payload: {
    paymentStatus: EncashmentPaymentStatus;
    paymentReference?: string;
    notes?: string;
  },
): Promise<LeaveYearEndTransactionItem> {
  const res = await api.patch(
    `/leaves/settlement/transactions/${encodeURIComponent(transactionId)}/payment`,
    payload,
  );
  return unwrap<LeaveYearEndTransactionItem>(res.data);
}

export async function fetchLeaveConfigAuditLogs(
  companyId = 'DEFAULT',
): Promise<LeaveYearConfigAuditItem[]> {
  const res = await api.get('/leaves/settlement/audit-logs', { params: { companyId } });
  return unwrap<LeaveYearConfigAuditItem[]>(res.data) ?? [];
}


