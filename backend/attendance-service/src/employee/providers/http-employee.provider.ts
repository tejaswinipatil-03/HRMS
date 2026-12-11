import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  EmployeeContactInfo,
  EmployeeProvider,
  EmployeeSettlementSummary,
  HierarchyApproversInfo,
} from '../interfaces/employee-provider.interface';
import { MockEmployeeProvider } from './mock-employee.provider';

@Injectable()
export class HttpEmployeeProvider implements EmployeeProvider {
  private readonly logger = new Logger(HttpEmployeeProvider.name);
  private readonly employeeServiceUrl: string;

  constructor(
    private readonly configService: ConfigService,
    private readonly mockProvider: MockEmployeeProvider,
  ) {
    this.employeeServiceUrl = this.configService.get<string>(
      'EMPLOYEE_SERVICE_URL',
      'http://localhost:3004/api/v1',
    );
  }

  private readonly idCache = new Map<string, { ids: string[]; expires: number }>();
  private readonly contactCache = new Map<string, { info: EmployeeContactInfo; expires: number }>();
  private readonly approversCache = new Map<string, { data: HierarchyApproversInfo; expires: number }>();

  async getEmployeeContactInfo(employeeId: string): Promise<EmployeeContactInfo | null> {
    if (!employeeId) return null;
    const cached = this.contactCache.get(employeeId);
    if (cached && cached.expires > Date.now()) {
      return cached.info;
    }
    await this.resolveEmployeeIdentifiers(employeeId);
    return this.contactCache.get(employeeId)?.info ?? null;
  }

