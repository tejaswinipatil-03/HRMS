import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { AppConfig } from '../../config/configuration';
import { AttendanceService } from '../services/attendance.service';

/**
 * Runs on a cron schedule (default every minute, see AUTO_CHECKOUT_CRON)
 * and finds every PAUSED session whose currentGraceDeadline has passed,
 * closing each one out. This is a timestamp comparison against the DB,
 * never a per-second in-memory timer — see spec §13.
 *
 * Registered manually via SchedulerRegistry (rather than @Cron()) so the
 * cron expression stays configurable through AUTO_CHECKOUT_CRON without
 * a code change.
 */
@Injectable()
export class AutoCheckoutScheduler {
  private readonly logger = new Logger(AutoCheckoutScheduler.name);

  constructor(
    private readonly attendanceService: AttendanceService,
    private readonly configService: ConfigService<AppConfig, true>,
    private readonly schedulerRegistry: SchedulerRegistry,
  ) {
    const { cron, batchSize } = this.configService.get('autoCheckout', { infer: true });

    const job = new CronJob(cron, () => {
      this.runSweep(batchSize).catch((error) => {
        this.logger.error(`Auto-checkout sweep crashed: ${(error as Error).message}`);
      });
    });

    this.schedulerRegistry.addCronJob('auto-checkout-sweep', job as any);
    job.start();
    this.logger.log(`Auto-checkout scheduler started (cron="${cron}", batchSize=${batchSize})`);

    const heartbeatTimeoutSeconds = Number(process.env.HEARTBEAT_TIMEOUT_SECONDS ?? 180) || 180;

    // Run heartbeat watchdog every 30s to pause WORKING sessions that stopped sending location
    const watchdogJob = new CronJob('*/30 * * * * *', () => {
      this.runHeartbeatWatchdog(batchSize, heartbeatTimeoutSeconds).catch((error) => {
        this.logger.error(`Heartbeat watchdog sweep crashed: ${(error as Error).message}`);
      });
    });

    this.schedulerRegistry.addCronJob('heartbeat-watchdog-sweep', watchdogJob as any);
    watchdogJob.start();
    this.logger.log(`Heartbeat watchdog scheduler started (cron="*/30 * * * * *", timeout=${heartbeatTimeoutSeconds}s)`);
  }

  private async runSweep(batchSize: number): Promise<void> {
    await this.attendanceService.runAutoCheckoutSweep(batchSize, new Date());
  }

  private async runHeartbeatWatchdog(batchSize: number, timeoutSeconds: number): Promise<void> {
    await this.attendanceService.runHeartbeatWatchdogSweep(batchSize, new Date(), timeoutSeconds);
  }
}
