import type { AuthUser } from '../types/auth';
import type { Employee } from '../types/employee';
import type { Office } from '../features/geofence/types/geofence';
import { fetchEmployeeMe, fetchEmployees } from '../services/employeeService';

export interface OfficeIdentifier {
  id: string;
  code?: string;
  name?: string;
}

/**
 * Checks whether an employee belongs to a specific office by inspecting:
 * 1. officeLocationId
 * 2. primaryOfficeId
 * 3. officeIds array
 * 4. assignedOffices array
 * 5. assignments array
 * 6. officeLocationName string matching
 */
export function isEmployeeInOffice(
  employee: Employee,
  office: OfficeIdentifier
): boolean {
  if (!employee || !office) return false;

  const offId = (office.id || '').trim().toLowerCase();
  const offCode = (office.code || '').trim().toLowerCase();
  const offName = (office.name || '').trim().toLowerCase();

  // 1. Direct officeLocationId check
  if (employee.officeLocationId) {
    const loc = employee.officeLocationId.trim().toLowerCase();
    if (loc === offId || (offCode && loc === offCode)) {
      return true;
    }
  }

  // 2. primaryOfficeId check
  if (employee.primaryOfficeId) {
    const prim = employee.primaryOfficeId.trim().toLowerCase();
    if (prim === offId || (offCode && prim === offCode)) {
      return true;
    }
  }

  // 3. officeIds array check
  if (Array.isArray(employee.officeIds) && employee.officeIds.length > 0) {
    const hasMatch = employee.officeIds.some((id) => {
      const lower = id.trim().toLowerCase();
      return lower === offId || (offCode && lower === offCode);
    });
    if (hasMatch) return true;
  }

  // 4. assignedOffices array check
  if (Array.isArray(employee.assignedOffices) && employee.assignedOffices.length > 0) {
    const hasMatch = employee.assignedOffices.some((ao) => {
      const aoId = (ao.id || '').trim().toLowerCase();
      const aoCode = (ao.code || '').trim().toLowerCase();
      const aoName = (ao.name || '').trim().toLowerCase();
      return (
        aoId === offId ||
        (offCode && (aoId === offCode || aoCode === offCode)) ||
        (offName && (aoName === offName || aoName.includes(offName) || offName.includes(aoName)))
      );
    });
    if (hasMatch) return true;
  }

  // 5. Raw assignments array check
  const rawAssignments = (employee as any).assignments;
  if (Array.isArray(rawAssignments) && rawAssignments.length > 0) {
    const hasMatch = rawAssignments.some((a: any) => {
      const aOffId = (a.officeId || a.office?.id || '').trim().toLowerCase();
      const aOffCode = (a.office?.code || '').trim().toLowerCase();
      return (
        aOffId === offId ||
        (offCode && (aOffId === offCode || aOffCode === offCode))
      );
    });
    if (hasMatch) return true;
  }

  // 6. Name string fuzzy match
  if (employee.officeLocationName && typeof employee.officeLocationName === 'string') {
    const locLower = employee.officeLocationName.toLowerCase();
    if (
      (offName && locLower.includes(offName)) ||
      (offCode && locLower.includes(offCode))
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Checks whether an employee belongs to ANY of the given offices.
 * If office list is empty, returns true (no filter).
 */
export function isEmployeeInAnyOffice(
  employee: Employee,
  offices: OfficeIdentifier[]
): boolean {
  if (!offices || offices.length === 0) return true;
  return offices.some((off) => isEmployeeInOffice(employee, off));
}

export interface HrOfficeScopeResult {
  scopeType?: 'ALL' | 'HR_OFFICE' | 'MANAGER_TEAM';
  hrEmployee: Employee | null;
  managerEmployee?: Employee | null;
  assignedOffices: Office[];
  isScoped: boolean;
  jurisdictionLabel: string;
}

export function isEmployeeAssignedToManager(
  employee: Employee,
  manager: Employee | null | undefined,
): boolean {
  if (!employee || !manager) return false;
  const empMgrId = String(employee.managerId || employee.manager?.employeeCode || employee.manager?.id || '').trim().toLowerCase();
  if (!empMgrId) return false;
  const mgrCandidates = [manager.id, manager.employeeCode, (manager as any).userId]
    .filter(Boolean)
    .map((v) => String(v).trim().toLowerCase());
  return mgrCandidates.includes(empMgrId);
}

export function filterEmployeesForViewerScope(
  employees: Employee[],
  scope: HrOfficeScopeResult,
): Employee[] {
  if (!scope.isScoped) return employees;
  if (scope.scopeType === 'MANAGER_TEAM') {
    return employees.filter((emp) => isEmployeeAssignedToManager(emp, scope.managerEmployee));
  }
  return employees.filter((emp) => isEmployeeInAnyOffice(emp, scope.assignedOffices));
}

/**
 * Resolves the logged-in user's data visibility scope:
 * - ADMIN: global visibility (isScoped = false)
 * - HR: office-scoped visibility (HR's assigned offices)
 * - MANAGER: direct-report team visibility (employees whose managerId === currentManager)
 */
let cachedStaffEmp: { userId: string; emp: Employee | null; exp: number } | null = null;

export async function resolveCurrentStaffEmployee(user: AuthUser | null): Promise<Employee | null> {
  if (!user) return null;
  const now = Date.now();
  if (cachedStaffEmp && cachedStaffEmp.userId === user.id && cachedStaffEmp.exp > now) {
    return cachedStaffEmp.emp;
  }

  let emp = await fetchEmployeeMe().catch(() => null);
  if (!emp && user.email) {
    const cleanEmail = user.email.toLowerCase().replace(/\.hr\d*(?=@|$)/i, '');
    const res = await fetchEmployees({ search: cleanEmail }).catch(() => ({ data: [] as Employee[] }));
    const list = Array.isArray(res.data) ? res.data : [];
    emp =
      list.find(
        (e) =>
          e.email?.toLowerCase() === user.email.toLowerCase() ||
          e.email?.toLowerCase() === cleanEmail,
      ) ||
      list[0] ||
      null;
  }
  cachedStaffEmp = { userId: user.id, emp, exp: now + 5 * 60 * 1000 };
  return emp;
}

export async function resolveHrOfficeScope(
  user: AuthUser | null,
  allOffices: Office[]
): Promise<HrOfficeScopeResult> {
  if (!user || (user.appRole !== 'HR' && user.appRole !== 'MANAGER')) {
    return {
      scopeType: 'ALL',
      hrEmployee: null,
      managerEmployee: null,
      assignedOffices: allOffices,
      isScoped: false,
      jurisdictionLabel: 'All Offices (Organization-Wide)',
    };
  }

  try {
    const staffEmp = await resolveCurrentStaffEmployee(user);

    if (user.appRole === 'MANAGER') {
      const mgrName = staffEmp
        ? `${staffEmp.firstName} ${staffEmp.lastName}`.trim()
        : user.fullName || user.email || 'Manager';
      const deptName = staffEmp?.department?.name ? ` • ${staffEmp.department.name}` : '';
      return {
        scopeType: 'MANAGER_TEAM',
        hrEmployee: null,
        managerEmployee: staffEmp,
        assignedOffices: allOffices,
        isScoped: true,
        jurisdictionLabel: `Managed Team: ${mgrName}${deptName}`,
      };
    }

    if (staffEmp) {
      const matched = allOffices.filter((off) => isEmployeeInOffice(staffEmp, off));

      if (matched.length > 0) {
        return {
          scopeType: 'HR_OFFICE',
          hrEmployee: staffEmp,
          managerEmployee: null,
          assignedOffices: matched,
          isScoped: true,
          jurisdictionLabel: matched.map((o) => `${o.name} (${o.code})`).join(', '),
        };
      }

      if (Array.isArray(staffEmp.assignedOffices) && staffEmp.assignedOffices.length > 0) {
        const virtualOffices: Office[] = staffEmp.assignedOffices.map((ao) => ({
          id: ao.id,
          code: ao.code || ao.id,
          name: ao.name,
          isActive: true,
        }));
        return {
          scopeType: 'HR_OFFICE',
          hrEmployee: staffEmp,
          managerEmployee: null,
          assignedOffices: virtualOffices,
          isScoped: true,
          jurisdictionLabel: virtualOffices.map((o) => `${o.name} (${o.code})`).join(', '),
        };
      }

      if (staffEmp.officeLocationName) {
        const nameMatches = allOffices.filter(
          (o) =>
            staffEmp.officeLocationName!.toLowerCase().includes(o.name.toLowerCase()) ||
            staffEmp.officeLocationName!.toLowerCase().includes(o.code.toLowerCase())
        );
        if (nameMatches.length > 0) {
          return {
            scopeType: 'HR_OFFICE',
            hrEmployee: staffEmp,
            managerEmployee: null,
            assignedOffices: nameMatches,
            isScoped: true,
            jurisdictionLabel: nameMatches.map((o) => `${o.name} (${o.code})`).join(', '),
          };
        }
      }
    }
  } catch (err) {
    console.warn('Could not resolve user office/team scope from employee service:', err);
  }

  return {
    scopeType: 'ALL',
    hrEmployee: null,
    managerEmployee: null,
    assignedOffices: allOffices,
    isScoped: false,
    jurisdictionLabel: 'All Offices',
  };
}

export const resolveHrAssignedOffices = resolveHrOfficeScope;

