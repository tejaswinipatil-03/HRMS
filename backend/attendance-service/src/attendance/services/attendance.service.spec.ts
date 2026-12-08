import { AttendanceService } from './attendance.service';
import { WorkingTimeService } from './working-time.service';
import { FakePrismaService } from '../../testing/fake-prisma.testutil';
import { AppException } from '../../common/exceptions/app.exception';
import { ErrorCodes } from '../../common/constants/error-codes';
import {
  AttendanceEventType,
  AttendanceStatus,
  CheckoutReason,
  CheckoutType,
  SyncResultStatus,
} from '../enums';
import { AttendancePolicy } from '../../policy/interfaces/attendance-policy-provider.interface';

const EMPLOYEE_ID = 'EMP-001';
const OFFICE_ID = 'OFFICE-001';

const DEFAULT_POLICY: AttendancePolicy = {
  checkInStartTime: '06:00',
  checkInEndTime: '23:59',
  lateCutoffTime: '10:00',
  lateThresholdMinutes: 0,
  gracePeriodMinutes: 60,
  autoCheckoutEnabled: true,
  autoCheckoutTime: '00:00',
  workingHoursPerDay: 8,
  allowManualCheckoutWhilePaused: false,
  minLocationAccuracyMeters: 50,
};

function buildLocationEvent(clientEventId: string, timestamp: string) {
  const isExit = clientEventId.includes('exit');
  return {
    officeId: OFFICE_ID,
    location: {
      latitude: isExit ? 19.5204 : 18.5204,
      longitude: 73.8567,
      accuracyMeters: 10,
      timestamp,
    },
    clientEventId,
    faceVerificationToken: 'mock-valid-token',
  };
}

function createTestBed(policyOverrides: Partial<AttendancePolicy> = {}) {
  const prisma = new FakePrismaService();
  const geofenceProvider = {
    isInsideOffice: jest.fn().mockImplementation((_officeId: string, lat: number, lon: number) => {
      return Promise.resolve(lat === 18.5204 && lon === 73.8567);
    }),
  };
  const employeeProvider = { isAssignedToOffice: jest.fn().mockResolvedValue(true) };
  const policyProvider = {
    getPolicy: jest.fn().mockResolvedValue({ ...DEFAULT_POLICY, ...policyOverrides }),
  };
  const faceAiProvider = {
    validateVerificationToken: jest.fn().mockResolvedValue({ valid: true, employeeId: EMPLOYEE_ID }),
  };
  const notificationClient = {
    sendNotification: jest.fn().mockResolvedValue(true),
  };

  const service = new AttendanceService(
    prisma as any,
    new WorkingTimeService(),
    geofenceProvider as any,
    employeeProvider as any,
    policyProvider as any,
    faceAiProvider as any,
    notificationClient as any,
  );

  return { service, prisma, geofenceProvider, employeeProvider, policyProvider, faceAiProvider, notificationClient };
}

