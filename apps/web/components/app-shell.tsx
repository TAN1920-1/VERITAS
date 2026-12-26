"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  Inbox,
  LayoutDashboard,
  LogOut,
  Menu,
  PlusSquare,
  Search,
  Upload,
  UserRound,
  X,
} from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { cn } from "@/lib/utils";

const PUBLIC_ROUTES = ["/", "/register", "/activate"];

function VeritasMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M7 8L3 12L7 16"
        stroke="#FFFFFF"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M17 8L21 12L17 16"
        stroke="#FFFFFF"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M9.5 12.5L11.5 14.5L15 10"
        stroke="#4FDBC8"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "??";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, isPrivileged, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  const isPublicRoute = PUBLIC_ROUTES.includes(pathname);

  useEffect(() => {
    if (!loading && !user && !isPublicRoute) {
      router.replace("/");
    }
  }, [loading, user, isPublicRoute, router]);

  const handleSignOut = async () => {
    await logout();
    setMobileOpen(false);
    router.replace("/");
  };

  // The landing / auth pages render full-bleed without the workspace chrome.
  if (isPublicRoute) {
    return <>{children}</>;
  }

  // While resolving the stored session, do not flash protected content.
  if (loading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-light-background">
        <span className="font-body text-body-md text-light-on-surface-muted">
          Loading your workspace…
        </span>
      </div>
    );
  }

  const navItems = isPrivileged
    ? [
        { href: "/faculty", label: "Overview", icon: LayoutDashboard },
        { href: "/faculty/assessments/new", label: "Create Assessment", icon: PlusSquare },
        { href: "/faculty#submissions", label: "Student Submissions", icon: Inbox },
        { href: "/account", label: "Account", icon: UserRound },
      ]
    : [
        { href: "/student", label: "Overview", icon: LayoutDashboard },
        { href: "/student/submit", label: "Submit Code", icon: Upload },
        { href: "/account", label: "Account", icon: UserRound },
      ];

  const subtitle =
    user.role === "student"
      ? [user.student_number, user.university_name].filter(Boolean).join(" • ") || "Student"
      : [user.department, user.university_name].filter(Boolean).join(" • ") ||
        (user.role === "admin" ? "Administrator" : "Faculty");

  const identity = {
    initials: initialsFromName(user.name),
    name: user.name,
    subtitle,
    avatar: isPrivileged
      ? "bg-light-secondary-container text-light-on-secondary-container"
      : "bg-light-primary-container text-light-on-primary-container",
  };

  const sidebar = (
    <aside className="flex flex-col justify-between p-gutter-md bg-light-surface border-r border-light-outline-subtle h-full">
      <div className="flex flex-col gap-gutter-lg">
        <div className="flex items-center gap-3 px-2 py-1">
          <div className="w-9 h-9 rounded bg-brand-indigo flex items-center justify-center shadow-sm shrink-0">
            <VeritasMark className="w-5 h-5" />
          </div>
          <div className="flex flex-col">
            <span className="font-headline text-title-lg tracking-tight text-light-on-surface">
              VERITAS
            </span>
            <span className="font-label text-label-sm text-light-on-surface-subtle">
              {isPrivileged ? "Faculty Console" : "Student Portal"}
            </span>
          </div>
        </div>

        <nav aria-label={isPrivileged ? "Faculty navigation" : "Student navigation"} className="flex flex-col gap-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const base = item.href.split("#")[0];
            const active = pathname === base;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  "flex items-center gap-3 px-3 py-2.5 rounded font-label text-label-md transition-colors duration-state-change",
                  active
                    ? "bg-primary-tint text-light-primary"
                    : "text-light-on-surface-muted hover:bg-light-surface-subtle hover:text-light-on-surface"
                )}
              >
                <Icon className="w-4 h-4" aria-hidden="true" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div
        className={cn(
          "border rounded-md p-gutter-md flex flex-col gap-1.5",
          isPrivileged
            ? "bg-warning-tint border-light-warning-container"
            : "bg-light-surface-subtle border-light-outline-subtle"
        )}
      >
        {isPrivileged ? (
          <>
            <span className="font-label text-label-sm text-light-on-warning-container">
              HUMAN-IN-THE-LOOP
            </span>
            <span className="font-body text-body-sm text-light-on-warning-container">
              AI scores remain provisional until approved by faculty.
            </span>
          </>
        ) : (
          <>
            <span className="font-label text-label-sm text-light-on-surface-subtle">
              SIGNED IN
            </span>
            <span className="font-body text-body-sm text-light-on-surface-muted">
              {user.email}
            </span>
          </>
        )}
      </div>
    </aside>
  );

  return (
    <div className="min-h-screen flex">
      {/* Persistent desktop sidebar */}
      <div className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">{sidebar}</div>

      {/* Mobile sidebar drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex">
          <div className="w-64 h-full">{sidebar}</div>
          <button
            type="button"
            aria-label="Close menu"
            className="flex-1 bg-light-on-background/30 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        {/* Top utility bar */}
        <header className="h-16 bg-light-surface border-b border-light-outline-subtle px-gutter-lg flex items-center justify-between gap-gutter-md sticky top-0 z-30">
          <div className="flex items-center gap-gutter-md flex-1 max-w-md">
            <button
              type="button"
              aria-label="Open menu"
              onClick={() => setMobileOpen((v) => !v)}
              className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded border border-light-outline-subtle text-light-on-surface-muted"
            >
              {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
            <div className="relative flex-1 hidden sm:flex items-center">
              <Search
                className="w-4 h-4 text-light-on-surface-subtle absolute left-3 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                placeholder={
                  isPrivileged
                    ? "Search students, assessments, or submissions..."
                    : "Search assessments, courses, or results..."
                }
                className="w-full pl-9 pr-3 py-1.5 rounded bg-light-surface-subtle border border-light-outline-subtle font-body text-body-sm text-light-on-surface placeholder:text-light-on-surface-subtle focus:outline-none focus:border-brand-indigo focus-visible:ring-2 focus-visible:ring-brand-indigo"
              />
            </div>
          </div>

          <div className="flex items-center gap-gutter-md">
            <span className="hidden sm:inline-flex items-center px-2.5 py-1 rounded-full bg-primary-tint text-light-primary font-label text-label-sm">
              {user.role === "student" ? "Student" : user.role === "admin" ? "Admin" : "Faculty"}
            </span>

            <button
              type="button"
              aria-label="Notifications"
              className="relative inline-flex items-center justify-center w-9 h-9 rounded border border-light-outline-subtle bg-light-surface text-light-on-surface-muted hover:text-light-on-surface transition-colors duration-state-change"
            >
              <Bell className="w-4 h-4" />
              <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-brand-teal" />
            </button>

            <div className="flex items-center gap-2.5 pl-gutter-sm border-l border-light-outline-subtle">
              <Link
                href="/account"
                className="flex items-center gap-2.5 rounded hover:bg-light-surface-subtle px-1.5 py-1 transition-colors duration-state-change"
              >
                <div
                  className={cn(
                    "w-8 h-8 rounded-full flex items-center justify-center font-label text-label-md",
                    identity.avatar
                  )}
                >
                  {identity.initials}
                </div>
                <div className="hidden sm:flex flex-col">
                  <span className="font-title text-title-md text-light-on-surface leading-tight">
                    {identity.name}
                  </span>
                  <span className="font-body text-body-sm text-light-on-surface-subtle leading-tight">
                    {identity.subtitle}
                  </span>
                </div>
              </Link>
              <button
                type="button"
                onClick={handleSignOut}
                aria-label="Sign out"
                className="inline-flex items-center justify-center w-9 h-9 rounded border border-light-outline-subtle bg-light-surface text-light-on-surface-muted hover:text-light-on-surface transition-colors duration-state-change"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 p-gutter-lg lg:p-gutter-xl">
          <div className="max-w-7xl w-full mx-auto">{children}</div>
        </main>
      </div>
    </div>
  );
}
