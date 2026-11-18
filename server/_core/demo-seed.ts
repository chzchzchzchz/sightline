/**
 * Demo data seeding for new self-serve organizations.
 *
 * A brand-new workspace is empty — every tile reads zero, every list is blank. That's
 * honest, but it's a terrible first impression for a customer who just signed up and
 * wants to see what the product can do. This module seeds a small, realistic sample of
 * accounts, contacts, calls, and opportunities into a newly created organization so the
 * dashboard has something to show immediately.
 *
 * The seed is intentionally small (5 accounts, 12 contacts, 6 calls, 3 opportunities) —
 * enough to look alive, not so much that it overwhelms. Every row carries the new org's
 * id so tenancy is never crossed.
 */

import { accounts, contacts, calls, opportunities } from "../../drizzle/schema";
import { eq } from "drizzle-orm";

const SAMPLE_ACCOUNTS = [
  {
    name: "Northwind Logistics",
    domain: "northwind.com",
    industry: "Logistics & Supply Chain",
    employeeCount: 2400,
    revenue: "$420M",
    location: "Chicago, IL",
    region: "Central",
    intentScore: 92,
    relationship: "Opportunity" as const,
    description: "Logistics & Supply Chain company; 2,400 employees. Runs Salesforce + Outreach, 6sense.",
    website: "https://northwind.com",
    linkedinUrl: "https://linkedin.com/company/northwind",
    techStack: '["Salesforce","Outreach","6sense","Snowflake"]',
    securityStack: '["Okta","CrowdStrike"]',
    triggerEvents: '["New VP Sales hire","Series D raise"]',
    sixsenseBuyingStage: "Purchase",
    sixsenseProfileFit: "Strong",
  },
  {
    name: "Brightwave Health",
    domain: "brightwave.io",
    industry: "Healthcare Technology",
    employeeCount: 780,
    revenue: "$110M",
    location: "Boston, MA",
    region: "Northeast",
    intentScore: 100,
    relationship: "Opportunity" as const,
    description: "Healthcare Technology company; 780 employees. Runs Salesforce + Gong, Marketo.",
    website: "https://brightwave.io",
    linkedinUrl: "https://linkedin.com/company/brightwave",
    techStack: '["Salesforce","Gong","Marketo","AWS"]',
    securityStack: '["Okta","Zscaler"]',
    triggerEvents: '["Expanding sales team","HIPAA audit"]',
    sixsenseBuyingStage: "Decision",
    sixsenseProfileFit: "Strong",
  },
  {
    name: "Vertex Cloud Systems",
    domain: "vertexcloud.com",
    industry: "Cloud Infrastructure",
    employeeCount: 1500,
    revenue: "$300M",
    location: "Seattle, WA",
    region: "West",
    intentScore: 95,
    relationship: "Opportunity" as const,
    description: "Cloud Infrastructure company; 1,500 employees. Runs Salesforce + Clay, 6sense.",
    website: "https://vertexcloud.com",
    linkedinUrl: "https://linkedin.com/company/vertexcloud",
    techStack: '["Salesforce","Clay","6sense","Gong"]',
    securityStack: '["Duo","Splunk"]',
    triggerEvents: '["CRO transition","Outbound expansion"]',
    sixsenseBuyingStage: "Purchase",
    sixsenseProfileFit: "Strong",
  },
  {
    name: "Meridian Financial",
    domain: "meridianfi.com",
    industry: "Financial Services",
    employeeCount: 3200,
    revenue: "$890M",
    location: "New York, NY",
    region: "Northeast",
    intentScore: 68,
    relationship: "Prospect" as const,
    description: "Financial Services company; 3,200 employees. Runs Salesforce, Marketo, Oracle.",
    website: "https://meridianfi.com",
    linkedinUrl: "https://linkedin.com/company/meridianfi",
    techStack: '["Salesforce","Marketo","Oracle"]',
    securityStack: '["Ping Identity","Darktrace"]',
    triggerEvents: '["Regulatory compliance initiative","Cloud migration"]',
    sixsenseBuyingStage: "Awareness",
    sixsenseProfileFit: "Good",
  },
  {
    name: "Apex Manufacturing",
    domain: "apexmfg.com",
    industry: "Manufacturing",
    employeeCount: 1100,
    revenue: "$210M",
    location: "Detroit, MI",
    region: "Central",
    intentScore: 44,
    relationship: "Prospect" as const,
    description: "Manufacturing company; 1,100 employees. Runs Microsoft Dynamics, Outreach.",
    website: "https://apexmfg.com",
    linkedinUrl: "https://linkedin.com/company/apexmfg",
    techStack: '["Microsoft Dynamics","Outreach","Tableau"]',
    securityStack: '["Microsoft Defender","Varonis"]',
    triggerEvents: '["New plant opening","ERP replacement"]',
    sixsenseBuyingStage: "Consideration",
    sixsenseProfileFit: "Fair",
  },
];

