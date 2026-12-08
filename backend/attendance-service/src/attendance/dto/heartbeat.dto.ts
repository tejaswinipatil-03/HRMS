import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsNotEmpty, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { LocationDto } from './location.dto';

export class HeartbeatDto {
  @ApiProperty({ example: 'OFFICE-001' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  officeId: string;

  @ApiProperty({ example: true })
  @IsBoolean()
  locationEnabled: boolean;

  @ApiPropertyOptional({ type: LocationDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => LocationDto)
  location?: LocationDto;
}
