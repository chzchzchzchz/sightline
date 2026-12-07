import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { Plug, CheckCircle2, Circle, Send, AlertTriangle } from "lucide-react";

type StatusKey =
  | "slack" | "discord" | "teams" | "googleChat" | "hubspot" | "notion"
  | "linear" | "intercom" | "airtable" | "pipedrive" | "apollo"
  | "twilio" | "segment" | "salesloft" | "outreach" | "calendly"
  | "asana" | "clickup" | "pagerduty" | "zoominfo";

const CONNECTORS: { key: StatusKey; name: string; blurb: string; env: string; webhook?: boolean }[] = [
  { key: "slack", name: "Slack", blurb: "Post hot-lead alerts to a channel", env: "SLACK_WEBHOOK_URL", webhook: true },
  { key: "discord", name: "Discord", blurb: "Post alerts to a channel webhook", env: "DISCORD_WEBHOOK_URL", webhook: true },
  { key: "teams", name: "Microsoft Teams", blurb: "Post a MessageCard to a channel", env: "TEAMS_WEBHOOK_URL", webhook: true },
  { key: "googleChat", name: "Google Chat", blurb: "Post to a space webhook", env: "GOOGLE_CHAT_WEBHOOK_URL", webhook: true },
  { key: "hubspot", name: "HubSpot", blurb: "Create/update contacts (CRM v3)", env: "HUBSPOT_ACCESS_TOKEN" },
  { key: "notion", name: "Notion", blurb: "Export accounts into a database", env: "NOTION_TOKEN + NOTION_DATABASE_ID" },
  { key: "linear", name: "Linear", blurb: "Create follow-up issues", env: "LINEAR_API_KEY + LINEAR_TEAM_ID" },
  { key: "intercom", name: "Intercom", blurb: "Sync leads", env: "INTERCOM_ACCESS_TOKEN" },
  { key: "airtable", name: "Airtable", blurb: "Create records in a base", env: "AIRTABLE_TOKEN + BASE + TABLE" },
  { key: "pipedrive", name: "Pipedrive", blurb: "Create deals", env: "PIPEDRIVE_API_TOKEN + DOMAIN" },
  { key: "apollo", name: "Apollo.io", blurb: "Enrich people by email", env: "APOLLO_API_KEY" },
  { key: "zoominfo", name: "ZoomInfo", blurb: "Enrich companies and find contacts", env: "ZOOMINFO_USERNAME + PASSWORD (or CLIENT_ID + PRIVATE_KEY)" },
  { key: "twilio", name: "Twilio", blurb: "Send SMS alerts", env: "TWILIO_ACCOUNT_SID + AUTH_TOKEN + FROM" },
  { key: "segment", name: "Segment", blurb: "Track analytics events", env: "SEGMENT_WRITE_KEY" },
  { key: "salesloft", name: "Salesloft", blurb: "Create people (engagement)", env: "SALESLOFT_API_KEY" },
  { key: "outreach", name: "Outreach", blurb: "Create prospects", env: "OUTREACH_ACCESS_TOKEN" },
  { key: "calendly", name: "Calendly", blurb: "Connect scheduling account", env: "CALENDLY_API_KEY" },
  { key: "asana", name: "Asana", blurb: "Create follow-up tasks", env: "ASANA_ACCESS_TOKEN + WORKSPACE_ID" },
  { key: "clickup", name: "ClickUp", blurb: "Create tasks in a list", env: "CLICKUP_API_TOKEN + LIST_ID" },
  { key: "pagerduty", name: "PagerDuty", blurb: "Trigger alerts", env: "PAGERDUTY_ROUTING_KEY" },
];

