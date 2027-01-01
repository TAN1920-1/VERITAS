"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, CheckCircle2, FileCode2, Upload } from "lucide-react";
import { api } from "@/lib/api";
import type { Assessment } from "@/lib/types";
import { useAuth } from "@/components/auth-context";
import { ProctoringGuard, ProctoringNotice } from "@/components/proctoring-guard";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Textarea } from "@/components/ui/input";

const MAX_SIZE_BYTES = 100 * 1024;

// Accepted source-file extensions per language, mirroring the backend registry
// (apps/api/app/services/languages/registry.py) so the picker and the server
// agree on what an assessment accepts.
const ACCEPTED_EXTENSIONS: Record<string, string[]> = {
  python: [".py"],
  c: [".c"],
  cpp: [".cpp", ".cc", ".cxx"],
  java: [".java"],
  javascript: [".js"],
  typescript: [".ts"],
  csharp: [".cs"],
  go: [".go"],
  php: [".php"],
  kotlin: [".kt"],
  sql: [".sql"],
};

/** Every language an assessment permits (assessment-level + per-question). */
function assessmentLanguageIds(assessment: Assessment): string[] {
  const ids: string[] = [];
  const add = (value?: string | null) => {
    if (typeof value === "string") {
      const candidate = value.trim().toLowerCase();
      if (candidate && !ids.includes(candidate)) ids.push(candidate);
    }
  };
  (assessment.allowed_languages || []).forEach(add);
  (assessment.questions || []).forEach((question) =>
    (question.allowed_languages || []).forEach(add)
  );
  if (assessment.assessment_type === "sql") add("sql");
  // Legacy assessments predate multi-language support and defaulted to Python.
  if (ids.length === 0) add(assessment.programming_language || "python");
  return ids;
}

/** Ordered, de-duplicated extensions the assessment accepts. */
function assessmentAcceptedExtensions(assessment?: Assessment | null): string[] {
  if (!assessment) return [];
  const result: string[] = [];
  for (const id of assessmentLanguageIds(assessment)) {
    for (const ext of ACCEPTED_EXTENSIONS[id] ?? []) {
      if (!result.includes(ext)) result.push(ext);
    }
  }
  return result;
}

function SubmitFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();

  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [assessmentId, setAssessmentId] = useState(
    searchParams.get("assessmentId") || ""
  );
  const [explanation, setExplanation] = useState("");
  const [cloudAiConsent, setCloudAiConsent] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Focus/tab-switch violations seen while this form was open. There is no
  // submission id yet, so the count is forwarded when the submission is created.
  const [proctoringCount, setProctoringCount] = useState(0);
  // Opening the OS file picker legitimately blurs the window; suppress the
  // proctoring signal while it is open so choosing a file is not flagged.
  // Set on the earliest interaction (pointer/key down) because the browser can
  // blur the window before the input's `click` handler runs.
  const pickerSuppressRef = useRef(false);
  const suppressTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const beginPickerSuppression = React.useCallback(() => {
    pickerSuppressRef.current = true;
    // Safety net: if focus never returns (e.g. the dialog is dismissed in a way
    // that fires no event), drop the suppression so real violations still count.
    if (suppressTimeoutRef.current) clearTimeout(suppressTimeoutRef.current);
    suppressTimeoutRef.current = setTimeout(() => {
      pickerSuppressRef.current = false;
      suppressTimeoutRef.current = null;
    }, 120_000);
  }, []);

  const endPickerSuppression = React.useCallback(() => {
    pickerSuppressRef.current = false;
    if (suppressTimeoutRef.current) {
      clearTimeout(suppressTimeoutRef.current);
      suppressTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => {
    // Once the picker closes the window regains focus — clear the suppression.
    window.addEventListener("focus", endPickerSuppression);
    return () => {
      window.removeEventListener("focus", endPickerSuppression);
      if (suppressTimeoutRef.current) clearTimeout(suppressTimeoutRef.current);
    };
  }, [endPickerSuppression]);

  useEffect(() => {
    api
      .listAssessments()
      .then((list) => {
        setAssessments(list);
        if (!assessmentId && list.length > 0) {
          setAssessmentId(list[0].id);
        }
      })
      .catch((err) => setError(err.message));
  }, [assessmentId]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    endPickerSuppression();
    setError(null);
    const selected = e.target.files?.[0];
    if (!selected) {
      setFile(null);
      return;
    }
    const current = assessments.find((a) => a.id === assessmentId) ?? null;
    const allowedExtensions = assessmentAcceptedExtensions(current);
    const lowerName = selected.name.toLowerCase();
    if (
      allowedExtensions.length > 0 &&
      !allowedExtensions.some((ext) => lowerName.endsWith(ext))
    ) {
      setError(
        `Unsupported file type. This assessment accepts: ${allowedExtensions.join(", ")}.`
      );
      setFile(null);
      return;
    }
    if (selected.size === 0) {
      setError("Selected file is empty.");
      setFile(null);
      return;
    }
    if (selected.size > MAX_SIZE_BYTES) {
      setError("File exceeds maximum allowed size of 100 KB.");
      setFile(null);
      return;
    }
    setFile(selected);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!assessmentId) {
      setError("Please select an assessment.");
      return;
    }
    if (!file) {
      setError("Please select your program file.");
      return;
    }
    if (explanation.trim().length < 10) {
      setError("Please provide a written explanation of at least 10 characters.");
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append("assessment_id", assessmentId);
      formData.append("explanation", explanation.trim());
      formData.append("file", file);
      formData.append("proctoring_violation_count", String(proctoringCount));
      formData.append("cloud_ai_consent", String(cloudAiConsent));

      const created = await api.createSubmission(formData);
      router.push(`/submissions/${created.id}/analysis`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Submission failed");
    } finally {
      setSubmitting(false);
    }
  };

  const selectedAssessment = assessments.find((a) => a.id === assessmentId);
  const acceptedExtensions = assessmentAcceptedExtensions(selectedAssessment);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* Tab-switch proctoring only: fullscreen is not enforced here because the
          OS file picker takes the window out of fullscreen during upload. */}
      <ProctoringGuard
        active
        context="Submission"
        onViolation={setProctoringCount}
        suppressRef={pickerSuppressRef}
      />
      <div>
        <h1 className="font-headline text-headline-lg text-light-on-surface">
          Submit Assignment
        </h1>
        <p className="font-body text-body-md text-light-on-surface-subtle mt-1">
          Upload your program file and explain your implementation approach.
        </p>
        <div className="mt-2">
          <ProctoringNotice context="submission" violationCount={proctoringCount} />
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded border border-light-error-container bg-light-error-container/50 p-3 font-body text-body-sm text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Submission Details</CardTitle>
            <CardDescription>Select an assessment and identify yourself</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">
                Assessment
              </label>
              <select
                value={assessmentId}
                onChange={(e) => setAssessmentId(e.target.value)}
                className="flex h-10 w-full rounded border border-light-outline bg-light-surface px-3.5 py-2.5 font-body text-body-md text-light-on-surface transition-colors duration-state-change focus:outline-none focus:border-brand-indigo focus:ring-2 focus:ring-primary-border"
              >
                {assessments.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
              </select>
              {selectedAssessment && (
                <p className="font-body text-body-sm text-light-on-surface-subtle mt-1">
                  {selectedAssessment.description}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">
                Submitting As
              </label>
              <div className="flex h-10 w-full items-center justify-between gap-2 rounded border border-light-outline bg-light-surface-subtle px-3.5 font-body text-body-md text-light-on-surface-muted">
                <span className="min-w-0 truncate">{user?.name ?? "Student"}</span>
                <span className="min-w-0 truncate text-body-sm text-light-on-surface-subtle">
                  {user?.student_number || user?.email}
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">
                Program File (max 100 KB)
              </label>
              <label
                onPointerDown={beginPickerSuppression}
                onMouseDown={beginPickerSuppression}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") beginPickerSuppression();
                }}
                className="flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-light-outline bg-light-surface-subtle p-6 transition-colors hover:border-brand-indigo"
              >
                <Upload className="mb-2 h-6 w-6 text-light-primary" />
                <span className="font-body text-body-md text-light-on-surface">
                  {file ? file.name : "Click to select your program file"}
                </span>
                <span className="mt-1 font-body text-body-sm text-light-on-surface-subtle text-center">
                  {file
                    ? `${(file.size / 1024).toFixed(1)} KB`
                    : "Upload the file in the programming language required by this assessment."}
                </span>
                <input
                  type="file"
                  accept={acceptedExtensions.join(",")}
                  onChange={handleFileChange}
                  onClick={beginPickerSuppression}
                  className="hidden"
                />
              </label>
              <p className="font-body text-body-sm text-light-on-surface-subtle mt-1">
                {acceptedExtensions.length > 0
                  ? `Accepted formats: ${acceptedExtensions.join(", ")} • Max 100 KB`
                  : "Max 100 KB"}
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">
                Written Explanation
              </label>
              <Textarea
                required
                minLength={10}
                value={explanation}
                onChange={(e) => setExplanation(e.target.value)}
                placeholder="Explain how your code works, key design choices, and any AI assistance used..."
              />
            </div>

            <label className="flex items-start gap-3 rounded border border-light-outline bg-light-surface-subtle p-3 font-body text-body-sm text-light-on-surface-muted">
              <input
                type="checkbox"
                checked={cloudAiConsent}
                onChange={(e) => setCloudAiConsent(e.target.checked)}
                className="mt-1 h-4 w-4 accent-brand-indigo"
              />
              <span>
                I consent to sending my submitted code, explanation, and viva answers to
                configured hosted AI providers for enhanced question generation and evidence
                summaries, if my institution allows it. This is optional; deterministic and
                local processing can still be used without consent.
              </span>
            </label>
          </CardContent>
        </Card>

        {file && (
          <Card className="border-light-tertiary-container">
            <CardContent className="flex flex-col gap-2 p-4 font-body text-body-sm text-light-on-surface-muted sm:flex-row sm:items-center sm:justify-between">
              <span className="flex min-w-0 items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-light-tertiary" />
                <span className="min-w-0 break-words">
                  Ready to submit <strong className="font-mono break-all">{file.name}</strong>
                </span>
              </span>
              <span className="flex min-w-0 items-center gap-1 text-light-on-surface-subtle">
                <FileCode2 className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 truncate">{selectedAssessment?.title}</span>
              </span>
            </CardContent>
          </Card>
        )}

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => router.push("/student")}>
            Cancel
          </Button>
          <Button type="submit" className="w-full sm:w-auto" disabled={submitting}>
            {submitting ? "Submitting..." : "Submit Assignment"}
          </Button>
        </div>
      </form>
    </div>
  );
}

export default function SubmitPage() {
  return (
    <Suspense
      fallback={
        <div className="font-body text-body-sm text-light-on-surface-subtle">
          Loading submission form...
        </div>
      }
    >
      <SubmitFormContent />
    </Suspense>
  );
}
