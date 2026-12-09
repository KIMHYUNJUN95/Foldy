import { describe, expect, it } from "vitest";
import {
  isPlatformNoticeActive,
  pickPlatformNoticeText,
  platformNoticeDismissKey,
  selectPlatformNoticeBanners,
  validatePlatformNoticeInput,
  type PlatformNoticeInput,
  type PlatformNoticeRow,
} from "@/lib/platform-notices";

const NOW = new Date("2026-12-11T00:00:00Z");

function row(over: Partial<PlatformNoticeRow> = {}): PlatformNoticeRow {
  return {
    id: "n1",
    title_ko: "제목",
    title_ja: "題名",
    title_en: "Title",
    body_ko: "본문",
    body_ja: "本文",
    body_en: "Body",
    severity: "info",
    starts_at: "2026-12-10T00:00:00Z",
    ends_at: "2026-12-12T00:00:00Z",
    updated_at: "2026-12-10T01:00:00Z",
    ...over,
  };
}

describe("기간 판정", () => {
  it("시작 포함 · 끝 제외", () => {
    expect(isPlatformNoticeActive(row(), NOW)).toBe(true);
    expect(isPlatformNoticeActive(row({ starts_at: NOW.toISOString() }), NOW)).toBe(true);
    expect(isPlatformNoticeActive(row({ ends_at: NOW.toISOString() }), NOW)).toBe(false);
    expect(isPlatformNoticeActive(row({ starts_at: "2026-12-11T00:00:01Z" }), NOW)).toBe(false);
    expect(isPlatformNoticeActive(row({ starts_at: "nope" }), NOW)).toBe(false);
  });

  it("기간 밖 · 모르는 심각도는 띠에서 빠진다", () => {
    const rows = [
      row({ id: "old", ends_at: "2026-12-10T12:00:00Z" }),
      row({ id: "future", starts_at: "2026-12-20T00:00:00Z", ends_at: "2026-12-21T00:00:00Z" }),
      row({ id: "weird", severity: "boom" }),
      row({ id: "ok" }),
    ];
    expect(selectPlatformNoticeBanners(rows, "ko", NOW).map((b) => b.id)).toEqual(["ok"]);
  });

  it("심각한 것 먼저 · 같으면 늦게 시작한 것 먼저 · 개수 제한", () => {
    const rows = [
      row({ id: "i1", starts_at: "2026-12-10T00:00:00Z" }),
      row({ id: "c1", severity: "critical", starts_at: "2026-12-09T00:00:00Z" }),
      row({ id: "i2", starts_at: "2026-12-10T06:00:00Z" }),
      row({ id: "w1", severity: "warning" }),
    ];
    expect(selectPlatformNoticeBanners(rows, "en", NOW, 3).map((b) => b.id)).toEqual(["c1", "w1", "i2"]);
  });
});

describe("언어 고르기", () => {
  it("세션 언어 글을 쓰고, 모르는 언어는 en", () => {
    expect(pickPlatformNoticeText(row(), "ja")).toEqual({ title: "題名", body: "本文" });
    expect(pickPlatformNoticeText(row(), "ko")).toEqual({ title: "제목", body: "본문" });
    expect(pickPlatformNoticeText(row(), "fr")).toEqual({ title: "Title", body: "Body" });
  });

  it("그 언어 글이 비면 en → ko 로", () => {
    expect(pickPlatformNoticeText(row({ title_ja: " " }), "ja").title).toBe("Title");
    expect(pickPlatformNoticeText(row({ title_ja: "", title_en: "" }), "ja").title).toBe("제목");
  });
});

describe("닫기 저장 키", () => {
  it("안내 id 마다 다른 키", () => {
    expect(platformNoticeDismissKey("a", "t")).not.toBe(platformNoticeDismissKey("b", "t"));
    expect(platformNoticeDismissKey("a", "t")).toContain("a");
  });

  it("고치면(updated_at 이 달라지면) 키가 달라져 다시 보인다", () => {
    expect(platformNoticeDismissKey("a", "2026-12-10T01:00:00Z")).not.toBe(platformNoticeDismissKey("a", "2026-12-10T02:00:00Z"));
  });

  it("배너 값에 updatedAt 이 실린다", () => {
    const [banner] = selectPlatformNoticeBanners([row()], "ko", NOW);
    expect(banner.updatedAt).toBe("2026-12-10T01:00:00Z");
  });
});

describe("운영자 입력 검사", () => {
  const good: PlatformNoticeInput = {
    titleKo: "점검",
    titleJa: "メンテ",
    titleEn: "Maintenance",
    bodyKo: "내용",
    bodyJa: "内容",
    bodyEn: "Details",
    severity: "warning",
    startsAt: "2026-12-11T00:00:00Z",
    endsAt: "2026-12-12T00:00:00Z",
  };

  it("정상 입력은 값으로 바뀐다", () => {
    const r = validatePlatformNoticeInput(good);
    expect(r.ok && r.values.severity).toBe("warning");
    expect(r.ok && r.values.starts_at).toBe("2026-12-11T00:00:00.000Z");
  });

  it.each([
    [{ titleJa: "  " }, "missing_text"],
    [{ bodyEn: "" }, "missing_text"],
    [{ titleKo: "\u3000\u3000" }, "missing_text"],
    [{ titleKo: "\u200B\u200B" }, "missing_text"],
    [{ bodyEn: "\uFEFF" }, "missing_text"],
    [{ bodyKo: "\u200B\uFEFF \n" }, "missing_text"],
    [{ bodyKo: "\n\n \t\r\n" }, "missing_text"],
    [{ bodyJa: "\u3000\n\u3000" }, "missing_text"],
    [{ bodyEn: " ".repeat(1000) + "a" + " ".repeat(1000) }, "text_too_long"],
    [{ titleKo: "x".repeat(121) }, "text_too_long"],
    [{ bodyKo: "x".repeat(1001) }, "text_too_long"],
    [{ severity: "loud" }, "bad_severity"],
    [{ startsAt: "abc" }, "bad_dates"],
    [{ endsAt: "2026-12-11T00:00:00Z" }, "bad_range"],
    [{ endsAt: "2026-12-10T00:00:00Z" }, "bad_range"],
  ] as const)("거절 %j → %s", (over, error) => {
    expect(validatePlatformNoticeInput({ ...good, ...over })).toEqual({ ok: false, error });
  });
});
