/**
 * The Attendance Service does not own employee profiles or office
 * assignments — that belongs to the Employee Service. This interface
 * is the only way attendance logic asks "is this employee allowed to
 * work at this office?". Swap MockEmployeeProvider for a real
 * HTTP-backed implementation once the Employee Service exists.
 */
export interface EmployeeContactInfo {
  id?: string;
  employeeCode?: string;
  userId?: string;
  email?: string;
  fullName?: string;
  departmentName?: string;
  employmentStatus?: string;
  roleName?: string;
  officeIds?: string[];
  managerId?: string | null;
  managerEmail?: string | null;
  managerName?: string | null;
}

export interface HierarchyApproversInfo {
  employeeId: string;
  fullName?: string;
  email?: string;
  role: string;
  officeIds: string[];
  manager?: {
    id: string;
    employeeCode?: string;
    name: string;
    email: string;
  } | null;
  locationHrs: Array<{
    id: string;
    name: string;
    email: string;
    role?: string;
    officeIds?: string[];
  }>;
  admins: Array<{
    id: string;
    name: string;
    email: string;
    role?: string;
  }>;
}

export interface EmployeeSettlementSummary {
  employeeCode: string;
  id?: string;
  fullName?: string;
  email?: string;
  employmentStatus?: string;
  dateOfJoining?: string | null;
  deactivatedAt?: string | null;
  officeIds?: string[];
}

export interface EmployeeProvider {
  isAssignedToOffice(employeeId: string, officeId: string): Promise<boolean>;
  resolveEmployeeIdentifiers?(employeeId: string): Promise<string[]>;
  getEmployeeContactInfo?(employeeId: string): Promise<EmployeeContactInfo | null>;
  getHierarchyApprovers?(employeeId: string): Promise<HierarchyApproversInfo | null>;
  setEmployeeLeaveStatus?(employeeId: string, status: 'ON_LEAVE' | 'ACTIVE'): Promise<boolean>;
  listEmployeesForSettlement?(companyId?: string): Promise<EmployeeSettlementSummary[]>;
}

export const EMPLOYEE_PROVIDER = Symbol('EMPLOYEE_PROVIDER');
