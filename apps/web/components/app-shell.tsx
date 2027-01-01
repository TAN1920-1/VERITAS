"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  Award,
  BarChart3,
  Gauge,
  GraduationCap,
  History,
  Inbox,
  KeyRound,
  LayoutDashboard,
  Library,
  ListChecks,
  LogOut,
  Menu,
  Moon,
  PlusSquare,
  Scale,
  ScrollText,
  Search,
  Sun,
  Upload,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { useAuth, homePathForRole } from "@/components/auth-context";
import { GlobalSearch, NotificationBell } from "@/components/header-actions";
import { useTheme } from "@/components/use-theme";
import { cn } from "@/lib/utils";
import type { UserRole } from "@/lib/types";

const PUBLIC_ROUTES = ["/", "/register", "/activate"];

// Routes that belong to a specific role. Paths not listed here are available to
// any authenticated user (e.g. /account). This blocks a manually-typed URL from
// crossing role boundaries, e.g. an admin opening /faculty/assessments/new or a
// student opening /admin.
const ROLE_ROUTES: { prefix: string; roles: UserRole[] }[] = [
  { prefix: "/admin", roles: ["admin"] },
  { prefix: "/faculty", roles: ["faculty"] },
  { prefix: "/student", roles: ["student"] },
  { prefix: "/status", roles: ["faculty", "admin"] },
];

