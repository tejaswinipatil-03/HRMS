import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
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

export class RequestCompOffDto {
  @ApiProperty({ example: '2026-12-06' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'workedDate must be YYYY-MM-DD' })
  workedDate!: string;

  @ApiProperty({ example: 1, enum: [0.5, 1] })
  @IsNumber()
  @IsIn([0.5, 1], { message: 'daysRequested must be 0.5 (half-day) or 1 (full-day)' })
  daysRequested!: number;

  @ApiPropertyOptional({ example: 8.5 })
  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(24)
  workedHours?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  attendanceSessionId?: string;

  @ApiProperty({ example: 'Worked Sunday release deployment and production monitoring' })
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

