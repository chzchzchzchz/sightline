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
import { CreditCard, DollarSign, Activity, AlertTriangle, RefreshCw, Users, Database } from "lucide-react";
import { StatCard } from "@/components/StatCard";

type LimitKind = "seats" | "accounts" | "contacts" | "aiCallsPerMonth";

export default function Billing() {
  const utils = trpc.useUtils();
  const { data: status, isLoading } = trpc.billing.status.useQuery();

  const [kind, setKind] = useState<LimitKind>("seats");
  const [quantity, setQuantity] = useState(1);

  const checkout = trpc.billing.checkout.useMutation({
    onSuccess: ({ url }) => {
      window.location.href = url;
    },
    onError: (e: { message?: string }) => toast.error(e.message || "Checkout failed"),
  });

  const portal = trpc.billing.portal.useMutation({
    onSuccess: ({ url }) => {
      window.location.href = url;
    },
    onError: (e: { message?: string }) => toast.error(e.message || "Portal session failed"),
  });

  const meter = trpc.billing.meter.useMutation({
    onSuccess: () => {
      utils.billing.status.invalidate();
      toast.success("Usage recorded");
    },
    onError: (e: { message?: string }) => toast.error(e.message || "Metering failed"),
  });

  const checkLimit = trpc.billing.check.useQuery(
    { kind, adding: quantity },
    { enabled: !!status?.configured }
  );

  if (isLoading) return <div className="container max-w-3xl py-10" data-page-loading="true">Loading billing status…</div>;
  if (!status) return <div className="container max-w-3xl py-10">No organization found.</div>;

  if (!status.configured) {
    return (
      <div className="container max-w-2xl py-10 space-y-6">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Billing</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Subscription and usage-based billing for your organization.
          </p>
        </div>
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-ink-muted" />
              Stripe Not Configured
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm">
              Stripe billing is not configured on this deployment. An administrator
              needs to set <code className="font-mono text-xs">STRIPE_SECRET_KEY</code>,
              <code className="font-mono text-xs">STRIPE_PUBLISHABLE_KEY</code>, and
              <code className="font-mono text-xs">STRIPE_WEBHOOK_SECRET</code> in
              <code className="font-mono text-xs">.env</code>, then create prices in
              the Stripe dashboard.
            </p>
            <p className="text-sm text-ink-muted mt-2">
              Until then, entitlements are unlimited (no caps enforced).
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const { entitlements = {}, usage = {}, kinds = [], hasCustomer, periodStart } = status;
  const ent = entitlements as Record<string, number | undefined>;
  const usg = usage as Record<string, number | undefined>;

  const statData = [
    {
      title: "Seats",
      value: ent.seats ?? "∞",
      used: usg.seats ?? 0,
      icon: Users,
    },
    {
      title: "Accounts",
      value: ent.accounts ?? "∞",
      used: usg.accounts ?? 0,
      icon: Database,
    },
    {
      title: "AI Calls",
      value: ent.aiCallsPerMonth ?? "∞",
      used: usg.aiCallsPerMonth ?? 0,
      icon: Activity,
    },
  ];

  return (
    <div className="container max-w-5xl py-10 space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Billing</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Subscriptions, usage metering, and entitlement tracking.
          </p>
        </div>
        <Button
          onClick={() => portal.mutate()}
          disabled={!hasCustomer || portal.isPending}
        >
          {portal.isPending ? <RefreshCw className="h-4 w-4" /> : <CreditCard className="h-4 w-4 mr-2" />}
          Manage Subscription
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {statData.map((stat) => {
          const value = stat.value === "∞" ? "∞" : String(stat.value);
          return (
            <StatCard
              key={stat.title}
              title={stat.title}
              value={value}
              subtitle={`${stat.used} used`}
              icon={stat.icon}
              tone={
                stat.value === "∞"
                  ? "neutral"
                  : typeof stat.value === "number" && stat.used > stat.value
                    ? "critical"
                    : "accent"
              }
            />
          );
        })}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <CreditCard className="h-4 w-4" />
            Subscription Status
          </CardTitle>
          <CardDescription>
            Your current plan, entitlements, and usage against limits.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <Label>Stripe Customer</Label>
              <Badge variant={hasCustomer ? "default" : "secondary"}>
                {hasCustomer ? "Connected" : "Not connected"}
              </Badge>
            </div>
            <div className="space-y-1">
              <Label>Billing Period</Label>
              <p className="font-mono text-sm text-ink-muted">
                {periodStart ? new Date(periodStart).toLocaleDateString() : "—"}
              </p>
            </div>
          </div>

          <Separator />

          <div className="space-y-2">
            <Label>Entitlements vs Usage</Label>
            <div className="-space-y-px">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-1/4">Entitlement</TableHead>
                    <TableHead className="w-1/6">Limit</TableHead>
                    <TableHead className="w-1/6">Used</TableHead>
                    <TableHead className="w-1/6">Remaining</TableHead>
                    <TableHead className="w-1/4">Sold via Stripe</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {kinds.map((k) => {
                    const limit = ent[k.key];
                    const used = usg[k.key] ?? 0;
                    const remaining = limit === undefined ? "∞" : Math.max(0, limit - used);
                    const overLimit = limit !== undefined && used > limit;
                    return (
                      <TableRow key={k.key} className={overLimit ? "text-red-900" : ""}>
                        <TableCell>{k.label}</TableCell>
                        <TableCell className="font-mono text-sm">
                          {limit === undefined ? "Unlimited" : String(limit)}
                        </TableCell>
                        <TableCell className="font-mono text-sm">{String(used)}</TableCell>
                        <TableCell className="font-mono text-sm">{remaining}</TableCell>
                        <TableCell>
                          <Badge variant={k.stripePrice === "configured" ? "default" : "secondary"} size="sm">
                            {k.stripePrice === "configured" ? "Yes" : "No"}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <DollarSign className="h-4 w-4" />
            Add Seats / Entitlements
          </CardTitle>
          <CardDescription>
            Purchase additional seats, accounts, contacts, or AI call capacity
            through Stripe Checkout.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label>What to add</Label>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as LimitKind)}
              className="w-full border rounded-lg p-2 bg-muted"
            >
              {kinds
                .filter((k) => k.stripePrice === "configured")
                .map((k) => (
                  <option key={k.key} value={k.key}>
                    {k.label} ({k.unit})
                  </option>
                ))}
            </select>
            {kinds.every((k) => k.stripePrice !== "configured") && (
              <p className="text-xs text-ink-muted">
                No entitlements are sold via Stripe yet. Ask your administrator to
                set STRIPE_PRICE_* in .env.
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label>Quantity</Label>
            <Input
              type="number"
              value={quantity}
              onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value) || 1))}
              min="1"
              max="10000"
            />
          </div>
          <div className="space-y-2">
            <Label>Pre-check</Label>
            {checkLimit.data ? (
              <div className={`p-2 rounded-lg text-sm ${checkLimit.data.allowed ? "bg-positive/10 text-positive border border-positive/20" : "bg-caution/10 text-caution border border-caution/20"}`}>
                {checkLimit.data.allowed ? "✓ Within limit" : `✗ Would exceed limit (${checkLimit.data.limit})`}
              </div>
            ) : (
              <span className="text-xs text-ink-muted">Select an entitlement above</span>
            )}
          </div>
          <div className="col-span-2">
            <Button
              onClick={() =>
                checkout.mutate({ kind, quantity })
              }
              disabled={
                kinds.every((k) => k.stripePrice !== "configured") ||
                (checkLimit.data && !checkLimit.data.allowed) ||
                checkout.isPending
              }
            >
              {checkout.isPending ? <RefreshCw className="h-4 w-4" /> : <DollarSign className="h-4 w-4 mr-2" />}
              Create Checkout Session
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <Activity className="h-4 w-4" />
            Record Metered Usage
          </CardTitle>
          <CardDescription>
            Record billable usage events (e.g. AI calls) against your Stripe
            metered subscription.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4" />
              <span className="font-medium">AI Calls</span>
            </div>
            <Button
              onClick={() => meter.mutate({ kind: "aiCallsPerMonth", quantity: 1 })}
              disabled={
                !kinds.some((k) => k.key === "aiCallsPerMonth" && k.stripePrice === "configured") ||
                meter.isPending
              }
            >
              {meter.isPending ? "Recording…" : "Record 1 Call"}
            </Button>
            <p className="text-xs text-ink-muted">
              Each call is recorded as a metered usage event in Stripe.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}