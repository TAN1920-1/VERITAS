#Requires -Version 5.1
<#
.SYNOPSIS
    Starts the VERITAS demo inference stack on this PC: Ollama (already running),
    the authenticated guard proxy, and a Cloudflare Quick Tunnel.

.DESCRIPTION
    Render cannot reach a home PC directly. This script wires up:

        Render backend --https--> *.trycloudflare.com
                                   (cloudflared, outbound-only, no inbound port)
                                        |
                                        v
                          127.0.0.1:11435  <-- ollama-guard.py (bearer required)
                                        |
                                        v
                          127.0.0.1:11434  <-- Ollama (loopback only)

    The tunnel is pointed at the GUARD, not at Ollama. Pointing it directly at
    11434 would publish an unauthenticated inference API, because Cloudflare
    Quick Tunnels cannot carry Access policies.

    The shared secret is reused from .env.deploy (LLM_LOCAL_API_KEY) so the
    backend and the guard always agree. A new one is generated and persisted on
    first run only.

.PARAMETER Model
    Ollama model tag that the backend is configured to use.

.PARAMETER Secret
    Override the shared secret instead of reading/creating one in .env.deploy.

.PARAMETER Restart
    Stop any previously started guard/tunnel from this script before starting.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File deploy\start-ollama-stack.ps1
#>
[CmdletBinding()]
param(
    [int]$OllamaPort = 11434,
    [int]$GuardPort = 11435,
    [string]$Model = "qwen3:1.7b",
    [string]$Secret = "",
    [int]$TunnelWaitSeconds = 60,
    [string]$CloudflaredPath = "",
    [switch]$Restart
)

$ErrorActionPreference = "Stop"

$repoRoot   = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
$guardFile  = Join-Path $repoRoot "deploy\ollama-guard.py"
$envFile    = Join-Path $repoRoot ".env.deploy"
$stateDir   = Join-Path $env:TEMP "veritas-ollama-tunnel"

# --------------------------------------------------------------------------- helpers
function Write-Step { param([string]$Text) Write-Host "`n==> $Text" -ForegroundColor Cyan }
function Write-Ok   { param([string]$Text) Write-Host "    OK   $Text" -ForegroundColor Green }
function Write-Warn { param([string]$Text) Write-Host "    WARN $Text" -ForegroundColor Yellow }
function Write-Bad  { param([string]$Text) Write-Host "    FAIL $Text" -ForegroundColor Red }

function Get-EnvValue {
    param([string]$Path, [string]$Key)
    if (-not (Test-Path $Path)) { return "" }
    foreach ($line in (Get-Content -Path $Path)) {
        if ($line -match ("^\s*" + [regex]::Escape($Key) + "\s*=\s*(.*)$")) {
            $value = $Matches[1].Trim()
            if ($value.StartsWith('"') -and $value.EndsWith('"') -and $value.Length -ge 2) {
                $value = $value.Substring(1, $value.Length - 2)
            }
            # Skip empty values and template placeholders such as "<fill me>";
            # only a real token is treated as a configured secret.
            if ($value -and $value -notmatch '[<>\s]') { return $value }
        }
    }
    return ""
}

function Set-EnvValue {
    param([string]$Path, [string]$Key, [string]$Value)
    $lines = @()
    if (Test-Path $Path) { $lines = @(Get-Content -Path $Path) }
    $replaced = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match ("^\s*" + [regex]::Escape($Key) + "\s*=")) {
            $lines[$i] = "$Key=$Value"
            $replaced = $true
        }
    }
    if (-not $replaced) { $lines += "$Key=$Value" }
    Set-Content -Path $Path -Value $lines -Encoding UTF8
}

