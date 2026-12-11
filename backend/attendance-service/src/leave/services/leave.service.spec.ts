import { ApprovalStatus, LeaveDayType, LeaveType } from '@prisma/client';
import { LeavePolicyService } from './leave-policy.service';
import { CompOffService } from './comp-off.service';
import { LeaveService } from './leave.service';
import { LeaveStatusSyncScheduler } from '../jobs/leave-status-sync.scheduler';
import { LeaveController } from '../controllers/leave.controller';
import { resolveApproverRecipient } from '../../notifications/notification-client.service';

function createInMemoryLeavePrisma() {
  const policies = new Map<string, any>();
  const balances = new Map<string, any>();
  const leaves = new Map<string, any>();
  const compOffRequests = new Map<string, any>();
  const compOffCredits = new Map<string, any>();
  const holidays = new Map<string, any>();
  const attendanceSessions = new Map<string, any>();

  let seq = 1;
  const nextId = (prefix: string) => `${prefix}-${seq++}`;

  const matchesIn = (val: any, filter: any) => {
    if (filter === undefined) return true;
    if (filter && typeof filter === 'object' && Array.isArray(filter.in)) {
      return filter.in.includes(val);
    }
    return val === filter;
  };

  const prisma: any = {
    $transaction: async (fn: (tx: any) => Promise<any>) => fn(prisma),
    leavePolicy: {
      upsert: async ({ where, create }: any) => {
        if (!policies.has(where.leaveType)) {
          policies.set(where.leaveType, { id: nextId('pol'), isActive: true, ...create });
        }
        return policies.get(where.leaveType);
      },
      findMany: async ({ where }: any = {}) => {
        return Array.from(policies.values()).filter((p) =>
          where?.isActive !== undefined ? p.isActive === where.isActive : true,
        );
      },
      findUnique: async ({ where }: any) => policies.get(where.leaveType) ?? null,
      update: async ({ where, data }: any) => {
        const cur = policies.get(where.leaveType);
        const updated = { ...cur, ...data };
        policies.set(where.leaveType, updated);
        return updated;
      },
    },
    publicHoliday: {
      findMany: async ({ where }: any = {}) => {
        return Array.from(holidays.values()).filter((h) => {
          if (where?.date?.gte && h.date < where.date.gte) return false;
          if (where?.date?.lte && h.date > where.date.lte) return false;
          return true;
        });
      },
      upsert: async ({ where, create, update }: any) => {
        const key = where.date.toISOString().split('T')[0];
        const existing = holidays.get(key);
        const val = existing ? { ...existing, ...update } : { id: nextId('hol'), ...create };
        holidays.set(key, val);
        return val;
      },
      findUnique: async ({ where }: any) =>
        Array.from(holidays.values()).find((h) => h.id === where.id) ?? null,
      delete: async ({ where }: any) => {
        for (const [k, v] of holidays.entries()) {
          if (v.id === where.id) holidays.delete(k);
        }
      },
    },
    leaveBalance: {
      upsert: async ({ where, create, update }: any) => {
        const { employeeId, year, leaveType } = where.employeeId_year_leaveType;
        const key = `${employeeId}:${year}:${leaveType}`;
        const existing = balances.get(key);
        if (existing) {
          const next = { ...existing };
          if (update?.allocatedDays?.increment !== undefined) {
            next.allocatedDays += update.allocatedDays.increment;
          } else if (update?.allocatedDays !== undefined) {
            next.allocatedDays = update.allocatedDays;
          }
          if (update?.carriedForwardDays !== undefined) {
            next.carriedForwardDays = update.carriedForwardDays;
          }
          if (update?.newlyAllocatedDays !== undefined) {
            next.newlyAllocatedDays = update.newlyAllocatedDays;
          }
          balances.set(key, next);
          return next;
        }
        const created = { id: nextId('bal'), ...create };
        balances.set(key, created);
        return created;
      },
      findMany: async ({ where }: any) => {
        return Array.from(balances.values()).filter(
          (b) => matchesIn(b.employeeId, where.employeeId) && b.year === where.year,
        );
      },
      findUnique: async ({ where }: any) => {
        const { employeeId, year, leaveType } = where.employeeId_year_leaveType;
        return balances.get(`${employeeId}:${year}:${leaveType}`) ?? null;
      },
      update: async ({ where, data }: any) => {
        const entry = Array.from(balances.entries()).find(
          ([, v]) =>
            v.id === where.id ||
            (where.employeeId_year_leaveType &&
              v.employeeId === where.employeeId_year_leaveType.employeeId &&
              v.year === where.employeeId_year_leaveType.year &&
              v.leaveType === where.employeeId_year_leaveType.leaveType),
        );
        if (!entry) throw new Error('Balance not found');
        const [key, cur] = entry;
        const next = { ...cur };
        if (data.pendingDays?.increment !== undefined) {
          next.pendingDays += data.pendingDays.increment;
        } else if (data.pendingDays !== undefined) {
          next.pendingDays = data.pendingDays;
        }
        if (data.usedDays !== undefined) next.usedDays = data.usedDays;
        balances.set(key, next);
        return next;
      },
    },
    leaveRequest: {
      count: async ({ where }: any = {}) => {
        if (!where) return leaves.size;
        return Array.from(leaves.values()).filter((l) => {
          if (where.employeeId?.notIn && where.employeeId.notIn.includes(l.employeeId)) return false;
          if (where.status && l.status !== where.status) return false;
          if (where.startDate?.lte && l.startDate > where.startDate.lte) return false;
          if (where.endDate?.gte && l.endDate < where.endDate.gte) return false;
          return true;
        }).length;
      },
      create: async ({ data }: any) => {
        const row = { createdAt: new Date(), updatedAt: new Date(), ...data };
        leaves.set(row.id, row);
        return row;
      },
      findUnique: async ({ where }: any) => leaves.get(where.id) ?? null,
      findFirst: async ({ where }: any) => {
        const all = await prisma.leaveRequest.findMany({ where });
        return all[0] ?? null;
      },
      findMany: async ({ where }: any = {}) => {
        return Array.from(leaves.values()).filter((l) => {
          if (where?.employeeId && !matchesIn(l.employeeId, where.employeeId)) return false;
          if (where?.leaveType && l.leaveType !== where.leaveType) return false;
          if (where?.status && !matchesIn(l.status, where.status)) return false;
          if (where?.dayType && l.dayType !== where.dayType) return false;
          if (where?.startDate?.lte && l.startDate > where.startDate.lte) return false;
          if (where?.endDate?.gte && l.endDate < where.endDate.gte) return false;
          if (where?.endDate instanceof Date && l.endDate.getTime() !== where.endDate.getTime()) {
            return false;
          }
          return true;
        });
      },
      update: async ({ where, data }: any) => {
        const cur = leaves.get(where.id);
        const next = { ...cur, ...data };
        leaves.set(where.id, next);
        return next;
      },
    },
    compOffGrantRequest: {
      count: async () => compOffRequests.size,
      create: async ({ data }: any) => {
        const row = { createdAt: new Date(), updatedAt: new Date(), ...data };
        compOffRequests.set(row.id, row);
        return row;
      },
      findUnique: async ({ where }: any) => compOffRequests.get(where.id) ?? null,
      findFirst: async ({ where }: any) => {
        const all = await prisma.compOffGrantRequest.findMany({ where });
        return all[0] ?? null;
      },
      findMany: async ({ where }: any = {}) => {
        return Array.from(compOffRequests.values()).filter((r) => {
          if (where?.employeeId && !matchesIn(r.employeeId, where.employeeId)) return false;
          if (where?.status && !matchesIn(r.status, where.status)) return false;
          if (where?.workedDate instanceof Date && r.workedDate.getTime() !== where.workedDate.getTime()) {
            return false;
          }
          return true;
        });
      },
      update: async ({ where, data }: any) => {
        const cur = compOffRequests.get(where.id);
        const next = { ...cur, ...data };
        compOffRequests.set(where.id, next);
        return next;
      },
    },
    compOffCredit: {
      create: async ({ data }: any) => {
        const row = { id: nextId('cred'), createdAt: new Date(), ...data };
        compOffCredits.set(row.id, row);
        return row;
      },
      findMany: async ({ where }: any = {}) => {
        return Array.from(compOffCredits.values()).filter((c) => {
          if (where?.employeeId && !matchesIn(c.employeeId, where.employeeId)) return false;
          if (where?.remainingDays?.gt !== undefined && !(c.remainingDays > where.remainingDays.gt)) {
            return false;
          }
          return true;
        });
      },
      update: async ({ where, data }: any) => {
        const cur = compOffCredits.get(where.id);
        const next = { ...cur, ...data };
        compOffCredits.set(where.id, next);
        return next;
      },
    },
    attendanceSession: {
      findMany: async ({ where }: any = {}) => {
        return Array.from(attendanceSessions.values()).filter((s) => {
          if (where?.employeeId && !matchesIn(s.employeeId, where.employeeId)) return false;
          return true;
        });
      },
      findUnique: async ({ where }: any) => attendanceSessions.get(where.id) ?? null,
    },
  };

  return { prisma, attendanceSessions };
}

