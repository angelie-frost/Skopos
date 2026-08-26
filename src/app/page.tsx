"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  ChevronRight,
  Download,
  Eye,
  FileCode2,
  Ban,
  Loader2,
  MapPin,
  Monitor,
  Radar,
  Smartphone,
  Table2,
  Tablet,
  Terminal,
  TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScoreCards } from "@/components/dqa/score-cards";
import { CoverageSummary } from "@/components/dqa/coverage-summary";
import { UnmatchedSheet } from "@/components/dqa/unmatched-sheet";
import { ScoreHeader } from "@/components/dqa/score-header";
import { DeltaBanner } from "@/components/dqa/delta-banner";
import { ErrorMap } from "@/components/dqa/error-map";
import { ThemeToggle } from "@/components/theme-toggle";
import { IssueDrawer, GradePill } from "@/components/dqa/issue-drawer";
import { VisualCompare } from "@/components/dqa/visual-compare";
import { SpecSheet } from "@/components/dqa/spec-sheet";
import { downloadReport } from "@/lib/report/export";
import { SAMPLE_REPORT } from "@/lib/report/sample";
import { useLocalStorage } from "@/lib/hooks";
import {
  BREAKPOINTS,
  isDqaError,
  type Breakpoint,
  type Category,
  type DqaError,
  type DqaReport,
  type DqaResponse,
  type Issue,
} from "@/lib/types";

const TOKEN_STORAGE_KEY = "skopos:figma-token";
// Pre-rename key. Read once and migrated, so nobody re-pastes their token.
const LEGACY_TOKEN_KEY = "dqa-specter:figma-token";
const DEV_URL_KEY = "skopos:dev-url";
const FIGMA_URL_KEY = "skopos:figma-url";
const SCOPE_KEY = "skopos:scope-selector";

const BREAKPOINT_ICONS: Record<Breakpoint, typeof Monitor> = {
  desktop: Monitor,
  tablet: Tablet,
  mobile: Smartphone,
};

const FILTERS: Array<Category | "all"> = ["all", "typography", "color", "spacing", "layout"];

type ScanStatus = "idle" | "scanning" | "done" | "error";

