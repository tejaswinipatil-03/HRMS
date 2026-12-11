import { Injectable, Logger } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { LeaveSettlementService } from '../services/leave-settlement.service';

/**
 * Daily scheduler (runs at 00:15 UTC by default) to check each company's
 * configured financial/leave year in its own timezone and execute year-end
 * settlement automatically once the leave year has ended.
 */
@Injectable()
export class LeaveYearEndScheduler {
  private readonly logger = new Logger(LeaveYearEndScheduler.name);

  constructor(
    private readonly settlementService: LeaveSettlementService,
    private readonly schedulerRegistry: SchedulerRegistry,
  ) {
    const cron = process.env.LEAVE_YEAR_END_CRON || '0 15 0 * * *';
    const job = new CronJob(cron, () => {
      this.runDailyYearEndCheck(new Date()).catch((err) => {
        this.logger.error(`Daily year-end settlement check crashed: ${(err as Error).message}`);
      });
    });
    this.schedulerRegistry.addCronJob('leave-year-end-settlement', job as any);
    job.start();
    this.logger.log(`Leave year-end settlement scheduler started (cron="${cron}")`);
  }

  async runDailyYearEndCheck(now: Date = new Date()) {
    const summary = await this.settlementService.processAllEndedCompanyYears(now);
    if (summary.processedCompanies > 0 || summary.failedCompanies > 0) {
      this.logger.log(
        `Year-end settlement check complete: checked=${summary.checkedCompanies}, processed=${summary.processedCompanies}, failed=${summary.failedCompanies}`,
      );
    }
    return summary;
  }
}
