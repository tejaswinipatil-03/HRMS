import { HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/exceptions/app.exception';
import { ErrorCodes } from '../../common/constants/error-codes';
import { CreateDepartmentDto, UpdateDepartmentDto } from '../dto/department.dto';
import { CreateDesignationDto } from '../dto/designation.dto';

@Injectable()
export class OrganizationService {
  constructor(private readonly prisma: PrismaService) {}

  async listDepartments() {
    const departments = await this.prisma.department.findMany({
      include: {
        designations: true,
        _count: { select: { employees: true } },
      },
      orderBy: { name: 'asc' },
    });

    return departments.map((d: any) => ({
      id: d.code || d.id,
      code: d.code,
      name: d.name,
      description: d.description,
      status: 'ACTIVE',
      employeeCount: d._count?.employees ?? 0,
      createdAt: d.createdAt?.toISOString?.() ?? d.createdAt,
      updatedAt: d.updatedAt?.toISOString?.() ?? d.updatedAt,
      designations: (d.designations || []).map((des: any) => ({
        ...des,
        id: des.code || des.id,
        departmentId: d.code || d.id,
      })),
    }));
  }

  async createDepartment(dto: CreateDepartmentDto) {
    const cleanCode = dto.code.trim().toUpperCase();
    const cleanName = dto.name.trim();
    const existing = await this.prisma.department.findFirst({
      where: { OR: [{ code: cleanCode }, { name: cleanName }] },
    });
    if (existing) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `Department with code "${cleanCode}" or name "${cleanName}" already exists`,
        HttpStatus.CONFLICT,
      );
    }

    const created = await this.prisma.department.create({
      data: {
        code: cleanCode,
        name: cleanName,
        description: dto.description?.trim() || undefined,
      },
    });
    return {
      id: created.code || created.id,
      code: created.code,
      name: created.name,
      description: created.description,
      status: 'ACTIVE',
      employeeCount: 0,
    };
  }

  async updateDepartment(idOrCode: string, dto: UpdateDepartmentDto) {
    const existing = await this.prisma.department.findFirst({
      where: { OR: [{ id: idOrCode }, { code: idOrCode }] },
      include: { _count: { select: { employees: true } } },
    });
    if (!existing) {
      throw new AppException(ErrorCodes.DEPARTMENT_NOT_FOUND, 'Department not found', HttpStatus.NOT_FOUND);
    }

    const nextCode = dto.code !== undefined ? dto.code.trim().toUpperCase() : undefined;
    const nextName = dto.name !== undefined ? dto.name.trim() : undefined;

    if (nextCode && nextCode !== existing.code) {
      const conflict = await this.prisma.department.findUnique({ where: { code: nextCode } });
      if (conflict && conflict.id !== existing.id) {
        throw new AppException(
          ErrorCodes.VALIDATION_FAILED,
          `Department with code "${nextCode}" already exists`,
          HttpStatus.CONFLICT,
        );
      }
    }

    const updated = await this.prisma.department.update({
      where: { id: existing.id },
      data: {
        code: nextCode,
        name: nextName,
        description: dto.description !== undefined ? dto.description?.trim() || null : undefined,
      },
    });

    return {
      id: updated.code || updated.id,
      code: updated.code,
      name: updated.name,
      description: updated.description,
      status: 'ACTIVE',
      employeeCount: existing._count?.employees ?? 0,
    };
  }

  async deleteDepartment(idOrCode: string) {
    const existing = await this.prisma.department.findFirst({
      where: { OR: [{ id: idOrCode }, { code: idOrCode }] },
      include: { _count: { select: { employees: true, designations: true } } },
    });
    if (!existing) {
      throw new AppException(ErrorCodes.DEPARTMENT_NOT_FOUND, 'Department not found', HttpStatus.NOT_FOUND);
    }

    if ((existing._count?.employees ?? 0) > 0) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `Cannot remove department "${existing.name}" while ${existing._count.employees} employee(s) are assigned. Reassign them first.`,
        HttpStatus.CONFLICT,
      );
    }

    if ((existing._count?.designations ?? 0) > 0) {
      await this.prisma.designation.deleteMany({ where: { departmentId: existing.id } });
    }

    await this.prisma.department.delete({ where: { id: existing.id } });
    return {
      success: true,
      id: existing.code || existing.id,
      message: `Department "${existing.name}" removed successfully`,
    };
  }

  async listDesignations(departmentId?: string) {
    let whereClause: any = {};
    if (departmentId) {
      const dept = await this.prisma.department.findFirst({
        where: { OR: [{ id: departmentId }, { code: departmentId }] },
      });
      whereClause = dept ? { departmentId: dept.id } : { departmentId };
    }

    const designations = await this.prisma.designation.findMany({
      where: whereClause,
      include: { department: true },
      orderBy: { title: 'asc' },
    });

    return designations.map((des: any) => ({
      id: des.code || des.id,
      code: des.code,
      title: des.title,
      description: des.description,
      departmentId: des.department?.code || des.departmentId,
      department: des.department
        ? {
            id: des.department.code || des.department.id,
            code: des.department.code,
            name: des.department.name,
            description: des.department.description,
          }
        : null,
    }));
  }

  async createDesignation(dto: CreateDesignationDto) {
    const existing = await this.prisma.designation.findUnique({
      where: { code: dto.code },
    });
    if (existing) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `Designation with code ${dto.code} already exists`,
        HttpStatus.CONFLICT,
      );
    }

    let resolvedDeptId = dto.departmentId;
    const dept = await this.prisma.department.findFirst({
      where: { OR: [{ id: dto.departmentId }, { code: dto.departmentId }] },
    });
    if (dept) {
      resolvedDeptId = dept.id;
    }

    const created = await this.prisma.designation.create({
      data: {
        ...dto,
        departmentId: resolvedDeptId,
      },
      include: { department: true },
    });

    return {
      id: created.code || created.id,
      code: created.code,
      title: created.title,
      departmentId: created.department?.code || created.departmentId,
      department: created.department
        ? {
            id: created.department.code || created.department.id,
            code: created.department.code,
            name: created.department.name,
            description: created.department.description,
          }
        : null,
    };
  }

  async listRoles() {
    return [
      { id: 'role-super-admin', name: 'SUPER_ADMIN', description: 'Full administrative access across the system', employeeCount: 1 },
      { id: 'role-hr-admin', name: 'HR_ADMIN', description: 'Manages office-scoped employees, approvals, and HR operations', employeeCount: 1 },
      { id: 'role-manager', name: 'MANAGER', description: 'Department Manager overseeing direct reports and team approvals', employeeCount: 1 },
      { id: 'role-employee', name: 'EMPLOYEE', description: 'Standard employee with access to their own record', employeeCount: 1 },
    ];
  }
}

