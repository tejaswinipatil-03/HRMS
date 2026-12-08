import { useEffect, useMemo, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Typography from '@mui/material/Typography';
import DownloadIcon from '@mui/icons-material/Download';
import type { Employee } from '../../../types/employee';
import { fetchCompOffRequests, fetchLeaves } from '../../leave/services/leaveService';
import type { CompOffGrantRequestItem, LeaveRequestItem } from '../../leave/types/leave';
import { downloadCsv } from '../utils/csvExport';

interface Props {
  open: boolean;
  onClose: () => void;
  employees: Employee[];
  dateRange: { start: string; end: string };
}

export function LeaveSummaryReport({ open, onClose, employees, dateRange }: Props) {
  const [loading, setLoading] = useState(false);
  const [leaves, setLeaves] = useState<LeaveRequestItem[]>([]);
  const [compOffs, setCompOffs] = useState<CompOffGrantRequestItem[]>([]);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    Promise.all([
      fetchLeaves().catch(() => [] as LeaveRequestItem[]),
      fetchCompOffRequests().catch(() => [] as CompOffGrantRequestItem[]),
    ])
      .then(([lv, co]) => {
        setLeaves(lv);
        setCompOffs(co);
      })
      .finally(() => setLoading(false));
  }, [open]);

  const rows = useMemo(() => {
    return employees.map((emp) => {
      const empLeaves = leaves.filter((l) => {
        const matchEmp = l.employeeId === emp.employeeCode || l.employeeId === emp.id;
        if (!matchEmp || l.status !== 'APPROVED') return false;
        const start = String(l.startDate).slice(0, 10);
        const end = String(l.endDate).slice(0, 10);
        return end >= dateRange.start && start <= dateRange.end;
      });

      const normalLeaveDays = empLeaves
        .filter((l) => l.leaveType !== 'COMP_OFF' && l.leaveType !== 'UNPAID')
        .reduce((sum, l) => sum + (l.totalDays || 0), 0);
      const compOffUsedDays = empLeaves
        .filter((l) => l.leaveType === 'COMP_OFF')
        .reduce((sum, l) => sum + (l.totalDays || 0), 0);
      const unpaidLeaveDays = empLeaves
        .filter((l) => l.leaveType === 'UNPAID')
        .reduce((sum, l) => sum + (l.totalDays || 0), 0);

      const compOffEarned = compOffs
        .filter((c) => {
          const matchEmp = c.employeeId === emp.employeeCode || c.employeeId === emp.id;
          const wd = String(c.workedDate).slice(0, 10);
          return matchEmp && c.status === 'APPROVED' && wd >= dateRange.start && wd <= dateRange.end;
        })
        .reduce((sum, c) => sum + (c.daysRequested || 0), 0);

      return {
        id: emp.id,
        code: emp.employeeCode,
        name: `${emp.firstName} ${emp.lastName}`.trim(),
        department: emp.department?.name || 'General',
        normalLeaveDays,
        compOffUsedDays,
        unpaidLeaveDays,
        compOffEarned,
        totalPaidLeaveDays: normalLeaveDays + compOffUsedDays,
      };
    });
  }, [employees, leaves, compOffs, dateRange]);

  const handleExport = () => {
    downloadCsv(
      `leave_compoff_summary_${dateRange.start}_to_${dateRange.end}.csv`,
      [
        'Employee Code',
        'Employee Name',
        'Department',
        'Normal Paid Leave (Days)',
        'Comp-Off Used (Days)',
        'Comp-Off Earned (Days)',
        'Unpaid Leave LOP (Days)',
        'Total Paid Leave (Days)',
      ],
      rows.map((r) => [
        r.code,
        r.name,
        r.department,
        r.normalLeaveDays,
        r.compOffUsedDays,
        r.compOffEarned,
        r.unpaidLeaveDays,
        r.totalPaidLeaveDays,
      ]),
    );
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle sx={{ fontWeight: 800 }}>
        Leave & Comp-Off Payroll Summary ({dateRange.start} to {dateRange.end})
      </DialogTitle>
      <DialogContent dividers>
        {loading ? (
          <Box sx={{ py: 5, display: 'flex', justifyContent: 'center' }}>
            <CircularProgress />
          </Box>
        ) : (
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 700 }}>Code</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Employee</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Department</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>Normal Leave</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>Comp-Off Used</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>Comp-Off Earned</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>Unpaid (LOP)</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>Total Paid Leave</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} hover>
                    <TableCell sx={{ fontFamily: 'monospace', fontWeight: 600 }}>{r.code}</TableCell>
                    <TableCell>{r.name}</TableCell>
                    <TableCell>{r.department}</TableCell>
                    <TableCell align="right">{r.normalLeaveDays}</TableCell>
                    <TableCell align="right">{r.compOffUsedDays}</TableCell>
                    <TableCell align="right">
                      {r.compOffEarned > 0 ? (
                        <Chip size="small" color="info" label={`+${r.compOffEarned}`} />
                      ) : (
                        0
                      )}
                    </TableCell>
                    <TableCell align="right">
                      {r.unpaidLeaveDays > 0 ? (
                        <Typography variant="body2" color="error.main" sx={{ fontWeight: 700 }}>
                          {r.unpaidLeaveDays}
                        </Typography>
                      ) : (
                        0
                      )}
                    </TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>{r.totalPaidLeaveDays}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </DialogContent>
      <DialogActions sx={{ p: 2 }}>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" startIcon={<DownloadIcon />} onClick={handleExport} disabled={rows.length === 0}>
          Export CSV
        </Button>
      </DialogActions>
    </Dialog>
  );
}

