import { describe, expect, it } from "vitest";

import {
  attendanceMethodLabel,
  attendanceMemberLabel,
  formatAdminDate,
  formatLeaveRange,
  sessionInOutText,
  sessionTimeLabels,
} from "@/lib/attendance-console-labels";
import { LONG_SHIFT_SEC, reviewReason, type ReviewReasonInput } from "@/lib/attendance-review-reason";
import { getDictionary, locales } from "@/lib/i18n";
import { EMPTY_MEMBER_DESCRIPTOR, type MemberDescriptor } from "@/lib/member-descriptor";

const base: ReviewReasonInput = {
  status: "completed",
  clockOutLabel: "18:00",
  paidDurationSec: 8 * 3600,
  isAbnormal: false,
  correctionStatus: null,
};

describe("reviewReason", () => {
  it("퇴근 없는 열린 세션은 퇴근 미기록", () => {
    expect(reviewReason({ ...base, status: "open", clockOutLabel: null, paidDurationSec: null })).toBe("clockout_missing");
    expect(reviewReason({ ...base, status: "abandoned", clockOutLabel: null, paidDurationSec: null })).toBe("clockout_missing");
  });
  it("열린 정정 요청", () => {
    expect(reviewReason({ ...base, correctionStatus: "requested" })).toBe("correction_pending");
    expect(reviewReason({ ...base, correctionStatus: "in_review" })).toBe("correction_pending");
  });
  it("12시간 넘으면 장시간, 딱 12시간은 아님", () => {
    expect(reviewReason({ ...base, paidDurationSec: LONG_SHIFT_SEC + 60 })).toBe("long_shift");
    expect(reviewReason({ ...base, paidDurationSec: LONG_SHIFT_SEC })).toBe("review");
  });
  it("이상 감지 · 퇴근 없는 닫힌 세션 · 나머지", () => {
    expect(reviewReason({ ...base, isAbnormal: true })).toBe("abnormal");
    expect(reviewReason({ ...base, status: "invalid", clockOutLabel: null, paidDurationSec: null })).toBe("incomplete");
    expect(reviewReason(base)).toBe("review");
  });
});

describe("attendanceMethodLabel", () => {
  for (const locale of locales) {
    const c = getDictionary(locale).admin.attendanceConsole;
    it(`${locale}: 모든 값에 읽는 이름, 코드는 새지 않고 모르는 값은 수동이 아님`, () => {
      expect(attendanceMethodLabel("totally_new_method", c)).not.toBe(c.methodManual);
      expect(attendanceMethodLabel(null, c)).toBe(c.methodFallback);
      for (const m of ["gps_qr", "gps_wifi", "manual", "qr", null, "totally_new_method"]) {
        const label = attendanceMethodLabel(m, c);
        expect(label).toBeTruthy();
        expect(label).not.toMatch(/gps_|_qr|totally/);
      }
    });
  }
  it("ko 표기", () => {
    const c = getDictionary("ko").admin.attendanceConsole;
    expect(attendanceMethodLabel("gps_wifi", c)).toBe("위치 확인 + Wi-Fi");
    expect(attendanceMethodLabel("gps_qr", c)).toBe("위치 확인 + QR");
  });
});

describe("attendanceMemberLabel — 「단계 · 고용 형태」(17g §7-1)", () => {
  const member = (over: Partial<MemberDescriptor> = {}): MemberDescriptor => ({ ...EMPTY_MEMBER_DESCRIPTOR, ...over });
  it("단계 · 고용 형태, 둘 다 모르면 대시", () => {
    const c = getDictionary("ko").admin.users.console;
    expect(attendanceMemberLabel(member({ tier: "staff", employmentType: "hourly" }), c)).toBe("스태프 · 아르바이트");
    expect(attendanceMemberLabel(member({ tier: "manager", employmentType: "salaried" }), c)).toBe("매니저 · 정직원");
    expect(attendanceMemberLabel(member({ tier: "admin" }), c)).toBe("어드민");
    expect(attendanceMemberLabel(member(), c)).toBe("—");
  });
  it("모든 로캘에서 코드(`_`)를 찍지 않는다", () => {
    for (const locale of locales) {
      const c = getDictionary(locale).admin.users.console;
      for (const tier of ["admin", "manager", "staff"] as const) {
        expect(attendanceMemberLabel(member({ tier, employmentType: "hourly" }), c)).not.toContain("_");
      }
    }
  });
  it("활성 플랫폼 운영자(isDeveloper)면 단계 대신 「개발자」 — 세 언어(0-J J-D7)", () => {
    for (const [locale, word] of [["ko", "개발자"], ["ja", "開発者"], ["en", "Developer"]] as const) {
      const c = getDictionary(locale).admin.users.console;
      expect(attendanceMemberLabel(member({ tier: "admin", isDeveloper: true }), c)).toBe(word);
    }
  });
});

describe("날짜 표기", () => {
  it("적용 시작일은 로캘 자연 형식", () => {
    expect(formatAdminDate("2026-04-01", "ko-KR")).toBe("2026. 4. 1");
    expect(formatAdminDate("2026-04-01", "ja-JP")).toBe("2026/4/1");
    expect(formatAdminDate("2026-04-01", "en-US")).toBe("Apr 1, 2026");
  });
  it("연차 기간: 같은 날은 한 날짜, 범위는 en dash", () => {
    expect(formatLeaveRange("2026-11-24", "2026-11-24")).toBe("11/24");
    expect(formatLeaveRange("2026-11-24", "2026-11-25")).toBe("11/24 – 11/25");
  });
});

describe("sessionTimeLabels — 직원 상세 날짜 행 출근 → 퇴근", () => {
  for (const locale of locales) {
    const c = getDictionary(locale).admin.attendanceConsole;
    it(`${locale}: 출근이 없으면 출근 미기록, 퇴근이 없으면 퇴근 미기록 문구`, () => {
      expect(sessionTimeLabels(null, "18:00", c)).toEqual({ inLabel: c.missingIn, inMissing: true, outLabel: "18:00", outMissing: false });
      expect(sessionTimeLabels("09:00", null, c)).toEqual({ inLabel: "09:00", inMissing: false, outLabel: c.missingOut, outMissing: true });
      expect(c.missingIn).toBeTruthy();
      expect(c.missingIn).not.toBe(c.missingOut);
    });
  }
});

describe("sessionInOutText — 날짜 패널 출퇴근 한 줄(날짜 행과 같은 규칙)", () => {
  for (const locale of locales) {
    const c = getDictionary(locale).admin.attendanceConsole;
    it(`${locale}: 출근이 없으면 「—」 가 아니라 출근 미기록 문구`, () => {
      expect(sessionInOutText(null, "18:00", c)).toBe(`${c.missingIn} → 18:00`);
      expect(sessionInOutText(null, "18:00", c)).not.toContain("—");
      expect(sessionInOutText("09:00", null, c)).toBe(`09:00 → ${c.missingOut}`);
      expect(sessionInOutText("09:00", "18:00", c)).toBe("09:00 → 18:00");
    });
  }
});
