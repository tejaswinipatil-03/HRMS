import React, { useState } from 'react';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Popover from '@mui/material/Popover';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import LayersOutlinedIcon from '@mui/icons-material/LayersOutlined';
import type { AttendanceSession } from '../types/attendance';
import { formatDurationCompact, formatTimeShort } from '../utils/sessionAggregation';

interface Props {
  sessions?: AttendanceSession[];
  sessionCount?: number;
}

/**
 * Clean, responsive multi-session pill:
 * - On desktop, hovering reveals an instant breakdown of every check-in/out segment.
 * - On mobile/touch or click, tapping opens a crisp Popover without triggering row click navigation.
 */
export const SessionSegmentsBadge: React.FC<Props> = ({ sessions = [], sessionCount }) => {
  const count = sessionCount ?? sessions.length;
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);

  if (count <= 1) return null;

  const breakdownContent = (
    <Box sx={{ p: 0.5, minWidth: 215 }}>
      <Typography
        variant="caption"
        sx={{ fontWeight: 800, display: 'block', mb: 0.75, textTransform: 'uppercase', letterSpacing: 0.5 }}
      >
        Daily Shift Segments ({count})
      </Typography>
      <Stack spacing={0.6}>
        {sessions.map((s, idx) => (
          <Box
            key={s.id || idx}
            sx={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 1.5,
              fontSize: '0.74rem',
            }}
          >
            <Typography variant="caption" sx={{ fontWeight: 600 }}>
              #{idx + 1} {formatTimeShort(s.checkInAt)} – {s.checkOutAt ? formatTimeShort(s.checkOutAt) : 'Active'}
            </Typography>
            <Typography variant="caption" sx={{ fontWeight: 700, fontFamily: 'monospace' }}>
              {formatDurationCompact(s.totalWorkingSeconds || 0)}
            </Typography>
          </Box>
        ))}
      </Stack>
    </Box>
  );

  return (
    <>
      <Tooltip
        title={breakdownContent}
        arrow
        placement="top"
        enterTouchDelay={0}
      >
        <Chip
          size="small"
          icon={<LayersOutlinedIcon sx={{ fontSize: '14px !important' }} />}
          label={`${count} sessions`}
          onClick={(e) => {
            e.stopPropagation();
            setAnchorEl(e.currentTarget);
          }}
          sx={{
            height: 20,
            fontSize: '0.68rem',
            fontWeight: 700,
            bgcolor: '#eff6ff',
            color: '#1d4ed8',
            border: '1px solid #bfdbfe',
            cursor: 'pointer',
            '& .MuiChip-label': { px: 0.75 },
          }}
        />
      </Tooltip>

      <Popover
        open={Boolean(anchorEl)}
        anchorEl={anchorEl}
        onClose={(e: any) => {
          e?.stopPropagation?.();
          setAnchorEl(null);
        }}
        onClick={(e) => e.stopPropagation()}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        slotProps={{
          paper: {
            sx: { p: 1.25, borderRadius: 2, border: '1px solid #e2e8f0', boxShadow: '0 8px 24px rgba(15,23,42,0.12)' },
          },
        }}
      >
        {breakdownContent}
      </Popover>
    </>
  );
};
