import { HttpStatus } from '@nestjs/common';
import { Request } from 'express';
import { ErrorCodes } from '../constants/error-codes';
import { AppException } from '../exceptions/app.exception';

export interface RequestUserContext {
  userId?: string;
  email?: string;
  employeeId?: string;
  roles: string[];
}

export function extractUserFromRequest(req?: Request): RequestUserContext {
  if (!req) {
    return { roles: [] };
  }

  let userId = (req.headers['x-user-id'] as string) || undefined;
  let employeeId = (req.headers['x-employee-id'] as string) || undefined;
  let email = (req.headers['x-email'] as string) || undefined;
  let roles: string[] = [];

  const rawRoles = req.headers['x-roles'] ?? req.headers['x-user-roles'];
  if (typeof rawRoles === 'string') {
    roles = rawRoles
      .replace(/[\[\]"'\\]/g, '')
      .split(',')
      .map((r) => r.trim())
      .filter(Boolean);
  } else if (Array.isArray(rawRoles)) {
    roles = rawRoles.map(String);
  }

  const authHeader = req.headers['authorization'] || req.headers['Authorization'];
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    try {
      const token = authHeader.slice(7).trim();
      const parts = token.split('.');
      if (parts.length === 3) {
        const payloadJson = Buffer.from(parts[1], 'base64').toString('utf-8');
        const payload = JSON.parse(payloadJson);
        if (payload.sub && !userId) userId = String(payload.sub);
        if (payload.email && !email) email = String(payload.email);
        if (payload.employeeId && !employeeId) employeeId = String(payload.employeeId);
        if (Array.isArray(payload.roles) && roles.length === 0) {
          roles = payload.roles.map(String);
        }
      }
    } catch {
      // Ignore malformed bearer token metadata
    }
  }

  return { userId, email, employeeId, roles };
}

export function assertAdminRequest(req: Request | undefined, action: string): void {
  if (!req) return;
  const { roles } = extractUserFromRequest(req);
  const norm = roles.map((r) => String(r).toUpperCase());
  if (!norm.includes('SUPER_ADMIN') && !norm.includes('ADMIN')) {
    throw new AppException(
      ErrorCodes.FORBIDDEN,
      `Only Administrators can ${action}`,
      HttpStatus.FORBIDDEN,
    );
  }
}
