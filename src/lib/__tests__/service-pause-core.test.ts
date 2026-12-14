import { describe, expect, it, vi } from "vitest";

import {
  SERVICE_PAUSE_OFF,
  createOperatorCache,
  createServicePauseReader,
  isServicePauseExemptPath,
  servicePauseBlockKind,
  servicePauseRetryAfterSeconds,
  servicePauseStateFromRow,
} from "@/lib/service-pause/core";
import { validateServicePauseInput } from "@/lib/service-pause/validate";

const ROW = {
  active: true,
  message_ko: "점검 중",
  message_ja: null,
  message_en: "Paused",
  ends_at: "2026-12-14T03:00:00.000Z",
  started_at: "2026-12-14T01:00:00.000Z",
  updated_at: "2026-12-14T01:00:00.000Z",
};

describe("서비스 점검 면제 주소", () => {
  it.each([
    "/service-pause",
    "/api/service-pause/status",
    "/auth/login",
    "/auth/callback",
    "/auth/sign-out",
    "/api/beds24/webhook",
    "/api/beds24/webhook/11111111-1111-4111-8111-111111111111",
    "/api/beds24/reconcile",
    "/api/lost-found/purge",
    "/api/automation/tick",
    "/api/notifications/dispatch",
    "/api/tasks/reminders",
    "/api/build",
    "/sw.js",
    "/manifest.webmanifest",
    "/manifest-admin.webmanifest",
    "/robots.txt",
    "/favicon.ico",
    "/_next/static/chunks/a.js",
  ])("%s 는 연다", (path) => {
    expect(isServicePauseExemptPath(path, "GET")).toBe(true);
  });

  it.each([
    "/",
    "/admin",
    "/mobile",
    "/mobile/users/x.png",
    "/ops",
    "/onboarding",
    "/api/client-errors",
    "/api/support-mode/exit",
    "/api/integrations/slack/callback",
    "/api/announcement-images/a/b",
    "/service-pauseX",
    "/authx",
    "/api/beds24/webhookx",
    "/api/dev/beds24/backfill-rates",
  ])("%s 는 막는다", (path) => {
    expect(isServicePauseExemptPath(path, "GET")).toBe(false);
  });

  it("OPTIONS(preflight)는 연다", () => {
    expect(isServicePauseExemptPath("/admin", "OPTIONS")).toBe(true);
  });

  it("vercel.json 크론 주소는 모두 면제", async () => {
    const { readFileSync } = await import("node:fs");
    const crons = (JSON.parse(readFileSync("vercel.json", "utf8")).crons ?? []) as { path: string }[];
    for (const cron of crons) expect(isServicePauseExemptPath(cron.path.split("?")[0], "GET")).toBe(true);
  });

  it("pg_cron(net.http_post)이 부르는 /api 주소도 모두 면제", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const paths = new Set<string>();
    for (const file of readdirSync("supabase/migrations")) {
      const sql = readFileSync(`supabase/migrations/${file}`, "utf8");
      for (const match of sql.matchAll(/'(\/api\/[a-z0-9\-/]+)'/g)) paths.add(match[1]);
    }
    expect(paths.size).toBeGreaterThan(0);
    for (const path of paths) expect([path, isServicePauseExemptPath(path, "POST")]).toEqual([path, true]);
  });
});