export default function Integrations() {
  const { data: status, isLoading } = trpc.integrations.status.useQuery();
  // Preflight explains *why* a connector isn't working, rather than leaving a
  // grey dot that looks identical for "no key" and "wrong key".
  const { data: preflight } = trpc.integrations.preflight.useQuery();
  const slack = trpc.integrations.slackNotify.useMutation();
  const discord = trpc.integrations.discordNotify.useMutation();
  const teams = trpc.integrations.teamsNotify.useMutation();
  const googleChat = trpc.integrations.googleChatNotify.useMutation();
  const [urls, setUrls] = useState<Record<string, string>>({});

  // Gong is the one connector here that can be checked for real rather than by the
  // shape of its key: testConnection spends an authenticated request. A well-formed
  // but revoked key looks perfect to preflight and fails here.
  const gong = trpc.gong.testConnection.useQuery(undefined, { enabled: false });
  const gongFetch = trpc.gong.fetchFromGong.useMutation();

  const testWebhook = async (key: StatusKey) => {
    const url = urls[key]?.trim();
    if (!url) { toast.error("Paste a webhook URL to test"); return; }
    const text = "✅ Sightline test — your integration works!";
    try {
      // Google Chat had no branch here at all — it fell into the trailing `else`
      // and silently called the Teams connector against whatever URL the user
      // pasted into the Google Chat card. Every webhook connector now gets an
      // explicit branch (no catch-all `else`) so a future connector added to
      // CONNECTORS without a matching case here fails loudly (the fallback
      // throws) instead of quietly reusing Teams's request shape again.
      const res =
        key === "slack" ? await slack.mutateAsync({ text, webhookUrl: url })
        : key === "discord" ? await discord.mutateAsync({ content: text, webhookUrl: url })
        : key === "teams" ? await teams.mutateAsync({ text, webhookUrl: url })
        : key === "googleChat" ? await googleChat.mutateAsync({ text, webhookUrl: url })
        : (() => { throw new Error(`No test handler wired for connector "${key}"`); })();
      if ((res as any).ok) toast.success(`${key}: delivered (HTTP ${(res as any).status})`);
      else toast.error(`${key}: ${(res as any).error || "failed"}`);
    } catch (e: any) { toast.error(e?.message || "request failed"); }
  };

  return (
    <div>
      <div className="container py-1 space-y-5 max-w-6xl">
        <div className="flex flex-wrap items-center gap-3">
          <div className="p-2 rounded-sm bg-muted border border-border-strong">
            <Plug className="h-5 w-5 text-accent" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold">Integrations</h1>
            <p className="text-sm text-muted-foreground">
              Native connectors to your stack. Add each tool's key in <code>.env</code> (see INTEGRATIONS.md); webhook
              tools can be tested right here.
            </p>
          </div>
        </div>

        {/*
          Gong gets its own card because it is the only connector whose credentials can
          be proved rather than inspected. GONG_API_KEY was advertised in setup for a
          long time while no code spent it; a button that actually calls Gong is what
          makes that impossible to repeat quietly.
        */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">Gong</CardTitle>
              {gong.data && (
                <Badge variant={gong.data.ok ? "default" : "destructive"} className="gap-1">
                  {gong.data.ok ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
                  {gong.data.ok ? "Connected" : gong.data.configured ? "Rejected" : "No key"}
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Pull calls and transcripts. Needs GONG_ACCESS_KEY + GONG_ACCESS_KEY_SECRET,
              or GONG_API_KEY.
            </p>
          </CardHeader>
          <CardContent className="space-y-2">
            {gong.data && (
              <p className="text-2xs text-muted-foreground">{gong.data.message}</p>
            )}
            {gongFetch.data && (
              <p className="text-2xs text-muted-foreground">
                {gongFetch.data.skipped
                  ? gongFetch.data.error
                  : gongFetch.data.ok
                    ? `Fetched ${gongFetch.data.calls.length} call(s) from the last 30 days`
                    : gongFetch.data.error}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" className="h-8" onClick={() => gong.refetch()} disabled={gong.isFetching}>
                <Send className="h-3 w-3 mr-1" /> {gong.isFetching ? "Testing…" : "Test connection"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8"
                disabled={gongFetch.isPending}
                onClick={() =>
                  gongFetch.mutate({
                    fromDateTime: new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString(),
                  })
                }
              >
                {gongFetch.isPending ? "Fetching…" : "Fetch recent calls"}
              </Button>
            </div>
          </CardContent>
        </Card>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {CONNECTORS.map((c) => {
            const configured = !!status?.[c.key];
            const diag = preflight?.connectors.find(d => d.key === c.key);
            const severity = diag?.severity;
            const badge =
              severity === "invalid"
                ? { variant: "critical" as const, label: "Misconfigured" }
                : severity === "incomplete"
                  ? { variant: "caution" as const, label: "Incomplete" }
                  : configured || severity === "ready"
                    ? { variant: "positive" as const, label: "Connected" }
                    : { variant: "outline" as const, label: "Not configured" };
            return (
              <Card key={c.key} className="flex flex-col">
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base">{c.name}</CardTitle>
                    <Badge variant={badge.variant} className="gap-1">
                      {badge.label === "Connected" ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : badge.label === "Misconfigured" ? (
                        <AlertTriangle className="h-3 w-3" />
                      ) : (
                        <Circle className="h-3 w-3" />
                      )}
                      {isLoading ? "…" : badge.label}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">{c.blurb}</p>
                </CardHeader>
                <CardContent className="mt-auto space-y-2">
                  {/* The specific reason, when there is one worth acting on. */}
                  {diag && (severity === "invalid" || severity === "incomplete") && (
                    <p
                      className={
                        severity === "invalid"
                          ? "rounded-sm border border-critical/25 bg-critical-subtle px-2 py-1.5 text-2xs text-critical"
                          : "rounded-sm border border-caution/30 bg-caution-subtle px-2 py-1.5 text-2xs text-caution"
                      }
                    >
                      {diag.summary}
                    </p>
                  )}
                  <p className="text-2xs text-muted-foreground tabular-nums">{c.env}</p>
                  {c.webhook ? (
                    <div className="flex gap-2">
                      <Input
                        placeholder="Paste webhook URL to test…"
                        value={urls[c.key] || ""}
                        onChange={(e) => setUrls((u) => ({ ...u, [c.key]: e.target.value }))}
                        className="h-8 text-xs"
                      />
                      <Button size="sm" className="h-8" onClick={() => testWebhook(c.key)}>
                        <Send className="h-3 w-3 mr-1" /> Test
                      </Button>
                    </div>
                  ) : (
                    <p className="text-2xs text-muted-foreground">Add the key above, then use it from the API.</p>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>
    </div>
  );
}
