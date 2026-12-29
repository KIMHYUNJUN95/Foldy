// R2-1 — 앱 · 서버가 같이 읽는 약속 폴더(src/lib/app-api/contract): 작은 파서와, 폴더가 서버 모듈을 끌어오지 않는다는 것.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  ATTENDANCE_TOKEN_MAX_LENGTH,
  parseAttendanceBreakRequest,
  parseAttendancePunchRequest,
  parseAttendanceReminderRequest,
} from "@/lib/app-api/contract/attendance";
import {
  parseLogoutRequest,
  parsePasswordLoginRequest,
  parseSwitchOrganizationRequest,
} from "@/lib/app-api/contract/auth";
import { APP_API_ERROR_STATUS, isAppApiErrorKey } from "@/lib/app-api/contract/errors";
import {
  GUEST_MESSAGES_LIMITS,
  GUEST_ROWS_PATH,
  guestConversationListPath,
  guestConversationMorePath,
  guestConversationPath,
  guestLiveEffect,
  GUEST_SEARCH_PATH,
  parseGuestConversationId,
  parseGuestConversationListQuery,
  parseGuestConversationMoreQuery,
  parseGuestLiveSignal,
  parseGuestRowsRequest,
  parseGuestSearchRequest,
} from "@/lib/app-api/contract/guest-messages";
import {
  APP_WEB_SESSION_MAX_LENGTH,
  encodeAppWebSessionHeader,
  parseAppClientHeader,
  parseAppWebSessionHeader,
  parseBearerAuthorization,
} from "@/lib/app-api/contract/headers";

const JWT = "aaa.bbb.ccc";
const ORG = "11111111-1111-4111-8111-111111111111";

