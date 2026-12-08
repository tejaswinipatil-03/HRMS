import { attendanceClient } from './client';

export type LeaveType = 'CASUAL' | 'SICK' | 'EARNED' | 'COMP_OFF' | 'UNPAID';
export type LeaveDayType = 'FULL_DAY' | 'FIRST_HALF' | 'SECOND_HALF';
export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface LeaveBalanceItem {
  leaveType: LeaveType;
  displayName: string;
  description?: string | null;
  year: number;
  allocatedDays: number;
  usedDays: number;
  pendingDays: number;
  availableDays: number | null;
  allowHalfDay: boolean;
  minAdvanceNoticeDays: number;
  maxConsecutiveDays: number | null;
  excludeWeekends: boolean;
  excludeHolidays: boolean;
}

export interface CompOffSummary {
  totalEarned: number;
  remainingCredits: number;
  pendingLeaveDays: number;
  availableDays: number;
}

export interface LeaveDaysBreakdown {
  totalDays: number;
  calendarDays: number;
  excludedWeekends: number;
  excludedHolidays: number;
  holidayNames: string[];
}

export interface LeaveRequestItem {
  id: string;
  employeeId: string;
  leaveType: LeaveType;
  dayType: LeaveDayType;
  startDate: string;
  endDate: string;
  totalDays: number;
  reason: string;
  targetHrEmail?: string | null;
  status: ApprovalStatus;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  reviewComment?: string | null;
  metadata?: Record<string, any> | null;
  createdAt: string;
}

export interface CompOffGrantRequestItem {
  id: string;
  employeeId: string;
  workedDate: string;
  daysRequested: number;
  workedHours?: number | null;
  attendanceSessionId?: string | null;
  reason: string;
  targetHrEmail?: string | null;
  status: ApprovalStatus;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  reviewComment?: string | null;
  metadata?: Record<string, any> | null;
  createdAt: string;
}

export interface EligibleCompOffDate {
  workedDate: string;
  attendanceSessionId: string;
  workedHours: number;
  suggestedDays: 0.5 | 1;
  dayLabel: string;
}

function unwrap<T>(resData: any): T {
  if (resData && typeof resData === 'object' && 'data' in resData) {
    return resData.data as T;
  }
  return resData as T;
}

export async function getLeaveBalances(employeeId?: string): Promise<{
  employeeId: string;
  year: number;
  balances: LeaveBalanceItem[];
  compOffSummary: CompOffSummary;
}> {
  const { data } = await attendanceClient.get('/leaves/balances', {
    params: employeeId ? { employeeId } : undefined,
  });
  return unwrap(data);
}

export async function previewLeaveDays(params: {
  startDate: string;
  endDate: string;
  leaveType: LeaveType;
  dayType: LeaveDayType;
}): Promise<LeaveDaysBreakdown> {
  const { data } = await attendanceClient.get('/leaves/preview', { params });
  return unwrap(data);
}

export async function getMyLeaves(employeeId?: string): Promise<LeaveRequestItem[]> {
  const { data } = await attendanceClient.get('/leaves/my', {
    params: employeeId ? { employeeId } : undefined,
  });
  return unwrap<LeaveRequestItem[]>(data) ?? [];
}

export async function applyLeave(payload: {
  leaveType: LeaveType;
  dayType: LeaveDayType;
  startDate: string;
  endDate: string;
  reason: string;
  targetHrEmail?: string;
  employeeId?: string;
  metadata?: Record<string, any>;
}): Promise<LeaveRequestItem> {
  const { data } = await attendanceClient.post('/leaves/apply', payload);
  return unwrap(data);
}

export async function cancelLeave(id: string): Promise<LeaveRequestItem> {
  const { data } = await attendanceClient.post(`/leaves/${encodeURIComponent(id)}/cancel`);
  return unwrap(data);
}

export async function getMyCompOffs(employeeId?: string): Promise<{
  summary: CompOffSummary;
  requests: CompOffGrantRequestItem[];
}> {
  const { data } = await attendanceClient.get('/comp-offs/my', {
    params: employeeId ? { employeeId } : undefined,
  });
  return unwrap(data);
}

export async function getEligibleCompOffDates(employeeId?: string): Promise<EligibleCompOffDate[]> {
  try {
    const { data } = await attendanceClient.get('/comp-offs/eligible', {
      params: employeeId ? { employeeId } : undefined,
    });
    return unwrap<EligibleCompOffDate[]>(data) ?? [];
  } catch {
    return [];
  }
}

export async function requestCompOffGrant(payload: {
  workedDate: string;
  daysRequested: 0.5 | 1;
  attendanceSessionId?: string;
  workedHours?: number;
  reason: string;
  targetHrEmail?: string;
  employeeId?: string;
  metadata?: Record<string, any>;
}): Promise<CompOffGrantRequestItem> {
  const { data } = await attendanceClient.post('/comp-offs/request', payload);
  return unwrap(data);
}

export async function cancelCompOffGrant(id: string): Promise<CompOffGrantRequestItem> {
  const { data } = await attendanceClient.post(`/comp-offs/${encodeURIComponent(id)}/cancel`);
  return unwrap(data);
}

// HR Mobile Approval APIs
export async function listLeavesForHr(params?: { status?: ApprovalStatus; hrEmail?: string }): Promise<LeaveRequestItem[]> {
  const { data } = await attendanceClient.get('/leaves', { params });
  return unwrap<LeaveRequestItem[]>(data) ?? [];
}

export async function reviewLeaveAsHr(
  id: string,
  payload: { status: 'APPROVED' | 'REJECTED'; comment?: string; reviewerName?: string; reviewerEmail?: string },
): Promise<LeaveRequestItem> {
  const { data } = await attendanceClient.post(`/leaves/${encodeURIComponent(id)}/review`, payload);
  return unwrap(data);
}

export async function listCompOffsForHr(params?: { status?: ApprovalStatus; hrEmail?: string }): Promise<CompOffGrantRequestItem[]> {
  const { data } = await attendanceClient.get('/comp-offs', { params });
  return unwrap<CompOffGrantRequestItem[]>(data) ?? [];
}

export async function reviewCompOffAsHr(
  id: string,
  payload: { status: 'APPROVED' | 'REJECTED'; comment?: string; reviewerName?: string; reviewerEmail?: string },
): Promise<CompOffGrantRequestItem> {
  const { data } = await attendanceClient.post(`/comp-offs/${encodeURIComponent(id)}/review`, payload);
  return unwrap(data);
}

