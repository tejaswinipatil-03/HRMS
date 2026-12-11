import { HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ApprovalStatus, LeaveDayType, LeaveType, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/exceptions/app.exception';
import { ErrorCodes } from '../../common/constants/error-codes';
import {
  EMPLOYEE_PROVIDER,
  EmployeeProvider,
} from '../../employee/interfaces/employee-provider.interface';
import { NotificationClientService } from '../../notifications/notification-client.service';
import {
  assertCanReviewByHierarchy,
  dispatchHierarchyRequestNotifications,
  matchesApproverEmailFilter,
  resolveHierarchyRoutingPlan,
  ReviewerAuthInfo,
} from '../../notifications/hierarchy-routing.util';
import { AdjustLeaveBalanceDto, ApplyLeaveDto, ReviewDecisionDto } from '../dto/leave.dto';
import { CompOffService } from './comp-off.service';
import { LeavePolicyService } from './leave-policy.service';
import { LeaveSettlementService } from './leave-settlement.service';

@Injectable()
export class LeaveService {
  private readonly logger = new Logger(LeaveService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policyService: LeavePolicyService,
    private readonly compOffService: CompOffService,
    @Inject(EMPLOYEE_PROVIDER) private readonly employeeProvider: EmployeeProvider,
    private readonly notificationClient: NotificationClientService,
    @Optional() private readonly settlementService?: LeaveSettlementService,
  ) {}

  private async resolveEmployeeContext(rawEmployeeId: string): Promise<{
    canonicalId: string;
    candidateIds: string[];
    fullName?: string;
    email?: string;
    departmentName?: string;
  }> {
    const candidateIds = this.employeeProvider.resolveEmployeeIdentifiers
      ? await this.employeeProvider.resolveEmployeeIdentifiers(rawEmployeeId)
      : [rawEmployeeId];
    const info = this.employeeProvider.getEmployeeContactInfo
      ? await this.employeeProvider.getEmployeeContactInfo(rawEmployeeId)
      : null;

    const canonicalId = info?.employeeCode || rawEmployeeId;
    return {
      canonicalId,
      candidateIds: Array.from(new Set([canonicalId, rawEmployeeId, ...candidateIds].filter(Boolean))),
      fullName: info?.fullName,
      email: info?.email,
      departmentName: info?.departmentName,
    };
  }

  private async ensureBalanceRow(
    tx: Prisma.TransactionClient,
    employeeId: string,
    year: number,
    leaveType: LeaveType,
    defaultQuota: number,
  ) {
    return tx.leaveBalance.upsert({
      where: {
        employeeId_year_leaveType: { employeeId, year, leaveType },
      },
      update: {},
      create: {
        employeeId,
        year,
        leaveType,
        allocatedDays: defaultQuota,
        usedDays: 0,
        pendingDays: 0,
      },
    });
  }

  async getBalances(employeeId: string, year?: number, companyId = 'DEFAULT') {
    const targetYear =
      year ||
      (this.settlementService
        ? await this.settlementService.getCurrentActiveLeaveYear(companyId)
        : new Date().getUTCFullYear());
    const emp = await this.resolveEmployeeContext(employeeId);
    const policies = await this.policyService.getPolicies(false);

    const existingBalances = await this.prisma.leaveBalance.findMany({
      where: {
        employeeId: { in: emp.candidateIds },
        year: targetYear,
      },
    });

    const compOffWallet = await this.compOffService.getAvailableCompOffSummary(emp.candidateIds);

    const results = [];
    for (const policy of policies) {
      if (policy.leaveType === LeaveType.COMP_OFF) {
        results.push({
          leaveType: policy.leaveType,
          displayName: policy.displayName,
          description: policy.description,
          year: targetYear,
          allocatedDays: compOffWallet.totalEarned,
          newlyAllocatedDays: compOffWallet.totalEarned,
          carriedForwardDays: 0,
          usedDays: Number((compOffWallet.totalEarned - compOffWallet.remainingCredits).toFixed(2)),
          pendingDays: compOffWallet.pendingLeaveDays,
          availableDays: compOffWallet.availableDays,
          allowHalfDay: policy.allowHalfDay,
          minAdvanceNoticeDays: policy.minAdvanceNoticeDays,
          maxConsecutiveDays: policy.maxConsecutiveDays,
          excludeWeekends: policy.excludeWeekends,
          excludeHolidays: policy.excludeHolidays,
        });
        continue;
      }

      const row = existingBalances.find((b) => b.leaveType === policy.leaveType);
      const allocated =
        row !== undefined
          ? row.allocatedDays
          : policy.annualQuotaDays !== null
          ? policy.annualQuotaDays
          : 0;
      const carriedForwardDays = row?.carriedForwardDays ?? 0;
      const newlyAllocatedDays =
        row?.newlyAllocatedDays !== null && row?.newlyAllocatedDays !== undefined
          ? row.newlyAllocatedDays
          : Math.max(0, Number((allocated - carriedForwardDays).toFixed(2)));
      const used = row?.usedDays ?? 0;
      const pending = row?.pendingDays ?? 0;
      const available =
        policy.leaveType === LeaveType.UNPAID
          ? null
          : Math.max(0, Number((allocated - used - pending).toFixed(2)));

      results.push({
        leaveType: policy.leaveType,
        displayName: policy.displayName,
        description: policy.description,
        year: targetYear,
        allocatedDays: allocated,
        newlyAllocatedDays,
        carriedForwardDays,
        usedDays: used,
        pendingDays: pending,
        availableDays: available,
        allowHalfDay: policy.allowHalfDay,
        minAdvanceNoticeDays: policy.minAdvanceNoticeDays,
        maxConsecutiveDays: policy.maxConsecutiveDays,
        excludeWeekends: policy.excludeWeekends,
        excludeHolidays: policy.excludeHolidays,
      });
    }

    return {
      employeeId: emp.canonicalId,
      year: targetYear,
      balances: results,
      compOffSummary: compOffWallet,
    };
  }

  async previewLeave(
    startDate: string,
    endDate: string,
    leaveType: LeaveType,
    dayType: LeaveDayType = LeaveDayType.FULL_DAY,
  ) {
    const policy = await this.policyService.getPolicyByType(leaveType);
    return this.policyService.calculateLeaveDays(startDate, endDate, dayType, policy);
  }

  async applyLeave(authEmployeeId: string, dto: ApplyLeaveDto) {
    const targetEmp = dto.employeeId || authEmployeeId;
    const emp = await this.resolveEmployeeContext(targetEmp);
    const dayType = dto.dayType ?? LeaveDayType.FULL_DAY;

    const policy = await this.policyService.getPolicyByType(dto.leaveType);
    if (!policy.isActive) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `${policy.displayName} is currently disabled by policy`,
        HttpStatus.BAD_REQUEST,
      );
    }

    if (dayType !== LeaveDayType.FULL_DAY && !policy.allowHalfDay) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `Half-day leave is not allowed for ${policy.displayName}`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const startUtc = this.policyService.parseDateOnlyUtc(dto.startDate);
    const endUtc = this.policyService.parseDateOnlyUtc(dto.endDate);

    if (policy.minAdvanceNoticeDays > 0) {
      const todayStr = new Date().toISOString().split('T')[0];
      const todayUtc = this.policyService.parseDateOnlyUtc(todayStr);
      const diffDays = Math.floor((startUtc.getTime() - todayUtc.getTime()) / (24 * 3600 * 1000));
      if (diffDays < policy.minAdvanceNoticeDays) {
        throw new AppException(
          ErrorCodes.VALIDATION_FAILED,
          `${policy.displayName} requires at least ${policy.minAdvanceNoticeDays} day(s) advance notice`,
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    const breakdown = await this.policyService.calculateLeaveDays(
      dto.startDate,
      dto.endDate,
      dayType,
      policy,
    );

    if (breakdown.totalDays <= 0) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'Selected date range contains 0 working days (all selected dates are weekends or public holidays)',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (policy.maxConsecutiveDays && breakdown.totalDays > policy.maxConsecutiveDays) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `${policy.displayName} cannot exceed ${policy.maxConsecutiveDays} consecutive working days per request`,
        HttpStatus.BAD_REQUEST,
      );
    }

    // Check overlapping PENDING/APPROVED requests for this employee
    const overlapping = await this.prisma.leaveRequest.findMany({
      where: {
        employeeId: { in: emp.candidateIds },
        status: { in: [ApprovalStatus.PENDING, ApprovalStatus.APPROVED] },
        startDate: { lte: endUtc },
        endDate: { gte: startUtc },
      },
    });

    const hasConflict = overlapping.some((existing) => {
      if (dayType === LeaveDayType.FULL_DAY || existing.dayType === LeaveDayType.FULL_DAY) {
        return true;
      }
      return existing.dayType === dayType;
    });

    if (hasConflict) {
      throw new AppException(
        ErrorCodes.CONFLICT,
        'You already have an active or pending leave request overlapping these dates',
        HttpStatus.CONFLICT,
      );
    }

    const leaveYear = this.settlementService
      ? await this.settlementService.resolveLeaveYearForDate(startUtc)
      : startUtc.getUTCFullYear();
    const approvers = this.employeeProvider.getHierarchyApprovers
      ? await this.employeeProvider.getHierarchyApprovers(emp.canonicalId)
      : null;
    const requestedTargetEmail = (dto.targetHrEmail || dto.metadata?.hrEmail || '').trim().toLowerCase();
    const plan = resolveHierarchyRoutingPlan(approvers, requestedTargetEmail, dto.metadata?.requesterRole);
    const targetHrEmail = plan.primaryTargetEmail;
    const employeeName = dto.metadata?.employeeName || emp.fullName || emp.canonicalId;
    const employeeEmail = dto.metadata?.employeeEmail || emp.email || '';
    const departmentName = dto.metadata?.departmentName || emp.departmentName || '';

    // Check overlapping team/company leaves so HR sees context
    const overlappingPeersCount = await this.prisma.leaveRequest.count({
      where: {
        employeeId: { notIn: emp.candidateIds },
        status: ApprovalStatus.APPROVED,
        startDate: { lte: endUtc },
        endDate: { gte: startUtc },
      },
    });

    const created = await this.prisma.$transaction(async (tx) => {
      if (dto.leaveType === LeaveType.COMP_OFF) {
        const wallet = await this.compOffService.getAvailableCompOffSummary(emp.candidateIds, tx);
        if (wallet.availableDays < breakdown.totalDays) {
          throw new AppException(
            ErrorCodes.VALIDATION_FAILED,
            `Insufficient Comp-Off balance. Available: ${wallet.availableDays} day(s), Requested: ${breakdown.totalDays} day(s)`,
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }
        await this.ensureBalanceRow(tx, emp.canonicalId, leaveYear, LeaveType.COMP_OFF, wallet.totalEarned);
        await tx.leaveBalance.update({
          where: {
            employeeId_year_leaveType: {
              employeeId: emp.canonicalId,
              year: leaveYear,
              leaveType: LeaveType.COMP_OFF,
            },
          },
          data: { pendingDays: { increment: breakdown.totalDays } },
        });
      } else if (dto.leaveType !== LeaveType.UNPAID) {
        const defaultQuota = policy.annualQuotaDays ?? 0;
        const balance = await this.ensureBalanceRow(
          tx,
          emp.canonicalId,
          leaveYear,
          dto.leaveType,
          defaultQuota,
        );
        const available = Number(
          (balance.allocatedDays - balance.usedDays - balance.pendingDays).toFixed(2),
        );
        if (available < breakdown.totalDays) {
          throw new AppException(
            ErrorCodes.VALIDATION_FAILED,
            `Insufficient ${policy.displayName} balance. Available: ${available} day(s), Requested: ${breakdown.totalDays} day(s)`,
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }
        await tx.leaveBalance.update({
          where: { id: balance.id },
          data: { pendingDays: { increment: breakdown.totalDays } },
        });
      } else {
        await this.ensureBalanceRow(tx, emp.canonicalId, leaveYear, LeaveType.UNPAID, 0);
        await tx.leaveBalance.update({
          where: {
            employeeId_year_leaveType: {
              employeeId: emp.canonicalId,
              year: leaveYear,
              leaveType: LeaveType.UNPAID,
            },
          },
          data: { pendingDays: { increment: breakdown.totalDays } },
        });
      }

      const count = await tx.leaveRequest.count();
      let cleanId = `LV-${String(count + 1).padStart(3, '0')}`;
      if (await tx.leaveRequest.findUnique({ where: { id: cleanId } })) {
        cleanId = `LV-${Date.now().toString().slice(-6)}`;
      }

      return tx.leaveRequest.create({
        data: {
          id: cleanId,
          employeeId: emp.canonicalId,
          leaveType: dto.leaveType,
          dayType,
          startDate: startUtc,
          endDate: endUtc,
          totalDays: breakdown.totalDays,
          reason: dto.reason.trim(),
          targetHrEmail,
          status: ApprovalStatus.PENDING,
          metadata: {
            ...(dto.metadata || {}),
            leaveYear,
            employeeName,
            employeeEmail,
            departmentName,
            requesterRole: plan.requesterRole,
            approverScope: plan.approverScope,
            targetManagerId: plan.managerId,
            targetManagerName: plan.managerName,
            targetManagerEmail: plan.managerEmail,
            targetHrEmails: plan.targetHrEmails,
            hrEmail: targetHrEmail,
            breakdown,
            overlappingPeersCount,
          } as unknown as Prisma.InputJsonValue,
        },
      });
    });

    this.logger.log(
      `Created leave request ${created.id} for ${emp.canonicalId} (${dto.leaveType}, ${breakdown.totalDays}d: ${dto.startDate}..${dto.endDate}, scope=${plan.approverScope})`,
    );

    void dispatchHierarchyRequestNotifications(this.notificationClient, plan, {
      type: 'LEAVE_REQUESTED',
      title: `${policy.displayName} Request`,
      body: `${employeeName} requested ${breakdown.totalDays} day(s) of ${policy.displayName} (${dto.startDate} to ${dto.endDate}). Reason: ${dto.reason.trim()}`,
      metadata: {
        leaveRequestId: created.id,
        employeeId: emp.canonicalId,
        employeeName,
        employeeEmail,
        leaveType: dto.leaveType,
        dayType,
        startDate: dto.startDate,
        endDate: dto.endDate,
        totalDays: breakdown.totalDays,
        overlappingPeersCount,
        reason: dto.reason.trim(),
      },
    });

    return created;
  }

  async reviewLeave(
    id: string,
    reviewerUserId: string,
    dto: ReviewDecisionDto,
    reviewerAuth?: ReviewerAuthInfo,
  ) {
    const request = await this.prisma.leaveRequest.findUnique({ where: { id } });
    if (!request) {
      throw new AppException(ErrorCodes.NOT_FOUND, 'Leave request not found', HttpStatus.NOT_FOUND);
    }
    if (request.status !== ApprovalStatus.PENDING) {
      throw new AppException(
        ErrorCodes.INVALID_STATE_TRANSITION,
        `Leave request is already ${request.status}`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const emp = await this.resolveEmployeeContext(request.employeeId);
    assertCanReviewByHierarchy(request.employeeId, emp.candidateIds, request.metadata, reviewerAuth);
    const isApproved = dto.status === 'APPROVED';
    const reviewerName = dto.reviewerName?.trim() || dto.reviewerEmail?.trim() || 'HR Administrator';
    const metaYear = Number((request.metadata as Record<string, any> | null)?.leaveYear);
    const leaveYear = Number.isFinite(metaYear) && metaYear > 0 ? metaYear : request.startDate.getUTCFullYear();
    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      if (isApproved) {
        if (request.leaveType === LeaveType.COMP_OFF) {
          await this.compOffService.deductCreditsFifo(emp.candidateIds, request.totalDays, tx);
        }

        const bal = await tx.leaveBalance.findUnique({
          where: {
            employeeId_year_leaveType: {
              employeeId: request.employeeId,
              year: leaveYear,
              leaveType: request.leaveType,
            },
          },
        });
        if (bal) {
          await tx.leaveBalance.update({
            where: { id: bal.id },
            data: {
              pendingDays: Math.max(0, Number((bal.pendingDays - request.totalDays).toFixed(2))),
              usedDays: Number((bal.usedDays + request.totalDays).toFixed(2)),
            },
          });
        }
      } else {
        const bal = await tx.leaveBalance.findUnique({
          where: {
            employeeId_year_leaveType: {
              employeeId: request.employeeId,
              year: leaveYear,
              leaveType: request.leaveType,
            },
          },
        });
        if (bal) {
          await tx.leaveBalance.update({
            where: { id: bal.id },
            data: {
              pendingDays: Math.max(0, Number((bal.pendingDays - request.totalDays).toFixed(2))),
            },
          });
        }
      }

      return tx.leaveRequest.update({
        where: { id },
        data: {
          status: isApproved ? ApprovalStatus.APPROVED : ApprovalStatus.REJECTED,
          reviewedByUserId: reviewerUserId,
          reviewedByName: reviewerName,
          reviewedAt: now,
          reviewComment: dto.comment?.trim() || null,
        },
      });
    });

    // If approved full-day leave covers today, immediately mark employee ON_LEAVE in employee-service
    if (isApproved && request.dayType === LeaveDayType.FULL_DAY) {
      const todayStr = new Date().toISOString().split('T')[0];
      const todayUtc = this.policyService.parseDateOnlyUtc(todayStr);
      if (request.startDate <= todayUtc && request.endDate >= todayUtc) {
        if (this.employeeProvider.setEmployeeLeaveStatus) {
          await this.employeeProvider.setEmployeeLeaveStatus(request.employeeId, 'ON_LEAVE');
        }
      }
    }

    const meta = (request.metadata as Record<string, any>) || {};
    const startStr = this.policyService.formatDateOnlyUtc(request.startDate);
    const endStr = this.policyService.formatDateOnlyUtc(request.endDate);

    void this.notificationClient.sendNotification({
      recipientId: request.employeeId,
      recipientType: 'EMPLOYEE',
      type: isApproved ? 'LEAVE_APPROVED' : 'LEAVE_REJECTED',
      title: isApproved ? 'Leave Request Approved' : 'Leave Request Rejected',
      body: isApproved
        ? `Your ${request.leaveType.replace('_', ' ')} leave (${startStr} to ${endStr}, ${request.totalDays} day(s)) was approved by ${reviewerName}.`
        : `Your ${request.leaveType.replace('_', ' ')} leave (${startStr} to ${endStr}) was rejected by ${reviewerName}.${dto.comment ? ` Note: ${dto.comment}` : ''}`,
      metadata: {
        leaveRequestId: request.id,
        employeeId: request.employeeId,
        employeeName: meta.employeeName || request.employeeId,
        leaveType: request.leaveType,
        startDate: startStr,
        endDate: endStr,
        totalDays: request.totalDays,
        status: updated.status,
        approvedByName: reviewerName,
        comment: dto.comment,
      },
    });

    return updated;
  }

  async cancelLeave(id: string, authEmployeeId: string) {
    const request = await this.prisma.leaveRequest.findUnique({ where: { id } });
    if (!request) {
      throw new AppException(ErrorCodes.NOT_FOUND, 'Leave request not found', HttpStatus.NOT_FOUND);
    }
    if (request.status !== ApprovalStatus.PENDING) {
      throw new AppException(
        ErrorCodes.INVALID_STATE_TRANSITION,
        'Only PENDING leave requests can be cancelled',
        HttpStatus.BAD_REQUEST,
      );
    }
    const emp = await this.resolveEmployeeContext(authEmployeeId);
    if (!emp.candidateIds.includes(request.employeeId)) {
      throw new AppException(ErrorCodes.FORBIDDEN, 'Cannot cancel another employee leave', HttpStatus.FORBIDDEN);
    }

    const metaYear = Number((request.metadata as Record<string, any> | null)?.leaveYear);
    const leaveYear = Number.isFinite(metaYear) && metaYear > 0 ? metaYear : request.startDate.getUTCFullYear();
    return this.prisma.$transaction(async (tx) => {
      const bal = await tx.leaveBalance.findUnique({
        where: {
          employeeId_year_leaveType: {
            employeeId: request.employeeId,
            year: leaveYear,
            leaveType: request.leaveType,
          },
        },
      });
      if (bal) {
        await tx.leaveBalance.update({
          where: { id: bal.id },
          data: {
            pendingDays: Math.max(0, Number((bal.pendingDays - request.totalDays).toFixed(2))),
          },
        });
      }
      return tx.leaveRequest.update({
        where: { id },
        data: { status: ApprovalStatus.CANCELLED },
      });
    });
  }

  async getMyLeaves(employeeId: string) {
    const emp = await this.resolveEmployeeContext(employeeId);
    return this.prisma.leaveRequest.findMany({
      where: { employeeId: { in: emp.candidateIds } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async listLeaves(status?: ApprovalStatus, employeeId?: string, hrEmail?: string) {
    let empIds: string[] = [];
    if (employeeId) {
      const emp = await this.resolveEmployeeContext(employeeId);
      empIds = emp.candidateIds;
    }

    const list = await this.prisma.leaveRequest.findMany({
      where: {
        ...(status ? { status } : {}),
        ...(empIds.length > 0 ? { employeeId: { in: empIds } } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });

    if (hrEmail) {
      return list.filter((item) => matchesApproverEmailFilter(item.targetHrEmail, item.metadata, hrEmail));
    }
    return list;
  }

  async getTodayApprovedLeaves(dateStr?: string) {
    const targetDateStr = dateStr || new Date().toISOString().split('T')[0];
    const targetUtc = this.policyService.parseDateOnlyUtc(targetDateStr);
    return this.prisma.leaveRequest.findMany({
      where: {
        status: ApprovalStatus.APPROVED,
        startDate: { lte: targetUtc },
        endDate: { gte: targetUtc },
      },
      orderBy: { startDate: 'asc' },
    });
  }

  async getApprovedLeaveForEmployeeOnDate(employeeId: string, date: Date) {
    const emp = await this.resolveEmployeeContext(employeeId);
    const dateStr = this.policyService.formatDateOnlyUtc(date);
    const dateUtc = this.policyService.parseDateOnlyUtc(dateStr);
    return this.prisma.leaveRequest.findFirst({
      where: {
        employeeId: { in: emp.candidateIds },
        status: ApprovalStatus.APPROVED,
        startDate: { lte: dateUtc },
        endDate: { gte: dateUtc },
      },
      orderBy: { dayType: 'asc' },
    });
  }

  async getTeamCalendar(startDateStr: string, endDateStr: string) {
    const startUtc = this.policyService.parseDateOnlyUtc(startDateStr);
    const endUtc = this.policyService.parseDateOnlyUtc(endDateStr);
    const [leaves, holidays] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where: {
          status: { in: [ApprovalStatus.APPROVED, ApprovalStatus.PENDING] },
          startDate: { lte: endUtc },
          endDate: { gte: startUtc },
        },
        orderBy: { startDate: 'asc' },
      }),
      this.prisma.publicHoliday.findMany({
        where: { date: { gte: startUtc, lte: endUtc } },
        orderBy: { date: 'asc' },
      }),
    ]);

    return { leaves, holidays };
  }

  async adjustBalance(dto: AdjustLeaveBalanceDto) {
    const emp = await this.resolveEmployeeContext(dto.employeeId);
    const existing = await this.prisma.leaveBalance.findUnique({
      where: {
        employeeId_year_leaveType: {
          employeeId: emp.canonicalId,
          year: dto.year,
          leaveType: dto.leaveType,
        },
      },
    });
    const carriedForwardDays = Math.min(existing?.carriedForwardDays ?? 0, dto.allocatedDays);
    const newlyAllocatedDays = Math.max(0, dto.allocatedDays - carriedForwardDays);
    return this.prisma.leaveBalance.upsert({
      where: {
        employeeId_year_leaveType: {
          employeeId: emp.canonicalId,
          year: dto.year,
          leaveType: dto.leaveType,
        },
      },
      update: {
        allocatedDays: dto.allocatedDays,
        carriedForwardDays,
        newlyAllocatedDays,
      },
      create: {
        employeeId: emp.canonicalId,
        year: dto.year,
        leaveType: dto.leaveType,
        allocatedDays: dto.allocatedDays,
        newlyAllocatedDays: dto.allocatedDays,
        carriedForwardDays: 0,
        usedDays: 0,
        pendingDays: 0,
      },
    });
  }
}

