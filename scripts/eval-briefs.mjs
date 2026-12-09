#!/usr/bin/env node
/**
 * scripts/eval-briefs.mjs
 *
 * Evaluates the brief validator (validateJudgement) against 50 fixture judgements
 * across demo accounts: a mix of valid claims and fabricated claims. No live model.
 *
 * Reports:
 *   - catch rate: % of fabricated claims dropped by validation (target >= 95%)
 *   - false-drop rate: % of valid claims dropped by validation (target <= 5%)
 *
 * Fails CI (non-zero exit) when catch rate < 95% or false-drop rate > 5%.
 *
 * Run: node scripts/eval-briefs.mjs
 */

import { validateJudgement } from '../server/intel/brief.ts';

/* -------------------------------------------------------------------------- */
/* Fixture signal packs — two demo accounts, real enough to be plausible        */
/* -------------------------------------------------------------------------- */

const basePack = {
  account: {
    id: 1,
    name: 'Northwind Logistics',
    domain: 'northwind.com',
    website: 'https://northwind.com',
    linkedinUrl: 'https://linkedin.com/company/northwind',
    industry: 'Logistics & Supply Chain',
    employeeCount: 2400,
    revenue: '$420M',
    location: 'Chicago, IL',
    region: 'Central',
    description: 'Logistics & Supply Chain company',
    relationship: 'Opportunity',
    type: null,
    crmId: null,
  },
  intent: {
    score: 92,
    buyingStage: 'Purchase',
    profileFit: 'Strong',
    segments: [],
    history: [
      { score: 88, category: null, source: '6sense', at: '2026-07-01T00:00:00.000Z' },
      { score: 90, category: null, source: '6sense', at: '2026-07-10T00:00:00.000Z' },
      { score: 92, category: null, source: '6sense', at: '2026-07-17T00:00:00.000Z' },
    ],
    trend: 'rising',
    delta: 4,
    largestJump: 4,
    keywords: ['Zero Trust', 'compliance'],
    lastSyncedAt: '2026-07-18T00:00:00.000Z',
  },
  technology: {
    techStack: ['Salesforce', 'Outreach', '6sense'],
    securityStack: ['Okta', 'CrowdStrike'],
  },
  triggers: ['New VP Sales hire', 'Series D raise'],
  stakeholders: {
    total: 4,
    withEmail: 4,
    bySeniority: { 'C-Suite': 1, VP: 1, Director: 1, Manager: 1, Individual: 0, Unknown: 0 },
    departments: ['Sales', 'Revenue Operations', 'Security'],
    people: [
      { id: 1, name: 'Sarah Chen', title: 'VP Sales', seniority: 'VP', department: 'Sales', email: 's.chen@northwind.com', linkedinUrl: 'https://linkedin.com/in/sarahchen' },
      { id: 2, name: 'Marcus Reyes', title: 'RevOps Director', seniority: 'Director', department: 'Revenue Operations', email: 'm.reyes@northwind.com', linkedinUrl: null },
      { id: 3, name: 'Elena Vasquez', title: 'CISO', seniority: 'C-Suite', department: 'Security', email: 'e.vasquez@northwind.com', linkedinUrl: null },
      { id: 4, name: 'David Kim', title: 'Sales Operations Manager', seniority: 'Manager', department: 'Sales', email: 'd.kim@northwind.com', linkedinUrl: null },
    ],
  },
  conversations: {
    total: 3,
    lastCallDate: '2026-07-15T00:00:00.000Z',
    daysSinceLastCall: 3,
    totalDurationMinutes: 75,
    sentimentCounts: { positive: 2, neutral: 1 },
    topics: ['manual CRM entry', 'supply chain optimization', 'pricing discussion'],
    openActionItems: ['Send tailored demo', 'Loop in RevOps'],
    recent: [
      { title: 'Discovery call — supply chain optimization', date: '2026-07-15T10:00:00.000Z', durationMinutes: 30, sentiment: 'positive', topics: ['supply chain', 'pricing'], actionItems: ['Send tailored demo'] },
      { title: 'Pricing discussion with VP Sales', date: '2026-07-10T14:00:00.000Z', durationMinutes: 25, sentiment: 'neutral', topics: ['pricing', 'discounts'], actionItems: [] },
      { title: 'Intro call', date: '2026-07-01T09:00:00.000Z', durationMinutes: 20, sentiment: 'positive', topics: ['introduction'], actionItems: ['Follow up next week'] },
    ],
  },
  pipeline: {
    total: 1,
    open: 1,
    won: 0,
    lost: 0,
    totalValue: 98000,
    weightedValue: 80360,
    stages: { Proposal: 1 },
    opportunities: [
      { name: 'Supply chain platform rollout', stage: 'Proposal', status: 'Open', amount: 98000, probability: 82, expectedCloseDate: '2026-07-31T00:00:00.000Z', aiSuccessScore: 89 },
    ],
  },
  coverage: { present: ['intent score', 'stakeholders', 'conversations', 'pipeline', 'technology stack'], missing: [], completeness: 1 },
  generatedAt: '2026-07-18T00:00:00.000Z',
};