function canAccessRoute(pathname: string, role: UserRole): boolean {
  const guard = ROLE_ROUTES.find(
    (g) => pathname === g.prefix || pathname.startsWith(`${g.prefix}/`)
  );
  return guard ? guard.roles.includes(role) : true;
}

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
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const { theme, toggleTheme } = useTheme();
  const reducedMotion = useReducedMotion();
  const drawerRef = useRef<HTMLDivElement>(null);

  const isPublicRoute = PUBLIC_ROUTES.includes(pathname);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      if (!isPublicRoute) router.replace("/");
      return;
    }
    if (!canAccessRoute(pathname, user.role)) {
      router.replace(homePathForRole(user.role));
    }
  }, [loading, user, isPublicRoute, pathname, router]);

  // The mobile drawer is a modal surface: lock background scroll while it is
  // open, restore on close/unmount, and make Escape dismiss it.
  useEffect(() => {
    if (!mobileOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    // Move focus into the panel so keyboard/AT users land inside the dialog.
    drawerRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileOpen]);

  // Any navigation (link tap, back/forward, programmatic) closes the overlays.
  useEffect(() => {
    setMobileOpen(false);
    setMobileSearchOpen(false);
  }, [pathname]);

  const handleSignOut = async () => {
    await logout();
    setMobileOpen(false);
    router.replace("/");
  };

  // The landing / auth pages render full-bleed without the workspace chrome.
  if (isPublicRoute) {
    return <>{children}</>;
  }

  // While resolving the stored session (or redirecting an out-of-role request),
  // do not flash protected content.
  if (loading || !user || !canAccessRoute(pathname, user.role)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-light-background">
        <span className="font-body text-body-md text-light-on-surface-muted">
          Loading your workspace…
        </span>
      </div>
    );
  }

  const isAdmin = user.role === "admin";
  const navItems = isAdmin
    ? [
        { href: "/admin", label: "Overview", icon: LayoutDashboard },
        { href: "/admin/students", label: "Students", icon: Users },
        { href: "/admin/faculty", label: "Faculty", icon: GraduationCap },
        { href: "/admin/invitations", label: "Faculty Invitations", icon: KeyRound },
        { href: "/admin/analytics", label: "Analytics", icon: BarChart3 },
        { href: "/admin/system-status", label: "System Status", icon: Activity },
        { href: "/admin/audit", label: "Audit Log", icon: ScrollText },
        { href: "/account", label: "Account", icon: UserRound },
      ]
    : isPrivileged
      ? [
          { href: "/faculty", label: "Overview", icon: LayoutDashboard },
          { href: "/faculty/assessments", label: "Manage Assessments", icon: ListChecks },
          { href: "/faculty/assessments/new", label: "Create Assessment", icon: PlusSquare },
          { href: "/faculty#submissions", label: "Student Submissions", icon: Inbox },
          { href: "/faculty/analytics", label: "Analytics", icon: BarChart3 },
          { href: "/faculty/compare", label: "Compare Students", icon: Scale },
          { href: "/faculty/questions", label: "Question Bank", icon: Library },
          { href: "/faculty/students", label: "Students", icon: Users },
          { href: "/status", label: "System Status", icon: Activity },
          { href: "/account", label: "Account", icon: UserRound },
        ]
      : [
          { href: "/student", label: "Overview", icon: LayoutDashboard },
          { href: "/student/submit", label: "Submit Code", icon: Upload },
          { href: "/student/performance", label: "Performance", icon: Gauge },
          { href: "/student/history", label: "History", icon: History },
          { href: "/student/portfolio", label: "Portfolio", icon: Award },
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
    <aside className="flex h-full flex-col justify-between gap-gutter-lg overflow-y-auto border-r border-light-outline-subtle bg-light-surface p-gutter-md">
      <div className="flex flex-col gap-gutter-lg">
        <div className="flex items-center gap-3 px-2 py-1">
          <div className="w-9 h-9 rounded bg-brand-indigo flex items-center justify-center shadow-sm shrink-0">
            <VeritasMark className="w-5 h-5" />
          </div>
          <div className="flex flex-col min-w-0">
            <span className="font-headline text-title-lg tracking-tight text-light-on-surface">
              VERITAS
            </span>
            <span className="font-label text-label-sm text-light-on-surface-subtle">
              {isAdmin ? "Admin Console" : isPrivileged ? "Faculty Console" : "Student Portal"}
            </span>
          </div>
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden ml-auto inline-flex h-8 w-8 shrink-0 items-center justify-center rounded border border-light-outline-subtle text-light-on-surface-muted hover:text-light-on-surface"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <nav
          aria-label={isAdmin ? "Admin navigation" : isPrivileged ? "Faculty navigation" : "Student navigation"}
          className="flex flex-col gap-1"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const base = item.href.split("#")[0];
            const active =
              pathname === base ||
              (base !== "/admin" && base !== "/faculty" && base !== "/student" && pathname.startsWith(`${base}/`));
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  "flex items-center gap-3 rounded px-3 py-2.5 font-label text-label-md transition-colors duration-state-change",
                  active
                    ? "bg-primary-tint text-light-primary"
                    : "text-light-on-surface-muted hover:bg-light-surface-subtle hover:text-light-on-surface"
                )}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="flex flex-col gap-gutter-md">
        <div
          className={cn(
            "border rounded-md p-gutter-md flex flex-col gap-1.5",
            isAdmin
              ? "bg-primary-tint/40 border-light-outline-subtle"
              : isPrivileged
                ? "bg-warning-tint border-light-warning-container"
                : "bg-light-surface-subtle border-light-outline-subtle"
          )}
        >
          {isAdmin ? (
            <>
              <span className="font-label text-label-sm text-light-primary">
                INSTITUTION MANAGEMENT
              </span>
              <span className="font-body text-body-sm text-light-on-surface-muted">
                Manage accounts, invitations, analytics and platform health. Assignment authoring belongs to teachers.
              </span>
            </>
          ) : isPrivileged ? (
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
              <span className="font-body text-body-sm text-light-on-surface-muted break-words">
                {user.email}
              </span>
            </>
          )}
        </div>

        {/* Sign-out lives in the top bar from `sm` up; on the narrowest phones it
            is relocated here so the utility bar never overflows. */}
        <button
          type="button"
          onClick={handleSignOut}
          className="sm:hidden inline-flex items-center justify-center gap-2 rounded border border-light-outline-subtle bg-light-surface px-3 py-2.5 font-label text-label-md text-light-on-surface-muted transition-colors hover:bg-light-surface-subtle hover:text-light-on-surface"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          Sign out
        </button>
      </div>
    </aside>
  );

  return (
    <div className="min-h-screen flex">
      {/* Persistent desktop sidebar */}
      <div className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">{sidebar}</div>

      {/* Mobile sidebar drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            className="lg:hidden fixed inset-0 z-50 flex"
            initial={reducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={reducedMotion ? undefined : { opacity: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
          >
            <motion.div
              ref={drawerRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-label="Navigation"
              className="h-full w-72 max-w-[85vw] outline-none"
              style={{ paddingTop: "var(--safe-top)", paddingLeft: "var(--safe-left)", paddingBottom: "var(--safe-bottom)" }}
              initial={reducedMotion ? false : { x: -24 }}
              animate={{ x: 0 }}
              exit={reducedMotion ? undefined : { x: -24 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
            >
              {sidebar}
            </motion.div>
            <button
              type="button"
              aria-label="Close menu"
              tabIndex={-1}
              className="flex-1 bg-light-on-background/40 backdrop-blur-sm"
              onClick={() => setMobileOpen(false)}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex-1 flex flex-col min-w-0">
        {/* Top utility bar */}
        <header className="sticky top-0 z-30 border-b border-light-outline-subtle bg-light-surface/95 backdrop-blur supports-[backdrop-filter]:bg-light-surface/80">
          <div
            className="flex h-16 items-center justify-between gap-gutter-sm px-gutter-md sm:gap-gutter-md sm:px-gutter-lg"
            style={{ paddingTop: "var(--safe-top)" }}
          >
            <div className="flex min-w-0 flex-1 items-center gap-gutter-sm sm:gap-gutter-md lg:max-w-md">
              <button
                type="button"
                aria-label="Open navigation menu"
                aria-expanded={mobileOpen}
                onClick={() => setMobileOpen(true)}
                className="lg:hidden inline-flex h-9 w-9 shrink-0 items-center justify-center rounded border border-light-outline-subtle text-light-on-surface-muted transition-colors hover:text-light-on-surface"
              >
                <Menu className="w-4 h-4" aria-hidden="true" />
              </button>
              <Link
                href={homePathForRole(user.role)}
                className="lg:hidden flex shrink-0 items-center gap-2"
                aria-label="VERITAS home"
              >
                <span className="flex h-8 w-8 items-center justify-center rounded bg-brand-indigo shadow-sm">
                  <VeritasMark className="h-4 w-4" />
                </span>
              </Link>
              <div className="hidden min-w-0 flex-1 md:flex">
                <GlobalSearch isPrivileged={isPrivileged} isAdmin={isAdmin} />
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-gutter-md">
              <button
                type="button"
                aria-label={mobileSearchOpen ? "Close search" : "Open search"}
                aria-expanded={mobileSearchOpen}
                onClick={() => setMobileSearchOpen((v) => !v)}
                className="md:hidden inline-flex h-9 w-9 items-center justify-center rounded border border-light-outline-subtle text-light-on-surface-muted transition-colors hover:text-light-on-surface"
              >
                {mobileSearchOpen ? <X className="h-4 w-4" aria-hidden="true" /> : <Search className="h-4 w-4" aria-hidden="true" />}
              </button>

              <button
                type="button"
                onClick={toggleTheme}
                aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
                aria-pressed={theme === "dark"}
                title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
                className="inline-flex h-9 items-center gap-1.5 rounded border border-light-outline-subtle bg-light-surface px-2 text-light-on-surface-muted transition-colors hover:bg-light-surface-subtle hover:text-light-on-surface"
              >
                {theme === "dark" ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
                <span className="hidden md:inline font-label text-label-sm">{theme === "dark" ? "Light" : "Dark"}</span>
              </button>
              <span className="hidden sm:inline-flex items-center px-2.5 py-1 rounded-full bg-primary-tint text-light-primary font-label text-label-sm">
                {user.role === "student" ? "Student" : user.role === "admin" ? "Admin" : "Faculty"}
              </span>

              {!isAdmin && <NotificationBell isPrivileged={isPrivileged} />}

              <div className="flex items-center gap-2.5 pl-gutter-sm border-l border-light-outline-subtle">
                <Link
                  href="/account"
                  className="flex items-center gap-2.5 rounded px-1 py-1 transition-colors duration-state-change hover:bg-light-surface-subtle"
                >
                  <div
                    className={cn(
                      "w-8 h-8 rounded-full flex items-center justify-center font-label text-label-md shrink-0",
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
                  className="hidden sm:inline-flex items-center justify-center w-9 h-9 rounded border border-light-outline-subtle bg-light-surface text-light-on-surface-muted hover:text-light-on-surface transition-colors duration-state-change"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Mobile search row — the desktop search field is hidden below `md`,
              so it is surfaced here on demand and kept full-width and tappable. */}
          {mobileSearchOpen && (
            <div
              className="md:hidden border-t border-light-outline-subtle bg-light-surface px-gutter-md pb-gutter-md pt-gutter-sm"
              style={{ paddingLeft: "max(1rem, var(--safe-left))", paddingRight: "max(1rem, var(--safe-right))" }}
            >
              <GlobalSearch isPrivileged={isPrivileged} isAdmin={isAdmin} autoFocus />
            </div>
          )}
        </header>

        <main
          className="flex-1 p-gutter-md sm:p-gutter-lg lg:p-gutter-xl"
          style={{ paddingBottom: "max(1.5rem, var(--safe-bottom))" }}
        >
          <motion.div
            key={pathname}
            initial={reducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.22, ease: "easeOut" }}
            className="max-w-7xl w-full mx-auto"
          >{children}</motion.div>
        </main>
      </div>
    </div>
  );
}
