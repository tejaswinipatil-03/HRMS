import { Suspense, lazy, useEffect, useState, useCallback } from 'react';
import axios from 'axios';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import RefreshIcon from '@mui/icons-material/Refresh';
import AssessmentIcon from '@mui/icons-material/Assessment';

import { useAuth } from '../../../context/AuthContext';
import { DashboardLayout } from '../../../components/DashboardLayout';
import { fetchCompanyAttendanceHistory } from '../services/attendanceService';
import { fetchEmployees } from '../../../services/employeeService';
import { fetchOffices } from '../../geofence/services/geofenceService';
import {
  filterEmployeesForViewerScope,
  resolveHrAssignedOffices,
} from '../../../utils/officeJurisdiction';
import type { AttendanceSession } from '../types/attendance';
import type { Employee } from '../../../types/employee';
import type { Office } from '../../geofence/types/geofence';

// Components
import { ReportStatCards } from '../components/ReportStatCards';
import { ReportTypeGrid } from '../components/ReportTypeGrid';

// Lazy-loaded Report Dialogs (shrinking initial bundle parse/load cost)
const DailyAttendanceReport = lazy(() =>
  import('../components/DailyAttendanceReport').then((m) => ({ default: m.DailyAttendanceReport })),
);
const MonthlyAttendanceReport = lazy(() =>
  import('../components/MonthlyAttendanceReport').then((m) => ({ default: m.MonthlyAttendanceReport })),
);
const EmployeeReportSelector = lazy(() =>
  import('../components/EmployeeReportSelector').then((m) => ({ default: m.EmployeeReportSelector })),
);
const LateArrivalReport = lazy(() =>
  import('../components/LateArrivalReport').then((m) => ({ default: m.LateArrivalReport })),
);
const EarlyCheckoutReport = lazy(() =>
  import('../components/EarlyCheckoutReport').then((m) => ({ default: m.EarlyCheckoutReport })),
);
const PausedTimeReport = lazy(() =>
  import('../components/PausedTimeReport').then((m) => ({ default: m.PausedTimeReport })),
);
const GeofenceViolationReport = lazy(() =>
  import('../components/GeofenceViolationReport').then((m) => ({ default: m.GeofenceViolationReport })),
);
const AutoCheckoutReport = lazy(() =>
  import('../components/AutoCheckoutReport').then((m) => ({ default: m.AutoCheckoutReport })),
);
const LocationActivityReport = lazy(() =>
  import('../components/LocationActivityReport').then((m) => ({ default: m.LocationActivityReport })),
);
const DeactivatedEmployeesReport = lazy(() =>
  import('../components/DeactivatedEmployeesReport').then((m) => ({ default: m.DeactivatedEmployeesReport })),
);
const LeaveSummaryReport = lazy(() =>
  import('../components/LeaveSummaryReport').then((m) => ({ default: m.LeaveSummaryReport })),
);

function getThisMonthDateRange() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const start = `${year}-${month}-01`;
  const end = now.toISOString().split('T')[0];
  return { start, end };
}

