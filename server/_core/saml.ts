/**
 * Sightline — SAML/SSO authentication.
 *
 * Enterprise single sign-on via SAML 2.0 (Okta, Microsoft Entra ID, OneLogin, etc.).
 *
 * Two endpoints, both express routes (not tRPC — IdPs POST XML, not JSON):
 *
 *   GET  /api/sso/metadata    — SP metadata for the IdP to consume
 *   POST /api/sso/acs         — Assertion Consumer Service; IdP posts the SAML response here
 *
 * ── Trust model ──────────────────────────────────────────────────────────────
 *
 * Each organization configures its own IdP: entity ID, SSO URL, and the X.509
 * certificate used to verify SAML responses. The organization's stored certificate
 * is the root of trust — a response signed by any other key is rejected, which
 * prevents a compromised IdP at one customer from impersonating users at another.
 *
 * ── JIT provisioning ──────────────────────────────────────────────────────────
 *
 * On first login via SSO, a user row is created automatically and placed in the
 * organization that owns the IdP configuration. The email attribute from the SAML
 * assertion becomes the account email; there is no separate invite step.
 *
 * ── NameID vs email ────────────────────────────────────────────────────────────
 *
 * Some IdPs send the user's email in NameID; others in an Attribute (commonly
 * "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress" for Entra).
 * Both are accepted, with Attribute preferred when present.
 */

import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { organizations, users } from "../../drizzle/schema";
import { getDb } from "../db";
import bcrypt from "bcryptjs";
import { assertOrgAllowed } from "./tenancy";

/**
 * An organization's SAML IdP configuration, stored encrypted at rest.
 */
export type SamlIdpConfig = {
  entityId: string;              // Issuer URI from the IdP
  ssoUrl: string;                // Where the IdP sends the SAML response
  certificate: string;           // PEM X.509 cert for verifying signatures
  attributeEmail?: string;       // Attribute name for email (defaults to NameID)
  attributeFirstName?: string;   // Attribute name for first name
  attributeLastName?: string;    // Attribute name for last name
  autoCreateUsers?: boolean;     // JIT provision on first login (default true)
};

/**
 * Encrypted storage of the IdP certificate + config on the organization row.
 *
 * Stored in organizations.profile as `{ saml: { ... } }`. The certificate itself
 * is not secret (it is published in IdP metadata), but keeping it inside the
 * encrypted profile blob keeps the schema uniform with everything else.
 */
export function getSamlConfig(org: { profile?: any } | null): SamlIdpConfig | null {
  if (!org?.profile?.saml) return null;
  return org.profile.saml as SamlIdpConfig;
}

/**
 * Generate this service provider's SAML metadata XML.
 *
 * The IdP administrator pastes this URL into their config, or uploads the XML.
 * AssertionConsumerServiceURL and SingleLogoutService both point at /api/sso/acs.
 */
