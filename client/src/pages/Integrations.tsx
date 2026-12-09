import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { Plug, CheckCircle2, Circle, Send, AlertTriangle } from "lucide-react";

type StatusKey = "slack";

const CONNECTORS: { key: StatusKey; name: string; blurb: string; env: string }[] = [
  {
    key: "slack",
    name: "Slack",
    blurb: "Post hot-lead alerts to a channel",
    env: "SLACK_WEBHOOK_URL",
  },
];

export default function Integrations() {
  const { data: status, isLoading } = trpc.integrations.status.useQuery();
  const { data: preflight } = trpc.integrations.preflight.useQuery();
  const slack = trpc.integrations.slackNotify.useMutation();
  const [urls, setUrls] = useState<Record<string, string>>({});

  // Gong is the one connector here that can be checked for real rather than by the
  // shape of its key: testConnection spends an authenticated request.
  const gong = trpc.gong.testConnection.useQuery(undefined, { enabled: false });
  const gongFetch = trpc.gong.fetchFromGong.useMutation();

  const testWebhook = async (key: StatusKey) => {
    const url = urls[key]?.trim();
    if (!url) {
      toast.error("Paste a webhook URL to test");
      return;
    }
    const text = "✅ Sightline test — your integration works!";
    try {
      const res = await slack.mutateAsync({ text });
      if (res.ok) toast.success(`${key}: delivered`);
      else toast.error(`${key}: ${res.error || "failed"}`);
    } catch (e: any) {
      toast.error(e?.message || "request failed");
    }
  };

  return (
    <div>
      <div className="container py-1 space-y-5 max-w-6xl">
        <div className="flex flex-wrap items-center justify-between gap-2">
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
                    ? `Fetched ${gongFetch.data.calls.length} calls from the last 30 days`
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
            const diag = preflight?.connectors.find((d) => d.key === c.key);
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
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>
    </div>
  );
}