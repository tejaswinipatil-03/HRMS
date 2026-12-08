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
import { ApiMessage } from '../../common/decorators/api-message.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { assertAdminRequest } from '../../common/utils/request-user.util';

@ApiTags('departments')
@Controller('departments')
export class DepartmentsController {
  constructor(private readonly orgService: OrganizationService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'List all departments (for dropdowns and directory)' })
  async listDepartments(
    @Query('limit') limit?: number,
    @Query('status') status?: string,
  ) {
    return this.orgService.listDepartments();
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new department (Admin only)' })
  @ApiMessage('Department created successfully')
  async createDepartment(@Req() req: Request, @Body() dto: CreateDepartmentDto) {
    assertAdminRequest(req, 'create departments');
    return this.orgService.createDepartment(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update an existing department (Admin only)' })
  @ApiMessage('Department updated successfully')
  async updateDepartment(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() dto: UpdateDepartmentDto,
  ) {
    assertAdminRequest(req, 'update departments');
    return this.orgService.updateDepartment(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete an empty department (Admin only)' })
  @ApiMessage('Department removed successfully')
  async deleteDepartment(@Req() req: Request, @Param('id') id: string) {
    assertAdminRequest(req, 'remove departments');
    return this.orgService.deleteDepartment(id);
  }
}
