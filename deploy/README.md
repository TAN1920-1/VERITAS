# VERITAS demo deployment helpers

Everything in this folder exists to connect the **Render-hosted backend** to
**Ollama running on your own Windows PC**, without exposing an unauthenticated
inference API and without paying for anything.

---

## Why a guard proxy is required

The requested command

```
cloudflared tunnel --url http://127.0.0.1:11434
```

publishes `127.0.0.1:11434` — the **unauthenticated** Ollama API — on a random
public `https://<name>.trycloudflare.com` hostname. Cloudflare **Quick Tunnels
cannot carry Cloudflare Access policies**, so that hostname would be usable by
anyone who learns it, with no credentials.

`ollama-guard.py` closes that gap:

```
Render backend ──https──> *.trycloudflare.com ──> 127.0.0.1:11435  (guard)
                                                     │  requires
                                                     │  Authorization: Bearer <secret>
                                                     v
                                                  127.0.0.1:11434  (Ollama, loopback only)
```

* Ollama keeps listening on loopback only — port 11434 is never published.
* The guard binds to loopback only and rejects requests without the bearer secret.
* `cloudflared` makes **outbound-only** connections, so no router port-forwarding
  and no inbound firewall rule is needed.
* The backend already sends `Authorization: Bearer <LLM_LOCAL_API_KEY>` on the
  model probe and on every completion, so **no application code is involved**.

The shared secret is stored in `.env.deploy` as `LLM_LOCAL_API_KEY` and reused on
every run, so the backend and the guard cannot drift apart.

---

## One-time setup

```powershell
# 1. install cloudflared (skip if already present)
winget install --id Cloudflare.cloudflared -e

# 2. make sure Ollama is running and the model is pulled
ollama serve                 # or just launch the Ollama app
ollama pull qwen3:1.7b

# 3. confirm Ollama answers locally
(Invoke-WebRequest http://127.0.0.1:11434/api/tags -UseBasicParsing).StatusCode
```

---

## Start the stack

```powershell
powershell -ExecutionPolicy Bypass -File deploy\start-ollama-stack.ps1
```

The script:

1. verifies Ollama answers on `127.0.0.1:11434` and that the configured model exists;
2. picks a Python interpreter (prefers `apps\api\.venv`);
3. reuses `LLM_LOCAL_API_KEY` from `.env.deploy`, generating and saving one on first run;
4. starts the guard on `127.0.0.1:11435` and waits until it is healthy;
5. proves the guard accepts the bearer token and rejects anonymous calls (401);
6. starts the Quick Tunnel pointed at the **guard** port;
7. waits for the public hostname, then verifies it end to end;
8. prints the exact Render environment variables to paste.

Useful flags:

```powershell
# restart a previously started stack
... start-ollama-stack.ps1 -Restart

# use a different model or port
... start-ollama-stack.ps1 -Model qwen3:4b -GuardPort 11435

# pass a secret explicitly instead of reading .env.deploy
... start-ollama-stack.ps1 -Secret <value>
```

Runtime state and logs live in `%TEMP%\veritas-ollama-tunnel\`
(`state.json`, `guard.err.log`, `cloudflared.err.log`).

---

## Stop the stack

```powershell
powershell -ExecutionPolicy Bypass -File deploy\stop-ollama-stack.ps1
```

Stops the tunnel and the guard. **Ollama is left running.** After stopping, set
`LLM_LOCAL_ENABLED=false` in Render (or redeploy) so requests do not spend time
on a dead endpoint — or just re-run the start script before the demo.

---

## Render environment variables

Paste the block printed by the start script. It is equivalent to:

| Variable | Value |
|---|---|
| `LLM_LOCAL_ENABLED` | `true` |
| `LLM_LOCAL_BASE_URL` | the printed `https://<name>.trycloudflare.com` |
| `LLM_LOCAL_API_KEY` | the shared secret |
| `LLM_LOCAL_MODEL` | `qwen3:1.7b` |
| `LLM_LOCAL_TIMEOUT_SECONDS` | `45` |
| `LLM_LOCAL_MAX_CONCURRENCY` | `1` |
| `LLM_LOCAL_ALLOW_COMPLEX` | `true` |
| `LLM_TASK_ROUTES_JSON` | `local` → `primary` → `secondary` per task |
| `LLM_CLOUD_STUDENT_DATA_ALLOWED` | `true` |
| `LLM_PROVIDER` / `LLM_SECONDARY_PROVIDER` | `groq` / `openrouter` |

