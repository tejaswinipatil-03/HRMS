import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  EncashmentFormulaType,
  EncashmentPaymentStatus,
  FinancialYearType,
  LeaveSettlementPolicyType,
} from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class UpsertLeaveYearConfigDto {
  @ApiPropertyOptional({ example: 'DEFAULT' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  companyId?: string;

  @ApiPropertyOptional({ enum: FinancialYearType })
  @IsOptional()
  @IsEnum(FinancialYearType)
  financialYearType?: FinancialYearType;

  @ApiPropertyOptional({ example: 7, description: 'Starting month (1-12)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  startMonth?: number;

  @ApiPropertyOptional({ example: 1, description: 'Starting day of month (1-31)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  startDay?: number;

  @ApiPropertyOptional({ example: 6, description: 'Ending month (1-12)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  endMonth?: number;

  @ApiPropertyOptional({ example: 30, description: 'Ending day of month (1-31)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  endDay?: number;

  @ApiPropertyOptional({ example: '2026-04-01' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'customStartDate must be YYYY-MM-DD' })
  customStartDate?: string | null;

  @ApiPropertyOptional({ example: '2027-03-31' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'customEndDate must be YYYY-MM-DD' })
  customEndDate?: string | null;

  @ApiPropertyOptional({ example: 2026, description: 'Reference start year for preset April-March or Jan-Dec periods' })
  @IsOptional()
  @IsInt()
  @Min(2020)
  @Max(2100)
  referenceYear?: number;

  @ApiPropertyOptional({ example: 'Asia/Kolkata' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({ enum: LeaveSettlementPolicyType })
  @IsOptional()
  @IsEnum(LeaveSettlementPolicyType)
  settlementPolicy?: LeaveSettlementPolicyType;

  @ApiPropertyOptional({ enum: EncashmentFormulaType, nullable: true })
  @IsOptional()
  @IsEnum(EncashmentFormulaType)
  encashmentFormulaType?: EncashmentFormulaType | null;

  @ApiPropertyOptional({ example: 1500, nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  encashmentDailyRate?: number | null;

  @ApiPropertyOptional({ example: 45000, nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  encashmentMonthlySalary?: number | null;

  @ApiPropertyOptional({ example: 30, nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(366)
  encashmentSalaryDivisor?: number | null;

  @ApiPropertyOptional({ example: 1, nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(10)
  encashmentMultiplier?: number | null;

  @ApiPropertyOptional({ example: 'INR' })
  @IsOptional()
  @IsString()
  @MaxLength(12)
  encashmentCurrency?: string;

  @ApiPropertyOptional({ example: 'Annual policy review for FY 2026-27' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  changeReason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(128)
  updatedByName?: string;
}

export class UpsertEmployeeEncashmentRateDto {
  @ApiPropertyOptional({ example: 'DEFAULT' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  companyId?: string;

  @ApiProperty({ example: 'EMP-001' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  employeeId!: string;

  @ApiPropertyOptional({ example: 60000, nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  monthlySalary?: number | null;

  @ApiPropertyOptional({ example: 2500, nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  dailyRateOverride?: number | null;

  @ApiPropertyOptional({ example: 'INR' })
  @IsOptional()
  @IsString()
  @MaxLength(12)
  currency?: string;
}

export class ExecuteYearEndSettlementDto {
  @ApiPropertyOptional({ example: 'DEFAULT' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  companyId?: string;

  @ApiPropertyOptional({
    example: '2026',
    description: 'Leave year key to settle; defaults to the configured active leave year',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  leaveYearKey?: string;

  @ApiPropertyOptional({
    default: false,
    description: 'Explicit confirmation when admin settles a period prior to its end date',
  })
  @IsOptional()
  @IsBoolean()
  allowEarlyClose?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(128)
  triggeredByName?: string;
}

export class UpdateEncashmentPaymentDto {
  @ApiProperty({ enum: EncashmentPaymentStatus })
  @IsEnum(EncashmentPaymentStatus)
  paymentStatus!: EncashmentPaymentStatus;

  @ApiPropertyOptional({ example: 'PAYROLL-2027-04-001' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  paymentReference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
