import { useState } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Mail, Phone, TrendingUp, Building2, Users, Flame, Zap, ArrowRight, Sparkles, Target, Calendar, MapPin, UserCircle, FileSpreadsheet, DollarSign, RefreshCw, Database, ChevronDown, ChevronUp } from "lucide-react";
import { Linkedin } from "@/components/icons/linkedin";
import { DemoTour } from "@/components/DemoTour";
import { HotLeadsWidget } from "@/components/HotLeadsWidget";
import { WhatChanged } from "@/components/WhatChanged";
import { FollowUps } from "@/components/FollowUps";
import { APP_LOGO, APP_TITLE, getLoginUrl } from "@/const";
import { trpc } from "@/lib/trpc";
import { Link, useLocation } from "wouter";
import { RepSwitcher } from "@/components/RepSwitcher";
import { useRep, REP_TERRITORIES } from "@/contexts/RepContext";
import { CompanyLogo } from "@/components/ui/company-logo";
import { PageHeader } from "@/components/app-shell/PageHeader";
import { DataErrorBanner } from "@/components/ui/data-error-banner";
import { EmptyWorkspace } from "@/components/ui/empty-workspace";
import { VECTOR_FORMULA_SUMMARY } from "@shared/vectorScoringRules";


/**
 * War Room Dashboard - Beautiful modern redesign
 * Daily command center for sales reps with stunning visuals
 */
