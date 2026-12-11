import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { YearEndTransactionType } from '@prisma/client';
import { ErrorCodes } from '../../common/constants/error-codes';
import { ApiMessage } from '../../common/decorators/api-message.decorator';
import { CurrentEmployee } from '../../common/decorators/current-employee.decorator';
import { AppException } from '../../common/exceptions/app.exception';
import { EmployeeAuthContext } from '../../common/interfaces/employee-auth-context.interface';
import {
  ExecuteYearEndSettlementDto,
  UpdateEncashmentPaymentDto,
  UpsertEmployeeEncashmentRateDto,
  UpsertLeaveYearConfigDto,
} from '../dto/leave-settlement.dto';
import { LeaveSettlementService } from '../services/leave-settlement.service';

@ApiTags('leave-settlement')
@Controller('leaves/settlement')
export class LeaveSettlementController {
  constructor(private readonly settlementService: LeaveSettlementService) {}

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

  @Get('config')
  async getConfig(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('companyId') companyId?: string,
  ) {
    this.assertAdmin(auth, 'view leave year & settlement policy configuration');
    return this.settlementService.getCompanyConfig(companyId || 'DEFAULT');
  }

  @Put('config')
  @ApiMessage('Leave year and settlement policy saved')
  async upsertConfig(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Body() dto: UpsertLeaveYearConfigDto,
  ) {
    this.assertAdmin(auth, 'configure leave year & settlement policies');
    return this.settlementService.upsertConfig(dto, {
      userId: auth.userId || auth.employeeId,
      name: dto.updatedByName || auth.employeeId || 'Administrator',
    });
  }

  @Get('encashment-rates')
  async listEncashmentRates(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('companyId') companyId?: string,
  ) {
    this.assertAdmin(auth, 'view employee encashment rates');
    return this.settlementService.listEmployeeEncashmentRates(companyId || 'DEFAULT');
  }

  @Put('encashment-rates')
  @ApiMessage('Employee encashment rate saved')
  async upsertEncashmentRate(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Body() dto: UpsertEmployeeEncashmentRateDto,
  ) {
    this.assertAdmin(auth, 'configure employee encashment rates');
    return this.settlementService.upsertEmployeeEncashmentRate(dto, {
      userId: auth.userId || auth.employeeId,
    });
  }

  @Get('preview')
  async previewYearEnd(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('companyId') companyId?: string,
  ) {
    this.assertAdmin(auth, 'preview year-end leave settlement');
    return this.settlementService.previewYearEndSettlement(companyId || 'DEFAULT');
  }

  @Post('run')
  @HttpCode(HttpStatus.OK)
  @ApiMessage('Year-end leave settlement executed')
  async runYearEnd(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Body() dto: ExecuteYearEndSettlementDto,
  ) {
    this.assertAdmin(auth, 'execute year-end leave settlement');
    return this.settlementService.executeYearEndSettlement(dto, 'ADMIN', {
      userId: auth.userId || auth.employeeId,
      name: dto.triggeredByName || auth.employeeId || 'Administrator',
    });
  }

  @Get('runs')
  async listRuns(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('companyId') companyId?: string,
  ) {
    this.assertAdmin(auth, 'view year-end settlement runs');
    return this.settlementService.getProcessingRuns(companyId || 'DEFAULT');
  }

  @Get('transactions')
  async listTransactions(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('companyId') companyId?: string,
    @Query('leaveYearKey') leaveYearKey?: string,
    @Query('employeeId') employeeId?: string,
    @Query('transactionType') transactionType?: string,
  ) {
    this.assertAdmin(auth, 'view year-end leave settlement transactions');
    const parsedType =
      transactionType &&
      Object.values(YearEndTransactionType).includes(
        transactionType.toUpperCase() as YearEndTransactionType,
      )
        ? (transactionType.toUpperCase() as YearEndTransactionType)
        : undefined;

    return this.settlementService.getTransactions({
      companyId: companyId || 'DEFAULT',
      leaveYearKey,
      employeeId,
      transactionType: parsedType,
    });
  }

  @Patch('transactions/:id/payment')
  @ApiMessage('Encashment payment status updated')
  async updateEncashmentPayment(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Param('id') id: string,
    @Body() dto: UpdateEncashmentPaymentDto,
  ) {
    this.assertAdmin(auth, 'update leave encashment payment status');
    return this.settlementService.updateEncashmentPaymentStatus(id, dto);
  }

  @Get('audit-logs')
  async listAuditLogs(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('companyId') companyId?: string,
  ) {
    this.assertAdmin(auth, 'view leave year configuration audit logs');
    return this.settlementService.getAuditLogs(companyId || 'DEFAULT');
  }
}
