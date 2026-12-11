import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  EncashmentFormulaType,
  EncashmentPaymentStatus,
  FinancialYearType,
  LeavePolicy,
  LeaveSettlementPolicyType,
  LeaveType,
  Prisma,
  YearEndRunStatus,
  YearEndTransactionType,
} from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/exceptions/app.exception';
import { ErrorCodes } from '../../common/constants/error-codes';
import {
  EMPLOYEE_PROVIDER,
  EmployeeProvider,
  EmployeeSettlementSummary,
} from '../../employee/interfaces/employee-provider.interface';
import {
  ExecuteYearEndSettlementDto,
  UpdateEncashmentPaymentDto,
  UpsertEmployeeEncashmentRateDto,
  UpsertLeaveYearConfigDto,
} from '../dto/leave-settlement.dto';
import { LeavePolicyService } from './leave-policy.service';

export interface LeavePeriodDetails {
  leaveYear: number;
  leaveYearKey: string;
  label: string;
  startDate: string;
  endDate: string;
}

export interface EnrichedLeaveYearConfig {
  id: string;
  companyId: string;
  companyName: string;
  financialYearType: FinancialYearType;
  startMonth: number;
  startDay: number;
  endMonth: number;
  endDay: number;
  customStartDate: string | null;
  customEndDate: string | null;
  timezone: string;
  currentLeaveYear: number;
  currentLeaveYearKey: string;
  currentLeaveYearLabel: string;
  leaveYearStartDate: string;
  leaveYearEndDate: string;
  yearEndProcessingDate: string;
  nextLeaveYear: number;
  nextLeaveYearKey: string;
  nextLeaveYearLabel: string;
  nextLeaveYearStartDate: string;
  nextLeaveYearEndDate: string;
  todayInCompanyTimezone: string;
  isCurrentPeriodEnded: boolean;
  settlementPolicy: LeaveSettlementPolicyType;
  encashmentFormulaType: EncashmentFormulaType | null;
  encashmentDailyRate: number | null;
  encashmentMonthlySalary: number | null;
  encashmentSalaryDivisor: number | null;
  encashmentMultiplier: number | null;
  encashmentCurrency: string;
  updatedByUserId: string | null;
  updatedByName: string | null;
  updatedAt: Date;
}

export interface SettlementPreviewItem {
  employeeId: string;
  employeeName: string;
  employmentStatus: string;
  leaveType: LeaveType;
  leaveTypeDisplayName: string;
  openingAllocatedDays: number;
  usedDays: number;
  pendingDays: number;
  remainingDays: number;
  eligible: boolean;
  eligibilityReason: string;
  projectedAction: YearEndTransactionType;
  newlyAllocatedDays: number;
  carriedForwardDays: number;
  lapsedDays: number;
  encashedDays: number;
  dailyRateUsed: number | null;
  encashmentAmount: number;
  currency: string;
}

@Injectable()
export class LeaveSettlementService {
  private readonly logger = new Logger(LeaveSettlementService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policyService: LeavePolicyService,
    @Inject(EMPLOYEE_PROVIDER) private readonly employeeProvider: EmployeeProvider,
  ) {}

  normalizeCompanyId(companyId?: string): string {
    const trimmed = (companyId || 'DEFAULT').trim();
    return trimmed ? trimmed.toUpperCase() : 'DEFAULT';
  }