export default function AttendanceReportsPage() {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [dateRange, setDateRange] = useState(getThisMonthDateRange);
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [offices, setOffices] = useState<Office[]>([]);
  const [jurisdictionLabel, setJurisdictionLabel] = useState<string>('');

  // Active dialog state: 'daily' | 'monthly' | 'employee' | 'late-arrival' | ... | null
  const [activeReport, setActiveReport] = useState<string | null>(null);


  const loadData = useCallback(async () => {
    // Guard against inverted date selection
    if (dateRange.start && dateRange.end && dateRange.start > dateRange.end) {
      setError('Start date cannot be after end date. Please adjust the date range.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      // 1. Fetch employees and summary offices
      const [empRes, officeRes] = await Promise.allSettled([
        fetchEmployees({ all: true }),
        fetchOffices({ summary: true }),
      ]);

      const loadedOffices: Office[] =
        officeRes.status === 'fulfilled' && officeRes.value
          ? officeRes.value
          : [];

      let rawEmps: Employee[] = [];
      if (empRes.status === 'fulfilled') {
        rawEmps = empRes.value.data ?? [];
      } else {
        const err = empRes.reason;
        console.warn('Could not load employees:', err);
      }

      let activeEmployees = rawEmps;
      let activeOffices = loadedOffices;
      let isScoped = false;
      let scopedOfficeIds: string | undefined = undefined;

      if (user?.appRole === 'HR' || user?.appRole === 'MANAGER') {
        const scope = await resolveHrAssignedOffices(user, loadedOffices);
        if (scope.isScoped) {
          isScoped = true;
          activeEmployees = filterEmployeesForViewerScope(rawEmps, scope);
          activeOffices = scope.assignedOffices;
          if (scope.scopeType === 'HR_OFFICE' && scope.assignedOffices.length > 0) {
            scopedOfficeIds = scope.assignedOffices.map((o) => o.id).join(',');
          }
          setJurisdictionLabel(scope.jurisdictionLabel);
        } else {
          setJurisdictionLabel('');
        }
      } else {
        setJurisdictionLabel('');
      }

      setEmployees(activeEmployees);
      setOffices(activeOffices);

      // 2. Fetch company attendance history with server-side jurisdiction scoping
      const historyRes = await fetchCompanyAttendanceHistory({
        startDate: dateRange.start,
        endDate: dateRange.end,
        officeIds: scopedOfficeIds,
      });

      const allSessions = historyRes.items ?? [];
      if (isScoped) {
        const allowedIds = new Set(
          activeEmployees.flatMap((e) => [e.id, e.employeeCode]).filter(Boolean)
        );
        setSessions(allSessions.filter((s) => allowedIds.has(s.employeeId)));
      } else {
        setSessions(allSessions);
      }
    } catch (err: unknown) {
      const msg =
        axios.isAxiosError(err) && err.response?.data?.message
          ? String(err.response.data.message)
          : 'An unexpected error occurred while loading reports data.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [dateRange.start, dateRange.end, user]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCloseDialog = () => {
    setActiveReport(null);
  };

  return (
    <DashboardLayout
      title="Reports"
      subtitle={
        jurisdictionLabel
          ? `Generate and export attendance reports • Office: ${jurisdictionLabel}`
          : 'Generate and export attendance reports'
      }
    >
      {/* Top action bar */}
      <Box
        sx={{
          mb: 3,
          display: 'flex',
          justifyContent: 'flex-end',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 1.5,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap', width: { xs: '100%', sm: 'auto' } }}>
          <TextField
            label="From"
            type="date"
            size="small"
            value={dateRange.start}
            onChange={(e) =>
              setDateRange((prev) => ({ ...prev, start: e.target.value }))
            }
            slotProps={{ inputLabel: { shrink: true } }}
            sx={{ flex: { xs: '1 1 130px', sm: '0 0 auto' }, width: { sm: 155 } }}
          />
          <TextField
            label="To"
            type="date"
            size="small"
            value={dateRange.end}
            onChange={(e) =>
              setDateRange((prev) => ({ ...prev, end: e.target.value }))
            }
            slotProps={{ inputLabel: { shrink: true } }}
            sx={{ flex: { xs: '1 1 130px', sm: '0 0 auto' }, width: { sm: 155 } }}
          />
          <Button
            variant="outlined"
            size="medium"
            startIcon={<RefreshIcon />}
            onClick={loadData}
            disabled={loading}
            sx={{ borderRadius: 2, width: { xs: '100%', sm: 'auto' } }}
          >
            Refresh
          </Button>
        </Box>
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 3 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {/* 4 KPI Stat Tiles */}
      <ReportStatCards
        sessions={sessions}
        loading={loading}
        totalActiveEmployees={employees.length || 1}
      />

      {/* Report Types Section Header */}
      <Box sx={{ mt: 5, mb: 3 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 0.5 }}>
          <AssessmentIcon sx={{ color: 'primary.main', fontSize: 26 }} />
          <Typography variant="h6" sx={{ fontWeight: 800, color: 'text.primary' }}>
            Report Types
          </Typography>
        </Box>
        <Typography variant="body2" color="text.secondary">
          Choose a report module below to filter, analyze, and export specialized attendance CSV records.
        </Typography>
      </Box>

      {/* 3A-3 Report Cards Grid */}
      <ReportTypeGrid
        onSelect={(reportId) => setActiveReport(reportId)}
        activeReport={activeReport}
      />


      {/* Interactive Report Dialogs (Lazy Mounted On Demand) */}
      <Suspense fallback={null}>
        {activeReport === 'daily' && (
          <DailyAttendanceReport
            open
            onClose={handleCloseDialog}
            sessions={sessions}
            employees={employees}
          />
        )}
        {activeReport === 'deactivated-employees' && (
          <DeactivatedEmployeesReport
            open
            onClose={handleCloseDialog}
            employees={employees}
          />
        )}
        {activeReport === 'monthly' && (
          <MonthlyAttendanceReport
            open
            onClose={handleCloseDialog}
            sessions={sessions}
            employees={employees}
          />
        )}
        {activeReport === 'employee' && (
          <EmployeeReportSelector
            open
            onClose={handleCloseDialog}
            employees={employees}
          />
        )}
        {activeReport === 'late-arrival' && (
          <LateArrivalReport
            open
            onClose={handleCloseDialog}
            sessions={sessions}
            employees={employees}
          />
        )}
        {activeReport === 'early-checkout' && (
          <EarlyCheckoutReport
            open
            onClose={handleCloseDialog}
            sessions={sessions}
            employees={employees}
          />
        )}
        {activeReport === 'paused-time' && (
          <PausedTimeReport
            open
            onClose={handleCloseDialog}
            sessions={sessions}
            employees={employees}
          />
        )}
        {activeReport === 'geofence-violation' && (
          <GeofenceViolationReport
            open
            onClose={handleCloseDialog}
            sessions={sessions}
            employees={employees}
          />
        )}
        {activeReport === 'auto-checkout' && (
          <AutoCheckoutReport
            open
            onClose={handleCloseDialog}
            sessions={sessions}
            employees={employees}
          />
        )}
        {activeReport === 'location-activity' && (
          <LocationActivityReport
            open
            onClose={handleCloseDialog}
            sessions={sessions}
            employees={employees}
            offices={offices}
          />
        )}
        {activeReport === 'leave-summary' && (
          <LeaveSummaryReport
            open
            onClose={handleCloseDialog}
            employees={employees}
            dateRange={dateRange}
          />
        )}
      </Suspense>
    </DashboardLayout>
  );
}
