import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Plus, Users, Building2, Settings, RefreshCw, ShieldCheck, Plug, Database, Trash2 } from "lucide-react";

export default function Organization() {
  const utils = trpc.useUtils();
  const { data: orgData, isLoading } = trpc.org.me.useQuery();
  const { data: members, isLoading: membersLoading } = trpc.org.members.useQuery();
  const { data: accounts, isLoading: accountsLoading } = trpc.accounts.list.useQuery(undefined, {
    enabled: !!orgData,
  });

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");

  const updateOrg = trpc.org.update.useMutation({
    onSuccess: () => {
      utils.org.me.invalidate();
      toast.success("Organization updated");
    },
    onError: (e: { message?: string }) => toast.error(e.message || "Could not update organization"),
  });

  const seedDemo = trpc.org.seedDemoData.useMutation({
    onSuccess: () => {
      utils.org.me.invalidate();
      toast.success("Demo data seeded — 5 accounts, 12 contacts, 6 calls, 3 opportunities.");
    },
    onError: (e: { message?: string }) => toast.error(e.message || "Could not seed demo data"),
  });

  const resetDemo = trpc.org.resetDemoData.useMutation({
    onSuccess: () => {
      utils.org.me.invalidate();
      toast.success("Demo data reset — fresh sample data loaded.");
    },
    onError: (e: { message?: string }) => toast.error(e.message || "Could not reset demo data"),
  });

  const switchOrg = trpc.org.switch.useMutation({
    onSuccess: () => {
      toast.success("Switched organization — refresh to see the new workspace");
    },
    onError: (e: { message?: string }) => toast.error(e.message || "Could not switch organization"),
  });

  if (isLoading) return <div className="container max-w-4xl py-10" data-page-loading="true">Loading organization…</div>;
  if (!orgData) return <div className="container max-w-4xl py-10">No organization found.</div>;

  const { organization, membership, oauthProviders } = orgData;
  const isAdmin = membership?.role === "admin";

  return (
    <div className="container max-w-4xl py-10 space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Organization</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Your workspace and team. All data is isolated to this organization.
          </p>
        </div>
        <Button
          onClick={() => switchOrg.mutate({ orgId: organization.id })}
          disabled={switchOrg.isPending}
        >
          {switchOrg.isPending ? <RefreshCw className="h-4 w-4" /> : <RefreshCw className="h-4 w-4 mr-2" />}
          Switch Workspace
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <Building2 className="h-4 w-4" />
            Organization Details
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <Label>Name</Label>
              <p className="font-medium">{organization.name}</p>
            </div>
            <div className="space-y-1">
              <Label>Slug</Label>
              <p className="font-mono text-sm">{organization.slug}</p>
            </div>
            <div className="space-y-1">
              <Label>Stripe Customer</Label>
              <Badge variant={organization.stripeCustomerId ? "default" : "secondary"}>
                {organization.stripeCustomerId ? "Connected" : "Not connected"}
              </Badge>
            </div>
            <div className="space-y-1">
              <Label>SSO Configured</Label>
              <Badge variant={organization.samlConfigured ? "default" : "secondary"}>
                {organization.samlConfigured ? "Yes" : "No"}
              </Badge>
            </div>
          </div>

          <Separator />

          <div className="space-y-1">
            <Label>Your Membership</Label>
            <div className="flex items-center gap-2 text-sm">
              <Badge variant={isAdmin ? "default" : "secondary"}>
                {membership?.role}
              </Badge>
              <span>{membership?.email}</span>
              {membership?.loginMethod && (
                <span className="text-ink-muted">• {membership.loginMethod}</span>
              )}
              {membership?.isApproved === false && (
                <span className="text-xs text-caution">Pending approval</span>
              )}
            </div>
          </div>

          <div className="space-y-1">
            <Label>Workspace Data</Label>
            <div className="flex items-center gap-2 text-sm">
              <Badge
                variant={
                  accountsLoading
                    ? "secondary"
                    : accounts && accounts.length > 0
                      ? "default"
                      : "outline"
                }
              >
                {accountsLoading
                  ? "Loading…"
                  : accounts && accounts.length > 0
                    ? `${accounts.length} accounts`
                    : "Empty"}
              </Badge>
              {isAdmin && (
                <div className="flex gap-2 mt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => seedDemo.mutate()}
                    disabled={seedDemo.isPending || resetDemo.isPending}
                  >
                    {seedDemo.isPending ? (
                      <RefreshCw className="h-4 w-4 animate-spin" />
                    ) : (
                      <Database className="h-4 w-4 mr-2" />
                    )}
                    Load Demo Data
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => resetDemo.mutate({ confirm: true })}
                    disabled={resetDemo.isPending || seedDemo.isPending}
                  >
                    {resetDemo.isPending ? (
                      <RefreshCw className="h-4 w-4 animate-spin" />
                    ) : (
                      <Trash2 className="h-4 w-4 mr-2" />
                    )}
                    Reset
                  </Button>
                </div>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex items-center justify-between">
          <CardTitle className="flex flex-wrap items-center gap-2">
            <Users className="h-4 w-4" />
            Team Members
          </CardTitle>
          <Button
            variant="outline"
            size="sm"
            disabled={!isAdmin}
            onClick={() => {
              toast.info("Member invitations come soon.");
            }}
          >
            <Plus className="h-4 w-4 mr-2" /> Invite Member
          </Button>
        </CardHeader>
        <CardContent>
          <div className="-space-y-px">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-1/3">Name</TableHead>
                  <TableHead className="w-1/3">Email</TableHead>
                  <TableHead className="w-1/6">Role</TableHead>
                  <TableHead className="w-1/6">Login Method</TableHead>
                  <TableHead className="w-1/6">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {members?.map((m: { id: number; name: string | null; email: string; role: string; loginMethod: string | null; isApproved: boolean }) => (
                  <TableRow key={m.id}>
                    <TableCell>{m.name || m.email}</TableCell>
                    <TableCell>{m.email}</TableCell>
                    <TableCell>
                      <Badge variant={m.role === "admin" ? "default" : "secondary"}>
                        {m.role}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-ink-muted">{m.loginMethod}</TableCell>
                    <TableCell>
                      <Badge variant={m.isApproved ? "default" : "secondary"}>
                        {m.isApproved ? "Active" : "Pending"}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {isAdmin && (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              <Settings className="h-4 w-4" />
              Update Organization
            </CardTitle>
            <CardDescription>
              Change the organization name or slug. Slug must be unique across all
              organizations on this deployment.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Organization Name</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={organization.name}
              />
            </div>
            <div className="space-y-2">
              <Label>Slug</Label>
              <Input
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder={organization.slug}
              />
            </div>
            <div className="col-span-2">
              <Button
                onClick={() =>
                  updateOrg.mutate({
                    name: name || undefined,
                    slug: slug || undefined,
                  })
                }
                disabled={updateOrg.isPending}
              >
                {updateOrg.isPending ? <RefreshCw className="h-4 w-4" /> : <Settings className="h-4 w-4 mr-2" />}
                Save Changes
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <Plug className="h-4 w-4" />
            Self-Serve OAuth Connectors
          </CardTitle>
          <CardDescription>
            Connect your own vendor accounts (Salesforce, Gong, 6sense, etc.) through
            OAuth. Each organization manages its own credentials.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {Object.entries(oauthProviders).map(([key, configured]) => (
            <div key={key} className="flex items-center justify-between p-3 border rounded-lg bg-muted/50">
              <div className="flex items-center gap-3">
                <Badge variant={configured ? "default" : "secondary"} size="sm">
                  {key.charAt(0).toUpperCase() + key.slice(1)}
                </Badge>
                <span className="text-sm text-ink-muted">
                  {configured ? "OAuth credentials configured" : "Not configured"}
                </span>
              </div>
              {!configured && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    toast.info(
                      "Ask your administrator to set OAuth client credentials for " +
                        key +
                        " in .env (e.g. " +
                        key.toUpperCase() +
                        "_OAUTH_CLIENT_ID/SECRET)"
                    );
                  }}
                >
                  Configure
                </Button>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}