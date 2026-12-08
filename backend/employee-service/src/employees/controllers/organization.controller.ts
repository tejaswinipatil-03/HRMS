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
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { OrganizationService } from '../services/organization.service';
import { CreateDepartmentDto, UpdateDepartmentDto } from '../dto/department.dto';
import { CreateDesignationDto } from '../dto/designation.dto';
import { ApiMessage } from '../../common/decorators/api-message.decorator';
import { assertAdminRequest } from '../../common/utils/request-user.util';

@ApiTags('organization')
@Controller('organization')
export class OrganizationController {
  constructor(private readonly orgService: OrganizationService) {}

  @Get('departments')
  @ApiOperation({ summary: 'List all departments with their designations' })
  async listDepartments() {
    return this.orgService.listDepartments();
  }

  @Post('departments')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new department (Admin only)' })
  @ApiMessage('Department created successfully')
  async createDepartment(@Req() req: Request, @Body() dto: CreateDepartmentDto) {
    assertAdminRequest(req, 'create departments');
    return this.orgService.createDepartment(dto);
  }

  @Patch('departments/:id')
  @ApiOperation({ summary: 'Update a department (Admin only)' })
  @ApiMessage('Department updated successfully')
  async updateDepartment(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() dto: UpdateDepartmentDto,
  ) {
    assertAdminRequest(req, 'update departments');
    return this.orgService.updateDepartment(id, dto);
  }

  @Delete('departments/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete an empty department (Admin only)' })
  @ApiMessage('Department removed successfully')
  async deleteDepartment(@Req() req: Request, @Param('id') id: string) {
    assertAdminRequest(req, 'remove departments');
    return this.orgService.deleteDepartment(id);
  }

  @Get('designations')
  @ApiOperation({ summary: 'List designations' })
  async listDesignations(@Query('departmentId') departmentId?: string) {
    return this.orgService.listDesignations(departmentId);
  }

  @Post('designations')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new designation' })
  @ApiMessage('Designation created successfully')
  async createDesignation(@Body() dto: CreateDesignationDto) {
    return this.orgService.createDesignation(dto);
  }
}