  validateTimezone(timezone: string): string {
    const clean = (timezone || 'Asia/Kolkata').trim();
    try {
      new Intl.DateTimeFormat('en-CA', { timeZone: clean }).format(new Date());
      return clean;
    } catch {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `Invalid IANA timezone: "${clean}"`,
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  getTodayInTimezone(timezone: string, now: Date = new Date()): string {
    const tz = this.validateTimezone(timezone);
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  }

  private formatDateUtc(d: Date): string {
    return d.toISOString().split('T')[0];
  }

  private parseDateUtc(dateStr: string): Date {
    const parsed = new Date(`${dateStr.trim()}T00:00:00.000Z`);
    if (isNaN(parsed.getTime())) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `Invalid date "${dateStr}". Expected YYYY-MM-DD.`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return parsed;
  }

  private addDaysUtc(dateStr: string, days: number): string {
    const d = this.parseDateUtc(dateStr);
    d.setUTCDate(d.getUTCDate() + days);
    return this.formatDateUtc(d);
  }

  private addYearsUtc(dateStr: string, years: number): string {
    const d = this.parseDateUtc(dateStr);
    const targetMonth = d.getUTCMonth();
    const targetDay = d.getUTCDate();
    const next = new Date(Date.UTC(d.getUTCFullYear() + years, targetMonth, targetDay));
    // Handle Feb 29 -> Feb 28 in non-leap year
    if (next.getUTCMonth() !== targetMonth) {
      return this.formatDateUtc(new Date(Date.UTC(d.getUTCFullYear() + years, targetMonth + 1, 0)));
    }
    return this.formatDateUtc(next);
  }

  private pad2(n: number): string {
    return String(n).padStart(2, '0');
  }

  private maxDaysInCalendarMonth(month: number, year = 2024): number {
    // Use leap year 2024 as default upper bound when validating month/day config (allows Feb 29)
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
  }

  private buildClampedDateStr(year: number, month: number, day: number): string {
    const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return `${year}-${this.pad2(month)}-${this.pad2(Math.min(day, maxDay))}`;
  }

  validateMonthDayPair(
    startMonth: number,
    startDay: number,
    endMonth: number,
    endDay: number,
  ): void {
    if (startMonth < 1 || startMonth > 12 || endMonth < 1 || endMonth > 12) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'Financial year start and end months must be between 1 and 12',
        HttpStatus.BAD_REQUEST,
      );
    }
    const maxStartDay = this.maxDaysInCalendarMonth(startMonth);
    const maxEndDay = this.maxDaysInCalendarMonth(endMonth);
    if (startDay < 1 || startDay > maxStartDay) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `Invalid start day ${startDay} for month ${startMonth}`,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (endDay < 1 || endDay > maxEndDay) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `Invalid end day ${endDay} for month ${endMonth}`,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (startMonth === endMonth && startDay === endDay) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'Financial year start month/day and end month/day cannot be identical',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  doesPeriodCrossCalendarYear(
    startMonth: number,
    startDay: number,
    endMonth: number,
    endDay: number,
  ): boolean {
    return endMonth < startMonth || (endMonth === startMonth && endDay < startDay);
  }

  deriveFinancialYearType(
    startMonth: number,
    startDay: number,
    endMonth: number,
    endDay: number,
  ): FinancialYearType {
    if (startMonth === 4 && startDay === 1 && endMonth === 3 && endDay === 31) {
      return FinancialYearType.APRIL_MARCH;
    }
    if (startMonth === 1 && startDay === 1 && endMonth === 12 && endDay === 31) {
      return FinancialYearType.JANUARY_DECEMBER;
    }
    return FinancialYearType.CUSTOM;
  }

  formatLeaveYearLabel(startDate: string, endDate: string): string {
    const startYear = parseInt(startDate.slice(0, 4), 10);
    const endYear = parseInt(endDate.slice(0, 4), 10);
    return startYear === endYear ? `${startYear}` : `${startYear}–${endYear}`;
  }

  computePeriodFromMonthDay(
    startMonth: number,
    startDay: number,
    endMonth: number,
    endDay: number,
    todayOrRefDate: string,
    explicitStartYear?: number,
  ): LeavePeriodDetails {
    this.validateMonthDayPair(startMonth, startDay, endMonth, endDay);
    const crossesYear = this.doesPeriodCrossCalendarYear(startMonth, startDay, endMonth, endDay);

    let startYear: number;
    if (explicitStartYear !== undefined) {
      startYear = explicitStartYear;
    } else {
      const y = parseInt(todayOrRefDate.slice(0, 4), 10);
      const m = parseInt(todayOrRefDate.slice(5, 7), 10);
      const d = parseInt(todayOrRefDate.slice(8, 10), 10);
      if (crossesYear) {
        startYear = m > startMonth || (m === startMonth && d >= startDay) ? y : y - 1;
      } else {
        startYear = y;
      }
    }

    const endYear = crossesYear ? startYear + 1 : startYear;
    const startDate = this.buildClampedDateStr(startYear, startMonth, startDay);
    const endDate = this.buildClampedDateStr(endYear, endMonth, endDay);

    return {
      leaveYear: startYear,
      leaveYearKey: `${startYear}_${startDate}_${endDate}`,
      label: this.formatLeaveYearLabel(startDate, endDate),
      startDate,
      endDate,
    };
  }

  computePeriodForType(
    type: FinancialYearType,
    todayOrRefDate: string,
    customStartDate?: string | null,
    customEndDate?: string | null,
    explicitReferenceYear?: number,
  ): LeavePeriodDetails {
    if (type === FinancialYearType.JANUARY_DECEMBER) {
      return this.computePeriodFromMonthDay(1, 1, 12, 31, todayOrRefDate, explicitReferenceYear);
    }

    if (type === FinancialYearType.APRIL_MARCH) {
      return this.computePeriodFromMonthDay(4, 1, 3, 31, todayOrRefDate, explicitReferenceYear);
    }

    // CUSTOM financial year
    if (!customStartDate || !customEndDate) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'Custom Financial Year requires both start and end dates',
        HttpStatus.BAD_REQUEST,
      );
    }
    const startUtc = this.parseDateUtc(customStartDate);
    const endUtc = this.parseDateUtc(customEndDate);
    if (endUtc <= startUtc) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'Financial year end date must be after start date',
        HttpStatus.BAD_REQUEST,
      );
    }
    const leaveYear = startUtc.getUTCFullYear();
    return {
      leaveYear,
      leaveYearKey: `${leaveYear}_${customStartDate}_${customEndDate}`,
      label: this.formatLeaveYearLabel(customStartDate, customEndDate),
      startDate: customStartDate,
      endDate: customEndDate,
    };
  }

  computeNextPeriod(
    type: FinancialYearType,
    activeStartDate: string,
    activeEndDate: string,
    activeLeaveYear: number,
    monthDay?: { startMonth: number; startDay: number; endMonth: number; endDay: number },
  ): LeavePeriodDetails {
    if (monthDay) {
      return this.computePeriodFromMonthDay(
        monthDay.startMonth,
        monthDay.startDay,
        monthDay.endMonth,
        monthDay.endDay,
        activeStartDate,
        activeLeaveYear + 1,
      );
    }

    if (type === FinancialYearType.JANUARY_DECEMBER) {
      return this.computePeriodFromMonthDay(1, 1, 12, 31, activeStartDate, activeLeaveYear + 1);
    }

    if (type === FinancialYearType.APRIL_MARCH) {
      return this.computePeriodFromMonthDay(4, 1, 3, 31, activeStartDate, activeLeaveYear + 1);
    }

    // Fallback for explicit non-recurring custom span
    const startUtc = this.parseDateUtc(activeStartDate);
    const endUtc = this.parseDateUtc(activeEndDate);
    const spanDays = Math.round((endUtc.getTime() - startUtc.getTime()) / (24 * 3600 * 1000));
    const nextStart = this.addDaysUtc(activeEndDate, 1);
    const nextEnd =
      spanDays >= 363 && spanDays <= 366
        ? this.addYearsUtc(activeEndDate, 1)
        : this.addDaysUtc(nextStart, spanDays);
    const rawYear = parseInt(nextStart.slice(0, 4), 10);
    const nextLeaveYear = rawYear > activeLeaveYear ? rawYear : activeLeaveYear + 1;
    return {
      leaveYear: nextLeaveYear,
      leaveYearKey: `${nextLeaveYear}_${nextStart}_${nextEnd}`,
      label: this.formatLeaveYearLabel(nextStart, nextEnd),
      startDate: nextStart,
      endDate: nextEnd,
    };
  }

  private resolveMonthDayFromRow(row: any): {
    startMonth: number;
    startDay: number;
    endMonth: number;
    endDay: number;
  } {
    if (row.startMonth && row.startDay && row.endMonth && row.endDay) {
      return {
        startMonth: Number(row.startMonth),
        startDay: Number(row.startDay),
        endMonth: Number(row.endMonth),
        endDay: Number(row.endDay),
      };
    }
    const activeStart = this.formatDateUtc(row.activePeriodStart);
    const activeEnd = this.formatDateUtc(row.activePeriodEnd);
    return {
      startMonth: parseInt(activeStart.slice(5, 7), 10),
      startDay: parseInt(activeStart.slice(8, 10), 10),
      endMonth: parseInt(activeEnd.slice(5, 7), 10),
      endDay: parseInt(activeEnd.slice(8, 10), 10),
    };
  }

  private enrichConfig(row: any, now: Date = new Date()): EnrichedLeaveYearConfig {
    const activeStart = this.formatDateUtc(row.activePeriodStart);
    const activeEnd = this.formatDateUtc(row.activePeriodEnd);
    const monthDay = this.resolveMonthDayFromRow(row);
    const currentLabel = this.formatLeaveYearLabel(activeStart, activeEnd);
    const next = this.computeNextPeriod(
      row.financialYearType,
      activeStart,
      activeEnd,
      row.activeLeaveYear,
      monthDay,
    );
    const todayInTz = this.getTodayInTimezone(row.timezone || 'Asia/Kolkata', now);

    return {
      id: row.id,
      companyId: row.companyId,
      companyName: row.companyName,
      financialYearType: row.financialYearType,
      startMonth: monthDay.startMonth,
      startDay: monthDay.startDay,
      endMonth: monthDay.endMonth,
      endDay: monthDay.endDay,
      customStartDate: row.customStartDate ? this.formatDateUtc(row.customStartDate) : null,
      customEndDate: row.customEndDate ? this.formatDateUtc(row.customEndDate) : null,
      timezone: row.timezone || 'Asia/Kolkata',
      currentLeaveYear: row.activeLeaveYear,
      currentLeaveYearKey: `${row.activeLeaveYear}_${activeStart}_${activeEnd}`,
      currentLeaveYearLabel: currentLabel,
      leaveYearStartDate: activeStart,
      leaveYearEndDate: activeEnd,
      yearEndProcessingDate: activeEnd,
      nextLeaveYear: next.leaveYear,
      nextLeaveYearKey: next.leaveYearKey,
      nextLeaveYearLabel: next.label,
      nextLeaveYearStartDate: next.startDate,
      nextLeaveYearEndDate: next.endDate,
      todayInCompanyTimezone: todayInTz,
      isCurrentPeriodEnded: todayInTz > activeEnd,
      settlementPolicy: row.settlementPolicy,
      encashmentFormulaType: row.encashmentFormulaType ?? null,
      encashmentDailyRate: row.encashmentDailyRate ?? null,
      encashmentMonthlySalary: row.encashmentMonthlySalary ?? null,
      encashmentSalaryDivisor: row.encashmentSalaryDivisor ?? null,
      encashmentMultiplier: row.encashmentMultiplier ?? 1,
      encashmentCurrency: row.encashmentCurrency || 'INR',
      updatedByUserId: row.updatedByUserId ?? null,
      updatedByName: row.updatedByName ?? null,
      updatedAt: row.updatedAt,
    };
  }

  async ensureDefaultConfig(now: Date = new Date()) {
    const existing = await this.prisma.leaveYearConfig.findUnique({
      where: { companyId: 'DEFAULT' },
    });
    if (existing) return existing;

    const tz = 'Asia/Kolkata';
    const today = this.getTodayInTimezone(tz, now);
    const period = this.computePeriodFromMonthDay(1, 1, 12, 31, today);

    return this.prisma.leaveYearConfig.upsert({
      where: { companyId: 'DEFAULT' },
      update: {},
      create: {
        companyId: 'DEFAULT',
        companyName: 'Default Organization',
        financialYearType: FinancialYearType.JANUARY_DECEMBER,
        startMonth: 1,
        startDay: 1,
        endMonth: 12,
        endDay: 31,
        activePeriodStart: this.parseDateUtc(period.startDate),
        activePeriodEnd: this.parseDateUtc(period.endDate),
        activeLeaveYear: period.leaveYear,
        timezone: tz,
        settlementPolicy: LeaveSettlementPolicyType.RESET_LAPSE,
        encashmentMultiplier: 1,
        encashmentCurrency: 'INR',
      },
    });
  }

  async listCompanies(now: Date = new Date()): Promise<EnrichedLeaveYearConfig[]> {
    await this.ensureDefaultConfig(now);
    const rows = await this.prisma.leaveYearConfig.findMany({
      orderBy: { companyId: 'asc' },
    });
    // Keep DEFAULT first
    rows.sort((a, b) => {
      if (a.companyId === 'DEFAULT') return -1;
      if (b.companyId === 'DEFAULT') return 1;
      return a.companyId.localeCompare(b.companyId);
    });
    return rows.map((r) => this.enrichConfig(r, now));
  }

  async getCompanyConfig(companyId = 'DEFAULT', now: Date = new Date()): Promise<EnrichedLeaveYearConfig> {
    const normId = this.normalizeCompanyId(companyId);
    if (normId === 'DEFAULT') {
      const row = await this.ensureDefaultConfig(now);
      return this.enrichConfig(row, now);
    }
    const row = await this.prisma.leaveYearConfig.findUnique({
      where: { companyId: normId },
    });
    if (!row) {
      throw new AppException(
        ErrorCodes.NOT_FOUND,
        `Leave year configuration for company "${normId}" not found`,
        HttpStatus.NOT_FOUND,
      );
    }
    return this.enrichConfig(row, now);
  }

  /**
   * Resolves the company's leave year containing a specific date dynamically
   * from the company's configured start/end month & day (or active/next period).
   * Safe fallback to UTC calendar year when no config exists yet.
   */
  async resolveLeaveYearForDate(dateUtc: Date, companyId = 'DEFAULT'): Promise<number> {
    const normId = this.normalizeCompanyId(companyId);
    const cfg = await this.prisma.leaveYearConfig.findUnique({
      where: { companyId: normId },
    });
    if (!cfg) {
      return dateUtc.getUTCFullYear();
    }

    const dateStr = this.formatDateUtc(dateUtc);
    const activeStart = this.formatDateUtc(cfg.activePeriodStart);
    const activeEnd = this.formatDateUtc(cfg.activePeriodEnd);
    if (dateStr >= activeStart && dateStr <= activeEnd) {
      return cfg.activeLeaveYear;
    }

    const monthDay = this.resolveMonthDayFromRow(cfg);
    const next = this.computeNextPeriod(
      cfg.financialYearType,
      activeStart,
      activeEnd,
      cfg.activeLeaveYear,
      monthDay,
    );
    if (dateStr >= next.startDate && dateStr <= next.endDate) {
      return next.leaveYear;
    }

    const crossesYear = this.doesPeriodCrossCalendarYear(
      monthDay.startMonth,
      monthDay.startDay,
      monthDay.endMonth,
      monthDay.endDay,
    );
    const y = dateUtc.getUTCFullYear();
    const m = dateUtc.getUTCMonth() + 1;
    const d = dateUtc.getUTCDate();
    if (crossesYear) {
      if (m > monthDay.startMonth || (m === monthDay.startMonth && d >= monthDay.startDay)) {
        return y;
      }
      return y - 1;
    }
    return y;
  }

  async getCurrentActiveLeaveYear(companyId = 'DEFAULT'): Promise<number> {
    const normId = this.normalizeCompanyId(companyId);
    const cfg = await this.prisma.leaveYearConfig.findUnique({
      where: { companyId: normId },
    });
    return cfg ? cfg.activeLeaveYear : new Date().getUTCFullYear();
  }

  async upsertConfig(
    dto: UpsertLeaveYearConfigDto,
    actor: { userId?: string; name?: string },
    now: Date = new Date(),
  ): Promise<EnrichedLeaveYearConfig> {
    const companyId = this.normalizeCompanyId(dto.companyId);
    let existing = await this.prisma.leaveYearConfig.findUnique({
      where: { companyId },
    });
    if (!existing) {
      if (companyId === 'DEFAULT') {
        existing = await this.ensureDefaultConfig(now);
      } else {
        throw new AppException(
          ErrorCodes.NOT_FOUND,
          `Organization configuration for "${companyId}" not found. Creating new companies is not permitted here.`,
          HttpStatus.NOT_FOUND,
        );
      }
    }

    const timezone = this.validateTimezone(dto.timezone ?? existing?.timezone ?? 'Asia/Kolkata');
    const todayInTz = this.getTodayInTimezone(timezone, now);

    const existingMd = existing
      ? this.resolveMonthDayFromRow(existing)
      : { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31 };

    const hasExplicitMonthDay =
      dto.startMonth !== undefined ||
      dto.startDay !== undefined ||
      dto.endMonth !== undefined ||
      dto.endDay !== undefined;

    const hasExplicitCustomDates = Boolean(dto.customStartDate && dto.customEndDate);

    let startMonth = existingMd.startMonth;
    let startDay = existingMd.startDay;
    let endMonth = existingMd.endMonth;
    let endDay = existingMd.endDay;

    if (hasExplicitMonthDay) {
      startMonth = dto.startMonth ?? existingMd.startMonth;
      startDay = dto.startDay ?? existingMd.startDay;
      endMonth = dto.endMonth ?? existingMd.endMonth;
      endDay = dto.endDay ?? existingMd.endDay;
    } else if (hasExplicitCustomDates) {
      const sUtc = this.parseDateUtc(dto.customStartDate!);
      const eUtc = this.parseDateUtc(dto.customEndDate!);
      startMonth = sUtc.getUTCMonth() + 1;
      startDay = sUtc.getUTCDate();
      endMonth = eUtc.getUTCMonth() + 1;
      endDay = eUtc.getUTCDate();
    } else if (dto.financialYearType === FinancialYearType.APRIL_MARCH) {
      startMonth = 4;
      startDay = 1;
      endMonth = 3;
      endDay = 31;
    } else if (dto.financialYearType === FinancialYearType.JANUARY_DECEMBER) {
      startMonth = 1;
      startDay = 1;
      endMonth = 12;
      endDay = 31;
    }

    this.validateMonthDayPair(startMonth, startDay, endMonth, endDay);
    const fyType = this.deriveFinancialYearType(startMonth, startDay, endMonth, endDay);

    const customStartStr =
      dto.customStartDate !== undefined
        ? dto.customStartDate
        : existing?.customStartDate
        ? this.formatDateUtc(existing.customStartDate)
        : null;
    const customEndStr =
      dto.customEndDate !== undefined
        ? dto.customEndDate
        : existing?.customEndDate
        ? this.formatDateUtc(existing.customEndDate)
        : null;

    const periodChanged =
      !existing ||
      hasExplicitMonthDay ||
      dto.financialYearType !== undefined ||
      dto.customStartDate !== undefined ||
      dto.customEndDate !== undefined ||
      dto.referenceYear !== undefined;

    let activePeriodStart: Date;
    let activePeriodEnd: Date;
    let activeLeaveYear: number;

    if (periodChanged) {
      const period =
        !hasExplicitMonthDay && hasExplicitCustomDates
          ? this.computePeriodForType(
              FinancialYearType.CUSTOM,
              todayInTz,
              customStartStr,
              customEndStr,
              dto.referenceYear,
            )
          : this.computePeriodFromMonthDay(
              startMonth,
              startDay,
              endMonth,
              endDay,
              todayInTz,
              dto.referenceYear,
            );
      activePeriodStart = this.parseDateUtc(period.startDate);
      activePeriodEnd = this.parseDateUtc(period.endDate);
      activeLeaveYear = period.leaveYear;
    } else {
      activePeriodStart = existing.activePeriodStart;
      activePeriodEnd = existing.activePeriodEnd;
      activeLeaveYear = existing.activeLeaveYear;
    }

    const settlementPolicy =
      dto.settlementPolicy ?? existing?.settlementPolicy ?? LeaveSettlementPolicyType.RESET_LAPSE;

    const encashmentFormulaType =
      dto.encashmentFormulaType !== undefined
        ? dto.encashmentFormulaType
        : existing?.encashmentFormulaType ?? null;
    const encashmentDailyRate =
      dto.encashmentDailyRate !== undefined
        ? dto.encashmentDailyRate
        : existing?.encashmentDailyRate ?? null;
    const encashmentMonthlySalary =
      dto.encashmentMonthlySalary !== undefined
        ? dto.encashmentMonthlySalary
        : existing?.encashmentMonthlySalary ?? null;
    const encashmentSalaryDivisor =
      dto.encashmentSalaryDivisor !== undefined
        ? dto.encashmentSalaryDivisor
        : existing?.encashmentSalaryDivisor ?? null;
    const encashmentMultiplier =
      dto.encashmentMultiplier !== undefined
        ? dto.encashmentMultiplier
        : existing?.encashmentMultiplier ?? 1;
    const encashmentCurrency =
      (dto.encashmentCurrency ?? existing?.encashmentCurrency ?? 'INR').trim().toUpperCase() || 'INR';

    if (settlementPolicy === LeaveSettlementPolicyType.ENCASHMENT) {
      if (!encashmentFormulaType) {
        throw new AppException(
          ErrorCodes.VALIDATION_FAILED,
          'Please configure an encashment calculation method (Fixed Daily Rate or Salary Divisor) before activating Year-End Encashment.',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (encashmentFormulaType === EncashmentFormulaType.FIXED_DAILY_RATE) {
        if (encashmentDailyRate === null || encashmentDailyRate <= 0) {
          throw new AppException(
            ErrorCodes.VALIDATION_FAILED,
            'Encashment daily rate must be greater than 0 when using Fixed Daily Rate.',
            HttpStatus.BAD_REQUEST,
          );
        }
      }
      if (encashmentFormulaType === EncashmentFormulaType.SALARY_DIVISOR) {
        if (encashmentSalaryDivisor === null || encashmentSalaryDivisor <= 0) {
          throw new AppException(
            ErrorCodes.VALIDATION_FAILED,
            'Salary divisor must be explicitly configured (> 0) when using Salary Divisor calculation.',
            HttpStatus.BAD_REQUEST,
          );
        }
      }
    }

    const saved = await this.prisma.$transaction(async (tx) => {
      const upserted = await tx.leaveYearConfig.update({
        where: { companyId },
        data: {
          financialYearType: fyType,
          startMonth,
          startDay,
          endMonth,
          endDay,
          customStartDate:
            fyType === FinancialYearType.CUSTOM && customStartStr
              ? this.parseDateUtc(customStartStr)
              : null,
          customEndDate:
            fyType === FinancialYearType.CUSTOM && customEndStr
              ? this.parseDateUtc(customEndStr)
              : null,
          activePeriodStart,
          activePeriodEnd,
          activeLeaveYear,
          timezone,
          settlementPolicy,
          encashmentFormulaType,
          encashmentDailyRate,
          encashmentMonthlySalary,
          encashmentSalaryDivisor,
          encashmentMultiplier,
          encashmentCurrency,
          updatedByUserId: actor.userId || null,
          updatedByName: dto.updatedByName?.trim() || actor.name || 'Administrator',
        },
      });

      const action =
        existing.settlementPolicy !== settlementPolicy && !periodChanged
          ? 'UPDATED_POLICY'
          : existing.settlementPolicy === settlementPolicy && periodChanged
          ? 'UPDATED_LEAVE_YEAR'
          : 'UPDATED_CONFIG';

      await tx.leaveYearConfigAudit.create({
        data: {
          companyId,
          action,
          previousValue: {
            companyName: existing.companyName,
            financialYearType: existing.financialYearType,
            startMonth: existing.startMonth ?? existingMd.startMonth,
            startDay: existing.startDay ?? existingMd.startDay,
            endMonth: existing.endMonth ?? existingMd.endMonth,
            endDay: existing.endDay ?? existingMd.endDay,
            activePeriodStart: this.formatDateUtc(existing.activePeriodStart),
            activePeriodEnd: this.formatDateUtc(existing.activePeriodEnd),
            activeLeaveYear: existing.activeLeaveYear,
            timezone: existing.timezone,
            settlementPolicy: existing.settlementPolicy,
            encashmentFormulaType: existing.encashmentFormulaType,
            encashmentDailyRate: existing.encashmentDailyRate,
            encashmentMonthlySalary: existing.encashmentMonthlySalary,
            encashmentSalaryDivisor: existing.encashmentSalaryDivisor,
            encashmentMultiplier: existing.encashmentMultiplier,
            encashmentCurrency: existing.encashmentCurrency,
          } as Prisma.InputJsonValue,
          newValue: {
            companyName: upserted.companyName,
            financialYearType: upserted.financialYearType,
            startMonth: upserted.startMonth,
            startDay: upserted.startDay,
            endMonth: upserted.endMonth,
            endDay: upserted.endDay,
            activePeriodStart: this.formatDateUtc(upserted.activePeriodStart),
            activePeriodEnd: this.formatDateUtc(upserted.activePeriodEnd),
            activeLeaveYear: upserted.activeLeaveYear,
            timezone: upserted.timezone,
            settlementPolicy: upserted.settlementPolicy,
            encashmentFormulaType: upserted.encashmentFormulaType,
            encashmentDailyRate: upserted.encashmentDailyRate,
            encashmentMonthlySalary: upserted.encashmentMonthlySalary,
            encashmentSalaryDivisor: upserted.encashmentSalaryDivisor,
            encashmentMultiplier: upserted.encashmentMultiplier,
            encashmentCurrency: upserted.encashmentCurrency,
          } as Prisma.InputJsonValue,
          changedByUserId: actor.userId || null,
          changedByName: dto.updatedByName?.trim() || actor.name || 'Administrator',
          reason: dto.changeReason?.trim() || null,
        },
      });

      return upserted;
    });

    this.logger.log(
      `Leave year config saved for company=${companyId}: fyType=${saved.financialYearType}, policy=${saved.settlementPolicy}, period=${this.formatDateUtc(saved.activePeriodStart)}..${this.formatDateUtc(saved.activePeriodEnd)}`,
    );

    return this.enrichConfig(saved, now);
  }

  async listEmployeeEncashmentRates(companyId = 'DEFAULT') {
    const normId = this.normalizeCompanyId(companyId);
    return this.prisma.employeeEncashmentRate.findMany({
      where: { companyId: normId },
      orderBy: { employeeId: 'asc' },
    });
  }

  async upsertEmployeeEncashmentRate(
    dto: UpsertEmployeeEncashmentRateDto,
    actor: { userId?: string },
  ) {
    const companyId = this.normalizeCompanyId(dto.companyId);
    const employeeId = dto.employeeId.trim();
    if (
      (dto.monthlySalary === null || dto.monthlySalary === undefined) &&
      (dto.dailyRateOverride === null || dto.dailyRateOverride === undefined)
    ) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'Provide either monthlySalary or dailyRateOverride',
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.prisma.employeeEncashmentRate.upsert({
      where: { companyId_employeeId: { companyId, employeeId } },
      update: {
        ...(dto.monthlySalary !== undefined ? { monthlySalary: dto.monthlySalary } : {}),
        ...(dto.dailyRateOverride !== undefined ? { dailyRateOverride: dto.dailyRateOverride } : {}),
        ...(dto.currency !== undefined ? { currency: dto.currency.trim().toUpperCase() } : {}),
        updatedByUserId: actor.userId || null,
      },
      create: {
        companyId,
        employeeId,
        monthlySalary: dto.monthlySalary ?? null,
        dailyRateOverride: dto.dailyRateOverride ?? null,
        currency: (dto.currency || 'INR').trim().toUpperCase(),
        updatedByUserId: actor.userId || null,
      },
    });
  }

  private computeDailyEncashmentRate(
    config: EnrichedLeaveYearConfig,
    empRate?: { monthlySalary: number | null; dailyRateOverride: number | null; currency: string } | null,
  ): {
    ok: boolean;
    dailyRate: number | null;
    currency: string;
    details: Record<string, any>;
    error?: string;
  } {
    const currency = empRate?.currency || config.encashmentCurrency || 'INR';
    const multiplier = config.encashmentMultiplier ?? 1;

    if (empRate?.dailyRateOverride !== null && empRate?.dailyRateOverride !== undefined && empRate.dailyRateOverride > 0) {
      const rate = Number((empRate.dailyRateOverride * multiplier).toFixed(4));
      return {
        ok: true,
        dailyRate: rate,
        currency,
        details: {
          method: 'EMPLOYEE_DAILY_OVERRIDE',
          baseDailyRate: empRate.dailyRateOverride,
          multiplier,
          effectiveDailyRate: rate,
        },
      };
    }

    if (config.encashmentFormulaType === EncashmentFormulaType.FIXED_DAILY_RATE) {
      if (!config.encashmentDailyRate || config.encashmentDailyRate <= 0) {
        return {
          ok: false,
          dailyRate: null,
          currency,
          details: { method: 'FIXED_DAILY_RATE' },
          error: 'Organization fixed daily encashment rate is not configured',
        };
      }
      const rate = Number((config.encashmentDailyRate * multiplier).toFixed(4));
      return {
        ok: true,
        dailyRate: rate,
        currency,
        details: {
          method: 'FIXED_DAILY_RATE',
          baseDailyRate: config.encashmentDailyRate,
          multiplier,
          effectiveDailyRate: rate,
        },
      };
    }

    if (config.encashmentFormulaType === EncashmentFormulaType.SALARY_DIVISOR) {
      const salary = empRate?.monthlySalary ?? config.encashmentMonthlySalary;
      const divisor = config.encashmentSalaryDivisor;
      if (!divisor || divisor <= 0) {
        return {
          ok: false,
          dailyRate: null,
          currency,
          details: { method: 'SALARY_DIVISOR' },
          error: 'Salary divisor is not configured',
        };
      }
      if (!salary || salary <= 0) {
        return {
          ok: false,
          dailyRate: null,
          currency,
          details: { method: 'SALARY_DIVISOR', divisor },
          error: 'Employee monthly salary or organization default monthly salary is not configured',
        };
      }
      const rate = Number(((salary * multiplier) / divisor).toFixed(4));
      return {
        ok: true,
        dailyRate: rate,
        currency,
        details: {
          method: 'SALARY_DIVISOR',
          monthlySalary: salary,
          salarySource: empRate?.monthlySalary ? 'EMPLOYEE_RATE' : 'ORG_DEFAULT',
          divisor,
          multiplier,
          effectiveDailyRate: rate,
        },
      };
    }

    return {
      ok: false,
      dailyRate: null,
      currency,
      details: {},
      error: 'Encashment calculation rule is not configured',
    };
  }

  private isPolicyEligibleForSettlement(
    policy: LeavePolicy,
    settlementPolicy: LeaveSettlementPolicyType,
  ): { eligible: boolean; reason: string } {
    if (!policy.isActive) {
      return { eligible: false, reason: 'Leave type policy is inactive' };
    }
    if (policy.leaveType === LeaveType.UNPAID) {
      return { eligible: false, reason: 'Unpaid leave (LOP) has no carry-forward or encashment balance' };
    }
    if (policy.leaveType === LeaveType.COMP_OFF) {
      return {
        eligible: false,
        reason: 'Comp-Off credits are governed by the Comp-Off credit wallet and expiry rules',
      };
    }

    if (settlementPolicy === LeaveSettlementPolicyType.RESET_LAPSE) {
      return policy.allowYearEndReset
        ? { eligible: true, reason: 'Eligible for year-end lapse/reset' }
        : { eligible: false, reason: `${policy.displayName} is excluded from year-end reset` };
    }
    if (settlementPolicy === LeaveSettlementPolicyType.CARRY_FORWARD) {
      return policy.allowCarryForward
        ? { eligible: true, reason: 'Eligible for year-end carry forward' }
        : { eligible: false, reason: `${policy.displayName} is not eligible for carry forward` };
    }
    return policy.allowEncashment
      ? { eligible: true, reason: 'Eligible for year-end encashment' }
      : { eligible: false, reason: `${policy.displayName} is not eligible for encashment` };
  }

  private async gatherSettlementEmployeesAndBalances(
    companyId: string,
    leaveYear: number,
  ): Promise<{
    employees: Array<{
      employeeId: string;
      fullName: string;
      employmentStatus: string;
      dateOfJoining: string | null;
    }>;
    balanceMap: Map<string, any>;
    rateMap: Map<string, any>;
  }> {
    const [providerEmployees, yearBalances, empRates] = await Promise.all([
      this.employeeProvider.listEmployeesForSettlement
        ? this.employeeProvider.listEmployeesForSettlement(companyId)
        : Promise.resolve([] as EmployeeSettlementSummary[]),
      this.prisma.leaveBalance.findMany({
        where: { year: leaveYear },
      }),
      this.prisma.employeeEncashmentRate.findMany({
        where: { companyId },
      }),
    ]);

    const empMap = new Map<
      string,
      {
        employeeId: string;
        fullName: string;
        employmentStatus: string;
        dateOfJoining: string | null;
      }
    >();

    for (const e of providerEmployees) {
      if (!e.employeeCode) continue;
      empMap.set(e.employeeCode, {
        employeeId: e.employeeCode,
        fullName: e.fullName || e.employeeCode,
        employmentStatus: (e.employmentStatus || 'ACTIVE').toUpperCase(),
        dateOfJoining: e.dateOfJoining ? e.dateOfJoining.slice(0, 10) : null,
      });
    }

    // Include any employee who has LeaveBalance rows for this year (even if employee-service was unreachable or in unit tests)
    for (const b of yearBalances) {
      if (b.companyId && b.companyId !== companyId && companyId !== 'DEFAULT') {
        continue;
      }
      if (!empMap.has(b.employeeId)) {
        empMap.set(b.employeeId, {
          employeeId: b.employeeId,
          fullName: b.employeeId,
          employmentStatus: 'ACTIVE',
          dateOfJoining: null,
        });
      }
    }

    const balanceMap = new Map<string, any>();
    for (const b of yearBalances) {
      balanceMap.set(`${b.employeeId}:${b.leaveType}`, b);
    }

    const rateMap = new Map<string, any>();
    for (const r of empRates) {
      rateMap.set(r.employeeId, r);
    }

    return {
      employees: Array.from(empMap.values()).sort((a, b) => a.employeeId.localeCompare(b.employeeId)),
      balanceMap,
      rateMap,
    };
  }

  async previewYearEndSettlement(
    companyId = 'DEFAULT',
    now: Date = new Date(),
  ): Promise<{
    config: EnrichedLeaveYearConfig;
    items: SettlementPreviewItem[];
    summary: {
      totalEmployees: number;
      eligibleEntries: number;
      ineligibleEntries: number;
      totalLapsedDays: number;
      totalCarriedForwardDays: number;
      totalEncashedDays: number;
      totalEncashmentAmount: number;
      currency: string;
    };
  }> {
    const config = await this.getCompanyConfig(companyId, now);
    const policies = await this.policyService.getPolicies(true);
    const { employees, balanceMap, rateMap } = await this.gatherSettlementEmployeesAndBalances(
      config.companyId,
      config.currentLeaveYear,
    );

    const items: SettlementPreviewItem[] = [];
    let totalLapsedDays = 0;
    let totalCarriedForwardDays = 0;
    let totalEncashedDays = 0;
    let totalEncashmentAmount = 0;
    let eligibleEntries = 0;
    let ineligibleEntries = 0;

    for (const emp of employees) {
      const joinedAfterPeriod = Boolean(emp.dateOfJoining && emp.dateOfJoining > config.leaveYearEndDate);
      const isTerminated = emp.employmentStatus === 'TERMINATED';

      for (const policy of policies) {
        if (policy.leaveType === LeaveType.UNPAID || policy.leaveType === LeaveType.COMP_OFF) {
          continue;
        }
        const bal = balanceMap.get(`${emp.employeeId}:${policy.leaveType}`);
        const openingAllocatedDays =
          bal !== undefined ? bal.allocatedDays : policy.annualQuotaDays ?? 0;
        const usedDays = bal?.usedDays ?? 0;
        const pendingDays = bal?.pendingDays ?? 0;
        const remainingDays = Math.max(
          0,
          Number((openingAllocatedDays - usedDays - pendingDays).toFixed(2)),
        );
        const freshNextQuota = !isTerminated && !joinedAfterPeriod ? (policy.annualQuotaDays ?? 0) : 0;

        if (joinedAfterPeriod) {
          ineligibleEntries += 1;
          items.push({
            employeeId: emp.employeeId,
            employeeName: emp.fullName,
            employmentStatus: emp.employmentStatus,
            leaveType: policy.leaveType,
            leaveTypeDisplayName: policy.displayName,
            openingAllocatedDays,
            usedDays,
            pendingDays,
            remainingDays,
            eligible: false,
            eligibilityReason: `Joined on ${emp.dateOfJoining}, after leave year end (${config.leaveYearEndDate})`,
            projectedAction: YearEndTransactionType.SKIPPED_INELIGIBLE,
            newlyAllocatedDays: 0,
            carriedForwardDays: 0,
            lapsedDays: 0,
            encashedDays: 0,
            dailyRateUsed: null,
            encashmentAmount: 0,
            currency: config.encashmentCurrency,
          });
          continue;
        }

        const elig = this.isPolicyEligibleForSettlement(policy, config.settlementPolicy);

        if (
          !elig.eligible ||
          (isTerminated && config.settlementPolicy === LeaveSettlementPolicyType.CARRY_FORWARD)
        ) {
          ineligibleEntries += 1;
          items.push({
            employeeId: emp.employeeId,
            employeeName: emp.fullName,
            employmentStatus: emp.employmentStatus,
            leaveType: policy.leaveType,
            leaveTypeDisplayName: policy.displayName,
            openingAllocatedDays,
            usedDays,
            pendingDays,
            remainingDays,
            eligible: false,
            eligibilityReason: isTerminated
              ? 'Terminated employee is ineligible for carry-forward'
              : elig.reason,
            projectedAction: YearEndTransactionType.SKIPPED_INELIGIBLE,
            newlyAllocatedDays: freshNextQuota,
            carriedForwardDays: 0,
            lapsedDays: 0,
            encashedDays: 0,
            dailyRateUsed: null,
            encashmentAmount: 0,
            currency: config.encashmentCurrency,
          });
          continue;
        }

        eligibleEntries += 1;

        if (config.settlementPolicy === LeaveSettlementPolicyType.RESET_LAPSE) {
          totalLapsedDays = Number((totalLapsedDays + remainingDays).toFixed(2));
          items.push({
            employeeId: emp.employeeId,
            employeeName: emp.fullName,
            employmentStatus: emp.employmentStatus,
            leaveType: policy.leaveType,
            leaveTypeDisplayName: policy.displayName,
            openingAllocatedDays,
            usedDays,
            pendingDays,
            remainingDays,
            eligible: true,
            eligibilityReason: elig.reason,
            projectedAction: YearEndTransactionType.LAPSED,
            newlyAllocatedDays: freshNextQuota,
            carriedForwardDays: 0,
            lapsedDays: remainingDays,
            encashedDays: 0,
            dailyRateUsed: null,
            encashmentAmount: 0,
            currency: config.encashmentCurrency,
          });
        } else if (config.settlementPolicy === LeaveSettlementPolicyType.CARRY_FORWARD) {
          const carried =
            policy.maxCarryForwardDays !== null && policy.maxCarryForwardDays !== undefined
              ? Math.min(remainingDays, policy.maxCarryForwardDays)
              : remainingDays;
          const lapsed = Number(Math.max(0, remainingDays - carried).toFixed(2));
          totalCarriedForwardDays = Number((totalCarriedForwardDays + carried).toFixed(2));
          totalLapsedDays = Number((totalLapsedDays + lapsed).toFixed(2));
          items.push({
            employeeId: emp.employeeId,
            employeeName: emp.fullName,
            employmentStatus: emp.employmentStatus,
            leaveType: policy.leaveType,
            leaveTypeDisplayName: policy.displayName,
            openingAllocatedDays,
            usedDays,
            pendingDays,
            remainingDays,
            eligible: true,
            eligibilityReason: elig.reason,
            projectedAction: YearEndTransactionType.CARRIED_FORWARD,
            newlyAllocatedDays: freshNextQuota,
            carriedForwardDays: carried,
            lapsedDays: lapsed,
            encashedDays: 0,
            dailyRateUsed: null,
            encashmentAmount: 0,
            currency: config.encashmentCurrency,
          });
        } else {
          // ENCASHMENT
          const encashed =
            policy.maxEncashmentDays !== null && policy.maxEncashmentDays !== undefined
              ? Math.min(remainingDays, policy.maxEncashmentDays)
              : remainingDays;
          const lapsed = Number(Math.max(0, remainingDays - encashed).toFixed(2));
          const empRate = rateMap.get(emp.employeeId);
          const rateResult =
            encashed > 0
              ? this.computeDailyEncashmentRate(config, empRate)
              : { ok: true, dailyRate: 0, currency: config.encashmentCurrency, details: {} };
          const amount =
            rateResult.ok && rateResult.dailyRate !== null
              ? Number((encashed * rateResult.dailyRate).toFixed(2))
              : 0;
          totalEncashedDays = Number((totalEncashedDays + encashed).toFixed(2));
          totalLapsedDays = Number((totalLapsedDays + lapsed).toFixed(2));
          totalEncashmentAmount = Number((totalEncashmentAmount + amount).toFixed(2));
          items.push({
            employeeId: emp.employeeId,
            employeeName: emp.fullName,
            employmentStatus: emp.employmentStatus,
            leaveType: policy.leaveType,
            leaveTypeDisplayName: policy.displayName,
            openingAllocatedDays,
            usedDays,
            pendingDays,
            remainingDays,
            eligible: rateResult.ok,
            eligibilityReason: rateResult.ok
              ? elig.reason
              : rateResult.error || 'Missing encashment calculation rate',
            projectedAction: rateResult.ok
              ? YearEndTransactionType.ENCASHED
              : YearEndTransactionType.FAILED,
            newlyAllocatedDays: freshNextQuota,
            carriedForwardDays: 0,
            lapsedDays: lapsed,
            encashedDays: encashed,
            dailyRateUsed: rateResult.dailyRate,
            encashmentAmount: amount,
            currency: rateResult.currency,
          });
        }
      }
    }

    return {
      config,
      items,
      summary: {
        totalEmployees: employees.length,
        eligibleEntries,
        ineligibleEntries,
        totalLapsedDays,
        totalCarriedForwardDays,
        totalEncashedDays,
        totalEncashmentAmount,
        currency: config.encashmentCurrency,
      },
    };
  }

  async executeYearEndSettlement(
    dto: ExecuteYearEndSettlementDto,
    triggeredBy: 'ADMIN' | 'SCHEDULER',
    actor?: { userId?: string; name?: string },
    now: Date = new Date(),
  ) {
    const config = await this.getCompanyConfig(dto.companyId || 'DEFAULT', now);
    const targetLeaveYearKey = dto.leaveYearKey?.trim() || config.currentLeaveYearKey;

    if (!dto.allowEarlyClose && !config.isCurrentPeriodEnded && targetLeaveYearKey === config.currentLeaveYearKey) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `Leave year "${config.currentLeaveYearLabel}" ends on ${config.leaveYearEndDate} and has not ended yet. Confirm early settlement if you intend to settle before year-end.`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const existingRun = await this.prisma.leaveYearEndRun.findUnique({
      where: {
        companyId_leaveYearKey: {
          companyId: config.companyId,
          leaveYearKey: targetLeaveYearKey,
        },
      },
    });

    if (existingRun?.status === YearEndRunStatus.COMPLETED) {
      throw new AppException(
        ErrorCodes.CONFLICT,
        `Year-end settlement for ${config.companyId} (${targetLeaveYearKey}) has already been completed.`,
        HttpStatus.CONFLICT,
      );
    }

    const policies = await this.policyService.getPolicies(true);
    const { employees, balanceMap, rateMap } = await this.gatherSettlementEmployeesAndBalances(
      config.companyId,
      config.currentLeaveYear,
    );

    const run = existingRun
      ? await this.prisma.leaveYearEndRun.update({
          where: { id: existingRun.id },
          data: {
            status: YearEndRunStatus.IN_PROGRESS,
            policyApplied: config.settlementPolicy,
            triggeredBy,
            triggeredByUserId: actor?.userId || null,
            triggeredByName: dto.triggeredByName?.trim() || actor?.name || triggeredBy,
            totalEmployees: employees.length,
            errorSummary: null,
          },
        })
      : await this.prisma.leaveYearEndRun.create({
          data: {
            companyId: config.companyId,
            leaveYearKey: targetLeaveYearKey,
            leaveYearLabel: config.currentLeaveYearLabel,
            periodStartDate: this.parseDateUtc(config.leaveYearStartDate),
            periodEndDate: this.parseDateUtc(config.leaveYearEndDate),
            nextLeaveYear: config.nextLeaveYear,
            policyApplied: config.settlementPolicy,
            status: YearEndRunStatus.IN_PROGRESS,
            triggeredBy,
            triggeredByUserId: actor?.userId || null,
            triggeredByName: dto.triggeredByName?.trim() || actor?.name || triggeredBy,
            totalEmployees: employees.length,
          },
        });

    const errors: string[] = [];

    for (const emp of employees) {
      const joinedAfterPeriod = Boolean(emp.dateOfJoining && emp.dateOfJoining > config.leaveYearEndDate);
      const isTerminated = emp.employmentStatus === 'TERMINATED';

      for (const policy of policies) {
        if (policy.leaveType === LeaveType.UNPAID || policy.leaveType === LeaveType.COMP_OFF) {
          continue;
        }

        try {
          await this.prisma.$transaction(async (tx) => {
            const alreadySettled = await tx.leaveYearEndTransaction.findUnique({
              where: {
                companyId_leaveYearKey_employeeId_leaveType: {
                  companyId: config.companyId,
                  leaveYearKey: targetLeaveYearKey,
                  employeeId: emp.employeeId,
                  leaveType: policy.leaveType,
                },
              },
            });

            if (alreadySettled && alreadySettled.transactionType !== YearEndTransactionType.FAILED) {
              // Idempotency: never duplicate already-processed employee+leaveType records
              return;
            }

            const bal = balanceMap.get(`${emp.employeeId}:${policy.leaveType}`);
            const openingAllocatedDays =
              bal !== undefined ? bal.allocatedDays : policy.annualQuotaDays ?? 0;
            const usedDays = bal?.usedDays ?? 0;
            const pendingDays = bal?.pendingDays ?? 0;
            const remainingDays = Math.max(
              0,
              Number((openingAllocatedDays - usedDays - pendingDays).toFixed(2)),
            );
            const freshNextQuota = !isTerminated && !joinedAfterPeriod ? (policy.annualQuotaDays ?? 0) : 0;

            if (joinedAfterPeriod) {
              await this.upsertTransaction(tx, {
                runId: run.id,
                companyId: config.companyId,
                leaveYearKey: targetLeaveYearKey,
                leaveYear: config.currentLeaveYear,
                nextLeaveYear: config.nextLeaveYear,
                employeeId: emp.employeeId,
                employeeName: emp.fullName,
                leaveType: policy.leaveType,
                policyApplied: config.settlementPolicy,
                transactionType: YearEndTransactionType.SKIPPED_INELIGIBLE,
                openingAllocatedDays,
                usedDays,
                pendingDays,
                remainingDays,
                eligibleDays: 0,
                newlyAllocatedDays: 0,
                carriedForwardDays: 0,
                lapsedDays: 0,
                encashedDays: 0,
                dailyRateUsed: null,
                encashmentAmount: 0,
                currency: config.encashmentCurrency,
                paymentStatus: null,
                calculationDetails: null,
                notes: `Joined on ${emp.dateOfJoining} after leave year ended (${config.leaveYearEndDate})`,
              });
              return;
            }

            // Persist closing-year snapshot if active employee had no balance row yet
            if (!bal && !isTerminated) {
              await tx.leaveBalance.upsert({
                where: {
                  employeeId_year_leaveType: {
                    employeeId: emp.employeeId,
                    year: config.currentLeaveYear,
                    leaveType: policy.leaveType,
                  },
                },
                update: {},
                create: {
                  companyId: config.companyId,
                  employeeId: emp.employeeId,
                  year: config.currentLeaveYear,
                  leaveType: policy.leaveType,
                  allocatedDays: openingAllocatedDays,
                  newlyAllocatedDays: openingAllocatedDays,
                  carriedForwardDays: 0,
                  usedDays: 0,
                  pendingDays: 0,
                },
              });
            }

            const elig = this.isPolicyEligibleForSettlement(policy, config.settlementPolicy);
            if (
              !elig.eligible ||
              (isTerminated && config.settlementPolicy === LeaveSettlementPolicyType.CARRY_FORWARD)
            ) {
              if (!isTerminated && policy.annualQuotaDays !== null) {
                await this.allocateNextYearBalance(
                  tx,
                  config.companyId,
                  emp.employeeId,
                  config.nextLeaveYear,
                  policy.leaveType,
                  freshNextQuota,
                  0,
                );
              }
              await this.upsertTransaction(tx, {
                runId: run.id,
                companyId: config.companyId,
                leaveYearKey: targetLeaveYearKey,
                leaveYear: config.currentLeaveYear,
                nextLeaveYear: config.nextLeaveYear,
                employeeId: emp.employeeId,
                employeeName: emp.fullName,
                leaveType: policy.leaveType,
                policyApplied: config.settlementPolicy,
                transactionType: YearEndTransactionType.SKIPPED_INELIGIBLE,
                openingAllocatedDays,
                usedDays,
                pendingDays,
                remainingDays,
                eligibleDays: 0,
                newlyAllocatedDays: freshNextQuota,
                carriedForwardDays: 0,
                lapsedDays: 0,
                encashedDays: 0,
                dailyRateUsed: null,
                encashmentAmount: 0,
                currency: config.encashmentCurrency,
                paymentStatus: null,
                calculationDetails: null,
                notes: isTerminated
                  ? 'Terminated employee — no carry-forward or next-year allocation'
                  : elig.reason,
              });
              return;
            }

            if (config.settlementPolicy === LeaveSettlementPolicyType.RESET_LAPSE) {
              if (!isTerminated && policy.annualQuotaDays !== null) {
                await this.allocateNextYearBalance(
                  tx,
                  config.companyId,
                  emp.employeeId,
                  config.nextLeaveYear,
                  policy.leaveType,
                  freshNextQuota,
                  0,
                );
              }
              await this.upsertTransaction(tx, {
                runId: run.id,
                companyId: config.companyId,
                leaveYearKey: targetLeaveYearKey,
                leaveYear: config.currentLeaveYear,
                nextLeaveYear: config.nextLeaveYear,
                employeeId: emp.employeeId,
                employeeName: emp.fullName,
                leaveType: policy.leaveType,
                policyApplied: config.settlementPolicy,
                transactionType: YearEndTransactionType.LAPSED,
                openingAllocatedDays,
                usedDays,
                pendingDays,
                remainingDays,
                eligibleDays: remainingDays,
                newlyAllocatedDays: freshNextQuota,
                carriedForwardDays: 0,
                lapsedDays: remainingDays,
                encashedDays: 0,
                dailyRateUsed: null,
                encashmentAmount: 0,
                currency: config.encashmentCurrency,
                paymentStatus: null,
                calculationDetails: { policy: 'RESET_LAPSE' },
                notes: isTerminated
                  ? 'Terminated employee remaining balance lapsed'
                  : `Expired ${remainingDays} unused day(s); fresh next-year allocation = ${freshNextQuota} day(s)`,
              });
              return;
            }

            if (config.settlementPolicy === LeaveSettlementPolicyType.CARRY_FORWARD) {
              const carried =
                policy.maxCarryForwardDays !== null && policy.maxCarryForwardDays !== undefined
                  ? Math.min(remainingDays, policy.maxCarryForwardDays)
                  : remainingDays;
              const lapsed = Number(Math.max(0, remainingDays - carried).toFixed(2));

              await this.allocateNextYearBalance(
                tx,
                config.companyId,
                emp.employeeId,
                config.nextLeaveYear,
                policy.leaveType,
                freshNextQuota,
                carried,
              );

              await this.upsertTransaction(tx, {
                runId: run.id,
                companyId: config.companyId,
                leaveYearKey: targetLeaveYearKey,
                leaveYear: config.currentLeaveYear,
                nextLeaveYear: config.nextLeaveYear,
                employeeId: emp.employeeId,
                employeeName: emp.fullName,
                leaveType: policy.leaveType,
                policyApplied: config.settlementPolicy,
                transactionType: YearEndTransactionType.CARRIED_FORWARD,
                openingAllocatedDays,
                usedDays,
                pendingDays,
                remainingDays,
                eligibleDays: carried,
                newlyAllocatedDays: freshNextQuota,
                carriedForwardDays: carried,
                lapsedDays: lapsed,
                encashedDays: 0,
                dailyRateUsed: null,
                encashmentAmount: 0,
                currency: config.encashmentCurrency,
                paymentStatus: null,
                calculationDetails: {
                  policy: 'CARRY_FORWARD',
                  maxCarryForwardDays: policy.maxCarryForwardDays,
                  nextYearTotalAllocation: Number((freshNextQuota + carried).toFixed(2)),
                },
                notes: `Carried forward ${carried} day(s) + new allocation ${freshNextQuota} day(s) = ${Number((freshNextQuota + carried).toFixed(2))} day(s)`,
              });
              return;
            }

            // Policy 3: ENCASHMENT
            const encashed =
              policy.maxEncashmentDays !== null && policy.maxEncashmentDays !== undefined
                ? Math.min(remainingDays, policy.maxEncashmentDays)
                : remainingDays;
            const lapsed = Number(Math.max(0, remainingDays - encashed).toFixed(2));
            const empRate = rateMap.get(emp.employeeId);
            const rateResult =
              encashed > 0
                ? this.computeDailyEncashmentRate(config, empRate)
                : { ok: true, dailyRate: 0, currency: config.encashmentCurrency, details: { method: 'ZERO_BALANCE' } };

            if (!rateResult.ok || rateResult.dailyRate === null) {
              throw new Error(rateResult.error || 'Failed to compute encashment rate');
            }

            const encashmentAmount = Number((encashed * rateResult.dailyRate).toFixed(2));

            if (!isTerminated && policy.annualQuotaDays !== null) {
              await this.allocateNextYearBalance(
                tx,
                config.companyId,
                emp.employeeId,
                config.nextLeaveYear,
                policy.leaveType,
                freshNextQuota,
                0,
              );
            }

            await this.upsertTransaction(tx, {
              runId: run.id,
              companyId: config.companyId,
              leaveYearKey: targetLeaveYearKey,
              leaveYear: config.currentLeaveYear,
              nextLeaveYear: config.nextLeaveYear,
              employeeId: emp.employeeId,
              employeeName: emp.fullName,
              leaveType: policy.leaveType,
              policyApplied: config.settlementPolicy,
              transactionType: YearEndTransactionType.ENCASHED,
              openingAllocatedDays,
              usedDays,
              pendingDays,
              remainingDays,
              eligibleDays: encashed,
              newlyAllocatedDays: freshNextQuota,
              carriedForwardDays: 0,
              lapsedDays: lapsed,
              encashedDays: encashed,
              dailyRateUsed: rateResult.dailyRate,
              encashmentAmount,
              currency: rateResult.currency,
              paymentStatus: encashed > 0 ? EncashmentPaymentStatus.PENDING : null,
              calculationDetails: rateResult.details,
              notes:
                encashed > 0
                  ? `Encashed ${encashed} day(s) @ ${rateResult.dailyRate} ${rateResult.currency}/day = ${encashmentAmount} ${rateResult.currency}`
                  : '0 unused days to encash; fresh next-year allocation applied',
            });
          });
        } catch (err) {
          const msg = `${emp.employeeId}/${policy.leaveType}: ${(err as Error).message}`;
          errors.push(msg);
          this.logger.error(`Year-end settlement failure for ${msg}`);
          await this.upsertTransaction(this.prisma, {
            runId: run.id,
            companyId: config.companyId,
            leaveYearKey: targetLeaveYearKey,
            leaveYear: config.currentLeaveYear,
            nextLeaveYear: config.nextLeaveYear,
            employeeId: emp.employeeId,
            employeeName: emp.fullName,
            leaveType: policy.leaveType,
            policyApplied: config.settlementPolicy,
            transactionType: YearEndTransactionType.FAILED,
            openingAllocatedDays: 0,
            usedDays: 0,
            pendingDays: 0,
            remainingDays: 0,
            eligibleDays: 0,
            newlyAllocatedDays: 0,
            carriedForwardDays: 0,
            lapsedDays: 0,
            encashedDays: 0,
            dailyRateUsed: null,
            encashmentAmount: 0,
            currency: config.encashmentCurrency,
            paymentStatus: null,
            calculationDetails: null,
            notes: (err as Error).message.slice(0, 490),
          });
        }
      }
    }

    // Aggregate totals from transactions
    const txRows = await this.prisma.leaveYearEndTransaction.findMany({
      where: { runId: run.id },
    });

    const processedEntries = txRows.filter(
      (t) =>
        t.transactionType === YearEndTransactionType.LAPSED ||
        t.transactionType === YearEndTransactionType.CARRIED_FORWARD ||
        t.transactionType === YearEndTransactionType.ENCASHED,
    ).length;
    const skippedEntries = txRows.filter(
      (t) => t.transactionType === YearEndTransactionType.SKIPPED_INELIGIBLE,
    ).length;
    const failedEntries = txRows.filter(
      (t) => t.transactionType === YearEndTransactionType.FAILED,
    ).length;

    const totalLapsedDays = Number(
      txRows.reduce((sum, t) => sum + (t.lapsedDays || 0), 0).toFixed(2),
    );
    const totalCarriedForwardDays = Number(
      txRows.reduce((sum, t) => sum + (t.carriedForwardDays || 0), 0).toFixed(2),
    );
    const totalEncashedDays = Number(
      txRows.reduce((sum, t) => sum + (t.encashedDays || 0), 0).toFixed(2),
    );
    const totalEncashmentAmount = Number(
      txRows.reduce((sum, t) => sum + (t.encashmentAmount || 0), 0).toFixed(2),
    );

    const finalStatus =
      failedEntries === 0
        ? YearEndRunStatus.COMPLETED
        : processedEntries > 0 || skippedEntries > 0
        ? YearEndRunStatus.PARTIAL
        : YearEndRunStatus.FAILED;

    const updatedRun = await this.prisma.leaveYearEndRun.update({
      where: { id: run.id },
      data: {
        status: finalStatus,
        processedEntries,
        skippedEntries,
        failedEntries,
        totalLapsedDays,
        totalCarriedForwardDays,
        totalEncashedDays,
        totalEncashmentAmount,
        errorSummary: errors.length > 0 ? errors.join('; ') : null,
        completedAt: finalStatus === YearEndRunStatus.COMPLETED ? new Date() : null,
      },
    });

    // Advance company's active leave year only when COMPLETED for the currently active period
    if (
      finalStatus === YearEndRunStatus.COMPLETED &&
      targetLeaveYearKey === config.currentLeaveYearKey
    ) {
      await this.prisma.leaveYearConfig.update({
        where: { companyId: config.companyId },
        data: {
          activePeriodStart: this.parseDateUtc(config.nextLeaveYearStartDate),
          activePeriodEnd: this.parseDateUtc(config.nextLeaveYearEndDate),
          activeLeaveYear: config.nextLeaveYear,
          ...(config.financialYearType === FinancialYearType.CUSTOM
            ? {
                customStartDate: this.parseDateUtc(config.nextLeaveYearStartDate),
                customEndDate: this.parseDateUtc(config.nextLeaveYearEndDate),
              }
            : {}),
        },
      });
    }

    this.logger.log(
      `Year-end settlement run ${updatedRun.id} (${config.companyId}, ${targetLeaveYearKey}): status=${finalStatus}, processed=${processedEntries}, skipped=${skippedEntries}, failed=${failedEntries}`,
    );

    return updatedRun;
  }

  private async allocateNextYearBalance(
    tx: Prisma.TransactionClient,
    companyId: string,
    employeeId: string,
    nextYear: number,
    leaveType: LeaveType,
    freshQuota: number,
    carriedForwardDays: number,
  ) {
    const existing = await tx.leaveBalance.findUnique({
      where: {
        employeeId_year_leaveType: { employeeId, year: nextYear, leaveType },
      },
    });

    if (existing) {
      const baseNew =
        existing.newlyAllocatedDays !== null && existing.newlyAllocatedDays !== undefined
          ? existing.newlyAllocatedDays
          : existing.carriedForwardDays === 0
          ? existing.allocatedDays
          : freshQuota;
      const total = Number((baseNew + carriedForwardDays).toFixed(2));
      return tx.leaveBalance.update({
        where: { id: existing.id },
        data: {
          companyId,
          newlyAllocatedDays: baseNew,
          carriedForwardDays,
          allocatedDays: total,
        },
      });
    }

    const total = Number((freshQuota + carriedForwardDays).toFixed(2));
    return tx.leaveBalance.create({
      data: {
        companyId,
        employeeId,
        year: nextYear,
        leaveType,
        newlyAllocatedDays: freshQuota,
        carriedForwardDays,
        allocatedDays: total,
        usedDays: 0,
        pendingDays: 0,
      },
    });
  }

  private async upsertTransaction(
    db: PrismaService | Prisma.TransactionClient,
    data: {
      runId: string;
      companyId: string;
      leaveYearKey: string;
      leaveYear: number;
      nextLeaveYear: number;
      employeeId: string;
      employeeName: string;
      leaveType: LeaveType;
      policyApplied: LeaveSettlementPolicyType;
      transactionType: YearEndTransactionType;
      openingAllocatedDays: number;
      usedDays: number;
      pendingDays: number;
      remainingDays: number;
      eligibleDays: number;
      newlyAllocatedDays: number;
      carriedForwardDays: number;
      lapsedDays: number;
      encashedDays: number;
      dailyRateUsed: number | null;
      encashmentAmount: number;
      currency: string;
      paymentStatus: EncashmentPaymentStatus | null;
      calculationDetails: Record<string, any> | null;
      notes: string;
    },
  ) {
    const calcJson = data.calculationDetails
      ? (data.calculationDetails as Prisma.InputJsonValue)
      : Prisma.JsonNull;

    return db.leaveYearEndTransaction.upsert({
      where: {
        companyId_leaveYearKey_employeeId_leaveType: {
          companyId: data.companyId,
          leaveYearKey: data.leaveYearKey,
          employeeId: data.employeeId,
          leaveType: data.leaveType,
        },
      },
      update: {
        runId: data.runId,
        policyApplied: data.policyApplied,
        transactionType: data.transactionType,
        openingAllocatedDays: data.openingAllocatedDays,
        usedDays: data.usedDays,
        pendingDays: data.pendingDays,
        remainingDays: data.remainingDays,
        eligibleDays: data.eligibleDays,
        newlyAllocatedDays: data.newlyAllocatedDays,
        carriedForwardDays: data.carriedForwardDays,
        lapsedDays: data.lapsedDays,
        encashedDays: data.encashedDays,
        dailyRateUsed: data.dailyRateUsed,
        encashmentAmount: data.encashmentAmount,
        currency: data.currency,
        paymentStatus: data.paymentStatus,
        calculationDetails: calcJson,
        notes: data.notes,
        processedAt: new Date(),
      },
      create: {
        runId: data.runId,
        companyId: data.companyId,
        leaveYearKey: data.leaveYearKey,
        leaveYear: data.leaveYear,
        nextLeaveYear: data.nextLeaveYear,
        employeeId: data.employeeId,
        employeeName: data.employeeName,
        leaveType: data.leaveType,
        policyApplied: data.policyApplied,
        transactionType: data.transactionType,
        openingAllocatedDays: data.openingAllocatedDays,
        usedDays: data.usedDays,
        pendingDays: data.pendingDays,
        remainingDays: data.remainingDays,
        eligibleDays: data.eligibleDays,
        newlyAllocatedDays: data.newlyAllocatedDays,
        carriedForwardDays: data.carriedForwardDays,
        lapsedDays: data.lapsedDays,
        encashedDays: data.encashedDays,
        dailyRateUsed: data.dailyRateUsed,
        encashmentAmount: data.encashmentAmount,
        currency: data.currency,
        paymentStatus: data.paymentStatus,
        calculationDetails: calcJson,
        notes: data.notes,
      },
    });
  }

  async getProcessingRuns(companyId = 'DEFAULT') {
    const normId = this.normalizeCompanyId(companyId);
    return this.prisma.leaveYearEndRun.findMany({
      where: { companyId: normId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getTransactions(filters: {
    companyId?: string;
    leaveYearKey?: string;
    employeeId?: string;
    transactionType?: YearEndTransactionType;
  }) {
    const companyId = this.normalizeCompanyId(filters.companyId);
    return this.prisma.leaveYearEndTransaction.findMany({
      where: {
        companyId,
        ...(filters.leaveYearKey ? { leaveYearKey: filters.leaveYearKey } : {}),
        ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
        ...(filters.transactionType ? { transactionType: filters.transactionType } : {}),
      },
      orderBy: [{ processedAt: 'desc' }, { employeeId: 'asc' }],
    });
  }

  async updateEncashmentPaymentStatus(
    transactionId: string,
    dto: UpdateEncashmentPaymentDto,
  ) {
    const txRecord = await this.prisma.leaveYearEndTransaction.findUnique({
      where: { id: transactionId },
    });
    if (!txRecord) {
      throw new AppException(ErrorCodes.NOT_FOUND, 'Year-end transaction not found', HttpStatus.NOT_FOUND);
    }
    if (txRecord.transactionType !== YearEndTransactionType.ENCASHED) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'Payment status can only be updated on ENCASHED transactions',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.prisma.leaveYearEndTransaction.update({
      where: { id: transactionId },
      data: {
        paymentStatus: dto.paymentStatus,
        ...(dto.paymentReference !== undefined ? { paymentReference: dto.paymentReference.trim() || null } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes.trim() || txRecord.notes } : {}),
        paidAt: dto.paymentStatus === EncashmentPaymentStatus.PAID ? new Date() : txRecord.paidAt,
      },
    });
  }

  async getAuditLogs(companyId = 'DEFAULT') {
    const normId = this.normalizeCompanyId(companyId);
    return this.prisma.leaveYearConfigAudit.findMany({
      where: { companyId: normId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async processAllEndedCompanyYears(now: Date = new Date()): Promise<{
    checkedCompanies: number;
    processedCompanies: number;
    failedCompanies: number;
  }> {
    const companies = await this.listCompanies(now);
    let processedCompanies = 0;
    let failedCompanies = 0;

    for (const company of companies) {
      if (!company.isCurrentPeriodEnded) continue;
      try {
        await this.executeYearEndSettlement(
          {
            companyId: company.companyId,
            leaveYearKey: company.currentLeaveYearKey,
            allowEarlyClose: false,
            triggeredByName: 'Automated Year-End Scheduler',
          },
          'SCHEDULER',
          undefined,
          now,
        );
        processedCompanies += 1;
      } catch (err) {
        // Skip conflict if already completed
        if ((err as any)?.getStatus?.() === HttpStatus.CONFLICT) {
          continue;
        }
        failedCompanies += 1;
        this.logger.error(
          `Automated year-end processing failed for ${company.companyId}: ${(err as Error).message}`,
        );
      }
    }

    return {
      checkedCompanies: companies.length,
      processedCompanies,
      failedCompanies,
    };
  }
}
