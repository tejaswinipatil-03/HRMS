import { HttpStatus } from '@nestjs/common';
import { AppException } from '../common/exceptions/app.exception';
import { ErrorCodes } from '../common/constants/error-codes';
import { HierarchyApproversInfo } from '../employee/interfaces/employee-provider.interface';
import { NotificationClientService, resolveApproverRecipient } from './notification-client.service';

export type RequesterRoleType = 'EMPLOYEE' | 'MANAGER' | 'HR';
export type ApproverScopeType = 'MANAGER_AND_HR' | 'HR_AND_ADMIN' | 'ADMIN_ONLY';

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

  // Case 1: Employee submits request -> Assigned Manager + Location HR(s)
  const managerEmail = approvers?.manager?.email
    ? approvers.manager.email.trim().toLowerCase()
    : null;
  const managerId = approvers?.manager?.employeeCode || approvers?.manager?.id || null;
  const managerName = approvers?.manager?.name || null;

  return {
    requesterRole: 'EMPLOYEE',
    approverScope: 'MANAGER_AND_HR',
    managerId,
    managerName,
    managerEmail,
    targetHrEmails: resolvedHrEmails,
    includeAdmins: false,
    primaryTargetEmail: managerEmail || resolvedHrEmails[0] || cleanFallback || 'hr@company.com',
  };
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
    await notificationClient.sendNotification({
      recipientId: 'ADMIN',
      recipientType: 'ADMIN',
      type: payload.type,
      title: payload.title,
      body: payload.body,
      metadata: {
        ...sharedMeta,
        recipientEmail: 'admin@company.com',
        hrEmail: 'admin@company.com',
      },
    });
    return;
  }

  if (plan.approverScope === 'HR_AND_ADMIN') {
    for (const hrEmail of plan.targetHrEmails) {
      await notificationClient.sendNotification({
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
      });
    }
    await notificationClient.sendNotification({
      recipientId: 'ADMIN',
      recipientType: 'ADMIN',
      type: payload.type,
      title: payload.title,
      body: payload.body,
      metadata: {
        ...sharedMeta,
        recipientEmail: 'admin@company.com',
      },
    });
    return;
  }

  // EMPLOYEE -> Assigned Manager + Location HR(s)
  const recipients = Array.from(
    new Set([plan.managerEmail, ...plan.targetHrEmails].filter(Boolean) as string[]),
  );

  if (recipients.length === 0) {
    const fallback = resolveApproverRecipient(plan.primaryTargetEmail);
    await notificationClient.sendNotification({
      recipientId: fallback.recipientId,
      recipientType: fallback.recipientType,
      type: payload.type,
      title: payload.title,
      body: payload.body,
      metadata: {
        ...sharedMeta,
        recipientEmail: fallback.normalizedEmail,
      },
    });
    return;
  }

  for (const email of recipients) {
    const target = resolveApproverRecipient(email);
    await notificationClient.sendNotification({
      recipientId: target.recipientId,
      recipientType: target.recipientType,
      type: payload.type,
      title: payload.title,
      body: payload.body,
      metadata: {
        ...sharedMeta,
        recipientEmail: target.normalizedEmail,
        targetRole: email === plan.managerEmail ? 'MANAGER' : 'HR',
      },
    });
  }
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
}
