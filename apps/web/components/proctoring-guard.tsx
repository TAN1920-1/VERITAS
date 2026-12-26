"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

// A single tab switch fires both `visibilitychange` and `blur`; collapse them
// into one violation when they arrive within this window.
const COOLDOWN_MS = 1200;

interface UseProctoringGuardOptions {
  /** Whether monitoring is currently active (student is mid-task). */
  active: boolean;
  /** Human-readable surface name, e.g. "AI Viva". */
  context: string;
  /** When provided, each violation is persisted against the submission. */
  submissionId?: string | null;
  /** Called with the running violation count after each detected violation. */
  onViolation?: (count: number) => void;
}

interface ProctoringGuardState {
  violationCount: number;
  /** Non-null while a violation overlay should be shown (holds the count). */
  warning: number | null;
  acknowledge: () => void;
}

/**
 * Detects the student leaving the window/tab while a proctored task is active.
 *
 * A browser cannot truly block tab/window switching, so this hook records every
 * violation (surfacing a warning the student must acknowledge) and, when a
 * submission is in scope, forwards it to the backend for faculty review.
 */
export function useProctoringGuard({
  active,
  context,
  submissionId,
  onViolation,
}: UseProctoringGuardOptions): ProctoringGuardState {
  const [violationCount, setViolationCount] = useState(0);
  const [warning, setWarning] = useState<number | null>(null);
  const lastViolationAt = useRef(0);
  const countRef = useRef(0);

  const registerViolation = useCallback(
    (eventType: string) => {
      const now = Date.now();
      if (now - lastViolationAt.current < COOLDOWN_MS) return;
      lastViolationAt.current = now;

      countRef.current += 1;
      setViolationCount(countRef.current);
      setWarning(countRef.current);
      onViolation?.(countRef.current);

      if (submissionId) {
        // Fire-and-forget telemetry: a logging failure must never block the student.
        api
          .recordProctoring(submissionId, {
            event_type: eventType,
            context,
            detail: `Focus lost during ${context}.`,
          })
          .catch(() => {});
      }
    },
    [context, submissionId, onViolation]
  );

  useEffect(() => {
    if (!active) return;

    const handleVisibility = () => {
      if (document.hidden) registerViolation("tab_switch");
    };
    const handleBlur = () => registerViolation("window_blur");

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("blur", handleBlur);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("blur", handleBlur);
    };
  }, [active, registerViolation]);

  const acknowledge = useCallback(() => setWarning(null), []);

  return { violationCount, warning, acknowledge };
}

/** Small inline notice so students know the surface is being proctored. */
export function ProctoringNotice({ context }: { context: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 font-body text-body-sm text-light-on-surface-subtle">
      <ShieldCheck className="h-3.5 w-3.5 text-light-tertiary" />
      Proctoring active — do not leave this window during the {context}.
    </span>
  );
}

/**
 * Blocks the task with an acknowledgement overlay until the student returns to it.
 */
export function ProctoringGuard({
  active,
  context,
  submissionId,
  onViolation,
}: UseProctoringGuardOptions) {
  const { warning, acknowledge } = useProctoringGuard({
    active,
    context,
    submissionId,
    onViolation,
  });

  if (warning === null) return null;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-light-on-background/50 p-4 backdrop-blur-sm"
    >
      <Card className="max-w-md border-light-warning-container">
        <CardContent className="space-y-4 p-6">
          <div className="flex items-center gap-3">
            <ShieldAlert className="h-6 w-6 shrink-0 text-light-warning" />
            <h2 className="font-title text-title-lg text-light-on-surface">
              Focus Lost During {context}
            </h2>
          </div>
          <p className="font-body text-body-md leading-relaxed text-light-on-surface-muted">
            You left the {context} window. This has been recorded as violation
            #{warning}. Switching tabs or applications during a proctored session
            is not allowed and is visible to your faculty.
          </p>
          <Button onClick={acknowledge}>Return to {context}</Button>
        </CardContent>
      </Card>
    </div>
  );
}
