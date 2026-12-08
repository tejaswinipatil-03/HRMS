import { Injectable, Logger } from '@nestjs/common';
import { Subject, Observable } from 'rxjs';
import { filter, map } from 'rxjs/operators';

export interface SseNotificationEvent {
  recipientId: string;
  recipientType: string;
  notification: any;
}

@Injectable()
export class SseService {
  private readonly logger = new Logger(SseService.name);
  private readonly eventStream$ = new Subject<SseNotificationEvent>();

  /**
   * Emit an event to connected clients.
   */
  emitNotification(event: SseNotificationEvent): void {
    this.logger.debug(`Broadcasting SSE notification to ${event.recipientId}`);
    this.eventStream$.next(event);
  }

  /**
   * Subscribe to live notifications for a specific recipient (or broadcast).
   */
  getRecipientStream(recipientId: string, email?: string, role?: string): Observable<MessageEvent> {
    const cleanEmail = email ? email.trim().toLowerCase() : null;
    const cleanId = recipientId ? recipientId.trim().toLowerCase() : null;
    const rolesArray = (role || '')
      .split(',')
      .map((r) => r.trim().toUpperCase())
      .filter(Boolean);

    return this.eventStream$.asObservable().pipe(
      filter((event) => {
        const notif = event.notification || {};
        const notifType = notif.type || (event as any).type || '';
        const meta = (notif.metadata || {}) as Record<string, any>;
        const isEntryLeave = [
          'CHECKIN_CONFIRMATION',
          'CHECKOUT_CONFIRMATION',
          'GEOFENCE_EXIT_WARNING',
          'GEOFENCE_RETURN',
        ].includes(notifType);

        const isSubscriberAdmin =
          rolesArray.some((r) => ['ADMIN', 'SUPER_ADMIN'].includes(r)) ||
          cleanId === 'admin' ||
          (cleanEmail ? cleanEmail.includes('admin') : false);
        const isSubscriberHr =
          !isSubscriberAdmin &&
          (rolesArray.some((r) => ['HR', 'HR_ADMIN'].includes(r)) ||
            cleanId === 'hr' ||
            (cleanEmail ? (cleanEmail.includes('.hr@') || cleanEmail.includes('hr@')) : false));
        const isSubscriberManager =
          !isSubscriberAdmin &&
          !isSubscriberHr &&
          (rolesArray.some((r) => r.includes('MANAGER')) || cleanId === 'manager');

        // Entry/leave telemetry streams to Admin, HR, and Manager subscribers for live monitor updates
        if (isEntryLeave && (isSubscriberAdmin || isSubscriberHr || isSubscriberManager)) {
          return true;
        }

        // Global Broadcasts
        if (event.recipientId === 'ALL' || event.recipientType === 'BROADCAST') {
          if (isEntryLeave) return false;
          return true;
        }

        // Role-targeted events (strict isolation between ADMIN, HR, and MANAGER)
        if ((event.recipientId === 'ADMIN' || event.recipientType === 'ADMIN')) {
          return isSubscriberAdmin;
        }
        if (event.recipientId === 'HR' && event.recipientType === 'HR') {
          return isSubscriberHr;
        }

        // Approval request events targeted individually by hierarchy
        const isApprovalRequestType =
          notifType === 'SPECIAL_WORKING_HOURS_REQUEST' ||
          notifType === 'LEAVE_REQUESTED' ||
          notifType === 'COMP_OFF_REQUESTED';

        if (isApprovalRequestType) {
          const eventTarget = String(meta.recipientEmail || event.recipientId || '').toLowerCase();
          if (cleanEmail && eventTarget === cleanEmail) return true;
          if (cleanId && eventTarget === cleanId) return true;
          if (isSubscriberManager && cleanEmail && String(meta.targetManagerEmail || '').toLowerCase() === cleanEmail) {
            return true;
          }
          if (isSubscriberHr && (event.recipientId === 'HR' || eventTarget === 'hr')) {
            return true;
          }
          return false;
        }

        // Sender match (sender should always receive live confirmation in their feed)
        const metaSenderEmail = String(meta.senderEmail || '').toLowerCase();
        const metaSenderUserId = String(meta.senderUserId || '').toLowerCase();
        if (cleanEmail && metaSenderEmail === cleanEmail) return true;
        if (cleanId && metaSenderUserId === cleanId) return true;

        // Recipient match
        const eventRecipient = (event.recipientId || '').toLowerCase();
        if (cleanId && eventRecipient === cleanId) return true;
        if (cleanEmail && eventRecipient === cleanEmail) return true;

        const metaEmpCode = String(meta.employeeCode || '').toLowerCase();
        const metaUserId = String(meta.userId || '').toLowerCase();
        const metaEmail = String(meta.email || meta.recipientEmail || '').toLowerCase();
        const metaRecipient = String(meta.recipientId || '').toLowerCase();

        if (cleanId && (metaEmpCode === cleanId || metaUserId === cleanId || metaRecipient === cleanId)) {
          return true;
        }
        if (cleanEmail && (metaEmail === cleanEmail || eventRecipient === cleanEmail)) {
          return true;
        }

        return false;
      }),
      map(
        (event) =>
        ({
          data: event.notification,
          type: 'notification',
        } as MessageEvent),
      ),
    );
  }
}
