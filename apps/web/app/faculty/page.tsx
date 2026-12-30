"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertCircle,
  ArrowUpDown,
  CheckSquare,
  ChevronRight,
  Clock,
  FileCode2,
  FileSpreadsheet,
  Layers,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { api } from "@/lib/api";
import type { Assessment, Submission } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/components/auth-context";
import { cn } from "@/lib/utils";

const statusVariant = (status?: string | null) => {
  if (status === "approved") return "success" as const;
  if (status === "overridden") return "violet" as const;
  if (status === "needs_followup") return "warning" as const;
  return "neutral" as const;
};

export default function FacultyDashboardPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [subQuery, setSubQuery] = useState("");
  const [subStatus, setSubStatus] = useState<"all" | "pending" | "reviewed" | "followup">("all");
  const [subSort, setSubSort] = useState<"recent" | "student" | "status">("recent");
  // Review scope: faculty default to their own queue (assessments they own plus
  // unassigned ones); "all" shows the whole institution. Admins always see all.
  const [scope, setScope] = useState<"mine" | "all">("mine");

  const effectiveScope = isAdmin ? "all" : scope;

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const scopeParam = effectiveScope === "all" ? ("all" as const) : undefined;
      const [a, s] = await Promise.all([
        api.listAssessments({ scope: scopeParam }),
        api.listSubmissions({ scope: scopeParam }),
      ]);
      setAssessments(a);
      setSubmissions(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // Reload whenever the reviewer changes scope.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveScope]);

  const handleSeedDemo = async () => {
    setSeeding(true);
    setError(null);
    try {
      await api.seedDemo();
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to seed demo data");
    } finally {
      setSeeding(false);
    }
  };

  const pendingReviews = submissions.filter(
    (s) => s.evidence_status === "pending" || s.evidence_status === "not_generated"
  ).length;

  const publishedCount = assessments.filter((a) => a.status === "published").length;

  const chartRows = assessments.slice(0, 5).map((a) => {
    const subs = submissions.filter((s) => s.assessment_id === a.id);
    const approved = subs.filter(
      (s) => s.evidence_status === "approved" || s.evidence_status === "overridden"
    ).length;
    const vivaDone = subs.filter((s) => s.viva_status === "completed").length;
    const inProgress = Math.max(0, subs.length - approved - vivaDone);
    return { assessment: a, total: subs.length, approved, vivaDone, inProgress };
  });

  const maxTotal = Math.max(1, ...chartRows.map((r) => r.total));

  const visibleSubmissions = useMemo(() => {
    const q = subQuery.trim().toLowerCase();
    let rows = submissions.filter((s) => {
      if (subStatus === "pending") {
        if (s.evidence_status !== "pending" && s.evidence_status !== "not_generated") return false;
      } else if (subStatus === "reviewed") {
        if (s.evidence_status !== "approved" && s.evidence_status !== "overridden") return false;
      } else if (subStatus === "followup") {
        if (s.evidence_status !== "needs_followup") return false;
      }
      if (!q) return true;
      return [s.student_identifier, s.original_filename, s.assessment_title]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
    rows = [...rows].sort((a, b) => {
      if (subSort === "student") return a.student_identifier.localeCompare(b.student_identifier);
      if (subSort === "status")
        return (a.evidence_status || "").localeCompare(b.evidence_status || "");
      return new Date(b.submitted_at).getTime() - new Date(a.submitted_at).getTime();
    });
    return rows;
  }, [submissions, subQuery, subStatus, subSort]);

  return (
    <div className="flex flex-col gap-gutter-xl">
      {/* Page title & primary CTA */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-light-on-surface">Faculty Overview</h1>
          <p className="font-body text-body-md text-light-on-surface-muted">
            Monitor submission pipelines, AI viva completions, and pending rubric approvals.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button variant="outline" size="sm" onClick={loadData} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button variant="secondary" size="sm" onClick={handleSeedDemo} disabled={seeding}>
            <Sparkles className="h-3.5 w-3.5" />
            {seeding ? "Seeding..." : "Seed Demo (A/B/C)"}
          </Button>
          <Link href="/faculty/assessments/new">
            <Button size="sm">
              <Plus className="h-3.5 w-3.5" />
              Create Assessment
            </Button>
          </Link>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 px-3 py-2 rounded bg-light-error-container text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="font-body text-body-sm">{error}</span>
        </div>
      )}

      {/* KPI cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md">
        <article className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-md text-light-on-surface-muted">Total Assessments</span>
            <Layers className="w-4 h-4 text-light-on-surface-subtle" aria-hidden="true" />
          </div>
          <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">
            {assessments.length}
          </span>
          <span className="font-body text-body-sm text-light-on-surface-subtle">
            Python verification labs
          </span>
        </article>

        <article className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-md text-light-on-surface-muted">Active Assessments</span>
            <Activity className="w-4 h-4 text-brand-blue" aria-hidden="true" />
          </div>
          <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">
            {publishedCount}
          </span>
          <span className="font-body text-body-sm text-light-on-surface-subtle">
            Currently published
          </span>
        </article>

        <article className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-md text-light-on-surface-muted">Total Submissions</span>
            <FileCode2 className="w-4 h-4 text-brand-teal" aria-hidden="true" />
          </div>
          <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">
            {submissions.length}
          </span>
          <span className="font-body text-body-sm text-light-tertiary">
            Across all assessments
          </span>
        </article>

        <article className="bg-warning-tint border border-light-warning-container rounded-md p-gutter-lg shadow-sm flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-md text-light-on-warning-container">Pending Reviews</span>
            <Clock className="w-4 h-4 text-light-warning" aria-hidden="true" />
          </div>
          <span className="font-headline text-headline-lg text-light-on-warning-container tabular-nums">
            {pendingReviews}
          </span>
          <span className="font-body text-body-sm text-light-on-warning-container">
            Ready for faculty sign-off
          </span>
        </article>
      </section>

      {/* Pipeline chart + quick actions */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg">
        <div className="lg:col-span-8 bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-gutter-md">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-title text-title-lg text-light-on-surface">
                Assessment completion &amp; verification
              </h2>
              <p className="font-body text-body-sm text-light-on-surface-subtle">
                Submission pipeline across your active assessments
              </p>
            </div>
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5 font-body text-body-sm text-light-on-surface-muted">
                <span className="w-2.5 h-2.5 rounded-full bg-brand-indigo" />
                Reviewed
              </span>
              <span className="inline-flex items-center gap-1.5 font-body text-body-sm text-light-on-surface-muted">
                <span className="w-2.5 h-2.5 rounded-full bg-brand-teal" />
                Viva Done
              </span>
              <span className="inline-flex items-center gap-1.5 font-body text-body-sm text-light-on-surface-muted">
                <span className="w-2.5 h-2.5 rounded-full bg-light-outline" />
                In Progress
              </span>
            </div>
          </div>

          {chartRows.length === 0 ? (
            <p className="font-body text-body-sm text-light-on-surface-muted py-6">
              No assessments yet. Create one or seed demo data to populate the pipeline.
            </p>
          ) : (
            <div className="flex flex-col gap-gutter-md pt-gutter-sm">
              {chartRows.map((row) => (
                <div key={row.assessment.id} className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-label text-label-md text-light-on-surface truncate pr-3">
                      {row.assessment.title}
                    </span>
                    <span className="font-mono text-mono-sm text-light-on-surface-subtle tabular-nums shrink-0">
                      {row.total} submissions
                    </span>
                  </div>
                  <div className="w-full h-3 rounded-full bg-light-surface-subtle overflow-hidden flex">
                    <div
                      className="bg-brand-indigo h-full"
                      style={{ width: `${(row.approved / maxTotal) * 100}%` }}
                    />
                    <div
                      className="bg-brand-teal h-full"
                      style={{ width: `${(row.vivaDone / maxTotal) * 100}%` }}
                    />
                    <div
                      className="bg-light-outline h-full"
                      style={{ width: `${(row.inProgress / maxTotal) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-4 bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-gutter-md">
          <h2 className="font-title text-title-lg text-light-on-surface">Quick actions</h2>
          <div className="flex flex-col gap-2.5">
            <Link
              href="/faculty#submissions"
              className="flex items-center justify-between p-3 rounded border border-light-outline-subtle hover:border-brand-indigo hover:bg-primary-tint/40 transition-colors duration-state-change"
            >
              <span className="flex items-center gap-3">
                <CheckSquare className="w-4 h-4 text-light-primary" aria-hidden="true" />
                <span className="font-label text-label-md text-light-on-surface">
                  Review {pendingReviews} pending submission{pendingReviews === 1 ? "" : "s"}
                </span>
              </span>
              <ChevronRight className="w-4 h-4 text-light-on-surface-subtle" aria-hidden="true" />
            </Link>
            <Link
              href="/faculty/assessments/new"
              className="flex items-center justify-between p-3 rounded border border-light-outline-subtle hover:border-brand-indigo hover:bg-primary-tint/40 transition-colors duration-state-change"
            >
              <span className="flex items-center gap-3">
                <SlidersHorizontal className="w-4 h-4 text-brand-blue" aria-hidden="true" />
                <span className="font-label text-label-md text-light-on-surface">
                  Configure rubric &amp; AST rules
                </span>
              </span>
              <ChevronRight className="w-4 h-4 text-light-on-surface-subtle" aria-hidden="true" />
            </Link>
            <Link
              href="/faculty#submissions"
              className="flex items-center justify-between p-3 rounded border border-light-outline-subtle hover:border-brand-indigo hover:bg-primary-tint/40 transition-colors duration-state-change"
            >
              <span className="flex items-center gap-3">
                <FileSpreadsheet className="w-4 h-4 text-brand-teal" aria-hidden="true" />
                <span className="font-label text-label-md text-light-on-surface">
                  Review approved gradebook
                </span>
              </span>
              <ChevronRight className="w-4 h-4 text-light-on-surface-subtle" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>

      {/* Recent submissions table */}
      <section id="submissions" className="flex flex-col gap-gutter-md scroll-mt-24">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm">
          <h2 className="font-title text-title-lg text-light-on-surface">Recent student submissions</h2>
          <div className="flex items-center gap-gutter-md">
            {!isAdmin && (
              <div className="flex items-center gap-1" role="tablist" aria-label="Review scope">
                {([
                  { key: "mine", label: "My review queue" },
                  { key: "all", label: "All assessments" },
                ] as const).map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    role="tab"
                    aria-selected={scope === s.key}
                    onClick={() => setScope(s.key)}
                    className={cn(
                      "px-3 py-1.5 rounded-full font-label text-label-md border transition-colors duration-state-change",
                      scope === s.key
                        ? "bg-primary-tint border-light-primary text-light-primary"
                        : "bg-light-surface border-light-outline-subtle text-light-on-surface-muted hover:text-light-on-surface"
                    )}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            )}
            <span className="font-label text-label-md text-light-on-surface-subtle">
              {visibleSubmissions.length} of {submissions.length}
            </span>
          </div>
        </div>

        <p className="font-body text-body-sm text-light-on-surface-subtle">
          {isAdmin
            ? "Institution-wide view: every assessment and submission is visible to administrators."
            : scope === "mine"
            ? "Showing assessments you own plus any unassigned (institution-wide) assessments. Submissions to another faculty member\u2019s assessment are outside your queue \u2014 switch to \u201cAll assessments\u201d to review them."
            : "Institution-wide view: every assessment and submission across the university is visible."}
        </p>

        <div className="flex flex-col sm:flex-row sm:items-center gap-gutter-md">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-light-on-surface-subtle" />
            <Input
              className="pl-8"
              placeholder="Search student, file or assessment…"
              value={subQuery}
              onChange={(e) => setSubQuery(e.target.value)}
              aria-label="Search submissions"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Filter submissions by status">
            {([
              { key: "all", label: "All" },
              { key: "pending", label: "Pending" },
              { key: "reviewed", label: "Reviewed" },
              { key: "followup", label: "Needs follow-up" },
            ] as const).map((f) => (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={subStatus === f.key}
                onClick={() => setSubStatus(f.key)}
                className={cn(
                  "px-3 py-1.5 rounded-full font-label text-label-md border transition-colors duration-state-change",
                  subStatus === f.key
                    ? "bg-primary-tint border-light-primary text-light-primary"
                    : "bg-light-surface border-light-outline-subtle text-light-on-surface-muted hover:text-light-on-surface"
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 shrink-0">
            <ArrowUpDown className="w-3.5 h-3.5 text-light-on-surface-subtle" aria-hidden="true" />
            <span className="sr-only">Sort submissions</span>
            <select
              value={subSort}
              onChange={(e) => setSubSort(e.target.value as typeof subSort)}
              className="rounded border border-light-outline-subtle bg-light-surface px-2 py-1.5 font-body text-body-sm text-light-on-surface focus:outline-none focus:border-brand-indigo"
            >
              <option value="recent">Newest first</option>
              <option value="student">Student A–Z</option>
              <option value="status">Status</option>
            </select>
          </label>
        </div>

        <div className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
          {submissions.length === 0 ? (
            <div className="text-center py-10 font-body text-body-sm text-light-on-surface-muted">
              {!isAdmin && scope === "mine" ? (
                <>
                  No submissions are in your review queue yet.
                  <br />
                  Submissions appear here when students submit to assessments you own or to
                  unassigned assessments. If a submission was made to another faculty member&rsquo;s
                  assessment it is outside your scope &mdash; switch to{" "}
                  <span className="font-medium text-light-on-surface">All assessments</span> to
                  review it.
                </>
              ) : (
                <>
                  No submissions yet. Click &ldquo;Seed Demo (A/B/C)&rdquo; above or submit via the
                  Student view.
                </>
              )}
            </div>
          ) : visibleSubmissions.length === 0 ? (
            <div className="text-center py-10 font-body text-body-sm text-light-on-surface-muted">
              No submissions match the current filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-light-surface-subtle border-b border-light-outline-subtle">
                    <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Student</th>
                    <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Assessment</th>
                    <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Analysis</th>
                    <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Viva</th>
                    <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Practical</th>
                    <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Status</th>
                    <th scope="col" className="px-gutter-lg py-3 text-right font-label text-label-md text-light-on-surface-muted">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-subtle">
                  {visibleSubmissions.map((s) => (
                    <tr key={s.id} className="hover:bg-light-surface-subtle/50 transition-colors duration-state-change">
                      <td className="px-gutter-lg py-3.5">
                        <span className="font-body text-body-md font-medium text-light-on-surface">
                          {s.student_identifier}
                        </span>
                      </td>
                      <td className="px-gutter-lg py-3.5">
                        <span className="font-body text-body-md text-light-on-surface-muted">
                          {s.assessment_title || "—"}
                        </span>
                      </td>
                      <td className="px-gutter-lg py-3.5">
                        <Badge
                          variant={
                            s.analysis_status === "completed"
                              ? "success"
                              : s.analysis_status === "syntax_error"
                              ? "danger"
                              : "neutral"
                          }
                        >
                          {s.analysis_status}
                        </Badge>
                      </td>
                      <td className="px-gutter-lg py-3.5">
                        <Badge
                          variant={
                            s.viva_status === "completed"
                              ? "success"
                              : s.viva_status === "in_progress"
                              ? "blue"
                              : "neutral"
                          }
                        >
                          {s.viva_status || "—"}
                        </Badge>
                      </td>
                      <td className="px-gutter-lg py-3.5">
                        <Badge
                          variant={
                            s.practical_status === "passed"
                              ? "success"
                              : s.practical_status === "attempted"
                              ? "warning"
                              : "neutral"
                          }
                        >
                          {s.practical_status || "—"}
                        </Badge>
                      </td>
                      <td className="px-gutter-lg py-3.5">
                        <Badge variant={statusVariant(s.evidence_status)}>
                          {s.evidence_status || "—"}
                        </Badge>
                      </td>
                      <td className="px-gutter-lg py-3.5">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link href={`/submissions/${s.id}/analysis`}>
                            <Button variant="outline" size="sm">Analysis</Button>
                          </Link>
                          <Link href={`/submissions/${s.id}/evidence`}>
                            <Button size="sm">Review</Button>
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
