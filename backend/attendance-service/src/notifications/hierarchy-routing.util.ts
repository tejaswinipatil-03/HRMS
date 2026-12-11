import { HttpStatus } from '@nestjs/common';
import { AppException } from '../common/exceptions/app.exception';
import { ErrorCodes } from '../common/constants/error-codes';
import { HierarchyApproversInfo } from '../employee/interfaces/employee-provider.interface';
import { NotificationClientService, resolveApproverRecipient } from './notification-client.service';

export type RequesterRoleType = 'EMPLOYEE' | 'MANAGER' | 'HR';
export type ApproverScopeType = 'MANAGER_AND_ADMIN' | 'MANAGER_AND_HR' | 'HR_AND_ADMIN' | 'ADMIN_ONLY';

export interface HierarchyRoutingPlan {
  requesterRole: RequesterRoleType;
  approverScope: ApproverScopeType;
  managerId: string | null;
  managerName: string | null;
  managerEmail: string | null;
  targetHrEmails: string[];
  includeAdmins: boolean;
  primaryTargetEmail: string;
}

export interface ReviewerAuthInfo {
  userId?: string;
  employeeId?: string;
  roles?: string[];
}

export function resolveHierarchyRoutingPlan(
  approvers: HierarchyApproversInfo | null | undefined,
  fallbackTargetEmail?: string,
  requesterRoleHint?: string,
): HierarchyRoutingPlan {
  const roleUpper = String(requesterRoleHint || approvers?.role || 'EMPLOYEE').toUpperCase();
  const isHr = roleUpper.includes('HR');
  const isAdmin = roleUpper.includes('SUPER') || (roleUpper.includes('ADMIN') && !isHr);
  const isManager = !isHr && !isAdmin && roleUpper.includes('MANAGER');

  const cleanFallback = (fallbackTargetEmail || '').trim().toLowerCase();
  const resolvedHrEmails = Array.from(
    new Set(
      (approvers?.locationHrs || [])
        .map((h) => String(h.email || '').trim().toLowerCase())
        .filter(Boolean),
    ),
  );

  // If employee/manager manually chose a specific HR email or no DB HRs came back, preserve non-admin HR email
  if (
    resolvedHrEmails.length === 0 &&
    cleanFallback &&
    cleanFallback !== 'admin' &&
    !cleanFallback.includes('admin@') &&
    cleanFallback !== 'hr@company.com' &&
    cleanFallback !== 'hr'
  ) {
    resolvedHrEmails.push(cleanFallback);
  }

  // Case 3: HR submits request -> only Admin approves
  if (isHr || isAdmin) {
    return {
      requesterRole: 'HR',
      approverScope: 'ADMIN_ONLY',
      managerId: null,
      managerName: null,
      managerEmail: null,
      targetHrEmails: [],
      includeAdmins: true,
      primaryTargetEmail: 'admin@company.com',
    };
  }

  // Case 2: Manager submits request -> Location HR(s) + Admin (never other Managers)
  if (isManager) {
    return {
      requesterRole: 'MANAGER',
      approverScope: 'HR_AND_ADMIN',
      managerId: null,
      managerName: null,
      managerEmail: null,
      targetHrEmails: resolvedHrEmails,
      includeAdmins: true,
      primaryTargetEmail: resolvedHrEmails[0] || 'hr@company.com',
    };
  }

  // Case 1: Employee submits request -> Assigned Manager + Admin only (not HR)
  const managerEmail = approvers?.manager?.email
    ? approvers.manager.email.trim().toLowerCase()
    : null;
  const managerId = approvers?.manager?.employeeCode || approvers?.manager?.id || null;
  const managerName = approvers?.manager?.name || null;

  return {
    requesterRole: 'EMPLOYEE',
    approverScope: 'MANAGER_AND_ADMIN',
    managerId,
    managerName,
    managerEmail,
    targetHrEmails: [],
    includeAdmins: true,
    primaryTargetEmail: managerEmail || 'admin@company.com',
  };
}

