import type { CleaningAssignCopy } from "@/lib/cleaning-assign-i18n";
import { fill } from "@/lib/cleaning-assign-i18n";

/** 청소 배정 화면 공용 표시 함수 — 날짜 키(YYYY-MM-DD)만 다루므로 UTC 로 그린다(시각 없음 · 도쿄 날짜 그대로). */

const tag = (locale: string) => (locale === "ko" ? "ko-KR" : locale === "ja" ? "ja-JP" : "en-US");

function utc(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

/** 「10월 21일 (수)」 · 「10月21日(水)」 · 「Wed, Oct 21」 */
export function dayLabel(date: string, locale: string): string {
  return new Intl.DateTimeFormat(tag(locale), { day: "numeric", month: "long", timeZone: "UTC", weekday: "short" }).format(utc(date));
}

/** 「10/21」 */
export function shortDate(date: string): string {
  const [, m, d] = date.split("-");
  return `${Number(m)}/${Number(d)}`;
}

/** 「2026년 11월」 */
export function monthTitle(ym: string, locale: string): string {
  return new Intl.DateTimeFormat(tag(locale), { month: "long", timeZone: "UTC", year: "numeric" }).format(utc(`${ym}-01`));
}

/** 「11월」 · 「11月」 · 「November」 */
export function monthName(ym: string, locale: string): string {
  return new Intl.DateTimeFormat(tag(locale), { month: "long", timeZone: "UTC" }).format(utc(`${ym}-01`));
}

export function weekdayShort(date: string, locale: string): string {
  return new Intl.DateTimeFormat(tag(locale), { timeZone: "UTC", weekday: "short" }).format(utc(date));
}

type CheckInRoom = { hasTurnover: boolean; arrivingGuests: number | null; arrivingGuestName: string | null; nextCheckInDate: string | null; nextGuests: number | null; nextGuestName: string | null };

/**
 * 방의 체크인 한 줄 — 「오늘 체크인 2명 · 손님 이름」 · 「다음 체크인 10/24 · 3명 · 손님 이름」 · 「체크인 없음」(30일 안에 없음).
 * 하루 보기 · 오늘 내 방이 같이 쓴다.
 */
export function checkInText(
  room: CheckInRoom,
  copy: CleaningAssignCopy,
): string {
  if (room.hasTurnover) {
    return [room.arrivingGuests ? fill(copy.turnover, { n: room.arrivingGuests }) : copy.turnoverUnknown, room.arrivingGuestName].filter(Boolean).join(" · ");
  }
  if (room.nextCheckInDate) {
    return [fill(copy.nextCheckin, { date: shortDate(room.nextCheckInDate) }), room.nextGuests ? fill(copy.guestsN, { n: room.nextGuests }) : null, room.nextGuestName]
      .filter(Boolean)
      .join(" · ");
  }
  return copy.noCheckin;
}

/**
 * 모바일 현황판 목록의 짧은 체크인 글 — 「오늘 체크인 · 4명」 · 「12/16 체크인 · 4명」. 이름 길이에 따라 줄 높이가 달라지지 않게
 * 손님 이름은 넣지 않는다(눌러서 여는 담당 넣기에 `checkInText` 로 나온다). 날짜의 빗금 뒤에는 줄바꿈 금지 글자를 둔다.
 */
export function boardCheckInText(room: CheckInRoom, copy: CleaningAssignCopy): string {
  if (!room.hasTurnover && !room.nextCheckInDate) return copy.noCheckin;
  const when = room.hasTurnover ? copy.boardCheckinToday : fill(copy.boardCheckinOn, { date: shortDate(room.nextCheckInDate!).replace("/", "/\u2060") });
  const guests = room.hasTurnover ? room.arrivingGuests : room.nextGuests;
  return guests ? `${when} · ${fill(copy.guestsN, { n: guests })}` : when;
}

export function agoText(iso: string, now: number, copy: CleaningAssignCopy): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (minutes < 1) return copy.agoJustNow;
  if (minutes < 60) return fill(copy.agoMin, { n: minutes });
  if (minutes < 60 * 24) return fill(copy.agoHour, { n: Math.round(minutes / 60) });
  return fill(copy.agoDay, { n: Math.round(minutes / 1440) });
}

/** 사람 역할 글자. `isDeveloper`(활성 플랫폼 운영자, 0-J J-D7)면 「개발자」 — 표시만, 판정은 role 그대로. */
export function roleLabel(role: string, copy: CleaningAssignCopy, isDeveloper?: boolean): string {
  if (isDeveloper) return copy.roleDeveloper;
  if (role === "part_time_staff") return copy.rolePart;
  if (role === "staff") return copy.roleLeader;
  if (role === "field_manager") return copy.roleManager;
  return copy.roleStaff;
}

export function timeLabel(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

/** 「09:45」 — 시간 고르기 값. */
export function timeValue(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

const TOKYO_PARTS = new Intl.DateTimeFormat("en-US", { day: "numeric", hour: "numeric", hourCycle: "h23", minute: "2-digit", month: "numeric", timeZone: "Asia/Tokyo" });

/**
 * 시각(ISO) → 도쿄 「9:01」 · 「10/21 9:01」. 숫자로만 만든다 — `toLocaleString(locale)` 은 서버(Node)와 브라우저의 언어 데이터가 달라
 * 「오전 9:01」 / 「AM 9:01」로 갈려 하이드레이션이 어긋난다(2026-10-21 발견).
 */
export function tokyoTime(iso: string, withDate = false): string {
  const parts = Object.fromEntries(TOKYO_PARTS.formatToParts(new Date(iso)).map((part) => [part.type, part.value]));
  const time = `${Number(parts.hour)}:${parts.minute}`;
  return withDate ? `${parts.month}/${parts.day} ${time}` : time;
}

export function yen(value: number): string {
  return `¥${Math.round(value).toLocaleString("en-US")}`;
}
