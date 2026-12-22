import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reportMobileError } from "@/lib/mobile-sentry";
import { POST } from "@/app/api/client-errors/route";

const limit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth-attempt-limit", () => ({ takeRateLimit: limit }));
const send = vi.fn();
const env = "FOLDY_MOBILE_SENTRY_DSN";
beforeEach(() => {
  vi.stubEnv(env, "https://abc123@o123.ingest.us.sentry.io/456");
  send.mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", send);
  vi.spyOn(console, "error").mockImplementation(() => {});
  limit.mockResolvedValue({ allowed: true });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  send.mockReset();
});

function post(extra: Record<string, unknown> = {}) {
  return POST(new Request("https://example.test/api/client-errors", {
    method: "POST",
    headers: { "x-forwarded-for": "203.0.113.7", "user-agent": "sensitive" },
    body: JSON.stringify({
      source: "window-error", platform: "ios", appBuild: 7, path: "/mobile/messages/sensitive?token=sensitive",
      message: "TypeError: sensitive", stack: "sensitive", digest: "sensitive", ...extra,
    }),
  }));
}

it("전송 데이터에 원문, 경로, 기기 정보가 남지 않는다", async () => {
  expect((await post()).status).toBe(204);
  expect(send).toHaveBeenCalledTimes(1);
  const [url, init] = send.mock.calls[0];
  expect(url).toContain("https://o123.ingest.us.sentry.io/api/456/envelope/");
  expect(JSON.stringify(init)).not.toMatch(/sensitive|203\.0\.113/);
  const event = JSON.parse(init.body.split("\n")[2]);
  expect(event.tags).toEqual({ platform: "ios", build: "7", source: "window-error", screen: "messages" });
  expect(event.fingerprint).toEqual(["mobile", "ios", "messages", "window-error", "TypeError"]);
});

it("웹, 임의 출처, 잘못된 연결 주소, 미설정, 횟수 초과는 보내지 않는다", async () => {
  await POST(new Request("https://example.test/api/client-errors", {
    method: "POST",
    body: JSON.stringify({ source: "window-error", platform: "ios", message: "no IP" }),
  }));
  await post({ platform: "web" });
  await post({ platform: "pwa" });
  await post({ source: "sensitive" });
  limit.mockResolvedValueOnce({ allowed: false });
  expect((await post()).status).toBe(429);
  vi.stubEnv(env, "https://abc@other.test/12");
  await post();
  vi.stubEnv(env, "");
  await post();
  expect(send).not.toHaveBeenCalled();
});

it("Android 임의 분류를 걸러내고 전송 실패에도 204를 유지한다", async () => {
  send.mockRejectedValueOnce(new Error("offline"));
  expect((await post({ platform: "android", appBuild: -1, message: "sensitive", path: "/mobile/sensitive" })).status).toBe(204);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][1].body).not.toContain("sensitive");
  expect(JSON.parse(send.mock.calls[0][1].body.split("\n")[2]).tags).toMatchObject({
    platform: "android", screen: "other", build: "unknown",
  });
});

it("수신 서버가 성공을 반환한 경우에만 전송한 이벤트 번호를 돌려준다", async () => {
  const report = { platform: "ios", source: "window-error", message: "Error", path: null, appBuild: null };
  const result = await reportMobileError(report);
  expect(result?.eventId).toMatch(/^[a-f0-9]{32}$/);
  expect(result?.eventId).toBe(JSON.parse(send.mock.calls[0][1].body.split("\n")[2]).event_id);
  send.mockResolvedValueOnce(new Response(null, { status: 429 }));
  expect(await reportMobileError(report)).toEqual({ status: 429, eventId: null });
});