async function sendAdminRequestNotification(
  notificationClient: NotificationClientService,
  payload: {
    type: string;
    title: string;
    body: string;
  },
  sharedMeta: Record<string, any>,
  extraMeta: Record<string, any> = {},
): Promise<void> {
  const adminMeta: Record<string, any> = {
    ...sharedMeta,
    recipientEmail: 'admin@company.com',
    ...extraMeta,
  };
  delete adminMeta.targetManagerEmail;
  delete adminMeta.targetManagerId;
  delete adminMeta.targetManagerName;

  await notificationClient.sendNotification({
    recipientId: 'ADMIN',
    recipientType: 'ADMIN',
    type: payload.type,
    title: payload.title,
    body: payload.body,
    metadata: adminMeta,
  });
}

export async function dispatchHierarchyRequestNotifications(
  notificationClient: NotificationClientService,
  plan: HierarchyRoutingPlan,
  payload: {
    type: string;
    title: string;
    body: string;
    metadata: Record<string, any>;
  },
): Promise<void> {
  const sharedMeta: Record<string, any> = {
    ...payload.metadata,
    requesterRole: plan.requesterRole,
    approverScope: plan.approverScope,
    targetManagerId: plan.managerId,
    targetManagerName: plan.managerName,
    targetManagerEmail: plan.managerEmail,
    targetHrEmails: plan.targetHrEmails,
    hrEmail: plan.primaryTargetEmail,
  };

  if (plan.approverScope === 'ADMIN_ONLY') {
    await sendAdminRequestNotification(notificationClient, payload, sharedMeta, {
      hrEmail: 'admin@company.com',
    });
    return;
  }

  if (plan.approverScope === 'HR_AND_ADMIN') {
    const dispatches: Array<Promise<void>> = plan.targetHrEmails.map((hrEmail) =>
      notificationClient.sendNotification({
        recipientId: hrEmail,
        recipientType: 'INDIVIDUAL',
        type: payload.type,
        title: payload.title,
        body: payload.body,
        metadata: {
          ...sharedMeta,
          recipientEmail: hrEmail,
          hrEmail,
        },
      }),
    );
    dispatches.push(sendAdminRequestNotification(notificationClient, payload, sharedMeta));
    await Promise.all(dispatches);
    return;
  }

  // EMPLOYEE -> Assigned Manager + Admin only (not HR)
  const recipients =
    plan.approverScope === 'MANAGER_AND_ADMIN'
      ? Array.from(new Set([plan.managerEmail].filter(Boolean) as string[]))
      : Array.from(new Set([plan.managerEmail, ...plan.targetHrEmails].filter(Boolean) as string[]));
  const dispatches: Array<Promise<void>> = [];
  let adminNotified = false;

  if (recipients.length === 0 && plan.approverScope !== 'MANAGER_AND_ADMIN') {
    const fallback = resolveApproverRecipient(plan.primaryTargetEmail);
    if (fallback.recipientType === 'ADMIN') {
      adminNotified = true;
    }
    dispatches.push(
      notificationClient.sendNotification({
        recipientId: fallback.recipientId,
        recipientType: fallback.recipientType,
        type: payload.type,
        title: payload.title,
        body: payload.body,
        metadata: {
          ...sharedMeta,
          recipientEmail: fallback.normalizedEmail,
        },
      }),
    );
  } else {
    for (const email of recipients) {
      const target = resolveApproverRecipient(email);
      if (target.recipientType === 'ADMIN') {
        adminNotified = true;
      }
      const isManagerRecipient = Boolean(plan.managerEmail && email === plan.managerEmail);
      const perRecipientMeta: Record<string, any> = {
        ...sharedMeta,
        recipientEmail: target.normalizedEmail,
        targetRole: isManagerRecipient ? 'MANAGER' : target.recipientType === 'ADMIN' ? 'ADMIN' : 'HR',
      };
      if (!isManagerRecipient) {
        delete perRecipientMeta.targetManagerEmail;
        delete perRecipientMeta.targetManagerId;
        delete perRecipientMeta.targetManagerName;
      }
      dispatches.push(
        notificationClient.sendNotification({
          recipientId: target.recipientId,
          recipientType: target.recipientType,
          type: payload.type,
          title: payload.title,
          body: payload.body,
          metadata: perRecipientMeta,
        }),
      );
    }
  }

  if (plan.includeAdmins && !adminNotified) {
    dispatches.push(
      sendAdminRequestNotification(notificationClient, payload, sharedMeta, {
        targetRole: 'ADMIN',
      }),
    );
  }

  await Promise.all(dispatches);
}

