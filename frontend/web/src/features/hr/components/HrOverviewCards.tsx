import React, { memo } from 'react';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Typography from '@mui/material/Typography';
import Skeleton from '@mui/material/Skeleton';
import PeopleAltOutlinedIcon from '@mui/icons-material/PeopleAltOutlined';
import CheckCircleOutlinedIcon from '@mui/icons-material/CheckCircleOutlined';
import PersonOffOutlinedIcon from '@mui/icons-material/PersonOffOutlined';
import BeachAccessOutlinedIcon from '@mui/icons-material/BeachAccessOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';

export interface OverviewMetrics {
  totalEmployees: number;
  present: number;
  working: number;
  paused: number;
  checkedOut: number;
  absent: number;
  autoCheckout: number;
  onLeave: number;
  pendingApprovals?: number;
}

export type OverviewTabId =
  | 'total'
  | 'present'
  | 'working'
  | 'paused'
  | 'checked-out'
  | 'absent'
  | 'auto-checkout'
  | 'on-leave';

interface HrOverviewCardsProps {
  metrics: OverviewMetrics;
  loading?: boolean;
  selectedTab?: OverviewTabId;
  onSelectTab?: (tabId: OverviewTabId) => void;
  onOpenApprovals?: () => void;
}

export const HrOverviewCards: React.FC<HrOverviewCardsProps> = memo(({
  metrics,
  loading = false,
  selectedTab = 'total',
  onSelectTab,
  onOpenApprovals,
}) => {
  const cards = [
    {
      id: 'total' as const,
      label: 'Total Staff',
      value: metrics.totalEmployees,
      subtext: 'In current scope',
      icon: <PeopleAltOutlinedIcon sx={{ fontSize: 20 }} />,
      color: '#2563eb',
      bgColor: '#eff6ff',
      onClick: () => onSelectTab?.('total'),
    },
    {
      id: 'present' as const,
      label: 'Present Today',
      value: metrics.present,
      subtext: `${metrics.working} working • ${metrics.paused} paused • ${metrics.checkedOut + metrics.autoCheckout} out`,
      icon: <CheckCircleOutlinedIcon sx={{ fontSize: 20 }} />,
      color: '#10b981',
      bgColor: '#ecfdf5',
      onClick: () => onSelectTab?.('present'),
    },
    {
      id: 'on-leave' as const,
      label: 'On Leave',
      value: metrics.onLeave,
      subtext: 'Approved leave today',
      icon: <BeachAccessOutlinedIcon sx={{ fontSize: 20 }} />,
      color: '#6366f1',
      bgColor: '#eef2ff',
      onClick: () => onSelectTab?.('on-leave'),
    },
    {
      id: 'absent' as const,
      label: 'Absent',
      value: metrics.absent,
      subtext: 'Not checked in & no leave',
      icon: <PersonOffOutlinedIcon sx={{ fontSize: 20 }} />,
      color: '#e11d48',
      bgColor: '#fff1f2',
      onClick: () => onSelectTab?.('absent'),
    },
    {
      id: 'approvals' as const,
      label: 'Pending Approvals',
      value: metrics.pendingApprovals ?? 0,
      subtext: 'Leave, Comp-Off & Hours',
      icon: <FactCheckOutlinedIcon sx={{ fontSize: 20 }} />,
      color: '#d97706',
      bgColor: '#fffbeb',
      onClick: () => onOpenApprovals?.(),
    },
  ];

  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: {
          xs: 'repeat(2, 1fr)',
          sm: 'repeat(3, 1fr)',
          lg: 'repeat(5, 1fr)',
        },
        gap: 2,
        mb: 3,
      }}
    >
      {cards.map((c) => {
        const isSelected = selectedTab === c.id || (c.id === 'present' && ['working', 'paused', 'checked-out', 'auto-checkout'].includes(selectedTab));

        return (
          <Card
            key={c.id}
            variant="outlined"
            onClick={c.onClick}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                c.onClick();
              }
            }}
            sx={{
              p: 2,
              borderRadius: 2.5,
              cursor: 'pointer',
              borderColor: isSelected ? c.color : '#e2e8f0',
              borderWidth: isSelected ? 2 : 1,
              bgcolor: isSelected ? c.bgColor : '#ffffff',
              boxShadow: isSelected
                ? `0 6px 16px ${c.bgColor}, 0 2px 4px rgba(0,0,0,0.04)`
                : '0 1px 3px rgba(0,0,0,0.02)',
              transition: 'all 0.18s cubic-bezier(0.4, 0, 0.2, 1)',
              position: 'relative',
              userSelect: 'none',
              outline: 'none',
              '&:hover': {
                boxShadow: '0 8px 20px rgba(0, 0, 0, 0.06)',
                borderColor: c.color,
                transform: 'translateY(-2px)',
              },
              '&:focus-visible': {
                outline: `2px solid ${c.color}`,
                outlineOffset: 2,
              },
            }}
          >
            {isSelected && (
              <Box
                sx={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  height: 3,
                  bgcolor: c.color,
                  borderTopLeftRadius: 10,
                  borderTopRightRadius: 10,
                }}
              />
            )}

            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
              <Typography
                variant="caption"
                sx={{
                  fontWeight: isSelected ? 800 : 700,
                  color: isSelected ? c.color : 'text.secondary',
                  textTransform: 'uppercase',
                  letterSpacing: 0.5,
                  fontSize: '0.68rem',
                }}
              >
                {c.label}
              </Typography>
              <Box
                sx={{
                  width: 30,
                  height: 30,
                  borderRadius: 1.5,
                  bgcolor: isSelected ? '#ffffff' : c.bgColor,
                  color: c.color,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {c.icon}
              </Box>
            </Box>

            {loading ? (
              <Skeleton variant="text" width={48} height={36} />
            ) : (
              <Typography
                variant="h4"
                sx={{
                  fontWeight: 800,
                  color: isSelected ? c.color : 'text.primary',
                  lineHeight: 1.1,
                  fontSize: '1.75rem',
                  letterSpacing: '-0.02em',
                }}
              >
                {c.value}
              </Typography>
            )}
            <Typography
              variant="caption"
              noWrap
              sx={{ display: 'block', mt: 0.6, color: 'text.secondary', fontSize: '0.72rem' }}
            >
              {c.subtext}
            </Typography>
          </Card>
        );
      })}
    </Box>
  );
});