describe('AttendanceService', () => {
  describe('check-in', () => {
    it('creates a WORKING session', async () => {
      const { service } = createTestBed();
      const result = await service.checkIn(
        EMPLOYEE_ID,
        buildLocationEvent('ci-1', '2026-09-22T09:30:00Z'),
        new Date('2026-09-22T09:30:00Z'),
      );

      expect(result.idempotentReplay).toBe(false);
      expect(result.session.status).toBe(AttendanceStatus.WORKING);
      expect(result.session.employeeId).toBe(EMPLOYEE_ID);
      // Default policy: window 07:00-10:00, 15-min late threshold from
      // window start (07:15 cutoff) — 09:30 is within the window but past
      // the late threshold, so LATE is the correct classification here.
      expect(result.session.checkInStatus).toBe('LATE');
    });

    it('rejects a duplicate check-in while already active', async () => {
      const { service } = createTestBed();
      await service.checkIn(EMPLOYEE_ID, buildLocationEvent('ci-1', '2026-09-22T09:30:00Z'));

      await expect(
        service.checkIn(EMPLOYEE_ID, buildLocationEvent('ci-2', '2026-09-22T09:31:00Z')),
      ).rejects.toMatchObject({
        response: { code: ErrorCodes.ATTENDANCE_ALREADY_ACTIVE },
      });
    });

    it('is idempotent when the same clientEventId is submitted twice', async () => {
      const { service, prisma } = createTestBed();
      const first = await service.checkIn(
        EMPLOYEE_ID,
        buildLocationEvent('ci-same', '2026-09-22T09:30:00Z'),
      );
      const second = await service.checkIn(
        EMPLOYEE_ID,
        buildLocationEvent('ci-same', '2026-09-22T09:30:00Z'),
      );

      expect(first.idempotentReplay).toBe(false);
      expect(second.idempotentReplay).toBe(true);
      expect(second.session.id).toBe(first.session.id);
      expect(prisma.events.filter((e) => e.clientEventId === 'ci-same')).toHaveLength(1);
      expect(prisma.sessions).toHaveLength(1);
    });

    it('rejects reusing a clientEventId for a different event type', async () => {
      const { service } = createTestBed();
      await service.checkIn(EMPLOYEE_ID, buildLocationEvent('reused-id', '2026-09-22T09:30:00Z'));
      await service.checkOut(EMPLOYEE_ID, { clientEventId: 'checkout-1' }, new Date('2026-09-22T17:00:00Z'));

      await expect(
        service.geofenceExit(EMPLOYEE_ID, buildLocationEvent('reused-id', '2026-09-22T10:00:00Z')),
      ).rejects.toMatchObject({ response: { code: ErrorCodes.DUPLICATE_CLIENT_EVENT_ID } });
    });

    it('rejects an employee not assigned to the office', async () => {
      const { service, employeeProvider } = createTestBed();
      employeeProvider.isAssignedToOffice.mockResolvedValueOnce(false);

      await expect(
        service.checkIn(EMPLOYEE_ID, buildLocationEvent('ci-1', '2026-09-22T09:30:00Z')),
      ).rejects.toMatchObject({ response: { code: ErrorCodes.EMPLOYEE_NOT_ASSIGNED_TO_OFFICE } });
    });

    it('rejects check-in outside the geofence', async () => {
      const { service, geofenceProvider } = createTestBed();
      geofenceProvider.isInsideOffice.mockResolvedValueOnce(false);

      await expect(
        service.checkIn(EMPLOYEE_ID, buildLocationEvent('ci-1', '2026-09-22T09:30:00Z')),
      ).rejects.toMatchObject({ response: { code: ErrorCodes.OUTSIDE_GEOFENCE } });
    });

    it('allows a re-check-in on the same date after a completed session', async () => {
      const { service } = createTestBed();
      await service.checkIn(
        EMPLOYEE_ID,
        buildLocationEvent('ci-1', '2026-09-22T09:30:00Z'),
        new Date('2026-09-22T09:30:00Z'),
      );
      await service.checkOut(
        EMPLOYEE_ID,
        { clientEventId: 'co-1' },
        new Date('2026-09-22T17:00:00Z'),
      );

      const secondCheckIn = await service.checkIn(
        EMPLOYEE_ID,
        buildLocationEvent('ci-2', '2026-09-22T17:30:00Z'),
        new Date('2026-09-22T17:30:00Z'),
      );
      expect(secondCheckIn.session.status).toBe(AttendanceStatus.WORKING);
      expect(secondCheckIn.session.id).toBeDefined();
    });
  });

  describe('check-out', () => {
    it('rejects checkout with no active session', async () => {
      const { service } = createTestBed();
      await expect(
        service.checkOut(EMPLOYEE_ID, { clientEventId: 'co-1' }),
      ).rejects.toMatchObject({ response: { code: ErrorCodes.NO_ACTIVE_SESSION } });
    });

    it('computes working duration and closes the session', async () => {
      const { service } = createTestBed();
      await service.checkIn(
        EMPLOYEE_ID,
        buildLocationEvent('ci-1', '2026-09-22T09:30:00Z'),
        new Date('2026-09-22T09:30:00Z'),
      );
      const result = await service.checkOut(
        EMPLOYEE_ID,
        { clientEventId: 'co-1' },
        new Date('2026-09-22T17:30:00Z'),
      );

      expect(result.session.status).toBe(AttendanceStatus.CHECKED_OUT);
      expect(result.session.checkoutType).toBe(CheckoutType.MANUAL);
      expect(result.session.checkoutReason).toBe(CheckoutReason.USER_CHECKOUT);
      expect(result.session.totalWorkingSeconds).toBe(8 * 3600);
    });

    it('rejects manual checkout while PAUSED by default policy', async () => {
      const { service } = createTestBed();
      await service.checkIn(
        EMPLOYEE_ID,
        buildLocationEvent('ci-1', '2026-09-22T09:30:00Z'),
        new Date('2026-09-22T09:30:00Z'),
      );
      await service.geofenceExit(
        EMPLOYEE_ID,
        buildLocationEvent('exit-1', '2026-09-22T12:00:00Z'),
        new Date('2026-09-22T12:00:00Z'),
      );

      await expect(
        service.checkOut(EMPLOYEE_ID, { clientEventId: 'co-1' }, new Date('2026-09-22T12:30:00Z')),
      ).rejects.toMatchObject({ response: { code: ErrorCodes.CHECKOUT_WHILE_PAUSED_NOT_ALLOWED } });
    });
  });

  describe('geofence exit / return', () => {
    it('pauses on exit and sets a grace deadline from policy', async () => {
      const { service } = createTestBed({ gracePeriodMinutes: 60 });
      await service.checkIn(
        EMPLOYEE_ID,
        buildLocationEvent('ci-1', '2026-09-22T09:30:00Z'),
        new Date('2026-09-22T09:30:00Z'),
      );
      const result = await service.geofenceExit(
        EMPLOYEE_ID,
        buildLocationEvent('exit-1', '2026-09-22T12:00:00Z'),
        new Date('2026-09-22T12:00:00Z'),
      );

      expect(result.session.status).toBe(AttendanceStatus.PAUSED);
      expect(result.session.currentGraceDeadline?.toISOString()).toBe('2026-09-22T13:00:00.000Z');
    });

    it('rejects geofence-exit if the location still reports inside', async () => {
      const { service, geofenceProvider } = createTestBed();
      await service.checkIn(EMPLOYEE_ID, buildLocationEvent('ci-1', '2026-09-22T09:30:00Z'));
      geofenceProvider.isInsideOffice.mockResolvedValueOnce(true);

      await expect(
        service.geofenceExit(EMPLOYEE_ID, buildLocationEvent('exit-1', '2026-09-22T12:00:00Z')),
      ).rejects.toMatchObject({ response: { code: ErrorCodes.STILL_INSIDE_GEOFENCE } });
    });

    it('resumes WORKING on return and closes the pause with a duration', async () => {
      const { service } = createTestBed();
      await service.checkIn(
        EMPLOYEE_ID,
        buildLocationEvent('ci-1', '2026-09-22T09:30:00Z'),
        new Date('2026-09-22T09:30:00Z'),
      );
      await service.geofenceExit(
        EMPLOYEE_ID,
        buildLocationEvent('exit-1', '2026-09-22T12:00:00Z'),
        new Date('2026-09-22T12:00:00Z'),
      );
      const result = await service.geofenceReturn(
        EMPLOYEE_ID,
        buildLocationEvent('return-1', '2026-09-22T12:20:00Z'),
        new Date('2026-09-22T12:20:00Z'),
      );

      expect(result.session.status).toBe(AttendanceStatus.WORKING);
      expect(result.session.currentPauseStartedAt).toBeNull();
      expect(result.session.currentGraceDeadline).toBeNull();
    });

    it('rejects geofence-return if not actually back inside', async () => {
      const { service, geofenceProvider } = createTestBed();
      await service.checkIn(EMPLOYEE_ID, buildLocationEvent('ci-1', '2026-09-22T09:30:00Z'));
      await service.geofenceExit(EMPLOYEE_ID, buildLocationEvent('exit-1', '2026-09-22T12:00:00Z'));
      geofenceProvider.isInsideOffice.mockResolvedValueOnce(false);

      await expect(
        service.geofenceReturn(EMPLOYEE_ID, buildLocationEvent('return-1', '2026-09-22T12:20:00Z')),
      ).rejects.toMatchObject({ response: { code: ErrorCodes.OUTSIDE_GEOFENCE } });
    });
  });

  describe('auto-checkout sweep', () => {
    it('closes a session whose grace period has expired', async () => {
      const { service } = createTestBed();
      await service.checkIn(
        EMPLOYEE_ID,
        buildLocationEvent('ci-1', '2026-09-22T09:30:00Z'),
        new Date('2026-09-22T09:30:00Z'),
      );
      await service.geofenceExit(
        EMPLOYEE_ID,
        buildLocationEvent('exit-1', '2026-09-22T14:00:00Z'),
        new Date('2026-09-22T14:00:00Z'),
      );

      const { processed } = await service.runAutoCheckoutSweep(100, new Date('2026-09-22T15:00:00Z'));
      expect(processed).toBe(1);

      const today = await service.getToday(EMPLOYEE_ID, new Date('2026-09-22T16:00:00Z'));
      const session = today.sessions[0];
      expect(session.status).toBe(AttendanceStatus.CHECKED_OUT);
      expect(session.checkoutType).toBe(CheckoutType.AUTO);
      expect(session.checkoutReason).toBe(CheckoutReason.GEOFENCE_TIMEOUT);
    });

    it('is a no-op when run twice (safe under duplicate scheduler runs)', async () => {
      const { service } = createTestBed();
      await service.checkIn(EMPLOYEE_ID, buildLocationEvent('ci-1', '2026-09-22T09:30:00Z'), new Date('2026-09-22T09:30:00Z'));
      await service.geofenceExit(EMPLOYEE_ID, buildLocationEvent('exit-1', '2026-09-22T14:00:00Z'), new Date('2026-09-22T14:00:00Z'));

      const first = await service.runAutoCheckoutSweep(100, new Date('2026-09-22T15:00:00Z'));
      const second = await service.runAutoCheckoutSweep(100, new Date('2026-09-22T15:05:00Z'));

      expect(first.processed).toBe(1);
      expect(second.processed).toBe(0);
      expect(second.skipped).toBe(0); // session is no longer PAUSED, so it's not even picked up
    });

    it('does nothing when auto-checkout is disabled by policy', async () => {
      const { service } = createTestBed({ autoCheckoutEnabled: false });
      await service.checkIn(EMPLOYEE_ID, buildLocationEvent('ci-1', '2026-09-22T09:30:00Z'), new Date('2026-09-22T09:30:00Z'));
      await service.geofenceExit(EMPLOYEE_ID, buildLocationEvent('exit-1', '2026-09-22T14:00:00Z'), new Date('2026-09-22T14:00:00Z'));

      const { processed } = await service.runAutoCheckoutSweep(100, new Date('2026-09-22T20:00:00Z'));
      expect(processed).toBe(0);
    });
  });

  describe('offline sync', () => {
    it('processes a batch of offline events and reports PROCESSED / ALREADY_PROCESSED / REJECTED', async () => {
      const { service } = createTestBed();
      // Pre-existing online check-in with the same clientEventId as one
      // of the offline events, to prove ALREADY_PROCESSED works via sync too.
      await service.checkIn(
        EMPLOYEE_ID,
        buildLocationEvent('sync-ci-1', '2026-09-22T09:30:00Z'),
        new Date('2026-09-22T09:30:00Z'),
      );

      const response = await service.sync(EMPLOYEE_ID, {
        events: [
          {
            clientEventId: 'sync-ci-1',
            eventType: AttendanceEventType.CHECK_IN,
            eventTime: '2026-09-22T09:30:00Z',
            officeId: OFFICE_ID,
            location: { latitude: 18.5204, longitude: 73.8567, timestamp: '2026-09-22T09:30:00Z' },
          },
          {
            clientEventId: 'sync-exit-1',
            eventType: AttendanceEventType.GEOFENCE_EXIT,
            eventTime: '2026-09-22T12:00:00Z',
            officeId: OFFICE_ID,
            location: { latitude: 19.5204, longitude: 73.8567, timestamp: '2026-09-22T12:00:00Z' },
          },
          {
            clientEventId: 'sync-bad-checkin',
            eventType: AttendanceEventType.CHECK_IN,
            eventTime: '2026-09-22T13:00:00Z',
            officeId: OFFICE_ID,
            location: { latitude: 18.5204, longitude: 73.8567, timestamp: '2026-09-22T13:00:00Z' },
          },
        ],
      });

      expect(response.results).toEqual([
        { clientEventId: 'sync-ci-1', status: SyncResultStatus.ALREADY_PROCESSED },
        { clientEventId: 'sync-exit-1', status: SyncResultStatus.PROCESSED },
        expect.objectContaining({
          clientEventId: 'sync-bad-checkin',
          status: SyncResultStatus.INVALID_STATE, // already has an active (now PAUSED) session
        }),
      ]);
    });
  });

  describe('acceptance scenario (spec §37)', () => {
    it('reproduces the full E001 timeline end to end', async () => {
      const { service } = createTestBed({ gracePeriodMinutes: 60 });

      await service.checkIn(
        EMPLOYEE_ID,
        buildLocationEvent('e001-checkin', '2026-09-22T09:30:00Z'),
        new Date('2026-09-22T09:30:00Z'),
      );

      const afterExit1 = await service.geofenceExit(
        EMPLOYEE_ID,
        buildLocationEvent('e001-exit-1', '2026-09-22T12:00:00Z'),
        new Date('2026-09-22T12:00:00Z'),
      );
      expect(afterExit1.session.currentGraceDeadline?.toISOString()).toBe('2026-09-22T13:00:00.000Z');

      await service.geofenceReturn(
        EMPLOYEE_ID,
        buildLocationEvent('e001-return-1', '2026-09-22T12:20:00Z'),
        new Date('2026-09-22T12:20:00Z'),
      );

      const afterExit2 = await service.geofenceExit(
        EMPLOYEE_ID,
        buildLocationEvent('e001-exit-2', '2026-09-22T14:00:00Z'),
        new Date('2026-09-22T14:00:00Z'),
      );
      expect(afterExit2.session.currentGraceDeadline?.toISOString()).toBe('2026-09-22T15:00:00.000Z');

      const { processed } = await service.runAutoCheckoutSweep(100, new Date('2026-09-22T15:00:00Z'));
      expect(processed).toBe(1);

      const finalSession = await service.getById(EMPLOYEE_ID, afterExit1.session.id);
      expect(finalSession.status).toBe(AttendanceStatus.CHECKED_OUT);
      expect(finalSession.checkoutType).toBe(CheckoutType.AUTO);
      expect(finalSession.checkoutReason).toBe(CheckoutReason.GEOFENCE_TIMEOUT);
      expect(finalSession.checkInAt.toISOString()).toBe('2026-09-22T09:30:00.000Z');
      expect(finalSession.checkOutAt?.toISOString()).toBe('2026-09-22T15:00:00.000Z');
      // Working periods: 09:30->12:00 (2.5h) and 12:20->14:00 (1h40m).
      // The 12:00-12:20 pause and the 14:00-15:00 auto-checkout pause
      // both correctly count as non-working time.
      expect(finalSession.totalWorkingSeconds).toBe(2.5 * 3600 + 100 * 60);
    });

    it('records the exact event sequence: CHECK_IN, GEOFENCE_EXIT, GEOFENCE_RETURN, GEOFENCE_EXIT, AUTO_CHECKOUT', async () => {
      const { service, prisma } = createTestBed({ gracePeriodMinutes: 60 });

      await service.checkIn(EMPLOYEE_ID, buildLocationEvent('e2-checkin', '2026-09-22T09:30:00Z'), new Date('2026-09-22T09:30:00Z'));
      await service.geofenceExit(EMPLOYEE_ID, buildLocationEvent('e2-exit-1', '2026-09-22T12:00:00Z'), new Date('2026-09-22T12:00:00Z'));
      await service.geofenceReturn(EMPLOYEE_ID, buildLocationEvent('e2-return-1', '2026-09-22T12:20:00Z'), new Date('2026-09-22T12:20:00Z'));
      await service.geofenceExit(EMPLOYEE_ID, buildLocationEvent('e2-exit-2', '2026-09-22T14:00:00Z'), new Date('2026-09-22T14:00:00Z'));
      await service.runAutoCheckoutSweep(100, new Date('2026-09-22T15:00:00Z'));

      const eventTypes = prisma.events
        .sort((a: any, b: any) => a.eventTime.getTime() - b.eventTime.getTime())
        .map((e: any) => e.eventType);

      expect(eventTypes).toEqual([
        AttendanceEventType.CHECK_IN,
        AttendanceEventType.GEOFENCE_EXIT,
        AttendanceEventType.GEOFENCE_RETURN,
        AttendanceEventType.GEOFENCE_EXIT,
        AttendanceEventType.AUTO_CHECKOUT,
      ]);
    });
  });

  describe('getById', () => {
    it('returns SESSION_NOT_FOUND for another employee’s session', async () => {
      const { service } = createTestBed();
      const { session } = await service.checkIn(
        EMPLOYEE_ID,
        buildLocationEvent('ci-1', '2026-09-22T09:30:00Z'),
      );

      await expect(service.getById('SOMEONE-ELSE', session.id)).rejects.toThrow(AppException);
    });
  });

  describe('10 AM late policy and 12 AM midnight auto-checkout', () => {
    it('marks check-in before or at 10:00 AM as ON_TIME', async () => {
      const { service } = createTestBed();
      // 09:30 AM IST is 04:00 UTC
      const result = await service.checkIn(
        EMPLOYEE_ID,
        buildLocationEvent('ci-ontime', '2026-10-09T04:00:00Z'),
        new Date('2026-10-09T04:00:00Z'),
      );
      expect(result.session.checkInStatus).toBe('ON_TIME');
    });

    it('marks check-in after 10:00 AM as LATE', async () => {
      const { service } = createTestBed();
      // 10:15 AM IST is 04:45 UTC
      const result = await service.checkIn(
        'EMP-002',
        buildLocationEvent('ci-late', '2026-10-09T04:45:00Z'),
        new Date('2026-10-09T04:45:00Z'),
      );
      expect(result.session.checkInStatus).toBe('LATE');
    });

    it('auto-checks out active working session at 12:00 AM (midnight)', async () => {
      const { service, prisma } = createTestBed();
      // Check in at 10:00 AM IST on Oct 9 (04:30 UTC)
      await service.checkIn(
        'EMP-003',
        buildLocationEvent('ci-midnight', '2026-10-09T04:30:00Z'),
        new Date('2026-10-09T04:30:00Z'),
      );

      // Now it is 12:05 AM IST on Oct 10 (18:35 UTC on Oct 9)
      const sweepTime = new Date('2026-10-09T18:35:00Z');
      const { processed } = await service.runAutoCheckoutSweep(100, sweepTime);
      expect(processed).toBe(1);

      const session: any = prisma.sessions.find((s: any) => s.employeeId === 'EMP-003')!;
      expect(session).toBeDefined();
      expect(session.status).toBe(AttendanceStatus.CHECKED_OUT);
      expect(session.checkoutType).toBe(CheckoutType.AUTO);
      expect(session.checkoutReason).toBe(CheckoutReason.SYSTEM_ACTION);
      // Midnight cutoff is 18:30:00 UTC (12:00 AM IST)
      expect(session.checkOutAt.toISOString()).toBe('2026-10-09T18:30:00.000Z');
    });

    it('preserves special condition extra time across multiple sessions and geofence exit', async () => {
      const { service, prisma } = createTestBed();
      const empId = 'EMP-004';

      // 1. Session 1: 08:00 to 10:00 (checked in then checked out -> 7200s)
      await service.checkIn(empId, buildLocationEvent('s1-ci', '2026-10-09T02:30:00Z'), new Date('2026-10-09T02:30:00Z'));
      await service.checkOut(empId, { clientEventId: 's1-co', location: buildLocationEvent('s1-co', '2026-10-09T04:30:00Z').location }, new Date('2026-10-09T04:30:00Z'));

      // 2. Session 2: 11:00 (checked in again)
      await service.checkIn(empId, buildLocationEvent('s2-ci', '2026-10-09T05:30:00Z'), new Date('2026-10-09T05:30:00Z'));

      // 3. Add Approved Special Condition Adjustment (+1 hour = 3600s)
      prisma.exceptions.push({
        id: 'exc-101',
        employeeId: empId,
        attendanceDate: new Date('2026-10-09T00:00:00Z'),
        type: 'WORKING_TIME_ADJUSTMENT',
        status: 'APPROVED',
        reason: 'On-field client meeting',
        metadata: { additionalSeconds: 3600 },
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      // 4. Employee exits geofence at 12:00 (1 hour worked in session 2 = 3600s)
      const exitResult = await service.geofenceExit(
        empId,
        buildLocationEvent('s2-exit', '2026-10-09T06:30:00Z'),
        new Date('2026-10-09T06:30:00Z'),
      );

      // Verify geofence exit return contains special condition credit
      expect(exitResult.session.hasSpecialCondition).toBe(true);
      expect(exitResult.session.specialConditionSeconds).toBe(3600);
      expect(exitResult.session.specialConditionReason).toBe('On-field client meeting');

      // 5. Query today attendance
      const today = await service.getToday(empId, new Date('2026-10-09T06:30:00Z'));
      expect(today.hasActiveSession).toBe(true);
      expect(today.totalSpecialConditionSecondsToday).toBe(3600);

      // Active session (Session 2) should have the special condition attached
      const active = today.sessions.find((s) => s.status === 'PAUSED');
      expect(active).toBeDefined();
      expect(active?.hasSpecialCondition).toBe(true);
      expect(active?.specialConditionSeconds).toBe(3600);

      // Total working seconds today = Session 1 (7200) + Session 2 (3600) + Special Condition (3600) = 14400s
      expect(today.totalWorkingSecondsToday).toBe(14400);
    });
  });

  describe('heartbeat & watchdog auto-pause', () => {
    async function sendPeriodicHeartbeats(
      service: AttendanceService,
      startMs: number,
      endMs: number,
    ) {
      for (let ts = startMs + 60_000; ts <= endMs; ts += 60_000) {
        const d = new Date(ts);
        await service.recordHeartbeat(
          EMPLOYEE_ID,
          {
            officeId: OFFICE_ID,
            locationEnabled: true,
            location: { latitude: 18.5204, longitude: 73.8567, accuracyMeters: 10, timestamp: d.toISOString() },
          },
          d,
        );
      }
    }

    it('immediately pauses WORKING session at updatedAt when locationEnabled=false', async () => {
      const { service, notificationClient } = createTestBed();
      const t0 = new Date('2026-12-06T09:00:00Z');
      await service.checkIn(EMPLOYEE_ID, buildLocationEvent('hb-ci-1', t0.toISOString()), t0);

      // Periodic heartbeats up to t = 10 min
      const t10 = new Date('2026-12-06T09:10:00Z');
      await sendPeriodicHeartbeats(service, t0.getTime(), t10.getTime());

      // Location turned off; next heartbeat arrives at t = 10m30s without location
      const t10_30 = new Date('2026-12-06T09:10:30Z');
      const hbOff = await service.recordHeartbeat(
        EMPLOYEE_ID,
        { officeId: OFFICE_ID, locationEnabled: false },
        t10_30,
      );

      expect(hbOff.session?.status).toBe(AttendanceStatus.PAUSED);
      expect(hbOff.session?.totalWorkingSeconds).toBe(600); // Frozen strictly at 10m (600s)
      expect(notificationClient.sendNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          recipientId: EMPLOYEE_ID,
          type: 'GEOFENCE_EXIT_WARNING',
        }),
      );
    });

    it('preserves 10-min pause when location is turned off at 10m and back on at 20m (via watchdog + return)', async () => {
      const { service } = createTestBed();
      const t0 = new Date('2026-12-06T09:00:00Z');
      await service.checkIn(EMPLOYEE_ID, buildLocationEvent('hb-ci-2', t0.toISOString()), t0);

      // Periodic heartbeats up to t = 10 min
      const t10 = new Date('2026-12-06T09:10:00Z');
      await sendPeriodicHeartbeats(service, t0.getTime(), t10.getTime());

      // Normal Android background jitter (90s after last heartbeat) must NOT falsely pause
      const t11_30 = new Date('2026-12-06T09:11:30Z');
      const sweepEarly = await service.runHeartbeatWatchdogSweep(100, t11_30, 180);
      expect(sweepEarly.paused).toBe(0);

      // Watchdog triggers once 180s pass with no heartbeat (e.g. t = 13m05s)
      const t13_05 = new Date('2026-12-06T09:13:05Z');
      const sweep = await service.runHeartbeatWatchdogSweep(100, t13_05, 180);
      expect(sweep.paused).toBe(1);

      // Employee turns location back ON at t = 20m while app is minimized
      const t20 = new Date('2026-12-06T09:20:00Z');
      const hbReturn = await service.recordHeartbeat(
        EMPLOYEE_ID,
        {
          officeId: OFFICE_ID,
          locationEnabled: true,
          location: { latitude: 18.5204, longitude: 73.8567, accuracyMeters: 10, timestamp: t20.toISOString() },
        },
        t20,
      );

      expect(hbReturn.session?.status).toBe(AttendanceStatus.WORKING);
      // Working time MUST be 10m (600s), NOT 20m (1200s)!
      expect(hbReturn.session?.totalWorkingSeconds).toBe(600);
      expect(hbReturn.session?.totalPausedSeconds).toBe(600);
    });

    it('keeps WORKING continuous for 90s-120s background batching delay and pauses only for >180s blackout', async () => {
      const { service } = createTestBed();
      const t0 = new Date('2026-12-06T09:00:00Z');
      await service.checkIn(EMPLOYEE_ID, buildLocationEvent('hb-ci-3', t0.toISOString()), t0);

      const t10 = new Date('2026-12-06T09:10:00Z');
      await sendPeriodicHeartbeats(service, t0.getTime(), t10.getTime());

      // Normal 2-minute background batching delay must NOT insert a false pause
      const t12 = new Date('2026-12-06T09:12:00Z');
      const hbDelayed = await service.recordHeartbeat(
        EMPLOYEE_ID,
        {
          officeId: OFFICE_ID,
          locationEnabled: true,
          location: { latitude: 18.5204, longitude: 73.8567, accuracyMeters: 10, timestamp: t12.toISOString() },
        },
        t12,
      );
      expect(hbDelayed.session?.status).toBe(AttendanceStatus.WORKING);
      expect(hbDelayed.session?.totalWorkingSeconds).toBe(720);
      expect(hbDelayed.session?.totalPausedSeconds).toBe(0);

      // True >180s blackout gap (t = 12m to t = 22m) IS recorded as 10m paused time
      const t22 = new Date('2026-12-06T09:22:00Z');
      const hbGap = await service.recordHeartbeat(
        EMPLOYEE_ID,
        {
          officeId: OFFICE_ID,
          locationEnabled: true,
          location: { latitude: 18.5204, longitude: 73.8567, accuracyMeters: 10, timestamp: t22.toISOString() },
        },
        t22,
      );

      expect(hbGap.session?.status).toBe(AttendanceStatus.WORKING);
      expect(hbGap.session?.totalWorkingSeconds).toBe(720);
      expect(hbGap.session?.totalPausedSeconds).toBe(600);
    });
  });

  describe('same-day re-check-in punctuality', () => {
    it('does not mark an afternoon re-check-in as LATE after a morning checkout', async () => {
      const { service, prisma } = createTestBed();
      // First check-in at 09:00 IST (03:30 UTC) -> ON_TIME
      const firstCi = new Date('2026-12-07T03:30:00Z');
      const s1 = await service.checkIn(EMPLOYEE_ID, buildLocationEvent('rc-ci-1', firstCi.toISOString()), firstCi);
      expect(s1.session.checkInStatus).toBe('ON_TIME');

      // Check out at 12:00 IST (06:30 UTC)
      const firstCo = new Date('2026-12-07T06:30:00Z');
      await service.checkOut(
        EMPLOYEE_ID,
        { clientEventId: 'rc-co-1', location: buildLocationEvent('rc-co-1', firstCo.toISOString()).location },
        firstCo,
      );

      // Re-check-in at 13:00 IST (07:30 UTC, well after 10:00 AM cutoff) -> still ON_TIME (not LATE)
      const secondCi = new Date('2026-12-07T07:30:00Z');
      const s2 = await service.checkIn(EMPLOYEE_ID, buildLocationEvent('rc-ci-2', secondCi.toISOString()), secondCi);
      expect(s2.session.checkInStatus).toBe('ON_TIME');
      expect((prisma.sessions[1] as any).reopenReason).toBe('RECHECK_IN');
    });

    it('marks first check-in after cutoff as LATE, but keeps subsequent re-check-in on same day ON_TIME', async () => {
      const { service } = createTestBed();
      // First check-in at 12:19 IST (06:49 UTC) -> LATE
      const firstCi = new Date('2026-12-07T06:49:00Z');
      const s1 = await service.checkIn(EMPLOYEE_ID, buildLocationEvent('rc2-ci-1', firstCi.toISOString()), firstCi);
      expect(s1.session.checkInStatus).toBe('LATE');

      const firstCo = new Date('2026-12-07T07:05:00Z');
      await service.checkOut(
        EMPLOYEE_ID,
        { clientEventId: 'rc2-co-1', location: buildLocationEvent('rc2-co-1', firstCo.toISOString()).location },
        firstCo,
      );

      // Second check-in at 12:53 IST (07:23 UTC) -> NOT a second LATE entry
      const secondCi = new Date('2026-12-07T07:23:00Z');
      const s2 = await service.checkIn(EMPLOYEE_ID, buildLocationEvent('rc2-ci-2', secondCi.toISOString()), secondCi);
      expect(s2.session.checkInStatus).toBe('ON_TIME');
    });
  });
});