function New-Secret {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $rng.Dispose()
    return ([BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
}

function Test-UrlOk {
    param([string]$Url, [int]$TimeoutSeconds = 20)
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        try {
            $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3
            if ($response.StatusCode -eq 200) { return $true }
        } catch { }
        Start-Sleep -Milliseconds 500
    }
    return $false
}

function Resolve-Cloudflared {
    param([string]$Explicit)
    if ($Explicit -and (Test-Path $Explicit)) { return $Explicit }
    $cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $candidates = @(
        (Join-Path $env:ProgramFiles "cloudflared\cloudflared.exe"),
        (Join-Path ${env:ProgramFiles(x86)} "cloudflared\cloudflared.exe"),
        (Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Links\cloudflared.exe"),
        (Join-Path $env:USERPROFILE "cloudflared.exe")
    )
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path $candidate)) { return $candidate }
    }
    return ""
}

# --------------------------------------------------------------------------- 0. state
New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
$stateFile  = Join-Path $stateDir "state.json"
$guardLog   = Join-Path $stateDir "guard.log"
$guardErr   = Join-Path $stateDir "guard.err.log"
$tunnelLog  = Join-Path $stateDir "cloudflared.log"
$tunnelErr  = Join-Path $stateDir "cloudflared.err.log"

if ($Restart -and (Test-Path $stateFile)) {
    Write-Step "Stopping the previous stack"
    & (Join-Path $repoRoot "deploy\stop-ollama-stack.ps1") -Quiet
    Start-Sleep -Seconds 1
}

Write-Host "VERITAS - local Ollama tunnel stack" -ForegroundColor White
Write-Host "repository: $repoRoot"

# --------------------------------------------------------------------------- 1. ollama
Write-Step "1/5  Checking Ollama on 127.0.0.1:$OllamaPort"
$tags = $null
try {
    $tags = Invoke-RestMethod -Uri "http://127.0.0.1:$OllamaPort/api/tags" -TimeoutSec 5
    Write-Ok "Ollama is responding"
} catch {
    Write-Bad "Ollama is not reachable on port $OllamaPort."
    Write-Host "         Start it first:  ollama serve"
    exit 1
}

$installed = @()
if ($tags -and $tags.models) { $installed = @($tags.models | ForEach-Object { $_.name }) }
if ($installed.Count -gt 0) {
    Write-Host "         installed models: $($installed -join ', ')"
} else {
    Write-Warn "Ollama reports no downloaded models."
}
$modelPresent = ($installed | Where-Object { $_ -eq $Model -or $_ -eq "$Model`:latest" }).Count -gt 0
if (-not $modelPresent) {
    Write-Warn "model '$Model' is not in the list above."
    Write-Host "         pull it with:  ollama pull $Model"
    Write-Host "         (the backend health probe requires the configured model to exist)"
} else {
    Write-Ok "model '$Model' is available"
}

# --------------------------------------------------------------------------- 2. python
Write-Step "2/5  Locating a Python interpreter for the guard proxy"
$python = Join-Path $repoRoot "apps\api\.venv\Scripts\python.exe"
if (-not (Test-Path $python)) {
    $pythonCmd = Get-Command python -ErrorAction SilentlyContinue
    if (-not $pythonCmd) {
        Write-Bad "No Python interpreter found."
        exit 1
    }
    $python = $pythonCmd.Source
}
Write-Ok $python
Write-Host "         $(& $python --version 2>&1)"

# --------------------------------------------------------------------------- 3. secret
Write-Step "3/5  Resolving the shared secret"
if (-not $Secret) {
    $Secret = $env:VERITAS_OLLAMA_GUARD_SECRET
}
if (-not $Secret) {
    $Secret = Get-EnvValue -Path $envFile -Key "LLM_LOCAL_API_KEY"
    if ($Secret) { Write-Ok "reused LLM_LOCAL_API_KEY from .env.deploy" }
}
if (-not $Secret) {
    $Secret = New-Secret
    Set-EnvValue -Path $envFile -Key "LLM_LOCAL_API_KEY" -Value $Secret
    Write-Ok "generated a new secret and saved it to .env.deploy as LLM_LOCAL_API_KEY"
}
Write-Host "         secret length: $($Secret.Length) characters (value withheld)"

