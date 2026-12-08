import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ApprovalStatus, LeaveDayType, LeaveType } from '@prisma/client';
import { ApiMessage } from '../../common/decorators/api-message.decorator';
import { CurrentEmployee } from '../../common/decorators/current-employee.decorator';
import { ErrorCodes } from '../../common/constants/error-codes';
import { AppException } from '../../common/exceptions/app.exception';
import { EmployeeAuthContext } from '../../common/interfaces/employee-auth-context.interface';
import {
  AdjustLeaveBalanceDto,
  ApplyLeaveDto,
  CreatePublicHolidayDto,
  ReviewDecisionDto,
  UpdateLeavePolicyDto,
} from '../dto/leave.dto';
import { LeavePolicyService } from '../services/leave-policy.service';
import { LeaveService } from '../services/leave.service';

@ApiTags('leaves')
@Controller('leaves')
export class LeaveController {
  constructor(
    private readonly leaveService: LeaveService,
    private readonly policyService: LeavePolicyService,
  ) {}

  private assertAdmin(auth: EmployeeAuthContext, action: string): void {
    const roles = (auth?.roles ?? []).map((r) => String(r).toUpperCase());
    if (!roles.includes('ADMIN') && !roles.includes('SUPER_ADMIN')) {
      throw new AppException(
        ErrorCodes.FORBIDDEN,
        `Only Administrators can ${action}`,
        HttpStatus.FORBIDDEN,
      );
    }
  }

  @Get('balances')
  async getBalances(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('employeeId') employeeId?: string,
    @Query('year') year?: string,
  ) {
    const targetEmp = employeeId || auth.employeeId;
    const parsedYear = year ? parseInt(year, 10) : undefined;
    return this.leaveService.getBalances(targetEmp, parsedYear);
  }

  @Get('preview')
  async previewLeave(
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
    @Query('leaveType') leaveType: LeaveType = LeaveType.CASUAL,
    @Query('dayType') dayType: LeaveDayType = LeaveDayType.FULL_DAY,
  ) {
    return this.leaveService.previewLeave(startDate, endDate, leaveType, dayType);
  }

  @Get('policies')
  async listPolicies(@Query('includeInactive') includeInactive?: string) {
    return this.policyService.getPolicies(includeInactive === 'true');
  }

  @Patch('policies/:leaveType')
  @ApiMessage('Leave policy updated')
  async updatePolicy(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Param('leaveType') leaveType: LeaveType,
    @Body() dto: UpdateLeavePolicyDto,
  ) {
    this.assertAdmin(auth, 'modify leave policies');
    return this.policyService.updatePolicy(leaveType, dto);
  }

  @Get('holidays')
  async listHolidays(@Query('year') year?: string) {
    const parsedYear = year ? parseInt(year, 10) : undefined;
    return this.policyService.listHolidays(parsedYear);
  }

  @Post('holidays')
  @HttpCode(HttpStatus.CREATED)
  @ApiMessage('Public holiday saved')
  async createHoliday(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Body() dto: CreatePublicHolidayDto,
  ) {
    this.assertAdmin(auth, 'manage public holidays');
    return this.policyService.createHoliday(dto);
  }

  @Delete('holidays/:id')
  @ApiMessage('Public holiday deleted')
  async deleteHoliday(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Param('id') id: string,
  ) {
    this.assertAdmin(auth, 'delete public holidays');
    return this.policyService.deleteHoliday(id);
  }

  @Post('balances/adjust')
  @HttpCode(HttpStatus.OK)
  @ApiMessage('Leave balance updated')
  async adjustBalance(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Body() dto: AdjustLeaveBalanceDto,
  ) {
    this.assertAdmin(auth, 'adjust employee leave quotas');
    return this.leaveService.adjustBalance(dto);
  }

  @Get('today')
  async getTodayApproved(@Query('date') date?: string) {
    return this.leaveService.getTodayApprovedLeaves(date);
  }

  @Get('calendar')
  async getTeamCalendar(
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
  ) {
    const now = new Date();
    const y = now.getUTCFullYear();
    const m = String(now.getUTCMonth() + 1).padStart(2, '0');
    const defaultStart = `${y}-${m}-01`;
    const lastDay = new Date(Date.UTC(y, now.getUTCMonth() + 1, 0)).getUTCDate();
    const defaultEnd = `${y}-${m}-${String(lastDay).padStart(2, '0')}`;
    return this.leaveService.getTeamCalendar(startDate || defaultStart, endDate || defaultEnd);
  }

  @Get('my')
  async getMyLeaves(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.leaveService.getMyLeaves(employeeId || auth.employeeId);
  }

  @Post('apply')
  @HttpCode(HttpStatus.CREATED)
  @ApiMessage('Leave request submitted successfully')
  async applyLeave(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Body() dto: ApplyLeaveDto,
  ) {
    return this.leaveService.applyLeave(auth.employeeId, dto);
  }

  @Post(':id/review')
  @HttpCode(HttpStatus.OK)
  @ApiMessage('Leave decision recorded')
  async reviewLeave(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Param('id') id: string,
    @Body() dto: ReviewDecisionDto,
  ) {
    const reviewerId = auth?.userId || auth?.employeeId || 'HR_ADMIN';
    return this.leaveService.reviewLeave(id, reviewerId, dto, {
      userId: auth?.userId,
      employeeId: auth?.employeeId,
      roles: auth?.roles,
    });
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiMessage('Leave request cancelled')
  async cancelLeave(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Param('id') id: string,
  ) {
    return this.leaveService.cancelLeave(id, auth.employeeId);
  }

  @Get()
  async listLeaves(
    @Query('status') status?: string,
    @Query('employeeId') employeeId?: string,
    @Query('hrEmail') hrEmail?: string,
  ) {
    const parsedStatus =
      status && Object.values(ApprovalStatus).includes(status.toUpperCase() as ApprovalStatus)
        ? (status.toUpperCase() as ApprovalStatus)
        : undefined;
    return this.leaveService.listLeaves(parsedStatus, employeeId, hrEmail);
  }
}

