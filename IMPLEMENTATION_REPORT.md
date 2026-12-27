# VERITAS — Hybrid, Fallback-First Intelligence Engine

**Final Implementation Report (Phase 14)**

Core principle delivered: **VERITAS conducts a complete student viva using only its own Python-AST + rule-based engine — no Gemini, no OpenAI, no Ollama, no internet.** Optional LLM providers improve quality when present, but their absence or failure never interrupts the assessment workflow.

---

## 1. Architecture Implemented

The engine is layered so that intelligence degrades gracefully and never blocks the student:

```
                     ┌─────────────────────────────────────────────┐
  student .py  ──►   │  Phase 2  AST Intelligence Engine            │  deterministic, offline
                     │  (structure, constructs, edge cases, score)  │
                     └───────────────┬─────────────────────────────┘
                                     ▼
                     ┌─────────────────────────────────────────────┐
                     │  Phase 3  Rule-based Question Engine         │  deterministic, offline
                     │  12 categories · 3 difficulties · exactly 5  │
                     │  grounded, deduped, validator-checked        │
                     └───────────────┬─────────────────────────────┘
                                     ▼  baseline saved & shown immediately (Phase 5)
                     ┌─────────────────────────────────────────────┐
                     │  Phase 4  Provider abstraction (optional)    │  gemini | openai-compatible | ollama
                     │  health · timeout · retry · rate-limit ·     │  bounded by 4s ceiling + concurrency guard
                     │  availability cooldown · concurrency guard   │
                     └───────────────┬─────────────────────────────┘
                       enhanced & valid? ── yes ──► replace baseline (Phase 5)
                                        └─ no / slow / error ──► keep rule-based
                                     ▼
                     ┌─────────────────────────────────────────────┐
                     │  Phase 6/7  Follow-up + Evidence evaluation   │  4 layers; AI scores provisional
                     └───────────────┬─────────────────────────────┘
                                     ▼
                     ┌─────────────────────────────────────────────┐
                     │  Phase 8/9  Caching + MongoDB persistence     │  source-hash scoped
                     └─────────────────────────────────────────────┘
```

Key guarantee: the **baseline path is 100% deterministic and offline**. The provider path is an *enhancement overlay* guarded by timeout, retry, availability and concurrency controls.

---

## 2. Files Created or Modified