# --------------------------------------------------------------------------- 4. guard
Write-Step "4/5  Starting the authenticated guard on 127.0.0.1:$GuardPort"
# The secret is handed over through the environment (which the child inherits)
# rather than the command line, so it never appears in the process list.
$env:VERITAS_OLLAMA_GUARD_SECRET = $Secret
$guard = Start-Process -FilePath $python `
    -ArgumentList @($guardFile, "--port", "$GuardPort", "--upstream", "http://127.0.0.1:$OllamaPort") `
    -RedirectStandardOutput $guardLog -RedirectStandardError $guardErr `
    -WindowStyle Hidden -PassThru
Write-Host "         guard PID $($guard.Id); logs: $guardErr"

if (-not (Test-UrlOk -Url "http://127.0.0.1:$GuardPort/guard/health" -TimeoutSeconds 20)) {
    Write-Bad "The guard did not become healthy."
    if (Test-Path $guardErr) { Get-Content -Path $guardErr -Tail 20 | ForEach-Object { "         $_" } }
    exit 1
}
Write-Ok "guard is healthy"

$authHeader = @{ Authorization = "Bearer $Secret" }
try {
    $models = Invoke-RestMethod -Uri "http://127.0.0.1:$GuardPort/v1/models" -Headers $authHeader -TimeoutSec 15
    $ids = @($models.data | ForEach-Object { $_.id })
    Write-Ok "guard forwards authenticated requests (models: $($ids -join ', '))"
} catch {
    Write-Bad "Authenticated request through the guard failed: $($_.Exception.Message)"
    exit 1
}

$blocked = $false
try {
    Invoke-RestMethod -Uri "http://127.0.0.1:$GuardPort/v1/models" -TimeoutSec 10 | Out-Null
} catch {
    $status = $null
    if ($_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }
    if ($status -eq 401) { $blocked = $true }
}
if ($blocked) {
    Write-Ok "unauthenticated requests are rejected with 401"
} else {
    Write-Warn "an unauthenticated request was not rejected - check the guard"
}

# --------------------------------------------------------------------------- 5. tunnel
Write-Step "5/5  Starting the Cloudflare Quick Tunnel"
$cloudflared = Resolve-Cloudflared -Explicit $CloudflaredPath
if (-not $cloudflared) {
    Write-Bad "cloudflared was not found."
    Write-Host "         Install it with:  winget install --id Cloudflare.cloudflared -e"
    exit 1
}
Write-Ok "cloudflared: $cloudflared"

Remove-Item -Path $tunnelLog, $tunnelErr -ErrorAction SilentlyContinue

$tunnel = Start-Process -FilePath $cloudflared `
    -ArgumentList @("tunnel", "--url", "http://127.0.0.1:$GuardPort", "--no-autoupdate") `
    -RedirectStandardOutput $tunnelLog -RedirectStandardError $tunnelErr `
    -WindowStyle Hidden -PassThru
Write-Host "         tunnel PID $($tunnel.Id); logs: $tunnelErr"

Write-Host "         waiting for the public hostname (up to $TunnelWaitSeconds s)..."
$publicUrl = ""
$pattern = 'https://[a-z0-9][a-z0-9-]*\.trycloudflare\.com'
$deadline = (Get-Date).AddSeconds($TunnelWaitSeconds)
while (-not $publicUrl -and (Get-Date) -lt $deadline) {
    foreach ($logPath in @($tunnelErr, $tunnelLog)) {
        if (Test-Path $logPath) {
            $content = Get-Content -Path $logPath -Raw -ErrorAction SilentlyContinue
            if ($content -and $content -match $pattern) { $publicUrl = $Matches[0]; break }
        }
    }
    if (-not $publicUrl) { Start-Sleep -Milliseconds 700 }
}

if (-not $publicUrl) {
    Write-Bad "No trycloudflare.com hostname appeared within $TunnelWaitSeconds seconds."
    if (Test-Path $tunnelErr) { Get-Content -Path $tunnelErr -Tail 25 | ForEach-Object { "         $_" } }
    exit 1
}
Write-Ok "public URL: $publicUrl"