export default function Home() {
  const [, setLocation] = useLocation();
  const { user, loading: authLoading } = useAuth();
  const isDemoUser = user?.email?.includes('demo') || false;
  const { selectedRep, repInfo: globalRepInfo, matchesTerritory } = useRep();
  const [expandedActions, setExpandedActions] = useState<Record<number, boolean>>({});
  
  // Get the effective email based on selection
  const userEmail = selectedRep || user?.email || '';
  
  // All hooks must be called before any early returns (React rules of hooks)
  const { data: repStats, error: repStatsError } = trpc.priorityActions.getRepStats.useQuery({ userEmail }, { enabled: !!user });
  const { data: accounts, isLoading: accountsLoading } = trpc.accounts.list.useQuery(undefined, { enabled: !!user });
  const { data: enrichedPriorityActions, isLoading: priorityLoading } = trpc.priorityActions.getEnriched.useQuery({ limit: 3, userEmail }, { enabled: !!user });
  const { data: topKeywords, error: topKeywordsError } = trpc.sixsenseAnalytics.getKeywords.useQuery({ limit: 10 }, { enabled: !!user });
  const { data: opportunitiesData } = trpc.opportunities.list.useQuery(undefined, { enabled: !!user });

  // Unworked high intent: accounts with high intent but no calls and no open opportunity
  const { data: unworkedHighIntent, isError: unworkedError } = trpc.hotLeads.getUnworkedHighIntent.useQuery(
    { limit: 8, minIntentScore: 70, noActivityDays: 14 },
    { enabled: !!user }
  );

  // Going quiet: intent dropped over last 3 readings or no new reading
  const { data: goingQuiet, isError: goingQuietError } = trpc.hotLeads.getGoingQuiet.useQuery(
    { limit: 8, minIntentScore: 40, noActivityDays: 14 },
    { enabled: !!user }
  );

  // Show login screen if not authenticated (after all hooks)
  if (!authLoading && !user) {
    return (
      <div className="flex items-center justify-center">
        <div className="flex flex-col items-center gap-8 p-8 max-w-md w-full">
          <div className="flex flex-col items-center gap-6">
            <div className="relative">
              <img
                src={APP_LOGO}
                alt={APP_TITLE}
                className="h-20 w-20 rounded-md object-cover"
              />
            </div>
            <div className="text-center space-y-2">
              <h1 className="text-2xl font-semibold tracking-tight">{APP_TITLE}</h1>
              <p className="text-sm text-ink-muted">
                Your AI-powered sales intelligence command center
              </p>
            </div>
          </div>
          <div className="w-full space-y-3">
            <Button asChild size="lg" className="w-full">
              <Link href="/login">Sign In</Link>
            </Button>
            <Button asChild size="lg" variant="outline" className="w-full">
              <Link href="/signup">Create Account</Link>
            </Button>
            <div className="relative my-4">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t" />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-background px-2 text-muted-foreground">or</span>
              </div>
            </div>
            <Button asChild size="lg" variant="ghost" className="w-full text-muted-foreground">
              <Link href="/request-access">Request Demo Access</Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // Beautiful loading state
  if (accountsLoading) {
    return (
      <div>
        <div className="container py-1 space-y-5 max-w-7xl">
          {/* Hero skeleton */}
          <div className="space-y-4">
            <div className="h-12 w-96 skeleton" />
            <div className="h-6 w-80 skeleton" />
          </div>

          {/* Stats skeleton */}
          <div className="grid gap-6 md:grid-cols-4">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="h-32 skeleton rounded-md" />
            ))}
          </div>

          {/* Content skeleton */}
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="lg:col-span-2 space-y-6">
              <div className="h-96 skeleton rounded-md" />
              <div className="h-64 skeleton rounded-md" />
            </div>
            <div className="space-y-6">
              <div className="h-80 skeleton rounded-md" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Use global rep context for territory info
  const isKnownRep = !!globalRepInfo;
  const repName = globalRepInfo?.name.split(' ')[0] || '';
  const repTerritory = globalRepInfo?.region || '';
  const repSize = globalRepInfo?.label.includes('<2K') ? '<2K employees' : '2K+ employees';

  // Process accounts data - filtered by rep territory
  const topAccounts = accounts
    ?.filter((a: any) => matchesTerritory(a.region || '', a.employeeCount || 0))
    .map((a: any) => ({
      ...a,
      intentScoreNum: parseInt(String(a.intentScore || 0), 10)
    }))
    .sort((a: any, b: any) => b.intentScoreNum - a.intentScoreNum)
    .slice(0, 15) || [];

  // Use rep-specific stats if available, otherwise fall back to all accounts
  const hotLeads = repStats?.hotLeads ?? accounts?.filter((a: any) => parseInt(String(a.intentScore || 0)) >= 70).length ?? 0;
  const warmLeads = repStats?.warmLeads ?? accounts?.filter((a: any) => {
    const score = parseInt(String(a.intentScore || 0));
    return score >= 40 && score < 70;
  }).length ?? 0;
  const totalAccounts = repStats?.totalAccounts ?? accounts?.length ?? 0;
  // No invented fallback. This tile is a count of qualified accounts with no opportunity;
  // guessing "80% of everything" when the server hasn't answered yet put a fabricated
  // number under a real-looking label. Until repStats arrives, show nothing.
  const sixQAGap = repStats?.sixQAGap;

  const timeOfDay = (() => {
    const h = new Date().getHours();
    if (h < 12) return "morning";
    if (h < 18) return "afternoon";
    return "evening";
  })();

  // Scoped to the rep's territory like every other tile in this row. Summing every open
  // opportunity in the workspace put a $21.3M company-wide figure under a heading that
  // reads "West territory", which overstates a 66-account book by roughly twentyfold.
  const territoryAccountIds = new Set(
    (accounts ?? [])
      .filter((a: any) => matchesTerritory(a.region || "", a.employeeCount || 0))
      .map((a: any) => a.id)
  );
  const openPipeline =
    opportunitiesData
      ?.filter(
        (opp: any) =>
          String(opp.status ?? "Open").toLowerCase() === "open" &&
          territoryAccountIds.has(opp.accountId)
      )
      .reduce((sum: number, opp: any) => sum + (Number(opp.amount) || 0), 0) || 0;

  // Use enriched priority actions with contact data
  const priorityActions = (enrichedPriorityActions || []).map((action, index) => ({
    ...action,
    priority: index === 0 ? "critical" : index === 1 ? "high" : "medium",
    icon: index === 0 ? Flame : index === 1 ? Zap : Linkedin,
    gradient: index === 0 ? " " : index === 1 ? " " : " ",
  }));

  return (
    <div>
      <DemoTour />
      <div className="container max-w-[1500px] space-y-5 py-1">
        <PageHeader
          title={`Good ${timeOfDay}${repName ? `, ${repName}` : ""}`}
          description={
            isKnownRep
              ? `${repTerritory} territory · ${repSize}`
              : "Your pipeline at a glance"
          }
          actions={
            <>
              <RepSwitcher />
              <Button asChild variant="outline">
                <Link href="/top-accounts">
                  <Target className="size-4" />
                  Top 15
                </Link>
              </Button>
              <Button asChild variant="signal">
                <Link href="/outreach">
                  <Mail className="size-4" />
                  Generate outreach
                </Link>
              </Button>
            </>
          }
        />

        <DataErrorBanner
          errors={[repStatsError, topKeywordsError]}
          message="Some dashboard data could not be loaded. Rep counts may show workspace-wide numbers instead of territory-specific ones, and trending keywords may be missing."
        />

        {/* A brand-new workspace has nothing in it, and every tile below reads as a
            statement about a business: "Accounts 0 · Hot 0 · Open pipeline $0 · No
            qualified accounts". That is the first screen a self-serve customer sees,
            and it describes an empty pipeline rather than an empty workspace. Say
            which one it is before they read the numbers as their own. */}
        {!accountsLoading && (accounts?.length ?? 0) === 0 ? (
          <Card className="border-caution/30 bg-caution-subtle/50">
            <CardContent className="py-10 text-center">
              <Database className="mx-auto mb-4 h-12 w-12 text-caution" />
              <h3 className="mb-1 text-xl font-semibold">No data yet</h3>
              <p className="mx-auto max-w-md text-sm text-ink-muted mb-6">
                This workspace is empty. Load sample data to see the dashboard in action,
                or import your own accounts.
              </p>
              <div className="flex flex-col sm:flex-row gap-3 justify-center">
                <Button
                  onClick={() => setLocation("/organization")}
                  variant="outline"
                  className="w-full sm:w-auto"
                >
                  <RefreshCw className="mr-2 h-4 w-4" /> Load Demo Data
                </Button>
                <Button onClick={() => setLocation("/import")}>
                  Import CSV
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : null}

        {/* Slim horizontal metric ticker so priority actions sit above the fold */}
        <div
          className="flex flex-wrap items-center gap-y-1 divide-x divide-border rounded-lg border border-border bg-surface-1 px-1 py-1.5"
          aria-label="Pipeline summary"
        >
          <button
            type="button"
            onClick={() => setLocation("/accounts")}
            className="flex items-center gap-2 px-3 py-1 text-left transition-colors hover:bg-surface-2 rounded-l-md"
          >
            <span className="text-xs text-ink-muted">Accounts</span>
            <span className="text-sm font-semibold tabular-nums text-foreground">{totalAccounts}</span>
          </button>
          <button
            type="button"
            onClick={() => setLocation("/accounts?filter=hot")}
            className="flex items-center gap-2 px-3 py-1 text-left transition-colors hover:bg-surface-2"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-critical" aria-hidden="true" />
            <span className="text-xs text-ink-muted">Hot</span>
            <span className="text-sm font-semibold tabular-nums text-foreground">{hotLeads}</span>
          </button>
          <button
            type="button"
            onClick={() => setLocation("/accounts?filter=warm")}
            className="flex items-center gap-2 px-3 py-1 text-left transition-colors hover:bg-surface-2"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-caution" aria-hidden="true" />
            <span className="text-xs text-ink-muted">Warm</span>
            <span className="text-sm font-semibold tabular-nums text-foreground">{warmLeads}</span>
          </button>
          <button
            type="button"
            onClick={() => setLocation("/opportunities")}
            className="flex items-center gap-2 px-3 py-1 text-left transition-colors hover:bg-surface-2"
          >
            <span className="text-xs text-ink-muted">Pipeline</span>
            <span className="text-sm font-semibold tabular-nums text-positive">
              ${openPipeline.toLocaleString()}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setLocation("/accounts?filter=unworked")}
            data-metric="unworked-6qa"
            data-metric-scope={isKnownRep ? "view" : "global"}
            data-metric-value={sixQAGap !== undefined ? String(sixQAGap) : undefined}
            className="flex items-center gap-2 px-3 py-1 text-left transition-colors hover:bg-surface-2 rounded-r-md"
            title={
              sixQAGap !== undefined && hotLeads > 0
                ? `${Math.round((sixQAGap / hotLeads) * 100)}% of qualified accounts`
                : undefined
            }
          >
            <span className="text-xs text-ink-muted">Unworked</span>
            <span className="text-sm font-semibold tabular-nums text-accent">
              {sixQAGap !== undefined ? sixQAGap : repStatsError ? "Unavailable" : "Loading"}
            </span>
          </button>
        </div>

        {/* Main Content Grid */}
        <div className="grid gap-6 lg:grid-cols-3">
          {/* Left Column - Priority Actions */}
          <div className="lg:col-span-2 space-y-6">
            {/* Urgent Actions */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold tracking-tight">Priority actions</h2>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    Highest-signal accounts to work first
                  </p>
                </div>
                <Badge className="bg-critical-subtle text-critical border-critical/30">
                  <span className="tabular-nums">{priorityActions.length}</span>&nbsp;urgent
                </Badge>
              </div>

              <div className="space-y-3">
                {priorityActions.map((action) => {
                  const vectorScores = (action as any).vectorScores;
                  const engagementMetrics = (action as any).engagementMetrics;
                  const keyContactsCount = (action as any).keyContactsCount || 0;
                  const isLostOpp = (action as any).isLostOpp;
                  const dealOutcome = (action as any).dealOutcome as "won" | "lost" | "active" | undefined;
                  const temperature = (action as any).temperature;
                  const daysSinceLastEngagement = (action as any).daysSinceLastEngagement;
                  const accountOwner = (action as any).accountOwner;
                  const opportunityStatus = (action as any).opportunityStatus;
                  const salesActivities = (action as any).salesActivities;
                  const isExpanded = !!expandedActions[action.id];

                  const primaryContact = action.topContacts?.[0];
                  const primaryContactLabel = primaryContact
                    ? primaryContact.title
                      ? `${primaryContact.name} (${primaryContact.title.split(",")[0].split("–")[0].trim()})`
                      : primaryContact.name
                    : null;

                  const quietDays =
                    engagementMetrics?.daysSinceLastCall ?? daysSinceLastEngagement;
                  const statusParts: string[] = [];
                  if (temperature) statusParts.push(temperature);
                  else statusParts.push(`Intent ${action.intentScore}`);
                  if (quietDays !== null && quietDays !== undefined) {
                    statusParts.push(`${quietDays}d quiet`);
                  }
                  const statusPill = statusParts.join(" · ");

                  const tierColor = vectorScores?.tier === 1 ? 'text-positive' :
                                   vectorScores?.tier === 2 ? 'text-positive' :
                                   vectorScores?.tier === 3 ? 'text-caution' :
                                   vectorScores?.tier === 4 ? 'text-caution' : 'text-critical';

                  return (
                    <Card key={action.id} className="transition-colors hover:border-accent/30">
                      <CardContent className="p-5">
                        <div className="flex items-start gap-4">
                          <CompanyLogo name={action.name} website={action.domain} size="md" />
                          <div className="flex-1 min-w-0 space-y-2.5">
                            {/* Header: Account name + 1 clean status pill */}
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                <Link href={`/accounts/${action.id}`} className="font-semibold text-base text-foreground hover:text-accent transition-colors truncate">
                                  {action.name}
                                </Link>
                                <Badge
                                  variant="outline"
                                  className={`text-xs font-medium ${
                                    temperature === 'Hot'
                                      ? 'border-critical/30 bg-critical-subtle text-critical'
                                      : temperature === 'Warm'
                                        ? 'border-caution/30 bg-caution-subtle text-caution'
                                        : 'border-border text-ink-muted'
                                  }`}
                                >
                                  {statusPill}
                                </Badge>
                                {dealOutcome === 'won' && (
                                  <Badge className="text-xs bg-positive-subtle text-positive border-positive/30">
                                    Closed Won · Follow-up open
                                  </Badge>
                                )}
                                {isLostOpp && (
                                  <Badge className="text-xs bg-critical-subtle text-critical border-critical/30">
                                    Closed Lost
                                  </Badge>
                                )}
                              </div>
                            </div>

                            {/* The Hook (Why now) */}
                            <p className="text-sm text-ink-muted leading-relaxed">
                              {action.whyNow}
                            </p>

                            {/* Primary Action + Progressive Disclosure Toggle */}
                            <div className="flex flex-wrap items-center gap-3 pt-0.5">
                              <Button asChild size="sm">
                                <Link href={`/accounts/${action.id}`}>
                                  Open brief{primaryContactLabel ? ` · ${primaryContactLabel}` : ''}
                                  <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                                </Link>
                              </Button>
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedActions((prev) => ({
                                    ...prev,
                                    [action.id]: !prev[action.id],
                                  }))
                                }
                                className="inline-flex items-center gap-1 text-xs font-medium text-ink-muted hover:text-foreground transition-colors"
                              >
                                {isExpanded ? (
                                  <>
                                    Hide details
                                    <ChevronUp className="h-3.5 w-3.5" />
                                  </>
                                ) : (
                                  <>
                                    View {action.contactCount || action.topContacts?.length || 0} contacts &amp; details
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  </>
                                )}
                              </button>
                            </div>

                            {/* Progressive Disclosure Drawer */}
                            {isExpanded && (
                              <div className="mt-3 pt-3 border-t border-border space-y-3 text-sm">
                                <p className="text-xs text-ink-muted">
                                  Intent <span className="tabular-nums text-accent">{action.intentScore}</span>
                                  {action.industry && <> · {action.industry}</>}
                                  {action.employeeCount && <> · <span className="tabular-nums">{action.employeeCount.toLocaleString()}</span> employees</>}
                                  {action.region && <> · {action.region}</>}
                                  {accountOwner && <> · Owner: {accountOwner}</>}
                                </p>

                                {action.nextBestAction && (
                                  <div className="border-l-2 border-border pl-3">
                                    <div className="text-2xs font-medium tracking-wide text-ink-faint uppercase">
                                      Next best action
                                    </div>
                                    <p className="mt-0.5 text-sm text-foreground">{action.nextBestAction}</p>
                                  </div>
                                )}

                                {action.topContacts && action.topContacts.length > 0 && (
                                  <div className="space-y-1">
                                    <p className="text-xs font-semibold text-ink-muted">
                                      Contacts (<span className="tabular-nums">{action.contactCount}</span>)
                                      {keyContactsCount > 0 && <> · <span className="tabular-nums">{keyContactsCount}</span> executives</>}
                                    </p>
                                    {action.topContacts.slice(0, 3).map((contact: any, idx: number) => (
                                      <p key={idx} className="text-xs text-foreground">
                                        • <span className={`font-medium ${contact.isKeyTitle ? 'text-accent' : ''}`}>{contact.name}</span>
                                        {contact.title && <span className="text-ink-muted"> — {contact.title}</span>}
                                      </p>
                                    ))}
                                  </div>
                                )}

                                <div className="flex flex-wrap items-center gap-3 text-xs text-ink-muted">
                                  <span className="inline-flex items-center gap-1">
                                    <Calendar className="h-3 w-3" />
                                    Last call: {engagementMetrics?.lastCallFormatted || 'Never'}
                                  </span>
                                  <span>•</span>
                                  <span><span className="tabular-nums">{engagementMetrics?.totalCalls || 0}</span> calls</span>
                                  {salesActivities > 0 && (
                                    <>
                                      <span>•</span>
                                      <span><span className="tabular-nums">{salesActivities}</span> activities</span>
                                    </>
                                  )}
                                  {opportunityStatus && (
                                    <>
                                      <span>•</span>
                                      <span>Opp: {opportunityStatus}</span>
                                    </>
                                  )}
                                </div>

                                {vectorScores && (() => {
                                  const parts = [
                                    ["Engagement", vectorScores.engagement, "Calls, recency and how many people you've reached"],
                                    ["Conversion", vectorScores.conversion, "Intent score and how far along the buying stage is"],
                                    ["Strategic", vectorScores.strategic, "Company size, industry fit and tech stack overlap"],
                                    ["Timing", vectorScores.timing, "How long since the last touch, against how hot they are"],
                                  ] as const;
                                  const weakest = Math.min(...parts.map(p => p[1] ?? 100));
                                  return (
                                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
                                      <div title={VECTOR_FORMULA_SUMMARY}>
                                        <div className="text-2xs tracking-wide text-ink-faint uppercase">VECTOR</div>
                                        <div className={`text-sm font-semibold tabular-nums ${tierColor}`}>
                                          {vectorScores.composite}<span className="text-2xs font-normal text-ink-faint">/100 · T{vectorScores.tier}</span>
                                        </div>
                                      </div>
                                      {parts.map(([label, value, help]) => (
                                        <div key={label} title={help}>
                                          <div className="text-2xs tracking-wide text-ink-faint uppercase">
                                            {label}
                                          </div>
                                          <div
                                            data-numeric
                                            className={`text-sm font-medium tabular-nums ${
                                              value === weakest ? "text-caution" : ""
                                            }`}
                                          >
                                            {value}
                                            <span className="text-2xs font-normal text-ink-faint">/100</span>
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  );
                                })()}
                              </div>
                            )}
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </div>

            {/* Top Accounts Preview */}
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-2xl">Top Accounts Today</CardTitle>
                    <CardDescription className="mt-1">Ranked by intent score</CardDescription>
                  </div>
                  <Button asChild variant="outline">
                    <Link href="/accounts">
                      View All
                      <ArrowRight className="ml-2 h-4 w-4" />
                    </Link>
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {topAccounts.slice(0, 5).map((account: any, index: number) => {
                    const intentScore = account.intentScoreNum;
                    const intentLevel = intentScore >= 70 ? "hot" : intentScore >= 40 ? "warm" : "cold";
                    const badgeClass = intentScore >= 70 ? "badge-danger" : intentScore >= 40 ? "badge-warning" : "badge-primary";

                    return (
                      <Link key={account.id} href={`/accounts/${account.id}`}>
                        <div className="flex flex-wrap items-center gap-4 p-4 rounded-md border border-border/50 hover:border-primary/50 hover:bg-accent/50 transition-all cursor-pointer group">
                          <div className="flex items-center justify-center w-10 h-10 rounded-sm bg-accent-subtle border border-accent/30 text-accent font-bold">
                            {index + 1}
                          </div>
                          <div className="flex-1 min-w-0">
                            <h4 className="font-semibold text-lg group-hover:text-primary transition-colors">{account.name}</h4>
                            <p className="text-sm text-muted-foreground">
                              {account.industry} {account.employeeCount && `• ${account.employeeCount} employees`}
                            </p>
                          </div>
                          <Badge className={badgeClass}>
                            {intentScore} {intentLevel}
                          </Badge>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Right Column - Tasks & Quick Actions */}
          <div className="space-y-6">
            {/* The daily loop, in order: what I owe, what moved, who's hot. Own
                commitments come first — they outrank anything the system inferred. */}
            <FollowUps limit={8} />

            <WhatChanged limit={6} />

            <HotLeadsWidget limit={10} compact={false} />

            {/* Unworked High Intent */}
            <Card className="border border-critical/30 bg-critical-subtle/50">
              <CardHeader className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Flame className="h-4 w-4 text-critical" />
                  Unworked High Intent
                </CardTitle>
                <Badge variant="destructive" className="text-xs">
                  {unworkedHighIntent?.length ?? 0}
                </Badge>
              </CardHeader>
              <CardContent className="space-y-2 p-3">
                {unworkedError ? (
                  <div className="text-xs text-critical">Unable to load unworked accounts</div>
                ) : unworkedHighIntent?.length === 0 ? (
                  <div className="text-xs text-ink-muted">No unworked high-intent accounts</div>
                ) : (
                  <ul className="space-y-1.5">
                    {unworkedHighIntent?.map((a: any) => (
                      <li key={a.accountId} className="flex items-start gap-2 p-1.5 rounded-sm hover:bg-critical/5 transition-colors">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1">
                            <span className="text-xs font-semibold text-critical">{a.intentScore}</span>
                            <span className="text-xs text-critical border-critical/20 border px-1 py-0 rounded">
                              {a.rule}
                            </span>
                          </div>
                          <div className="text-sm font-medium text-foreground truncate">{a.accountName}</div>
                          <div className="text-xs text-ink-muted">
                            {a.contactName ? `${a.contactName} — ${a.contactTitle || ''}` : 'No contact on file'}
                            {a.contactEmail ? ` · ${a.contactEmail}` : ''}
                          </div>
                          <div className="text-xs text-ink-faint">{a.reason}</div>
                        </div>
                        <Button asChild variant="ghost" size="icon-sm" className="p-1">
                          <Link href={`/accounts/${a.accountId}`}>
                            <ArrowRight className="size-3" />
                          </Link>
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            {/* Going Quiet */}
            <Card className="border border-caution/30 bg-caution-subtle/50">
              <CardHeader className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <TrendingUp className="h-4 w-4 text-caution" />
                  Going Quiet
                </CardTitle>
                <Badge variant="caution" className="text-xs">
                  {goingQuiet?.length ?? 0}
                </Badge>
              </CardHeader>
              <CardContent className="space-y-2 p-3">
                {goingQuietError ? (
                  <div className="text-xs text-caution">Unable to load going-quiet accounts</div>
                ) : goingQuiet?.length === 0 ? (
                  <div className="text-xs text-ink-muted">No accounts going quiet</div>
                ) : (
                  <ul className="space-y-1.5">
                    {goingQuiet?.map((a: any) => (
                      <li key={a.accountId} className="flex items-start gap-2 p-1.5 rounded-sm hover:bg-caution/5 transition-colors">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1">
                            <span className="text-xs font-semibold text-caution">{a.intentScore}</span>
                            {a.drop !== null && (
                              <span className="text-xs text-critical border-critical/20 border px-1 py-0 rounded">
                                ▼{a.drop} pts
                              </span>
                            )}
                            <span className="text-xs text-caution border-caution/20 border px-1 py-0 rounded">
                              {a.rule}
                            </span>
                          </div>
                          <div className="text-sm font-medium text-foreground truncate">{a.accountName}</div>
                          <div className="text-xs text-ink-muted">
                            {a.contactName ? `${a.contactName} — ${a.contactTitle || ''}` : 'No contact on file'}
                            {a.contactEmail ? ` · ${a.contactEmail}` : ''}
                          </div>
                          <div className="text-xs text-ink-faint">{a.reason}</div>
                        </div>
                        <Button asChild variant="ghost" size="icon-sm" className="p-1">
                          <Link href={`/accounts/${a.accountId}`}>
                            <ArrowRight className="size-3" />
                          </Link>
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            {/* This Week's Focus */}
            <Card>
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2">
                  <Calendar className="h-5 w-5 text-primary" />
                  This Week's Focus
                </CardTitle>
                <CardDescription>Your priorities for the week</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap items-start gap-3 group">
                  <Checkbox id="task1" className="mt-1" />
                  <label htmlFor="task1" className="text-sm font-medium leading-relaxed cursor-pointer group-hover:text-primary transition-colors">
                    Follow up with hot leads ({hotLeads} accounts{globalRepInfo ? ` in ${globalRepInfo.region}` : ''})
                  </label>
                </div>
                <div className="flex flex-wrap items-start gap-3 group">
                  <Checkbox id="task2" className="mt-1" />
                  <label htmlFor="task2" className="text-sm font-medium leading-relaxed cursor-pointer group-hover:text-primary transition-colors">
                    Review warm leads ({warmLeads} accounts{globalRepInfo ? ` in ${globalRepInfo.region}` : ''})
                  </label>
                </div>
                <div className="flex flex-wrap items-start gap-3 group">
                  <Checkbox id="task3" className="mt-1" />
                  <label htmlFor="task3" className="text-sm font-medium leading-relaxed cursor-pointer group-hover:text-primary transition-colors">
                    {/* Every other item in this list is scoped to the rep's own territory
                        (task1/task2 already append "in {region}"); this one read from
                        sixsenseAnalytics.getSummary, which is workspace-wide with no
                        territory parameter at all. It also now matches the "Unworked 6QA"
                        tile above by construction — both read sixQAGap — instead of the
                        tile and the checklist item beside it citing two different sources. */}
                    Work unworked 6QAs ({sixQAGap ?? 0} accounts{globalRepInfo ? ` in ${globalRepInfo.region}` : ''})
                  </label>
                </div>
                <div className="flex flex-wrap items-start gap-3 group">
                  <Checkbox id="task4" className="mt-1" />
                  <label htmlFor="task4" className="text-sm font-medium leading-relaxed cursor-pointer group-hover:text-primary transition-colors">
                    Engage priority accounts ({priorityActions.length} urgent)
                  </label>
                </div>
              </CardContent>
            </Card>

            {/* Trending Intent Keywords */}
            <Card className="border border-accent/30">
              <CardHeader className="pb-3">
                <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                  <TrendingUp className="h-5 w-5 text-accent" />
                  Trending Intent Keywords
                </CardTitle>
                <CardDescription className="text-xs">
                  {globalRepInfo ? 'Company-wide trends (all territories)' : 'What accounts are researching'}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {topKeywords?.keywords?.slice(0, 8).map((kw: any) => (
                  <div key={kw.keyword} className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground truncate">{kw.keyword}</span>
                    <Badge variant="outline" className="text-xs ml-2">{kw.totalAccounts}</Badge>
                  </div>
                ))}
                {(!topKeywords?.keywords || topKeywords.keywords.length === 0) && (
                  <p className="text-sm text-muted-foreground">No keyword data available</p>
                )}
              </CardContent>
            </Card>


          </div>
        </div>
      </div>
    </div>
  );
}
