#!/usr/bin/env python3
"""Authenticated loopback reverse proxy that fronts a local Ollama server.

Why this exists
---------------
A Cloudflare *Quick Tunnel* (``cloudflared tunnel --url http://127.0.0.1:11434``)
publishes a random ``https://<name>.trycloudflare.com`` hostname. Quick Tunnels
cannot carry Cloudflare Access policies, so pointing one straight at Ollama
would expose an unauthenticated inference API to anyone who learns the URL.

This guard is the missing access layer:

    Render backend  --https-->  *.trycloudflare.com
                                 (cloudflared, outbound-only)
                                      |
                                      v
                        127.0.0.1:11435  <-- this guard (bearer required)
                                      |
                                      v
                        127.0.0.1:11434  <-- Ollama, never exposed

Ollama keeps listening on loopback only. The guard binds to loopback only and
rejects every proxied request that does not carry the shared bearer secret.

No VERITAS code changes are needed: the Ollama provider already sends
``Authorization: Bearer <LLM_LOCAL_API_KEY>`` on both ``GET /v1/models``
(health probe) and ``POST /v1/chat/completions``.

Usage
-----
    python deploy/ollama-guard.py --secret <shared-secret>
    python deploy/ollama-guard.py --secret <s> --port 11435 --upstream http://127.0.0.1:11434

The secret may also be supplied through the ``VERITAS_OLLAMA_GUARD_SECRET``
environment variable instead of the command line.

Diagnostics
-----------
``GET /guard/health`` is intentionally reachable without a token so you can
confirm from outside that the tunnel reaches this machine::

    curl https://<name>.trycloudflare.com/guard/health
"""

from __future__ import annotations

import argparse
import hmac
import json
import os
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib import error as urlerror
from urllib import request as urlrequest

# Headers that are connection-specific, recomputed, or that would break
# response integrity if forwarded verbatim.
#   * host / content-length  -> recomputed by the upstream client
#   * accept-encoding        -> forced to identity so the body is never
#                               double-compressed without its Content-Encoding
#   * remaining entries      -> RFC 7230 hop-by-hop headers
_STRIPPED_REQUEST_HEADERS = {
    "host",
    "content-length",
    "accept-encoding",
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "trailers",
    "transfer-encoding",
    "upgrade",
}

_BEARER_PREFIX = "Bearer "


