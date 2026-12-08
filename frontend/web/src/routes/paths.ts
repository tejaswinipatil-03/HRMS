import type { AuthUser } from '../types/auth';

export const PATHS = {
  login: '/login',
  dashboard: '/dashboard',
  resetPassword: '/reset-password',
  employee: '/employee',
  hr: '/hr',
  admin: '/admin',
  departments: '/admin/departments',
  employees: '/admin/employees',
  addEmployee: '/admin/employees/new',
  importEmployees: '/admin/employees/import',
  employeeDetails: (id: string) => `/admin/employees/${id}`,
  employeeDetailsPattern: '/admin/employees/:id',
  editEmployee: (id: string) => `/admin/employees/${id}/edit`,
  editEmployeePattern: '/admin/employees/:id/edit',
  attendance: '/attendance',
  attendanceHistory: '/attendance/history',
  attendanceReports: '/attendance/reports',
  attendanceDetailsPattern: '/attendance/:id',
  attendanceDetails: (id: string) => `/attendance/${id}`,
  geofences: '/geofences',
  addGeofence: '/geofences/new',
  editGeofencePattern: '/geofences/:id/edit',
  editGeofence: (id: string) => `/geofences/${id}/edit`,
  notifications: '/notifications',
  notificationHistory: '/notifications/history',
  approvals: '/approvals',
  leaveManagement: '/leave',
  hrEmployeeReport: (id: string) => `/hr/reports/${id}`,
  hrEmployeeReportPattern: '/hr/reports/:id',
  unauthorized: '/unauthorized',
} as const;

/** Where a given user belongs right now (the backend decides mustChangePassword + roles). */
export function homePathForUser(user: AuthUser | null): string {
  if (!user) return PATHS.login;
  if (user.mustChangePassword) return PATHS.resetPassword;
  switch (user.appRole) {
    case 'ADMIN':
      return PATHS.admin;
    case 'HR':
    case 'MANAGER':
      return PATHS.hr;
    case 'EMPLOYEE':
      return PATHS.unauthorized;
    default:
      return PATHS.unauthorized;
  }
}
