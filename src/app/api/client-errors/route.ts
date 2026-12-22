import { reportMobileError } from "@/lib/mobile-sentry";
import { NextResponse } from "next/server";
import { takeRateLimit } from "@/lib/auth-attempt-limit";
import { clientIpFromHeaders } from "@/lib/client-ip";

/**
 * 화면(브라우저 · 앱 WebView)에서 난 오류를 서버 로그로 받는다 (2026-10-09, 앱 출시 준비 — 오류 수집).
 *
 * 앱 안 화면 오류는 우리가 볼 길이 없었다(Vercel 로그는 서버 쪽만). **Vercel 런타임 로그**에
 * `[client-error]` 한 줄(JSON)로 남긴다 — Vercel 대시보드 Logs 에서 `client-error` 로 검색. DB 에는 저장하지 않는다.
 *
 * - 로그인 없이도 받는다(로그인 전 화면에서도 오류가 난다). 사용자 · 조직 ID 는 받지 않는다(개인과 연결하지 않음 —
 *   App Store 개인정보 라벨 「진단 › 충돌 · 기타 진단 데이터, 신원과 연결 안 됨」, `18-store-review-kit.md`).
 * - 주소는 경로만 받는다(쿼리에 로그인 코드 · 토큰이 있을 수 있다). 클라이언트: `src/lib/client-error-report.ts`.
 * - 로그를 채우는 남용을 막으려고 IP 당 10분 60번(2026-12-02, `auth_attempts`). 넘으면 429.
 * - 본문은 16KB(바이트)까지. 넘으면 413 — content-length 로 먼저 거르고, 길이를 안 밝힌 본문도 상한을 넘는 순간 읽기를 멈춘다(2026-12-07).
 */

const MAX_BODY_BYTES = 16 * 1024;

/** 상한까지만 읽는다. 넘으면 null(나머지는 읽지 않고 끊는다). */
async function readCappedText(request: Request, maxBytes: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function pathOnly(value: unknown): string | null {
  const raw = text(value, 300);
  if (!raw) return null;
  return raw.split(/[?#]/)[0] ?? null;
}

export async function POST(request: Request) {
  const ip = clientIpFromHeaders(request.headers);
  if (ip) {
    const limit = await takeRateLimit("client_error", { ip });
    if (!limit.allowed) {
      return new NextResponse(null, { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } });
    }
  }
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return new NextResponse(null, { status: 413 });
  const raw = await readCappedText(request, MAX_BODY_BYTES).catch(() => "");
  if (raw === null) return new NextResponse(null, { status: 413 });
  if (!raw) return new NextResponse(null, { status: 204 });

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return new NextResponse(null, { status: 204 });
    body = parsed as Record<string, unknown>;
  } catch {
    return new NextResponse(null, { status: 204 });
  }

  const entry = {
    source: text(body.source, 40),
    message: text(body.message, 1000),
    stack: text(body.stack, 4000),
    digest: text(body.digest, 100),
    path: pathOnly(body.path),
    platform: text(body.platform, 20),
    appVersion: text(body.appVersion, 40),
    appBuild: typeof body.appBuild === "number" && Number.isFinite(body.appBuild) ? body.appBuild : null,
    online: typeof body.online === "boolean" ? body.online : null,
    userAgent: text(request.headers.get("user-agent"), 400),
  };
  if (!entry.message) return new NextResponse(null, { status: 204 });

  console.error(`[client-error] ${JSON.stringify(entry)}`);
  // 서버에서 연결 주소를 설정한 경우에만 앱 오류 분류를 전송한다.
  if (ip) await reportMobileError({ ...entry, message: entry.message });
  return new NextResponse(null, { status: 204 });
}
