# VERITAS — Deployment Readiness Report (Phase 1)

Target architecture: **Vercel** (frontend) · **Render** (FastAPI backend) · **MongoDB Atlas**
(database) · **OnlineCompiler.io** (code execution) · **Ollama on your PC via Cloudflare Tunnel**
(primary AI) · **Groq** (fallback 1) · **OpenRouter** (fallback 2) · **GitHub** (source).

Status legend: **READY** · **PARTIAL** (config only) · **BLOCKER** (code/work required)

---

## 1. Repository inventory

| Item | Finding |
|---|---|
| Type | Monorepo, 4 workspaces: `apps/web`, `apps/api`, `packages/prompts`, `eval` |
| Frontend | Next.js `^15.1.3` (App Router, client-rendered), React `^19`, TypeScript `5.7` (`strict`), Tailwind `3.4` |
| Backend | FastAPI `>=0.115.6`, Uvicorn, Pydantic v2 + pydantic-settings, Python target **3.11** (`python:3.11-slim`) |
| Database | MongoDB via **motor** / pymongo, database name `veritas`, indexes created on startup (`ensure_indexes`) |
| Auth | JWT bearer, `SECRET_KEY`, `ACCESS_TOKEN_EXPIRE_MINUTES=1440`, roles student/faculty/admin |
| Shared prompts | `packages/prompts/*/v1.json`, loaded at runtime from `PROMPTS_DIR` |
| Evaluation | `eval/` (benchmark harness, sample programs) |
| Containerisation | `docker-compose.yml` (mongo + api + web), `apps/api/Dockerfile`, `apps/web/Dockerfile`, `.dockerignore` ×2 |
| Deployment manifests | **none** — no `render.yaml`, no `Procfile`, no `vercel.json` |
| Git | `main` → `https://github.com/TAN1920-1/VERITAS.git`, clean tree, up to date with `origin/main` |

### Role of each env var group

| Group | Keys | Where used |
|---|---|---|
| Mongo | `MONGODB_URI`, `MONGODB_DB_NAME` | `app/core/database.py` |
| API / CORS | `API_HOST`, `API_PORT`, `CORS_ORIGINS` (comma-separated) | `app/main.py` CORSMiddleware |
| Frontend | `NEXT_PUBLIC_API_URL` | `apps/web/lib/api.ts` |
| Auth | `SECRET_KEY`, `ACCESS_TOKEN_EXPIRE_MINUTES`, `ACTIVATION_TOKEN_EXPIRE_HOURS`, `PASSWORD_MIN_LENGTH` | `app/core/security.py` |
| Bootstrap | `SEED_DEFAULT_ADMIN`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `FACULTY_INVITE_TOKEN`, `DEMO_SEED_ENABLED` | `app/services/auth_service.py` |
| Primary AI | `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_BASE_URL`, `LLM_TIMEOUT_SECONDS` | provider registry |
| Secondary AI | `LLM_SECONDARY_PROVIDER`, `LLM_SECONDARY_API_KEY`, `LLM_SECONDARY_MODEL`, `LLM_SECONDARY_BASE_URL` | provider registry |
| Local AI | `LLM_LOCAL_ENABLED`, `LLM_LOCAL_BASE_URL`, `LLM_LOCAL_MODEL`, `LLM_LOCAL_API_KEY`, `LLM_LOCAL_TIMEOUT_SECONDS`, `LLM_LOCAL_MAX_CONCURRENCY`, `LLM_LOCAL_CLOUD_FALLBACK_ENABLED` | provider registry |
| Routing | `LLM_DEPLOYMENT_MODE`, `LLM_TASK_ROUTES_JSON`, `LLM_MAX_CONCURRENCY`, `LLM_CIRCUIT_BREAKER_SECONDS`, `LLM_MAX_RETRIES`, `LLM_HEALTH_CACHE_TTL_SECONDS` | `services/task_router.py` |
| Privacy | `LLM_CLOUD_STUDENT_DATA_ALLOWED`, `LLM_CLOUD_CONSENT_REQUIRED` | `services/task_router.py` |
| Sandbox | `SANDBOX_DOCKER_IMAGE`, `SANDBOX_TIMEOUT_SECONDS`, `SANDBOX_MEMORY_LIMIT`, `SANDBOX_CPU_QUOTA`, `SANDBOX_PIDS_LIMIT`, `SANDBOX_MAX_OUTPUT_BYTES` | `services/sandbox_runner.py` |

---