### Backend — core intelligence (new)
| File | Purpose |
|------|---------|
| [ast_analyzer.py](file:///d:/techfiesta/apps/api/app/services/ast_analyzer.py) | Phase 2 — AST structure/construct/edge-case extraction + structural score |
| [rule_engine.py](file:///d:/techfiesta/apps/api/app/services/rule_engine.py) | Phase 3 — 12-category rule-based question generator + validator + fallbacks |
| [answer_evaluator.py](file:///d:/techfiesta/apps/api/app/services/answer_evaluator.py) | Phase 6/7 — deterministic answer assessment + rule-based follow-up builder |
| [providers/base.py](file:///d:/techfiesta/apps/api/app/services/providers/base.py) | Phase 4 — provider interface (`complete_json`, `health_check`) |
| [providers/gemini.py](file:///d:/techfiesta/apps/api/app/services/providers/gemini.py) | Phase 4 — Gemini provider |
| [providers/openai_compatible.py](file:///d:/techfiesta/apps/api/app/services/providers/openai_compatible.py) | Phase 4 — OpenAI-compatible + Ollama provider, error classification |
| [providers/registry.py](file:///d:/techfiesta/apps/api/app/services/providers/registry.py) | Phase 4/5 — provider build/selection, availability tracking, concurrency guard |

### Backend — integration (new/extended)
| File | Purpose |
|------|---------|
| [llm_service.py](file:///d:/techfiesta/apps/api/app/services/llm_service.py) | Phase 4/5 — `generate_json` (raising) vs `enhance_json` (never raises) |
| [viva_service.py](file:///d:/techfiesta/apps/api/app/services/viva_service.py) | Phase 5/6/7 — fallback-first orchestration, normalization, enhancement |
| [analysis_service.py](file:///d:/techfiesta/apps/api/app/services/analysis_service.py) | AST-first analysis with optional concept enhancement |
| [evidence_service.py](file:///d:/techfiesta/apps/api/app/services/evidence_service.py) | Phase 7 — evidence report generation (returns `(report, source)`) |
| [routers/viva.py](file:///d:/techfiesta/apps/api/app/routers/viva.py) | source-hash session reuse, persists category + generation metadata |
| [auth_service.py](file:///d:/techfiesta/apps/api/app/services/auth_service.py) | Phase 9 — added `viva_sessions.source_hash` + composite question index |
| [core/config.py](file:///d:/techfiesta/apps/api/app/core/config.py) | Phase 4/5 — enhancement timeout, retries, concurrency, cooldown settings |
| [schemas/analysis.py](file:///d:/techfiesta/apps/api/app/schemas/analysis.py), [schemas/viva.py](file:///d:/techfiesta/apps/api/app/schemas/viva.py), [schemas/evidence.py](file:///d:/techfiesta/apps/api/app/schemas/evidence.py) | optional fields: `category`, `generation_metadata`, `evaluation_source`, `confidence` |

### Frontend (Phase 10)
| File | Purpose |
|------|---------|
| [types.ts](file:///d:/techfiesta/apps/web/lib/types.ts) | shared types for category / source / confidence |
| [viva/page.tsx](file:///d:/techfiesta/apps/web/app/submissions/[id]/viva/page.tsx) | category + difficulty badges, friendly intelligence status, staged progress, offline reassurance |
| [evidence/page.tsx](file:///d:/techfiesta/apps/web/app/submissions/[id]/evidence/page.tsx) | evaluation source + confidence per criterion, engine badge |

### Tests & tooling (Phase 12/13)
| File | Purpose |
|------|---------|
| [test_rule_engine.py](file:///d:/techfiesta/apps/api/tests/test_rule_engine.py) | exactly-5 / grounded / deterministic guarantees |
| [test_providers.py](file:///d:/techfiesta/apps/api/tests/test_providers.py) | provider abstraction, classification, retry, availability, concurrency |
| [test_offline_viva.py](file:///d:/techfiesta/apps/api/tests/test_offline_viva.py) | full offline viva, follow-up, resume/invalidate, provider-failure E2E |
| [benchmark_intelligence.py](file:///d:/techfiesta/apps/api/scripts/benchmark_intelligence.py) | Phase 13 benchmark harness |

---

## 3. AST Functionality (Phase 2)

- Extracts functions + parameters, return statements, classes, methods, imports, globals/locals.
- Detects constructs: `for`/`while` loops, conditionals, nested conditions, recursion, `try/except`, list/dict ops, comprehensions, call graph.
- Code understanding: identifies important sections, function relationships, control flow, likely edge cases, and a structural complexity score.
- Validation: handles invalid syntax, empty files, unsupported types, oversized files, parse failures — **student code is never executed**.
- Output carries **real names + line ranges + constructs**, persisted and keyed to the submission's source version.

## 4. Rule-Engine Functionality (Phase 3)

- **12 categories:** function, algorithm, variable, loop, conditional, edge-case, recursion, complexity, debugging, modification, output, design.
- **3 difficulties:** `foundational`, `intermediate`, `advanced`. Mapped onto the 5 canonical `question_type` values already stored/rendered.
- **Exactly 5 primary questions**, always grounded in real submitted code (references actual identifiers/lines), deduplicated via Jaccard similarity (threshold 0.75), spread across categories, and balanced by a difficulty quota.
- `validate_generated_questions` rejects questions referencing absent identifiers/constructs; failures are replaced by alternate templates; `_fallback_candidates` guarantees **exactly 5 valid questions even for empty/minimal ASTs**.

## 5. LLM Provider Integrations (Phase 4)

- Pluggable providers behind one interface: **Gemini**, **OpenAI-compatible**, **Ollama** (served by the OpenAI-compatible provider).
- Ollama defaults: `LLM_MODEL=qwen3:1.7b`, `LLM_BASE_URL=http://host.docker.internal:11434/v1` (correct host reachability from inside Docker — not `localhost`).
- Health check, request timeouts, retry limit + backoff, rate-limit (429) detection, structured response validation, and provider availability tracking with a cooldown (`LLM_HEALTH_COOLDOWN_SECONDS=60`).
- Controlled concurrency via a loop-aware guard (`LLM_MAX_CONCURRENCY=1`) — no simultaneous heavy local inference by default.
- Provider selection is single-active (`LLM_PROVIDER`); keys are never sent to the frontend.

## 6. Fallback Behavior (Phase 5)

Workflow: analyze → generate 5 baseline rule questions → **save & serve immediately** → optional enhancement within a **4 s** ceiling → validate → replace baseline **only if valid**.

Falls back to rule-based on: HTTP 429, HTTP 500, unavailable, timeout, malformed JSON, irrelevant questions, or fewer than 5 questions. `LLMService.enhance_json` never raises — any failure returns `None` and the baseline is kept. **The viva is never blocked by optional AI.**

## 7. Database Changes (Phase 9)

- Persists: AST analysis, extracted structures, questions (with category + difficulty), viva sessions, student answers, follow-up history, evaluation evidence, suggested scores, provider metadata, and generation/evaluation status.
- New indexes: `viva_sessions.source_hash` and composite `questions(submission_id, category)`.
- Existing collections/records preserved; data survives container restarts (named Mongo volume).

## 8. API Changes

- `POST /viva/start` — reuses an existing session when `source_hash` matches; invalidates + regenerates when source changed; persists `category` + `generation_metadata`.
- `POST /viva/answer` — async evidence-based evaluation; at most **one** follow-up per weak answer.
- All responses structured; provider diagnostics mapped to clean status codes (timeout→504, rate-limit→429, auth/server/network/malformed→502, not-configured/unavailable→503) — raw provider errors never surface to students.

## 9. Actual Test Results

Executed in `apps/api` with the project virtualenv:

```
$ .\.venv\Scripts\python.exe -m pytest -q
65 passed, 1 skipped in 17.02s
```

Coverage added for the spec's Phase 12 matrix: AST (functions/classes/loops/conditions/recursion/invalid/empty), rule-engine (exactly 5 / grounded / unique / categories / difficulty / fallback), providers (available/unavailable/quota/invalid key/timeout/malformed/invalid questions), viva (start/answer/follow-up/next/complete/resume/persist), evaluation (evidence/rubric/score/faculty override/approval), and offline end-to-end.

Frontend type-check:

```
$ npx tsc --noEmit -p tsconfig.json
tsc exit: 0
```

> The `1 skipped` case is an environment-gated test (Docker sandbox) unrelated to the offline viva path.

## 10. Performance Benchmarks (Phase 13)

```
$ .\.venv\Scripts\python.exe -m scripts.benchmark_intelligence
VERITAS Intelligence Engine — offline benchmarks
source: dijkstra_router.py (19 lines), iterations=50
----------------------------------------------------------------
ast_analysis         avg=  1.525ms  p95=  2.345ms  max=  4.177ms  target<500ms   PASS
rule_generation      avg=  0.363ms  p95=  0.490ms  max=  0.841ms  target<500ms   PASS
baseline_pipeline    avg=  2.020ms  p95=  2.861ms  max=  3.625ms  target<1000ms  PASS
----------------------------------------------------------------
optional enhancement ceiling: 4.0s
RESULT: ALL TARGETS MET
```

All documented targets met with wide margin (AST and rule generation are sub-millisecond on average; baseline availability ~2 ms vs. the 1 s target; enhancement hard-capped at 4 s, within the 5 s requirement).

## 11. Remaining Limitations

- **Provider-path tests are mocked.** The offline/baseline path is exercised end-to-end against a real in-process app; the live Ollama/Gemini network path is tested via injected fakes, not a running model server.
- **Playwright E2E not executed here.** The full browser-driven 15-step faculty→student→faculty workflow requires a live frontend + Mongo + browser; this report's verification is backend/API + type-level.
- **Benchmarks use one representative submission** (19-line Dijkstra). Numbers will vary with file size; the engine is linear-ish in constructs.
- **Docker sandbox test skipped** in this environment (no Docker available to the test runner).
- **Enhancement is best-effort by design**; there is no retry-until-success for a flaky provider.

## 12. Exact Startup Commands

**Docker (recommended):**
```bash
docker compose up --build
# Frontend: http://localhost:3000   API + docs: http://localhost:8000/docs
```

**Local development — backend (`apps/api`):**
```bash
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

**Local development — frontend (`apps/web`):**
```bash
npm install
npm run dev
```

**Tests & benchmark:**
```bash
cd apps/api
pytest -v
.\.venv\Scripts\python.exe -m scripts.benchmark_intelligence
```

**Optional provider configuration (`.env`)** — all optional; omit for fully offline operation:
```env
LLM_PROVIDER=ollama
LLM_BASE_URL=http://host.docker.internal:11434/v1
LLM_MODEL=qwen3:1.7b
```
With no key and no reachable provider, VERITAS runs entirely on AST + rule-based intelligence.

---

## Final Acceptance

VERITAS completes a full student viva — code upload → AST analysis → exactly 5 grounded rule-based questions → answering → single follow-up on weak answers → evidence-based evaluation — **with no Gemini/OpenAI/Ollama and no internet.** This was verified by the executed offline test suite (`65 passed, 1 skipped`). Optional providers enhance quality when available and are silently bypassed otherwise.

---

## Change Log

> Newest entries at the top. `README.md` is the single authoritative project README; this file is the detailed per-task history.

### 2026-12-27 — Proctoring: mark penalty, warning count, and suspension at 5

**Requested:** when a student switches tabs, deduct marks (5 per violation), show a warning count,
and after 5 warnings suspend the submission.

**Backend**
- `apps/api/app/core/config.py` — new `PROCTORING_MARK_PENALTY = 5` and
  `PROCTORING_SUSPENSION_THRESHOLD = 5`.
- `apps/api/app/services/evidence_service.py` — new `compute_provisional_mark(rubric_results,
  weight_by_name, violation_count)`: a provisional 0–100 mark = `Σ(weight × status_factor)`
  (Supported 1.0 / Partial 0.6 / Needs review 0.2) minus `5 × violations`, floored at 0. (There is no
  numeric mark stored anywhere else, hence "provisional".)
- `apps/api/app/utils/access.py` — `is_submission_suspended()` and `ensure_not_suspended()` (raises
  `403 SUBMISSION_SUSPENDED`).
- `apps/api/app/routers/submissions.py` — `SubmissionResponse.proctoring_suspended`; the proctoring
  endpoint's `ProctoringStatusResponse` now returns `suspended`.
- `apps/api/app/routers/evidence.py` + `schemas/evidence.py` — `EvidenceReportResponse` gains
  `proctoring_suspended`, `provisional_mark`, `proctoring_penalty`; the mark is computed from the
  assessment's rubric weights.
- `apps/api/app/routers/viva.py` / `practical.py` — `submit_viva_answer` and `run_practical_code`
  now call `ensure_not_suspended(sub)` so a suspended submission cannot continue.

**Frontend**
- `apps/web/components/proctoring-guard.tsx` — `PROCTORING_SUSPENSION_THRESHOLD` (5); new
  `initialViolationCount` option (seeds the counter so a reload keeps the count and stays
  suspended); `suspended` in the hook state; a non-dismissible **Submission Suspended** overlay;
  `ProctoringNotice` now shows a live `Warnings: N/5` counter.
- `apps/web/app/submissions/[id]/viva/page.tsx` and `practical/page.tsx` — seed the guard from
  `submission.proctoring_violation_count`, track the count, and show it.
- `apps/web/app/student/submit/page.tsx` — notice shows the live count.
- `apps/web/app/submissions/[id]/evidence/page.tsx` — new **Provisional Mark** card (mark, penalty,
  suspension badge) and a suspension note on the proctoring card.
- `apps/web/lib/types.ts` / `api.ts` — new fields/types.

**Verification:** `npx tsc --noEmit` → exit 0; `python -m py_compile` on all changed API modules →
exit 0; `docker compose up --build -d api web`.

### 2026-12-27 — Proctoring: no fullscreen gate on the submission form

**Symptom:** Going to "new submission" showed the blocking **"Fullscreen Required"** overlay, which
stopped the student from selecting a file.

**Root cause:** `enforceFullscreen` was set on the submission form, and the OS file picker takes the
window out of fullscreen, so the gate reappeared after (and around) file selection — impractical for
a form whose entire purpose is uploading a file.

**Fix:** removed `enforceFullscreen` from `apps/web/app/student/submit/page.tsx`. The submission form
now uses **tab-switch detection only** (with the existing `suppressRef` file-picker exemption).
Fullscreen remains enforced on the AI Viva and Practical surfaces.

**Verification:** `npx tsc --noEmit -p tsconfig.json` → exit 0; `docker compose up --build -d web`.

### 2026-12-27 — Fix: file upload falsely flagged as a proctoring violation

**Symptom:** On the submission form, opening the OS file picker to choose a `.py` file showed the
"Focus Lost" warning.

**Root cause:** the native file dialog steals window focus, so the guard's `window.blur` listener
registered a violation even though the student never left the task.

**Fix**
- `apps/web/components/proctoring-guard.tsx` — new optional `suppressRef?: { current: boolean }`
  option. `registerViolation` returns early while it is `true`.
- `apps/web/app/student/submit/page.tsx` — a `pickerSuppressRef` is set to `true` on the file
  input's `onClick` (just before the dialog opens) and cleared on the input's `onChange` and on the
  window `focus` event (fired when the dialog closes). The ref is passed to `ProctoringGuard`.
- Real tab switches (`visibilitychange`) remain detected; only the benign picker blur is ignored.

**Verification:** `npx tsc --noEmit -p tsconfig.json` → exit 0; `docker compose up --build -d web`.

### 2026-12-27 — Proctoring: fullscreen lock added

**Requested:** strengthen proctoring beyond warn+log — the student chose "Add fullscreen lock".

**What changed**
- `apps/web/components/proctoring-guard.tsx` — new `enforceFullscreen` option on
  `useProctoringGuard` / `ProctoringGuard`. When enabled and the surface is active:
  - fullscreen is requested on activation (best-effort — browsers need a user gesture);
  - if the request is blocked, a blocking **"Fullscreen Required"** overlay prompts the student to
    enter via a button (a real user gesture, so it succeeds);
  - a `fullscreenchange` / `webkitfullscreenchange` listener flags `fullscreen_exit` as a violation
    **only after** a successful entry (so a blocked first request is not miscounted);
  - leaving the surface (`active` → false) resets the engaged state;
  - `fullscreenApiAvailable()` guards against browsers without the API (e.g. iPhone Safari) — the
    gate is skipped rather than dead-ending the student;
  - WebKit-prefixed (`webkit*`) fallbacks for older Safari.
- `apps/web/app/submissions/[id]/viva/page.tsx`, `apps/web/app/submissions/[id]/practical/page.tsx`,
  `apps/web/app/student/submit/page.tsx` — pass `enforceFullscreen` to the guard.

**Verification:** `npx tsc --noEmit -p tsconfig.json` → exit 0; `docker compose up --build -d web`
rebuilt and restarted the `web` container.

**Docs:** README section 8 updated with the fullscreen-lock behaviour and the frontend rebuild note.

### 2026-12-27 — Fix: proctoring warning never appeared (stale web image)

**Symptom:** Switching tabs on the Submission, AI Viva and Practical screens produced no warning
overlay.

**Root cause:** the `web` container runs a *baked* production build (`npm run build` + `npm start`,
with no source volume mount — see [apps/web/Dockerfile](file:///d:/techfiesta/apps/web/Dockerfile)).
The proctoring code was present in the source tree but absent from the running image; verified with
`grep -rl 'Focus Lost During' /app/.next` returning 0 inside the container.

**Fix:** rebuilt the image with `docker compose up --build -d web`. Post-rebuild verification:
- `grep -rl 'Focus Lost During' /app/.next` → 8 matches in the container.
- `GET /openapi.json` → `/submissions/{submission_id}/proctoring` route present.
- `docker ps` → `veritas-mongodb` (healthy), `veritas-api`, `veritas-web` all up.

**Note for future changes:** any edit under `apps/web/` requires
`docker compose up --build -d web` to take effect (the source is compiled into the image, not
mounted). A hard browser refresh (`Ctrl+Shift+R`) is also needed to drop cached JS chunks.

### 2026-12-27 — Proctoring: detect, warn and log window/tab switching

**Feature requested:** A student must not be able to change the window (switch tabs/apps) while
coding and during the AI Viva round, to deter cheating.

**Approach (agreed with the user):** *detect → warn → log → flag*, applied to the Submit, AI Viva
and Practical surfaces, with violations persisted on the submission so faculty can see them.
A browser cannot truly *block* tab/window switching (that needs kiosk mode / a fullscreen or
Electron wrapper), so the guard records rather than hard-locks.

**Backend:**
- [schemas/submission.py](file:///d:/techfiesta/apps/api/app/schemas/submission.py) — added
  `ProctoringEventInput`, `ProctoringStatusResponse`, and `proctoring_violation_count` /
  `proctoring_flagged` on `SubmissionResponse`.
- [routers/submissions.py](file:///d:/techfiesta/apps/api/app/routers/submissions.py) — new
  `POST /submissions/{submission_id}/proctoring` (server-stamped event, `$inc` count, `$push`
  event); `POST /submissions` now accepts a `proctoring_violation_count` form field so the
  Submit page's pre-existing violations are carried onto the new submission; `_enrich_submission`
  exposes the count + flag.
- [core/config.py](file:///d:/techfiesta/apps/api/app/core/config.py) — shared
  `PROCTORING_FLAG_THRESHOLD = 3` (a submission is flagged for faculty review at/above this).
- [schemas/evidence.py](file:///d:/techfiesta/apps/api/app/schemas/evidence.py) /
  [routers/evidence.py](file:///d:/techfiesta/apps/api/app/routers/evidence.py) — the Evidence
  Report now carries `proctoring_violation_count`, `proctoring_flagged` and a timestamped
  `proctoring_events` list (last 20).

**Frontend:**
- [components/proctoring-guard.tsx](file:///d:/techfiesta/apps/web/components/proctoring-guard.tsx)
  (new) — `useProctoringGuard` hook + `ProctoringGuard` overlay + `ProctoringNotice` line.
  Listens for `document.visibilitychange` (tab switch) and window `blur` (window/app switch),
  de-duplicated by a 1.2 s cooldown so a single switch counts once; posts each violation to the
  backend (fire-and-forget) and shows a blocking acknowledgement overlay.
- Wired into [viva/page.tsx](file:///d:/techfiesta/apps/web/app/submissions/[id]/viva/page.tsx)
  (active only while a session is `in_progress`),
  [practical/page.tsx](file:///d:/techfiesta/apps/web/app/submissions/[id]/practical/page.tsx)
  (active once a task exists), and
  [student/submit/page.tsx](file:///d:/techfiesta/apps/web/app/student/submit/page.tsx)
  (accumulates locally, sends the count with the submission).
- [evidence/page.tsx](file:///d:/techfiesta/apps/web/app/submissions/[id]/evidence/page.tsx) —
  warning banner with the violation count and a timestamped list.
- [lib/api.ts](file:///d:/techfiesta/apps/web/lib/api.ts) / [lib/types.ts](file:///d:/techfiesta/apps/web/lib/types.ts)
  — `recordProctoring()` client + proctoring types.

**Verification:**
- `python -m py_compile` on all changed backend files — OK; OpenAPI confirms
  `/submissions/{submission_id}/proctoring` is registered.
- `pytest -q` — **67 passed, 1 skipped**.
- `npx tsc --noEmit -p tsconfig.json` — exit 0.

**Docs:** Added README section 8 "Proctoring & anti-cheating" and the new endpoint to the API
overview; renumbered the following sections.

### 2026-12-26 — Evidence report now produces criterion-specific evidence

**Problem reported:** In the Evidence-Based Rubric Report, every rubric criterion card showed
the *same* Code Evidence (the whole file's function list) and the *same* Viva Evidence
(overall `5/6` ratio), so different criteria looked identical.

**Root cause:** `_baseline_evidence` in
[evidence_service.py](file:///d:/techfiesta/apps/api/app/services/evidence_service.py) injected
*global* AST + viva signals into every criterion, and `_classify_criterion` misrouted
"Algorithmic Logic & Correctness" to the `complexity` branch because `"algorithmic"` contains
the substring `"algorithm"`.

**Fix:**
- Reworked `_classify_criterion` so the four profiles map correctly
  (`logic` / `complexity` / `clarity` / `practical`); broad stems like `"algorithm"` are no
  longer complexity signals and `"data"`/`"structure"` are matched as the phrase `"data structure"`.
- Each criterion now builds **criterion-specific** evidence:
  - *Code Evidence* — control-flow facts (logic), complexity indicators (complexity),
    structure/naming (clarity), modification candidates (practical).
  - *Viva Evidence* — restricted to the viva question types relevant to that criterion via
    `_VIVA_TYPES_BY_KIND` (e.g. `complexity_tradeoff`/`design_choice` → complexity), with a
    fallback to the overall ratio when no criterion-specific questions exist.
  - *Practical Evidence* — still only populated for the practical criterion.
- Per-criterion `ratio` now drives `status` and `confidence`, so cards no longer share a single
  score/status.

**Verification:**
- `python -m py_compile app/services/evidence_service.py` — OK.
- `pytest -q` — **67 passed, 1 skipped** (was 65 passed before; re-ran full suite).
- Manual probe with a BST submission + 6 typed viva answers produced distinct output per
  criterion, e.g. `logic → Partial (0.70)` (code: control-flow facts; viva: `4/4` relevant),
  `complexity → Partial (0.52)` (code: structural score/nesting; viva: `1/2` relevant),
  `practical → Needs review (0.45)`.

**Docs:** Rewrote [README.md](file:///d:/techfiesta/README.md) into a single comprehensive
project README (architecture, setup, env vars, evidence model, API overview, testing).
