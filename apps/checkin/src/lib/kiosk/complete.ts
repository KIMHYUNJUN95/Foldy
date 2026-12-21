// 태블릿 「체크인 완료」 판정(DB 없음 — 테스트로 덮는다). 44 FR-K04 · K13 · K16, 16 §5-4.
import { nameMatchesProve, heldByOther, passportNumberConflict } from "./find";
import { parseMrzStrip } from "./mrz";
import { roomForm, type RoomRules } from "./rooms";

export type CompletionBlock = "consent" | "roster" | null;

// 사진은 막지 않는다 — 여권 없음 사유가 있으면 번호 · 사진 칸은 missingFields 가 이미 빼 준다(어린이 · 직원 확인 포함).
const NON_BLOCKING_MISSING = new Set(["passport_photo"]);

/**
 * 막는 것: 약관 동의 없음 · 명부가 인원보다 적음 · 명부에 이름이 없거나 필수 칸(missing, 사진 제외)이 빈 사람이 있음 → roster.
 * 예약 이름이 자동으로 채워진 대표자 줄이라 이름만으로는 안 채운 사람을 못 거른다. 얼굴 영상 · 여권 사진 · 직원 확인 필요는 막지 않는다.
 */
export function completionBlock(stay: {
  consented: boolean;
  partySize: number;
  guests: { name: string | null; missing: string[] }[];
}): CompletionBlock {
  if (!stay.consented) return "consent";
  if (stay.guests.length < Math.max(1, stay.partySize)) return "roster";
  const unfilled = stay.guests.some(
    (guest) => !guest.name || !guest.name.trim() || guest.missing.some((field) => !NON_BLOCKING_MISSING.has(field)),
  );
  return unfilled ? "roster" : null;
}

export type StaffCheckGuest = {
  hasFaceVideo: boolean;
  noPassportReason: string | null;
  mrzValid: boolean | null;
  missing: string[];
};

/** 직원이 한 번 봐야 하는 분: 얼굴 영상 없음 · 여권 없음 사유 · 검사 숫자가 틀린 MRZ · 빠진 칸. 전용 칸은 따로 두지 않고 이 판정으로 센다. */
export function needsStaffCheck(guest: StaffCheckGuest): boolean {
  return !guest.hasFaceVideo || !!guest.noPassportReason || guest.mrzValid === false || guest.missing.length > 0;
}

export function staffCheckCount(guests: StaffCheckGuest[]): number {
  return guests.filter(needsStaffCheck).length;
}

export type RoomCode = { label: string; code: string | null; unit_name: boolean };

const exactRoomKey = (label: string) => label.normalize("NFKC").trim().toUpperCase();

/**
 * 방마다 번호를 찾는다. 예약 이름과 번호표 이름을 방 이름 규칙(rooms.ts — 공용 규칙 + 그 건물의 독채 · 예외 칸)으로 접어 맞추고,
 * 손님에게는 접은 이름(`K202` → `202`)을 보낸다. 같은 이름으로 접히는 방(`201` · `201_2`)은 하나로 합친다.
 * 번호표에서 번호가 다른 여러 줄이 같은 이름으로 접히면(`A101` · `B101`) 그 이름으로는 맞추지 않는다 — 적힌 그대로 같은 줄만 맞고,
 * 손님에게도 접지 않은 이름을 보낸다(남의 방 번호가 나가지 않게).
 * 못 찾으면 code 는 null — 요청은 그래도 성공한다.
 */
export function matchRoomCodes(building: RoomRules | null, rooms: string[], roomAccess: unknown): RoomCode[] {
  const byExact = new Map<string, string>();
  const byFolded = new Map<string, string>();
  const clashing = new Set<string>();
  if (Array.isArray(roomAccess)) {
    for (const entry of roomAccess) {
      if (!entry || typeof entry !== "object") continue;
      const { roomLabel, code } = entry as Record<string, unknown>;
      if (typeof roomLabel !== "string" || typeof code !== "string" || !code.trim()) continue;
      const exact = exactRoomKey(roomLabel);
      if (exact && !byExact.has(exact)) byExact.set(exact, code.trim());
      const key = roomForm(building, roomLabel).matchKey;
      if (!key) continue;
      const seen = byFolded.get(key);
      if (seen === undefined) byFolded.set(key, code.trim());
      else if (seen !== code.trim()) clashing.add(key);
    }
  }
  const result = new Map<string, RoomCode>();
  for (const label of rooms) {
    const form = roomForm(building, label);
    const clash = clashing.has(form.matchKey);
    const exact = exactRoomKey(label);
    const code = (clash ? byExact.get(exact) : byFolded.get(form.matchKey)) ?? null;
    const rowKey = clash ? `=${exact}` : form.matchKey;
    const existing = result.get(rowKey);
    if (!existing) result.set(rowKey, { label: clash && !form.unitName ? label.trim() : form.display, code, unit_name: form.unitName });
    else if (existing.code === null && code !== null) existing.code = code;
  }
  return [...result.values()];
}

