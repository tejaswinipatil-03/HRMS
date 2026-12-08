import { Module } from '@nestjs/common';
import { EmployeeModule } from '../employee/employee.module';
import { CompOffController } from './controllers/comp-off.controller';
import { LeaveController } from './controllers/leave.controller';
import { LeaveStatusSyncScheduler } from './jobs/leave-status-sync.scheduler';
import { CompOffService } from './services/comp-off.service';
import { LeavePolicyService } from './services/leave-policy.service';
import { LeaveService } from './services/leave.service';

@Module({
  imports: [EmployeeModule],
  controllers: [LeaveController, CompOffController],
  providers: [LeavePolicyService, CompOffService, LeaveService, LeaveStatusSyncScheduler],
  exports: [LeavePolicyService, CompOffService, LeaveService],
})
export class LeaveModule {}

