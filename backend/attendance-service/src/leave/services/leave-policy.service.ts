import { HttpStatus, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { LeaveDayType, LeavePolicy, LeaveType } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/exceptions/app.exception';
import { ErrorCodes } from '../../common/constants/error-codes';
import { CreatePublicHolidayDto, UpdateLeavePolicyDto } from '../dto/leave.dto';

export interface LeaveDaysBreakdown {
  totalDays: number;
  calendarDays: number;
  excludedWeekends: number;
  excludedHolidays: number;
  holidayNames: string[];
}

const DEFAULT_POLICIES: Array<{
  leaveType: LeaveType;
  displayName: string;
  description: string;
  annualQuotaDays: number | null;
  allowHalfDay: boolean;
  minAdvanceNoticeDays: number;
  maxConsecutiveDays: number | null;
  excludeWeekends: boolean;
  excludeHolidays: boolean;
  compOffExpiryDays: number | null;
  allowYearEndReset: boolean;
  allowCarryForward: boolean;
  allowEncashment: boolean;
  maxCarryForwardDays: number | null;
  maxEncashmentDays: number | null;
}> = [
  {
    leaveType: LeaveType.CASUAL,
    displayName: 'Casual Leave',
    description: 'Short-term personal leave for planned or urgent personal matters.',
    annualQuotaDays: 12,
    allowHalfDay: true,
    minAdvanceNoticeDays: 0,
    maxConsecutiveDays: 5,
    excludeWeekends: true,
    excludeHolidays: true,
    compOffExpiryDays: null,
    allowYearEndReset: true,
    allowCarryForward: true,
    allowEncashment: true,
    maxCarryForwardDays: null,
    maxEncashmentDays: null,
  },
  {
    leaveType: LeaveType.SICK,
    displayName: 'Sick Leave',
    description: 'Medical and health-related absence.',
    annualQuotaDays: 6,
    allowHalfDay: true,
    minAdvanceNoticeDays: 0,
    maxConsecutiveDays: null,
    excludeWeekends: true,
    excludeHolidays: true,
    compOffExpiryDays: null,
    allowYearEndReset: true,
    allowCarryForward: false,
    allowEncashment: false,
    maxCarryForwardDays: null,
    maxEncashmentDays: null,
  },
  {
    leaveType: LeaveType.EARNED,
    displayName: 'Earned Leave',
    description: 'Planned vacation, privilege, or retroactive leave.',
    annualQuotaDays: 12,
    allowHalfDay: false,
    minAdvanceNoticeDays: 0,
    maxConsecutiveDays: 15,
    excludeWeekends: true,
    excludeHolidays: true,
    compOffExpiryDays: null,
    allowYearEndReset: true,
    allowCarryForward: true,
    allowEncashment: true,
    maxCarryForwardDays: null,
    maxEncashmentDays: null,
  },
  {
    leaveType: LeaveType.COMP_OFF,
    displayName: 'Compensatory Off',
    description: 'Leave redeemed from HR-approved Comp-Off credits earned on extra/weekend shifts.',
    annualQuotaDays: null,
    allowHalfDay: true,
    minAdvanceNoticeDays: 0,
    maxConsecutiveDays: null,
    excludeWeekends: true,
    excludeHolidays: true,
    compOffExpiryDays: null,
    allowYearEndReset: false,
    allowCarryForward: false,
    allowEncashment: false,
    maxCarryForwardDays: null,
    maxEncashmentDays: null,
  },
  {
    leaveType: LeaveType.UNPAID,
    displayName: 'Unpaid Leave (LOP)',
    description: 'Loss-of-pay leave when paid quotas and Comp-Off balances are exhausted.',
    annualQuotaDays: null,
    allowHalfDay: true,
    minAdvanceNoticeDays: 0,
    maxConsecutiveDays: null,
    excludeWeekends: true,
    excludeHolidays: true,
    compOffExpiryDays: null,
    allowYearEndReset: false,
    allowCarryForward: false,
    allowEncashment: false,
    maxCarryForwardDays: null,
    maxEncashmentDays: null,
  },
];

@Injectable()
export class LeavePolicyService implements OnModuleInit {
  private readonly logger = new Logger(LeavePolicyService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.ensureDefaultPolicies();
    } catch (err) {
      this.logger.warn(`Deferred default leave policy seeding: ${(err as Error).message}`);
    }
  }

  async ensureDefaultPolicies(): Promise<void> {
    for (const def of DEFAULT_POLICIES) {
      await this.prisma.leavePolicy.upsert({
        where: { leaveType: def.leaveType },
        update: {},
        create: def,
      });
    }
  }

  async getPolicies(includeInactive = false): Promise<LeavePolicy[]> {
    await this.ensureDefaultPolicies();
    return this.prisma.leavePolicy.findMany({
      where: includeInactive ? undefined : { isActive: true },
      orderBy: { leaveType: 'asc' },
    });
  }

  async getPolicyByType(leaveType: LeaveType): Promise<LeavePolicy> {
    await this.ensureDefaultPolicies();
    const policy = await this.prisma.leavePolicy.findUnique({
      where: { leaveType },
    });
    if (!policy) {
      throw new AppException(
        ErrorCodes.NOT_FOUND,
        `Leave policy for ${leaveType} not found`,
        HttpStatus.NOT_FOUND,
      );
    }
    return policy;
  }

  async updatePolicy(leaveType: LeaveType, dto: UpdateLeavePolicyDto): Promise<LeavePolicy> {
    await this.getPolicyByType(leaveType);
    return this.prisma.leavePolicy.update({
      where: { leaveType },
      data: {
        ...(dto.displayName !== undefined ? { displayName: dto.displayName.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.annualQuotaDays !== undefined ? { annualQuotaDays: dto.annualQuotaDays } : {}),
        ...(dto.allowHalfDay !== undefined ? { allowHalfDay: dto.allowHalfDay } : {}),
        ...(dto.minAdvanceNoticeDays !== undefined ? { minAdvanceNoticeDays: dto.minAdvanceNoticeDays } : {}),
        ...(dto.maxConsecutiveDays !== undefined ? { maxConsecutiveDays: dto.maxConsecutiveDays } : {}),
        ...(dto.excludeWeekends !== undefined ? { excludeWeekends: dto.excludeWeekends } : {}),
        ...(dto.excludeHolidays !== undefined ? { excludeHolidays: dto.excludeHolidays } : {}),
        ...(dto.compOffExpiryDays !== undefined ? { compOffExpiryDays: dto.compOffExpiryDays } : {}),
        ...(dto.allowYearEndReset !== undefined ? { allowYearEndReset: dto.allowYearEndReset } : {}),
        ...(dto.allowCarryForward !== undefined ? { allowCarryForward: dto.allowCarryForward } : {}),
        ...(dto.allowEncashment !== undefined ? { allowEncashment: dto.allowEncashment } : {}),
        ...(dto.maxCarryForwardDays !== undefined ? { maxCarryForwardDays: dto.maxCarryForwardDays } : {}),
        ...(dto.maxEncashmentDays !== undefined ? { maxEncashmentDays: dto.maxEncashmentDays } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });
  }

  async listHolidays(year?: number) {
    const where = year
      ? {
          date: {
            gte: new Date(`${year}-01-01T00:00:00.000Z`),
            lte: new Date(`${year}-12-31T23:59:59.999Z`),
          },
        }
      : undefined;
    return this.prisma.publicHoliday.findMany({
      where,
      orderBy: { date: 'asc' },
    });
  }

  async createHoliday(dto: CreatePublicHolidayDto) {
    const date = this.parseDateOnlyUtc(dto.date);
    return this.prisma.publicHoliday.upsert({
      where: { date },
      update: {
        name: dto.name.trim(),
        officeId: dto.officeId?.trim() || null,
      },
      create: {
        date,
        name: dto.name.trim(),
        officeId: dto.officeId?.trim() || null,
      },
    });
  }

  async deleteHoliday(id: string) {
    const existing = await this.prisma.publicHoliday.findUnique({ where: { id } });
    if (!existing) {
      throw new AppException(ErrorCodes.NOT_FOUND, 'Public holiday not found', HttpStatus.NOT_FOUND);
    }
    await this.prisma.publicHoliday.delete({ where: { id } });
    return { success: true };
  }

  parseDateOnlyUtc(dateStr: string): Date {
    return new Date(`${dateStr.trim()}T00:00:00.000Z`);
  }

  formatDateOnlyUtc(date: Date): string {
    return date.toISOString().split('T')[0];
  }

  async calculateLeaveDays(
    startDateStr: string,
    endDateStr: string,
    dayType: LeaveDayType,
    policy: LeavePolicy,
  ): Promise<LeaveDaysBreakdown> {
    const start = this.parseDateOnlyUtc(startDateStr);
    const end = this.parseDateOnlyUtc(endDateStr);

    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      throw new AppException(ErrorCodes.VALIDATION_FAILED, 'Invalid leave date range', HttpStatus.BAD_REQUEST);
    }
    if (end < start) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'endDate must be on or after startDate',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (dayType !== LeaveDayType.FULL_DAY && start.getTime() !== end.getTime()) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'Half-day leave can only be requested for a single day (startDate and endDate must match)',
        HttpStatus.BAD_REQUEST,
      );
    }

    const holidays = policy.excludeHolidays
      ? await this.prisma.publicHoliday.findMany({
          where: {
            date: {
              gte: start,
              lte: end,
            },
          },
        })
      : [];

    const holidayMap = new Map<string, string>();
    for (const h of holidays) {
      holidayMap.set(this.formatDateOnlyUtc(h.date), h.name);
    }

    let calendarDays = 0;
    let excludedWeekends = 0;
    let excludedHolidays = 0;
    const holidayNames: string[] = [];
    let workingDays = 0;

    const cursor = new Date(start.getTime());
    while (cursor <= end) {
      calendarDays += 1;
      const dayOfWeek = cursor.getUTCDay();
      const isoDate = this.formatDateOnlyUtc(cursor);
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
      const holidayName = holidayMap.get(isoDate);

      if (policy.excludeWeekends && isWeekend) {
        excludedWeekends += 1;
      } else if (policy.excludeHolidays && holidayName) {
        excludedHolidays += 1;
        holidayNames.push(`${holidayName} (${isoDate})`);
      } else {
        workingDays += 1;
      }

      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }

    const totalDays =
      dayType !== LeaveDayType.FULL_DAY ? (workingDays > 0 ? 0.5 : 0) : workingDays;

    return {
      totalDays,
      calendarDays,
      excludedWeekends,
      excludedHolidays,
      holidayNames,
    };
  }
}