export type SharedCode = { label_key: string; code: string; prefix_key: string | null; note_key: string | null };

// 손님에게 보여도 되는 공용 번호만. 창고 · 린넨 창고 같은 직원용 번호와 모르는 새 키는 모두 버린다.
const ALWAYS_SHARED_LABEL_KEYS = new Set(["doorPassword", "roomPassword"]);
const KEYBOX_LABEL_KEYS = new Set(["keyBox", "keyBoxPassword"]);

/**
 * 공용 출입 번호(`shared_access`) — 허용 목록 밖의 키, 라벨 키와 번호가 없는 줄은 버린다.
 * 열쇠 보관함 번호는 그 건물이 손님에게 보여도 된다고 켠 경우(`buildings.guest_keybox_visible`)에만 넣는다.
 */
export function sharedCodesOf(sharedAccess: unknown, keyBoxAllowed: boolean): SharedCode[] {
  if (!Array.isArray(sharedAccess)) return [];
  const result: SharedCode[] = [];
  for (const entry of sharedAccess) {
    if (!entry || typeof entry !== "object") continue;
    const { labelKey, code, prefixKey, noteKey } = entry as Record<string, unknown>;
    if (typeof labelKey !== "string" || !(ALWAYS_SHARED_LABEL_KEYS.has(labelKey) || (keyBoxAllowed && KEYBOX_LABEL_KEYS.has(labelKey))) || typeof code !== "string" || !code.trim()) continue;
    result.push({
      label_key: labelKey,
      code: code.trim(),
      prefix_key: typeof prefixKey === "string" && prefixKey ? prefixKey : null,
      note_key: typeof noteKey === "string" && noteKey ? noteKey : null,
    });
  }
  return result;
}

export function addressOf(row: { address_ko?: unknown; address_ja?: unknown; address_en?: unknown } | null) {
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
  return { ko: text(row?.address_ko), ja: text(row?.address_ja), en: text(row?.address_en) };
}

// ── 체크인 끝난 뒤 다시 보기 ────────────────────────────────────────────────

/** 응답을 못 받은 손님이 다시 부를 수 있는 시간 — 끝난 세션이라도 이 안에서는 같은 기기에서 받아 준다. */
export const FINISHED_SESSION_WINDOW_MS = 10 * 60_000;

export function finishedWithinWindow(finishedAt: string | null, now: Date): boolean {
  if (!finishedAt) return false;
  const at = Date.parse(finishedAt);
  return Number.isFinite(at) && at <= now.getTime() && now.getTime() - at <= FINISHED_SESSION_WINDOW_MS;
}

/** 조건부 갱신이 0줄일 때 — 지금 상태를 다시 읽고 판단. 정말 체크인된 경우만 「이미」, 아니면 막힘. */
export function raceOutcome(statusNow: string | null): { already: true } | { blocked: "cancelled" | "expired" } {
  if (statusNow === "checked_in") return { already: true };
  return { blocked: statusNow === "cancelled" ? "cancelled" : "expired" };
}

const INACTIVE_RESERVATION = new Set(["cancelled", "no_show"]);

/**
 * 체크인 뒤에 예약이 바뀌었을 수 있다 — stay_rooms 의 옛 이름 대신 지금 예약의 방을 쓰고, 전부 취소됐으면 null(번호를 주지 않는다).
 * stay_rooms 줄 자체는 바꾸지 않는다(명부 기록 유지). 예약 줄이 지워졌으면 그 방은 뺀다.
 */