export function matchesApproverEmailFilter(
  targetHrEmail: string | null | undefined,
  metadata: any,
  reviewerEmail: string,
): boolean {
  const target = reviewerEmail.trim().toLowerCase();
  const meta = (metadata || {}) as Record<string, any>;
  const scope = String(meta.approverScope || '').toUpperCase();

  // Admin-only requests never belong to a Manager/HR personal inbox filter
  if (scope === 'ADMIN_ONLY') {
    return target === 'admin' || target.includes('admin@');
  }

  // Employee requests (Manager + Admin only) never belong to an HR personal inbox filter
  if (scope === 'MANAGER_AND_ADMIN') {
    if (target === 'admin' || target.includes('admin@')) {
      return true;
    }
    return Boolean(
      meta.targetManagerEmail && String(meta.targetManagerEmail).trim().toLowerCase() === target,
    );
  }

  if (meta.targetManagerEmail && String(meta.targetManagerEmail).trim().toLowerCase() === target) {
    return true;
  }
  if (Array.isArray(meta.targetHrEmails)) {
    if (meta.targetHrEmails.some((e: any) => String(e).trim().toLowerCase() === target)) {
      return true;
    }
  }
  if (meta.hrEmail && String(meta.hrEmail).trim().toLowerCase() === target) {
    return true;
  }
  if (targetHrEmail && targetHrEmail.trim().toLowerCase() === target) {
    return true;
  }

  // Legacy generic items (before hierarchy fields) with no specific individual target
  const hasExplicitIndividual = Boolean(
    meta.targetManagerEmail ||
      (Array.isArray(meta.targetHrEmails) && meta.targetHrEmails.length > 0) ||
      (targetHrEmail && targetHrEmail.toLowerCase() !== 'hr@company.com'),
  );
  return !hasExplicitIndividual;
}

export function assertCanReviewByHierarchy(
  requestEmployeeId: string,
  requesterCandidateIds: string[],
  metadata: any,
  reviewerAuth?: ReviewerAuthInfo,
): void {
  if (!reviewerAuth) return;

  const reviewerEmp = reviewerAuth.employeeId?.trim();
  const reviewerUser = reviewerAuth.userId?.trim();
  if (
    (reviewerEmp && requesterCandidateIds.includes(reviewerEmp)) ||
    (reviewerUser && requesterCandidateIds.includes(reviewerUser)) ||
    (reviewerEmp && reviewerEmp === requestEmployeeId)
  ) {
    throw new AppException(
      ErrorCodes.FORBIDDEN,
      'You cannot approve or reject your own request',
      HttpStatus.FORBIDDEN,
    );
  }

  const roles = (reviewerAuth.roles || []).map((r) => String(r).toUpperCase());
  if (roles.length === 0) return;

  const isAdmin = roles.includes('SUPER_ADMIN') || roles.includes('ADMIN');
  const isHr = roles.some((r) => r.includes('HR'));
  const isManager = !isAdmin && !isHr && roles.some((r) => r.includes('MANAGER'));

  const meta = (metadata || {}) as Record<string, any>;
  const scope = String(meta.approverScope || '').toUpperCase();

  if (scope === 'ADMIN_ONLY' && !isAdmin) {
    throw new AppException(
      ErrorCodes.FORBIDDEN,
      'Requests submitted by HR can only be approved or rejected by an Administrator',
      HttpStatus.FORBIDDEN,
    );
  }

  if (scope === 'HR_AND_ADMIN' && isManager) {
    throw new AppException(
      ErrorCodes.FORBIDDEN,
      'Requests submitted by Managers can only be reviewed by Location HR or an Administrator',
      HttpStatus.FORBIDDEN,
    );
  }

  if (scope === 'MANAGER_AND_ADMIN' && isHr && !isAdmin) {
    throw new AppException(
      ErrorCodes.FORBIDDEN,
      'Requests submitted by Employees can only be reviewed by their assigned Manager or an Administrator',
      HttpStatus.FORBIDDEN,
    );
  }
}
