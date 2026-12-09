import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// 서버 그림은 닫은 목록이 null 이라 아무것도 안 그린다 — 붙은 뒤 모습을 보려고 스냅샷 함수를 바로 부른다.
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, useSyncExternalStore: (_sub: unknown, get: () => unknown) => get() };
});

import { PlatformNoticeBannerList } from "@/components/shared/platform-notice-banner";
import type { PlatformNoticeBanner } from "@/lib/platform-notices";

const copy = { region: "Foldy 안내", dismiss: "닫기", severityInfo: "알림", severityWarning: "주의", severityCritical: "중요" };
const base = { body: "내용", updatedAt: "2026-12-10T01:00:00Z" };
const notices: PlatformNoticeBanner[] = [
  { id: "i", title: "정보", severity: "info", ...base },
  { id: "w", title: "경고", severity: "warning", ...base },
  { id: "c", title: "긴급", severity: "critical", ...base },
];

function html(list: readonly PlatformNoticeBanner[]) {
  return renderToStaticMarkup(createElement(PlatformNoticeBannerList, { copy, notices: list }));
}

describe("Foldy 안내 띠 그림", () => {
  it("role=alert 는 critical 하나뿐 — info · warning 은 이름 붙은 region", () => {
    const out = html(notices);
    expect(out.match(/role="alert"/g)).toHaveLength(1);
    expect(out).toMatch(/data-severity="critical"[^>]*role="alert"|role="alert"[^>]*data-severity="critical"/);
    expect(out).toContain('aria-label="알림: 정보"');
    expect(out).toContain('aria-label="주의: 경고"');
  });

  it("닫기 단추에 이름이 있고 색은 토큰이다(헥스 직접 쓰기 없음)", () => {
    const out = html(notices);
    expect(out.match(/aria-label="닫기"/g)).toHaveLength(3);
    expect(out).toContain("var(--notice-info-bg)");
    expect(out).not.toMatch(/#[0-9a-fA-F]{6}/);
  });

  it("안내가 없으면 아무것도 그리지 않는다", () => {
    expect(html([])).toBe("");
  });
});