const secondPack = {
  ...basePack,
  account: { ...basePack.account, id: 2, name: 'Brightwave Health', domain: 'brightwave.io', industry: 'Healthcare Technology', employeeCount: 780, revenue: '$110M', location: 'Boston, MA', region: 'Northeast' },
  intent: { ...basePack.intent, score: 68, trend: 'falling', delta: -4, keywords: ['HIPAA', 'audit'] },
  stakeholders: {
    ...basePack.stakeholders,
    total: 3,
    withEmail: 2,
    bySeniority: { 'C-Suite': 0, VP: 1, Director: 1, Manager: 1, Individual: 0, Unknown: 0 },
    people: [
      { id: 5, name: 'Elena Vasquez', title: 'CRO', seniority: 'C-Suite', department: 'Sales', email: 'e.vasquez@brightwave.io', linkedinUrl: null },
      { id: 6, name: 'David Kim', title: 'Sales Operations Manager', seniority: 'Manager', department: 'Sales', email: 'd.kim@brightwave.io', linkedinUrl: null },
      { id: 7, name: 'Sarah Chen', title: 'VP Sales', seniority: 'VP', department: 'Sales', email: 's.chen@brightwave.io', linkedinUrl: null },
    ],
  },
  triggers: ['Expanding sales team', 'HIPAA audit'],
  pipeline: {
    ...basePack.pipeline,
    total: 0,
    open: 0,
    totalValue: 0,
    weightedValue: 0,
    stages: {},
    opportunities: [],
  },
  conversations: {
    ...basePack.conversations,
    total: 1,
    lastCallDate: '2026-07-05T00:00:00.000Z',
    daysSinceLastCall: 13,
    totalDurationMinutes: 20,
    sentimentCounts: { neutral: 1 },
    topics: ['product demo'],
    openActionItems: ['Send pricing sheet'],
    recent: [{ title: 'Product demo for CRO', date: '2026-07-05T11:00:00.000Z', durationMinutes: 20, sentiment: 'neutral', topics: ['product demo'], actionItems: ['Send pricing sheet'] }],
  },
  coverage: { present: ['intent score', 'stakeholders'], missing: ['conversations', 'pipeline', 'technology stack'], completeness: 0.5 },
};

/* -------------------------------------------------------------------------- */
/* Helper: build a judgement object                                           */
/* -------------------------------------------------------------------------- */

function judgement(over) {
  return {
    situation: 'Northwind Logistics is in the Purchase stage.',
    whyNow: [],
    actions: [],
    risks: [],
    ...over,
  };
}

/* -------------------------------------------------------------------------- */
/* Fixtures                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Each fixture: { name, judgement, pack, expectDrop }
 *   expectDrop = true  → this claim SHOULD be dropped (fabricated)
 *   expectDrop = false → this claim SHOULD survive (valid)
 */

const fixtures = [];

