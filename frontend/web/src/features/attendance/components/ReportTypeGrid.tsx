import { useState } from 'react';
import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import CalendarTodayIcon from '@mui/icons-material/CalendarToday';
import DateRangeIcon from '@mui/icons-material/DateRange';
import PersonIcon from '@mui/icons-material/Person';
import AlarmIcon from '@mui/icons-material/Alarm';
import DirectionsRunIcon from '@mui/icons-material/DirectionsRun';
import PauseCircleIcon from '@mui/icons-material/PauseCircle';
import LocationOffIcon from '@mui/icons-material/LocationOff';
import BoltIcon from '@mui/icons-material/Bolt';
import ApartmentIcon from '@mui/icons-material/Apartment';
import PersonOffIcon from '@mui/icons-material/PersonOff';
import EventAvailableIcon from '@mui/icons-material/EventAvailable';
import { ReportCard } from './ReportCard';

export type ReportCategory = 'summary' | 'exceptions' | 'leave';

export interface ReportDefinition {
  id: string;
  category: ReportCategory;
  title: string;
  description: string;
  icon: React.ReactNode;
}

export const REPORT_TYPES: ReportDefinition[] = [
  {
    id: 'daily',
    category: 'summary',
    icon: <CalendarTodayIcon />,
    title: 'Daily Attendance Report',
    description: 'Present, absent, and late summary for a specific date',
  },
  {
    id: 'monthly',
    category: 'summary',
    icon: <DateRangeIcon />,
    title: 'Monthly Attendance Report',
    description: 'Monthly overview with trends and summaries',
  },
  {
    id: 'employee',
    category: 'summary',
    icon: <PersonIcon />,
    title: 'Employee Attendance Report',
    description: 'Individual employee attendance history',
  },
  {
    id: 'location-activity',
    category: 'summary',
    icon: <ApartmentIcon />,
    title: 'Location Activity Report',
    description: 'Activity summary by office location',
  },
  {
    id: 'late-arrival',
    category: 'exceptions',
    icon: <AlarmIcon />,
    title: 'Late Arrival Report',
    description: 'Employees who arrived after the grace period',
  },
  {
    id: 'early-checkout',
    category: 'exceptions',
    icon: <DirectionsRunIcon />,
    title: 'Early Checkout Report',
    description: 'Employees who left before scheduled end time',
  },
  {
    id: 'paused-time',
    category: 'exceptions',
    icon: <PauseCircleIcon />,
    title: 'Paused Time Report',
    description: 'Time spent outside allowed locations',
  },
  {
    id: 'geofence-violation',
    category: 'exceptions',
    icon: <LocationOffIcon />,
    title: 'Geofence Violation Report',
    description: 'Location boundary breaches and durations',
  },
  {
    id: 'auto-checkout',
    category: 'exceptions',
    icon: <BoltIcon />,
    title: 'Auto Checkout Report',
    description: 'Automatic checkouts due to location violations',
  },
  {
    id: 'leave-summary',
    category: 'leave',
    icon: <EventAvailableIcon />,
    title: 'Leave & Comp-Off Payroll Summary',
    description: 'Approved paid leave, Comp-Off earned/used, and LOP days per employee',
  },
  {
    id: 'deactivated-employees',
    category: 'leave',
    icon: <PersonOffIcon />,
    title: 'Deactivated Employees Report',
    description: 'Staff deactivation history with dates and HR/Admin author audit',
  },
];

interface ReportTypeGridProps {
  onSelect: (reportId: string) => void;
  activeReport?: string | null;
}

export function ReportTypeGrid({ onSelect, activeReport }: ReportTypeGridProps) {
  const [category, setCategory] = useState<ReportCategory>('summary');

  const visibleReports = REPORT_TYPES.filter((r) => r.category === category);

  return (
    <Box>
      <Tabs
        value={category}
        onChange={(_, val: ReportCategory) => setCategory(val)}
        sx={{ mb: 3, borderBottom: 1, borderColor: 'divider' }}
      >
        <Tab value="summary" label="Attendance & Summaries (4)" sx={{ textTransform: 'none', fontWeight: 700 }} />
        <Tab value="exceptions" label="Punctuality & Geofence (5)" sx={{ textTransform: 'none', fontWeight: 700 }} />
        <Tab value="leave" label="Leave, Comp-Off & Lifecycle (2)" sx={{ textTransform: 'none', fontWeight: 700 }} />
      </Tabs>

      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: 'repeat(3, 1fr)' },
          gap: 3,
        }}
      >
        {visibleReports.map((report) => (
          <ReportCard
            key={report.id}
            id={report.id}
            icon={report.icon}
            title={report.title}
            description={report.description}
            onGenerate={() => onSelect(report.id)}
            active={activeReport === report.id}
          />
        ))}
      </Box>
    </Box>
  );
}
