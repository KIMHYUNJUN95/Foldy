// G5 지원 접근 화면 모델 — 상태 5개 · 끝 = 승인 + 기간 · 회사 시간대 + 도시 · 홈 띠 서버 그림 · 닫기 쿠키 · 세 언어 문구 짝.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PlatformNoticeBannerList } from "@/components/shared/platform-notice-banner";
import { SupportAccessHomeBand } from "@/components/support-access/support-access-home-band";
import { getDictionary, locales } from "@/lib/i18n";
import {
  addDismissKeysToCookie,
  buildDismissCookie,
  parseDismissCookieValue,
  PLATFORM_NOTICE_DISMISS_COOKIE,
} from "@/lib/platform-notice-dismiss";
import {
  buildSupportAccessView,
  canManageSupportAccess,
  cityLabelForTimeZone,
  formatRemaining,
  supportAccessEndsAt,
  supportAccessStatus,
  type SupportAccessRow,
} from "@/lib/support-access";

const NOW = Date.parse("2026-12-14T06:00:00Z");
const row = (over: Partial<SupportAccessRow>): SupportAccessRow => ({
  grant_id: "g",
  operator_name: "Kim",
  reason: "예약 동기화 확인",
  status: "requested",
  display_status: "requested",
  requested_at: "2026-12-14T05:00:00Z",
  decided_at: null,
  expires_at: null,
  revoked_at: null,
  duration_hours: 4,
  decision_note: null,
  ...over,
});

describe("상태 5개", () => {
  it("DB 상태 → 화면 상태, 승인인데 끝 시각이 지나면 시간 끝남", () => {
    expect(supportAccessStatus(row({}), NOW)).toBe("requested");
    expect(supportAccessStatus(row({ status: "denied" }), NOW)).toBe("denied");
    expect(supportAccessStatus(row({ status: "revoked" }), NOW)).toBe("revoked");
    const approved = row({ status: "approved", decided_at: "2026-12-14T05:30:00Z", expires_at: "2026-12-14T09:30:00Z" });
    expect(supportAccessStatus(approved, NOW)).toBe("approved");
    expect(supportAccessStatus(approved, Date.parse("2026-12-14T09:30:00Z"))).toBe("expired");
    expect(supportAccessStatus(row({ status: "weird" }), NOW)).toBe("expired");
  });

  it("DB 가 시간 끝남이라고 한 요청은 대기가 아니라 기록으로(시간은 앱이 따로 세지 않는다)", () => {
    const lapsed = row({ grant_id: "lapsed", display_status: "expired", requested_at: "2026-12-13T05:00:00Z" });
    expect(supportAccessStatus(lapsed, NOW)).toBe("expired");
    const view = buildSupportAccessView([lapsed, row({ grant_id: "fresh" })], {
      now: NOW,
      timeZone: "Australia/Sydney",
      localeTag: "ko-KR",
      cityTemplate: "{time} {city}",
      city: "시드니",
    });
    expect(view.pending.map((i) => i.id)).toEqual(["fresh"]);
    expect(view.history.map((i) => [i.id, i.status, i.approvedAtText, i.endsAtText])).toEqual([["lapsed", "expired", null, null]]);
  });

  it("끝 = 승인 시각 + 기간(expires_at 이 없을 때) · 있으면 그 값", () => {
    expect(supportAccessEndsAt({ decided_at: "2026-12-14T05:30:00Z", expires_at: null, duration_hours: 4 })).toBe(Date.parse("2026-12-14T09:30:00Z"));
    expect(supportAccessEndsAt({ decided_at: "2026-12-14T05:30:00Z", expires_at: "2026-12-14T07:00:00Z", duration_hours: 4 })).toBe(Date.parse("2026-12-14T07:00:00Z"));
    expect(supportAccessEndsAt({ decided_at: null, expires_at: null, duration_hours: 4 })).toBeNull();
  });
});

describe("세 칸 나누기 · 회사 시간대", () => {
  const ctx = { now: NOW, timeZone: "Australia/Sydney", localeTag: "ko-KR", cityTemplate: "{time} {city}", city: "시드니" };
  it("대기 · 열림 · 기록으로 나누고 시각에 도시 이름이 붙는다(회사 시간대로)", () => {
    const view = buildSupportAccessView(
      [
        row({ grant_id: "p" }),
        row({ grant_id: "o", status: "approved", decided_at: "2026-12-14T05:30:00Z", expires_at: "2026-12-14T09:30:00Z" }),
        row({ grant_id: "h", status: "denied", decided_at: "2026-12-14T05:40:00Z" }),
      ],
      ctx,
    );
    expect(view.pending.map((i) => i.id)).toEqual(["p"]);
    expect(view.open.map((i) => i.id)).toEqual(["o"]);
    expect(view.history.map((i) => i.id)).toEqual(["h"]);
    // 09:30Z = 시드니(UTC+11) 20:30
    expect(view.open[0]!.endsAtText).toBe("20:30 시드니");
  });

  it("도시 이름: 사전에 있으면 그것, 없으면 시간대 끝 이름", () => {
    const cities = getDictionary("ko").supportAccess.cities;
    expect(cityLabelForTimeZone("Asia/Tokyo", cities)).toBe(cities["Asia/Tokyo"]);
    expect(cityLabelForTimeZone("America/Argentina/Buenos_Aires", {})).toBe("Buenos Aires");
  });

  it("남은 시간 글자", () => {
    const c = getDictionary("en").supportAccess;
    expect(formatRemaining(NOW + 3 * 3_600_000 + 12 * 60_000, NOW, c)).toBe("3h 12m");
    expect(formatRemaining(NOW - 1, NOW, c)).toBeNull();
  });
});