describe("약속 폴더 — 앱이 그대로 읽을 수 있다", () => {
  const dir = join(process.cwd(), "src/lib/app-api/contract");
  const files = readdirSync(dir).filter((name) => name.endsWith(".ts"));

  it("파일이 있다", () => {
    expect(files.length).toBeGreaterThanOrEqual(4);
  });

  it.each(files)("%s — 같은 폴더(./)만 가져오고 서버 모듈 · 경로 별칭 · zod 가 없다", (name) => {
    const source = readFileSync(join(dir, name), "utf8");
    const specifiers = [...source.matchAll(/\bfrom\s+["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']|\brequire\(\s*["']([^"']+)["']/g)].map(
      (m) => m[1] ?? m[2] ?? m[3],
    );
    for (const spec of specifiers) expect(spec, `${name}: ${spec}`).toMatch(/^\.\/[a-z-]+$/);
    expect(source).not.toMatch(/server-only|process\.env/);
  });
});

describe("X-Foldy-Client", () => {
  it("ios/1.2.3 · android/10.0.12 만 받는다", () => {
    expect(parseAppClientHeader("ios/1.2.3")).toEqual({ platform: "ios", version: "1.2.3" });
    expect(parseAppClientHeader("android/10.0.12")).toEqual({ platform: "android", version: "10.0.12" });
  });

  it.each(["", "web/1.2.3", "ios/1.2", "ios/1.2.3 ", " ios/1.2.3", "ios/1.2.3\nx", "ios/1.2.3<script>", "IOS/1.2.3", "ios/12345.1.1", null, undefined])(
    "%j 는 버린다",
    (value) => {
      expect(parseAppClientHeader(value)).toBeNull();
    },
  );
});

describe("Authorization: Bearer", () => {
  it("JWT 세 토막만", () => {
    expect(parseBearerAuthorization(`Bearer ${JWT}`)).toBe(JWT);
  });
  it.each([null, "", JWT, `bearer ${JWT}`, `Basic ${JWT}`, `Bearer  ${JWT}`, "Bearer aaa.bbb", "Bearer aaa.bbb.ccc.ddd", `Bearer ${JWT} x`, `Bearer ${"a".repeat(7000)}.b.c`])(
    "%j 거절",
    (value) => {
      expect(parseBearerAuthorization(value)).toBeNull();
    },
  );
});

describe("X-Foldy-Web-Session 모양(v1 <access> <refresh>)", () => {
  it("만든 것을 그대로 읽는다", () => {
    const value = encodeAppWebSessionHeader({ accessToken: JWT, refreshToken: "r_e-fresh1" });
    expect(value).toBe(`v1 ${JWT} r_e-fresh1`);
    expect(parseAppWebSessionHeader(value)).toEqual({ accessToken: JWT, refreshToken: "r_e-fresh1" });
  });
  it.each([
    null,
    "",
    `${JWT} refresh`,
    `v2 ${JWT} refresh`,
    `v1 ${JWT}`,
    `v1 ${JWT} refresh extra`,
    `v1  ${JWT} refresh`,
    `v1 notajwt refresh`,
    `v1 ${JWT} re fresh`,
    `v1 ${JWT} re;fresh`,
    `v1 ${JWT} ${"r".repeat(513)}`,
    `v1 ${"a".repeat(APP_WEB_SESSION_MAX_LENGTH)}.b.c refresh`,
  ])("%j 거절", (value) => {
    expect(parseAppWebSessionHeader(value)).toBeNull();
  });
});

describe("요청 몸통 파서 — 잘못된 모양", () => {
  it("비밀번호 로그인: 이메일은 소문자 · 공백 제거, 보안 문자는 없으면 null", () => {
    expect(parsePasswordLoginRequest({ email: "  Staff@Example.com ", password: "pw" })).toEqual({
      ok: true,
      value: { email: "staff@example.com", password: "pw", captchaToken: null },
    });
  });
  it.each([undefined, null, "x", 1, [], {}, { email: "a@b.c" }, { email: "nope", password: "pw" }, { email: 1, password: "pw" }, { email: "a@b.c", password: "" }, { email: "a@b.c", password: "p".repeat(1025) }, { email: "a@b.c", password: "pw", captchaToken: 3 }])(
    "비밀번호 로그인 %j 거절",
    (body) => {
      expect(parsePasswordLoginRequest(body).ok).toBe(false);
    },
  );
  it("로그아웃: 몸통이 없어도 된다, 있으면 JWT 모양", () => {
    expect(parseLogoutRequest(undefined)).toEqual({ ok: true, value: { webAccessToken: null } });
    expect(parseLogoutRequest({ webAccessToken: JWT })).toEqual({ ok: true, value: { webAccessToken: JWT } });
    expect(parseLogoutRequest({ webAccessToken: "x y" }).ok).toBe(false);
    expect(parseLogoutRequest("x").ok).toBe(false);
  });
  it.each([undefined, {}, { organizationId: "abc" }, { organizationId: 1 }, { organizationId: `${ORG}'; drop` }])("회사 바꾸기 %j 거절", (body) => {
    expect(parseSwitchOrganizationRequest(body).ok).toBe(false);
  });
  it("회사 바꾸기: UUID", () => {
    expect(parseSwitchOrganizationRequest({ organizationId: ORG.toUpperCase() })).toEqual({ ok: true, value: { organizationId: ORG } });
  });
});

describe("오류 키 → 상태 코드", () => {
  it("약속한 코드", () => {
    expect(APP_API_ERROR_STATUS.unauthorized).toBe(401);
    expect(APP_API_ERROR_STATUS.forbidden).toBe(403);
    expect(APP_API_ERROR_STATUS.locked).toBe(403);
    expect(APP_API_ERROR_STATUS.conflict).toBe(409);
    expect(APP_API_ERROR_STATUS.ip_limited).toBe(429);
    expect(APP_API_ERROR_STATUS.unavailable).toBe(503);
    expect(isAppApiErrorKey("locked")).toBe(true);
    expect(isAppApiErrorKey("toString")).toBe(false);
  });
});

// ── R2-3 손님 메시지 읽기 ───────────────────────────────────────────────────────────────────────────
describe("손님 메시지 읽기 — 요청 파서", () => {
  const ID = "22222222-2222-4222-8222-222222222222";
  const CURSOR = `2026-12-01T00:00:00+00:00|${ID}`;

  it("목록: 빈 요청은 기본값, 아는 값은 그대로", () => {
    expect(parseGuestConversationListQuery({})).toEqual({
      ok: true,
      value: { status: null, building: null, channel: null, doneUntil: null },
    });
    expect(parseGuestConversationListQuery({ status: "done", building: " 아라키초A ", channel: "airbnb", doneUntil: CURSOR })).toEqual({
      ok: true,
      value: { status: "done", building: "아라키초A", channel: "airbnb", doneUntil: CURSOR },
    });
  });

  it.each([
    { status: "everything" },
    { channel: "expedia" },
    { status: ["done"] },
    { building: "가".repeat(121) },
    { doneUntil: "x".repeat(81) },
    { doneUntil: "" },
    { doneUntil: 3 },
  ])("목록: %j 거절", (query) => {
    expect(parseGuestConversationListQuery(query)).toEqual({ ok: false });
  });

  it("더 보기: 커서가 꼭 있어야 한다", () => {
    expect(parseGuestConversationMoreQuery({ status: "done" })).toEqual({ ok: false });
    expect(parseGuestConversationMoreQuery({ status: "done", cursor: CURSOR })).toEqual({
      ok: true,
      value: { status: "done", building: null, channel: null, cursor: CURSOR },
    });
  });

  it("검색: 글자 수 한도", () => {
    expect(parseGuestSearchRequest({ q: "kim" })).toEqual({ ok: true, value: { query: "kim", building: null, channel: null } });
    expect(parseGuestSearchRequest({})).toEqual({ ok: false });
    expect(parseGuestSearchRequest({ q: "a".repeat(GUEST_MESSAGES_LIMITS.searchQueryMaxLength + 1) })).toEqual({ ok: false });
    expect(parseGuestSearchRequest({ q: "kim", channel: "x" })).toEqual({ ok: false });
    expect(parseGuestSearchRequest({ q: "kim", building: null, channel: "airbnb" })).toMatchObject({ ok: true, value: { channel: "airbnb" } });
    // 모르는 칸은 무시한다 — 계약에 칸이 늘어도 옛 서버가 깨지지 않게(값은 어디에도 쓰지 않는다).
    expect(parseGuestSearchRequest({ q: "kim", extra: 1, organizationId: "x" })).toEqual({ ok: true, value: { query: "kim", building: null, channel: null } });
    expect(parseGuestSearchRequest(["kim"])).toEqual({ ok: false });
    expect(parseGuestSearchRequest({ q: 1 })).toEqual({ ok: false });
  });

  it("줄 다시 읽기: uuid 1~50개, 중복은 하나로 · 소문자로", () => {
    expect(parseGuestRowsRequest({ ids: [ID, ID.toUpperCase()] })).toEqual({
      ok: true,
      value: { ids: [ID], status: null, building: null, channel: null, doneCursor: null, doneHasMore: null },
    });
    expect(parseGuestRowsRequest({ ids: [ID], status: "all", doneCursor: CURSOR, doneHasMore: true })).toEqual({
      ok: true,
      value: { ids: [ID], status: "all", building: null, channel: null, doneCursor: CURSOR, doneHasMore: true },
    });
  });

  it.each([
    null,
    [],
    {},
    { ids: [] },
    { ids: "x" },
    { ids: ["not-a-uuid"] },
    { ids: [ID, 3] },
    { ids: Array.from({ length: 51 }, (_, i) => `22222222-2222-4222-8222-${String(i).padStart(12, "0")}`) },
    { ids: [ID], doneHasMore: "yes" },
    { ids: [ID], doneCursor: 1 },
    { ids: [ID], status: "nope" },
  ])("줄 다시 읽기: %j 거절", (body) => {
    expect(parseGuestRowsRequest(body)).toEqual({ ok: false });
  });

  it("대화 id 는 uuid 만(소문자로)", () => {
    expect(parseGuestConversationId(ID.toUpperCase())).toBe(ID);
    expect(parseGuestConversationId("1")).toBeNull();
    expect(parseGuestConversationId(`${ID}/x`)).toBeNull();
    expect(parseGuestConversationId(undefined)).toBeNull();
  });
});

describe("손님 메시지 읽기 — 주소", () => {
  const ID = "22222222-2222-4222-8222-222222222222";
  it("앱이 주소를 스스로 조립하지 않는다", () => {
    expect(guestConversationListPath({ status: "done", building: "아라키초 A", channel: null, doneUntil: null })).toBe(
      "/api/app/v1/guest-messages/conversations?status=done&building=%EC%95%84%EB%9D%BC%ED%82%A4%EC%B4%88%20A",
    );
    expect(guestConversationListPath({ status: null, building: null, channel: null, doneUntil: null })).toBe(
      "/api/app/v1/guest-messages/conversations",
    );
    expect(guestConversationMorePath({ status: "done", building: null, channel: "booking", cursor: `|${ID}` })).toBe(
      `/api/app/v1/guest-messages/conversations/more?status=done&channel=booking&cursor=${encodeURIComponent(`|${ID}`)}`,
    );
    expect(GUEST_SEARCH_PATH).toBe("/api/app/v1/guest-messages/search");
    expect(GUEST_ROWS_PATH).toBe("/api/app/v1/guest-messages/rows");
    expect(guestConversationPath(ID)).toBe(`/api/app/v1/guest-messages/conversations/${ID}`);
  });

  it("만든 주소는 파서가 그대로 받는다", () => {
    const path = guestConversationListPath({ status: "all", building: "A&B=C", channel: "direct", doneUntil: `|${ID}` });
    const params = Object.fromEntries(new URL(path, "http://x").searchParams);
    expect(parseGuestConversationListQuery(params)).toEqual({
      ok: true,
      value: { status: "all", building: "A&B=C", channel: "direct", doneUntil: `|${ID}` },
    });
  });
});

describe("손님 메시지 실시간 신호", () => {
  const ORG_A = "11111111-1111-4111-8111-111111111111";
  const ORG_B = "33333333-3333-4333-8333-333333333333";
  const CONV = "22222222-2222-4222-8222-222222222222";
  const ROW = "44444444-4444-4444-8444-444444444444";

  it("지금 회사의 신호만 받고 id 칸만 남긴다", () => {
    const payload = { table: "guest_messages", eventType: "INSERT", id: ROW, organization_id: ORG_A, conversation_id: CONV, body: "hello" };
    expect(parseGuestLiveSignal(payload, ORG_A)).toEqual({
      table: "guest_messages",
      eventType: "INSERT",
      id: ROW,
      conversationId: CONV,
      providerBookingId: null,
    });
    expect(parseGuestLiveSignal(payload, ORG_B)).toBeNull();
  });

  it("supabase-js 가 감싼 모양({payload})도 받는다", () => {
    const inner = { table: "guest_conversations", eventType: "UPDATE", id: CONV.toUpperCase(), organization_id: ORG_A, provider_booking_id: "B-1" };
    expect(parseGuestLiveSignal({ type: "broadcast", event: "change", payload: inner }, ORG_A)).toEqual({
      table: "guest_conversations",
      eventType: "UPDATE",
      id: CONV,
      conversationId: null,
      providerBookingId: "B-1",
    });
  });

  it.each([
    null,
    "x",
    { table: "profiles", eventType: "INSERT", id: ROW, organization_id: ORG_A },
    { table: "guest_messages", eventType: "DELETE", id: ROW, organization_id: ORG_A },
    { table: "guest_messages", eventType: "INSERT", id: "nope", organization_id: ORG_A },
    { table: "guest_messages", eventType: "INSERT", id: ROW },
  ])("%j 는 버린다", (payload) => {
    expect(parseGuestLiveSignal(payload, ORG_A)).toBeNull();
  });

  it("신호 → 다시 읽을 것(웹 화면과 같은 규칙)", () => {
    const base = { id: ROW, providerBookingId: null } as const;
    expect(guestLiveEffect({ ...base, table: "guest_conversations", eventType: "UPDATE", id: CONV, conversationId: null })).toEqual({
      listConversationId: CONV,
      threadConversationId: CONV,
      autoRunId: null,
      providerBookingId: null,
    });
    // 메시지 UPDATE(사진 사본)는 목록을 두드리지 않는다.
    expect(guestLiveEffect({ ...base, table: "guest_messages", eventType: "UPDATE", conversationId: CONV })).toEqual({
      listConversationId: null,
      threadConversationId: CONV,
      autoRunId: null,
      providerBookingId: null,
    });
    expect(guestLiveEffect({ ...base, table: "guest_messages", eventType: "INSERT", conversationId: CONV }).listConversationId).toBe(CONV);
    expect(guestLiveEffect({ ...base, table: "guest_message_outbox", eventType: "UPDATE", conversationId: CONV })).toEqual({
      listConversationId: CONV,
      threadConversationId: CONV,
      autoRunId: null,
      providerBookingId: null,
    });
    expect(guestLiveEffect({ table: "auto_message_runs", eventType: "INSERT", id: ROW, conversationId: null, providerBookingId: "B-1" })).toEqual({
      listConversationId: null,
      threadConversationId: null,
      autoRunId: ROW,
      providerBookingId: "B-1",
    });
  });
});

describe("근태 — 요청 파서", () => {
  const ID = "ABCDEF00-0000-4000-8000-000000000001";
  const location = { latitude: -90, longitude: 180, accuracy: null };
  const punch = { mode: "in", token: "qr", location, gpsError: null, basis: null };

  it("찍기: 아는 칸만 남긴다, basis 는 소문자로, 끝값 좌표 · 모르는 오차는 받는다", () => {
    expect(parseAttendancePunchRequest({ ...punch, basis: ID, organizationId: "x", at: "2026-01-01" })).toEqual({ ok: true, value: { ...punch, basis: ID.toLowerCase() } });
    expect(parseAttendancePunchRequest({ ...punch, token: null, location: null, gpsError: "denied" }).ok).toBe(true);
    expect(parseAttendancePunchRequest({ ...punch, token: "x".repeat(ATTENDANCE_TOKEN_MAX_LENGTH) }).ok).toBe(true);
  });

  it("찍기: basis 가 빠진 것은 null 이 아니다, 퇴근은 null 도 안 된다", () => {
    const { basis: _basis, ...without } = punch;
    void _basis;
    expect(parseAttendancePunchRequest(without)).toEqual({ ok: false });
    expect(parseAttendancePunchRequest({ ...punch, mode: "out" })).toEqual({ ok: false });
  });

  it("찍기: NaN · 무한대 · 범위 밖 좌표", () => {
    for (const over of [{ latitude: NaN }, { longitude: Infinity }, { latitude: 91 }, { accuracy: -1 }, { accuracy: undefined }]) {
      expect(parseAttendancePunchRequest({ ...punch, location: { ...location, ...over } })).toEqual({ ok: false });
    }
  });

  it("휴게 · 안내 답", () => {
    expect(parseAttendanceBreakRequest({ action: "end", sessionId: ID, breakCount: 2, at: "x" })).toEqual({ ok: true, value: { action: "end", sessionId: ID.toLowerCase(), breakCount: 2 } });
    expect(parseAttendanceReminderRequest({ response: "left_work", sessionId: ID })).toEqual({ ok: true, value: { response: "left_work" } });
    for (const breakCount of [undefined, null, -1, 1.5, NaN, "1"]) expect(parseAttendanceBreakRequest({ action: "end", sessionId: ID, breakCount })).toEqual({ ok: false });
    for (const body of [null, [], "x", {}]) expect([parseAttendanceBreakRequest(body).ok, parseAttendanceReminderRequest(body).ok]).toEqual([false, false]);
  });
});