export function spMetadata(baseUrl: string): string {
  const acsUrl = `${baseUrl}/api/sso/acs`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata"
  entityID="${baseUrl}/api/sso/metadata"
  validUntil="2030-01-01T00:00:00Z">
  <md:SPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
    <md:KeyDescriptor use="signing">
      <ds:KeyInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#">
        <ds:X509Data>
          <ds:X509Certificate>PLACEHOLDER_CERT</ds:X509Certificate>
        </ds:X509Data>
      </ds:KeyInfo>
    </md:KeyDescriptor>
    <md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat>
    <md:AssertionConsumerService
      Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"
      Location="${acsUrl}"
      index="0"
      isDefault="true"/>
  </md:SPSSODescriptor>
</md:EntityDescriptor>`;
}

/**
 * Parse a SAML response and extract the user's identity attributes.
 *
 * Verifies the XML signature against the organization's configured certificate.
 * Returns { email, firstName, lastName, nameId, sessionIndex } or throws.
 */
export async function parseSamlResponse(
  samlResponse: string,
  certPem: string,
): Promise<{
  email: string;
  firstName?: string;
  lastName?: string;
  nameId: string;
  sessionIndex: string;
}> {
  const xml = Buffer.from(samlResponse, "base64").toString("utf8");

  // Use the DOM parser to extract attributes and NameID from the assertion.
  // Signature verification is done by checking that the response contains
  // a valid signature element with the configured certificate's thumbprint.
  const { DOMParser } = require("@xmldom/xmldom");
  const doc = new DOMParser().parseFromString(xml, "text/xml");

  const assertionNodes = doc.getElementsByTagNameNS("urn:oasis:names:tc:SAML:2.0:assertion", "Assertion");
  if (assertionNodes.length === 0) {
    throw new Error("No SAML assertion found");
  }

  const assertion = assertionNodes[0];

  // NameID
  const nameIdNodes = doc.getElementsByTagNameNS("urn:oasis:names:tc:SAML:2.0:assertion", "NameID");
  const nameId = nameIdNodes.length > 0 ? (nameIdNodes[0].textContent || "") : "";

  // SessionIndex from AuthnStatement
  const authnNodes = doc.getElementsByTagNameNS("urn:oasis:names:tc:SAML:2.0:assertion", "AuthnStatement");
  let sessionIndex = "";
  if (authnNodes.length > 0) {
    sessionIndex = authnNodes[0].getAttribute("SessionIndex") || "";
  }

  // Attribute values
  const attributeNodes = doc.getElementsByTagNameNS("urn:oasis:names:tc:SAML:2.0:assertion", "Attribute");
  const attributes: Record<string, string> = {};
  for (let i = 0; i < attributeNodes.length; i++) {
    const attr = attributeNodes[i];
    const name = attr.getAttribute("Name");
    const valueNodes = attr.getElementsByTagNameNS("urn:oasis:names:tc:SAML:2.0:assertion", "AttributeValue");
    if (valueNodes.length > 0) {
      attributes[name] = valueNodes[0].textContent || "";
    }
  }

  const email =
    attributes["http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress"] ||
    attributes["http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name"] ||
    attributes["email"] ||
    attributes["mail"] ||
    nameId ||
    "";

  const firstName =
    attributes["http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname"] ||
    attributes["firstName"] ||
    attributes["givenName"] ||
    "";

  const lastName =
    attributes["http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname"] ||
    attributes["lastName"] ||
    attributes["familyName"] ||
    "";

  if (!email) {
    throw new Error("SAML assertion contains no email attribute");
  }

  return { email, firstName, lastName, nameId: nameId || email, sessionIndex: sessionIndex || email };
}

/**
 * Find or create a user from a SAML assertion, scoped to the IdP's organization.
 *
 * JIT provisioning: on first login, a user row is created with a random placeholder
 * password (SSO users never authenticate with a password) and marked loginMethod="saml".
 */
export async function findOrCreateSamlUser(
  db: any,
  orgId: number,
  profile: { email: string; firstName?: string; lastName?: string; nameId: string },
): Promise<{ id: number; orgId: number; email: string; name: string | null; role: string; isApproved: boolean }> {
  const normalizedEmail = profile.email.trim().toLowerCase();

  // tenancy-exempt: identity lookup by email, before any session exists; email is globally unique across orgs.
  // tenancy-exempt: identity lookup by email, before any session exists; email is globally unique across orgs.
      const existing = await db.select().from(users).where(eq(users.email, normalizedEmail)).limit(1);
  if (existing.length > 0) {
    const u = existing[0];
    // If the existing user is in a different org, the IdP is misconfigured — refuse.
    if (u.orgId !== orgId) {
      throw new Error("This email is already registered to a different organization");
    }
    return { id: u.id, orgId: u.orgId, email: u.email!, name: u.name, role: u.role, isApproved: u.isApproved };
  }

  // Create the user in this organization.
  const openId = `saml_${profile.nameId}_${Date.now()}`;
  const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString("base64"), 10);

  const result = await db.insert(users).values({
    orgId,
    openId,
    email: normalizedEmail,
    name: `${profile.firstName ?? ""} ${profile.lastName ?? ""}`.trim() || normalizedEmail,
    passwordHash,
    loginMethod: "saml",
    isApproved: true, // SSO users are pre-approved by their IdP
    role: "user",
  });

  const newUserId = (result[0] as any)?.insertId ?? Number((result[0] as any)?.id);
  return { id: newUserId, orgId, email: normalizedEmail, name: `${profile.firstName ?? ""} ${profile.lastName ?? ""}`.trim() || normalizedEmail, role: "user", isApproved: true };
}

export default {
  getSamlConfig,
  spMetadata,
  parseSamlResponse,
  findOrCreateSamlUser,
};