# --------------------------------------------------------------------------- verify
Write-Step "Verifying the tunnel end to end"
if (Test-UrlOk -Url "$publicUrl/guard/health" -TimeoutSeconds 25) {
    Write-Ok "the tunnel reaches this PC ($publicUrl/guard/health returned 200)"
} else {
    Write-Warn "the tunnel health probe did not return 200 yet; DNS may still be propagating"
}

$remoteOk = $false
try {
    $remote = Invoke-RestMethod -Uri "$publicUrl/v1/models" -Headers $authHeader -TimeoutSec 25
    $remoteIds = @($remote.data | ForEach-Object { $_.id })
    $remoteOk = $true
    Write-Ok "inference API reachable through the tunnel (models: $($remoteIds -join ', '))"
} catch {
    Write-Bad "authenticated call through the tunnel failed: $($_.Exception.Message)"
}

$remoteBlocked = $false
try {
    Invoke-RestMethod -Uri "$publicUrl/v1/models" -TimeoutSec 15 | Out-Null
} catch {
    if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 401) { $remoteBlocked = $true }
}
if ($remoteBlocked) {
    Write-Ok "public access without the token is rejected with 401"
} else {
    Write-Warn "public access without the token was NOT rejected - do not proceed"
}

# --------------------------------------------------------------------------- state
$state = [ordered]@{
    startedAt   = (Get-Date).ToString("s")
    publicUrl   = $publicUrl
    guardPid    = $guard.Id
    tunnelPid   = $tunnel.Id
    guardPort   = $GuardPort
    ollamaPort  = $OllamaPort
    model       = $Model
    verified    = ($remoteOk -and $remoteBlocked)
}
$state | ConvertTo-Json | Set-Content -Path $stateFile -Encoding UTF8

# --------------------------------------------------------------------------- output
$routesJson = '{"viva_generation":{"simple":["local","primary","secondary"],"complex":["local","primary","secondary"]},' +
              '"viva_followup":{"simple":["local","primary","secondary"],"complex":["local","primary","secondary"]},' +
              '"evidence_summary":{"complex":["local","primary","secondary"]},' +
              '"practical_generation":{"complex":["local","primary","secondary"]},' +
              '"concept_extraction":{"complex":["local","primary","secondary"]},' +
              '"clarification":{"complex":["local","primary","secondary"]}}'

Write-Host ""
Write-Host "=====================================================================" -ForegroundColor White
Write-Host " Paste these into the Render service - Environment" -ForegroundColor White
Write-Host "=====================================================================" -ForegroundColor White
Write-Host "LLM_LOCAL_ENABLED=true"
Write-Host "LLM_LOCAL_BASE_URL=$publicUrl"
Write-Host "LLM_LOCAL_API_KEY=$Secret"
Write-Host "LLM_LOCAL_MODEL=$Model"
Write-Host "LLM_LOCAL_TIMEOUT_SECONDS=45"
Write-Host "LLM_LOCAL_MAX_CONCURRENCY=1"
Write-Host "LLM_LOCAL_ALLOW_COMPLEX=true"
Write-Host "LLM_TASK_ROUTES_JSON=$routesJson"
Write-Host "LLM_CLOUD_STUDENT_DATA_ALLOWED=true"
Write-Host "LLM_CLOUD_CONSENT_REQUIRED=true"
Write-Host "LLM_PROVIDER=groq"
Write-Host "LLM_SECONDARY_PROVIDER=openrouter"
Write-Host "=====================================================================" -ForegroundColor White
Write-Host ""
Write-Host "This Quick Tunnel URL is temporary and changes on every start."
Write-Host "If the URL changed, update LLM_LOCAL_BASE_URL in Render and redeploy."
Write-Host ""
Write-Host "Stop the stack with:  powershell -ExecutionPolicy Bypass -File deploy\stop-ollama-stack.ps1"
Write-Host "State file:           $stateFile"

if (-not ($remoteOk -and $remoteBlocked)) { exit 1 }
exit 0
