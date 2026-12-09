import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Plug, CheckCircle2, AlertCircle } from "lucide-react";

/**
 * Connector OAuth page.
 *
 * Lets an organization's admin connect their own vendor accounts (Salesforce,
 * Gong, 6sense, HubSpot, Outreach, Salesloft) through OAuth, instead of relying
 * on deployment-level environment variables.
 *
 * Each connector's tokens are stored AES-256-GCM encrypted, scoped to
 * (orgId, provider). One organization's tokens are never visible to another.
 */
export default function ConnectorOAuth() {
  const utils = trpc.useUtils();
  const { data: status, isLoading } = trpc.connectorOAuth.status.useQuery();
  const { data: connected, isLoading: connectedLoading } = trpc.connectorOAuth.connected.useQuery();

  const [provider, setProvider] = useState("");
  const authorize = trpc.connectorOAuth.authorize.useMutation({
    onSuccess: ({ url }) => {
      window.location.href = url;
    },
    onError: (e: { message?: string }) => toast.error(e.message || "Authorization failed"),
  });

  const revoke = trpc.connectorOAuth.revoke.useMutation({
    onSuccess: () => {
      utils.connectorOAuth.connected.invalidate();
      toast.success("Connector revoked");
    },
    onError: (e: { message?: string }) => toast.error(e.message || "Could not revoke connector"),
  });

  if (isLoading || connectedLoading) return <div className="container max-w-3xl py-10" data-page-loading="true">Loading connector status…</div>;
  if (!status) return <div className="container max-w-3xl py-10">No organization found.</div>;

  const PROVIDERS: { key: string; name: string }[] = [
    { key: "salesforce", name: "Salesforce" },
    { key: "gong", name: "Gong" },
    { key: "sixsense", name: "6sense" },
    { key: "hubspot", name: "HubSpot" },
    { key: "outreach", name: "Outreach" },
    { key: "salesloft", name: "Salesloft" },
  ];

  const configured = status.filter((s) => s.configured);
  const notConfigured = status.filter((s) => !s.configured);

  return (
    <div className="container max-w-4xl py-10 space-y-8">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Connector OAuth</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Connect your own vendor accounts through OAuth. Each organization manages
          its own credentials — one org's tokens are never visible to another.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <Plug className="h-4 w-4" />
            Available Connectors
          </CardTitle>
          <CardDescription>
            Connectors with OAuth client credentials configured by your administrator.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {configured.length === 0 ? (
            <div className="text-center py-8 text-ink-muted">
              <Plug className="h-8 w-8 mx-auto mb-2 opacity-50" />
              <p>No OAuth connectors configured yet.</p>
              <p className="text-xs mt-2">
                Ask your administrator to set OAuth client credentials in .env
                (e.g. SALESFORCE_OAUTH_CLIENT_ID/SECRET).
              </p>
            </div>
          ) : (
            configured.map((s) => {
              const p = PROVIDERS.find((x) => x.key === s.provider);
              const isConnected = (connected ?? []).some((c) => c.provider === s.provider);
              return (
                <div key={s.provider} className="flex items-center justify-between p-3 border rounded-lg bg-muted/50">
                  <div className="flex items-center gap-3">
                    <Plug className="h-4 w-4 text-ink-muted" />
                    <div>
                      <span className="font-medium">{p?.name || s.provider}</span>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <Badge variant={isConnected ? "default" : "secondary"} size="sm">
                          {isConnected ? "Connected" : "Not connected"}
                        </Badge>
                        {isConnected && <CheckCircle2 className="h-3 w-3 text-positive" />}
                      </div>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => authorize.mutate({ provider: s.provider })}
                    disabled={authorize.isPending}
                  >
                    {authorize.isPending ? "Redirecting…" : "Connect"}
                  </Button>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      {notConfigured.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Not Yet Configured</CardTitle>
            <CardDescription>
              These connectors need OAuth client credentials set in .env by your
              administrator.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {notConfigured.map((s) => (
              <div key={s.provider} className="flex items-center justify-between p-2 border rounded-lg bg-muted/30">
                <span className="text-sm">{PROVIDERS.find((x) => x.key === s.provider)?.name || s.provider}</span>
                <Badge variant="secondary" size="sm">Not configured</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <Plug className="h-4 w-4" />
            Connected Connectors
          </CardTitle>
          <CardDescription>
            Vendors your organization has connected. Revoke to disconnect.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="-space-y-px">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-1/3">Provider</TableHead>
                  <TableHead className="w-1/3">Hint</TableHead>
                  <TableHead className="w-1/6">Connected</TableHead>
                  <TableHead className="w-1/4">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(connected ?? []).map((c) => (
                  <TableRow key={c.provider}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Plug className="h-4 w-4 text-ink-muted" />
                        <span className="font-medium">{c.provider}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-ink-muted truncate max-w-[200px]">
                      {c.hint}
                    </TableCell>
                    <TableCell className="text-sm text-ink-muted">
                      {c.connectedAt ? new Date(c.connectedAt).toLocaleDateString() : "—"}
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={() => revoke.mutate({ provider: c.provider })}
                        disabled={revoke.isPending}
                      >
                        {revoke.isPending ? <AlertCircle className="h-3 w-3" /> : null}
                        Revoke
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {(connected?.length ?? 0) === 0 && (
            <div className="text-center py-6 text-ink-muted">
              No connectors connected yet. Connect one above.
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}