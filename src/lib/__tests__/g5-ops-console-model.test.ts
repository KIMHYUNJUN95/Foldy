import { describe, expect, it } from "vitest";
import {
  canStartSupportView,
  formatOpsDate,
  formatOpsDateRange,
  formatOrgTime,
  opsAccessEndsAt,
  opsAccessStatus,
  opsCurrencyShort,
  opsNoticePhase,
  opsTimeZoneShort,
  type OpsAccessGrantRow,
} from "@/lib/ops-console";

// G5 운영자 콘솔 순수 규칙 — 내 요청 상태 5개 · 끝 = 승인 + 기간 · 날짜 표시(올해면 연도 생략 · 회사 시간대).

const HOUR = 3_600_000;
const T0 = Date.parse("2026-12-14T01:00:00Z");

function grant(over: Partial<OpsAccessGrantRow>): OpsAccessGrantRow {
  return {
    grant_id: "g",
    organization_id: "o",
    organization_name: "Alpha Stay",
    status: "requested",
    display_status: "requested",
    reason: "sync error",
    duration_hours: 4,
    requested_at: new Date(T0 - HOUR).toISOString(),
    decided_at: null,
    expires_at: null,
    revoked_at: null,
    decision_note: null,
    ...over,
  };
}

describe("비상 접근 상태", () => {
  it("요청 · 거절 · 어드민이 닫음은 그대로", () => {
    expect(opsAccessStatus(grant({}), T0)).toBe("requested");
    expect(opsAccessStatus(grant({ status: "denied", display_status: "denied", decided_at: new Date(T0).toISOString() }), T0)).toBe("denied");
    expect(
      opsAccessStatus(grant({ status: "revoked", display_status: "revoked", decided_at: new Date(T0).toISOString(), revoked_at: new Date(T0 + HOUR).toISOString() }), T0 + 2 * HOUR),
    ).toBe("revoked");
  });

  it("승인 + 기간 안이면 승인됨, 지나면 시간 끝남 — DB 가 expired 라고 하면 그대로", () => {
    const approved = grant({ status: "approved", display_status: "approved", decided_at: new Date(T0).toISOString(), expires_at: new Date(T0 + 4 * HOUR).toISOString() });
    expect(opsAccessStatus(approved, T0 + HOUR)).toBe("approved");
    expect(opsAccessStatus(approved, T0 + 5 * HOUR)).toBe("expired");
    expect(opsAccessStatus({ ...approved, display_status: "expired" }, T0 + HOUR)).toBe("expired");
  });

  it("「보기」는 승인되고 안 끝난 요청만", () => {
    const approved = grant({ status: "approved", display_status: "approved", decided_at: new Date(T0).toISOString(), expires_at: new Date(T0 + 4 * HOUR).toISOString() });
    expect(canStartSupportView(approved, T0 + HOUR)).toBe(true);
    expect(canStartSupportView(approved, T0 + 5 * HOUR)).toBe(false);
    expect(canStartSupportView(grant({}), T0)).toBe(false);
  });
});

describe("끝 시각 = 승인 + 기간", () => {
  it("승인 시각 + duration_hours", () => {
    expect(opsAccessEndsAt(grant({ status: "approved", decided_at: new Date(T0).toISOString(), duration_hours: 6 }))).toBe(T0 + 6 * HOUR);
  });
  it("어드민이 먼저 닫았으면 닫은 시각", () => {
    expect(
      opsAccessEndsAt(grant({ status: "revoked", decided_at: new Date(T0).toISOString(), duration_hours: 6, revoked_at: new Date(T0 + 2 * HOUR).toISOString() })),
    ).toBe(T0 + 2 * HOUR);
  });
  it("승인 전 · 거절은 끝이 없다", () => {
    expect(opsAccessEndsAt(grant({}))).toBeNull();
    expect(opsAccessEndsAt(grant({ status: "denied", decided_at: new Date(T0).toISOString() }))).toBeNull();
  });
});

describe("날짜 표시", () => {
  const now = Date.parse("2026-12-14T03:00:00Z");
  it("올해 날짜는 연도를 뺀다 · 다른 해는 넣는다", () => {
    expect(formatOpsDate("2026-03-05T03:00:00Z", { locale: "en", now, timeZone: "UTC" })).toBe("Mar 5");
    expect(formatOpsDate("2025-03-05T03:00:00Z", { locale: "en", now, timeZone: "UTC" })).toBe("Mar 5, 2025");
    expect(formatOpsDate("nope", { locale: "en", now })).toBeNull();
  });
  it("회사 시간대 기준 날짜 — 같은 순간도 시간대에 따라 날이 다르다", () => {
    const iso = "2026-06-30T20:00:00Z";
    expect(formatOpsDate(iso, { locale: "en", now, timeZone: "America/Los_Angeles" })).toBe("Jun 30");
    expect(formatOpsDate(iso, { locale: "en", now, timeZone: "Australia/Sydney" })).toBe("Jul 1");
  });
  it("기간은 「시작 – 끝」", () => {
    expect(formatOpsDateRange("2026-12-15T00:00:00Z", "2026-12-20T00:00:00Z", { locale: "en", now, timeZone: "UTC" })).toBe("Dec 15 – Dec 20");
  });
  it("회사 시각은 그 시간대 시각 + 도시 이름", () => {
    const text = formatOrgTime("2026-12-14T02:30:00Z", {
      timeZone: "Australia/Sydney",
      locale: "en",
      now,
      cities: { "Australia/Sydney": "Sydney" },
      template: "{time} {city}",
    });
    expect(text).toBe("13:30 Sydney");
  });
  it("시간대 · 통화 짧은 꼴 — 도시 · 오프셋 / 기호 + 코드", () => {
    expect(opsTimeZoneShort("Australia/Sydney", { "Australia/Sydney": "Sydney" }, now)).toBe("Sydney · GMT+11");
    expect(opsCurrencyShort("AUD", "en")).toBe("$ AUD");
    expect(opsCurrencyShort("XXX", "en")).toBe("XXX");
  });
  it("안내 기간 상태", () => {
    expect(opsNoticePhase("2026-12-15T00:00:00Z", "2026-12-20T00:00:00Z", now)).toBe("scheduled");
    expect(opsNoticePhase("2026-12-10T00:00:00Z", "2026-12-20T00:00:00Z", now)).toBe("active");
    expect(opsNoticePhase("2026-12-01T00:00:00Z", "2026-12-10T00:00:00Z", now)).toBe("ended");
  });
});