describe("막을 때 답 모양", () => {
  it("API · 서버 액션 · 쓰기 메서드는 JSON, 화면 GET 은 rewrite", () => {
    expect(servicePauseBlockKind("/api/x", "GET", new Headers())).toBe("json");
    expect(servicePauseBlockKind("/admin", "POST", new Headers({ "Next-Action": "abc" }))).toBe("json");
    expect(servicePauseBlockKind("/admin", "POST", new Headers())).toBe("json");
    expect(servicePauseBlockKind("/admin", "GET", new Headers({ RSC: "1" }))).toBe("page");
    expect(servicePauseBlockKind("/admin", "HEAD", new Headers())).toBe("page");
  });

  it("문서 이동 POST(navigate · text/html)는 점검 화면, Next-Action · /api 는 그래도 JSON", () => {
    expect(servicePauseBlockKind("/mobile/orders/share-target", "POST", new Headers({ "Sec-Fetch-Mode": "navigate" }))).toBe("page");
    expect(servicePauseBlockKind("/mobile/orders/share-target", "POST", new Headers({ Accept: "text/html,*/*" }))).toBe("page");
    expect(servicePauseBlockKind("/mobile", "POST", new Headers({ "Sec-Fetch-Mode": "navigate", "Next-Action": "a" }))).toBe("json");
    expect(servicePauseBlockKind("/api/x", "POST", new Headers({ "Sec-Fetch-Mode": "navigate", Accept: "text/html" }))).toBe("json");
    expect(servicePauseBlockKind("/mobile", "POST", new Headers({ Accept: "application/json" }))).toBe("json");
  });

  it("multipart 문서 이동 POST 는 303 으로 점검 화면(rewrite 하면 Next 가 서버 액션으로 읽어 400), 나머지 본문은 rewrite", () => {
    const multipart = "multipart/form-data; boundary=----x";
    expect(servicePauseBlockKind("/mobile/orders/share-target", "POST", new Headers({ "Sec-Fetch-Mode": "navigate", "Content-Type": multipart }))).toBe("redirect");
    expect(servicePauseBlockKind("/mobile", "POST", new Headers({ Accept: "text/html", "Content-Type": "Multipart/Form-Data; boundary=y" }))).toBe("redirect");
    expect(servicePauseBlockKind("/mobile", "POST", new Headers({ "Sec-Fetch-Mode": "navigate", "Content-Type": "application/x-www-form-urlencoded" }))).toBe("page");
    expect(servicePauseBlockKind("/mobile", "POST", new Headers({ "Sec-Fetch-Mode": "navigate", "Content-Type": "text/plain" }))).toBe("page");
    expect(servicePauseBlockKind("/mobile", "POST", new Headers({ "Content-Type": multipart }))).toBe("json");
    expect(servicePauseBlockKind("/mobile", "POST", new Headers({ "Sec-Fetch-Mode": "navigate", "Next-Action": "a", "Content-Type": multipart }))).toBe("json");
    expect(servicePauseBlockKind("/api/x", "POST", new Headers({ "Sec-Fetch-Mode": "navigate", "Content-Type": multipart }))).toBe("json");
  });

  it("Retry-After 는 끝 시각까지(1분~1시간), 없으면 5분", () => {
    const now = Date.parse("2026-12-14T01:00:00Z");
    expect(servicePauseRetryAfterSeconds(null, now)).toBe(300);
    expect(servicePauseRetryAfterSeconds("2026-12-14T01:10:00Z", now)).toBe(600);
    expect(servicePauseRetryAfterSeconds("2026-12-14T00:00:00Z", now)).toBe(60);
    expect(servicePauseRetryAfterSeconds("2026-12-15T00:00:00Z", now)).toBe(3600);
    expect(servicePauseRetryAfterSeconds("nope", now)).toBe(300);
  });
});