`LLM_LOCAL_ENABLED` is the on/off switch for the whole local layer.

---

## Fallback behaviour

Provider order is `local` → `primary` (Groq) → `secondary` (OpenRouter). A
provider is skipped when it is unconfigured, unhealthy, or inside its circuit
breaker window, so:

* **PC asleep / tunnel down / Ollama stopped** — the local health probe fails,
  the guard answers 401/502, or the connection times out; the request moves to
  Groq and then OpenRouter. Deterministic AST and rule-based assessment always
  runs regardless, so no feature hard-fails.
* **Hosted providers failing** — a 429/5xx/timeout marks them unavailable for
  `LLM_CIRCUIT_BREAKER_SECONDS` (45 s) and the next provider is tried.

Two policy switches also gate hosted providers on student work:

* `LLM_CLOUD_STUDENT_DATA_ALLOWED=true` — institution-level allowance (already set).
* `LLM_CLOUD_CONSENT_REQUIRED=true` — each submission must additionally carry
  `cloud_ai_consent: true`. With consent required, a submission that has not
  consented never leaves the machine and falls back to the deterministic engine
  instead. Set this to `false` only if you accept hosted processing without
  per-submission consent.

---

## Surviving a reboot

The Quick Tunnel and the guard do **not** survive a restart.

1. After reboot: start Docker Desktop if you need the code sandbox, then run the
   start script again.
2. The script prints a **new** `trycloudflare.com` hostname.
3. Update `LLM_LOCAL_BASE_URL` in Render and redeploy (or restart the service).

To avoid this dance for the demo, start the script once and leave the PC awake:
disable sleep, and keep Ollama plus the tunnel running. An "always-on" named
tunnel on a Cloudflare-managed domain would give a stable hostname, but that
needs a domain in your Cloudflare account and is out of scope for a free demo.

---

## Troubleshooting

| Symptom | Check |
|---|---|
| `Ollama is not reachable` | `ollama serve`, then `(Invoke-WebRequest http://127.0.0.1:11434/api/tags -UseBasicParsing).StatusCode` |
| `cloudflared was not found` | install it, then open a new terminal so `PATH` refreshes; or pass `-CloudflaredPath` |
| No public URL within 60 s | read `%TEMP%\veritas-ollama-tunnel\cloudflared.err.log` |
| Backend logs `ollama ... auth` | `LLM_LOCAL_API_KEY` in Render ≠ the guard secret in `.env.deploy` |
| Backend logs `ollama ... network` | tunnel URL changed, or the PC/tunnel is down |
| Local provider never selected | the model probe requires the configured model to exist: `ollama list` must show `qwen3:1.7b`; the probe also has a hard 2 s budget, so a cold `ollama` process may need one warm-up request |
| Public URL reachable but 502 | the guard is running but Ollama is not; check `guard.err.log` |

Verify the path by hand at any time:

```powershell
# 1. guard on this machine, with the secret
Invoke-RestMethod http://127.0.0.1:11435/v1/models -Headers @{Authorization="Bearer <secret>"}

# 2. the same call through the public tunnel
Invoke-RestMethod https://<name>.trycloudflare.com/v1/models -Headers @{Authorization="Bearer <secret>"}

# 3. anonymous public access must fail
Invoke-RestMethod https://<name>.trycloudflare.com/v1/models
```

---

## Security notes

* Never bind the guard or Ollama to `0.0.0.0`; the tunnel only needs loopback.
* Never commit `.env.deploy` (it is git-ignored) or tunnel credentials.
* Quick Tunnel hostnames are unauthenticated by design — the guard is the only
  thing protecting Ollama. Treat the URL as semi-secret anyway.
* Anyone with the tunnel URL and the secret can use your GPU/CPU for inference.
  Rotate `LLM_LOCAL_API_KEY` between demos.
* Verified commands expose no data beyond the model list, and a wrong/missing
  token returns `401` with an OpenAI-shaped error so the backend classifies it as
  an auth failure rather than retrying.
