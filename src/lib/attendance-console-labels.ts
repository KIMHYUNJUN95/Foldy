// 근태 콘솔 표기 — 인증 방식 · 사람 · 날짜(2026-11-13). 화면마다 코드값 · 서로 다른 날짜 모양이 새지 않게 한 곳에 둔다.

import { memberTierEmploymentLabel, type MemberDescriptor, type MemberLabelCopy } from "@/lib/member-descriptor";

type MethodCopy = { methodGpsQr: string; methodGpsWifi: string; methodManual: string; methodFallback: string };

/** 인증 방식 코드 → 읽는 이름. 모르는 값은 코드를 그대로 보이지 않고 기본 라벨로. */
export function attendanceMethodLabel(method: string | null | undefined, c: MethodCopy): string {
  switch (method) {
    case "gps_qr":
    case "qr":
    case "qr_gps":
      return c.methodGpsQr;
    case "gps_wifi":
      return c.methodGpsWifi;
    case "manual":
      return c.methodManual;
    default:
      return c.methodFallback;
  }
}

/**
 * 근태 화면의 사람 표시 — 「단계 · 고용 형태」(17g §7-1). 둘 다 모르면 「—」. 활성 플랫폼 운영자는 단계 대신 「개발자」(J-D7, 서버가 정한 값).
 */
export function attendanceMemberLabel(member: MemberDescriptor, c: MemberLabelCopy): string {
  return memberTierEmploymentLabel(member, c);
}

/** 직원 상세 날짜 행의 「출근 → 퇴근」 — 빠진 쪽마다 맞는 문구(출근이 없는데 퇴근 문구가 나오던 것 고침, 2026-11-29). */
export function sessionTimeLabels(
  clockIn: string | null | undefined,
  clockOut: string | null | undefined,
  c: { missingIn: string; missingOut: string },
): { inLabel: string; inMissing: boolean; outLabel: string; outMissing: boolean } {
  return {
    inLabel: clockIn ?? c.missingIn,
    inMissing: clockIn == null,
    outLabel: clockOut ?? c.missingOut,
    outMissing: clockOut == null,
  };
}

/** 날짜 패널 「출퇴근」 한 줄 — 날짜 행과 같은 빠진 쪽 문구(출근이 없으면 「—」 대신 출근 미기록, 2026-11-29 리뷰). */
export function sessionInOutText(
  clockIn: string | null | undefined,
  clockOut: string | null | undefined,
  c: { missingIn: string; missingOut: string },
): string {
  const t = sessionTimeLabels(clockIn, clockOut, c);
  return `${t.inLabel} → ${t.outLabel}`;
}

function parseYmd(ymd: string): { y: number; m: number; d: number } | null {
  const hit = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  return hit ? { y: Number(hit[1]), m: Number(hit[2]), d: Number(hit[3]) } : null;
}

/** 「2026. 4. 1」(ko) · 「2026/4/1」(ja) · 「Apr 1, 2026」(en). */
export function formatAdminDate(ymd: string, localeTag: string): string {
  const p = parseYmd(ymd);
  if (!p) return ymd;
  if (localeTag.startsWith("ko")) return `${p.y}. ${p.m}. ${p.d}`;
  const date = new Date(Date.UTC(p.y, p.m - 1, p.d));
  if (localeTag.startsWith("ja")) return `${p.y}/${p.m}/${p.d}`;
  return new Intl.DateTimeFormat(localeTag, { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" }).format(date);
}

function md(ymd: string): string {
  const p = parseYmd(ymd);
  return p ? `${String(p.m).padStart(2, "0")}/${String(p.d).padStart(2, "0")}` : ymd;
}

/** 연차 기간 — 하루면 한 날짜, 아니면 「11/24 – 11/25」(en dash). */
export function formatLeaveRange(start: string, end: string): string {
  if (!end || start === end) return md(start);
  return `${md(start)} – ${md(end)}`;
}
