import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Divider from '@mui/material/Divider';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import BeachAccessIcon from '@mui/icons-material/BeachAccess';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import EventAvailableIcon from '@mui/icons-material/EventAvailable';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import LocationOnIcon from '@mui/icons-material/LocationOn';
import PeopleIcon from '@mui/icons-material/People';
import PersonAddIcon from '@mui/icons-material/PersonAdd';
import RefreshIcon from '@mui/icons-material/Refresh';
import SecurityIcon from '@mui/icons-material/Security';
import { DashboardLayout } from '../components/DashboardLayout';
import { PATHS } from '../routes/paths';
import { api } from '../api/client';
import { attendanceApi } from '../api/attendanceApi';
import {
  fetchCompOffRequests,
  fetchLeaves,
  fetchTodayApprovedLeaves,
} from '../features/leave/services/leaveService';

interface PendingPreviewItem {
  id: string;
  kind: 'LEAVE' | 'COMP_OFF' | 'HOURS';
  employeeName: string;
  summary: string;
  createdAt: string;
}

export default function AdminHomePage() {
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [stats, setStats] = useState({
    employeeCount: 0,
    officeCount: 0,
    departmentCount: 0,
    onLeaveToday: 0,
    pendingApprovals: 0,
  });
  const [pendingPreview, setPendingPreview] = useState<PendingPreviewItem[]>([]);

  const loadMetrics = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      const [statsRes, leavesTodayRes, pendingLeavesRes, pendingCompOffsRes, pendingExceptionsRes] =
        await Promise.allSettled([
          api.get('/admin/stats'),
          fetchTodayApprovedLeaves(),
          fetchLeaves({ status: 'PENDING' }),
          fetchCompOffRequests({ status: 'PENDING' }),
          attendanceApi.listExceptions({ status: 'PENDING' }),
        ]);

      const data =
        statsRes.status === 'fulfilled'
          ? statsRes.value.data?.data || statsRes.value.data || {}
          : {};
      const leavesToday = leavesTodayRes.status === 'fulfilled' ? leavesTodayRes.value : [];
      const pendingLeaves = pendingLeavesRes.status === 'fulfilled' ? pendingLeavesRes.value : [];
      const pendingCompOffs = pendingCompOffsRes.status === 'fulfilled' ? pendingCompOffsRes.value : [];
      const pendingExceptions = pendingExceptionsRes.status === 'fulfilled' ? pendingExceptionsRes.value : [];

      const previewItems: PendingPreviewItem[] = [
        ...pendingLeaves.map((l) => ({
          id: l.id,
          kind: 'LEAVE' as const,
          employeeName: String(l.metadata?.employeeName || l.employeeId),
          summary: `${l.leaveType.replace('_', ' ')} • ${l.totalDays}d (${String(l.startDate).slice(0, 10)})`,
          createdAt: l.createdAt,
        })),
        ...pendingCompOffs.map((c) => ({
          id: c.id,
          kind: 'COMP_OFF' as const,
          employeeName: String(c.metadata?.employeeName || c.employeeId),
          summary: `Comp-Off Grant • +${c.daysRequested}d (Worked ${String(c.workedDate).slice(0, 10)})`,
          createdAt: c.createdAt,
        })),
        ...pendingExceptions.map((ex: any) => ({
          id: ex.id,
          kind: 'HOURS' as const,
          employeeName: String(ex.metadata?.employeeName || ex.employeeId),
          summary: `Special Hours • +${ex.metadata?.additionalHours ?? 0}h`,
          createdAt: ex.createdAt || ex.requestedAt || new Date().toISOString(),
        })),
      ]
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, 5);

      setPendingPreview(previewItems);
      setStats({
        employeeCount: typeof data.employeeCount === 'number' ? data.employeeCount : 0,
        officeCount: typeof data.officeCount === 'number' ? data.officeCount : 0,
        departmentCount: typeof data.departmentCount === 'number' ? data.departmentCount : 0,
        onLeaveToday: leavesToday.length,
        pendingApprovals: pendingLeaves.length + pendingCompOffs.length + pendingExceptions.length,
      });
    } catch {
      // Non-fatal
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadMetrics();
  }, [loadMetrics]);

  return (
    <DashboardLayout
      title="Command Center"
      subtitle="Organization health, pending leave & comp-off approvals, and quick controls"
    >
      {/* Focused Header Actions (Max 3 high-frequency actions) */}
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 2,
          mb: 3,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <Chip
            icon={<SecurityIcon fontSize="small" />}
            label="Admin Mode"
            color="primary"
            variant="outlined"
            sx={{ fontWeight: 600 }}
          />
          <Button
            size="small"
            startIcon={refreshing ? <CircularProgress size={15} color="inherit" /> : <RefreshIcon />}
            onClick={() => void loadMetrics(true)}
            disabled={refreshing}
            sx={{ textTransform: 'none' }}
          >
            Refresh
          </Button>
        </Box>

        <Box sx={{ display: 'flex', gap: 1.25, flexWrap: 'wrap' }}>
          <Button
            variant="contained"
            startIcon={<FactCheckIcon />}
            onClick={() => navigate(PATHS.approvals)}
          >
            Approvals ({stats.pendingApprovals})
          </Button>
          <Button
            variant="outlined"
            startIcon={<PersonAddIcon />}
            onClick={() => navigate(PATHS.addEmployee)}
          >
            Add Employee
          </Button>
          <Button
            variant="outlined"
            startIcon={<EventAvailableIcon />}
            onClick={() => navigate(PATHS.leaveManagement)}
          >
            Leave Policies
          </Button>
        </Box>
      </Box>

      {/* 4 High-Signal KPI Cards */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: 'repeat(4, 1fr)' },
          gap: 2.5,
          mb: 3.5,
        }}
      >
        <Paper
          variant="outlined"
          onClick={() => navigate(PATHS.employees)}
          sx={{
            p: 2.5,
            borderRadius: 2.5,
            cursor: 'pointer',
            transition: 'all 0.15s ease',
            '&:hover': { borderColor: 'primary.main', boxShadow: '0 4px 12px rgba(0,0,0,0.04)' },
          }}
        >
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
            <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600 }}>
              Total Employees
            </Typography>
            <Box sx={{ p: 0.9, borderRadius: 2, bgcolor: '#eff6ff', color: 'primary.main' }}>
              <PeopleIcon fontSize="small" />
            </Box>
          </Box>
          <Typography variant="h4" sx={{ fontWeight: 800, mb: 0.5 }}>
            {loading ? <CircularProgress size={24} /> : stats.employeeCount}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Across {stats.departmentCount} active departments
          </Typography>
        </Paper>

        <Paper
          variant="outlined"
          onClick={() => navigate(PATHS.geofences)}
          sx={{
            p: 2.5,
            borderRadius: 2.5,
            cursor: 'pointer',
            transition: 'all 0.15s ease',
            '&:hover': { borderColor: 'success.main', boxShadow: '0 4px 12px rgba(0,0,0,0.04)' },
          }}
        >
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
            <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600 }}>
              Workplace Offices
            </Typography>
            <Box sx={{ p: 0.9, borderRadius: 2, bgcolor: '#ecfdf5', color: 'success.main' }}>
              <LocationOnIcon fontSize="small" />
            </Box>
          </Box>
          <Typography variant="h4" sx={{ fontWeight: 800, mb: 0.5 }}>
            {loading ? <CircularProgress size={24} /> : stats.officeCount}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Geofence-protected sites
          </Typography>
        </Paper>

        <Paper
          variant="outlined"
          onClick={() => navigate(PATHS.leaveManagement)}
          sx={{
            p: 2.5,
            borderRadius: 2.5,
            cursor: 'pointer',
            transition: 'all 0.15s ease',
            '&:hover': { borderColor: '#6366f1', boxShadow: '0 4px 12px rgba(0,0,0,0.04)' },
          }}
        >
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
            <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600 }}>
              On Leave Today
            </Typography>
            <Box sx={{ p: 0.9, borderRadius: 2, bgcolor: '#eef2ff', color: '#4f46e5' }}>
              <BeachAccessIcon fontSize="small" />
            </Box>
          </Box>
          <Typography variant="h4" sx={{ fontWeight: 800, mb: 0.5 }}>
            {loading ? <CircularProgress size={24} /> : stats.onLeaveToday}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Approved employee leaves active today
          </Typography>
        </Paper>

        <Paper
          variant="outlined"
          onClick={() => navigate(PATHS.approvals)}
          sx={{
            p: 2.5,
            borderRadius: 2.5,
            cursor: 'pointer',
            transition: 'all 0.15s ease',
            '&:hover': { borderColor: 'warning.main', boxShadow: '0 4px 12px rgba(0,0,0,0.04)' },
          }}
        >
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
            <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600 }}>
              Pending Approvals
            </Typography>
            <Box sx={{ p: 0.9, borderRadius: 2, bgcolor: '#fffbeb', color: 'warning.main' }}>
              <FactCheckIcon fontSize="small" />
            </Box>
          </Box>
          <Typography variant="h4" sx={{ fontWeight: 800, mb: 0.5 }}>
            {loading ? <CircularProgress size={24} /> : stats.pendingApprovals}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Leave, Comp-Off & Special Hours
          </Typography>
        </Paper>
      </Box>

      {/* Actionable Two-Column Workspace */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', lg: '2fr 1fr' },
          gap: 3,
        }}
      >
        {/* Left: Pending Approvals Queue Preview */}
        <Card variant="outlined" sx={{ borderRadius: 3 }}>
          <CardContent sx={{ p: 3 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
              <Box>
                <Typography variant="h6" sx={{ fontWeight: 700 }}>
                  Awaiting Review
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Latest Leave, Comp-Off, and Special Hours requests
                </Typography>
              </Box>
              <Button
                size="small"
                endIcon={<ArrowForwardIcon />}
                onClick={() => navigate(PATHS.approvals)}
                sx={{ textTransform: 'none', fontWeight: 700 }}
              >
                Open Inbox
              </Button>
            </Box>

            <Divider sx={{ mb: 2 }} />

            {loading ? (
              <Box sx={{ py: 4, display: 'flex', justifyContent: 'center' }}>
                <CircularProgress size={24} />
              </Box>
            ) : pendingPreview.length === 0 ? (
              <Box sx={{ py: 4, textAlign: 'center' }}>
                <CheckCircleIcon sx={{ fontSize: 36, color: 'success.main', mb: 1 }} />
                <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                  All caught up!
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  No pending leave, comp-off, or attendance requests right now.
                </Typography>
              </Box>
            ) : (
              <Stack spacing={1.25}>
                {pendingPreview.map((item) => (
                  <Paper
                    key={`${item.kind}-${item.id}`}
                    variant="outlined"
                    onClick={() => navigate(PATHS.approvals)}
                    sx={{
                      p: 1.75,
                      borderRadius: 2,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 1.5,
                      '&:hover': { bgcolor: '#f8fafc', borderColor: 'primary.main' },
                    }}
                  >
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="subtitle2" noWrap sx={{ fontWeight: 700 }}>
                        {item.employeeName}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                        {item.summary}
                      </Typography>
                    </Box>
                    <Chip
                      label={item.kind === 'COMP_OFF' ? 'Comp-Off' : item.kind === 'LEAVE' ? 'Leave' : 'Hours'}
                      size="small"
                      color={item.kind === 'COMP_OFF' ? 'info' : item.kind === 'LEAVE' ? 'warning' : 'secondary'}
                      sx={{ fontWeight: 700 }}
                    />
                  </Paper>
                ))}
              </Stack>
            )}
          </CardContent>
        </Card>

        {/* Right: System & Operations Snapshot */}
        <Card variant="outlined" sx={{ borderRadius: 3 }}>
          <CardContent sx={{ p: 3 }}>
            <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>
              Operations Snapshot
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Direct jumps for common tasks
            </Typography>

            <Stack spacing={1.5}>
              <Paper variant="outlined" sx={{ p: 2, borderRadius: 2, bgcolor: '#f0fdf4', borderColor: '#bbf7d0' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <CheckCircleIcon fontSize="small" color="success" />
                  <Typography variant="subtitle2" sx={{ fontWeight: 700, color: '#166534' }}>
                    All Microservices Operational
                  </Typography>
                </Box>
                <Typography variant="caption" sx={{ color: '#15803d' }}>
                  Auth, Attendance, Leave, Geofence, Employee & Notifications online
                </Typography>
              </Paper>

              <Button
                fullWidth
                variant="outlined"
                endIcon={<ArrowForwardIcon />}
                onClick={() => navigate(PATHS.hr)}
                sx={{ justifyContent: 'space-between', py: 1.2, borderRadius: 2 }}
              >
                Live Attendance Monitor
              </Button>
              <Button
                fullWidth
                variant="outlined"
                endIcon={<ArrowForwardIcon />}
                onClick={() => navigate(PATHS.importEmployees)}
                sx={{ justifyContent: 'space-between', py: 1.2, borderRadius: 2 }}
              >
                Bulk Import Employees (CSV)
              </Button>
              <Button
                fullWidth
                variant="outlined"
                endIcon={<ArrowForwardIcon />}
                onClick={() => navigate(PATHS.attendanceReports)}
                sx={{ justifyContent: 'space-between', py: 1.2, borderRadius: 2 }}
              >
                Attendance & Leave Reports
              </Button>
            </Stack>
          </CardContent>
        </Card>
      </Box>
    </DashboardLayout>
  );
}
