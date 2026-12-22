import {
  createEventEnvelope, dsnFromString, getEnvelopeEndpointWithUrlEncodedAuth,
  serializeEnvelope, uuid4,
} from "@sentry/core";

type Report = {
  source: string | null;
  platform: string | null;
  path: string | null;
  message: string;
  appBuild: number | null;
};

const sources = new Set(["window-error", "unhandled-rejection", "error-boundary", "global-error"]);
const screens = new Set(["messages", "attendance", "calendar", "tasks", "cleaning", "notifications", "orders", "settings"]);

// 공개 입력이다. 원문 · 스택 · URL · 사용자 정보 없이 정해진 분류만 만든다.
export async function reportMobileError(report: Report) {
  const raw = process.env.FOLDY_MOBILE_SENTRY_DSN;
  const { platform, source, appBuild } = report;
  if (!raw || (platform !== "ios" && platform !== "android") || !source || !sources.has(source)) return;
  try {
    if (!/^https:\/\/[a-f0-9]+@o\d+\.ingest(?:\.[a-z0-9-]+)?\.sentry\.io\/\d+$/i.test(raw)) return;
    const dsn = dsnFromString(raw);
    if (!dsn) return;
    const segment = report.path?.match(/^\/mobile\/([^/?#]+)/)?.[1];
    const screen = segment && screens.has(segment) ? segment : "other";
    const kind = /^(TypeError|ReferenceError|RangeError|SyntaxError|ChunkLoadError|NetworkError):/.exec(report.message)?.[1] ?? "Error";
    const build = appBuild && Number.isSafeInteger(appBuild) && appBuild > 0 && appBuild <= 2147483647 ? String(appBuild) : "unknown";
    const eventId = uuid4();
    const envelope = createEventEnvelope({
      event_id: eventId, timestamp: Date.now() / 1000, level: "error", platform: "javascript",
      message: `Mobile ${kind} (${screen})`,
      fingerprint: ["mobile", platform, screen, source, kind],
      tags: { platform, screen, source, build },
    });
    const body = serializeEnvelope(envelope);
    if (typeof body !== "string") return;
    const response = await fetch(getEnvelopeEndpointWithUrlEncodedAuth(dsn), {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(1500),
      headers: { "content-type": "application/x-sentry-envelope" }, body,
    });
    return { status: response.status, eventId: response.ok ? eventId : null };
  } catch {
    // 진단 서비스 장애가 기존 오류 접수에 영향을 주지 않게 한다.
  }
}