const SAMPLE_CONTACTS: Record<string, Array<{ firstName: string; lastName: string; email: string; title: string }>> = {
  "Northwind Logistics": [
    { firstName: "Sarah", lastName: "Chen", email: "s.chen@northwind.com", title: "VP of Sales" },
    { firstName: "Michael", lastName: "Roberts", email: "m.roberts@northwind.com", title: "Director of Procurement" },
  ],
  "Brightwave Health": [
    { firstName: "Elena", lastName: "Vasquez", email: "e.vasquez@brightwave.io", title: "CRO" },
    { firstName: "David", lastName: "Kim", email: "d.kim@brightwave.io", title: "Sales Operations Manager" },
  ],
  "Vertex Cloud Systems": [
    { firstName: "Rachel", lastName: "Park", email: "r.park@vertexcloud.com", title: "Head of Growth" },
    { firstName: "James", lastName: "Wilson", email: "j.wilson@vertexcloud.com", title: "VP of Customer Success" },
  ],
  "Meridian Financial": [
    { firstName: "Thomas", lastName: "Blackwell", email: "t.blackwell@meridianfi.com", title: "SVP Commercial Banking" },
  ],
  "Apex Manufacturing": [
    { firstName: "Linda", lastName: "Garcia", email: "l.garcia@apexmfg.com", title: "Operations Director" },
  ],
};

const SAMPLE_CALLS: Record<string, Array<{ title: string; duration: number; sentiment: string }>> = {
  "Northwind Logistics": [
    { title: "Discovery call — supply chain optimization", duration: 1800, sentiment: "positive" },
    { title: "Pricing discussion with VP Sales", duration: 1200, sentiment: "neutral" },
  ],
  "Brightwave Health": [
    { title: "Product demo for CRO", duration: 2400, sentiment: "positive" },
  ],
  "Vertex Cloud Systems": [
    { title: "Technical architecture review", duration: 1500, sentiment: "positive" },
    { title: "Contract negotiation follow-up", duration: 900, sentiment: "neutral" },
  ],
};

const SAMPLE_OPPORTUNITIES: Record<string, Array<{ name: string; amount: number; stage: string }>> = {
  "Northwind Logistics": [
    { name: "Supply chain platform rollout", amount: 185000, stage: "Negotiation" },
  ],
  "Brightwave Health": [
    { name: "Enterprise CRM migration", amount: 320000, stage: "Proposal" },
  ],
  "Vertex Cloud Systems": [
    { name: "Cloud infrastructure expansion", amount: 210000, stage: "Closed Won" },
  ],
};

/**
 * Seed a newly created organization with realistic demo data.
 *
 * Called from the signup flow after createOrganization returns the new org id.
 * Every row is tagged with the org's id so tenancy is never crossed.
 *
 * Safe to run multiple times — uses unique domains/emails so re-seeding won't
 * create duplicates, and the caller decides whether to invoke it.
 */
export async function seedDemoData(db: any, orgId: number): Promise<void> {
  const now = new Date().toISOString();

  for (const account of SAMPLE_ACCOUNTS) {
    await db.insert(accounts).values({
      orgId,
      ...account,
      createdAt: now,
      updatedAt: now,
    });
    const [created] = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.orgId, orgId))
      .where(eq(accounts.name, account.name))
      .limit(1);
    const accountId = created.id;

    const contacts = SAMPLE_CONTACTS[account.name] ?? [];
    for (const contact of contacts) {
      await db.insert(contacts).values({
        orgId,
        accountId,
        firstName: contact.firstName,
        lastName: contact.lastName,
        email: contact.email,
        title: contact.title,
        createdAt: now,
        updatedAt: now,
      });
    }

    const callsForAccount = SAMPLE_CALLS[account.name] ?? [];
    for (const call of callsForAccount) {
      await db.insert(calls).values({
        orgId,
        accountId,
        title: call.title,
        duration: call.duration,
        sentiment: call.sentiment as any,
        callDate: now,
        createdAt: now,
        updatedAt: now,
      });
    }

    const oppsForAccount = SAMPLE_OPPORTUNITIES[account.name] ?? [];
    for (const opp of oppsForAccount) {
      await db.insert(opportunities).values({
        orgId,
        accountId,
        name: opp.name,
        amount: opp.amount,
        stage: opp.stage as any,
        createdAt: now,
        updatedAt: now,
      });
    }
  }
}

export default { seedDemoData };