import type { AppNotification } from '../types/notification';

export interface NotificationViewerUser {
  id?: string | null;
  username?: string | null;
  email?: string | null;
  fullName?: string | null;
  appRole?: string | null;
}

const REQUEST_TYPES = new Set([
  'SPECIAL_WORKING_HOURS_REQUEST',
  'LEAVE_REQUESTED',
  'COMP_OFF_REQUESTED',
]);

/**
 * Determines whether a notification should be displayed to the currently signed-in web user.
 * Enforces strict Admin vs. specific-HR isolation while ensuring Admins retain visibility
 * into HR-addressed requests as required by policy.
 */
export function isNotificationVisibleToUser(
  item: AppNotification,
  user: NotificationViewerUser | null | undefined,
): boolean {
  if (!user) return false;

  const userEmail = (user.email || '').trim().toLowerCase();
  const userName = (user.username || '').trim().toLowerCase();
  const fullName = (user.fullName || '').trim().toLowerCase();
  const role = (user.appRole || '').trim().toUpperCase();

  const meta = (item.metadata || {}) as Record<string, unknown>;
  const itemAny = item as unknown as Record<string, unknown>;
  const itemRecipEmail = String(
    meta.recipientEmail || meta.hrEmail || meta.email || itemAny.recipientEmail || '',
  )
    .trim()
    .toLowerCase();
  const itemSenderEmail = String(meta.senderEmail || itemAny.senderEmail || '')
    .trim()
    .toLowerCase();
  const targetManagerEmail = String(meta.targetManagerEmail || '').trim().toLowerCase();
  const approverScope = String(meta.approverScope || '').trim().toUpperCase();
  const targetMode = String(meta.targetMode || itemAny.targetMode || '')
    .trim()
    .toUpperCase();
  const recipType = String(item.recipientType || '').trim().toUpperCase();
  const recipId = String(item.recipientId || '').trim();
  const recipIdLower = recipId.toLowerCase();

  // 1. Public Broadcasts
  if (recipId === 'ALL' || recipType === 'BROADCAST' || targetMode === 'BROADCAST') {
    return true;
  }

  // 2. Direct Individual Match
  if (
    (userEmail && itemRecipEmail === userEmail) ||
    (userEmail && recipIdLower === userEmail) ||
    (userName && recipIdLower === userName) ||
    (user.id && recipId === user.id)
  ) {
    return true;
  }

  // 3. Notifications Sent by This User
  if (
    (userEmail && itemSenderEmail === userEmail) ||
    (userName && meta.senderUserId && String(meta.senderUserId).toLowerCase() === userName) ||
    (fullName && item.from && item.from.toLowerCase().includes(fullName)) ||
    (userName && item.from && item.from.toLowerCase().includes(userName))
  ) {
    return true;
  }

  const isAdminTarget =
    recipId.toUpperCase() === 'ADMIN' ||
    recipType === 'ADMIN' ||
    targetMode === 'ADMIN' ||
    approverScope === 'ADMIN_ONLY' ||
    itemRecipEmail.includes('admin@') ||
    recipIdLower.includes('admin@');

  if (isAdminTarget) {
    return role === 'ADMIN';
  }

  // 4. Approval Requests:
  // - Admin: requests targeted to Admin (already matched via isAdminTarget or Direct Match above)
  // - HR: requests targeted to them or generic HR (never ADMIN_ONLY or another manager's copy)
  // - MANAGER: requests targeted directly to this Manager (never HR_AND_ADMIN)
  if (REQUEST_TYPES.has(item.type)) {
    if (role === 'ADMIN') {
      return recipIdLower === 'admin' || (Boolean(userEmail) && itemRecipEmail === userEmail);
    }
    if (role === 'HR') {
      if (approverScope === 'MANAGER_AND_ADMIN') {
        return false;
      }
      const targetHrEmails = Array.isArray(meta.targetHrEmails)
        ? (meta.targetHrEmails as unknown[]).map((e) => String(e).trim().toLowerCase())
        : [];
      const target = (itemRecipEmail || recipIdLower).trim();
      const isGenericHrTarget = !target || target === 'hr' || target === 'hr@company.com';
      if (Boolean(userEmail) && targetHrEmails.includes(userEmail) && (isGenericHrTarget || target === userEmail)) {
        return true;
      }
      return isGenericHrTarget || (Boolean(userEmail) && target === userEmail);
    }
    if (role === 'MANAGER') {
      return (
        Boolean(userEmail) &&
        (itemRecipEmail === userEmail ||
          recipIdLower === userEmail ||
          (!itemRecipEmail && targetManagerEmail === userEmail)) &&
        approverScope !== 'HR_AND_ADMIN'
      );
    }
    return false;
  }

  // 5. Specific-recipient messages (direct recipient already matched in step 2)
  if (targetMode === 'SPECIFIC' || recipType === 'INDIVIDUAL') {
    return false;
  }

  // 6. Group-level targets
  if (role === 'ADMIN') {
    return recipId.toUpperCase() === 'ADMIN' || recipType === 'ADMIN' || targetMode === 'ADMIN';
  }

  if (role === 'HR') {
    return recipId.toUpperCase() === 'HR' || recipType === 'HR' || targetMode === 'HR';
  }

  return false;
}
