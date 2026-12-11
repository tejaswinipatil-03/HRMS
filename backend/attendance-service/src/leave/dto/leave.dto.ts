import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  MinLength,
} from 'class-validator';
import { LeaveDayType, LeaveType } from '@prisma/client';

export class ApplyLeaveDto {
  @ApiProperty({ enum: LeaveType })
  @IsEnum(LeaveType)
  leaveType!: LeaveType;

  @ApiPropertyOptional({ enum: LeaveDayType, default: LeaveDayType.FULL_DAY })
  @IsOptional()
  @IsEnum(LeaveDayType)
  dayType?: LeaveDayType;

  @ApiProperty({ example: '2026-12-10' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'startDate must be YYYY-MM-DD' })
  startDate!: string;

  @ApiProperty({ example: '2026-12-11' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'endDate must be YYYY-MM-DD' })
  endDate!: string;

  @ApiProperty({ example: 'Family function out of town' })
  @IsString()
  @IsNotEmpty()
  @MinLength(5, { message: 'Please provide a reason of at least 5 characters' })
  reason!: string;

  @ApiPropertyOptional({ example: 'priya.patil@company.com' })
  @IsOptional()
  @IsString()
  targetHrEmail?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;
}

export class ReviewDecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsString()
  @IsIn(['APPROVED', 'REJECTED'])
  status!: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comment?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reviewerName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reviewerEmail?: string;
}

export class UpdateLeavePolicyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  displayName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(365)
  annualQuotaDays?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowHalfDay?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(90)
  minAdvanceNoticeDays?: number;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  maxConsecutiveDays?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  excludeWeekends?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  excludeHolidays?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  compOffExpiryDays?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowYearEndReset?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowCarryForward?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowEncashment?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(365)
  maxCarryForwardDays?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(365)
  maxEncashmentDays?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class AdjustLeaveBalanceDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  employeeId!: string;

  @ApiProperty({ example: 2026 })
  @IsInt()
  @Min(2020)
  @Max(2100)
  year!: number;

  @ApiProperty({ enum: LeaveType })
  @IsEnum(LeaveType)
  leaveType!: LeaveType;

  @ApiProperty({ example: 15 })
  @IsNumber()
  @Min(0)
  @Max(365)
  allocatedDays!: number;
}

export class CreatePublicHolidayDto {
  @ApiProperty({ example: '2026-12-25' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date!: string;

  @ApiProperty({ example: 'Christmas Day' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  officeId?: string;
}

