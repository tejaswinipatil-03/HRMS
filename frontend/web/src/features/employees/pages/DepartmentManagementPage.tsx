import { useCallback, useEffect, useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import useMediaQuery from '@mui/material/useMediaQuery';
import { useTheme } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import ApartmentIcon from '@mui/icons-material/Apartment';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';
import PeopleIcon from '@mui/icons-material/People';
import { DashboardLayout } from '../../../components/DashboardLayout';
import {
  createDepartment,
  deleteDepartment,
  fetchActiveDepartments,
  updateDepartment,
} from '../../../services/employeeService';
import type { Department } from '../../../types/employee';
import { getErrorMessage } from '../../../utils/errors';

export default function DepartmentManagementPage() {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));

  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Add/Edit Dialog state
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingDept, setEditingDept] = useState<Department | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Delete confirmation state
  const [deleteTarget, setDeleteTarget] = useState<Department | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadDepartments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchActiveDepartments();
      setDepartments(list);
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to load departments.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDepartments();
  }, [loadDepartments]);

  const openCreateDialog = () => {
    setEditingDept(null);
    setCode('');
    setName('');
    setDescription('');
    setError(null);
    setDialogOpen(true);
  };

  const openEditDialog = (dept: Department) => {
    setEditingDept(dept);
    setCode(dept.code || '');
    setName(dept.name || '');
    setDescription(dept.description || '');
    setError(null);
    setDialogOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !name.trim()) {
      setError('Department Code and Name are required.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      if (editingDept) {
        await updateDepartment(editingDept.id, {
          code: code.trim().toUpperCase(),
          name: name.trim(),
          description: description.trim() || undefined,
        });
        setFeedback(`Department "${name.trim()}" updated.`);
      } else {
        await createDepartment({
          code: code.trim().toUpperCase(),
          name: name.trim(),
          description: description.trim() || undefined,
        });
        setFeedback(`Department "${name.trim()}" created.`);
      }
      setDialogOpen(false);
      await loadDepartments();
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to save department.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteDepartment(deleteTarget.id);
      setFeedback(`Department "${deleteTarget.name}" removed.`);
      setDeleteTarget(null);
      await loadDepartments();
    } catch (err) {
      setDeleteTarget(null);
      setError(getErrorMessage(err, 'Could not remove department.'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <DashboardLayout
      title="Departments"
      subtitle="Manage organization departments used for employees and managers (Admin only)"
    >
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: { xs: 'stretch', sm: 'center' },
          flexDirection: { xs: 'column', sm: 'row' },
          gap: 2,
          mb: 3,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <ApartmentIcon color="primary" />
          <Typography variant="h6" sx={{ fontWeight: 700 }}>
            Organization Departments ({departments.length})
          </Typography>
        </Box>
        <Button
          variant="contained"
          startIcon={<AddIcon />}
          onClick={openCreateDialog}
          sx={{ width: { xs: '100%', sm: 'auto' }, fontWeight: 700 }}
        >
          Add Department
        </Button>
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 2.5 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      {feedback && (
        <Alert severity="success" sx={{ mb: 2.5 }} onClose={() => setFeedback(null)}>
          {feedback}
        </Alert>
      )}

      {loading ? (
        <Box sx={{ py: 8, display: 'flex', justifyContent: 'center' }}>
          <CircularProgress />
        </Box>
      ) : departments.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 5, textAlign: 'center', borderRadius: 3 }}>
          <Typography variant="h6" sx={{ fontWeight: 700 }} gutterBottom>
            No departments configured yet
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Add your first department to organize managers and employees.
          </Typography>
          <Button variant="contained" startIcon={<AddIcon />} onClick={openCreateDialog}>
            Add Department
          </Button>
        </Paper>
      ) : isMobile ? (
        <Stack spacing={1.5}>
          {departments.map((dept) => (
            <Card key={dept.id} variant="outlined" sx={{ borderRadius: 2.5 }}>
              <CardContent sx={{ p: 2 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1 }}>
                  <Box>
                    <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                      {dept.name}
                    </Typography>
                    <Chip label={dept.code} size="small" variant="outlined" sx={{ mt: 0.5, fontFamily: 'monospace' }} />
                  </Box>
                  <Stack direction="row" spacing={0.5}>
                    <IconButton size="small" onClick={() => openEditDialog(dept)} aria-label={`Edit ${dept.name}`}>
                      <EditIcon fontSize="small" />
                    </IconButton>
                    <IconButton
                      size="small"
                      color="error"
                      onClick={() => setDeleteTarget(dept)}
                      aria-label={`Remove ${dept.name}`}
                    >
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  </Stack>
                </Box>
                {dept.description && (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                    {dept.description}
                  </Typography>
                )}
                <Stack direction="row" spacing={1} sx={{ mt: 1.5, alignItems: 'center' }}>
                  <Chip
                    icon={<PeopleIcon sx={{ fontSize: 15 }} />}
                    label={`${dept.employeeCount ?? 0} member(s)`}
                    size="small"
                    color="primary"
                    variant="outlined"
                  />
                </Stack>
              </CardContent>
            </Card>
          ))}
        </Stack>
      ) : (
        <Card variant="outlined" sx={{ borderRadius: 3 }}>
          <TableContainer>
            <Table>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 700 }}>Code</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Department Name</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Description</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>Assigned Staff</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {departments.map((dept) => (
                  <TableRow key={dept.id} hover>
                    <TableCell>
                      <Chip label={dept.code} size="small" variant="outlined" sx={{ fontFamily: 'monospace', fontWeight: 700 }} />
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>
                        {dept.name}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" color="text.secondary">
                        {dept.description || '—'}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      <Chip
                        size="small"
                        label={dept.employeeCount ?? 0}
                        color={(dept.employeeCount ?? 0) > 0 ? 'primary' : 'default'}
                        variant="outlined"
                      />
                    </TableCell>
                    <TableCell align="right">
                      <IconButton size="small" onClick={() => openEditDialog(dept)} title="Edit department">
                        <EditIcon fontSize="small" />
                      </IconButton>
                      <IconButton
                        size="small"
                        color="error"
                        onClick={() => setDeleteTarget(dept)}
                        title="Remove department"
                      >
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}

      {/* Add / Edit Dialog */}
      <Dialog
        open={dialogOpen}
        onClose={() => !submitting && setDialogOpen(false)}
        maxWidth="xs"
        fullWidth
        fullScreen={isMobile}
      >
        <form onSubmit={handleSave} noValidate>
          <DialogTitle sx={{ fontWeight: 800 }}>
            {editingDept ? `Edit ${editingDept.name}` : 'Add New Department'}
          </DialogTitle>
          <DialogContent dividers>
            <Stack spacing={2.5} sx={{ pt: 0.5 }}>
              <TextField
                required
                fullWidth
                size="small"
                label="Department Code"
                placeholder="e.g. ENG, SALES, OPS"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                helperText="Short unique identifier"
              />
              <TextField
                required
                fullWidth
                size="small"
                label="Department Name"
                placeholder="e.g. Engineering"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <TextField
                fullWidth
                size="small"
                multiline
                minRows={2}
                label="Description"
                placeholder="Optional description of department responsibilities"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </Stack>
          </DialogContent>
          <DialogActions sx={{ px: 3, py: 2 }}>
            <Button onClick={() => setDialogOpen(false)} disabled={submitting} color="inherit">
              Cancel
            </Button>
            <Button type="submit" variant="contained" disabled={submitting}>
              {submitting ? 'Saving...' : editingDept ? 'Save Changes' : 'Create Department'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => !deleting && setDeleteTarget(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ fontWeight: 800 }}>Remove Department?</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2">
            Are you sure you want to remove <strong>{deleteTarget?.name}</strong> ({deleteTarget?.code})?
          </Typography>
          {(deleteTarget?.employeeCount ?? 0) > 0 && (
            <Alert severity="warning" sx={{ mt: 2 }}>
              This department currently has <strong>{deleteTarget?.employeeCount}</strong> assigned member(s). You must reassign them before removing it.
            </Alert>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={() => setDeleteTarget(null)} disabled={deleting} color="inherit">
            Cancel
          </Button>
          <Button
            variant="contained"
            color="error"
            disabled={deleting}
            onClick={() => void handleConfirmDelete()}
          >
            {deleting ? 'Removing...' : 'Remove'}
          </Button>
        </DialogActions>
      </Dialog>
    </DashboardLayout>
  );
}
