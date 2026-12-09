import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Loader2, RefreshCw, Database, Zap, CheckCircle2, XCircle, TrendingUp, AlertTriangle, Download, Delete } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { TeamInvites } from "@/components/TeamInvites";
import { ConnectorCredentials } from "@/components/ConnectorCredentials";
import { CompanyProfile } from "@/components/CompanyProfile";
import { UsageAndLimits } from "@/components/UsageAndLimits";

export default function Admin() {
  const { user, loading } = useAuth();
  const [lastSyncResult, setLastSyncResult] = useState<{
    success: boolean;
    message: string;
    results?: { total: number; synced: number; failed: number; skipped: number };
  } | null>(null);
  const [lastSpikeResult, setLastSpikeResult] = useState<{ success: boolean; message: string } | null>(null);
  const [exportResult, setExportResult] = useState<{ success: boolean; message: string; data?: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteResult, setDeleteResult] = useState<{ success: boolean; message: string } | null>(null);
  const [pregenResult, setPregenResult] = useState<string | null>(null);

  const pregenerateTop = trpc.intel.pregenerateTop.useMutation({
    onSuccess: (res) => {
      setPregenResult(`Pre-generated ${res.succeeded}/${res.total} top briefs (${res.failed} failed) in ${res.durationMs}ms`);
    },
    onError: (err) => setPregenResult(`Pre-generation failed: ${err.message}`),
  });

  const writeBackSetting = trpc.intel.getWriteBackSetting.useQuery(undefined, {
    enabled: user?.role === "admin",
  });
  const setWriteBackSetting = trpc.intel.setWriteBackSetting.useMutation({
    onSuccess: () => writeBackSetting.refetch(),
  });

  const exportOrgData = trpc.gdpr.export.useQuery(undefined, { enabled: false });

  const handleExportOrgData = async () => {
    const res = await exportOrgData.refetch();
    if (res.data) {
      setExportResult({
        success: true,
        message: "Organization data exported",
        data: JSON.stringify(res.data, null, 2),
      });
    } else if (res.error) {
      setExportResult({ success: false, message: res.error.message });
    }
  };

  const deleteOrgData = trpc.gdpr.delete.useMutation({
    onSuccess: () => {
      setDeleteResult({ success: true, message: "Organization and all associated data deleted" });
      setConfirmDelete(false);
    },
    onError: (error) => setDeleteResult({ success: false, message: error.message }),
  });

  // Real endpoints only. There is no background job queue anywhere in this codebase
  // (client or server) — the previous version of this page had "Queue All Jobs" and
  // "Process Queue" buttons wired to commented-out mutations that just showed a
  // success toast after a fake delay. Nothing was ever queued or processed.
  const { data: status, refetch: refetchStatus } = trpc.admin.getSystemStatus.useQuery(
    undefined,
    { enabled: user?.role === "admin" }
  );
  const { data: syncStatus, refetch: refetchSyncStatus } = trpc.sixsense.getSyncStatus.useQuery(
    undefined,
    { enabled: user?.role === "admin" }
  );

  const syncAll = trpc.sixsense.syncAllAccounts.useMutation({
    onSuccess: (data) => {
      setLastSyncResult(data);
      refetchSyncStatus();
    },
    onError: (error) => {
      setLastSyncResult({ success: false, message: error.message });
    },
  });

  const detectSpikes = trpc.sixsense.detectIntentSpikes.useMutation({
    onSuccess: (data) =>
      setLastSpikeResult({
        success: true,
        message:
          data.spikesDetected > 0
            ? `${data.spikesDetected} intent spike${data.spikesDetected === 1 ? "" : "s"} detected.`
            : "No spikes — nothing moved enough to flag.",
      }),
    // detectIntentSpikes throws on a genuine query failure (see server/intel/spikes.ts)
    // rather than swallowing it into an empty result — this had no onError at all, so a
    // DB hiccup just made the button stop spinning with nothing said about why. The
    // admin had no way to tell that outcome apart from "ran fine, found nothing."
    onError: (error) => setLastSpikeResult({ success: false, message: error.message }),
  });

  // Admin access control
  if (loading) {
    return (
      <div>
        <div className="flex items-center justify-center h-[calc(100vh-4rem)]">
          <Loader2 className="h-8 w-8 animate-spin text-accent" />
        </div>
      </div>
    );
  }

  if (!user || user.role !== 'admin') {
    return (
      <div>
        <div className="flex items-center justify-center h-[calc(100vh-4rem)]">
          <Card className="bg-card border-border max-w-md">
            <CardContent className="p-12 text-center">
              <XCircle className="h-16 w-16 text-critical mx-auto mb-4" />
              <h2 className="text-2xl font-semibold text-foreground mb-2">Access Denied</h2>
              <p className="text-ink-muted">
                You need admin privileges to access this page.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="container py-1 space-y-5 max-w-6xl mx-auto">
        <div>
          <h1 className="text-xl font-semibold text-foreground mb-2">Admin Panel</h1>
          <p className="text-ink-muted">Manage your team, data enrichment and system health</p>
        </div>

        {/* First, because adding a colleague is the thing a new customer needs on day
            one — and until this existed there was no way to do it at all. */}
        <TeamInvites />
        <UsageAndLimits />
        <CompanyProfile />
        <ConnectorCredentials />

        {/* 6sense Enrichment */}
        <Card className="border-accent/30 shadow-lg">
          <CardHeader>
            <div className="flex flex-wrap items-center gap-3">
              <Database className="size-5 shrink-0 text-ink-faint" />
              <div>
                <CardTitle>6sense Bulk Enrichment</CardTitle>
                <CardDescription>
                  Pull intent scores, buying stages, and firmographics from the 6sense
                  Company Identification API for accounts that have a domain.
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-3 gap-2 sm:gap-4 [&>*]:min-w-0">
              <div className="text-center p-2 sm:p-3 bg-muted rounded-sm">
                <div className="text-xl sm:text-2xl font-semibold tabular-nums">{syncStatus?.total ?? 0}</div>
                <div className="text-2xs sm:text-xs text-ink-muted truncate">Total accounts</div>
              </div>
              <div className="text-center p-2 sm:p-3 bg-muted rounded-sm">
                <div className="text-xl sm:text-2xl font-semibold tabular-nums text-positive">{syncStatus?.synced ?? 0}</div>
                <div className="text-2xs sm:text-xs text-ink-muted truncate">Synced</div>
              </div>
              <div className="text-center p-2 sm:p-3 bg-muted rounded-sm">
                <div className="text-xl sm:text-2xl font-semibold tabular-nums text-caution">{syncStatus?.unsynced ?? 0}</div>
                <div className="text-2xs sm:text-xs text-ink-muted truncate">Unsynced</div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Button
                onClick={() => syncAll.mutate({ limit: 50 })}
                disabled={syncAll.isPending}
                className="h-auto py-4 flex-col items-start gap-2"
                variant="outline"
              >
                {syncAll.isPending ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Zap className="h-5 w-5 text-caution" />
                )}
                <div className="text-left">
                  <div className="font-semibold">Sync next 50 accounts</div>
                  <div className="text-xs text-muted-foreground font-normal">
                    Faster — good for a spot check
                  </div>
                </div>
              </Button>

              <Button
                onClick={() => syncAll.mutate({ limit: 200 })}
                disabled={syncAll.isPending}
                className="h-auto py-4 flex-col items-start gap-2"
                variant="outline"
              >
                {syncAll.isPending ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <RefreshCw className="h-5 w-5 text-accent" />
                )}
                <div className="text-left">
                  <div className="font-semibold">Sync next 200 accounts</div>
                  <div className="text-xs text-muted-foreground font-normal">
                    Rate-limited to 100ms between requests
                  </div>
                </div>
              </Button>
            </div>

            {lastSyncResult && (
              <div
                className={
                  lastSyncResult.success
                    ? "p-3 rounded-sm border border-positive/30 bg-positive-subtle text-sm"
                    : "p-3 rounded-sm border border-critical/30 bg-critical-subtle text-sm text-critical"
                }
              >
                <div className="font-medium">{lastSyncResult.message}</div>
                {lastSyncResult.results && (
                  <div className="mt-1 text-xs text-ink-muted">
                    {lastSyncResult.results.synced} synced · {lastSyncResult.results.failed} failed ·{" "}
                    {lastSyncResult.results.skipped} skipped (no domain / no match)
                  </div>
                )}
              </div>
            )}

            <div className="p-4 bg-muted rounded-sm border border-border-strong">
              <h4 className="font-semibold text-sm text-foreground mb-2">What gets enriched:</h4>
              <ul className="text-sm text-ink-muted space-y-1">
                <li>• Intent scores</li>
                <li>• Buying stage</li>
                <li>• Firmographics (industry, employee count, revenue, region)</li>
                <li>• 6sense segments</li>
              </ul>
            </div>
          </CardContent>
        </Card>

        {/* Intent Spike Detection */}
        <Card className="border-accent/30 shadow-lg">
          <CardHeader>
            <div className="flex flex-wrap items-center gap-3">
              <TrendingUp className="size-5 shrink-0 text-ink-faint" />
              <div>
                <CardTitle>Intent Spike Detection</CardTitle>
                <CardDescription>
                  Scan the accounts you just synced for a 20+ point jump in intent score.
                  Runs on a schedule too — this triggers it now.
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button
              onClick={() => detectSpikes.mutate()}
              disabled={detectSpikes.isPending}
              variant="outline"
            >
              {detectSpikes.isPending ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <TrendingUp className="h-4 w-4 mr-2" />
              )}
              Detect intent spikes now
            </Button>
            {lastSpikeResult && (
              <div
                className={
                  lastSpikeResult.success
                    ? "p-3 rounded-sm border border-positive/30 bg-positive-subtle text-sm"
                    : "p-3 rounded-sm border border-critical/30 bg-critical-subtle text-sm text-critical"
                }
              >
                {lastSpikeResult.message}
              </div>
            )}
          </CardContent>
        </Card>

        {/* System Status */}
        <Card className="border-border shadow-lg">
          <CardHeader>
            <CardTitle>System Status</CardTitle>
            <CardDescription>Live configuration and data-quality checks</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div
                className={
                  status?.sixsenseConfigured
                    ? "p-4 bg-positive-subtle rounded-sm border border-positive/30"
                    : "p-4 bg-caution-subtle rounded-sm border border-caution/30"
                }
              >
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  {status?.sixsenseConfigured ? (
                    <CheckCircle2 className="h-5 w-5 text-positive" />
                  ) : (
                    <AlertTriangle className="h-5 w-5 text-caution" />
                  )}
                  <span className="font-semibold text-foreground">6sense API</span>
                </div>
                <Badge
                  variant="outline"
                  className={
                    status?.sixsenseConfigured
                      ? "bg-positive-subtle text-positive border-positive/30"
                      : "bg-caution-subtle text-caution border-caution/30"
                  }
                >
                  {status === undefined ? "Checking…" : status.sixsenseConfigured ? "Configured" : "Not configured"}
                </Badge>
                {status && !status.sixsenseConfigured && (
                  <p className="mt-2 text-2xs text-ink-muted">Set SIXSENSE_API_KEY to enable syncing.</p>
                )}
              </div>

              <div
                className={
                  status?.databaseHealthy
                    ? "p-4 bg-positive-subtle rounded-sm border border-positive/30"
                    : "p-4 bg-critical-subtle rounded-sm border border-critical/30"
                }
              >
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  <Database className={status?.databaseHealthy ? "h-5 w-5 text-positive" : "h-5 w-5 text-critical"} />
                  <span className="font-semibold text-foreground">Database</span>
                </div>
                <Badge
                  variant="outline"
                  className={
                    status?.databaseHealthy
                      ? "bg-positive-subtle text-positive border-positive/30"
                      : "bg-critical-subtle text-critical border-critical/30"
                  }
                >
                  {status === undefined ? "Checking…" : status.databaseHealthy ? "Healthy" : "Unavailable"}
                </Badge>
              </div>

              <div className="p-4 bg-muted rounded-sm border border-border-strong">
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  <RefreshCw className="h-5 w-5 text-ink-faint" />
                  <span className="font-semibold text-foreground">6sense sync coverage</span>
                </div>
                <Badge variant="outline" className="border-border-strong">
                  {syncStatus ? `${syncStatus.synced} / ${syncStatus.total} synced` : "Loading…"}
                </Badge>
              </div>
            </div>
          </CardContent>

        {/* Intelligence & CRM Write-Back */}
        <Card className="border-border shadow-lg">
          <CardHeader>
            <CardTitle>Intelligence &amp; CRM Write-Back</CardTitle>
            <CardDescription>
              Pre-generate briefs for top accounts by intent and configure Salesforce Task write-back.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-4 bg-muted rounded-sm border border-border-strong space-y-2">
                <h4 className="font-semibold text-sm text-foreground">Top 50 Brief Pre-generation</h4>
                <p className="text-xs text-ink-muted">
                  Warm briefs for the top 50 accounts by intent score (also runs automatically after sync).
                </p>
                <Button
                  onClick={() => pregenerateTop.mutate({ limit: 50 })}
                  disabled={pregenerateTop.isPending}
                  variant="outline"
                  className="w-full"
                >
                  {pregenerateTop.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                  Pre-generate top 50 briefs
                </Button>
                {pregenResult && <p className="text-2xs text-ink-muted">{pregenResult}</p>}
              </div>

              <div className="p-4 bg-muted rounded-sm border border-border-strong space-y-2">
                <h4 className="font-semibold text-sm text-foreground">Salesforce Task Write-Back</h4>
                <p className="text-xs text-ink-muted">
                  Allow reps to push recommended next actions with evidence to Salesforce Tasks (off by default).
                </p>
                <Button
                  onClick={() =>
                    setWriteBackSetting.mutate({ enabled: !(writeBackSetting.data?.enabled ?? false) })
                  }
                  disabled={setWriteBackSetting.isPending}
                  variant={writeBackSetting.data?.enabled ? "default" : "outline"}
                  className="w-full"
                >
                  {writeBackSetting.data?.enabled ? "Enabled (click to disable)" : "Disabled (click to enable)"}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* GDPR Data Subject Rights */}
        <Card className="border-border shadow-lg">
          <CardHeader>
            <CardTitle>GDPR Data Rights</CardTitle>
            <CardDescription>
              Export or delete all personal data for this organization.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-4 bg-muted rounded-sm border border-border-strong">
                <h4 className="font-semibold text-sm text-foreground mb-2">Export organization data</h4>
                <p className="text-xs text-ink-muted mb-4">Download all personal data for this organization as JSON.</p>
                <Button
                  onClick={handleExportOrgData}
                  disabled={exportOrgData.isFetching}
                  variant="outline"
                  className="w-full"
                >
                  {exportOrgData.isFetching ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4 mr-2" />
                  )}
                  Export data
                </Button>
              </div>
              {confirmDelete ? (
                <div className="p-4 bg-critical-subtle rounded-sm border border-critical/30">
                  <h4 className="font-semibold text-sm text-critical mb-2">Confirm deletion</h4>
                  <p className="text-xs text-critical mb-4">
                    This permanently deletes the organization and all its data. Cannot be undone.
                  </p>
                  <div className="flex gap-2">
                    <Button
                      onClick={() => deleteOrgData.mutate({ confirm: true })}
                      disabled={deleteOrgData.isPending}
                      variant="destructive"
                      className="w-full"
                    >
                      {deleteOrgData.isPending ? (
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      ) : (
                        <Delete className="h-4 w-4 mr-2" />
                      )}
                      Delete organization
                    </Button>
                    <Button
                      onClick={() => setConfirmDelete(false)}
                      variant="outline"
                      className="w-full"
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="p-4 bg-muted rounded-sm border border-border-strong">
                  <h4 className="font-semibold text-sm text-foreground mb-2">Delete organization</h4>
                  <p className="text-xs text-ink-muted mb-4">Permanently delete this organization and all associated data.</p>
                  <Button
                    onClick={() => setConfirmDelete(true)}
                    variant="outline"
                    className="w-full text-critical border-critical/30 hover:bg-critical/10"
                  >
                    <Delete className="h-4 w-4 mr-2" />
                    Delete organization
                  </Button>
                </div>
              )}
            </div>

            {exportResult && (
              <div
                className={
                  exportResult.success
                    ? "p-3 rounded-sm border border-positive/30 bg-positive-subtle text-sm"
                    : "p-3 rounded-sm border border-critical/30 bg-critical-subtle text-sm text-critical"
                }
              >
                <div className="font-medium">{exportResult.message}</div>
                {exportResult.data && exportResult.success && (
                  <div className="mt-2 text-xs text-ink-muted truncate" title={exportResult.data}>
                    {exportResult.data.slice(0, 200)}…
                  </div>
                )}
              </div>
            )}
            {deleteResult && (
              <div
                className={
                  deleteResult.success
                    ? "p-3 rounded-sm border border-positive/30 bg-positive-subtle text-sm"
                    : "p-3 rounded-sm border border-critical/30 bg-critical-subtle text-sm text-critical"
                }
              >
                <div className="font-medium">{deleteResult.message}</div>
              </div>
            )}
          </CardContent>
        </Card>
        </Card>
      </div>
    </div>
  );
}