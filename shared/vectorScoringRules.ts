/**
 * Single source of truth for VECTOR score weights, tier cutoffs, and dimension
 * rubrics enforced by `calculateVectorScores` in `server/vectorScoring.ts`.
 */
export const VECTOR_WEIGHTS = {
  conversion: 0.35,
  timing: 0.25,
  strategic: 0.25,
  engagement: 0.15,
} as const;

export const VECTOR_TIER_THRESHOLDS = [
  { tier: 1, min: 80, label: "Tier 1 (80+)" },
  { tier: 2, min: 65, label: "Tier 2 (65–79)" },
  { tier: 3, min: 50, label: "Tier 3 (50–64)" },
  { tier: 4, min: 35, label: "Tier 4 (35–49)" },
  { tier: 5, min: 20, label: "Tier 5 (20–34)" },
  { tier: 6, min: 0, label: "Tier 6 (<20)" },
] as const;

export const VECTOR_DIMENSIONS = [
  {
    key: "conversion",
    label: "Conversion",
    weightPct: 35,
    summary: "Intent score (up to 50) + buying stage (up to 30) + relationship (up to 20)",
  },
  {
    key: "timing",
    label: "Timing",
    weightPct: 25,
    summary: "Intent band (up to 50) + temperature (up to 30) + call recency (up to 20)",
  },
  {
    key: "strategic",
    label: "Strategic",
    weightPct: 25,
    summary: "Employee size (up to 40) + industry fit (up to 30) + competitor stack (up to 30)",
  },
  {
    key: "engagement",
    label: "Engagement",
    weightPct: 15,
    summary: "Contacts (up to 25) + calls (up to 25) + recency (up to 25) + activities (up to 25)",
  },
] as const;

export const VECTOR_FORMULA_SUMMARY =
  "Composite = 35% Conversion + 25% Timing + 25% Strategic + 15% Engagement · Tiers: T1 ≥80, T2 ≥65, T3 ≥50, T4 ≥35";