export default function Page() {
  // All three inputs persist. A designer re-scans the same target five to
  // fifteen times during one fix cycle; retyping two URLs each reload is the
  // most frequent friction in the whole tool.
  const [devUrl, setDevUrl] = useLocalStorage(DEV_URL_KEY);
  const [figmaUrl, setFigmaUrl] = useLocalStorage(FIGMA_URL_KEY);
  // Scoping to one component is the highest-leverage control in the tool:
  // whole-page scans produce long reports with low match rates, while a scoped
  // scan produces a short report with a high one. It was supported end to end
  // in the backend and simply had no field.
  const [scopeSelector, setScopeSelector] = useLocalStorage(SCOPE_KEY);
  // The token is a credential: it lives in this browser, is posted per scan, and
  // is forwarded straight to Figma. Nothing persists it server-side.
  const [token, setToken] = useLocalStorage(TOKEN_STORAGE_KEY, "", LEGACY_TOKEN_KEY);
  const [breakpoint, setBreakpoint] = useState<Breakpoint>("desktop");

  const [status, setStatus] = useState<ScanStatus>("idle");
  const [failure, setFailure] = useState<DqaError | null>(null);
  const [report, setReport] = useState<DqaReport | null>(null);

  const [view, setView] = useState<"scan" | "map" | "specs" | "visual">("scan");
  const [showPassing, setShowPassing] = useState(false);
  const [showAccepted, setShowAccepted] = useState(false);
  // Off by default: the point of the cache is that a re-scan after a code fix
  // costs no Figma quota. This is the escape hatch for when the *design*
  // changed and the version probe was itself rate-limited.
  const [refreshFigma, setRefreshFigma] = useState(false);
  const [showUnmatched, setShowUnmatched] = useState(false);
  const [filter, setFilter] = useState<Category | "all">("all");
  const [selectedIssue, setSelectedIssue] = useState<Issue | null>(null);

  const groupedIssues = useMemo(
    () => groupBySection(report, filter, showPassing, showAccepted),
    [report, filter, showPassing, showAccepted],
  );
  const canScan = Boolean(devUrl && figmaUrl && token) && status !== "scanning";

  async function runScan() {
    setStatus("scanning");
    setFailure(null);

    try {
      const response = await fetch("/api/dqa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          devUrl,
          figmaUrl,
          figmaToken: token,
          breakpoint,
          refreshFigma,
          scopeSelector: scopeSelector.trim() || undefined,
        }),
      });

      const data: DqaResponse = await response.json();

      if (isDqaError(data)) {
        setFailure(data);
        setStatus("error");
        return;
      }

      setReport(data);
      setStatus("done");
    } catch {
      // Only reached if the fetch itself failed — the route always returns JSON.
      setFailure({
        error: true,
        code: "internal",
        message: "Couldn't reach the scanner.",
        hint: "Check that the dev server is still running.",
      });
      setStatus("error");
    }
  }

  function loadSample() {
    setReport(SAMPLE_REPORT);
    setFailure(null);
    setStatus("done");
  }

  return (
    <main className="min-h-screen bg-ink text-fg">
      <div className="mx-auto max-w-[1180px] px-6 py-10">
        <header className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
          <Radar className="size-5 text-accent" />
          <h1 className="font-display text-lg font-semibold tracking-tight">Skopos</h1>
          <span className="ml-1 text-xs text-muted">Measures a build against its design</span>
          <div className="ml-auto">
            <ThemeToggle />
          </div>
        </header>

        <section className="mt-7 rounded-xl border border-line bg-panel p-5">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <Field label="Dev URL" hint="The build to measure">
              <Input
                value={devUrl}
                onChange={(event) => setDevUrl(event.target.value)}
                placeholder="https://staging.example.com/pricing"
                className="font-mono text-sm"
              />
            </Field>

            <Field label="Figma frame URL" hint="Select a frame, then copy its link">
              <Input
                value={figmaUrl}
                onChange={(event) => setFigmaUrl(event.target.value)}
                placeholder="https://figma.com/design/KEY/File?node-id=1-24"
                className="font-mono text-sm"
              />
            </Field>

            <Field label="Breakpoint" hint="Viewport width">
              <div className="flex gap-1 rounded-lg border border-line bg-ink p-1">
                {(Object.keys(BREAKPOINTS) as Breakpoint[]).map((value) => {
                  const Icon = BREAKPOINT_ICONS[value];
                  const isActive = breakpoint === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setBreakpoint(value)}
                      aria-pressed={isActive}
                      title={`${BREAKPOINTS[value].label} — ${BREAKPOINTS[value].width}px`}
                      className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs transition-colors ${
                        isActive ? "bg-accent/15 text-accent" : "text-muted hover:text-fg"
                      }`}
                    >
                      <Icon className="size-3.5" />
                      <span className="font-mono">{BREAKPOINTS[value].width}</span>
                    </button>
                  );
                })}
              </div>
            </Field>
          </div>

          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <Field
              label="Scope"
              hint="Optional — limit the scan to one component"
            >
              <Input
                value={scopeSelector}
                onChange={(event) => setScopeSelector(event.target.value)}
                placeholder=".pricing-card, #hero, [data-testid=nav]"
                spellCheck={false}
              />
            </Field>
            <p className="self-end pb-2 text-[11px] leading-relaxed text-muted">
              A CSS selector. Scanning a single component against its own Figma frame gives a much
              higher match rate and a far shorter report than a whole page — it is usually the
              faster way to work through a fix cycle.
            </p>
          </div>

          <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
            <Field label="Figma access token" hint="Posted to your local scanner per scan, then straight to Figma. Never stored or logged.">
              <Input
                type="password"
                value={token}
                onChange={(event) => setToken(event.target.value)}
                placeholder="figd_…"
                className="font-mono text-sm"
              />
            </Field>

            <Button onClick={runScan} disabled={!canScan} className="h-10 gap-2 px-5">
              {status === "scanning" ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Scanning
                </>
              ) : (
                <>
                  <Radar className="size-4" />
                  Run scan
                </>
              )}
            </Button>
          </div>

          {failure && <FailureNotice failure={failure} />}
        </section>

        {status === "idle" && !report && <EmptyState onLoadSample={loadSample} />}
        {status === "scanning" && <ScanProgress />}

        {report && status !== "scanning" && (
          <>
            {/* `auto` on the left let the coverage card size itself, which
                squeezed the summary column on narrow desktops. A bounded
                minmax keeps it readable without ever starving what's beside it,
                and below `lg` the two stack. */}
            {report.delta && (
              <div className="mt-6">
                <DeltaBanner delta={report.delta} />
              </div>
            )}

            <section className="mt-4 grid gap-4 lg:grid-cols-[minmax(220px,270px)_minmax(0,1fr)]">
              {/* Coverage takes the primary slot. It gates everything else: an
                  overall score across six matched layers and one across sixty
                  are different reports, and only this says which you're reading.
                  The old dial was a weighted composite of the four cards beside
                  it — unactionable, and duplicated by its own inputs. */}
              <CoverageSummary
                coverage={report.coverage}
                onInspect={() => setShowUnmatched(true)}
              />

              <div className="min-w-0 space-y-3">
                <ScoreHeader report={report} />

                <ScoreCards
                  score={report.score}
                  categories={report.categories}
                  coverage={report.coverage}
                />

                {report.staleSuppressionCount > 0 && (
                  <div className="flex items-start gap-2 rounded-xl border border-close/30 bg-close/10 px-4 py-3 text-xs text-close">
                    <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                    <span>
                      {report.staleSuppressionCount} accepted deviation
                      {report.staleSuppressionCount === 1 ? "" : "s"} no longer{" "}
                      {report.staleSuppressionCount === 1 ? "applies" : "apply"} — the design has
                      changed since {report.staleSuppressionCount === 1 ? "it was" : "they were"}{" "}
                      agreed, so {report.staleSuppressionCount === 1 ? "it is" : "they are"} counting
                      against the score again. Open the affected checks to re-accept or fix.
                    </span>
                  </div>
                )}
              </div>
            </section>

            {/* Run metadata and exports. The counts that used to live here are
                now in the verdict header — stating them twice in two different
                units was the main source of confusion in the old layout. */}
            <div className="surface theme-surface mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-line bg-panel px-4 py-2.5 font-mono text-[11px] text-muted">
              <button
                type="button"
                onClick={() => setShowUnmatched(true)}
                className="underline-offset-2 transition-colors hover:text-fg hover:underline"
              >
                {report.unmatched.length} unmatched
              </button>
              {report.meta.figmaCache && (
                <span
                  className={report.meta.figmaCache.requestsSpent === 0 ? "text-pass" : undefined}
                  title="Figma is rate-limited per file, per plan. Cached scans spend no quota."
                >
                  {report.meta.figmaCache.requestsSpent === 0
                    ? "figma: cached, 0 requests"
                    : `figma: ${report.meta.figmaCache.requestsSpent} request${report.meta.figmaCache.requestsSpent === 1 ? "" : "s"}`}
                </span>
              )}
              <div className="ml-auto flex gap-1.5">
                <ExportButton icon={FileCode2} onClick={() => downloadReport(report, "md")}>
                  Markdown
                </ExportButton>
                <ExportButton icon={Download} onClick={() => downloadReport(report, "html")}>
                  HTML
                </ExportButton>
              </div>
            </div>

            <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-b border-line">
              <div className="-mb-px flex max-w-full overflow-x-auto">
                <Tab active={view === "scan"} icon={FileCode2} onClick={() => setView("scan")}>
                  Scan report
                </Tab>
                <Tab active={view === "map"} icon={MapPin} onClick={() => setView("map")}>
                  Error map
                </Tab>
                <Tab active={view === "specs"} icon={Table2} onClick={() => setView("specs")}>
                  Spec sheet
                </Tab>
                <Tab active={view === "visual"} icon={Eye} onClick={() => setView("visual")}>
                  Visual compare
                </Tab>
              </div>

              {view === "scan" && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-2">
                  <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted">
                    <input
                      type="checkbox"
                      checked={showPassing}
                      onChange={(event) => setShowPassing(event.target.checked)}
                      className="size-3.5 accent-accent"
                    />
                    Show passing
                  </label>

                  {report.suppressedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowAccepted((value) => !value)}
                      aria-pressed={showAccepted}
                      className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs transition-colors ${
                        showAccepted ? "bg-accent/15 text-accent" : "text-muted hover:text-fg"
                      }`}
                      title="Review what the team has agreed to ignore"
                    >
                      <Ban className="size-3" />
                      Accepted {report.suppressedCount}
                    </button>
                  )}
                  <div className="flex gap-1">
                  {FILTERS.map((value) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setFilter(value)}
                      aria-pressed={filter === value}
                      className={`rounded-full px-3 py-1 text-xs capitalize transition-colors ${
                        filter === value ? "bg-accent/15 text-accent" : "text-muted hover:text-fg"
                      }`}
                    >
                      {value}
                    </button>
                  ))}
                  </div>
                </div>
              )}
            </div>

            <div className="mt-6">
              {view === "map" ? (
                <ErrorMap report={report} onSelect={setSelectedIssue} />
              ) : view === "visual" ? (
                <VisualCompare report={report} />
              ) : view === "specs" ? (
                <SpecSheet report={report} onInspect={setSelectedIssue} />
              ) : groupedIssues.length === 0 ? (
                <p className="py-16 text-center text-sm text-muted">
                  Nothing to fix in this category.{" "}
                  {!showPassing && "Tick “Show passing” to see what was measured."}
                </p>
              ) : (
                <div className="space-y-8">
                  {groupedIssues.map(([section, issues]) => (
                    <section key={section}>
                      <h3 className="mb-2 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
                        {section} · {issues.length}
                      </h3>
                      <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel">
                        {issues.map((issue) => (
                          <IssueRow
                            key={issue.id}
                            issue={issue}
                            onSelect={() => setSelectedIssue(issue)}
                          />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              )}
            </div>

            {/* Independent of the issue drawer — the two open from different
                places and must not gate each other. */}
            <UnmatchedSheet
              unmatched={report.unmatched}
              open={showUnmatched}
              onClose={() => setShowUnmatched(false)}
            />

            {selectedIssue && (
              <IssueDrawer
                issue={selectedIssue}
                report={report}
                onClose={() => setSelectedIssue(null)}
                // Re-run rather than patching state locally. Accepting a check
                // shifts element grades, category scores and the overall number,
                // and recomputing those in the client would be a second
                // implementation of the engine waiting to drift.
                onSuppressionsChanged={() => {
                  setSelectedIssue(null);
                  void runScan();
                }}
              />
            )}
          </>
        )}
      </div>
    </main>
  );
}

function groupBySection(
  report: DqaReport | null,
  filter: Category | "all",
  showPassing: boolean,
  showAccepted: boolean,
): Array<[string, Issue[]]> {
  if (!report) return [];

  const relevant = report.elements.filter((element) => {
    // An element whose only problems are accepted grades as "pass". Without an
    // explicit toggle it vanishes, and a designer reviewing what the team has
    // silenced would have nowhere to look.
    if (showAccepted) return element.suppressedCount > 0;
    if (!showPassing && element.grade === "pass") return false;
    if (filter === "all") return true;
    // When passing elements are shown, a category filter should match any check
    // in that category — otherwise a fully-clean element could never satisfy it.
    return element.checks.some(
      (check) => check.category === filter && (showPassing || check.grade !== "pass"),
    );
  });

  const grouped = new Map<string, Issue[]>();
  for (const issue of relevant) {
    grouped.set(issue.section, [...(grouped.get(issue.section) ?? []), issue]);
  }
  return Array.from(grouped.entries());
}

/**
 * A failure is only useful if it says what to do next, so the hint is rendered
 * as prominently as the message — and as a copyable command when it is one.
 */
function FailureNotice({ failure }: { failure: DqaError }) {
  const isCommand = failure.code === "browser_unavailable";
  const rateLimited = failure.code === "figma_rate_limited";
  const [cleared, setCleared] = useState(false);

  return (
    <div className="mt-4 rounded-lg border border-fix/30 bg-fix/10 p-3.5">
      <p className="flex items-start gap-2 text-sm text-fix">
        <AlertCircle className="mt-0.5 size-4 shrink-0" />
        {failure.message}
      </p>
      {failure.hint && (
        <p
          className={`mt-2 flex items-start gap-2 pl-6 text-xs ${
            isCommand ? "font-mono text-fg" : "text-muted"
          }`}
        >
          {isCommand && <Terminal className="mt-0.5 size-3.5 shrink-0 text-muted" />}
          {failure.hint}
        </p>
      )}

      {/* The cooldown is this tool's guess about what Figma will do next, and a
          guess can be wrong — a hold may have been set against a token that has
          since been replaced. Without this the only way out was restarting the
          dev server. */}
      {rateLimited && (
        <div className="mt-2.5 pl-6">
          <button
            type="button"
            disabled={cleared}
            onClick={async () => {
              await fetch("/api/cooldown", { method: "POST" }).catch(() => {});
              setCleared(true);
            }}
            className="rounded-md border border-line px-2.5 py-1 text-[11px] text-muted transition-colors hover:text-fg disabled:opacity-50"
          >
            {cleared ? "Hold cleared — run the scan again" : "Clear the local hold"}
          </button>
        </div>
      )}
    </div>
  );
}

function EmptyState({ onLoadSample }: { onLoadSample: () => void }) {
  return (
    <div className="mt-24 text-center">
      <p className="font-display text-2xl tracking-tight text-fg/70">Nothing measured yet</p>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">
        Point Skopos at a build and the frame it was made from. It reads the rendered CSS,
        reads the design spec, pairs them element by element, and reports where they disagree.
      </p>
      <button
        type="button"
        onClick={onLoadSample}
        className="mt-5 text-xs text-accent underline-offset-4 hover:underline"
      >
        Load a sample report
      </button>
      <p className="mt-1.5 text-[11px] text-muted/70">
        Synthetic data — lets you try the report view before you have a token.
      </p>
    </div>
  );
}

function IssueRow({ issue, onSelect }: { issue: Issue; onSelect: () => void }) {
  const failing = issue.checks.filter((check) => check.grade !== "pass");
  const properties = Array.from(new Set(failing.map((check) => check.property))).slice(0, 4);

  return (
    <button
      type="button"
      onClick={onSelect}
      className="group flex w-full items-center gap-4 px-4 py-3 text-left transition-colors hover:bg-accent/[0.06]"
    >
      <span
        className={`h-8 w-[3px] shrink-0 rounded-full ${issue.grade === "fix" ? "bg-fix" : "bg-close"}`}
      />

      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-sm text-fg">{issue.elementName}</span>
          <GradePill grade={issue.grade} />
        </span>
        <span className="mt-0.5 block truncate font-mono text-[11px] text-muted">
          {issue.selector}
        </span>
      </span>

      <span className="hidden gap-1.5 md:flex">
        {properties.map((property) => (
          <span
            key={property}
            className="rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-muted"
          >
            {property}
          </span>
        ))}
        {failing.length > properties.length && (
          <span className="px-1 font-mono text-[10px] text-muted">
            +{failing.length - properties.length}
          </span>
        )}
      </span>

      <span className="w-8 shrink-0 text-right font-mono text-sm tnum text-muted">{issue.score}</span>
      <ChevronRight className="size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5" />
    </button>
  );
}

function ScanProgress() {
  const steps = [
    "Loading the page at your breakpoint",
    "Scrolling to trigger lazy content",
    "Reading computed styles",
    "Fetching the Figma frame",
    "Pairing elements",
  ];

  return (
    <div className="mt-24 flex flex-col items-center">
      <Loader2 className="size-6 animate-spin text-accent" />
      <ul className="mt-6 space-y-1.5 font-mono text-[11px] text-muted">
        {steps.map((step, index) => (
          <li key={step} className="animate-pulse" style={{ animationDelay: `${index * 260}ms` }}>
            {step}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-baseline gap-2">
        <span className="text-[11px] uppercase tracking-[0.12em] text-muted">{label}</span>
        {hint && <span className="text-[11px] text-muted/60">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

function Tab({
  active,
  icon: Icon,
  onClick,
  children,
}: {
  active: boolean;
  icon: typeof Eye;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`-mb-px flex items-center gap-2 border-b-2 px-4 pb-2.5 text-sm transition-colors ${
        active ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg"
      }`}
    >
      <Icon className="size-4" />
      {children}
    </button>
  );
}

function ExportButton({
  icon: Icon,
  onClick,
  children,
}: {
  icon: typeof Download;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1 text-[11px] text-muted transition-colors hover:border-accent hover:text-accent"
    >
      <Icon className="size-3" />
      {children}
    </button>
  );
}
