import type { AttendanceSession } from '../types/attendance';
import type { Employee } from '../../../types/employee';

export interface DailyAggregatedAttendance {
  key: string;
  employeeId: string;
  canonicalEmployeeId: string;
  attendanceDate: string;
  firstCheckInAt: string;
  lastCheckOutAt: string | null;
  hasActiveSession: boolean;
  totalWorkingSeconds: number;
  totalPausedSeconds: number;
  firstCheckInStatus: AttendanceSession['checkInStatus'];
  firstGraceDeadline?: string | null;
  checkoutType?: string | null;
  checkoutReason?: string | null;
  status: AttendanceSession['status'];
  sessionCount: number;
  sessions: AttendanceSession[];
}

export function formatDurationCompact(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  if (h === 0) return `${m}m`;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function formatTimeShort(iso?: string | null): string {
  if (!iso) return 'Active';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '—';
  }
}

export function buildEmployeeLookup(employees: Employee[]): Map<string, Employee> {
  const map = new Map<string, Employee>();
  for (const e of employees) {
    if (e.id) map.set(e.id, e);
    if (e.employeeCode) map.set(e.employeeCode, e);
  }
  return map;
}

/**
 * Aggregates raw AttendanceSession rows into one combined record per (employee, attendanceDate).
 * Prevents same-day re-check-ins from creating duplicate rows or false punctuality counts.
 */
export function aggregateSessionsByEmployeeDay(
  sessions: AttendanceSession[],
  employees: Employee[] = [],
): DailyAggregatedAttendance[] {
  const empMap = buildEmployeeLookup(employees);
  const grouped = new Map<string, { canonicalId: string; date: string; list: AttendanceSession[] }>();

  for (const s of sessions) {
    const emp = empMap.get(s.employeeId);
    const canonicalId = emp?.employeeCode || s.employeeId;
    const date = (s.attendanceDate || (s.checkInAt ? s.checkInAt.slice(0, 10) : '')).slice(0, 10);
    const key = `${canonicalId}::${date}`;
    const entry = grouped.get(key) || { canonicalId, date, list: [] };
    entry.list.push(s);
    grouped.set(key, entry);
  }

  const aggregated: DailyAggregatedAttendance[] = [];

  for (const [key, { canonicalId, date, list }] of grouped.entries()) {
    const sorted = [...list].sort(
      (a, b) => new Date(a.checkInAt).getTime() - new Date(b.checkInAt).getTime(),
    );
    const first = sorted[0];
    const active = sorted.find((s) => s.status === 'WORKING' || s.status === 'PAUSED');
    const latest = active || sorted[sorted.length - 1];

    const totalWorkingSeconds = sorted.reduce((acc, s) => acc + (s.totalWorkingSeconds || 0), 0);
    const totalPausedSeconds = sorted.reduce((acc, s) => acc + (s.totalPausedSeconds || 0), 0);

    aggregated.push({
      key,
      employeeId: first.employeeId,
      canonicalEmployeeId: canonicalId,
      attendanceDate: date,
      firstCheckInAt: first.checkInAt,
      lastCheckOutAt: active ? null : (latest.checkOutAt ?? null),
      hasActiveSession: Boolean(active),
      totalWorkingSeconds,
      totalPausedSeconds,
      firstCheckInStatus: first.checkInStatus,
      firstGraceDeadline: first.currentGraceDeadline ?? null,
      checkoutType: latest.checkoutType ?? null,
      checkoutReason: latest.checkoutReason ?? null,
      status: latest.status,
      sessionCount: sorted.length,
      sessions: sorted,
    });
  }

  return aggregated.sort((a, b) => {
    const dCmp = b.attendanceDate.localeCompare(a.attendanceDate);
    if (dCmp !== 0) return dCmp;
    return new Date(b.firstCheckInAt).getTime() - new Date(a.firstCheckInAt).getTime();
  });
}
