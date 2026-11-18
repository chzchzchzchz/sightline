/**
 * Project Antigravity — Extended audit events for enterprise operations.
 *
 * Every security-relevant action in the multi-tenant, SSO, OAuth, and billing
 * surfaces is recorded here with orgId, actor, IP, and user agent. These are
 * the records a customer's compliance auditor (or your own SOC 2 auditor)
 * will ask for: who connected which vendor, who changed billing, who signed
 * in via SSO, who updated an org's profile.
 *
 * Event types are additive — never remove one, because existing audit records
 * reference it. Add new types at the end.
 */

import { auditLogs } from "../../drizzle/schema";
import { getDb } from "../db";

export type EnterpriseAuditEventType =
  | "ORG_CREATED"
  | "ORG_UPDATED"
  | "ORG_SWITCHED"
  | "ORG_MEMBER_ADDED"
  | "ORG_MEMBER_REMOVED"
  | "ORG_MEMBER_ROLE_CHANGED"
  | "SSO_CONFIGURED"
  | "SSO_LOGIN"
  | "SSO_LOGIN_FAILED"
  | "SSO_CONFIG_REMOVED"
  | "CONNECTOR_OAUTH_AUTHORIZED"
  | "CONNECTOR_OAUTH_REVOKED"
  | "CONNECTOR_CREDENTIAL_ACCESSED"
  | "BILLING_CHECKOUT_CREATED"
  | "BILLING_PORTAL_OPENED"
  | "BILLING_WEBHOOK_RECEIVED"
  | "BILLING_LIMIT_CHECK"
  | "BILLING_LIMIT_EXCEEDED"
  | "ENTITLEMENT_UPDATED"
  | "USAGE_RECORDED";

export interface EnterpriseAuditEntry {
  orgId: number;
  userId: number;
  eventType: EnterpriseAuditEventType;
  description: string;
  ipAddress?: string;
  userAgent?: string;
  metadata?: Record<string, any>;
}

/**
 * Log an enterprise audit event. Fails closed — if the database is unavailable
 * the error is thrown so the caller knows the audit trail has a gap, rather
 * than silently proceeding without a record.
 */
export async function logEnterpriseAudit(entry: EnterpriseAuditEntry): Promise<void> {
  const db = await getDb();
  if (!db) {
    throw new Error("Database not available — cannot write audit record");
  }

  await db.insert(auditLogs).values({
    orgId: entry.orgId,
    userId: entry.userId,
    eventType: entry.eventType,
    description: entry.description,
    ipAddress: entry.ipAddress,
    userAgent: entry.userAgent,
    metadata: entry.metadata ? JSON.stringify(entry.metadata) : null,
    timestamp: new Date(),
  });
}

/** Organization lifecycle */
export async function logOrgCreated(
  orgId: number,
  userId: number,
  ipAddress?: string,
  userAgent?: string,
): Promise<void> {
  await logEnterpriseAudit({
    orgId, userId, eventType: "ORG_CREATED",
    description: "Organization created",
    ipAddress, userAgent,
  });
}

export async function logOrgUpdated(
  orgId: number,
  userId: number,
  changes: Record<string, unknown>,
  ipAddress?: string,
  userAgent?: string,
): Promise<void> {
  await logEnterpriseAudit({
    orgId, userId, eventType: "ORG_UPDATED",
    description: "Organization profile updated",
    ipAddress, userAgent, metadata: { changes },
  });
}

export async function logOrgSwitched(
  orgId: number,
  userId: number,
  previousOrgId: number,
  ipAddress?: string,
  userAgent?: string,
): Promise<void> {
  await logEnterpriseAudit({
    orgId, userId, eventType: "ORG_SWITCHED",
    description: `Switched from organization ${previousOrgId} to ${orgId}`,
    ipAddress, userAgent, metadata: { previousOrgId },
  });
}

export async function logOrgMemberRoleChanged(
  orgId: number,
  userId: number,
  targetUserId: number,
  oldRole: string,
  newRole: string,
  ipAddress?: string,
  userAgent?: string,
): Promise<void> {
  await logEnterpriseAudit({
    orgId, userId, eventType: "ORG_MEMBER_ROLE_CHANGED",
    description: `Member ${targetUserId} role changed from ${oldRole} to ${newRole}`,
    ipAddress, userAgent, metadata: { targetUserId, oldRole, newRole },
  });
}

/** SSO */
export async function logSSOConfigured(
  orgId: number,
  userId: number,
  ipAddress?: string,
  userAgent?: string,
): Promise<void> {
  await logEnterpriseAudit({
    orgId, userId, eventType: "SSO_CONFIGURED",
    description: "SAML SSO configured for organization",
    ipAddress, userAgent,
  });
}

export async function logSSOLogin(
  orgId: number,
  userId: number,
  email: string,
  ipAddress?: string,
  userAgent?: string,
): Promise<void> {
  await logEnterpriseAudit({
    orgId, userId, eventType: "SSO_LOGIN",
    description: `SSO login for ${email}`,
    ipAddress, userAgent, metadata: { email },
  });
}

