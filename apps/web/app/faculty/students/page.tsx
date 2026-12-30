"use client";

import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Upload,
  UserCheck,
  UserX,
  Users,
} from "lucide-react";
import { api } from "@/lib/api";
import type {
  Invitation,
  Student,
  StudentBulkCreateResponse,
  University,
} from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { useAuth } from "@/components/auth-context";
import { cn } from "@/lib/utils";

type StatusFilter = "all" | "active" | "suspended";

interface ParsedRow {
  name: string;
  email: string;
  student_number?: string;
}

function parseRoster(text: string): { rows: ParsedRow[]; invalid: string[] } {
  const rows: ParsedRow[] = [];
  const invalid: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(/[,\t]/).map((p) => p.trim());
    const [name, email, studentNumber] = parts;
    if (!name || !email || !email.includes("@")) {
      invalid.push(line);
      continue;
    }
    rows.push({ name, email, student_number: studentNumber || undefined });
  }
  return { rows, invalid };
}

export default function ManageStudentsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";

  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [busyId, setBusyId] = useState<string | null>(null);

  const [showImport, setShowImport] = useState(false);
  const [rosterText, setRosterText] = useState("");
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<StudentBulkCreateResponse | null>(null);

  // Admin-only: faculty/admin invitation provisioning.
  const [showInvites, setShowInvites] = useState(false);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [invitesLoading, setInvitesLoading] = useState(false);
  const [invError, setInvError] = useState<string | null>(null);
  const [invRole, setInvRole] = useState<"faculty" | "admin">("faculty");
  const [invEmail, setInvEmail] = useState("");
  const [invUniversityId, setInvUniversityId] = useState("");
  const [universities, setUniversities] = useState<University[]>([]);
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [createdInvite, setCreatedInvite] = useState<Invitation | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  const loadInvitations = async () => {
    setInvitesLoading(true);
    setInvError(null);
    try {
      setInvitations(await api.auth.listInvitations());
    } catch (err) {
      setInvError(err instanceof Error ? err.message : "Failed to load invitations");
    } finally {
      setInvitesLoading(false);
    }
  };

  useEffect(() => {
    if (!isAdmin) return;
    (async () => {
      try {
        const list = await api.auth.universities();
        setUniversities(list);
        const preferred =
          (user?.university_id && list.find((u) => u.id === user.university_id)?.id) ||
          list[0]?.id ||
          "";
        setInvUniversityId(preferred);
      } catch {
        // Universities list is best-effort; the form still validates on submit.
      }
      loadInvitations();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);

  const handleCreateInvitation = async () => {
    setInvError(null);
    setCreatedInvite(null);
    if (!invUniversityId) {
      setInvError("Select the university this invitation is for.");
      return;
    }
    setCreatingInvite(true);
    try {
      const invite = await api.auth.createInvitation({
        university_id: invUniversityId,
        role: invRole,
        email: invEmail.trim() || undefined,
      });
      setCreatedInvite(invite);
      setInvEmail("");
      await loadInvitations();
    } catch (err) {
      setInvError(err instanceof Error ? err.message : "Failed to create the invitation");
    } finally {
      setCreatingInvite(false);
    }
  };

  const activationLink = (token: string) =>
    typeof window === "undefined"
      ? `/activate?token=${encodeURIComponent(token)}`
      : `${window.location.origin}/activate?token=${encodeURIComponent(token)}`;

  const copyActivationLink = (token: string) => {
    void navigator.clipboard?.writeText(activationLink(token));
    setCopiedToken(token);
    setTimeout(() => setCopiedToken((t) => (t === token ? null : t)), 2000);
  };

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setStudents(
        await api.listStudents({
          q: appliedQuery.trim() || undefined,
          status: statusFilter === "all" ? undefined : statusFilter,
        })
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load the student roster");
    } finally {
      setLoading(false);
    }
  };

  // Honour a `?q=` deep-link (e.g. from the global search) on first load.
  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get("q");
    if (initial) {
      setQuery(initial);
      setAppliedQuery(initial);
    }
  }, []);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, appliedQuery]);

  const handleToggleStatus = async (student: Student) => {
    const next = student.status === "active" ? "suspended" : "active";
    setBusyId(student.id);
    setError(null);
    try {
      await api.setStudentStatus(student.id, next);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update the student");
    } finally {
      setBusyId(null);
    }
  };

  const handleImport = async () => {
    const { rows, invalid } = parseRoster(rosterText);
    if (rows.length === 0) {
      setError(
        invalid.length
          ? "No valid rows found. Use the format: Name, email, student number."
          : "Add at least one student to import."
      );
      return;
    }
    setImporting(true);
    setError(null);
    setImportResult(null);
    try {
      const result = await api.bulkCreateStudents(rows);
      setImportResult(result);
      setRosterText("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to import students");
    } finally {
      setImporting(false);
    }
  };

  const copyCredentials = () => {
    if (!importResult) return;
    const text = importResult.created
      .map((c) => `${c.name}, ${c.email}, ${c.temporary_password}`)
      .join("\n");
    void navigator.clipboard?.writeText(text);
  };

  const filters: { key: StatusFilter; label: string }[] = [
    { key: "all", label: "All" },
    { key: "active", label: "Active" },
    { key: "suspended", label: "Suspended" },
  ];

  return (
    <div className="flex flex-col gap-gutter-xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            Student Management
          </h1>
          <p className="font-body text-body-md text-light-on-surface-muted">
            Review your roster, import students in bulk, and enable or suspend accounts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button variant="outline" size="sm" onClick={load} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            Refresh
          </Button>
          {isAdmin && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowInvites((v) => !v)}
              aria-expanded={showInvites}
            >
              <KeyRound className="h-3.5 w-3.5" />
              {showInvites ? "Close Invitations" : "Invite Faculty"}
            </Button>
          )}
          <Button size="sm" onClick={() => setShowImport((v) => !v)}>
            <Upload className="h-3.5 w-3.5" />
            {showImport ? "Close Import" : "Import Students"}
          </Button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 px-3 py-2 rounded bg-light-error-container text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="font-body text-body-sm">{error}</span>
        </div>
      )}

      {isAdmin && showInvites && (
        <section className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-gutter-md">
          <div>
            <h2 className="font-title text-title-lg text-light-on-surface flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-light-primary" aria-hidden="true" />
              Faculty &amp; staff invitations
            </h2>
            <p className="font-body text-body-sm text-light-on-surface-subtle">
              Issue a one-time activation token so a teacher or administrator can self-provision
              their account. Share the activation link — the recipient sets their own name,
              department and password at{" "}
              <span className="font-mono">/activate</span>. Tokens are single-use and expire
              automatically.
            </p>
          </div>

          {invError && (
            <div role="alert" className="flex items-center gap-2 px-3 py-2 rounded bg-light-error-container text-light-on-error-container">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="font-body text-body-sm">{invError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md items-end">
            <label className="flex flex-col gap-1.5">
              <span className="font-label text-label-md text-light-on-surface">Role</span>
              <select
                value={invRole}
                onChange={(e) => setInvRole(e.target.value as "faculty" | "admin")}
                className="rounded border border-light-outline-subtle bg-light-surface px-3 py-2 font-body text-body-md text-light-on-surface focus:outline-none focus:border-brand-indigo"
              >
                <option value="faculty">Faculty</option>
                <option value="admin">Administrator</option>
              </select>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="font-label text-label-md text-light-on-surface">
                University
              </span>
              <select
                value={invUniversityId}
                onChange={(e) => setInvUniversityId(e.target.value)}
                className="rounded border border-light-outline-subtle bg-light-surface px-3 py-2 font-body text-body-md text-light-on-surface focus:outline-none focus:border-brand-indigo"
              >
                {universities.length === 0 && (
                  <option value={invUniversityId}>{user?.university_name || "Default university"}</option>
                )}
                {universities.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="font-label text-label-md text-light-on-surface">
                Email (optional)
              </span>
              <Input
                type="email"
                placeholder="elena.vance@university.edu"
                value={invEmail}
                onChange={(e) => setInvEmail(e.target.value)}
              />
            </label>
          </div>

          <div>
            <Button onClick={handleCreateInvitation} disabled={creatingInvite}>
              <Plus className="h-4 w-4" />
              {creatingInvite ? "Generating…" : "Generate invitation token"}
            </Button>
          </div>

          {createdInvite && (
            <div className="flex flex-col gap-2 rounded border border-light-primary bg-primary-tint/40 p-gutter-md">
              <span className="font-label text-label-md text-light-primary">
                Invitation ready — share this one-time activation link
              </span>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <code className="flex-1 break-all rounded bg-light-surface border border-light-outline-subtle px-3 py-2 font-mono text-body-sm text-light-on-surface">
                  {activationLink(createdInvite.token)}
                </code>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => copyActivationLink(createdInvite.token)}
                >
                  <Copy className="h-3.5 w-3.5" />
                  {copiedToken === createdInvite.token ? "Copied" : "Copy link"}
                </Button>
              </div>
              <span className="font-body text-body-sm text-light-on-surface-subtle">
                Token: <span className="font-mono">{createdInvite.token}</span> · expires{" "}
                {new Date(createdInvite.expires_at).toLocaleString()}
              </span>
            </div>
          )}

          <div className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden">
            {invitesLoading ? (
              <div className="py-6 text-center font-body text-body-sm text-light-on-surface-muted">
                Loading invitations…
              </div>
            ) : invitations.length === 0 ? (
              <div className="py-6 text-center font-body text-body-sm text-light-on-surface-muted">
                No invitations yet. Generate one above to provision a teacher or administrator.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse font-body text-body-sm">
                  <thead>
                    <tr className="bg-light-surface-subtle border-b border-light-outline-subtle">
                      <th className="px-gutter-md py-2.5 font-label text-label-md text-light-on-surface-muted">Role</th>
                      <th className="px-gutter-md py-2.5 font-label text-label-md text-light-on-surface-muted">Email</th>
                      <th className="px-gutter-md py-2.5 font-label text-label-md text-light-on-surface-muted">Status</th>
                      <th className="px-gutter-md py-2.5 font-label text-label-md text-light-on-surface-muted">Expires</th>
                      <th className="px-gutter-md py-2.5 text-right font-label text-label-md text-light-on-surface-muted">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-subtle">
                    {invitations.map((inv) => {
                      const expired = new Date(inv.expires_at).getTime() < Date.now();
                      return (
                        <tr key={inv.token}>
                          <td className="px-gutter-md py-2.5 text-light-on-surface capitalize">{inv.role}</td>
                          <td className="px-gutter-md py-2.5 text-light-on-surface-muted">
                            {inv.email || "—"}
                          </td>
                          <td className="px-gutter-md py-2.5">
                            <Badge variant={inv.used ? "neutral" : expired ? "warning" : "success"}>
                              {inv.used ? "used" : expired ? "expired" : "active"}
                            </Badge>
                          </td>
                          <td className="px-gutter-md py-2.5 text-light-on-surface-muted">
                            {new Date(inv.expires_at).toLocaleString()}
                          </td>
                          <td className="px-gutter-md py-2.5 text-right">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={inv.used || expired}
                              onClick={() => copyActivationLink(inv.token)}
                            >
                              <Copy className="h-3.5 w-3.5" />
                              {copiedToken === inv.token ? "Copied" : "Copy link"}
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {showImport && (
        <section className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-gutter-md">
          <div>
            <h2 className="font-title text-title-lg text-light-on-surface">Bulk import students</h2>
            <p className="font-body text-body-sm text-light-on-surface-subtle">
              One student per line: <span className="font-mono">Name, email, student number</span>{" "}
              (student number optional). A one-time temporary password is generated for each new
              account — share it with the student, who should change it after first sign-in.
            </p>
          </div>
          <Textarea
            className="font-mono text-body-sm min-h-[140px]"
            value={rosterText}
            onChange={(e) => setRosterText(e.target.value)}
            placeholder={"Ada Lovelace, ada@university.edu, S-2001\nAlan Turing, alan@university.edu, S-2002"}
          />
          <div className="flex items-center justify-between gap-3">
            <Button onClick={handleImport} disabled={importing}>
              <Upload className="h-4 w-4" />
              {importing ? "Importing…" : "Import Students"}
            </Button>
          </div>

          {importResult && (
            <div className="flex flex-col gap-3 rounded border border-light-outline-subtle p-gutter-md">
              <div className="flex items-center justify-between">
                <span className="font-label text-label-md text-light-tertiary">
                  {importResult.created.length} account
                  {importResult.created.length === 1 ? "" : "s"} created
                  {importResult.skipped.length
                    ? `, ${importResult.skipped.length} skipped`
                    : ""}
                </span>
                {importResult.created.length > 0 && (
                  <Button variant="outline" size="sm" onClick={copyCredentials}>
                    <Copy className="h-3.5 w-3.5" />
                    Copy credentials
                  </Button>
                )}
              </div>
              {importResult.created.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse font-body text-body-sm">
                    <thead>
                      <tr className="bg-light-surface-subtle">
                        <th className="px-3 py-2 font-label text-label-md text-light-on-surface-muted">Name</th>
                        <th className="px-3 py-2 font-label text-label-md text-light-on-surface-muted">Email</th>
                        <th className="px-3 py-2 font-label text-label-md text-light-on-surface-muted">Temp password</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-light-outline-subtle">
                      {importResult.created.map((c) => (
                        <tr key={c.id}>
                          <td className="px-3 py-2 text-light-on-surface">{c.name}</td>
                          <td className="px-3 py-2 text-light-on-surface-muted">{c.email}</td>
                          <td className="px-3 py-2 font-mono text-light-on-surface">{c.temporary_password}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {importResult.skipped.length > 0 && (
                <ul className="list-inside list-disc font-body text-body-sm text-light-warning">
                  {importResult.skipped.map((s, i) => (
                    <li key={i}>
                      {s.email} — {s.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center gap-gutter-md">
        <form
          className="flex items-center gap-2 flex-1 max-w-md"
          onSubmit={(e) => {
            e.preventDefault();
            setAppliedQuery(query);
          }}
        >
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-light-on-surface-subtle" />
            <Input
              className="pl-8"
              placeholder="Search name, email or student number…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <Button type="submit" variant="outline" size="sm">
            Search
          </Button>
        </form>
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Filter by status">
          {filters.map((f) => (
            <button
              key={f.key}
              type="button"
              role="tab"
              aria-selected={statusFilter === f.key}
              onClick={() => setStatusFilter(f.key)}
              className={cn(
                "px-3 py-1.5 rounded-full font-label text-label-md border transition-colors duration-state-change",
                statusFilter === f.key
                  ? "bg-primary-tint border-light-primary text-light-primary"
                  : "bg-light-surface border-light-outline-subtle text-light-on-surface-muted hover:text-light-on-surface"
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
        {loading ? (
          <div className="py-10 text-center font-body text-body-sm text-light-on-surface-muted">
            Loading roster…
          </div>
        ) : students.length === 0 ? (
          <div className="py-10 text-center font-body text-body-sm text-light-on-surface-muted">
            No students found. Import students to build your roster.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-light-surface-subtle border-b border-light-outline-subtle">
                  <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Student</th>
                  <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Student no.</th>
                  <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Submissions</th>
                  <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Status</th>
                  <th scope="col" className="px-gutter-lg py-3 text-right font-label text-label-md text-light-on-surface-muted">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-subtle">
                {students.map((s) => (
                  <tr key={s.id} className="hover:bg-light-surface-subtle/50 transition-colors duration-state-change">
                    <td className="px-gutter-lg py-3.5">
                      <span className="font-body text-body-md font-medium text-light-on-surface block">
                        {s.name}
                      </span>
                      <span className="font-body text-body-sm text-light-on-surface-subtle">
                        {s.email}
                      </span>
                    </td>
                    <td className="px-gutter-lg py-3.5 font-mono text-mono-sm text-light-on-surface-muted">
                      {s.student_number || "—"}
                    </td>
                    <td className="px-gutter-lg py-3.5 font-body text-body-md text-light-on-surface-muted tabular-nums">
                      {s.submission_count}
                    </td>
                    <td className="px-gutter-lg py-3.5">
                      <Badge variant={s.status === "active" ? "success" : "neutral"}>
                        {s.status}
                      </Badge>
                    </td>
                    <td className="px-gutter-lg py-3.5 text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busyId === s.id}
                        onClick={() => handleToggleStatus(s)}
                      >
                        {s.status === "active" ? (
                          <>
                            <UserX className="h-3.5 w-3.5" />
                            Suspend
                          </>
                        ) : (
                          <>
                            <UserCheck className="h-3.5 w-3.5" />
                            Activate
                          </>
                        )}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="flex items-center gap-2 font-body text-body-sm text-light-on-surface-subtle">
        <Users className="w-4 h-4" />
        Showing {students.length} student{students.length === 1 ? "" : "s"}.
      </p>
    </div>
  );
}
