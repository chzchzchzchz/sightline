import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { SafeStreamdown } from "@/components/SafeStreamdown";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import {
  AlertTriangle,
  ChevronDown,
  FileText,
  Mail,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Target,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import { toast } from "sonner";

/**
 * "What to do next" — the last third of the daily loop.
 *
 * The intelligence engine has always produced a structured judgement: a situation
 * read, why-now points, ranked actions, and risks, each carrying the specific
 * signal it rests on. Until now the UI only ever received that flattened into a
 * markdown blob, so an *action* could not be shown as an action — it was a line
 * of prose in the middle of a document a rep had to read to the end.
 *
 * This renders the structure directly. Evidence stays attached to every claim
 * because it is the reason to trust the claim; a recommendation whose basis you
 * cannot check is worse than no recommendation.
 */

type Priority = "high" | "medium" | "low" | (string & {});

function priorityMeta(priority: Priority): {
  variant: "critical" | "caution" | "positive" | "secondary";
  label: string;
} {
  switch (String(priority).toLowerCase()) {
    case "high":
      return { variant: "critical", label: "High" };
    case "medium":
      return { variant: "caution", label: "Medium" };
    case "low":
      return { variant: "positive", label: "Low" };
    default:
      return { variant: "secondary", label: String(priority || "—") };
  }
}

function humanizeEvidence(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  if (/^coverageMissing\b/i.test(s)) return "Signal coverage gaps";
  const mScore = s.match(/^intent\.score[\s:=]+(\d+)/i);
  if (mScore) return `Intent score · ${mScore[1]}/100`;
  const mDays = s.match(/^conversations\.daysSinceLastCall[\s:=]+(\d+)/i);
  if (mDays) return `Last call · ${mDays[1]}d ago`;
  const mStakeholder = s.match(/^stakeholders(?:\[\d+\])?(?:\.([a-zA-Z]+))?[\s:=]+(.+)$/i);
  if (mStakeholder) return `Stakeholder · ${mStakeholder[2].trim()}`;
  const mTrigger = s.match(/^triggers?[\s:=]+(.+)$/i);
  if (mTrigger) return `Trigger · ${mTrigger[1].trim()}`;
  const mConv = s.match(/^conversations?[\s:=]+(.+)$/i);
  if (mConv) return `Call · ${mConv[1].trim()}`;
  return s
    .replace(/\[\d*\]/g, "")
    .replace(/^([a-z]+)\.([a-zA-Z]+)[\s:=]+/, (_, a, b) => `${a[0].toUpperCase()}${a.slice(1)} ${b.replace(/([A-Z])/g, " $1").toLowerCase()} · `)
    .replace(/:\s*$/, "");
}

/** Evidence is the load-bearing part, rendered as a clean inline signal pill. */
function Evidence({ children }: { children: string }) {
  const label = humanizeEvidence(children);
  if (!label) return null;
  return (
    <span className="inline-flex max-w-full items-center truncate rounded-sm bg-muted/70 px-2 py-0.5 text-2xs text-ink-subtle">
      {label}
    </span>
  );
}

export function AccountJudgement({ accountId }: { accountId: number }) {
  const [showFullBrief, setShowFullBrief] = useState(false);
  const [drafts, setDrafts] = useState<
    Record<number, { available: boolean; degraded?: boolean; subject?: string; body?: string; usedFacts: string[]; reason?: string }>
  >({});
  const [draftingIdx, setDraftingIdx] = useState<number | null>(null);
  const [writeBackIdx, setWriteBackIdx] = useState<number | null>(null);
  const [writeBackNotice, setWriteBackNotice] = useState<string | null>(null);
  const [feedbackReasonKey, setFeedbackReasonKey] = useState<string | null>(null);
  const [feedbackReason, setFeedbackReason] = useState("");

  const brief = trpc.intel.accountBrief.useQuery(
    { accountId },
    { enabled: accountId > 0, refetchOnWindowFocus: false }
  );
  const feedbackQuery = trpc.intel.getBriefFeedback.useQuery(
    { accountId },
    { enabled: accountId > 0, refetchOnWindowFocus: false }
  );
  const writeBackSetting = trpc.intel.getWriteBackSetting.useQuery(undefined, {
    refetchOnWindowFocus: false,
  });
  const draftEmail = trpc.intel.draftActionEmail.useMutation();
  const writeBack = trpc.intel.writeBackActionToSalesforce.useMutation();
  const submitFeedback = trpc.intel.submitBriefFeedback.useMutation({
    onSuccess: () => {
      feedbackQuery.refetch();
      setFeedbackReasonKey(null);
      setFeedbackReason("");
    },
  });

  const handleDraftEmail = async (idx: number, actionText: string) => {
    setDraftingIdx(idx);
    try {
      const res = await draftEmail.mutateAsync({ accountId, actionText });
      setDrafts((prev) => ({ ...prev, [idx]: res }));
    } catch (e: any) {
      toast.error(e?.message || "Failed to draft email");
    } finally {
      setDraftingIdx(null);
    }
  };

  const handleWriteBack = async (idx: number, action: string, evidence: string, priority?: string) => {
    setWriteBackIdx(idx);
    setWriteBackNotice(null);
    try {
      const res = await writeBack.mutateAsync({ accountId, action, evidence, priority });
      if (res.ok) {
        toast.success(res.message);
      } else {
        setWriteBackNotice(res.message);
        toast.error(res.message);
      }
    } catch (e: any) {
      toast.error(e?.message || "Salesforce write-back failed");
    } finally {
      setWriteBackIdx(null);
    }
  };

  const sendVote = (section: string, itemIndex: number, vote: "up" | "down") => {
    const key = `${section}:${itemIndex}`;
    if (vote === "down" && feedbackReasonKey !== key) {
      setFeedbackReasonKey(key);
      return;
    }
    submitFeedback.mutate({
      accountId,
      section,
      itemIndex,
      vote,
      reason: feedbackReasonKey === key ? feedbackReason : undefined,
    });
  };

  const renderFeedback = (section: string, itemIndex: number) => {
    const key = `${section}:${itemIndex}`;
    const existing = feedbackQuery.data?.[key];
    return (
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          aria-label={`Thumbs up ${section} ${itemIndex + 1}`}
          onClick={() => sendVote(section, itemIndex, "up")}
          className={cn(
            "inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-2xs border",
            existing?.vote === "up"
              ? "border-positive/40 bg-positive-subtle text-positive"
              : "border-border-subtle text-ink-subtle hover:text-foreground"
          )}
        >
          <ThumbsUp className="size-3" />
        </button>
        <button
          type="button"
          aria-label={`Thumbs down ${section} ${itemIndex + 1}`}
          onClick={() => sendVote(section, itemIndex, "down")}
          className={cn(
            "inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-2xs border",
            existing?.vote === "down"
              ? "border-critical/40 bg-critical-subtle text-critical"
              : "border-border-subtle text-ink-subtle hover:text-foreground"
          )}
        >
          <ThumbsDown className="size-3" />
        </button>
        {feedbackReasonKey === key && (
          <span className="flex items-center gap-1">
            <input
              type="text"
              value={feedbackReason}
              onChange={(e) => setFeedbackReason(e.target.value)}
              placeholder="Optional reason..."
              className="h-6 rounded-sm border border-border-strong bg-background px-2 text-2xs"
            />
            <Button
              size="sm"
              variant="outline"
              className="h-6 px-2 text-2xs"
              onClick={() =>
                submitFeedback.mutate({
                  accountId,
                  section,
                  itemIndex,
                  vote: "down",
                  reason: feedbackReason,
                })
              }
            >
              Save
            </Button>
          </span>
        )}
      </div>
    );
  };

  const judgement = brief.data?.judgement ?? null;
  const dropped = brief.data?.droppedClaims ?? [];

  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle className="flex flex-wrap items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-2">
              <Sparkles className="size-4 text-accent" />
              What to do next
            </span>
            <span className="mt-1 block text-xs font-normal text-ink-muted">
              Judgement from this account&apos;s own signals. Every claim cites the signal
              it rests on.
            </span>
          </span>

          <span className="flex shrink-0 flex-wrap items-center gap-2">
            {brief.data?.generatedAt && (
              <span className="rounded-sm bg-muted px-2 py-1 text-2xs text-ink-muted">
                Generated {new Date(brief.data.generatedAt).toLocaleString()}
              </span>
            )}
            {brief.data?.stale && (
              <Badge variant="caution" size="sm">
                Stale
              </Badge>
            )}
            {brief.data?.cached && (
              <span className="rounded-sm bg-muted px-2 py-1 text-2xs text-ink-muted">
                Cached
              </span>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Regenerate brief"
              onClick={() => brief.refetch()}
              disabled={brief.isFetching}
            >
              <RefreshCw className={cn("size-4", brief.isFetching && "animate-spin")} />
            </Button>
          </span>
        </CardTitle>
      </CardHeader>

      <CardContent className="space-y-4 pt-4">
        {brief.isLoading ? (
          <div className="space-y-2.5">
            <Skeleton className="h-3 w-11/12" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-9/12" />
            <div className="pt-1.5">
              <Skeleton className="h-12 w-full" />
            </div>
          </div>
        ) : brief.isError ? (
          <EmptyState
            icon={AlertTriangle}
            title="Brief unavailable"
            description={brief.error.message}
            compact
          />
        ) : !brief.data ? (
          <EmptyState
            icon={Sparkles}
            title="No brief yet"
            description="Nothing has been generated for this account."
            compact
          />
        ) : (
          <>
            {/* Situation — the opening read, one paragraph. */}
            {judgement?.situation && (
              <p className="text-sm leading-relaxed text-foreground">
                {judgement.situation}
              </p>
            )}

            {/* Degraded is stated, never hidden: a brief with no model behind it is
                still useful, but the reader must know which one they are holding. */}
            {brief.data.degraded && (
              <div className="flex items-start gap-2 rounded-sm border border-caution/30 bg-caution-subtle p-2.5">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-caution" />
                <p className="text-xs leading-relaxed text-foreground">
                  {brief.data.degradedReason ||
                    "No model was reachable, so this account has facts but no interpretation."}
                  {" "}The figures below are read directly from your data.
                </p>
              </div>
            )}

            {/* Why now */}
            {!!judgement?.whyNow?.length && (
              <section>
                <h3 className="mb-1.5 text-2xs font-semibold uppercase tracking-wide text-ink-muted">
                  Why now
                </h3>
                <ul className="space-y-2">
                  {judgement.whyNow.map((w, i) => (
                    <li key={i} className="rounded-sm border border-border-subtle/60 bg-surface-raised/50 px-3 py-2">
                      <p className="text-sm font-medium leading-snug text-foreground">{w.point}</p>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                        {w.evidence ? <Evidence>{w.evidence}</Evidence> : <span />}
                        <div className="[&>div]:mt-0">{renderFeedback("whyNow", i)}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Next actions — the point of the whole page. Ranked, each executable. */}
            {!!judgement?.actions?.length && (
              <section>
                <h3 className="mb-1.5 flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wide text-ink-muted">
                  <Target className="size-3" />
                  Next actions
                </h3>
                <ol className="space-y-2">
                  {judgement.actions.map((a, i) => {
                    const p = priorityMeta(a.priority);
                    return (
                      <li
                        key={i}
                        className="rounded-sm border border-border-subtle bg-surface-raised p-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <p className="min-w-0 flex-1 text-sm font-medium leading-snug text-foreground">
                            <span
                              data-numeric
                              className="mr-1.5 tabular-nums text-ink-subtle"
                            >
                              {i + 1}.
                            </span>
                            {a.action}
                          </p>
                          <Badge variant={p.variant} size="sm" className="shrink-0 mt-0.5">
                            {p.label}
                          </Badge>
                        </div>
                        {a.rationale && (
                          <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                            {a.rationale}
                          </p>
                        )}
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2.5 text-2xs"
                              disabled={draftingIdx === i}
                              onClick={() => handleDraftEmail(i, a.action)}
                            >
                              <Mail className="mr-1 size-3" />
                              {draftingIdx === i ? "Drafting…" : "Draft email"}
                            </Button>
                            {writeBackSetting.data?.enabled && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2.5 text-2xs"
                                disabled={writeBackIdx === i}
                                onClick={() =>
                                  handleWriteBack(i, a.action, a.evidence || a.rationale || a.action, a.priority)
                                }
                              >
                                <Send className="mr-1 size-3" />
                                {writeBackIdx === i ? "Pushing…" : "Push to Salesforce"}
                              </Button>
                            )}
                            {a.evidence && <Evidence>{a.evidence}</Evidence>}
                          </div>
                          <div className="[&>div]:mt-0">{renderFeedback("actions", i)}</div>
                        </div>
                        {drafts[i] && (
                          <div className="mt-2 rounded-sm border border-border-subtle bg-muted p-2.5 text-xs space-y-1.5">
                            {drafts[i].available ? (
                              <>
                                {drafts[i].degraded && drafts[i].reason && (
                                  <p className="text-2xs text-caution">{drafts[i].reason}</p>
                                )}
                                <p className="font-medium text-foreground">Subject: {drafts[i].subject}</p>
                                <p className="whitespace-pre-wrap text-ink-muted">{drafts[i].body}</p>
                                {drafts[i].usedFacts.length > 0 && (
                                  <p className="text-2xs text-ink-subtle">
                                    Facts used: {drafts[i].usedFacts.join(" · ")}
                                  </p>
                                )}
                              </>
                            ) : (
                              <p className="text-2xs text-caution">{drafts[i].reason}</p>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
                {writeBackNotice && (
                  <p className="mt-2 rounded-sm border border-caution/30 bg-caution-subtle px-2.5 py-1.5 text-2xs text-caution">
                    {writeBackNotice}
                  </p>
                )}
              </section>
            )}

            {/* Risks */}
            {!!judgement?.risks?.length && (
              <section>
                <h3 className="mb-1.5 flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wide text-ink-muted">
                  <AlertTriangle className="size-3" />
                  Risks
                </h3>
                <ul className="space-y-2">
                  {judgement.risks.map((r, i) => (
                    <li key={i} className="rounded-sm border border-border-subtle/60 bg-surface-raised/50 px-3 py-2">
                      <p className="text-sm font-medium leading-snug text-foreground">{r.risk}</p>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                        {r.evidence ? <Evidence>{r.evidence}</Evidence> : <span />}
                        <div className="[&>div]:mt-0">{renderFeedback("risks", i)}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* A thin brief should never be mistaken for a quiet account. If validation
                removed statements, say how many and why. */}
            {dropped.length > 0 && (
              <div className="rounded-sm border border-border-subtle bg-muted p-3">
                <p className="flex items-center gap-1.5 text-2xs font-medium text-ink-muted">
                  <ShieldCheck className="size-3 text-positive" />
                  {dropped.length} generated statement{dropped.length === 1 ? "" : "s"}{" "}
                  removed — could not be verified against your data
                </p>
                <ul className="mt-1.5 space-y-1">
                  {dropped.map((d, i) => (
                    <li key={i} className="text-2xs text-ink-subtle">
                      <span className="text-ink-muted">{d.section}</span>: {d.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* The full document stays one click away — the facts tables, stakeholder
                map, pipeline and data gaps are all in it. It just isn't the first thing
                a rep should have to read. */}
            <div className="border-t border-border-subtle pt-3">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowFullBrief(v => !v)}
                aria-expanded={showFullBrief}
              >
                <FileText className="mr-1.5 size-3.5" />
                {showFullBrief ? "Hide" : "Read"} full brief
                <ChevronDown
                  className={cn(
                    "ml-1 size-3.5 transition-transform duration-150",
                    showFullBrief && "rotate-180"
                  )}
                />
              </Button>

              {showFullBrief && (
                <div className="prose prose-sm dark:prose-invert mt-3 max-w-none prose-headings:font-semibold prose-a:text-accent">
                  <SafeStreamdown>{brief.data.markdown}</SafeStreamdown>
                </div>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
