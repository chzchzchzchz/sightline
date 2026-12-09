/**
 * The integration registry — one declarative description of every connector,
 * what it needs, and how to tell whether what you supplied is plausible.
 *
 * This exists because the failure mode we cannot afford is a *silent* one: a
 * key that is present but wrong looks exactly like a key that is right, until
 * a sync quietly returns nothing hours later. Every rule below turns one of
 * those silent failures into a specific sentence at setup time.
 *
 * Rules are deliberately conservative. They reject things that are definitely
 * wrong (a placeholder, a pasted quote, a Slack URL pointing at Discord) and
 * stay quiet about anything merely unusual — a false "your key is broken" is
 * worse than no check at all.
 */

export type EnvSpec = {
  name: string;
  /** Optional vars still get format-checked when present. */
  required?: boolean;
  /** Human answer to "where do I get this?" */
  hint: string;
  /** Must match if set. */
  pattern?: RegExp;
  /** Explains the pattern in words when it fails. */
  expected?: string;
  /** Minimum sane length, for opaque tokens with no fixed shape. */
  minLength?: number;
  /** Treated as "not really set". Compared case-insensitively. */
  placeholders?: string[];
  secret?: boolean;
};

export type ConnectorSpec = {
  key: string;
  name: string;
  category: "data" | "crm" | "engagement" | "alerts" | "automation";
  /** What the app can do once this is configured. */
  capability: string;
  docs: string;
  env: EnvSpec[];
  /**
   * Some connectors accept alternative credential sets (e.g. password OR PKI).
   * Each inner array is one sufficient combination of env var names.
   */
  anyOf?: string[][];
};

/** Values people leave behind from a copied template. */
const COMMON_PLACEHOLDERS = [
  "changeme",
  "change-this",
  "your-key-here",
  "your_api_key",
  "xxx",
  "todo",
  "replace-me",
];

export const CONNECTORS: ConnectorSpec[] = [
  // ---- Data sources -------------------------------------------------------
  {
    key: "sixsense",
    name: "6sense",
    category: "data",
    capability: "Pull buying stage, intent score and firmographics per account",
    docs: "https://api-docs.6sense.com/",
    env: [
      {
        name: "SIXSENSE_API_KEY",
        required: true,
        hint: "6sense app → Settings → API Tokens",
        minLength: 16,
        secret: true,
      },
    ],
  },
  {
    key: "clay",
    name: "Clay",
    category: "data",
    capability: "Receive enriched rows from a Clay table, and push rows back",
    docs: "https://www.clay.com/university",
    env: [
      {
        name: "CLAY_WEBHOOK_SECRET",
        required: true,
        hint: "A secret you invent; Clay sends it back so we can trust the payload",
        minLength: 12,
        secret: true,
      },
      {
        name: "CLAY_WEBHOOK_URL",
        hint: "Clay table → Add webhook → copy the URL (only needed to push out)",
        pattern: /^https:\/\/.+/i,
        expected: "an https:// URL from your Clay table",
      },
    ],
  },
  {
    key: "salesforce",
    name: "Salesforce",
    category: "crm",
    capability: "Two-way account and contact sync",
    docs: "https://developer.salesforce.com/docs/apis",
    env: [
      { name: "SALESFORCE_CLIENT_ID", required: true, hint: "Connected App → Consumer Key" },
      { name: "SALESFORCE_CLIENT_SECRET", required: true, hint: "Connected App → Consumer Secret", secret: true },
      {
        name: "SALESFORCE_INSTANCE_URL",
        required: true,
        hint: "e.g. https://yourorg.my.salesforce.com",
        pattern: /^https:\/\/[^\s]+\.(salesforce|force)\.com\/?$/i,
        expected: "https://<yourorg>.my.salesforce.com",
      },
    ],
  },
  {
    key: "gong",
    name: "Gong",
    category: "data",
    capability: "Pull call recordings and transcripts",
    docs: "https://gong.app.gong.io/settings/api",
    env: [{ name: "GONG_API_KEY", required: true, hint: "Gong → Settings → API", minLength: 16, secret: true }],
  },

  // ---- Alerts -------------------------------------------------------------
  {
    key: "slack",
    name: "Slack",
    category: "alerts",
    capability: "Post hot-lead alerts to a channel",
    docs: "https://api.slack.com/messaging/webhooks",
    env: [
      {
        name: "SLACK_WEBHOOK_URL",
        required: true,
        hint: "Slack app → Incoming Webhooks → Add New Webhook",
        pattern: /^https:\/\/hooks\.slack\.com\/services\//i,
        expected: "https://hooks.slack.com/services/...",
        secret: true,
      },
    ],
  },
];

export { COMMON_PLACEHOLDERS };
