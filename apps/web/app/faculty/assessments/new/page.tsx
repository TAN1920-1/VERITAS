"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import type { RubricCriterion } from "@/lib/types";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";

export default function NewAssessmentPage() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [requirements, setRequirements] = useState("");
  const [criteria, setCriteria] = useState<RubricCriterion[]>([
    {
      name: "Algorithmic Logic & Correctness",
      description: "Demonstrates accurate control flow, edge cases, and base cases.",
      weight: 35,
    },
    {
      name: "Data Structure & Complexity Reasoning",
      description: "Explains chosen structures and time/space trade-offs.",
      weight: 35,
    },
    {
      name: "Practical Code Modification",
      description: "Successfully adapts code in sandbox verification.",
      weight: 30,
    },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deadline, setDeadline] = useState("");

  const totalWeight = criteria.reduce((sum, c) => sum + (Number(c.weight) || 0), 0);

  const addCriterion = () => {
    if (criteria.length >= 5) return;
    setCriteria([...criteria, { name: "", description: "", weight: 20 }]);
  };

  const removeCriterion = (idx: number) => {
    if (criteria.length <= 3) return;
    setCriteria(criteria.filter((_, i) => i !== idx));
  };

  const updateCriterion = (
    idx: number,
    field: keyof RubricCriterion,
    value: string | number
  ) => {
    setCriteria(
      criteria.map((c, i) => (i === idx ? { ...c, [field]: value } : c))
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (criteria.length < 3 || criteria.length > 5) {
      setError("Please define between 3 and 5 rubric criteria.");
      return;
    }
    if (criteria.some((c) => !c.name.trim() || !c.description.trim())) {
      setError("Every rubric criterion must have a name and description.");
      return;
    }
    if (criteria.some((c) => !(Number(c.weight) > 0))) {
      setError("Each rubric criterion must have a weight greater than 0.");
      return;
    }
    if (totalWeight !== 100) {
      setError(`Rubric weights must total exactly 100%. Currently ${totalWeight}%.`);
      return;
    }

    setSubmitting(true);
    try {
      await api.createAssessment({
        title: title.trim(),
        description: description.trim(),
        requirements: requirements.trim(),
        rubric_criteria: criteria,
        status: "published",
        deadline: deadline ? new Date(deadline).toISOString() : null,
      });
      router.push("/faculty");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create assessment");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="font-headline text-headline-lg text-light-on-surface">
          Create Assessment
        </h1>
        <p className="font-body text-body-md text-light-on-surface-subtle mt-1">
          Define programming requirements and 3–5 qualitative rubric criteria for evidence
          evaluation.
        </p>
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
            <CardTitle>Assessment Details</CardTitle>
            <CardDescription>General metadata and Python task expectations</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">
                Title
              </label>
              <Input
                required
                minLength={3}
                placeholder="e.g., CS202: Graph Traversal & Shortest Paths"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">
                Description
              </label>
              <Textarea
                required
                minLength={10}
                placeholder="Describe the assignment goals and what students should submit..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">
                Programming Requirements (Python)
              </label>
              <Textarea
                placeholder="List specific function signatures, edge cases, or constraints..."
                value={requirements}
                onChange={(e) => setRequirements(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">
                Submission Deadline (optional)
              </label>
              <Input
                type="datetime-local"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
              />
              <p className="font-body text-body-sm text-light-on-surface-subtle">
                Students cannot submit after this time. Leave blank for no deadline.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Rubric Criteria ({criteria.length}/5)</CardTitle>
              <CardDescription>
                Define 3 to 5 criteria used to evaluate understanding evidence
              </CardDescription>
              <p
                className={
                  totalWeight === 100
                    ? "mt-1 font-label text-label-md text-light-tertiary"
                    : "mt-1 font-label text-label-md text-light-error"
                }
              >
                Total weight: {totalWeight}% {totalWeight === 100 ? "✓" : "(must equal 100%)"}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={addCriterion}
              disabled={criteria.length >= 5}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Criterion
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {criteria.map((c, idx) => (
              <div
                key={idx}
                className="space-y-3 rounded-md border border-light-outline-subtle bg-light-surface-subtle p-4"
              >
                <div className="flex items-center justify-between">
                  <span className="font-label text-label-md text-light-primary">
                    Criterion {idx + 1}
                  </span>
                  {criteria.length > 3 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => removeCriterion(idx)}
                      className="h-7 px-2 text-light-error hover:text-brand-coral"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <div className="space-y-1 sm:col-span-3">
                    <label className="font-body text-body-sm text-light-on-surface-subtle">
                      Criterion Name
                    </label>
                    <Input
                      required
                      value={c.name}
                      onChange={(e) => updateCriterion(idx, "name", e.target.value)}
                      placeholder="e.g., Algorithmic Logic"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-body text-body-sm text-light-on-surface-subtle">
                      Weight (%)
                    </label>
                    <Input
                      type="number"
                      min={0}
                      max={100}
                      value={c.weight ?? 0}
                      onChange={(e) =>
                        updateCriterion(idx, "weight", Number(e.target.value))
                      }
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-body text-body-sm text-light-on-surface-subtle">
                    Evaluation Description
                  </label>
                  <Input
                    required
                    value={c.description}
                    onChange={(e) => updateCriterion(idx, "description", e.target.value)}
                    placeholder="What evidence supports this criterion?"
                  />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <div className="flex justify-end gap-3">
          <Button type="button" variant="outline" onClick={() => router.push("/faculty")}>
            Cancel
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting ? "Publishing..." : "Save & Publish Assessment"}
          </Button>
        </div>
      </form>
    </div>
  );
}