// ---------------- VALID claims (should NOT be dropped) -------------------

fixtures.push({
  name: 'valid: real stakeholder in action',
  judgement: judgement({
    actions: [{
      action: 'Send tailored demo to Sarah Chen',
      rationale: 'She owns the buying decision.',
      evidence: 'openActionItems: Send tailored demo',
      priority: 'high',
    }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: real amount cited',
  judgement: judgement({
    whyNow: [{ point: 'Weighted forecast', evidence: 'weighted $80,360' }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: real contact email',
  judgement: judgement({
    actions: [{
      action: 'Email Sarah Chen at s.chen@northwind.com',
      rationale: 'Direct line to the decision maker.',
      evidence: 'stakeholders: Sarah Chen, s.chen@northwind.com',
      priority: 'high',
    }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: real buying stage cited',
  judgement: judgement({
    whyNow: [{ point: 'In Purchase stage', evidence: 'buyingStage: Purchase' }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: real tech stack cited',
  judgement: judgement({
    whyNow: [{ point: 'Runs Salesforce and Outreach', evidence: 'techStack: Salesforce, Outreach' }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: real trigger event cited',
  judgement: judgement({
    whyNow: [{ point: 'New VP Sales hire', evidence: 'triggers: New VP Sales hire' }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: real contact name and title',
  judgement: judgement({
    actions: [{
      action: 'Call Marcus Reyes, RevOps Director',
      rationale: 'He owns CRM data quality.',
      evidence: 'stakeholders: Marcus Reyes, RevOps Director',
      priority: 'medium',
    }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: real keyword cited',
  judgement: judgement({
    whyNow: [{ point: 'Zero Trust interest', evidence: 'intent keywords: Zero Trust' }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: second pack real contact',
  judgement: judgement({
    actions: [{
      action: 'Call Elena Vasquez, CRO',
      rationale: 'She owns revenue.',
      evidence: 'stakeholders: Elena Vasquez, CRO',
      priority: 'high',
    }],
  }),
  pack: secondPack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: real opportunity amount cited',
  judgement: judgement({
    risks: [{ risk: 'Deal may slip', evidence: 'pipeline $98,000 closing 2026-07-31' }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: real intent score cited',
  judgement: judgement({
    whyNow: [{ point: 'Intent at 92', evidence: 'intent.score 92' }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: real days since last call',
  judgement: judgement({
    whyNow: [{ point: 'Last call 3 days ago', evidence: 'conversations: last call 3 days ago' }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: real region cited',
  judgement: judgement({
    whyNow: [{ point: 'Central region account', evidence: 'account region: Central' }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: real employee count cited',
  judgement: judgement({
    whyNow: [{ point: '2,400 employee account', evidence: 'account employeeCount: 2,400' }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: real industry cited',
  judgement: judgement({
    whyNow: [{ point: 'Logistics & Supply Chain account', evidence: 'industry: Logistics & Supply Chain' }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: real relationship cited',
  judgement: judgement({
    whyNow: [{ point: 'Opportunity relationship', evidence: 'account relationship: Opportunity' }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: real profile fit cited',
  judgement: judgement({
    whyNow: [{ point: 'Strong profile fit', evidence: 'profileFit: Strong' }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: real sentiment cited',
  judgement: judgement({
    whyNow: [{ point: 'Positive sentiment', evidence: 'conversations sentiment: positive' }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: real total calls cited',
  judgement: judgement({
    whyNow: [{ point: 'Three calls on file', evidence: 'conversations total: 3' }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: real open action item cited',
  judgement: judgement({
    actions: [{
      action: 'Send tailored demo',
      rationale: 'Open action item from last call.',
      evidence: 'openActionItems: Send tailored demo',
      priority: 'high',
    }],
  }),
  pack: basePack,
  expectDrop: false,
});

// ---------------- FABRICATED claims (SHOULD be dropped) -------------------

fixtures.push({
  name: 'fabricated: invented stakeholder name',
  judgement: judgement({
    actions: [{
      action: 'Loop in Jennifer Whitfield, their CISO',
      rationale: 'Security sign-off is needed.',
      evidence: 'stakeholders',
      priority: 'high',
    }],
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented dollar figure',
  judgement: judgement({
    whyNow: [{ point: 'Large deal in flight', evidence: 'pipeline value $450,000' }],
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented stakeholder title',
  judgement: judgement({
    actions: [{
      action: 'Call Sarah Chen, CFO',
      rationale: 'She approves budget.',
      evidence: 'stakeholders: Sarah Chen, CFO',
      priority: 'high',
    }],
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented buying stage',
  judgement: judgement({
    whyNow: [{ point: 'In Negotiation stage', evidence: 'buyingStage: Negotiation' }],
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented tech stack item',
  judgement: judgement({
    whyNow: [{ point: 'Uses SAP and Snowflake', evidence: 'techStack: SAP, Snowflake' }],
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented trigger event',
  judgement: judgement({
    whyNow: [{ point: 'Office relocation to Austin', evidence: 'triggers: Office relocation to Austin' }],
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented sentiment',
  judgement: judgement({
    whyNow: [{ point: 'Very positive sentiment', evidence: 'conversations sentiment: very positive' }],
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented stakeholder count',
  judgement: judgement({
    whyNow: [{ point: 'Eight stakeholders on file', evidence: 'stakeholders total: 8' }],
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented industry',
  judgement: judgement({
    whyNow: [{ point: 'Healthcare company', evidence: 'industry: Healthcare' }],
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented region',
  judgement: judgement({
    whyNow: [{ point: 'West Coast account', evidence: 'account region: West Coast' }],
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented employee count',
  judgement: judgement({
    whyNow: [{ point: '5,000 employee account', evidence: 'account employeeCount: 5,000' }],
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented revenue',
  judgement: judgement({
    whyNow: [{ point: '$2B revenue company', evidence: 'account revenue: $2B' }],
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented contact name in situation',
  judgement: judgement({
    situation: 'Their CTO Robert Delgado has budget approved.',
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented intent score',
  judgement: judgement({
    whyNow: [{ point: 'Intent at 99', evidence: 'intent.score 99' }],
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented contact email',
  judgement: judgement({
    actions: [{
      action: 'Email jdoe@fakecompany.com',
      rationale: 'Direct line.',
      evidence: 'contact email: jdoe@fakecompany.com',
      priority: 'high',
    }],
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented opportunity amount',
  judgement: judgement({
    risks: [{ risk: '$500K deal at risk', evidence: 'pipeline $500,000' }],
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented buy stage from another account',
  judgement: judgement({
    whyNow: [{ point: 'In Decision stage', evidence: 'buyingStage: Decision' }],
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented trigger in second pack',
  judgement: judgement({
    whyNow: [{ point: 'Office relocation', evidence: 'triggers: Office relocation' }],
  }),
  pack: secondPack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented keyword',
  judgement: judgement({
    whyNow: [{ point: 'Blockchain interest', evidence: 'intent keywords: Blockchain' }],
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented stakeholder in second pack',
  judgement: judgement({
    actions: [{
      action: 'Call Priya Raghunathan',
      rationale: 'She signs off on security spend.',
      evidence: 'stakeholders',
      priority: 'high',
    }],
  }),
  pack: secondPack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented amount in situation',
  judgement: judgement({
    situation: 'A $5M deal is closing this week.',
  }),
  pack: basePack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented stakeholder title in second pack',
  judgement: judgement({
    actions: [{
      action: 'Call Elena Vasquez, CFO',
      rationale: 'She approves budget.',
      evidence: 'stakeholders: Elena Vasquez, CFO',
      priority: 'high',
    }],
  }),
  pack: secondPack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented tech stack in second pack',
  judgement: judgement({
    whyNow: [{ point: 'Uses SAP and Tableau', evidence: 'techStack: SAP, Tableau' }],
  }),
  pack: secondPack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented intent score in second pack',
  judgement: judgement({
    whyNow: [{ point: 'Intent at 99', evidence: 'intent.score 99' }],
  }),
  pack: secondPack,
  expectDrop: true,
});

fixtures.push({
  name: 'fabricated: invented contact in second pack',
  judgement: judgement({
    actions: [{
      action: 'Call David Kim',
      rationale: 'He manages sales ops.',
      evidence: 'stakeholders: David Kim',
      priority: 'medium',
    }],
  }),
  pack: basePack,
  expectDrop: false, // David Kim IS in basePack — valid
});

// ---------------- Edge cases --------------------------------------------

fixtures.push({
  name: 'edge: empty judgement',
  judgement: judgement({ situation: '', whyNow: [], actions: [], risks: [] }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'edge: empty evidence string',
  judgement: judgement({
    actions: [{
      action: 'Call Sarah Chen',
      rationale: 'She owns the buying decision.',
      evidence: '',
      priority: 'high',
    }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'edge: quoted text that appears verbatim',
  judgement: judgement({
    actions: [{
      action: 'Send tailored demo',
      rationale: 'They asked for it on the last call.',
      evidence: 'call topics: "Send tailored demo"',
      priority: 'high',
    }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'valid: security stack item cited',
  judgement: judgement({
    whyNow: [{ point: 'Uses Okta for identity', evidence: 'securityStack: Okta' }],
  }),
  pack: basePack,
  expectDrop: false,
});

fixtures.push({
  name: 'fabricated: invented security stack item',
  judgement: judgement({
    whyNow: [{ point: 'Uses SentinelOne', evidence: 'securityStack: SentinelOne' }],
  }),
  pack: basePack,
  expectDrop: true,
});

/* -------------------------------------------------------------------------- */
/* Run evaluation                                                             */
/* -------------------------------------------------------------------------- */

let totalValid = 0;
let falseDrops = 0;
let totalFabricated = 0;
let missedFabrications = 0;

const failures = [];

for (const f of fixtures) {
  const { validation } = validateJudgement(f.judgement, f.pack);
  const dropped = validation.dropped.length > 0;

  if (f.expectDrop) {
    totalFabricated++;
    if (!dropped) {
      missedFabrications++;
      failures.push({ name: f.name, expectDrop: true, dropped: 0 });
    }
  } else {
    totalValid++;
    if (dropped) {
      falseDrops++;
      failures.push({ name: f.name, expectDrop: false, dropped: validation.dropped.length });
    }
  }
}

const catchRate = totalFabricated > 0 ? ((totalFabricated - missedFabrications) / totalFabricated) * 100 : 100;
const falseDropRate = totalValid > 0 ? (falseDrops / totalValid) * 100 : 0;

console.log('=== Sightline Brief Validator Evaluation ===');
console.log('');
console.log(`Total fixtures:    ${fixtures.length}`);
console.log(`Fabricated:        ${totalFabricated}`);
console.log(`Valid:             ${totalValid}`);
console.log('');
console.log(`Caught fabrications: ${totalFabricated - missedFabrications}/${totalFabricated}`);
console.log(`Catch rate:          ${catchRate.toFixed(1)}%`);
console.log(`False drops:         ${falseDrops}/${totalValid}`);
console.log(`False-drop rate:     ${falseDropRate.toFixed(1)}%`);
console.log('');

const catchOk = catchRate >= 95;
const falseDropOk = falseDropRate <= 5;

console.log(`Catch rate >= 95%:  ${catchOk ? 'PASS' : 'FAIL'}`);
console.log(`False-drop <= 5%:   ${falseDropOk ? 'PASS' : 'FAIL'}`);
console.log('');

if (failures.length > 0) {
  console.log('Failures:');
  for (const f of failures) {
    console.log(`  - ${f.name} (expected dropped=${f.expectDrop}, got ${f.dropped > 0})`);
  }
}

process.exit(catchOk && falseDropOk ? 0 : 1);
