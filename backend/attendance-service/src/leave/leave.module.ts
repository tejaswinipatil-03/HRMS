import { Module } from '@nestjs/common';
import { EmployeeModule } from '../employee/employee.module';
import { CompOffController } from './controllers/comp-off.controller';
import { LeaveController } from './controllers/leave.controller';
import { LeaveSettlementController } from './controllers/leave-settlement.controller';
import { LeaveStatusSyncScheduler } from './jobs/leave-status-sync.scheduler';
import { LeaveYearEndScheduler } from './jobs/leave-year-end.scheduler';
import { CompOffService } from './services/comp-off.service';
import { LeavePolicyService } from './services/leave-policy.service';
import { LeaveService } from './services/leave.service';
import { LeaveSettlementService } from './services/leave-settlement.service';

@Module({
  imports: [EmployeeModule],
  controllers: [LeaveController, CompOffController, LeaveSettlementController],
  providers: [
    LeavePolicyService,
    CompOffService,
    LeaveService,
    LeaveSettlementService,
    LeaveStatusSyncScheduler,
    LeaveYearEndScheduler,
  ],
  exports: [LeavePolicyService, CompOffService, LeaveService, LeaveSettlementService],
})
export class LeaveModule {}

