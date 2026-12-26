"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  BadgeCheck,
  CheckCircle2,
  Copy,
  KeyRound,
  LogOut,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { api } from "@/lib/api";
import type { Invitation, University } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";

function StatusBanner({ tone, message }: { tone: "error" | "success"; message: string }) {
  const cls =
    tone === "error"
      ? "bg-light-error-container text-light-on-error-container"
      : "bg-success-tint text-light-tertiary";
  return (
    <div role="alert" className={`flex items-center gap-2 rounded px-3 py-2 font-body text-body-sm ${cls}`}>
      {tone === "error" ? (
        <AlertCircle className="h-4 w-4 shrink-0" />
      ) : (
        <CheckCircle2 className="h-4 w-4 shrink-0" />
      )}
      <span>{message}</span>
    </div>
  );
}

function AdminInvitations() {
  const [universities, setUniversities] = useState<University[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [universityId, setUniversityId] = useState("");
  const [role, setRole] = useState<"faculty" | "admin">("faculty");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = async () => {
    try {
      const [unis, invites] = await Promise.all([
        api.auth.universities(),
        api.auth.listInvitations(),
      ]);
      setUniversities(unis);
      setInvitations(invites);
      if (!universityId && unis.length > 0) setUniversityId(unis[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load invitations");
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreatedToken(null);
    setCopied(false);
    if (!universityId) {
      setError("Select a university first.");
      return;
    }
    setBusy(true);
    try {
      const invite = await api.auth.createInvitation({
        university_id: universityId,
        role,
        email: email.trim() || undefined,
      });
      setCreatedToken(invite.token);
      setEmail("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create invitation");
    } finally {
      setBusy(false);
    }
  };

  const copyToken = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-light-primary" />
          Faculty &amp; admin invitations
        </CardTitle>
        <CardDescription>
          Issue one-time activation tokens. Privileged roles can only be granted through an
          invitation — never via public registration.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {error && <StatusBanner tone="error" message={error} />}
        {createdToken && (
          <div className="rounded border border-light-tertiary-container bg-success-tint p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-label text-label-md text-light-tertiary">
                Activation token created
              </span>
              <Button type="button" variant="outline" size="sm" onClick={() => copyToken(createdToken)}>
                <Copy className="h-3.5 w-3.5" />
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
            <code className="block break-all rounded bg-light-surface px-3 py-2 font-mono text-mono-sm text-light-on-surface">
              {createdToken}
            </code>
            <p className="font-body text-body-sm text-light-on-surface-muted">
              Share this with the invitee. They activate it from the &ldquo;Activate university
              account&rdquo; page.
            </p>
          </div>
        )}

        <form onSubmit={handleCreate} className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div className="space-y-1 sm:col-span-2">
            <label className="font-body text-body-sm text-light-on-surface-subtle">University</label>
            <select
              value={universityId}
              onChange={(e) => setUniversityId(e.target.value)}
              className="flex h-10 w-full rounded border border-light-outline bg-light-surface px-3.5 py-2.5 font-body text-body-md text-light-on-surface focus:outline-none focus:border-brand-indigo focus:ring-2 focus:ring-primary-border"
            >
              {universities.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="font-body text-body-sm text-light-on-surface-subtle">Role</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as "faculty" | "admin")}
              className="flex h-10 w-full rounded border border-light-outline bg-light-surface px-3.5 py-2.5 font-body text-body-md text-light-on-surface focus:outline-none focus:border-brand-indigo focus:ring-2 focus:ring-primary-border"
            >
              <option value="faculty">Faculty</option>
              <option value="admin">Admin</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="font-body text-body-sm text-light-on-surface-subtle">Email (optional)</label>
            <Input
              type="email"
              placeholder="name@university.edu"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="sm:col-span-4 flex justify-end">
            <Button type="submit" disabled={busy}>
              {busy ? "Creating..." : "Create invitation"}
            </Button>
          </div>
        </form>

        <div className="divide-y divide-light-outline-subtle">
          {invitations.length === 0 ? (
            <p className="py-3 font-body text-body-sm text-light-on-surface-muted">
              No invitations issued yet.
            </p>
          ) : (
            invitations.slice(0, 8).map((inv) => (
              <div key={inv.token} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Badge variant={inv.used ? "neutral" : "success"}>
                      {inv.used ? "Used" : "Active"}
                    </Badge>
                    <span className="font-label text-label-md text-light-on-surface">{inv.role}</span>
                  </div>
                  <span className="font-mono text-mono-sm text-light-on-surface-subtle break-all">
                    {inv.token}
                  </span>
                </div>
                <span className="shrink-0 font-body text-body-sm text-light-on-surface-subtle">
                  {inv.university_name || "—"}
                </span>
              </div>
            ))
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export default function AccountPage() {
  const router = useRouter();
  const { user, setUser, logout } = useAuth();

  const [name, setName] = useState(user?.name ?? "");
  const [studentNumber, setStudentNumber] = useState(user?.student_number ?? "");
  const [department, setDepartment] = useState(user?.department ?? "");
  const [profileMsg, setProfileMsg] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwMsg, setPwMsg] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [savingPw, setSavingPw] = useState(false);

  useEffect(() => {
    setName(user?.name ?? "");
    setStudentNumber(user?.student_number ?? "");
    setDepartment(user?.department ?? "");
  }, [user]);

  if (!user) return null;

  const isStudent = user.role === "student";

  const handleProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileMsg(null);
    if (name.trim().length < 2) {
      setProfileMsg({ tone: "error", text: "Please enter your full name." });
      return;
    }
    setSavingProfile(true);
    try {
      const updated = await api.auth.updateProfile({
        name: name.trim(),
        student_number: isStudent ? studentNumber.trim() : undefined,
        department: isStudent ? undefined : department.trim(),
      });
      setUser(updated);
      setProfileMsg({ tone: "success", text: "Profile updated successfully." });
    } catch (err) {
      setProfileMsg({ tone: "error", text: err instanceof Error ? err.message : "Update failed." });
    } finally {
      setSavingProfile(false);
    }
  };

  const handlePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    if (newPassword.length < 8) {
      setPwMsg({ tone: "error", text: "New password must be at least 8 characters." });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwMsg({ tone: "error", text: "New passwords do not match." });
      return;
    }
    setSavingPw(true);
    try {
      await api.auth.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPwMsg({ tone: "success", text: "Password updated successfully." });
    } catch (err) {
      setPwMsg({ tone: "error", text: err instanceof Error ? err.message : "Password change failed." });
    } finally {
      setSavingPw(false);
    }
  };

  const handleSignOut = async () => {
    await logout();
    router.replace("/");
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="font-headline text-headline-lg text-light-on-surface">Account</h1>
        <p className="font-body text-body-md text-light-on-surface-subtle">
          Manage your profile, credentials, and account status.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserRound className="h-4 w-4 text-light-primary" />
            Profile
          </CardTitle>
          <CardDescription>Your identity as stored in the VERITAS directory</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="violet">
              <BadgeCheck className="h-3.5 w-3.5" />
              {user.role}
            </Badge>
            <Badge variant={user.status === "active" ? "success" : "neutral"}>{user.status}</Badge>
            {user.university_name && <Badge variant="blue">{user.university_name}</Badge>}
          </div>

          {profileMsg && <StatusBanner tone={profileMsg.tone} message={profileMsg.text} />}

          <form onSubmit={handleProfile} className="space-y-4">
            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">Full name</label>
              <Input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} />
            </div>
            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">Email</label>
              <Input value={user.email} readOnly disabled className="opacity-70" />
            </div>
            {isStudent ? (
              <div className="space-y-1.5">
                <label className="font-label text-label-md text-light-on-surface-muted">Student number</label>
                <Input
                  value={studentNumber}
                  onChange={(e) => setStudentNumber(e.target.value)}
                  placeholder="e.g., S-2026-0142"
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <label className="font-label text-label-md text-light-on-surface-muted">Department</label>
                <Input
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  placeholder="e.g., Computer Science"
                />
              </div>
            )}
            <div className="flex justify-end">
              <Button type="submit" disabled={savingProfile}>
                {savingProfile ? "Saving..." : "Save profile"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-light-primary" />
            Change password
          </CardTitle>
          <CardDescription>Use at least 8 characters</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {pwMsg && <StatusBanner tone={pwMsg.tone} message={pwMsg.text} />}
          <form onSubmit={handlePassword} className="space-y-4">
            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">Current password</label>
              <Input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="font-label text-label-md text-light-on-surface-muted">New password</label>
                <Input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  minLength={8}
                />
              </div>
              <div className="space-y-1.5">
                <label className="font-label text-label-md text-light-on-surface-muted">Confirm new password</label>
                <Input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  minLength={8}
                />
              </div>
            </div>
            <div className="flex justify-end">
              <Button type="submit" disabled={savingPw}>
                {savingPw ? "Updating..." : "Update password"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {user.role === "admin" && <AdminInvitations />}

      <Card>
        <CardHeader>
          <CardTitle>Session</CardTitle>
          <CardDescription>Sign out of this device</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" onClick={handleSignOut}>
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