## 2. AI provider architecture (as actually implemented)

Three configurable slots exist, resolved by `ProviderRegistry.build_named()`
(`apps/api/app/services/providers/registry.py`):

| Slot | Keys | Notes |
|---|---|---|
| `primary` | `LLM_*` | any of `openai` / `groq` / `openrouter` / `gemini` / `ollama` |
| `secondary` | `LLM_SECONDARY_*` | used only as controlled failover |
| `local` | `LLM_LOCAL_*` | Ollama adapter, keyless on localhost, concurrency-bounded |

`TaskRouter` (`services/task_router.py`) then picks **one ordered list** per task; it never
fans out to multiple models in parallel. Per-request it skips providers that are unconfigured,
in circuit-breaker cooldown, or blocked by privacy policy, and logs the reason
(`RouteDecision.reason`).

**Deterministic AST + rule-based engine always runs first and needs no provider at all**, so the
viva/analysis/evidence workflow survives total AI outage. This is the platform's core guarantee.

---

## 3. Per-target readiness

### 3.1 Vercel — frontend — **READY**

- Root directory to configure: **`apps/web`**.
- Build `next build` / output `.next` — verified locally: **exit 0, 37 routes, shared JS 103 kB**.
- No `vercel.json` required. No localhost dependency other than the fallback default at
  `apps/web/lib/api.ts:40` (`|| "http://localhost:8000"`) — overridden by `NEXT_PUBLIC_API_URL`.
- The app is fully client-rendered with the token in `localStorage`, so browser → Render is
  direct; **the Render CORS list must include the Vercel domain**.
- No secrets belong in any `NEXT_PUBLIC_*` variable. Only `NEXT_PUBLIC_API_URL` is needed.

### 3.2 Render — backend — **PARTIAL / BLOCKER**

| # | Item | Status |
|---|---|---|
| 1 | `requirements.txt` resolves (fastapi, uvicorn, motor, pymongo, httpx, python-multipart, docker, pytest, mongomock-motor) | READY |
| 2 | Atlas `mongodb+srv://` support — `dnspython` is pulled in by `pymongo` (verified `2.9.2`, `Required-by: pymongo`) | READY |
| 3 | Start command ignores Render's `$PORT` — `apps/api/Dockerfile` hardcodes `--port 8000` | **FIX** |
| 4 | No `render.yaml` / health-check declaration | **ADD** |
| 5 | `ROOT_DIR` resolution needs `/app/packages` + `/app/eval` — satisfied by the existing Dockerfile `COPY` lines | READY (Docker only) |
| 6 | **Docker sandbox is unavailable on Render** (no daemon, no `/var/run/docker.sock`) | **BLOCKER** |
| 7 | Secrets must move from `.env` to Render dashboard env vars | CONFIG |
| 8 | Free tier spins down after ~15 min idle → cold starts; disk is ephemeral (app stores nothing on disk) | NOTE |

**Blocker detail (item 6).** Code execution calls `docker.from_env()` in three places:

- `apps/api/app/services/sandbox_runner.py:89` (Python `test_code` harness)
- `apps/api/app/services/languages/runner.py:90` (C/C++/Java/JS/TS/C#/Go/PHP/Kotlin/SQL)
- `apps/api/app/services/languages/registry.py:443` (runtime availability probe)

Consequences on Render: `GET /coding/languages` returns `[]`, and `/coding/run`,
`/coding/sql/run`, and every practical-code run return `infrastructure_error`. The Practice
module and the editor **Run** button are non-functional. `GET /health` also reports
`"docker_sandbox": "unavailable"`.

Note: the availability probe is `lru_cache`d for the process lifetime, so a runtime only becomes
visible after an API restart.

### 3.3 MongoDB Atlas — **READY (config only)**

- Free M0 works; set `MONGODB_URI` (SRV form) and keep `MONGODB_DB_NAME=veritas` — this matches
  the configured default, so no code change is needed.
- Indexes and the bootstrap admin are created automatically on first startup.
- **Network access:** Render's free/basic instances have **no static outbound IP**, so Atlas must
  allow `0.0.0.0/0` (accepting the exposure) or you must pay for static egress. This is a real
  trade-off, not a code issue.
- Credentials stay backend-side; the frontend never connects to Mongo.

### 3.4 Ollama via Cloudflare Tunnel — **PARTIAL / code change required**

What already works: `OllamaProvider` normalises any base URL to `…/v1`, is keyless on localhost,
supports `disable_thinking` (important on CPU), is concurrency-bounded, and `health_check()`
verifies the configured model is actually present.

Two hard constraints in `apps/api/app/services/providers/ollama.py:63-72`:

```python
local_hosts = {"localhost", "127.0.0.1", "::1", "host.docker.internal"}
return parsed.hostname in local_hosts or (
    parsed.scheme == "https" and bool(self.api_key.strip())
)
```

1. A tunnel hostname is **not** in `local_hosts`, so it must be `https://` **and**
   `LLM_LOCAL_API_KEY` must be non-empty.
2. Cloudflare Access service tokens authenticate with the `CF-Access-Client-Id` /
   `CF-Access-Client-Secret` **headers**, not `Authorization: Bearer`. `OllamaProvider` currently
   has **no `extra_headers` support** (only the OpenRouter path has it).
   ⇒ **A minimal, additive code change is required** to send those headers.

**Tunnel type matters.** A *Quick Tunnel* (`*.trycloudflare.com`) needs no domain but issues a new
random hostname on every restart, cannot carry Access policies, and would leave Ollama
reachable without authentication — this violates the stated security requirement. A **named
tunnel on a domain in your Cloudflare account** is the correct choice; the Free plan supports
named tunnels and Access for up to 50 users.

**Additional design conflict.** `task_router.py:115` discards the local provider for any task
classified `complex`:

```python
if complexity == "complex" and not self._is_cloud(provider):
    continue
```

So today Ollama only ever serves *simple* tasks (`viva_generation`, `viva_followup`,
`concept_extraction`, `clarification`), while complex tasks go straight to cloud. "Ollama as
primary for everything" is **not** the current behaviour and would need an explicit decision.

### 3.5 Groq + OpenRouter — **READY (already wired)**

- Groq adapter: OpenAI-compatible, `https://api.groq.com/openai/v1`, default `openai/gpt-oss-20b`.
- OpenRouter adapter: OpenAI-compatible, `https://openrouter.ai/api/v1`, default
  `z-ai/glm-5.3:free`, sends `HTTP-Referer` + `X-Title` from `OPENROUTER_*`.
- Both are `require_https=True`; both classify 429/5xx/timeout/malformed responses and drive the
  circuit breaker.
- **Privacy gate:** `LLM_CLOUD_STUDENT_DATA_ALLOWED=false` and `LLM_CLOUD_CONSENT_REQUIRED=true`
  by default, so **student code and answers are never sent to Groq/OpenRouter** unless you
  explicitly allow it. Without flipping this, the "fallback" providers will not fire on real
  submissions — this is intentional by design and is a deployment decision.
- A live `applications/?` note: the local `.env` currently contains a *duplicated* provider block —
  lines 15–30 configure Ollama as primary, then lines 46–54 override with Groq. Last value wins,
  so the effective primary is Groq. This must be cleaned up for production clarity.

### 3.6 OnlineCompiler.io — **NOT INTEGRATED (largest gap)**

A case-insensitive repository-wide search for `onlinecompiler`, `judge0`, `rapidapi`,
`onecompiler`, `piston`, `jobe`, `codechef`, `hackerearth` returns **zero matches**. There is no
client, no endpoint, no key, and no request/response mapping anywhere in the codebase.

Per your own instruction ("Do not assume an API endpoint or unlimited free execution quota
without verification"), I will not invent an endpoint or a quota. To implement Phase 7 I need
from you, outside chat:

1. The provider's **API documentation** (endpoint, auth scheme, request/response schema,
   language identifiers, execution timeout, and whether **multi-test-case batch execution** and
   **custom stdin** are supported).
2. An **API key / plan tier**, and the free-tier quota limits.
3. Confirmation of whether it can run the 11 languages VERITAS advertises
   (python, c, cpp, java, javascript, typescript, csharp, go, php, kotlin, sql).

**Good news — the code has a clean seam.** `SandboxRunner` exposes exactly three methods
(`run`, `run_input`, `run_sql`) behind `app/services/sandbox_runner.py`, and runtime availability
is a single function (`image_available` in `languages/registry.py`). An OnlineCompiler.io backend
can be added as a **new adapter behind the existing interface**, selected by an env flag
(e.g. `CODE_EXECUTION_BACKEND=docker|onlinecompiler`), with **no changes to any router, schema or
frontend component**. That is the minimal-change path.

---

## 4. Local toolchain status (Phase 2 input)

| Software | Status | Notes |
|---|---|---|
| Git | **Installed** — 2.50.1.windows.1 | |
| Node.js | **Installed** — v24.18.0 | ≥ 20 required by Next 15 |
| npm | **Installed** — 11.16.0 | |
| Python | **Installed** — 3.14.6 (`python` and `py`) | backend targets **3.11** in Docker; 3.14 is fine locally |
| pip | **Installed** — 26.2.2 | |
| Virtual env | **Installed** — `apps/api/.venv` (3.14.6) + root `.venv` | `apps/api/.venv` has every dep: fastapi 0.168.4, motor 3.7.1, pymongo 4.20.3, dnspython 2.9.2, docker 7.2.0, uvicorn 0.58.0 |
| Docker CLI | **Installed** — 29.10.1 | |
| Docker daemon | **NOT RUNNING** — `npipe:////./pipe/dockerDesktopLinuxEngine` not found | must start Docker Desktop before local runs; sandbox images unverifiable until then |
| Ollama | **Installed & RUNNING** — 0.40.26, listening on `127.0.0.1:11434` (HTTP 200) | `qwen3:1.7b` (1.4 GB) present |
| **cloudflared** | **NOT INSTALLED** | required for Phase 4 |
| VS Code | CLI not on `PATH` | optional — not required for this deployment |

---

## 5. Blockers and decisions required before Phase 2

| # | Blocker | Impact | Proposed resolution |
|---|---|---|---|
| B1 | No OnlineCompiler.io integration, and no verified API contract | Practical/coding execution cannot work on Render | You supply the API docs + key; I add a `CODE_EXECUTION_BACKEND` adapter behind `SandboxRunner` |
| B2 | Render has no Docker daemon | `docker.from_env()` fails; languages list empty | Resolved by B1 (or keep Docker for local demo only) |
| B3 | Cloudflare Access service-token headers unsupported by `OllamaProvider` | Tunnel-authenticated access impossible as-is | Additive change: `LLM_LOCAL_ACCESS_CLIENT_ID` / `LLM_LOCAL_ACCESS_CLIENT_SECRET` → `extra_headers` |
| B4 | `task_router` excludes the local provider for `complex` tasks | "Ollama primary" is not the current behaviour | Decide: accept current routing, or permit local-first for complex tasks |
| B5 | `LLM_CLOUD_STUDENT_DATA_ALLOWED=false` | Groq/OpenRouter fallbacks never fire on student data | Decide whether to enable hosted processing for the demo |
| B6 | `.env` has duplicate/conflicting provider blocks; `LLM_ENHANCEMENT_ENABLED=false` | Ambiguous effective config; viva wording not AI-enhanced | Clean rewrite of a production env template |
| B7 | `apps/api/Dockerfile` hardcodes `--port 8000` | Render must inject `$PORT` | Use `--port $PORT` (or `dockerCommand` in `render.yaml`) |
| B8 | Atlas network access vs. Render's non-static egress IP | Free tier requires `0.0.0.0/0` | Accept for demo, or pay for static egress |
| B9 | Named Cloudflare Tunnel needs a domain in your Cloudflare account | Quick tunnels are unstable/unauthenticated | Confirm you own a domain (or add one) before Phase 4 |
| B10 | Live Groq/OpenRouter keys sit in plaintext in local `.env` | Not committed (`git log --all -- .env` = empty; `.env` is git-ignored) so GitHub is clean | Recommend rotating both keys; never paste keys in chat |

---

## 6. Proposed phase order (small steps, verify each)

1. **Phase 2** — confirm/patch local toolchain (start Docker Desktop; install `cloudflared`).
2. **Phase 3** — verify Ollama service + `qwen3:1.7b` end-to-end from the backend.
3. **Phase 4** — Cloudflare named tunnel + Access service token (+ B3 code change).
4. **Phase 5** — MongoDB Atlas M0 cluster, user, network access, URI.
5. **Phase 6** — provider ordering + fallback policy (B4, B5, B6).
6. **Phase 7** — code-execution backend decision and adapter (B1, B2).
7. **Phase 8** — Render preparation (`render.yaml`, `$PORT`, CORS, env vars).
8. **Phase 9** — Vercel preparation (root dir, `NEXT_PUBLIC_API_URL`).
9. **Phase 10** — `.env.example` templates for frontend and backend.
10. **Phase 11** — GitHub review, then Vercel + Render deployment (only on your approval).
11. **Phase 12** — end-to-end deployment testing report.

**No repository file has been modified in Phase 1.**
