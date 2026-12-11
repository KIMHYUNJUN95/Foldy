// 퇴근 미등록 안내 문구의 시각은 회사 설정(reference_time)을 따른다 — 18:30 을 문구에 박지 않는다(2026-12-11).
import { describe, expect, it } from "vitest";

import { getDictionary, locales } from "@/lib/i18n";

describe("attendance.reminderBody — {time} 자리표시자", () => {
  it.each(locales)("%s: 문자열 + {time}, 18:30 고정 없음", (locale) => {
    const body = getDictionary(locale).attendance.reminderBody as unknown;
    expect(typeof body).toBe("string");
    expect(body).toContain("{time}");
    expect(body).not.toContain("18:30");
  });
});
