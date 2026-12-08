export type LeaveType = 'CASUAL' | 'SICK' | 'EARNED' | 'COMP_OFF' | 'UNPAID';
export type LeaveDayType = 'FULL_DAY' | 'FIRST_HALF' | 'SECOND_HALF';
export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface LeavePolicy {
  id: string;
  leaveType: LeaveType;
  displayName: string;
  description?: string | null;
  annualQuotaDays: number | null;
  allowHalfDay: boolean;
  minAdvanceNoticeDays: number;
  maxConsecutiveDays: number | null;
  excludeWeekends: boolean;
  excludeHolidays: boolean;
  compOffExpiryDays: number | null;
  isActive: boolean;
}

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
  reviewedByUserId?: string | null;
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
  reviewedByUserId?: string | null;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  reviewComment?: string | null;
  metadata?: Record<string, any> | null;
  credit?: {
    id: string;
    grantedDays: number;
    remainingDays: number;
    earnedDate: string;
    expiresAt?: string | null;
  } | null;
  createdAt: string;
}

export interface PublicHolidayItem {
  id: string;
  date: string;
  name: string;
  officeId?: string | null;
}

export interface ReviewDecisionPayload {
  status: 'APPROVED' | 'REJECTED';
  comment?: string;
  reviewerName?: string;
  reviewerEmail?: string;
}