describe("어드민 단계만", () => {
  const s = (orgTier: string | null, platformOperator = false, supportMode: unknown = null) => ({ user: { orgTier, platformOperator }, supportMode });
  it("어드민만 true — 매니저 · 직원 · 운영자 · 지원 보기는 false", () => {
    expect(canManageSupportAccess(s("admin"))).toBe(true);
    expect(canManageSupportAccess(s("manager"))).toBe(false);
    expect(canManageSupportAccess(s("staff"))).toBe(false);
    expect(canManageSupportAccess(s(null))).toBe(false);
    expect(canManageSupportAccess(s("admin", true))).toBe(false);
    expect(canManageSupportAccess(s("admin", false, { grantId: "g" }))).toBe(false);
  });
});

describe("홈 띠 ① — 서버가 첫 그림부터 그린다", () => {
  it("이름 · 이유(한 줄) · 기간을 한 줄로, 여러 건이면 외 N건, 링크는 받은 주소", () => {
    const copy = getDictionary("ko").supportAccess;
    const view = buildSupportAccessView([row({ grant_id: "a", reason: "첫 줄\n둘째 줄" }), row({ grant_id: "b" })], {
      now: NOW, timeZone: "Asia/Tokyo", localeTag: "ko-KR", cityTemplate: "{time} {city}", city: "도쿄",
    });
    const html = renderToStaticMarkup(createElement(SupportAccessHomeBand, { copy, href: "/admin/settings/support-access", pending: view.pending }));
    expect(html).toContain('href="/admin/settings/support-access"');
    expect(html).toContain("Foldy 지원 접근 요청 · Kim · 첫 줄 둘째 줄 (4시간)");
    expect(html).toContain("외 1건");
  });

  it("대기가 없으면 아무것도 안 그린다", () => {
    const copy = getDictionary("ko").supportAccess;
    expect(renderToStaticMarkup(createElement(SupportAccessHomeBand, { copy, href: "/x", pending: [] }))).toBe("");
  });
});

describe("Foldy 안내 띠 CLS — 서버 첫 그림에 자리가 있다(결정 1)", () => {
  const copy = { region: "Foldy 안내", dismiss: "닫기", severityInfo: "알림", severityWarning: "주의", severityCritical: "중요" };
  it("서버 그림(React 서버 렌더, 저장소 없음)에서 안내가 그려진다 — 예전엔 비어 있다가 붙은 뒤 나타났다", () => {
    const html = renderToStaticMarkup(
      createElement(PlatformNoticeBannerList, { copy, notices: [{ id: "n1", title: "점검 안내", body: "내용", severity: "info", updatedAt: "2026-12-14T01:00:00Z" }] }),
    );
    expect(html).toContain("점검 안내");
  });
});

describe("닫기 쿠키 — 서버가 닫은 안내를 안다", () => {
  const key = "foldy.platformNotice.dismissed.n1.2026-12-14T01:00:00Z";
  it("만들고 읽으면 같은 키, 이상한 값은 빈 목록", () => {
    const cookie = buildDismissCookie([key]);
    expect(cookie.startsWith(`${PLATFORM_NOTICE_DISMISS_COOKIE}=`)).toBe(true);
    const raw = cookie.split(";")[0]!.slice(PLATFORM_NOTICE_DISMISS_COOKIE.length + 1);
    expect(parseDismissCookieValue(raw).has(key)).toBe(true);
    expect(parseDismissCookieValue("%E0%A4%A").size).toBe(0);
    expect(parseDismissCookieValue(undefined).size).toBe(0);
  });

  it("document.cookie 에 합쳐 쓰고 12개까지만 남긴다", () => {
    const doc = { cookie: "" };
    addDismissKeysToCookie(doc, [key]);
    expect(doc.cookie).toContain(PLATFORM_NOTICE_DISMISS_COOKIE);
    const many = Array.from({ length: 15 }, (_, i) => `foldy.platformNotice.dismissed.n${i}.t`);
    expect(parseDismissCookieValue(buildDismissCookie(many).split(";")[0]!.slice(PLATFORM_NOTICE_DISMISS_COOKIE.length + 1)).size).toBe(12);
  });
});

describe("supportAccess 문구 — ko · ja · en 같은 키 · 함수 값 없음", () => {
  const keysOf = (l: (typeof locales)[number]) => Object.keys(getDictionary(l).supportAccess).sort();
  it.each(locales)("%s: 키가 ko 와 같고 모두 비어 있지 않다", (locale) => {
    expect(keysOf(locale)).toEqual(keysOf("ko"));
    for (const [k, v] of Object.entries(getDictionary(locale).supportAccess)) {
      if (k === "cities") continue;
      expect(typeof v, `${locale}.${k}`).toBe("string");
      expect((v as string).trim().length, `${locale}.${k}`).toBeGreaterThan(0);
    }
  });
  it("ja 는 「アドミン」, ko 에는 한자가 없다", () => {
    expect(JSON.stringify(getDictionary("ja").supportAccess)).toContain("アドミン");
    expect(JSON.stringify(getDictionary("ko").supportAccess)).not.toMatch(/[一-鿿]/);
  });
  it("도시 이름 사전도 세 언어가 같은 시간대를 가진다", () => {
    const zones = (l: (typeof locales)[number]) => Object.keys(getDictionary(l).supportAccess.cities).sort();
    expect(zones("ja")).toEqual(zones("ko"));
    expect(zones("en")).toEqual(zones("ko"));
  });
});