  async resolveEmployeeIdentifiers(employeeId: string): Promise<string[]> {
    if (!employeeId) return [];

    const cached = this.idCache.get(employeeId);
    if (cached && cached.expires > Date.now()) {
      return cached.ids;
    }

    const isMock = this.configService.get<string>('EMPLOYEE_USE_MOCK', 'false') === 'true';
    if (isMock) {
      return [employeeId];
    }

    try {
      const response = await fetch(
        `${this.employeeServiceUrl}/employees/${encodeURIComponent(employeeId)}`,
        {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            'x-gateway-secret': this.configService.get<string>('GATEWAY_SHARED_SECRET', 'dev-gateway-secret'),
          },
        },
      );

      if (!response.ok) {
        return [employeeId];
      }

      const body = (await response.json()) as any;
      const emp = body?.data ?? body;
      const ids = new Set<string>();
      ids.add(employeeId);
      if (emp?.id) ids.add(String(emp.id));
      if (emp?.employeeCode) ids.add(String(emp.employeeCode));
      if (emp?.userId) ids.add(String(emp.userId));
      const result = Array.from(ids);

      const expires = Date.now() + 5 * 60 * 1000;
      const info: EmployeeContactInfo = {
        id: emp?.id ? String(emp.id) : undefined,
        employeeCode: emp?.employeeCode ? String(emp.employeeCode) : undefined,
        userId: emp?.userId ? String(emp.userId) : undefined,
        email: emp?.email ? String(emp.email) : undefined,
        fullName: emp?.firstName || emp?.lastName
          ? `${emp?.firstName || ''} ${emp?.lastName || ''}`.trim()
          : undefined,
        departmentName: emp?.department?.name ? String(emp.department.name) : undefined,
        employmentStatus: emp?.employmentStatus ? String(emp.employmentStatus) : undefined,
        roleName: emp?.role?.name ? String(emp.role.name) : undefined,
        officeIds: Array.isArray(emp?.officeIds) ? emp.officeIds.map(String) : undefined,
        managerId: emp?.manager?.employeeCode || emp?.managerId || null,
        managerEmail: emp?.manager?.email ? String(emp.manager.email) : null,
        managerName: emp?.manager?.name ? String(emp.manager.name) : null,
      };
      for (const id of result) {
        this.idCache.set(id, { ids: result, expires });
        this.contactCache.set(id, { info, expires });
      }

      return result;
    } catch {
      return [employeeId];
    }
  }

  async getHierarchyApprovers(employeeId: string): Promise<HierarchyApproversInfo | null> {
    if (!employeeId) return null;
    const cached = this.approversCache.get(employeeId);
    if (cached && cached.expires > Date.now()) {
      return cached.data;
    }

    const isMock = this.configService.get<string>('EMPLOYEE_USE_MOCK', 'false') === 'true';
    if (isMock) return null;

    try {
      const response = await fetch(
        `${this.employeeServiceUrl}/employees/${encodeURIComponent(employeeId)}/approvers`,
        {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            'x-gateway-secret': this.configService.get<string>('GATEWAY_SHARED_SECRET', 'dev-gateway-secret'),
          },
        },
      );
      if (!response.ok) return null;
      const body = (await response.json()) as any;
      const data = (body?.data ?? body) as HierarchyApproversInfo;
      if (data && data.employeeId) {
        this.approversCache.set(employeeId, { data, expires: Date.now() + 60 * 1000 });
        return data;
      }
      return null;
    } catch {
      return null;
    }
  }

  async isAssignedToOffice(employeeId: string, officeId: string): Promise<boolean> {
    const isMock = this.configService.get<string>('EMPLOYEE_USE_MOCK', 'false') === 'true';
    if (isMock) {
      return this.mockProvider.isAssignedToOffice(employeeId, officeId);
    }

    try {
      const response = await fetch(
        `${this.employeeServiceUrl}/employees/${encodeURIComponent(employeeId)}/assignment-check?officeId=${encodeURIComponent(officeId)}`,
        {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            'x-gateway-secret': this.configService.get<string>('GATEWAY_SHARED_SECRET', 'dev-gateway-secret'),
          },
        },
      );

      if (!response.ok) {
        if (response.status === 404) {
          this.logger.warn(`Employee ${employeeId} not found in Employee Service; failing closed.`);
          return false;
        }
        this.logger.error(`Employee service returned status ${response.status}; falling back to mock provider.`);
        return this.mockProvider.isAssignedToOffice(employeeId, officeId);
      }

      const body = (await response.json()) as { success: boolean; data?: { isAssigned: boolean } };
      return body.data?.isAssigned ?? false;
    } catch (error) {
      this.logger.warn(
        `Failed to reach Employee Service at ${this.employeeServiceUrl} (${(error as Error).message}); falling back to mock provider.`,
      );
      return this.mockProvider.isAssignedToOffice(employeeId, officeId);
    }
  }

  async setEmployeeLeaveStatus(employeeId: string, status: 'ON_LEAVE' | 'ACTIVE'): Promise<boolean> {
    const isMock = this.configService.get<string>('EMPLOYEE_USE_MOCK', 'false') === 'true';
    if (isMock) {
      return this.mockProvider.setEmployeeLeaveStatus(employeeId, status);
    }
    try {
      const response = await fetch(
        `${this.employeeServiceUrl}/employees/${encodeURIComponent(employeeId)}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'x-gateway-secret': this.configService.get<string>('GATEWAY_SHARED_SECRET', 'dev-gateway-secret'),
          },
          body: JSON.stringify({ status }),
        },
      );
      if (!response.ok) {
        this.logger.warn(`Failed to update employee ${employeeId} status to ${status}: HTTP ${response.status}`);
        return false;
      }
      // Invalidate cached profile info so next read reflects new status
      this.idCache.delete(employeeId);
      this.contactCache.delete(employeeId);
      return true;
    } catch (error) {
      this.logger.warn(
        `Error updating employee ${employeeId} status to ${status}: ${(error as Error).message}`,
      );
      return false;
    }
  }

  async listEmployeesForSettlement(): Promise<EmployeeSettlementSummary[]> {
    const isMock = this.configService.get<string>('EMPLOYEE_USE_MOCK', 'false') === 'true';
    if (isMock) {
      return [];
    }
    try {
      const response = await fetch(`${this.employeeServiceUrl}/employees?all=true`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          'x-gateway-secret': this.configService.get<string>('GATEWAY_SHARED_SECRET', 'dev-gateway-secret'),
        },
      });
      if (!response.ok) {
        this.logger.warn(`Failed to list employees for settlement: HTTP ${response.status}`);
        return [];
      }
      const body = (await response.json()) as any;
      const raw = body?.data ?? body;
      const items: any[] = Array.isArray(raw)
        ? raw
        : Array.isArray(raw?.items)
        ? raw.items
        : Array.isArray(raw?.employees)
        ? raw.employees
        : [];
      return items
        .filter((e) => e && (e.employeeCode || e.id))
        .map((e) => ({
          employeeCode: String(e.employeeCode || e.id),
          id: e.id ? String(e.id) : undefined,
          fullName:
            e.firstName || e.lastName
              ? `${e.firstName || ''} ${e.lastName || ''}`.trim()
              : e.fullName
              ? String(e.fullName)
              : undefined,
          email: e.email ? String(e.email) : undefined,
          employmentStatus: e.employmentStatus
            ? String(e.employmentStatus)
            : e.status
            ? String(e.status)
            : undefined,
          dateOfJoining: e.dateOfJoining ? String(e.dateOfJoining) : null,
          deactivatedAt: e.deactivatedAt ? String(e.deactivatedAt) : null,
          officeIds: Array.isArray(e.officeIds) ? e.officeIds.map(String) : undefined,
        }));
    } catch (error) {
      this.logger.warn(
        `Error fetching employees for settlement from ${this.employeeServiceUrl}: ${(error as Error).message}`,
      );
      return [];
    }
  }
}
