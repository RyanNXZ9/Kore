#!/usr/bin/env bun
/**
 * Kore local upstream HTTP bridge (Bun fetch TLS termination).
 *
 * Accepts plain local HTTP requests from the Python gateway (no CONNECT
 * gateway -> bridge) and forwards them upstream using Bun's native fetch()
 * so outbound TLS matches Bun/OpenCode rather than curl_cffi.
 *
 * Control headers (stripped before forwarding upstream):
 *   - x-kore-upstream-url / x-openlumora-upstream-url: target https://... URL
 *   - x-kore-upstream-proxy / x-openlumora-upstream-proxy: optional egress proxy URL
 *   - x-kore-upstream-timeout-ms: optional timeout in milliseconds (default 60000)
 */

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length",
  "x-kore-upstream-url",
  "x-kore-upstream-proxy",
  "x-kore-upstream-timeout-ms",
  "x-openlumora-upstream-url",
  "x-openlumora-upstream-proxy",
]);

const RESPONSE_STRIP = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-encoding",
  "content-length",
]);

function parseArgs(argv: string[]): { host: string; port: number } {
  let host = process.env.KORE_BRIDGE_HOST || "127.0.0.1";
  let port = Number(process.env.KORE_BRIDGE_PORT || "41996");
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--host" && argv[i + 1]) {
      host = argv[++i];
    } else if (a === "--port" && argv[i + 1]) {
      port = Number(argv[++i]);
    }
  }
  if (!Number.isFinite(port) || port < 1 || port > 65535) {
    port = 41996;
  }
  return { host, port };
}

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

const { host, port } = parseArgs(process.argv.slice(2));

const server = Bun.serve({
  hostname: host,
  port,
  idleTimeout: 120,
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);

    if (req.method === "GET" && (url.pathname === "/health" || url.pathname === "/")) {
      return jsonResponse(200, {
        ok: true,
        engine: "bun-bridge",
        bun: Bun.version,
        pid: process.pid,
        port: server.port,
      });
    }

    const targetUrl =
      req.headers.get("x-kore-upstream-url")?.trim() ||
      req.headers.get("x-openlumora-upstream-url")?.trim() ||
      "";

    if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
      return jsonResponse(400, {
        error: {
          message: "Missing or invalid x-kore-upstream-url header",
          type: "invalid_request_error",
        },
      });
    }

    const proxyUrl =
      req.headers.get("x-openlumora-upstream-proxy")?.trim() ||
      req.headers.get("x-kore-upstream-proxy")?.trim() ||
      "";

    const rawTimeout = Number(req.headers.get("x-kore-upstream-timeout-ms") || "60000");
    const timeoutMs = Number.isFinite(rawTimeout)
      ? Math.max(1000, Math.min(300000, rawTimeout))
      : 60000;

    const outHeaders = new Headers();
    req.headers.forEach((value, key) => {
      if (!HOP_BY_HOP.has(key.toLowerCase())) {
        outHeaders.set(key, value);
      }
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      const bodyBytes = hasBody ? await req.arrayBuffer() : undefined;

      const init: RequestInit & { proxy?: string } = {
        method: req.method,
        headers: outHeaders,
        body: bodyBytes,
        redirect: "manual",
        signal: controller.signal,
      };
      if (proxyUrl) {
        init.proxy = proxyUrl;
      }

      const upstream = await fetch(targetUrl, init);
      clearTimeout(timer);

      const respHeaders = new Headers();
      upstream.headers.forEach((value, key) => {
        if (!RESPONSE_STRIP.has(key.toLowerCase())) {
          respHeaders.set(key, value);
        }
      });
      respHeaders.set("x-kore-bridge-engine", "bun-bridge");

      return new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: respHeaders,
      });
    } catch (err: unknown) {
      clearTimeout(timer);
      const isAbort = err instanceof Error && err.name === "AbortError";
      const msg = err instanceof Error ? err.message : String(err);
      return jsonResponse(isAbort ? 504 : 502, {
        error: {
          message: isAbort ? `Upstream timeout after ${timeoutMs}ms` : `Bridge fetch error: ${msg}`,
          type: "bridge_error",
        },
      });
    }
  },
});

const shutdown = () => {
  try {
    server.stop(true);
  } catch {
    // ignore
  }
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

console.log(`kore-bridge listening on http://${host}:${server.port}`);
