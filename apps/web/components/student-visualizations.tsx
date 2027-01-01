"use client";

import React, { useMemo } from "react";
import { motion, useReducedMotion } from "framer-motion";
import type { AssessmentActivityItem, ConceptMasteryItem, MasteryLevel } from "@/lib/types";

type Skill = Pick<ConceptMasteryItem, "concept" | "mastery" | "evidence_sources">;

const masteryRatio: Record<MasteryLevel, number> = {
  Strong: 1,
  Developing: 0.66,
  "Needs improvement": 0.38,
  "Insufficient evidence": 0.18,
};
const masteryColor: Record<MasteryLevel, string> = {
  Strong: "#36d6bd",
  Developing: "#7497ff",
  "Needs improvement": "#ffae62",
  "Insufficient evidence": "#8a91a5",
};

function SkillFallback({ skills }: { skills: Skill[] }) {
  const prefersReducedMotion = useReducedMotion();
  return (
    <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3" aria-label="Evidence-backed concept mastery">
      {skills.map((skill) => (
        <li key={skill.concept} className="min-w-0">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="truncate font-body text-body-sm text-light-on-surface">{skill.concept}</span>
            <span className="shrink-0 font-label text-label-sm text-light-on-surface-muted">{skill.mastery}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-light-surface-subtle" role="img" aria-label={`${skill.concept}: ${skill.mastery}`}>
            <motion.div
              className="h-full rounded-full"
              style={{ backgroundColor: masteryColor[skill.mastery] }}
              initial={prefersReducedMotion ? false : { width: 0 }}
              animate={{ width: `${masteryRatio[skill.mastery] * 100}%` }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.75, ease: "easeOut" }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function StudentProgressExperience({ total, completed, concepts }: { total: number; completed: number; concepts: ConceptMasteryItem[] }) {
  const prefersReducedMotion = useReducedMotion();
  const progress = total > 0 ? Math.max(0, Math.min(1, completed / total)) : 0;
  const skills = useMemo(() => concepts.filter((item) => item.mastery !== "Insufficient evidence").slice(0, 12), [concepts]);

  return (
    <section className="overflow-hidden rounded-xl border border-light-outline-subtle bg-light-surface shadow-sm" aria-labelledby="progress-visual-title">
      <header className="flex flex-col gap-3 border-b border-light-outline-subtle px-gutter-lg py-4">
        <div>
          <h2 id="progress-visual-title" className="font-title text-title-lg text-light-on-surface">Your verified progress</h2>
          <p className="font-body text-body-sm text-light-on-surface-subtle">Completed assessments and demonstrated concepts, based on your records.</p>
        </div>
      </header>
      <div className="grid grid-cols-1 items-center gap-4 p-gutter-lg lg:grid-cols-[minmax(220px,0.85fr)_minmax(0,1.3fr)]">
        <div className="relative h-64 overflow-hidden rounded-lg bg-light-surface-subtle" aria-label={total > 0 ? `${completed} of ${total} assessments completed` : "No published assessments yet"}>
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
            <div className="grid h-32 w-32 max-w-full place-items-center rounded-full border-[10px] border-light-outline-subtle" style={{ background: `conic-gradient(#635bff ${progress * 360}deg, transparent 0deg)` }}>
              <div className="grid h-24 w-24 place-items-center rounded-full bg-light-surface-subtle font-headline text-headline-md text-light-on-surface">{total > 0 ? `${Math.round(progress * 100)}%` : "—"}</div>
            </div>
            <span className="font-body text-body-sm text-light-on-surface-muted">{prefersReducedMotion ? "Static progress view" : "Progress view"}</span>
          </div>
          <div className="pointer-events-none absolute inset-x-0 bottom-3 text-center">
            <span className="rounded-full border border-light-outline-subtle bg-light-surface/90 px-3 py-1 font-label text-label-md text-light-on-surface shadow-sm">
              {total > 0 ? `${completed} / ${total} complete · ${Math.round(progress * 100)}%` : "No published assessments"}
            </span>
          </div>
        </div>
        <div className="min-w-0">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <h3 className="font-title text-title-md text-light-on-surface">Demonstrated concepts</h3>
              <p className="font-body text-body-sm text-light-on-surface-subtle">Only concepts with viva evidence are shown.</p>
            </div>
            <span className="shrink-0 rounded-full bg-success-tint px-2.5 py-1 font-label text-label-sm text-light-tertiary">{skills.length} evidenced</span>
          </div>
          {skills.length ? <SkillFallback skills={skills} /> : <p className="rounded bg-light-surface-subtle p-4 font-body text-body-sm text-light-on-surface-muted">No verified concept evidence yet. Complete an assessment viva to build this view.</p>}
          {skills.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1" aria-label="Mastery category legend">
              {(["Strong", "Developing", "Needs improvement"] as MasteryLevel[]).map((level) => (
                <span key={level} className="inline-flex items-center gap-1.5 font-body text-body-sm text-light-on-surface-subtle">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: masteryColor[level] }} />{level}
                </span>
              ))}
            </div>
          )}
          <p className="mt-3 font-body text-body-sm text-light-on-surface-subtle">Bar length encodes the recorded mastery category. Concepts marked “insufficient evidence” are omitted instead of being scored.</p>
        </div>
      </div>
    </section>
  );
}

export function AssessmentPerformanceChart({ activity }: { activity: AssessmentActivityItem[] }) {
  const prefersReducedMotion = useReducedMotion();
  const records = useMemo(() => [...activity].filter((item) => item.provisional_mark != null).sort((a, b) => Date.parse(a.submitted_at) - Date.parse(b.submitted_at)).slice(-10), [activity]);
  return (
    <section className="overflow-hidden rounded-xl border border-light-outline-subtle bg-light-surface shadow-sm" aria-labelledby="assessment-performance-title">
      <header className="flex flex-col gap-2 border-b border-light-outline-subtle px-gutter-lg py-4">
        <div><h2 id="assessment-performance-title" className="font-title text-title-lg text-light-on-surface">Assessment performance over time</h2><p className="font-body text-body-sm text-light-on-surface-subtle">Recorded provisional marks by submission date. Teal marks have been faculty reviewed.</p></div>
      </header>
      {records.length === 0 ? <p className="p-gutter-lg font-body text-body-sm text-light-on-surface-muted">No provisional marks are available yet. The chart will use marks returned by your assessment records.</p> : (
        <>
          <div className="relative h-24 border-b border-light-outline-subtle bg-light-surface-subtle" aria-hidden="true">
            <div className="flex h-full w-full min-w-0 items-end justify-between gap-1 px-gutter-lg">
              {records.map((item) => (
                <motion.span
                  key={item.submission_id}
                  className="w-full min-w-0 rounded-t"
                  style={{ backgroundColor: item.reviewed ? "#35cbb7" : "#7068ff" }}
                  initial={prefersReducedMotion ? false : { height: 0 }}
                  animate={{ height: `${Math.max(8, Math.min(100, item.provisional_mark || 0))}%` }}
                  transition={{ duration: prefersReducedMotion ? 0 : 0.6, ease: "easeOut" }}
                />
              ))}
            </div>
          </div>
          <ol className="grid grid-cols-1 gap-2 p-gutter-lg sm:grid-cols-2 lg:grid-cols-3" aria-label="Assessment marks in chronological order">{records.map((item) => <li key={item.submission_id} className="rounded border border-light-outline-subtle p-3"><div className="flex items-start justify-between gap-3"><span className="min-w-0 truncate font-title text-title-md text-light-on-surface">{item.assessment_title || item.original_filename || "Assessment"}</span><span className="shrink-0 font-mono text-mono-md tabular-nums text-light-on-surface">{item.provisional_mark}/100</span></div><div className="mt-1 flex justify-between gap-2 font-body text-body-sm text-light-on-surface-subtle"><time dateTime={item.submitted_at}>{new Date(item.submitted_at.endsWith("Z") || /[+-]\d{2}:?\d{2}$/.test(item.submitted_at) ? item.submitted_at : `${item.submitted_at}Z`).toLocaleDateString()}</time><span>{item.reviewed ? "Faculty reviewed" : "Provisional"}</span></div></li>)}</ol>
        </>
      )}
    </section>
  );
}

export function AchievementMilestones({ verifiedCount }: { verifiedCount: number }) {
  const milestones = [1, 3, 5, 10];
  return (
    <section className="overflow-hidden rounded-xl border border-light-outline-subtle bg-light-surface shadow-sm" aria-labelledby="achievement-milestones-title">
      <header className="px-gutter-lg py-4">
        <h2 id="achievement-milestones-title" className="font-title text-title-lg text-light-on-surface">Verified milestones</h2>
        <p className="font-body text-body-sm text-light-on-surface-subtle">Unlocked only by faculty-approved or overridden assessment results.</p>
      </header>
      <div className="grid grid-cols-2 gap-gutter-md border-t border-light-outline-subtle p-gutter-lg sm:grid-cols-4">
        {milestones.map((target) => {
          const isUnlocked = verifiedCount >= target;
          return (
            <article key={target} className="flex flex-col items-center gap-2 rounded-lg bg-light-surface-subtle p-3 text-center">
              <div className={`grid h-16 w-full place-items-center text-4xl ${isUnlocked ? "text-amber-500" : "text-light-on-surface-subtle"}`} aria-hidden="true">🏆</div>
              <span className="font-title text-title-md text-light-on-surface">{target} verified {target === 1 ? "result" : "results"}</span>
              <span className={`font-label text-label-sm ${isUnlocked ? "text-light-tertiary" : "text-light-on-surface-muted"}`}>{isUnlocked ? "Unlocked" : `${Math.max(0, target - verifiedCount)} to go`}</span>
            </article>
          );
        })}
      </div>
      <p className="px-gutter-lg pb-4 font-body text-body-sm text-light-on-surface-subtle">{verifiedCount} faculty-confirmed {verifiedCount === 1 ? "result" : "results"} recorded.</p>
    </section>
  );
}