export async function logSSOLoginFailed(
  orgId: number,
  reason: string,
  ipAddress?: string,
  userAgent?: string,
): Promise<void> {
  await logEnterpriseAudit({
    orgId, userId: 0, // no user yet — failed auth
    eventType: "SSO_LOGIN_FAILED",
    description: `SSO login failed: ${reason}`,
    ipAddress, userAgent, metadata: { reason },
  });
}

/** Connector OAuth */
export async function logConnectorOAuthAuthorized(
  orgId: number,
  userId: number,
  provider: string,
  ipAddress?: string,
  userAgent?: string,
): Promise<void> {
  await logEnterpriseAudit({
    orgId, userId, eventType: "CONNECTOR_OAUTH_AUTHORIZED",
    description: `Connected ${provider} via OAuth`,
    ipAddress, userAgent, metadata: { provider },
  });
}

export async function logConnectorOAuthRevoked(
  orgId: number,
  userId: number,
  provider: string,
  ipAddress?: string,
  userAgent?: string,
): Promise<void> {
  await logEnterpriseAudit({
    orgId, userId, eventType: "CONNECTOR_OAUTH_REVOKED",
    description: `Revoked ${provider} OAuth connection`,
    ipAddress, userAgent, metadata: { provider },
  });
}

export async function logConnectorCredentialAccessed(
  orgId: number,
  userId: number,
  provider: string,
  ipAddress?: string,
  userAgent?: string,
): Promise<void> {
  await logEnterpriseAudit({
    orgId, userId, eventType: "CONNECTOR_CREDENTIAL_ACCESSED",
    description: `Connector credential for ${provider} was read`,
    ipAddress, userAgent, metadata: { provider },
  });
}

/** Billing */
export async function logBillingCheckoutCreated(
  orgId: number,
  userId: number,
  kind: string,
  quantity: number,
  ipAddress?: string,
  userAgent?: string,
): Promise<void> {
  await logEnterpriseAudit({
    orgId, userId, eventType: "BILLING_CHECKOUT_CREATED",
    description: `Created Stripe checkout for ${kind} × ${quantity}`,
    ipAddress, userAgent, metadata: { kind, quantity },
  });
}

export async function logBillingPortalOpened(
  orgId: number,
  userId: number,
  ipAddress?: string,
  userAgent?: string,
): Promise<void> {
  await logEnterpriseAudit({
    orgId, userId, eventType: "BILLING_PORTAL_OPENED",
    description: "Opened Stripe customer portal",
    ipAddress, userAgent,
  });
}

export async function logBillingWebhookReceived(
  orgId: number | null,
  eventType: string,
  ipAddress?: string,
): Promise<void> {
  if (!orgId) return; // webhook not attributable to an org yet
  await logEnterpriseAudit({
    orgId, userId: 0, // Stripe webhook — no acting user
    eventType: "BILLING_WEBHOOK_RECEIVED",
    description: `Stripe webhook: ${eventType}`,
    ipAddress, userAgent: undefined, metadata: { stripeEvent: eventType },
  });
}

export async function logBillingLimitChecked(
  orgId: number,
  userId: number,
  kind: string,
  allowed: boolean,
  ipAddress?: string,
  userAgent?: string,
): Promise<void> {
  await logEnterpriseAudit({
    orgId, userId, eventType: "BILLING_LIMIT_CHECK",
    description: `Entitlement check for ${kind}: ${allowed ? "allowed" : "denied"}`,
    ipAddress, userAgent, metadata: { kind, allowed },
  });
}

export async function logBillingLimitExceeded(
  orgId: number,
  userId: number,
  kind: string,
  limit: number,
  used: number,
  ipAddress?: string,
  userAgent?: string,
): Promise<void> {
  await logEnterpriseAudit({
    orgId, userId, eventType: "BILLING_LIMIT_EXCEEDED",
    description: `Entitlement exceeded for ${kind}: used ${used} of ${limit}`,
    ipAddress, userAgent, metadata: { kind, limit, used },
  });
}

export async function logEntitlementUpdated(
  orgId: number,
  userId: number,
  changes: Record<string, number>,
  ipAddress?: string,
  userAgent?: string,
): Promise<void> {
  await logEnterpriseAudit({
    orgId, userId, eventType: "ENTITLEMENT_UPDATED",
    description: "Entitlements updated",
    ipAddress, userAgent, metadata: { changes },
  });
}

export async function logUsageRecorded(
  orgId: number,
  userId: number,
  kind: string,
  quantity: number,
  ipAddress?: string,
  userAgent?: string,
): Promise<void> {
  await logEnterpriseAudit({
    orgId, userId, eventType: "USAGE_RECORDED",
    description: `Recorded ${quantity} ${kind} usage`,
    ipAddress, userAgent, metadata: { kind, quantity },
  });
}

export default {
  logOrgCreated,
  logOrgUpdated,
  logOrgSwitched,
  logOrgMemberRoleChanged,
  logSSOConfigured,
  logSSOLogin,
  logSSOLoginFailed,
  logConnectorOAuthAuthorized,
  logConnectorOAuthRevoked,
  logConnectorCredentialAccessed,
  logBillingCheckoutCreated,
  logBillingPortalOpened,
  logBillingWebhookReceived,
  logBillingLimitChecked,
  logBillingLimitExceeded,
  logEntitlementUpdated,
  logUsageRecorded,
};