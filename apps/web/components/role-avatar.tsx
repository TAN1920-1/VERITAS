"use client";

import React from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

type AvatarRole = "student" | "faculty";

/** 2D illustrated avatar with a lightweight blink animation. */
function FlatAvatar({ role, animate }: { role: AvatarRole; animate: boolean }) {
  const accent = role === "student" ? "#635bff" : "#14a998";
  const eyes = (
    <>
      <motion.circle
        cx="51"
        cy="50"
        r="2"
        fill="#292d3b"
        style={{ transformBox: "fill-box", transformOrigin: "center" }}
        animate={animate ? { scaleY: [1, 1, 0.1, 1, 1] } : undefined}
        transition={animate ? { duration: 4.6, times: [0, 0.86, 0.9, 0.94, 1], repeat: Infinity } : undefined}
      />
      <motion.circle
        cx="69"
        cy="50"
        r="2"
        fill="#292d3b"
        style={{ transformBox: "fill-box", transformOrigin: "center" }}
        animate={animate ? { scaleY: [1, 1, 0.1, 1, 1] } : undefined}
        transition={animate ? { duration: 4.6, times: [0, 0.86, 0.9, 0.94, 1], repeat: Infinity } : undefined}
      />
    </>
  );
  return (
    <svg
      viewBox="0 0 120 120"
      className="h-28 w-28 max-w-full"
      role="img"
      aria-label={`${role === "student" ? "Student" : "Teacher"} illustrated avatar`}
    >
      <circle cx="60" cy="60" r="53" fill="currentColor" opacity=".06" />
      <circle cx="60" cy="48" r="24" fill="#e8b99e" />
      <path d="M36 47c0-19 11-29 25-29 15 0 25 11 24 30-7-9-15-12-25-12-8 0-15 4-24 11Z" fill="#2d2945" />
      <path d="M20 112c3-25 17-37 40-37s37 12 40 37" fill={accent} />
      {eyes}
      <path d="M53 62q7 5 14 0" fill="none" stroke="#a75b50" strokeWidth="2" strokeLinecap="round" />
      <circle cx="60" cy="60" r="53" fill="none" stroke={accent} strokeWidth="2" opacity=".45" />
    </svg>
  );
}

export default function RoleAvatar({
  role,
  name,
  message,
}: {
  role: AvatarRole;
  name: string;
  /** Optional contextual message shown in a small speech bubble. */
  message?: string;
}) {
  const reducedMotion = useReducedMotion();
  const title = role === "student" ? "Student" : "Faculty";
  return (
    <motion.div
      initial={reducedMotion ? false : { opacity: 0, scale: 0.92, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      whileHover={reducedMotion ? undefined : { scale: 1.035 }}
      transition={{ duration: reducedMotion ? 0 : 0.55, ease: "easeOut" }}
      className="flex w-36 max-w-full shrink-0 flex-col items-center gap-1.5"
    >
      <div className="relative">
        <div
          className="relative grid h-32 w-32 max-w-full place-items-center overflow-hidden rounded-full border border-light-outline-subtle bg-light-surface-subtle shadow-inner"
          aria-label={`${title} avatar for ${name}`}
        >
          <FlatAvatar role={role} animate={!reducedMotion} />
        </div>
      </div>

      {/* Contextual speech bubble — appears only when a message is supplied. */}
      <AnimatePresence>
        {message && (
          <motion.div
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.94 }}
            transition={{ duration: reducedMotion ? 0 : 0.25, delay: reducedMotion ? 0 : 0.4 }}
            className="w-full rounded-md border border-light-outline-subtle bg-light-surface px-3 py-2 text-center shadow-sm"
          >
            <p className="font-body text-body-sm text-light-on-surface-muted">{message}</p>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