class OllamaGuardHandler(BaseHTTPRequestHandler):
    """Bearer-authenticated pass-through to the local Ollama OpenAI API."""

    protocol_version = "HTTP/1.1"
    server_version = "veritas-ollama-guard/1.0"

    # Configured once by :func:`main` before the server starts serving.
    upstream: str = "http://127.0.0.1:11434"
    secret: str = ""
    upstream_timeout: float = 300.0
    verbose: bool = True

    # ------------------------------------------------------------------ utils
    def log_message(self, fmt: str, *args: object) -> None:  # noqa: A003
        if self.verbose:
            sys.stderr.write(
                "%s  %s\n" % (time.strftime("%H:%M:%S"), fmt % args)
            )
            sys.stderr.flush()

    def _write_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    @staticmethod
    def _error(message: str, code: str) -> dict:
        # Shaped like an OpenAI error so provider error classification in
        # app/services/providers/openai_compatible.py maps it correctly
        # (401 -> kind="auth", which is not retried).
        return {"error": {"message": message, "type": "invalid_request_error", "code": code}}

    def _is_authorized(self) -> bool:
        if not self.secret:
            return False
        header = self.headers.get("Authorization") or ""
        if not header.startswith(_BEARER_PREFIX):
            return False
        presented = header[len(_BEARER_PREFIX):].strip()
        # Constant-time comparison keeps the shared secret out of timing signal.
        return hmac.compare_digest(presented, self.secret)

    # ----------------------------------------------------------------- routes
    def _handle(self) -> None:
        path = self.path.split("?", 1)[0].rstrip("/") or "/"

        # Unauthenticated liveness probe: proves the tunnel reaches this host
        # without disclosing any Ollama data or the shared secret.
        if path == "/guard/health":
            self._write_json(
                200,
                {"status": "ok", "guard": "veritas-ollama-guard", "upstream": self.upstream},
            )
            return

        if not self.secret:
            self._write_json(
                500,
                self._error(
                    "the guard was started without a shared secret", "guard_not_configured"
                ),
            )
            return

        if not self._is_authorized():
            self.log_message("DENIED  %s %s (missing or invalid bearer token)", self.command, self.path)
            self._write_json(
                401, self._error("missing or invalid bearer token", "unauthorized")
            )
            return

        self._forward()

    def _forward(self) -> None:
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        body = self.rfile.read(length) if length > 0 else None

        forwarded = {
            key: value
            for key, value in self.headers.items()
            if key.lower() not in _STRIPPED_REQUEST_HEADERS
        }
        forwarded["Accept-Encoding"] = "identity"

        target = self.upstream.rstrip("/") + self.path
        request = urlrequest.Request(
            target, data=body, method=self.command, headers=forwarded
        )

        upstream_error = None
        try:
            with urlrequest.urlopen(request, timeout=self.upstream_timeout) as response:
                status = response.status
                payload = response.read()
                content_type = response.headers.get("Content-Type", "application/json")
        except urlerror.HTTPError as exc:
            # Ollama answering with an error is a normal proxied response.
            status = exc.code
            payload = exc.read()
            content_type = exc.headers.get("Content-Type", "application/json") or "application/json"
        except Exception as exc:  # noqa: BLE001 - report, never crash the process
            upstream_error = exc

        if upstream_error is not None:
            self.log_message("UPSTREAM FAILED  %s %s -> %s", self.command, self.path, upstream_error)
            self._write_json(
                502,
                {
                    "error": {
                        "message": "the guard could not reach the local Ollama service",
                        "type": "server_error",
                        "code": "upstream_unreachable",
                    }
                },
            )
            return

        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(payload)
        self.log_message(
            "OK      %s %s -> %s (%d bytes)", self.command, self.path, status, len(payload)
        )

    # Only the two verbs the OpenAI-compatible surface needs are proxied.
    def do_GET(self) -> None:  # noqa: N802 - required by BaseHTTPRequestHandler
        self._handle()

    def do_POST(self) -> None:  # noqa: N802
        self._handle()

    def do_HEAD(self) -> None:  # noqa: N802
        self._handle()

    def do_DELETE(self) -> None:  # noqa: N802
        self._method_not_allowed()

    def do_PUT(self) -> None:  # noqa: N802
        self._method_not_allowed()

    def _method_not_allowed(self) -> None:
        self.log_message("REJECT  %s %s (method not proxied)", self.command, self.path)
        self._write_json(
            405, self._error("only GET, HEAD and POST are proxied", "method_not_allowed")
        )


def _parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Authenticated loopback reverse proxy in front of local Ollama."
    )
    parser.add_argument("--host", default="127.0.0.1", help="bind address (keep loopback)")
    parser.add_argument("--port", type=int, default=11435, help="port to listen on")
    parser.add_argument(
        "--upstream", default="http://127.0.0.1:11434", help="local Ollama base URL"
    )
    parser.add_argument(
        "--secret",
        default=os.environ.get("VERITAS_OLLAMA_GUARD_SECRET", ""),
        help="shared bearer secret (or set VERITAS_OLLAMA_GUARD_SECRET)",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=300.0,
        help="seconds to wait for the upstream Ollama response",
    )
    parser.add_argument("--quiet", action="store_true", help="suppress request logging")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)

    if not args.secret:
        print(
            "ERROR: no shared secret supplied.\n"
            "       Pass --secret <value> or set VERITAS_OLLAMA_GUARD_SECRET.\n"
            "       The secret must equal LLM_LOCAL_API_KEY on the backend.",
            file=sys.stderr,
        )
        return 2

    if args.host not in {"127.0.0.1", "::1", "localhost"}:
        print(
            "WARNING: binding to %s exposes the guard beyond loopback; the "
            "Cloudflare Tunnel only needs 127.0.0.1." % args.host,
            file=sys.stderr,
        )

    OllamaGuardHandler.upstream = args.upstream.rstrip("/")
    OllamaGuardHandler.secret = args.secret
    OllamaGuardHandler.upstream_timeout = max(1.0, float(args.timeout))
    OllamaGuardHandler.verbose = not args.quiet

    server = ThreadingHTTPServer((args.host, args.port), OllamaGuardHandler)
    server.daemon_threads = True

    print("veritas ollama guard")
    print("  listening   http://%s:%d" % (args.host, args.port))
    print("  forwarding  %s" % OllamaGuardHandler.upstream)
    print("  auth        bearer token required (%d chars)" % len(args.secret))
    print("  start the tunnel with:")
    print("    cloudflared tunnel --url http://%s:%d" % (args.host, args.port))
    print("press Ctrl+C to stop")
    sys.stdout.flush()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nstopping guard")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