describe("상태 읽기 · 캐시", () => {
  it("줄 → 공개 모양", () => {
    expect(servicePauseStateFromRow(ROW)).toEqual({
      active: true,
      messages: { ko: "점검 중", ja: null, en: "Paused" },
      endsAt: ROW.ends_at,
      startedAt: ROW.started_at,
      updatedAt: ROW.updated_at,
    });
    expect(servicePauseStateFromRow(null)).toEqual(SERVICE_PAUSE_OFF);
  });

  it("5초 안에는 다시 읽지 않고, 지나면 읽는다 · 동시 요청은 한 번", async () => {
    let t = 0;
    const fetchRow = vi.fn(async () => ROW);
    const reader = createServicePauseReader(fetchRow, { ttlMs: 5000, now: () => t });
    await Promise.all([reader.get(), reader.get(), reader.get()]);
    expect(fetchRow).toHaveBeenCalledTimes(1);
    t = 4999;
    await reader.get();
    expect(fetchRow).toHaveBeenCalledTimes(1);
    t = 5000;
    await reader.get();
    expect(fetchRow).toHaveBeenCalledTimes(2);
  });

  it("읽기 실패는 막지 않는다(fail-open) — 직전 값이 있으면 그 값 · 실패도 주기 동안 캐시 · 로그는 주기에 한 번", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let t = 0;
    let fail = true;
    const fetchRow = vi.fn(async () => {
      if (fail) throw new Error("PGRST205");
      return ROW;
    });
    const reader = createServicePauseReader(fetchRow, { ttlMs: 5000, now: () => t });
    expect((await reader.get()).active).toBe(false);
    t = 4000;
    expect((await reader.get()).active).toBe(false);
    expect(fetchRow).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    fail = false;
    t = 5000;
    expect((await reader.get()).active).toBe(true);
    fail = true;
    t = 10_000;
    expect((await reader.get()).active).toBe(true);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it("캐시 시각은 읽기를 시작한 시각 — 늦게 끝난 읽기도 시작 + ttl 에 만료", async () => {
    let t = 0;
    let release: (row: typeof ROW) => void = () => {};
    const fetchRow = vi.fn(() => new Promise<typeof ROW>((resolve) => (release = resolve)));
    const reader = createServicePauseReader(fetchRow, { ttlMs: 5000, now: () => t });
    const pending = reader.get();
    t = 3000;
    release(ROW);
    await pending;
    t = 5000;
    void reader.get();
    expect(fetchRow).toHaveBeenCalledTimes(2);
  });

  it("clear() 뒤에 끝난 예전 읽기는 캐시를 덮지 않는다", async () => {
    let release: (row: typeof ROW | null) => void = () => {};
    const fetchRow = vi.fn(() => new Promise<typeof ROW | null>((resolve) => (release = resolve)));
    const reader = createServicePauseReader(fetchRow, { ttlMs: 5000, now: () => 0 });
    const old = reader.get();
    reader.clear();
    release(null);
    await old;
    const fresh = reader.get();
    expect(fetchRow).toHaveBeenCalledTimes(2);
    release(ROW);
    expect((await fresh).active).toBe(true);
  });
});

describe("운영자 캐시", () => {
  it("30초 동안 기억 · 지나면 잊는다", () => {
    let t = 0;
    const cache = createOperatorCache({ ttlMs: 30_000, now: () => t });
    cache.set("u", true);
    t = 29_999;
    expect(cache.get("u")).toBe(true);
    t = 30_000;
    expect(cache.get("u")).toBeUndefined();
  });
});

describe("입력 검사", () => {
  const now = Date.parse("2026-12-14T01:00:00Z");
  it("빈 문구는 null, 앞뒤 공백 제거", () => {
    const parsed = validateServicePauseInput({ messages: { ko: "  점검　", ja: "   ", en: null }, endsAt: null }, now);
    expect(parsed).toEqual({ ok: true, values: { message_ko: "점검", message_ja: null, message_en: null, ends_at: null } });
  });
  it("길이 · 끝 시각 검사", () => {
    const long = "가".repeat(501);
    expect(validateServicePauseInput({ messages: { ko: long, ja: null, en: null }, endsAt: null }, now)).toEqual({ ok: false, error: "message_too_long" });
    expect(validateServicePauseInput({ messages: { ko: null, ja: null, en: null }, endsAt: "2026-12-14T00:59:59Z" }, now)).toEqual({ ok: false, error: "ends_at_past" });
    expect(validateServicePauseInput({ messages: { ko: null, ja: null, en: null }, endsAt: "x" }, now)).toEqual({ ok: false, error: "ends_at_invalid" });
    expect(validateServicePauseInput({ messages: { ko: null, ja: null, en: null }, endsAt: "2027-02-01T00:00:00Z" }, now)).toEqual({ ok: false, error: "ends_at_too_far" });
    const ok = validateServicePauseInput({ messages: { ko: null, ja: null, en: null }, endsAt: "2026-12-14T03:00:00+09:00" }, now);
    expect(ok).toEqual({ ok: false, error: "ends_at_past" });
    expect(validateServicePauseInput({ messages: { ko: null, ja: null, en: null }, endsAt: "2026-12-14T12:00:00+09:00" }, now)).toEqual({
      ok: true,
      values: { message_ko: null, message_ja: null, message_en: null, ends_at: "2026-12-14T03:00:00.000Z" },
    });
  });
});
