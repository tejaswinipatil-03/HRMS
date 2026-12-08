import { Inject, Injectable, Logger } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { ApprovalStatus, LeaveDayType } from '@prisma/client';
import { CronJob } from 'cron';
import { PrismaService } from '../../database/prisma.service';
import {
  EMPLOYEE_PROVIDER,
  EmployeeProvider,
} from '../../employee/interfaces/employee-provider.interface';
import { LeavePolicyService } from '../services/leave-policy.service';

/**
 * Daily scheduler (runs at 00:05 UTC) to synchronize Employee.employmentStatus
 * with approved full-day leaves:
 *  - Employees whose approved full-day leave covers today -> ON_LEAVE
 *  - Employees whose approved full-day leave ended yesterday (and have no leave today) -> ACTIVE
 */
@Injectable()
export class LeaveStatusSyncScheduler {
  private readonly logger = new Logger(LeaveStatusSyncScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policyService: LeavePolicyService,
    @Inject(EMPLOYEE_PROVIDER) private readonly employeeProvider: EmployeeProvider,
    private readonly schedulerRegistry: SchedulerRegistry,
  ) {
    const cron = process.env.LEAVE_STATUS_SYNC_CRON || '0 5 0 * * *';
    const job = new CronJob(cron, () => {
      this.syncDailyLeaveStatuses(new Date()).catch((err) => {
        this.logger.error(`Daily leave status sync crashed: ${(err as Error).message}`);
      });
    });
    this.schedulerRegistry.addCronJob('leave-status-sync', job as any);
    job.start();
    this.logger.log(`Leave status sync scheduler started (cron="${cron}")`);
  }

  async syncDailyLeaveStatuses(now: Date = new Date()): Promise<{ markedOnLeave: number; restoredActive: number }> {
    const todayStr = now.toISOString().split('T')[0];
    const todayUtc = this.policyService.parseDateOnlyUtc(todayStr);

    const yesterdayUtc = new Date(todayUtc.getTime());
    yesterdayUtc.setUTCDate(yesterdayUtc.getUTCDate() - 1);

    const activeTodayLeaves = await this.prisma.leaveRequest.findMany({
      where: {
        status: ApprovalStatus.APPROVED,
        dayType: LeaveDayType.FULL_DAY,
        startDate: { lte: todayUtc },
        endDate: { gte: todayUtc },
      },
      select: { employeeId: true },
    });

    const onLeaveIds = new Set(activeTodayLeaves.map((l) => l.employeeId));

    const endedYesterdayLeaves = await this.prisma.leaveRequest.findMany({
      where: {
        status: ApprovalStatus.APPROVED,
        dayType: LeaveDayType.FULL_DAY,
        endDate: yesterdayUtc,
      },
      select: { employeeId: true },
    });

    let markedOnLeave = 0;
    let restoredActive = 0;

    if (this.employeeProvider.setEmployeeLeaveStatus) {
      for (const empId of onLeaveIds) {
        const ok = await this.employeeProvider.setEmployeeLeaveStatus(empId, 'ON_LEAVE');
        if (ok) markedOnLeave += 1;
      }

      for (const item of endedYesterdayLeaves) {
        if (!onLeaveIds.has(item.employeeId)) {
          const ok = await this.employeeProvider.setEmployeeLeaveStatus(item.employeeId, 'ACTIVE');
          if (ok) restoredActive += 1;
        }
      }
    }

    this.logger.log(
      `Leave status sync complete (${todayStr}): markedOnLeave=${markedOnLeave}, restoredActive=${restoredActive}`,
    );
    return { markedOnLeave, restoredActive };
  }
}
