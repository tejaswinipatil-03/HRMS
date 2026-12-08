import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ApprovalStatus } from '@prisma/client';
import { ApiMessage } from '../../common/decorators/api-message.decorator';
import { CurrentEmployee } from '../../common/decorators/current-employee.decorator';
import { EmployeeAuthContext } from '../../common/interfaces/employee-auth-context.interface';
import { RequestCompOffDto } from '../dto/comp-off.dto';
import { ReviewDecisionDto } from '../dto/leave.dto';
import { CompOffService } from '../services/comp-off.service';

@ApiTags('comp-offs')
@Controller('comp-offs')
export class CompOffController {
  constructor(private readonly compOffService: CompOffService) {}

  @Get('eligible')
  async getEligibleDates(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.compOffService.getEligibleDates(employeeId || auth.employeeId);
  }

  @Get('my')
  async getMyCompOffs(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.compOffService.getMyCompOffs(employeeId || auth.employeeId);
  }

  @Post('request')
  @HttpCode(HttpStatus.CREATED)
  @ApiMessage('Comp-Off grant request submitted successfully')
  async requestCompOff(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Body() dto: RequestCompOffDto,
  ) {
    return this.compOffService.requestCompOff(auth.employeeId, dto);
  }

  @Post(':id/review')
  @HttpCode(HttpStatus.OK)
  @ApiMessage('Comp-Off decision recorded')
  async reviewCompOff(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Param('id') id: string,
    @Body() dto: ReviewDecisionDto,
  ) {
    const reviewerId = auth?.userId || auth?.employeeId || 'HR_ADMIN';
    return this.compOffService.reviewCompOff(id, reviewerId, dto, {
      userId: auth?.userId,
      employeeId: auth?.employeeId,
      roles: auth?.roles,
    });
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiMessage('Comp-Off request cancelled')
  async cancelCompOff(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Param('id') id: string,
  ) {
    return this.compOffService.cancelCompOff(id, auth.employeeId);
  }

  @Get()
  async listCompOffs(
    @Query('status') status?: string,
    @Query('employeeId') employeeId?: string,
    @Query('hrEmail') hrEmail?: string,
  ) {
    const parsedStatus =
      status && Object.values(ApprovalStatus).includes(status.toUpperCase() as ApprovalStatus)
        ? (status.toUpperCase() as ApprovalStatus)
        : undefined;
    return this.compOffService.listCompOffs(parsedStatus, employeeId, hrEmail);
  }
}

