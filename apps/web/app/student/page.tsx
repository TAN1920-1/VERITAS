"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  CircleDashed,
  FileCheck2,
  FileCode2,
  MessageSquareCode,
  Play,
  Upload,
} from "lucide-react";
import { api } from "@/lib/api";
import type { Assessment, Submission } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const stageProgress = (s: Submission) => {
  const stages = [
    s.analysis_status === "completed",
    s.viva_status === "completed",
    s.practical_status === "passed",
    s.evidence_status === "approved" || s.evidence_status === "overridden",
  ];
  return { pct: Math.round((stages.filter(Boolean).length / stages.length) * 100), stages };
};

export default function StudentDashboardPage() {
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const [a, s] = await Promise.all([api.listAssessments(), api.listSubmissions()]);
        setAssessments(a);
        setSubmissions(s);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load student data");
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  const latestSubmission = submissions[0] ?? null;
  const approvedResults = submissions.filter(
    (s) => s.evidence_status === "approved" || s.evidence_status === "overridden"
  );

  return (
    <div className="flex flex-col gap-gutter-xl">
      {error && (
        <div className="flex items-center gap-2 px-3 py-2 rounded bg-light-error-container text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="font-body text-body-sm">{error}</span>
        </div>
      )}

      {/* Welcome & primary action banner */}
      <section className="bg-light-surface border border-light-outline-subtle rounded-lg p-gutter-lg lg:p-gutter-xl shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-gutter-lg">
        <div className="flex flex-col gap-gutter-xs max-w-2xl">
          <div className="flex items-center gap-2">
            <Badge variant="warning">
              <MessageSquareCode className="w-3.5 h-3.5" aria-hidden="true" />
              Code Understanding Verified
            </Badge>
          </div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">Welcome back</h1>
          <p className="font-body text-body-md text-light-on-surface-muted text-pretty">
            Submit your Python assignment, complete the code-grounded AI viva, then verify your
            understanding with a sandboxed practical task.
          </p>
        </div>
        <div className="flex items-center gap-gutter-sm shrink-0">
          {latestSubmission ? (
            <Link href={`/submissions/${latestSubmission.id}/analysis`}>
              <Button size="lg">
                <Play className="w-4 h-4" aria-hidden="true" />
                Continue Verification
              </Button>
            </Link>
          ) : (
            <Link href="/student/submit">
              <Button size="lg">
                <Upload className="w-4 h-4" aria-hidden="true" />
                New Submission
              </Button>
            </Link>
          )}
        </div>
      </section>

      {/* Available assessments */}
      <section className="flex flex-col gap-gutter-md">
        <div className="flex items-center justify-between">
          <h2 className="font-headline text-headline-md text-light-on-surface">Upcoming assessments</h2>
          <Link href="/student/submit" className="font-label text-label-md text-light-primary hover:underline">
            Submit to an assessment
          </Link>
        </div>

        {loading ? (
          <p className="font-body text-body-sm text-light-on-surface-muted">Loading assessments...</p>
        ) : assessments.length === 0 ? (
          <p className="font-body text-body-sm text-light-on-surface-muted">
            No published assessments yet. Ask faculty to create one or seed demo data.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-lg items-stretch">
            {assessments.map((a) => {
              const sub = submissions.find((s) => s.assessment_id === a.id) ?? null;
              const progress = sub ? stageProgress(sub) : null;
              const done = progress?.pct === 100;
              return (
                <article
                  key={a.id}
                  className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col justify-between gap-gutter-md h-full"
                >
                  <div className="flex flex-col gap-gutter-md">
                    <header className="flex items-start justify-between gap-2">
                      {sub ? (
                        <Badge variant={done ? "success" : "warning"}>
                          <MessageSquareCode className="w-3.5 h-3.5" aria-hidden="true" />
                          {done ? "Verified" : "In Progress"}
                        </Badge>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-light-surface-subtle text-light-on-surface-muted font-label text-label-sm">
                          <CircleDashed className="w-3.5 h-3.5" aria-hidden="true" />
                          Not Started
                        </span>
                      )}
                      <Badge variant="blue">{a.programming_language}</Badge>
                    </header>
                    <div className="flex flex-col gap-1">
                      <h3 className="font-title text-title-lg text-light-on-surface">{a.title}</h3>
                      <p className="font-body text-body-sm text-light-on-surface-subtle line-clamp-2">
                        {a.description}
                      </p>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-body text-body-sm text-light-on-surface-muted">Progress</span>
                        <span className="font-mono text-mono-sm text-light-on-surface tabular-nums">
                          {progress?.pct ?? 0}%
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-light-surface-subtle overflow-hidden">
                        <div
                          className="h-full bg-brand-indigo rounded-full"
                          style={{ width: `${progress?.pct ?? 0}%` }}
                        />
                      </div>
                    </div>
                  </div>
                  <footer className="pt-gutter-md border-t border-light-outline-subtle flex items-center justify-between">
                    <span className="font-body text-body-sm text-light-on-surface-subtle">
                      {a.rubric_criteria.length} rubric criteria
                    </span>
                    <Link href={`/student/submit?assessmentId=${a.id}`}>
                      <Button size="sm">Submit Python File</Button>
                    </Link>
                  </footer>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Recent submissions & evaluation results */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg">
        <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-gutter-md">
          <div className="flex items-center justify-between">
            <h2 className="font-title text-title-lg text-light-on-surface">Recently submitted</h2>
            <Link href="/student/submit" className="font-label text-label-md text-light-primary hover:underline">
              New submission
            </Link>
          </div>
          {submissions.length === 0 ? (
            <p className="font-body text-body-sm text-light-on-surface-muted py-3">
              No submissions recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-light-outline-subtle">
              {submissions.slice(0, 5).map((s) => {
                const verified =
                  s.evidence_status === "approved" || s.evidence_status === "overridden";
                return (
                  <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded flex items-center justify-center shrink-0 ${
                          verified ? "bg-success-tint text-light-tertiary" : "bg-primary-tint text-light-primary"
                        }`}
                      >
                        {verified ? (
                          <FileCheck2 className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <FileCode2 className="w-4 h-4" aria-hidden="true" />
                        )}
                      </div>
                      <div className="flex flex-col min-w-0">
                        <span className="font-title text-title-md text-light-on-surface truncate">
                          {s.original_filename}
                        </span>
                        <span className="font-body text-body-sm text-light-on-surface-subtle">
                          {new Date(s.submitted_at).toLocaleDateString()}
                        </span>
                      </div>
                    </div>
                    <Badge
                      variant={
                        s.evidence_status === "approved"
                          ? "success"
                          : s.evidence_status === "overridden"
                          ? "violet"
                          : s.evidence_status === "needs_followup"
                          ? "warning"
                          : "neutral"
                      }
                      className="shrink-0"
                    >
                      {s.evidence_status || "pending"}
                    </Badge>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-gutter-md">
          <div className="flex items-center justify-between">
            <h2 className="font-title text-title-lg text-light-on-surface">Recent evaluation results</h2>
          </div>
          {approvedResults.length === 0 ? (
            <p className="font-body text-body-sm text-light-on-surface-muted py-3">
              No approved evaluation reports yet.
            </p>
          ) : (
            <div className="divide-y divide-light-outline-subtle">
              {approvedResults.slice(0, 5).map((s) => (
                <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="flex flex-col min-w-0">
                    <span className="font-title text-title-md text-light-on-surface truncate">
                      {s.assessment_title || s.original_filename}
                    </span>
                    <span className="font-body text-body-sm text-light-on-surface-subtle">
                      {s.student_identifier} • {new Date(s.submitted_at).toLocaleDateString()}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="inline-flex items-center gap-1 font-mono text-mono-md font-medium text-light-tertiary">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Approved
                    </span>
                    <Link
                      href={`/submissions/${s.id}/evidence`}
                      className="px-2.5 py-1 rounded border border-light-outline text-light-on-surface font-label text-label-sm hover:bg-light-surface-subtle transition-colors duration-state-change"
                    >
                      Report
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