describe('Leave & CompOff Services', () => {
  let policyService: LeavePolicyService;
  let compOffService: CompOffService;
  let leaveService: LeaveService;
  let statusTransitions: Array<{ id: string; status: string }>;
  let notifications: any[];
  let store: ReturnType<typeof createInMemoryLeavePrisma>;

  beforeEach(async () => {
    store = createInMemoryLeavePrisma();
    statusTransitions = [];
    notifications = [];

    const employeeProvider: any = {
      isAssignedToOffice: async () => true,
      resolveEmployeeIdentifiers: async (id: string) => [id],
      getEmployeeContactInfo: async (id: string) => ({
        id,
        employeeCode: id,
        email: `${id.toLowerCase()}@company.com`,
        fullName: `Test ${id}`,
      }),
      setEmployeeLeaveStatus: async (id: string, status: string) => {
        statusTransitions.push({ id, status });
        return true;
      },
    };

    const notificationClient: any = {
      sendNotification: async (payload: any) => {
        notifications.push(payload);
      },
    };

    policyService = new LeavePolicyService(store.prisma);
    await policyService.ensureDefaultPolicies();

    compOffService = new CompOffService(
      store.prisma,
      policyService,
      employeeProvider,
      notificationClient,
    );

    leaveService = new LeaveService(
      store.prisma,
      policyService,
      compOffService,
      employeeProvider,
      notificationClient,
    );
  });

  it('excludes weekends and public holidays when calculating leave days', async () => {
    await policyService.createHoliday({ date: '2026-12-11', name: 'Founder Day' });
    // Fri 2026-12-11 (Holiday), Sat 12 (Weekend), Sun 13 (Weekend), Mon 14 (Working)
    const preview = await leaveService.previewLeave(
      '2026-12-11',
      '2026-12-14',
      LeaveType.CASUAL,
      LeaveDayType.FULL_DAY,
    );
    expect(preview.calendarDays).toBe(4);
    expect(preview.excludedWeekends).toBe(2);
    expect(preview.excludedHolidays).toBe(1);
    expect(preview.totalDays).toBe(1);
  });

  it('approves normal leave, deducts quota, marks employee ON_LEAVE if covering today, and notifies employee', async () => {
    const todayStr = new Date().toISOString().split('T')[0];
    // Find a weekday for testing if today happens to be Sat/Sun
    const todayDate = new Date(`${todayStr}T00:00:00.000Z`);
    const day = todayDate.getUTCDay();
    if (day === 0 || day === 6) {
      // Allow weekends for this test policy so today works regardless of calendar day
      await policyService.updatePolicy(LeaveType.CASUAL, { excludeWeekends: false });
    }

    const req = await leaveService.applyLeave('EMP-001', {
      leaveType: LeaveType.CASUAL,
      dayType: LeaveDayType.FULL_DAY,
      startDate: todayStr,
      endDate: todayStr,
      reason: 'Urgent personal travel',
    });

    expect(req.status).toBe(ApprovalStatus.PENDING);
    expect(req.totalDays).toBe(1);

    const midBalances = await leaveService.getBalances('EMP-001');
    const casualMid = midBalances.balances.find((b) => b.leaveType === LeaveType.CASUAL)!;
    expect(casualMid.pendingDays).toBe(1);
    expect(casualMid.availableDays).toBe(11);

    const approved = await leaveService.reviewLeave(req.id, 'HR-01', {
      status: 'APPROVED',
      reviewerName: 'Priya HR',
    });

    expect(approved.status).toBe(ApprovalStatus.APPROVED);
    expect(statusTransitions).toContainEqual({ id: 'EMP-001', status: 'ON_LEAVE' });

    const afterBalances = await leaveService.getBalances('EMP-001');
    const casualAfter = afterBalances.balances.find((b) => b.leaveType === LeaveType.CASUAL)!;
    expect(casualAfter.usedDays).toBe(1);
    expect(casualAfter.pendingDays).toBe(0);
    expect(casualAfter.availableDays).toBe(11);
  });

  it('grants Comp-Off (0.5 and 1.0) on HR approval with no expiry and deducts FIFO on COMP_OFF leave', async () => {
    // 1. Employee requests 1.0 day Comp-Off for worked Sunday
    const grant = await compOffService.requestCompOff('EMP-002', {
      workedDate: '2026-12-06',
      daysRequested: 1,
      reason: 'Worked Sunday production deployment',
    });
    expect(grant.status).toBe(ApprovalStatus.PENDING);

    // 2. HR approves grant
    const approvedGrant = await compOffService.reviewCompOff(grant.id, 'HR-01', {
      status: 'APPROVED',
      reviewerName: 'Priya HR',
    });
    expect(approvedGrant.status).toBe(ApprovalStatus.APPROVED);

    const myCompOffs = await compOffService.getMyCompOffs('EMP-002');
    expect(myCompOffs.summary.availableDays).toBe(1);
    expect(myCompOffs.credits[0].expiresAt).toBeNull();

    // 3. Employee applies for 0.5 day COMP_OFF leave on a Wednesday
    const leaveReq = await leaveService.applyLeave('EMP-002', {
      leaveType: LeaveType.COMP_OFF,
      dayType: LeaveDayType.FIRST_HALF,
      startDate: '2026-12-09',
      endDate: '2026-12-09',
      reason: 'Morning doctor visit using Comp-Off',
    });
    expect(leaveReq.totalDays).toBe(0.5);

    // Pending comp-off reservation reduces availableDays to 0.5
    const pendingCompOffs = await compOffService.getMyCompOffs('EMP-002');
    expect(pendingCompOffs.summary.availableDays).toBe(0.5);

    // 4. HR approves COMP_OFF leave -> FIFO deducts credit to 0.5
    await leaveService.reviewLeave(leaveReq.id, 'HR-01', {
      status: 'APPROVED',
      reviewerName: 'Priya HR',
    });

    const finalCompOffs = await compOffService.getMyCompOffs('EMP-002');
    expect(finalCompOffs.summary.remainingCredits).toBe(0.5);
    expect(finalCompOffs.summary.availableDays).toBe(0.5);
  });

  it('rejects COMP_OFF leave when employee has insufficient Comp-Off credits', async () => {
    await expect(
      leaveService.applyLeave('EMP-003', {
        leaveType: LeaveType.COMP_OFF,
        dayType: LeaveDayType.FULL_DAY,
        startDate: '2026-12-09',
        endDate: '2026-12-09',
        reason: 'Want to use Comp-Off without balance',
      }),
    ).rejects.toThrow(/Insufficient Comp-Off balance/i);
  });

  it('LeaveStatusSyncScheduler marks today leaves ON_LEAVE and restores ended leaves to ACTIVE', async () => {
    await policyService.updatePolicy(LeaveType.SICK, { excludeWeekends: false });

    const today = new Date('2026-12-10T10:00:00.000Z');
    await store.prisma.leaveRequest.create({
      data: {
        id: 'LV-OLD',
        employeeId: 'EMP-010',
        leaveType: LeaveType.SICK,
        dayType: LeaveDayType.FULL_DAY,
        startDate: new Date('2026-12-09T00:00:00.000Z'),
        endDate: new Date('2026-12-09T00:00:00.000Z'),
        totalDays: 1,
        reason: 'Sick yesterday',
        status: ApprovalStatus.APPROVED,
      },
    });
    await store.prisma.leaveRequest.create({
      data: {
        id: 'LV-NEW',
        employeeId: 'EMP-011',
        leaveType: LeaveType.SICK,
        dayType: LeaveDayType.FULL_DAY,
        startDate: new Date('2026-12-10T00:00:00.000Z'),
        endDate: new Date('2026-12-11T00:00:00.000Z'),
        totalDays: 2,
        reason: 'Sick today',
        status: ApprovalStatus.APPROVED,
      },
    });

    let registeredJob: any = null;
    const mockRegistry: any = {
      addCronJob: jest.fn((_name: string, job: any) => {
        registeredJob = job;
      }),
    };
    const employeeProvider: any = {
      setEmployeeLeaveStatus: async (id: string, status: string) => {
        statusTransitions.push({ id, status });
        return true;
      },
    };
    const scheduler = new LeaveStatusSyncScheduler(
      store.prisma,
      policyService,
      employeeProvider,
      mockRegistry,
    );

    try {
      const res = await scheduler.syncDailyLeaveStatuses(today);
      expect(res).toEqual({ markedOnLeave: 1, restoredActive: 1 });
      expect(statusTransitions).toContainEqual({ id: 'EMP-011', status: 'ON_LEAVE' });
      expect(statusTransitions).toContainEqual({ id: 'EMP-010', status: 'ACTIVE' });
    } finally {
      registeredJob?.stop?.();
    }
  });

  it('LeaveController rejects HR_ADMIN and EMPLOYEE for quota, policy, and holiday mutations', async () => {
    const controller = new LeaveController(leaveService, policyService);
    const hrAuth = { employeeId: 'HR-1', userId: 'u-hr', roles: ['HR_ADMIN'], isDevAuth: false };
    const empAuth = { employeeId: 'EMP-1', userId: 'u-emp', roles: ['EMPLOYEE'], isDevAuth: false };
    const adminAuth = { employeeId: 'ADM-1', userId: 'u-adm', roles: ['SUPER_ADMIN'], isDevAuth: false };

    await expect(
      controller.updatePolicy(hrAuth, LeaveType.CASUAL, { annualQuotaDays: 15 }),
    ).rejects.toThrow(/Only Administrators/);

    await expect(
      controller.adjustBalance(hrAuth, {
        employeeId: 'EMP-1',
        leaveType: LeaveType.CASUAL,
        year: 2026,
        allocatedDays: 15,
      }),
    ).rejects.toThrow(/Only Administrators/);

    await expect(
      controller.createHoliday(hrAuth, {
        date: '2026-12-25',
        name: 'Christmas',
      }),
    ).rejects.toThrow(/Only Administrators/);

    await expect(controller.deleteHoliday(empAuth, 'hol-1')).rejects.toThrow(/Only Administrators/);

    const updatedPolicy = await controller.updatePolicy(adminAuth, LeaveType.CASUAL, {
      annualQuotaDays: 14,
    });
    expect(updatedPolicy.annualQuotaDays).toBe(14);

    const adjusted = await controller.adjustBalance(adminAuth, {
      employeeId: 'EMP-1',
      leaveType: LeaveType.CASUAL,
      year: 2026,
      allocatedDays: 14,
    });
    expect(adjusted.allocatedDays).toBe(14);
  });

  it('allows past and future leave dates while rejecting future Comp-Off dates', async () => {
    const pastLeave = await leaveService.applyLeave('EMP-001', {
      leaveType: LeaveType.EARNED,
      dayType: LeaveDayType.FULL_DAY,
      startDate: '2026-11-10',
      endDate: '2026-11-11',
      reason: 'Retroactive leave regularization',
    });
    expect(pastLeave.status).toBe(ApprovalStatus.PENDING);

    await expect(
      compOffService.requestCompOff('EMP-001', {
        workedDate: '2099-01-10',
        daysRequested: 1,
        reason: 'Future weekend claim should fail',
      }),
    ).rejects.toThrow(/today or earlier/i);
  });

  it('enforces approval hierarchy (EMPLOYEE -> Manager+Admin, MANAGER -> HR+Admin, HR -> Admin) and blocks self-approval', async () => {
    const notifications: any[] = [];
    const empApprovers: Record<string, any> = {
      'EMP-10': {
        employeeId: 'EMP-10',
        role: 'EMPLOYEE',
        officeIds: ['OFF-1'],
        manager: { id: 'MGR-1', employeeCode: 'MGR-1', name: 'Lead Mgr', email: 'mgr1@company.com' },
        locationHrs: [{ id: 'HR-1', name: 'Pune HR', email: 'pune.hr@company.com' }],
        admins: [{ id: 'ADM-1', name: 'Admin', email: 'admin@company.com' }],
      },
      'MGR-1': {
        employeeId: 'MGR-1',
        role: 'MANAGER',
        officeIds: ['OFF-1'],
        manager: null,
        locationHrs: [{ id: 'HR-1', name: 'Pune HR', email: 'pune.hr@company.com' }],
        admins: [{ id: 'ADM-1', name: 'Admin', email: 'admin@company.com' }],
      },
      'HR-1': {
        employeeId: 'HR-1',
        role: 'HR_ADMIN',
        officeIds: ['OFF-1'],
        manager: null,
        locationHrs: [],
        admins: [{ id: 'ADM-1', name: 'Admin', email: 'admin@company.com' }],
      },
    };

    const provider: any = {
      resolveEmployeeIdentifiers: async (id: string) => [id],
      getEmployeeContactInfo: async (id: string) => ({
        employeeCode: id,
        fullName: id,
        email: `${id.toLowerCase()}@company.com`,
        roleName: empApprovers[id]?.role || 'EMPLOYEE',
      }),
      getHierarchyApprovers: async (id: string) => empApprovers[id] || null,
      setEmployeeLeaveStatus: async () => true,
    };

    const notifStub: any = {
      sendNotification: async (p: any) => notifications.push(p),
    };

    const hLeave = new LeaveService(store.prisma, policyService, compOffService, provider, notifStub);

    // 1. Employee leave -> Respective Manager + ADMIN only (NOT HR)
    const empLeave = await hLeave.applyLeave('EMP-10', {
      leaveType: LeaveType.CASUAL,
      startDate: '2026-12-15',
      endDate: '2026-12-15',
      reason: 'Family event',
    });
    expect(notifications.map((n) => n.recipientId)).toEqual(['mgr1@company.com', 'ADMIN']);
    expect(notifications[0].metadata.targetRole).toBe('MANAGER');
    expect(notifications[0].metadata.targetManagerEmail).toBe('mgr1@company.com');
    expect(notifications[1].recipientType).toBe('ADMIN');
    expect(notifications[1].metadata.targetRole).toBe('ADMIN');
    expect(notifications[1].metadata.targetManagerEmail).toBeUndefined();

    // HR cannot approve an Employee request routed only to Manager + Admin
    await expect(
      hLeave.reviewLeave(empLeave.id, 'HR-1', { status: 'APPROVED' }, { employeeId: 'HR-1', roles: ['HR_ADMIN'] }),
    ).rejects.toThrow(/assigned Manager or an Administrator/i);

    notifications.length = 0;

    // 1b. Employee leave with no assigned Manager -> ADMIN only (NOT HR)
    await hLeave.applyLeave('EMP-UNASSIGNED', {
      leaveType: LeaveType.CASUAL,
      startDate: '2026-12-17',
      endDate: '2026-12-17',
      reason: 'Errand',
    });
    expect(notifications.map((n) => `${n.recipientType}:${n.recipientId}`)).toEqual(['ADMIN:ADMIN']);

    notifications.length = 0;

    // 2. Manager leave -> Location HR + ADMIN (NOT other Managers)
    const mgrLeave = await hLeave.applyLeave('MGR-1', {
      leaveType: LeaveType.CASUAL,
      startDate: '2026-12-16',
      endDate: '2026-12-16',
      reason: 'Doctor appointment',
    });
    expect(notifications.map((n) => n.recipientId)).toEqual(['pune.hr@company.com', 'ADMIN']);

    // Manager cannot approve their own or another Manager's request
    await expect(
      hLeave.reviewLeave(mgrLeave.id, 'MGR-1', { status: 'APPROVED' }, { employeeId: 'MGR-1', roles: ['MANAGER'] }),
    ).rejects.toThrow(/cannot approve or reject your own/i);
    await expect(
      hLeave.reviewLeave(mgrLeave.id, 'MGR-2', { status: 'APPROVED' }, { employeeId: 'MGR-2', roles: ['MANAGER'] }),
    ).rejects.toThrow(/Location HR or an Administrator/i);

    notifications.length = 0;

    // 3. HR leave -> ADMIN only (HR cannot approve HR leave)
    const hrLeave = await hLeave.applyLeave('HR-1', {
      leaveType: LeaveType.CASUAL,
      startDate: '2026-12-18',
      endDate: '2026-12-18',
      reason: 'Personal errand',
    });
    expect(notifications.map((n) => `${n.recipientType}:${n.recipientId}`)).toEqual(['ADMIN:ADMIN']);

    await expect(
      hLeave.reviewLeave(hrLeave.id, 'HR-2', { status: 'APPROVED' }, { employeeId: 'HR-2', roles: ['HR_ADMIN'] }),
    ).rejects.toThrow(/Requests submitted by HR can only be approved or rejected by an Administrator/i);

    const approvedByAdmin = await hLeave.reviewLeave(
      hrLeave.id,
      'ADM-1',
      { status: 'APPROVED' },
      { employeeId: 'ADM-1', roles: ['SUPER_ADMIN'] },
    );
    expect(approvedByAdmin.status).toBe(ApprovalStatus.APPROVED);
  });

  it('resolveApproverRecipient isolates Admin, specific HR, and generic HR targets', () => {
    expect(resolveApproverRecipient('admin@company.com')).toEqual({
      recipientId: 'ADMIN',
      recipientType: 'ADMIN',
      normalizedEmail: 'admin@company.com',
    });
    expect(resolveApproverRecipient('ADMIN')).toEqual({
      recipientId: 'ADMIN',
      recipientType: 'ADMIN',
      normalizedEmail: 'admin',
    });
    expect(resolveApproverRecipient('pune.hr@company.com')).toEqual({
      recipientId: 'pune.hr@company.com',
      recipientType: 'INDIVIDUAL',
      normalizedEmail: 'pune.hr@company.com',
    });
    expect(resolveApproverRecipient(undefined)).toEqual({
      recipientId: 'HR',
      recipientType: 'HR',
      normalizedEmail: 'hr@company.com',
    });
  });
});
