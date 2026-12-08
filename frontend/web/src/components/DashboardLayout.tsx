import { useState, useEffect, type ReactNode, type MouseEvent } from 'react';
import Alert from '@mui/material/Alert';
import AppBar from '@mui/material/AppBar';
import Avatar from '@mui/material/Avatar';
import Badge from '@mui/material/Badge';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Container from '@mui/material/Container';
import Divider from '@mui/material/Divider';
import Drawer from '@mui/material/Drawer';
import IconButton from '@mui/material/IconButton';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Snackbar from '@mui/material/Snackbar';
import Toolbar from '@mui/material/Toolbar';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import Button from '@mui/material/Button';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import AccessTimeIcon from '@mui/icons-material/AccessTime';
import AccountCircleIcon from '@mui/icons-material/AccountCircle';
import ApartmentIcon from '@mui/icons-material/Apartment';
import AssessmentIcon from '@mui/icons-material/Assessment';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CloseIcon from '@mui/icons-material/Close';
import DashboardIcon from '@mui/icons-material/Dashboard';
import EventAvailableIcon from '@mui/icons-material/EventAvailable';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import LocationOnIcon from '@mui/icons-material/LocationOn';
import LogoutIcon from '@mui/icons-material/Logout';
import MenuIcon from '@mui/icons-material/Menu';
import MonitorHeartIcon from '@mui/icons-material/MonitorHeart';
import NotificationsIcon from '@mui/icons-material/Notifications';
import PeopleIcon from '@mui/icons-material/People';
import { COMPANY_NAME } from '../config/env';
import { useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationContext';
import { PATHS, homePathForUser } from '../routes/paths';
import { ROLE_LABELS } from '../utils/roles';
import { ProfileDialog } from './ProfileDialog';

interface Props {
  title?: string;
  subtitle?: string;
  children?: ReactNode;
  hideUserCard?: boolean;
  maxWidth?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | false;
  noHeader?: boolean;
}

interface NavItem {
  id: string;
  label: string;
  to: string;
  icon: ReactNode;
  active: boolean;
  badgeCount?: number;
}

interface NavGroup {
  section: string;
  items: NavItem[];
}

const SIDEBAR_EXPANDED = 248;
const SIDEBAR_COLLAPSED = 74;

/** Shared layout with clean collapsible left sidebar, slim header, and mobile drawer. */
export function DashboardLayout({
  title,
  subtitle,
  children,
  hideUserCard = false,
  maxWidth = 'xl',
  noHeader = false,
}: Props) {
  const { user, logout, notice, clearNotice } = useAuth();
  const { unreadCount } = useNotifications();
  const navigate = useNavigate();
  const location = useLocation();

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('momo_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [profileOpen, setProfileOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [userMenuAnchor, setUserMenuAnchor] = useState<null | HTMLElement>(null);

  const isHr = user?.appRole === 'HR';
  const isManager = user?.appRole === 'MANAGER';
  const isAdmin = user?.appRole === 'ADMIN';
  const isManagementUser = isAdmin || isHr || isManager;
  const isEmployee = user?.appRole === 'EMPLOYEE';
  const pathname = location.pathname;

  const toggleSidebar = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('momo_sidebar_collapsed', String(next));
      } catch {
        // non-fatal
      }
      return next;
    });
  };

  // Build grouped, role-aware navigation without duplicate links
  const navGroups: NavGroup[] = [];

  if (isAdmin) {
    navGroups.push(
      {
        section: 'Overview',
        items: [
          {
            id: 'admin-dash',
            label: 'Command Center',
            to: PATHS.admin,
            icon: <DashboardIcon fontSize="small" />,
            active: pathname === PATHS.admin || pathname === '/' || pathname === '/dashboard',
          },
          {
            id: 'hr-live',
            label: 'Live Monitor',
            to: PATHS.hr,
            icon: <MonitorHeartIcon fontSize="small" />,
            active: pathname === PATHS.hr || pathname.startsWith('/hr/reports'),
          },
        ],
      },
      {
        section: 'Leave & Approvals',
        items: [
          {
            id: 'approvals',
            label: 'Approvals Inbox',
            to: PATHS.approvals,
            icon: <FactCheckIcon fontSize="small" />,
            active: pathname === PATHS.approvals,
          },
          {
            id: 'leave-mgmt',
            label: 'Leave & Policies',
            to: PATHS.leaveManagement,
            icon: <EventAvailableIcon fontSize="small" />,
            active: pathname === PATHS.leaveManagement,
          },
        ],
      },
      {
        section: 'Organization',
        items: [
          {
            id: 'employees',
            label: 'Employees',
            to: PATHS.employees,
            icon: <PeopleIcon fontSize="small" />,
            active: pathname.startsWith('/admin/employees'),
          },
          {
            id: 'departments',
            label: 'Departments',
            to: PATHS.departments,
            icon: <ApartmentIcon fontSize="small" />,
            active: pathname.startsWith('/admin/departments'),
          },
          {
            id: 'geofences',
            label: 'Offices & Geofences',
            to: PATHS.geofences,
            icon: <LocationOnIcon fontSize="small" />,
            active: pathname.startsWith('/geofences'),
          },
          {
            id: 'reports',
            label: 'Reports',
            to: PATHS.attendanceReports,
            icon: <AssessmentIcon fontSize="small" />,
            active: pathname === PATHS.attendanceReports,
          },
        ],
      },
      {
        section: 'Updates',
        items: [
          {
            id: 'notifications',
            label: 'Notifications',
            to: PATHS.notifications,
            icon: <NotificationsIcon fontSize="small" />,
            active: pathname.startsWith('/notifications'),
            badgeCount: unreadCount,
          },
        ],
      },
    );
  } else if (isHr || isManager) {
    navGroups.push(
      {
        section: 'Overview',
        items: [
          {
            id: 'hr-dash',
            label: isManager ? 'Team Monitor' : 'Live Monitor',
            to: PATHS.hr,
            icon: <DashboardIcon fontSize="small" />,
            active: pathname === PATHS.hr || pathname === '/' || pathname === '/dashboard' || pathname.startsWith('/hr/reports'),
          },
        ],
      },
      {
        section: 'Leave & Approvals',
        items: [
          {
            id: 'approvals',
            label: 'Approvals Inbox',
            to: PATHS.approvals,
            icon: <FactCheckIcon fontSize="small" />,
            active: pathname === PATHS.approvals,
          },
          {
            id: 'leave-mgmt',
            label: 'Leave & Comp-Off',
            to: PATHS.leaveManagement,
            icon: <EventAvailableIcon fontSize="small" />,
            active: pathname === PATHS.leaveManagement,
          },
        ],
      },
      {
        section: 'Workforce',
        items: [
          {
            id: 'employees',
            label: isManager ? 'My Team' : 'Employees',
            to: PATHS.employees,
            icon: <PeopleIcon fontSize="small" />,
            active: pathname.startsWith('/admin/employees'),
          },
          {
            id: 'reports',
            label: 'Reports',
            to: PATHS.attendanceReports,
            icon: <AssessmentIcon fontSize="small" />,
            active: pathname === PATHS.attendanceReports,
          },
        ],
      },
      {
        section: 'Updates',
        items: [
          {
            id: 'notifications',
            label: 'Notifications',
            to: PATHS.notifications,
            icon: <NotificationsIcon fontSize="small" />,
            active: pathname.startsWith('/notifications'),
            badgeCount: unreadCount,
          },
        ],
      },
    );
  } else if (isEmployee) {
    navGroups.push({
      section: 'My Workspace',
      items: [
        {
          id: 'emp-attendance',
          label: 'Attendance',
          to: PATHS.attendance,
          icon: <AccessTimeIcon fontSize="small" />,
          active: pathname === PATHS.attendance,
        },
        {
          id: 'notifications',
          label: 'Notifications',
          to: PATHS.notifications,
          icon: <NotificationsIcon fontSize="small" />,
          active: pathname.startsWith('/notifications'),
          badgeCount: unreadCount,
        },
      ],
    });
  }

  const userDisplayName = user?.fullName || user?.username || 'User';
  const userInitials = userDisplayName
    .split(' ')
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const handleOpenUserMenu = (e: MouseEvent<HTMLElement>) => {
    setUserMenuAnchor(e.currentTarget);
  };

  const handleCloseUserMenu = () => {
    setUserMenuAnchor(null);
  };

  // Global Keyboard Accessibility Shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
        setUserMenuAnchor(null);
        setProfileOpen(false);
      }
      if (
        (e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key === 'k')) &&
        !['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)
      ) {
        e.preventDefault();
        const searchInput = document.querySelector<HTMLInputElement>(
          'input[placeholder*="Search" i], input[type="search"], input[aria-label*="Search" i]',
        );
        searchInput?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const sidebarWidth = collapsed ? SIDEBAR_COLLAPSED : SIDEBAR_EXPANDED;

  const renderNavContent = (isCompact: boolean, onItemClick?: () => void) => (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Brand Header */}
      <Box
        sx={{
          px: isCompact ? 1.5 : 2.25,
          py: 2,
          display: 'flex',
          alignItems: 'center',
          justifyContent: isCompact ? 'center' : 'space-between',
          minHeight: 64,
          borderBottom: '1px solid',
          borderColor: 'divider',
        }}
      >
        <Box
          onClick={() => {
            onItemClick?.();
            navigate(homePathForUser(user));
          }}
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1.25,
            cursor: 'pointer',
            overflow: 'hidden',
          }}
        >
          <Box
            sx={{
              width: 32,
              height: 32,
              borderRadius: '9px',
              bgcolor: 'primary.main',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#ffffff',
              fontWeight: 800,
              fontSize: '0.95rem',
              flexShrink: 0,
            }}
          >
            M
          </Box>
          {!isCompact && (
            <Box sx={{ minWidth: 0 }}>
              <Typography
                variant="subtitle1"
                color="primary"
                noWrap
                sx={{ fontWeight: 800, letterSpacing: -0.3, lineHeight: 1.1 }}
              >
                {COMPANY_NAME}
              </Typography>
              {user?.appRole && (
                <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.68rem', fontWeight: 600 }}>
                  {ROLE_LABELS[user.appRole]}
                </Typography>
              )}
            </Box>
          )}
        </Box>
        {onItemClick && (
          <IconButton size="small" aria-label="Close navigation" onClick={onItemClick}>
            <CloseIcon fontSize="small" />
          </IconButton>
        )}
      </Box>

      {/* Navigation Sections */}
      <Box sx={{ flex: 1, overflowY: 'auto', px: isCompact ? 1 : 1.5, py: 1.5 }}>
        {navGroups.map((group, groupIdx) => (
          <Box key={group.section} sx={{ mb: groupIdx < navGroups.length - 1 ? 2 : 0 }}>
            {!isCompact && (
              <Typography
                variant="caption"
                sx={{
                  px: 1.25,
                  mb: 0.75,
                  display: 'block',
                  fontSize: '0.68rem',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: 0.7,
                  color: 'text.secondary',
                }}
              >
                {group.section}
              </Typography>
            )}
            <List disablePadding>
              {group.items.map((item) => {
                const badge = item.badgeCount && item.badgeCount > 0 ? item.badgeCount : 0;
                const button = (
                  <ListItemButton
                    component={RouterLink}
                    to={item.to}
                    onClick={onItemClick}
                    selected={item.active}
                    sx={{
                      borderRadius: 2,
                      mb: 0.4,
                      py: 0.9,
                      px: isCompact ? 1.25 : 1.5,
                      justifyContent: isCompact ? 'center' : 'flex-start',
                      border: item.active ? '1px solid rgba(27, 75, 143, 0.16)' : '1px solid transparent',
                      '&.Mui-selected': {
                        bgcolor: 'rgba(27, 75, 143, 0.08)',
                        color: 'primary.main',
                        '&:hover': { bgcolor: 'rgba(27, 75, 143, 0.12)' },
                      },
                      '&:hover': { bgcolor: 'rgba(15, 23, 42, 0.04)' },
                    }}
                  >
                    <ListItemIcon
                      sx={{
                        minWidth: isCompact ? 0 : 34,
                        color: item.active ? 'primary.main' : 'text.secondary',
                        justifyContent: 'center',
                      }}
                    >
                      <Badge color="error" variant="dot" invisible={!isCompact || badge === 0}>
                        {item.icon}
                      </Badge>
                    </ListItemIcon>
                    {!isCompact && (
                      <ListItemText
                        primary={
                          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                            <Typography
                              noWrap
                              sx={{
                                fontSize: '0.86rem',
                                fontWeight: item.active ? 700 : 500,
                                color: item.active ? 'primary.main' : 'text.primary',
                              }}
                            >
                              {item.label}
                            </Typography>
                            {badge > 0 && (
                              <Chip
                                label={badge > 99 ? '99+' : badge}
                                size="small"
                                color="error"
                                sx={{ height: 18, fontSize: '0.68rem', fontWeight: 700 }}
                              />
                            )}
                          </Box>
                        }
                      />
                    )}
                  </ListItemButton>
                );

                return (
                  <ListItem key={item.id} disablePadding>
                    {isCompact ? (
                      <Tooltip title={item.label} placement="right">
                        {button}
                      </Tooltip>
                    ) : (
                      button
                    )}
                  </ListItem>
                );
              })}
            </List>
          </Box>
        ))}
      </Box>

      {/* Collapse / Footer Actions */}
      <Divider />
      {onItemClick ? (
        <List sx={{ p: 1.25 }}>
          <ListItem disablePadding sx={{ mb: 0.5 }}>
            <ListItemButton
              onClick={() => {
                onItemClick();
                setProfileOpen(true);
              }}
              sx={{ borderRadius: 2 }}
            >
              <ListItemIcon sx={{ minWidth: 34, color: 'text.secondary' }}>
                <AccountCircleIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText primary={<Typography sx={{ fontSize: '0.86rem', fontWeight: 600 }}>Profile & Accounts</Typography>} />
            </ListItemButton>
          </ListItem>
          <ListItem disablePadding>
            <ListItemButton
              onClick={() => {
                onItemClick();
                void logout();
              }}
              sx={{ borderRadius: 2, color: 'error.main' }}
            >
              <ListItemIcon sx={{ minWidth: 34, color: 'error.main' }}>
                <LogoutIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText primary={<Typography sx={{ fontSize: '0.86rem', fontWeight: 600 }}>Log out</Typography>} />
            </ListItemButton>
          </ListItem>
        </List>
      ) : (
        <Box sx={{ p: 1.25, display: 'flex', justifyContent: isCompact ? 'center' : 'flex-end' }}>
          <Tooltip title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} placement="right">
            <IconButton
              size="small"
              onClick={toggleSidebar}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              sx={{
                border: '1px solid',
                borderColor: 'divider',
                borderRadius: 2,
                color: 'text.secondary',
              }}
            >
              {collapsed ? <ChevronRightIcon fontSize="small" /> : <ChevronLeftIcon fontSize="small" />}
            </IconButton>
          </Tooltip>
        </Box>
      )}
    </Box>
  );

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default', display: 'flex' }}>
      <a href="#main-content" className="skip-to-content">
        Skip to main content
      </a>

      {/* Desktop Collapsible Left Sidebar */}
      <Box
        component="aside"
        sx={{
          display: { xs: 'none', md: 'block' },
          width: sidebarWidth,
          flexShrink: 0,
          transition: 'width 0.18s ease',
        }}
      >
        <Box
          sx={{
            position: 'fixed',
            top: 0,
            left: 0,
            bottom: 0,
            width: sidebarWidth,
            bgcolor: '#ffffff',
            borderRight: '1px solid',
            borderColor: 'divider',
            transition: 'width 0.18s ease',
            zIndex: 1100,
          }}
        >
          {renderNavContent(collapsed)}
        </Box>
      </Box>

      {/* Mobile Navigation Drawer */}
      <Drawer
        anchor="left"
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        sx={{
          display: { xs: 'block', md: 'none' },
          '& .MuiDrawer-paper': {
            width: 280,
            bgcolor: '#ffffff',
            boxSizing: 'border-box',
          },
        }}
      >
        {renderNavContent(false, () => setMobileMenuOpen(false))}
      </Drawer>

      {/* Main Content Column */}
      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        {/* Slim Top Header Bar */}
        <AppBar
          position="sticky"
          color="inherit"
          elevation={0}
          sx={{
            borderBottom: '1px solid',
            borderColor: 'divider',
            bgcolor: '#ffffff',
            top: 0,
            zIndex: 1050,
          }}
        >
          <Toolbar sx={{ px: { xs: 2, sm: 3 }, minHeight: 64, gap: 1.5 }}>
            <IconButton
              color="inherit"
              edge="start"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              sx={{ display: { xs: 'flex', md: 'none' }, borderRadius: 2 }}
            >
              <Badge color="error" variant="dot" invisible={unreadCount === 0}>
                <MenuIcon />
              </Badge>
            </IconButton>

            {/* Mobile Brand */}
            <Typography
              variant="h6"
              color="primary"
              sx={{
                display: { xs: 'block', md: 'none' },
                fontWeight: 800,
                fontSize: '1.05rem',
                cursor: 'pointer',
              }}
              onClick={() => navigate(homePathForUser(user))}
            >
              {COMPANY_NAME}
            </Typography>

            {/* Desktop subtle page context title */}
            {!noHeader && title && (
              <Typography
                variant="subtitle1"
                sx={{
                  display: { xs: 'none', md: 'block' },
                  fontWeight: 700,
                  color: 'text.primary',
                }}
              >
                {title}
              </Typography>
            )}

            {/* Right Actions: Quick Notification Bell + User Menu */}
            <Box sx={{ ml: 'auto', display: 'flex', alignItems: 'center', gap: 1.25 }}>
              <Tooltip title="Notifications">
                <IconButton
                  size="small"
                  onClick={() => navigate(PATHS.notifications)}
                  aria-label="Notifications"
                  sx={{
                    border: '1px solid',
                    borderColor: 'divider',
                    borderRadius: 2,
                    p: 0.9,
                    bgcolor: '#ffffff',
                  }}
                >
                  <Badge badgeContent={unreadCount > 99 ? '99+' : unreadCount} color="error">
                    <NotificationsIcon fontSize="small" sx={{ color: 'text.secondary' }} />
                  </Badge>
                </IconButton>
              </Tooltip>

              {user && (
                <>
                  <Button
                    onClick={handleOpenUserMenu}
                    size="small"
                    sx={{
                      display: { xs: 'none', sm: 'inline-flex' },
                      alignItems: 'center',
                      gap: 1.1,
                      p: 0.5,
                      pr: 1.25,
                      borderRadius: 9999,
                      border: '1px solid',
                      borderColor: 'divider',
                      bgcolor: '#ffffff',
                      '&:hover': { bgcolor: '#f8fafc', borderColor: '#cbd5e1' },
                    }}
                  >
                    <Avatar
                      sx={{
                        width: 28,
                        height: 28,
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        bgcolor: 'primary.main',
                      }}
                    >
                      {userInitials}
                    </Avatar>
                    <Box sx={{ textAlign: 'left', display: { xs: 'none', lg: 'block' } }}>
                      <Typography variant="body2" sx={{ fontWeight: 700, fontSize: '0.8rem', lineHeight: 1.2, color: 'text.primary' }}>
                        {userDisplayName}
                      </Typography>
                      {user.appRole && (
                        <Typography variant="caption" sx={{ fontSize: '0.68rem', color: 'text.secondary', lineHeight: 1 }}>
                          {ROLE_LABELS[user.appRole]}
                        </Typography>
                      )}
                    </Box>
                    <KeyboardArrowDownIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
                  </Button>

                  <Menu
                    anchorEl={userMenuAnchor}
                    open={Boolean(userMenuAnchor)}
                    onClose={handleCloseUserMenu}
                    transformOrigin={{ horizontal: 'right', vertical: 'top' }}
                    anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
                    slotProps={{
                      paper: {
                        elevation: 3,
                        sx: { borderRadius: 2.5, minWidth: 230, mt: 1, p: 0.5, border: '1px solid #e2e8f0' },
                      },
                    }}
                  >
                    <Box sx={{ px: 2, py: 1.5 }}>
                      <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                        {userDisplayName}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', wordBreak: 'break-all' }}>
                        {user.email}
                      </Typography>
                      {user.appRole && (
                        <Chip
                          label={ROLE_LABELS[user.appRole]}
                          size="small"
                          color="primary"
                          sx={{ mt: 1, height: 20, fontSize: '0.68rem', fontWeight: 700 }}
                        />
                      )}
                    </Box>
                    <Divider sx={{ my: 0.5 }} />
                    <MenuItem
                      onClick={() => {
                        handleCloseUserMenu();
                        setProfileOpen(true);
                      }}
                      sx={{ fontSize: '0.85rem', fontWeight: 600, gap: 1.5, py: 1, borderRadius: 1.5 }}
                    >
                      <AccountCircleIcon fontSize="small" sx={{ color: 'text.secondary' }} />
                      Profile & Accounts
                    </MenuItem>
                    <Divider sx={{ my: 0.5 }} />
                    <MenuItem
                      onClick={() => {
                        handleCloseUserMenu();
                        void logout();
                      }}
                      sx={{ fontSize: '0.85rem', fontWeight: 600, gap: 1.5, py: 1, borderRadius: 1.5, color: 'error.main' }}
                    >
                      <LogoutIcon fontSize="small" sx={{ color: 'error.main' }} />
                      Log out
                    </MenuItem>
                  </Menu>
                </>
              )}
            </Box>
          </Toolbar>
        </AppBar>

        {/* Profile Modal */}
        <ProfileDialog open={profileOpen} onClose={() => setProfileOpen(false)} />

        {/* Main Page Container */}
        <Container
          id="main-content"
          component="main"
          tabIndex={-1}
          maxWidth={maxWidth}
          sx={{
            px: { xs: 1.5, sm: 3 },
            py: { xs: 2, sm: 3.5 },
            flex: 1,
            width: '100%',
            overflowX: 'hidden',
            outline: 'none',
          }}
        >
          {!noHeader && (title || subtitle) && (
            <Box sx={{ mb: (!hideUserCard && !isManagementUser && user) ? 2 : 3 }}>
              {title && (
                <Typography variant="h4" component="h1" sx={{ fontWeight: 800, color: '#0f172a', fontSize: { xs: '1.5rem', sm: '1.85rem' } }}>
                  {title}
                </Typography>
              )}
              {subtitle && (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  {subtitle}
                </Typography>
              )}
            </Box>
          )}

          {!hideUserCard && !isManagementUser && user && (
            <Paper variant="outlined" sx={{ p: 3, mb: 3, borderRadius: 2.5 }}>
              <Typography variant="h6" sx={{ fontWeight: 700 }}>
                {user.fullName ?? user.username}
              </Typography>
              <Typography color="text.secondary">{user.email}</Typography>
              {user.appRole ? (
                <Chip sx={{ mt: 1.5, fontWeight: 700 }} size="small" label={ROLE_LABELS[user.appRole]} color="primary" />
              ) : null}
            </Paper>
          )}

          {children}
        </Container>

        {/* Global Notice Toast */}
        <Snackbar open={Boolean(notice)} autoHideDuration={4000} onClose={clearNotice}>
          <Alert severity="success" onClose={clearNotice} variant="filled">
            {notice}
          </Alert>
        </Snackbar>
      </Box>
    </Box>
  );
}
