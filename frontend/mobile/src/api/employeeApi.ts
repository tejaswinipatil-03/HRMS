import { employeeClient } from './client';

export interface EmployeeProfile {
  id: string;
  userId: string | null;
  employeeCode: string;
  firstName: string;
  lastName: string;
  email: string;
  personalEmail: string | null;
  phone: string;
  dateOfBirth: string | null;
  gender: 'MALE' | 'FEMALE' | 'OTHER' | 'PREFER_NOT_TO_SAY' | string | null;
  bloodGroup?: string | null;
  address: string | null;
  permanentAddress?: string | null;
  alternatePhone?: string | null;
  emergencyContactName?: string | null;
  emergencyContactRelation?: string | null;
  emergencyContactPhone?: string | null;
  profilePhotoUrl: string | null;
  isOnboarded?: boolean;
  dateOfJoining: string;
  jobTitle: string;
  employmentStatus?: string;
  status: 'ACTIVE' | 'INACTIVE' | 'ON_LEAVE' | 'SUSPENDED' | 'TERMINATED';
  department?: {
    id: string;
    name: string;
    code: string;
  } | null;
  designation?: {
    id: string;
    title: string;
    code?: string;
  } | null;
  role?: {
    id: string;
    name: string;
  } | null;
  managerId?: string | null;
  manager?: {
    id: string;
    employeeCode?: string;
    name: string;
    email: string;
  } | null;
  officeLocationId?: string | null;
  officeLocationName?: string | null;
  officeLocationNames?: string[];
  primaryOfficeId?: string | null;
  officeIds?: string[];
  assignedOffices?: Array<{
    id: string;
    code?: string;
    name?: string;
    isPrimary?: boolean;
    isActive?: boolean;
  }>;
  assignedOffice?: {
    id: string;
    code?: string;
    name?: string;
  } | null;
}

export interface UpdateEmployeeProfileInput {
  firstName?: string;
  lastName?: string;
  personalEmail?: string | null;
  phone?: string;
  dateOfBirth?: string | null;
  gender?: 'MALE' | 'FEMALE' | 'OTHER' | 'PREFER_NOT_TO_SAY' | string | null;
  bloodGroup?: string | null;
  address?: string | null;
  permanentAddress?: string | null;
  alternatePhone?: string | null;
  emergencyContactName?: string | null;
  emergencyContactRelation?: string | null;
  emergencyContactPhone?: string | null;
  profilePhotoUrl?: string | null;
  isOnboarded?: boolean;
}

export async function getEmployeeMe(): Promise<EmployeeProfile> {
  const { data } = await employeeClient.get<{ success: boolean; data: EmployeeProfile }>('/employees/me');
  return data.data;
}

export async function updateEmployeeMe(payload: UpdateEmployeeProfileInput): Promise<EmployeeProfile> {
  const { data } = await employeeClient.put<{ success: boolean; data: EmployeeProfile }>('/employees/me', payload);
  return data.data;
}

export async function uploadProfilePhoto(photoBase64: string): Promise<EmployeeProfile> {
  const { data } = await employeeClient.post<{ success: boolean; data: EmployeeProfile }>('/employees/me/photo', {
    photo: photoBase64,
  });
  return data.data;
}

export async function getAttendanceToken(
  photoBase64?: string,
): Promise<{ token: string; employeeCode: string }> {
  const { data } = await employeeClient.post<any>(
    '/employees/me/attendance-token',
    photoBase64 ? { photo: photoBase64 } : {},
  );
  const token = data?.data?.token || data?.token || '';
  const employeeCode = data?.data?.employeeCode || data?.employeeCode || '';
  return { token, employeeCode };
}

export interface HrStaffMember {
  id: string;
  name: string;
  email: string;
  role?: string;
  officeIds?: string[];
}

export interface HierarchyApprovers {
  employeeId: string;
  role: string;
  department?: { id: string; code: string; name: string } | null;
  officeIds: string[];
  manager?: {
    id: string;
    employeeCode?: string;
    name: string;
    email: string;
  } | null;
  locationHrs: HrStaffMember[];
  admins: HrStaffMember[];
}

export async function getHierarchyApprovers(employeeId: string): Promise<HierarchyApprovers | null> {
  if (!employeeId) return null;
  try {
    const { data } = await employeeClient.get<any>(`/employees/${encodeURIComponent(employeeId)}/approvers`);
    return (data?.data ?? data ?? null) as HierarchyApprovers | null;
  } catch {
    return null;
  }
}

/**
 * Fetches real HR & Admin accounts from the backend database.
 * Optionally filters HR staff to match the employee's assigned officeIds (Admins remain available).
 */
export async function getHrStaff(employeeOfficeIds?: string[]): Promise<HrStaffMember[]> {
  try {
    const { data } = await employeeClient.get<any>('/employees/hr-staff');
    const list: HrStaffMember[] = Array.isArray(data?.data)
      ? data.data
      : Array.isArray(data)
      ? data
      : [];

    if (!employeeOfficeIds || employeeOfficeIds.length === 0) {
      return list;
    }

    const empSet = new Set(employeeOfficeIds.map((id) => id.trim().toLowerCase()).filter(Boolean));
    return list.filter((member) => {
      const roleUpper = (member.role || '').toUpperCase();
      if (roleUpper === 'ADMIN' || roleUpper === 'SUPER_ADMIN') return true;
      if (!member.officeIds || member.officeIds.length === 0) return true;
      return member.officeIds.some((oid) => empSet.has(oid.trim().toLowerCase()));
    });
  } catch {
    return [];
  }
}