export function currentRoomLabels(
  stayRooms: { reservation_id: string; room_label: string }[],
  reservations: { id: string; status: string; room_label: string | null }[],
): string[] | null {
  const byId = new Map(reservations.map((row) => [row.id, row]));
  const labels: string[] = [];
  for (const room of stayRooms) {
    const live = byId.get(room.reservation_id);
    if (!live || INACTIVE_RESERVATION.has(live.status)) continue;
    labels.push(live.room_label?.trim() || room.room_label);
  }
  if (stayRooms.length > 0 && labels.length === 0) return null;
  return labels;
}

// ── 번호를 주기 전 본인 확인(2026-11-04 결정, 체크인 전 · 후 같은 규칙) ─────
// 증명은 **지금 이 찾기**의 것이지 예약의 것이 아니다. 찾을 때마다 세션의 `step_payload` 가 `{ found_by }` 로 새로 시작된다.
//  - 코드(`code`) · 여권(`passport`)으로 찾았으면 그 자체가 증명.
//  - 이름(`name`)으로 찾았으면 증명 없음 — `prove` 라우트가 여권 띠를 서버에서 읽어 이름이 예약 이름과 맞을 때만
//    `passport_proof: true` 를 쓴다. 명부에 남은 옛 MRZ · 사진은 보지 않는다.
export type FoundBy = "code" | "name" | "passport";

export type SessionProof = { found_by: FoundBy; passport_proof?: true };

/** 새 찾기의 시작 상태 — 앞의 증명은 모두 지운다. */
export function freshProof(foundBy: FoundBy): SessionProof {
  return { found_by: foundBy };
}

export function identityProven(payload: unknown): boolean {
  if (!payload || typeof payload !== "object") return false;
  const { found_by: foundBy, passport_proof: passportProof } = payload as Record<string, unknown>;
  if (foundBy === "code" || foundBy === "passport") return true;
  return foundBy === "name" && passportProof === true;
}

export type ProveOutcome = "proven" | "already" | "unreadable" | "name_mismatch" | "staff_needed";

/**
 * `prove` 판정. 이름 · 검사 결과는 태블릿이 보낸 값이 아니라 서버가 `mrz_raw` 띠를 직접 읽어(검사 숫자 전부 통과 + 줄1 의 성 · 이름) 얻는다.
 * 이미 증명된 세션(코드 · 여권으로 찾음, 또는 이미 증명)은 `already`. 띠가 없거나 못 읽으면 `unreadable`, 읽혔는데 예약 이름과 다르면 `name_mismatch`.
 */
export function proveOutcome(
  payload: unknown,
  mrzRaw: unknown,
  reservationNames: string[],
  roster: { name_roman: string | null; passport_number: string | null }[] = [],
): ProveOutcome {
  if (identityProven(payload)) return "already";
  const strip = parseMrzStrip(mrzRaw);
  if (!strip) return "unreadable";
  // 명부에 같은 이름의 여권 번호가 있는데 띠의 번호와 다르면 이름이 맞아도 통과하지 않는다 — 다시 찍어도 같으므로 직원 확인으로.
  if (passportNumberConflict(roster, strip)) return "staff_needed";
  return reservationNames.some((name) => nameMatchesProve(name, strip.surname, strip.givenNames)) ? "proven" : "name_mismatch";
}

// ── 찾기 때 잠금 ─────────────────────────────────────────────────────────────
/**
 * 같은 예약에 이 기기 말고 다른 기기가 진짜로 잡은 세션이 있으면 busy. 아니면 세션을 만들되, **이름으로 찾은 경우는 잠그지 않는다** —
 * 이름만 아는 사람이 반복해서 진짜 손님을 `busy` 로 막지 못하게(잠금은 `prove` 가 증명한 뒤에 건다). 코드 · 여권은 바로 잠근다.
 */
export function holdDecision(
  sessions: { device_id: string | null; locked_until: string | null; finished_at: string | null; abandoned_at: string | null }[],
  deviceId: string,
  now: Date,
  foundBy: FoundBy,
): { kind: "busy" } | { kind: "hold"; lock: boolean } {
  if (heldByOther(sessions, deviceId, now)) return { kind: "busy" };
  return { kind: "hold", lock: foundBy !== "name" };
}
