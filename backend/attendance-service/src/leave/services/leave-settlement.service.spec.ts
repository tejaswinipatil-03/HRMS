import {
  ApprovalStatus,
  EncashmentFormulaType,
  EncashmentPaymentStatus,
  FinancialYearType,
  LeaveDayType,
  LeaveSettlementPolicyType,
  LeaveType,
  YearEndRunStatus,
  YearEndTransactionType,
} from '@prisma/client';
import { LeaveSettlementController } from '../controllers/leave-settlement.controller';
import { LeaveYearEndScheduler } from '../jobs/leave-year-end.scheduler';
import { CompOffService } from './comp-off.service';
import { LeavePolicyService } from './leave-policy.service';
import { LeaveSettlementService } from './leave-settlement.service';
import { LeaveService } from './leave.service';

function createInMemorySettlementPrisma() {
  const policies = new Map<string, any>();
  const balances = new Map<string, any>();
  const leaves = new Map<string, any>();
  const compOffRequests = new Map<string, any>();
  const compOffCredits = new Map<string, any>();
  const holidays = new Map<string, any>();
  const configs = new Map<string, any>();
  const audits: any[] = [];
  const empRates = new Map<string, any>();
  const runs = new Map<string, any>();
  const transactions = new Map<string, any>();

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
      findMany: async ({ where }: any = {}) =>
        Array.from(policies.values()).filter((p) =>
          where?.isActive !== undefined ? p.isActive === where.isActive : true,
        ),
      findUnique: async ({ where }: any) => policies.get(where.leaveType) ?? null,
      update: async ({ where, data }: any) => {
        const cur = policies.get(where.leaveType);
        const updated = { ...cur, ...data };
        policies.set(where.leaveType, updated);
        return updated;
      },
    },
    publicHoliday: {
      findMany: async () => Array.from(holidays.values()),
    },
    leaveBalance: {
      upsert: async ({ where, create, update }: any) => {
        const { employeeId, year, leaveType } = where.employeeId_year_leaveType;
        const key = `${employeeId}:${year}:${leaveType}`;
        const existing = balances.get(key);
        if (existing) {
          const next = { ...existing };
          if (update?.allocatedDays !== undefined) next.allocatedDays = update.allocatedDays;
          if (update?.carriedForwardDays !== undefined) next.carriedForwardDays = update.carriedForwardDays;
          if (update?.newlyAllocatedDays !== undefined) next.newlyAllocatedDays = update.newlyAllocatedDays;
          balances.set(key, next);
          return next;
        }
        const created = { id: nextId('bal'), carriedForwardDays: 0, ...create };
        balances.set(key, created);
        return created;
      },
      create: async ({ data }: any) => {
        const key = `${data.employeeId}:${data.year}:${data.leaveType}`;
        const row = { id: nextId('bal'), carriedForwardDays: 0, ...data };
        balances.set(key, row);
        return row;
      },
      findMany: async ({ where }: any = {}) =>
        Array.from(balances.values()).filter((b) => {
          if (where?.employeeId && !matchesIn(b.employeeId, where.employeeId)) return false;
          if (where?.year !== undefined && b.year !== where.year) return false;
          return true;
        }),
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
        const next = { ...cur, ...data };
        if (data.pendingDays?.increment !== undefined) {
          next.pendingDays = cur.pendingDays + data.pendingDays.increment;
        }
        balances.set(key, next);
        return next;
      },
    },
    leaveRequest: {
      count: async () => leaves.size,
      create: async ({ data }: any) => {
        const row = { createdAt: new Date(), updatedAt: new Date(), ...data };
        leaves.set(row.id, row);
        return row;
      },
      findUnique: async ({ where }: any) => leaves.get(where.id) ?? null,
      findMany: async ({ where }: any = {}) =>
        Array.from(leaves.values()).filter((l) => {
          if (where?.employeeId && !matchesIn(l.employeeId, where.employeeId)) return false;
          if (where?.leaveType && l.leaveType !== where.leaveType) return false;
          if (where?.status && !matchesIn(l.status, where.status)) return false;
          if (where?.startDate?.lte && l.startDate > where.startDate.lte) return false;
          if (where?.endDate?.gte && l.endDate < where.endDate.gte) return false;
          return true;
        }),
      update: async ({ where, data }: any) => {
        const cur = leaves.get(where.id);
        const next = { ...cur, ...data };
        leaves.set(where.id, next);
        return next;
      },
    },
    compOffGrantRequest: {
      findMany: async () => Array.from(compOffRequests.values()),
    },
    compOffCredit: {
      findMany: async () => Array.from(compOffCredits.values()),
    },
    leaveYearConfig: {
      findUnique: async ({ where }: any) => configs.get(where.companyId) ?? null,
      findMany: async () => Array.from(configs.values()),
      upsert: async ({ where, create, update }: any) => {
        const existing = configs.get(where.companyId);
        const row = existing
          ? { ...existing, ...update, updatedAt: new Date() }
          : { id: nextId('cfg'), createdAt: new Date(), updatedAt: new Date(), ...create };
        configs.set(where.companyId, row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const cur = configs.get(where.companyId);
        const next = { ...cur, ...data, updatedAt: new Date() };
        configs.set(where.companyId, next);
        return next;
      },
    },
    employeeEncashmentRate: {
      findMany: async ({ where }: any = {}) =>
        Array.from(empRates.values()).filter((r) =>
          where?.companyId ? r.companyId === where.companyId : true,
        ),
      upsert: async ({ where, create, update }: any) => {
        const { companyId, employeeId } = where.companyId_employeeId;
        const key = `${companyId}:${employeeId}`;
        const existing = empRates.get(key);
        const row = existing
          ? { ...existing, ...update, updatedAt: new Date() }
          : { id: nextId('rate'), createdAt: new Date(), updatedAt: new Date(), ...create };
        empRates.set(key, row);
        return row;
      },
    },
    leaveYearConfigAudit: {
      create: async ({ data }: any) => {
        const row = { id: nextId('aud'), createdAt: new Date(), ...data };
        audits.unshift(row);
        return row;
      },
      findMany: async ({ where }: any = {}) =>
        audits.filter((a) => (where?.companyId ? a.companyId === where.companyId : true)),
    },
    leaveYearEndRun: {
      findUnique: async ({ where }: any) => {
        const { companyId, leaveYearKey } = where.companyId_leaveYearKey;
        return runs.get(`${companyId}:${leaveYearKey}`) ?? null;
      },
      findMany: async ({ where }: any = {}) =>
        Array.from(runs.values()).filter((r) =>
          where?.companyId ? r.companyId === where.companyId : true,
        ),
      create: async ({ data }: any) => {
        const key = `${data.companyId}:${data.leaveYearKey}`;
        const row = {
          id: nextId('run'),
          processedEntries: 0,
          skippedEntries: 0,
          failedEntries: 0,
          totalLapsedDays: 0,
          totalCarriedForwardDays: 0,
          totalEncashedDays: 0,
          totalEncashmentAmount: 0,
          startedAt: new Date(),
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        runs.set(key, row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const entry = Array.from(runs.entries()).find(([, v]) => v.id === where.id);
        if (!entry) throw new Error('Run not found');
        const [key, cur] = entry;
        const next = { ...cur, ...data, updatedAt: new Date() };
        runs.set(key, next);
        return next;
      },
    },
    leaveYearEndTransaction: {
      findUnique: async ({ where }: any) => {
        if (where.id) {
          return Array.from(transactions.values()).find((t) => t.id === where.id) ?? null;
        }
        const { companyId, leaveYearKey, employeeId, leaveType } =
          where.companyId_leaveYearKey_employeeId_leaveType;
        return transactions.get(`${companyId}:${leaveYearKey}:${employeeId}:${leaveType}`) ?? null;
      },
      findMany: async ({ where }: any = {}) =>
        Array.from(transactions.values()).filter((t) => {
          if (where?.runId && t.runId !== where.runId) return false;
          if (where?.companyId && t.companyId !== where.companyId) return false;
          if (where?.leaveYearKey && t.leaveYearKey !== where.leaveYearKey) return false;
          if (where?.employeeId && t.employeeId !== where.employeeId) return false;
          if (where?.transactionType && t.transactionType !== where.transactionType) return false;
          return true;
        }),
      upsert: async ({ where, create, update }: any) => {
        const { companyId, leaveYearKey, employeeId, leaveType } =
          where.companyId_leaveYearKey_employeeId_leaveType;
        const key = `${companyId}:${leaveYearKey}:${employeeId}:${leaveType}`;
        const existing = transactions.get(key);
        const row = existing
          ? { ...existing, ...update, updatedAt: new Date() }
          : { id: nextId('tx'), processedAt: new Date(), createdAt: new Date(), updatedAt: new Date(), ...create };
        transactions.set(key, row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const entry = Array.from(transactions.entries()).find(([, v]) => v.id === where.id);
        if (!entry) throw new Error('Transaction not found');
        const [key, cur] = entry;
        const next = { ...cur, ...data, updatedAt: new Date() };
        transactions.set(key, next);
        return next;
      },
    },
  };

  return { prisma, balances, configs, audits, runs, transactions };
}

describe('LeaveYear & LeaveSettlementService', () => {
  let store: ReturnType<typeof createInMemorySettlementPrisma>;
  let policyService: LeavePolicyService;
  let settlementService: LeaveSettlementService;
  let leaveService: LeaveService;
  let compOffService: CompOffService;
  let mockEmployees: any[];

  beforeEach(async () => {
    store = createInMemorySettlementPrisma();
    mockEmployees = [
      {
        employeeCode: 'EMP-001',
        fullName: 'Aarav Sharma',
        employmentStatus: 'ACTIVE',
        dateOfJoining: '2025-01-10',
      },
      {
        employeeCode: 'EMP-002',
        fullName: 'Neha Patel',
        employmentStatus: 'ACTIVE',
        dateOfJoining: '2026-06-15',
      },
    ];

    const employeeProvider: any = {
      isAssignedToOffice: async () => true,
      resolveEmployeeIdentifiers: async (id: string) => [id],
      getEmployeeContactInfo: async (id: string) => {
        const found = mockEmployees.find((e) => e.employeeCode === id);
        return {
          id,
          employeeCode: id,
          fullName: found?.fullName || id,
          email: `${id.toLowerCase()}@company.com`,
        };
      },
      listEmployeesForSettlement: async () => mockEmployees,
      setEmployeeLeaveStatus: async () => true,
    };

    const notificationClient: any = { sendNotification: async () => {} };

    policyService = new LeavePolicyService(store.prisma);
    await policyService.ensureDefaultPolicies();

    compOffService = new CompOffService(
      store.prisma,
      policyService,
      employeeProvider,
      notificationClient,
    );

    settlementService = new LeaveSettlementService(
      store.prisma,
      policyService,
      employeeProvider,
    );

    leaveService = new LeaveService(
      store.prisma,
      policyService,
      compOffService,
      employeeProvider,
      notificationClient,
      settlementService,
    );
  });

  it('enforces strict ADMIN-only access on all LeaveSettlementController endpoints (blocks HR_ADMIN, MANAGER, EMPLOYEE)', async () => {
    const controller = new LeaveSettlementController(settlementService);
    const hrAuth = { employeeId: 'HR-1', userId: 'u-hr', roles: ['HR_ADMIN'], isDevAuth: false };
    const mgrAuth = { employeeId: 'MGR-1', userId: 'u-mgr', roles: ['MANAGER'], isDevAuth: false };
    const empAuth = { employeeId: 'EMP-1', userId: 'u-emp', roles: ['EMPLOYEE'], isDevAuth: false };
    const adminAuth = { employeeId: 'ADM-1', userId: 'u-adm', roles: ['SUPER_ADMIN'], isDevAuth: false };

    for (const nonAdmin of [hrAuth, mgrAuth, empAuth]) {
      await expect(controller.getConfig(nonAdmin, 'DEFAULT')).rejects.toThrow(/Only Administrators/);
      await expect(
        controller.upsertConfig(nonAdmin, {
          financialYearType: FinancialYearType.APRIL_MARCH,
        }),
      ).rejects.toThrow(/Only Administrators/);
      await expect(controller.previewYearEnd(nonAdmin, 'DEFAULT')).rejects.toThrow(/Only Administrators/);
      await expect(controller.runYearEnd(nonAdmin, { companyId: 'DEFAULT' })).rejects.toThrow(
        /Only Administrators/,
      );
      await expect(controller.listRuns(nonAdmin, 'DEFAULT')).rejects.toThrow(/Only Administrators/);
      await expect(controller.listTransactions(nonAdmin, 'DEFAULT')).rejects.toThrow(/Only Administrators/);
      await expect(controller.listAuditLogs(nonAdmin, 'DEFAULT')).rejects.toThrow(/Only Administrators/);
      await expect(
        controller.updateEncashmentPayment(nonAdmin, 'tx-1', {
          paymentStatus: EncashmentPaymentStatus.PAID,
        }),
      ).rejects.toThrow(/Only Administrators/);
    }

    const cfg = await controller.getConfig(adminAuth, 'DEFAULT');
    expect(cfg.companyId).toBe('DEFAULT');
    expect(cfg.settlementPolicy).toBe(LeaveSettlementPolicyType.RESET_LAPSE);
  });

  it('updates existing company configurations independently without allowing new company creation or renaming', async () => {
    const now = new Date('2026-06-15T10:00:00.000Z');

    // Reject creating a brand new company via Leave Year config endpoint
    await expect(
      settlementService.upsertConfig(
        {
          companyId: 'UNREGISTERED_COMPANY',
          startMonth: 4,
          startDay: 1,
          endMonth: 3,
          endDay: 31,
        },
        { userId: 'ADM-1', name: 'Super Admin' },
        now,
      ),
    ).rejects.toThrow(/Creating new companies is not permitted/i);

    // Pre-existing organizations in DB
    for (const org of [
      { companyId: 'COMPANY_A', companyName: 'Company A' },
      { companyId: 'COMPANY_B', companyName: 'Company B' },
      { companyId: 'COMPANY_C', companyName: 'Company C' },
    ]) {
      await store.prisma.leaveYearConfig.upsert({
        where: { companyId: org.companyId },
        update: {},
        create: {
          companyId: org.companyId,
          companyName: org.companyName,
          financialYearType: FinancialYearType.JANUARY_DECEMBER,
          startMonth: 1,
          startDay: 1,
          endMonth: 12,
          endDay: 31,
          activePeriodStart: new Date('2026-01-01T00:00:00.000Z'),
          activePeriodEnd: new Date('2026-12-31T00:00:00.000Z'),
          activeLeaveYear: 2026,
          timezone: 'Asia/Kolkata',
          settlementPolicy: LeaveSettlementPolicyType.RESET_LAPSE,
        },
      });
    }

    const compA = await settlementService.upsertConfig(
      {
        companyId: 'COMPANY_A',
        financialYearType: FinancialYearType.APRIL_MARCH,
        referenceYear: 2026,
        settlementPolicy: LeaveSettlementPolicyType.CARRY_FORWARD,
        changeReason: 'Update Company A FY',
      },
      { userId: 'ADM-1', name: 'Super Admin' },
      now,
    );
    expect(compA.companyName).toBe('Company A');
    expect(compA.leaveYearStartDate).toBe('2026-04-01');
    expect(compA.leaveYearEndDate).toBe('2027-03-31');
    expect(compA.currentLeaveYear).toBe(2026);
    expect(compA.nextLeaveYear).toBe(2027);
    expect(compA.nextLeaveYearStartDate).toBe('2027-04-01');
    expect(compA.nextLeaveYearEndDate).toBe('2028-03-31');

    const compB = await settlementService.upsertConfig(
      {
        companyId: 'COMPANY_B',
        financialYearType: FinancialYearType.JANUARY_DECEMBER,
        referenceYear: 2026,
        settlementPolicy: LeaveSettlementPolicyType.RESET_LAPSE,
      },
      { userId: 'ADM-1', name: 'Super Admin' },
      now,
    );
    expect(compB.companyName).toBe('Company B');
    expect(compB.leaveYearStartDate).toBe('2026-01-01');
    expect(compB.leaveYearEndDate).toBe('2026-12-31');

    const compC = await settlementService.upsertConfig(
      {
        companyId: 'COMPANY_C',
        financialYearType: FinancialYearType.CUSTOM,
        customStartDate: '2026-07-01',
        customEndDate: '2027-06-30',
        settlementPolicy: LeaveSettlementPolicyType.ENCASHMENT,
        encashmentFormulaType: EncashmentFormulaType.FIXED_DAILY_RATE,
        encashmentDailyRate: 1500,
        encashmentCurrency: 'INR',
      },
      { userId: 'ADM-1', name: 'Super Admin' },
      now,
    );
    expect(compC.companyName).toBe('Company C');
    expect(compC.leaveYearStartDate).toBe('2026-07-01');
    expect(compC.leaveYearEndDate).toBe('2027-06-30');
    expect(compC.nextLeaveYearStartDate).toBe('2027-07-01');
    expect(compC.nextLeaveYearEndDate).toBe('2028-06-30');

    // Audit log recorded
    const auditsA = await settlementService.getAuditLogs('COMPANY_A');
    expect(auditsA.length).toBe(1);
    expect(auditsA[0].action).toBe('UPDATED_CONFIG');
    expect(auditsA[0].reason).toBe('Update Company A FY');
  });

  it('dynamically calculates any custom start/end month & day financial year on existing organization (July 1 - June 30, Sept 1 - Aug 31) and validates invalid dates', async () => {
    const now = new Date('2026-12-10T10:00:00.000Z');

    // July 1, 2026 to June 30, 2027 on existing DEFAULT organization
    const julJun = await settlementService.upsertConfig(
      {
        companyId: 'DEFAULT',
        startMonth: 7,
        startDay: 1,
        endMonth: 6,
        endDay: 30,
        referenceYear: 2026,
        settlementPolicy: LeaveSettlementPolicyType.CARRY_FORWARD,
      },
      { userId: 'ADM-1', name: 'Admin' },
      now,
    );
    expect(julJun.companyName).toBe('Default Organization');
    expect(julJun.currentLeaveYear).toBe(2026);
    expect(julJun.currentLeaveYearLabel).toBe('2026–2027');
    expect(julJun.leaveYearStartDate).toBe('2026-07-01');
    expect(julJun.leaveYearEndDate).toBe('2027-06-30');
    expect(julJun.yearEndProcessingDate).toBe('2027-06-30');
    expect(julJun.nextLeaveYear).toBe(2027);
    expect(julJun.nextLeaveYearLabel).toBe('2027–2028');
    expect(julJun.nextLeaveYearStartDate).toBe('2027-07-01');
    expect(julJun.nextLeaveYearEndDate).toBe('2028-06-30');

    // Verify date resolution across calendar boundary for July-June
    expect(
      await settlementService.resolveLeaveYearForDate(new Date('2027-03-15T00:00:00.000Z'), 'DEFAULT'),
    ).toBe(2026);
    expect(
      await settlementService.resolveLeaveYearForDate(new Date('2027-07-15T00:00:00.000Z'), 'DEFAULT'),
    ).toBe(2027);

    // September 1 to August 31 (auto-detects current year from today=2026-12-10 -> 2026-09-01..2027-08-31)
    const sepAug = await settlementService.upsertConfig(
      {
        companyId: 'DEFAULT',
        startMonth: 9,
        startDay: 1,
        endMonth: 8,
        endDay: 31,
        settlementPolicy: LeaveSettlementPolicyType.RESET_LAPSE,
      },
      { userId: 'ADM-1', name: 'Admin' },
      now,
    );
    expect(sepAug.currentLeaveYearLabel).toBe('2026–2027');
    expect(sepAug.leaveYearStartDate).toBe('2026-09-01');
    expect(sepAug.leaveYearEndDate).toBe('2027-08-31');
    expect(sepAug.nextLeaveYearLabel).toBe('2027–2028');

    // Validation: identical start and end month/day rejected
    await expect(
      settlementService.upsertConfig(
        {
          companyId: 'DEFAULT',
          startMonth: 5,
          startDay: 1,
          endMonth: 5,
          endDay: 1,
        },
        { userId: 'ADM-1', name: 'Admin' },
      ),
    ).rejects.toThrow(/cannot be identical/i);

    // Validation: invalid calendar day (Feb 30) rejected
    await expect(
      settlementService.upsertConfig(
        {
          companyId: 'DEFAULT',
          startMonth: 2,
          startDay: 30,
          endMonth: 1,
          endDay: 31,
        },
        { userId: 'ADM-1', name: 'Admin' },
      ),
    ).rejects.toThrow(/Invalid start day/i);
  });

  it('Policy 1 (Year-End Reset / Lapse): expires unused eligible leaves and creates fresh next-year allocations', async () => {
    await settlementService.upsertConfig(
      {
        companyId: 'DEFAULT',
        financialYearType: FinancialYearType.JANUARY_DECEMBER,
        referenceYear: 2026,
        settlementPolicy: LeaveSettlementPolicyType.RESET_LAPSE,
      },
      { userId: 'ADM-1', name: 'Admin' },
    );

    // EMP-001 has 12 remaining EARNED leaves in 2026
    await store.prisma.leaveBalance.upsert({
      where: {
        employeeId_year_leaveType: {
          employeeId: 'EMP-001',
          year: 2026,
          leaveType: LeaveType.EARNED,
        },
      },
      update: {},
      create: {
        companyId: 'DEFAULT',
        employeeId: 'EMP-001',
        year: 2026,
        leaveType: LeaveType.EARNED,
        allocatedDays: 12,
        usedDays: 0,
        pendingDays: 0,
      },
    });

    const run = await settlementService.executeYearEndSettlement(
      { companyId: 'DEFAULT', allowEarlyClose: false },
      'SCHEDULER',
      undefined,
      new Date('2027-01-01T01:00:00.000Z'),
    );

    expect(run.status).toBe(YearEndRunStatus.COMPLETED);
    expect(run.policyApplied).toBe(LeaveSettlementPolicyType.RESET_LAPSE);

    const txs = await settlementService.getTransactions({
      companyId: 'DEFAULT',
      employeeId: 'EMP-001',
    });
    const earnedTx = txs.find((t) => t.leaveType === LeaveType.EARNED)!;
    expect(earnedTx.transactionType).toBe(YearEndTransactionType.LAPSED);
    expect(earnedTx.lapsedDays).toBe(12);
    expect(earnedTx.carriedForwardDays).toBe(0);
    expect(earnedTx.newlyAllocatedDays).toBe(12);

    // Next year balance starts fresh (12, not 24)
    const nextBalances = await leaveService.getBalances('EMP-001', 2027);
    const earned2027 = nextBalances.balances.find((b) => b.leaveType === LeaveType.EARNED)!;
    expect(earned2027.allocatedDays).toBe(12);
    expect(earned2027.carriedForwardDays).toBe(0);

    // Historical 2026 balance remains untouched
    const histBalances = await leaveService.getBalances('EMP-001', 2026);
    const earned2026 = histBalances.balances.find((b) => b.leaveType === LeaveType.EARNED)!;
    expect(earned2026.allocatedDays).toBe(12);
  });

  it('Policy 2 (Year-End Carry Forward): carries forward eligible balances (8 + 18 = 26), skips ineligible SICK leave, and blocks duplicate runs', async () => {
    // Configure EARNED quota = 18 to match spec example: 8 remaining + 18 new = 26
    await policyService.updatePolicy(LeaveType.EARNED, { annualQuotaDays: 18 });

    await settlementService.upsertConfig(
      {
        companyId: 'DEFAULT',
        financialYearType: FinancialYearType.JANUARY_DECEMBER,
        referenceYear: 2026,
        settlementPolicy: LeaveSettlementPolicyType.CARRY_FORWARD,
      },
      { userId: 'ADM-1', name: 'Admin' },
    );

    // EMP-001 used 10 of 18 EARNED -> 8 remaining; and has 6 SICK remaining (ineligible for carry-forward by default)
    await store.prisma.leaveBalance.create({
      data: {
        companyId: 'DEFAULT',
        employeeId: 'EMP-001',
        year: 2026,
        leaveType: LeaveType.EARNED,
        allocatedDays: 18,
        usedDays: 10,
        pendingDays: 0,
      },
    });

    const run = await settlementService.executeYearEndSettlement(
      { companyId: 'DEFAULT' },
      'ADMIN',
      { userId: 'ADM-1', name: 'Admin' },
      new Date('2027-01-02T01:00:00.000Z'),
    );
    expect(run.status).toBe(YearEndRunStatus.COMPLETED);

    const txs = await settlementService.getTransactions({
      companyId: 'DEFAULT',
      employeeId: 'EMP-001',
    });
    const earnedTx = txs.find((t) => t.leaveType === LeaveType.EARNED)!;
    expect(earnedTx.transactionType).toBe(YearEndTransactionType.CARRIED_FORWARD);
    expect(earnedTx.remainingDays).toBe(8);
    expect(earnedTx.carriedForwardDays).toBe(8);
    expect(earnedTx.newlyAllocatedDays).toBe(18);

    // SICK is ineligible by default -> skipped
    const sickTx = txs.find((t) => t.leaveType === LeaveType.SICK)!;
    expect(sickTx.transactionType).toBe(YearEndTransactionType.SKIPPED_INELIGIBLE);
    expect(sickTx.carriedForwardDays).toBe(0);

    // Next year balance = 8 + 18 = 26 with separate records
    const nextBalances = await leaveService.getBalances('EMP-001', 2027);
    const earned2027 = nextBalances.balances.find((b) => b.leaveType === LeaveType.EARNED)!;
    expect(earned2027.allocatedDays).toBe(26);
    expect(earned2027.newlyAllocatedDays).toBe(18);
    expect(earned2027.carriedForwardDays).toBe(8);
    expect(earned2027.availableDays).toBe(26);

    // Duplicate run for same leaveYearKey is rejected
    await expect(
      settlementService.executeYearEndSettlement(
        { companyId: 'DEFAULT', leaveYearKey: run.leaveYearKey, allowEarlyClose: true },
        'ADMIN',
        { userId: 'ADM-1', name: 'Admin' },
        new Date('2027-01-03T01:00:00.000Z'),
      ),
    ).rejects.toThrow(/already been completed/i);
  });

  it('Policy 3 (Year-End Encashment): validates configurable salary divisor (no hardcoded divisor), records partial failure safely, and retries without duplicates', async () => {
    // Reject ENCASHMENT without formula config
    await expect(
      settlementService.upsertConfig(
        {
          companyId: 'DEFAULT',
          financialYearType: FinancialYearType.JANUARY_DECEMBER,
          referenceYear: 2026,
          settlementPolicy: LeaveSettlementPolicyType.ENCASHMENT,
        },
        { userId: 'ADM-1', name: 'Admin' },
      ),
    ).rejects.toThrow(/encashment calculation method/i);

    // Configure SALARY_DIVISOR with explicit divisor=26 and NO org-wide monthly salary
    await settlementService.upsertConfig(
      {
        companyId: 'DEFAULT',
        financialYearType: FinancialYearType.JANUARY_DECEMBER,
        referenceYear: 2026,
        settlementPolicy: LeaveSettlementPolicyType.ENCASHMENT,
        encashmentFormulaType: EncashmentFormulaType.SALARY_DIVISOR,
        encashmentSalaryDivisor: 26,
        encashmentCurrency: 'INR',
      },
      { userId: 'ADM-1', name: 'Admin' },
    );

    // Configure salary ONLY for EMP-001 (EMP-002 missing salary -> tests partial failure + safe retry)
    await settlementService.upsertEmployeeEncashmentRate(
      { companyId: 'DEFAULT', employeeId: 'EMP-001', monthlySalary: 52000, currency: 'INR' },
      { userId: 'ADM-1' },
    );

    // EMP-001 has 10 EARNED leaves remaining
    await store.prisma.leaveBalance.create({
      data: {
        companyId: 'DEFAULT',
        employeeId: 'EMP-001',
        year: 2026,
        leaveType: LeaveType.EARNED,
        allocatedDays: 12,
        usedDays: 2,
        pendingDays: 0,
      },
    });

    const firstRun = await settlementService.executeYearEndSettlement(
      { companyId: 'DEFAULT' },
      'ADMIN',
      { userId: 'ADM-1', name: 'Admin' },
      new Date('2027-01-02T01:00:00.000Z'),
    );
    // EMP-001 succeeds (52000 / 26 = 2000/day * 10 = 20000), EMP-002 fails due to missing salary
    expect(firstRun.status).toBe(YearEndRunStatus.PARTIAL);
    expect(firstRun.failedEntries).toBeGreaterThan(0);

    const emp1TxsBefore = await settlementService.getTransactions({
      companyId: 'DEFAULT',
      employeeId: 'EMP-001',
    });
    const emp1Earned = emp1TxsBefore.find((t) => t.leaveType === LeaveType.EARNED)!;
    expect(emp1Earned.transactionType).toBe(YearEndTransactionType.ENCASHED);
    expect(emp1Earned.encashedDays).toBe(10);
    expect(emp1Earned.dailyRateUsed).toBe(2000);
    expect(emp1Earned.encashmentAmount).toBe(20000);
    expect(emp1Earned.paymentStatus).toBe(EncashmentPaymentStatus.PENDING);

    // Fix EMP-002 salary and retry same run
    await settlementService.upsertEmployeeEncashmentRate(
      { companyId: 'DEFAULT', employeeId: 'EMP-002', monthlySalary: 26000, currency: 'INR' },
      { userId: 'ADM-1' },
    );

    const retryRun = await settlementService.executeYearEndSettlement(
      { companyId: 'DEFAULT', leaveYearKey: firstRun.leaveYearKey },
      'ADMIN',
      { userId: 'ADM-1', name: 'Admin' },
      new Date('2027-01-02T02:00:00.000Z'),
    );
    expect(retryRun.status).toBe(YearEndRunStatus.COMPLETED);
    expect(retryRun.failedEntries).toBe(0);

    // Verify EMP-001 was NOT duplicated
    const emp1TxsAfter = await settlementService.getTransactions({
      companyId: 'DEFAULT',
      employeeId: 'EMP-001',
    });
    const emp1EarnedAfter = emp1TxsAfter.filter((t) => t.leaveType === LeaveType.EARNED);
    expect(emp1EarnedAfter).toHaveLength(1);
    expect(emp1EarnedAfter[0].encashmentAmount).toBe(20000);

    // Update payment status to PAID
    const paidTx = await settlementService.updateEncashmentPaymentStatus(emp1EarnedAfter[0].id, {
      paymentStatus: EncashmentPaymentStatus.PAID,
      paymentReference: 'PAY-2027-001',
    });
    expect(paidTx.paymentStatus).toBe(EncashmentPaymentStatus.PAID);
    expect(paidTx.paymentReference).toBe('PAY-2027-001');
    expect(paidTx.paidAt).toBeTruthy();
  });

  it('integrates April-March leave year with LeaveService.applyLeave & reviewLeave and runs automated scheduler per company timezone', async () => {
    await settlementService.upsertConfig(
      {
        companyId: 'DEFAULT',
        financialYearType: FinancialYearType.APRIL_MARCH,
        referenceYear: 2026,
        timezone: 'Asia/Kolkata',
        settlementPolicy: LeaveSettlementPolicyType.RESET_LAPSE,
      },
      { userId: 'ADM-1', name: 'Admin' },
    );

    // Applying for leave on 2027-02-16 falls inside FY 2026-2027 (year=2026)
    const req = await leaveService.applyLeave('EMP-001', {
      leaveType: LeaveType.CASUAL,
      dayType: LeaveDayType.FULL_DAY,
      startDate: '2027-02-16',
      endDate: '2027-02-17',
      reason: 'Personal family travel during FY 2026-27',
    });
    expect((req.metadata as any).leaveYear).toBe(2026);

    const bal2026 = await leaveService.getBalances('EMP-001', 2026);
    const casual2026 = bal2026.balances.find((b) => b.leaveType === LeaveType.CASUAL)!;
    expect(casual2026.pendingDays).toBe(2);

    await leaveService.reviewLeave(req.id, 'ADM-1', { status: 'APPROVED' });
    const balAfter = await leaveService.getBalances('EMP-001', 2026);
    expect(balAfter.balances.find((b) => b.leaveType === LeaveType.CASUAL)!.usedDays).toBe(2);

    // Scheduler check before 2027-03-31 -> does nothing
    let registeredJob: any = null;
    const mockRegistry: any = {
      addCronJob: jest.fn((_name: string, job: any) => {
        registeredJob = job;
      }),
    };
    const scheduler = new LeaveYearEndScheduler(settlementService, mockRegistry);
    try {
      const beforeEnd = await scheduler.runDailyYearEndCheck(new Date('2027-03-31T10:00:00.000Z'));
      expect(beforeEnd.processedCompanies).toBe(0);

      // On 2027-04-01 -> FY 2026-2027 has ended -> processes automatically and advances to FY 2027-2028
      const afterEnd = await scheduler.runDailyYearEndCheck(new Date('2027-04-01T01:00:00.000Z'));
      expect(afterEnd.processedCompanies).toBe(1);

      const updatedCfg = await settlementService.getCompanyConfig('DEFAULT', new Date('2027-04-01T01:00:00.000Z'));
      expect(updatedCfg.currentLeaveYear).toBe(2027);
      expect(updatedCfg.leaveYearStartDate).toBe('2027-04-01');
      expect(updatedCfg.leaveYearEndDate).toBe('2028-03-31');
    } finally {
      registeredJob?.stop?.();
    }
  });

  it('keeps carriedForwardDays and newlyAllocatedDays consistent when admin calls adjustBalance after carry-forward', async () => {
    await settlementService.upsertConfig(
      {
        companyId: 'DEFAULT',
        financialYearType: FinancialYearType.JANUARY_DECEMBER,
        referenceYear: 2026,
        settlementPolicy: LeaveSettlementPolicyType.CARRY_FORWARD,
      },
      { userId: 'ADM-1', name: 'Admin' },
    );

    await store.prisma.leaveBalance.create({
      data: {
        employeeId: 'EMP-001',
        year: 2026,
        leaveType: LeaveType.CASUAL,
        allocatedDays: 12,
        newlyAllocatedDays: 12,
        carriedForwardDays: 0,
        usedDays: 4,
        pendingDays: 0,
      },
    });

    await settlementService.executeYearEndSettlement(
      { companyId: 'DEFAULT', leaveYearKey: '2026_2026-01-01_2026-12-31' },
      'ADMIN',
      { userId: 'ADM-1', name: 'Admin' },
      new Date('2027-01-02T01:00:00.000Z'),
    );

    // 8 carried + 12 new CASUAL = 20 allocatedDays
    const updated = await leaveService.adjustBalance({
      employeeId: 'EMP-001',
      year: 2027,
      leaveType: LeaveType.CASUAL,
      allocatedDays: 25,
    });
    expect(updated.allocatedDays).toBe(25);
    expect(updated.carriedForwardDays).toBe(8);
    expect(updated.newlyAllocatedDays).toBe(17);

    // Clamps carriedForwardDays if total quota is lowered below carried-forward balance
    const clamped = await leaveService.adjustBalance({
      employeeId: 'EMP-001',
      year: 2027,
      leaveType: LeaveType.CASUAL,
      allocatedDays: 5,
    });
    expect(clamped.allocatedDays).toBe(5);
    expect(clamped.carriedForwardDays).toBe(5);
    expect(clamped.newlyAllocatedDays).toBe(0);
  });
});
