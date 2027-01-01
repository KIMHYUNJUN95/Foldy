import type { AppSession } from "@/lib/session";
import { getYuraLevelsCopy } from "@/lib/yura-levels-i18n";
import { yuraToolPermitted } from "../actions/propose";
import { YURA_LEVEL_ROW_KEYS, YURA_LEVEL_ROWS } from "./bundle-rows";
import { loadableYuraBundles } from "./bundle-select";
import type { YuraBundle, YuraBundleLevel, YuraSurface } from "./types";

/**
 * 회사가 「사용 안 함」으로 끈 업무를 지시문에 적는 줄(문서 51c §6-2) — 「확인할 수 없다」가 아니라 「회사 설정에서 꺼져 있다」고 답하게.
 * 순수하다. 끈 것이 없으면 빈 목록이다(지시문 · 비용이 그대로).
 *
 * - **이 사람이 켜져 있으면 쓸 수 있는 것만** 적는다: 묶음은 `loadableYuraBundles`(권한 · 화면 · 회사 기능), 핵심 도구는 자기 권한 키. 켜도 못 보는 업무를 「설정 때문」이라고 하지 않는다.
 * - 업무(줄)의 일부만 꺼졌으면 `only` 와 아직 되는 것을 함께 적는다 — 되는 것까지 거절하지 않게.
 * - 업무 이름은 설정 화면의 줄 이름 그대로 — 화면에서 찾을 수 있게 세 언어를 함께 적는다.
 */

/** 설정 화면의 설명(`yura-levels-i18n.ts`)에 없거나 이름만으로는 모호한 묶음 · 핵심 도구의 이름. 같은 것은 같은 말로 적는다(겹치면 한 번만 나간다). */
const NAMES: Readonly<Record<string, readonly string[]>> = {
  ai_settings: ["AI settings"],
  announcement_reads: ["who has read an announcement"],
  attendance_roster: ["who is working today"],
  auto_reply: ["AI auto-reply"],
  checkin_calls: ["staff calls from self check-in tablets"],
  cleaning: ["cleaning status"],
  guest_messages: ["guest conversations", "replies"],
  knowledge_admin: ["knowledge base review"],
  pay_allowances: ["pay allowances"],
  reply_ai: ["AI reply suggestions"],
  // 핵심 도구
  cleaning_status: ["cleaning status"],
  find_reservations: ["bookings"],
  open_handoffs: ["AI escalations"],
  reservation_detail: ["bookings"],
  sales_summary: ["sales"],
  today_arrivals_departures: ["today's arrivals and departures"],
  vacant_gaps: ["vacancies"],
  vacant_rooms: ["vacancies"],
};

/** 묶음 · 핵심 도구가 다루는 것의 영어 이름. 이름이 없으면 빈 목록 — 시험이 잡는다. */
export function yuraAreaNames(key: string): readonly string[] {
  const subs: Readonly<Record<string, readonly string[] | undefined>> = getYuraLevelsCopy("en").subs;
  return NAMES[key] ?? subs[key] ?? [];
}

export function yuraClosedAreaLines(input: { session: AppSession; surface: YuraSurface; levels: ReadonlyMap<string, YuraBundleLevel> }, bundles: readonly YuraBundle[]): string[] {
  const { levels, session } = input;
  if (![...levels.values()].includes("off")) return [];
  const usable = new Set(loadableYuraBundles({ ...input, levels: new Map(bundles.map((bundle) => [bundle.key, "read"])) }, bundles).map((bundle) => bundle.key));
  const coreTools = bundles.flatMap((bundle) => bundle.tools).filter((tool) => tool.followsBundle && yuraToolPermitted(session, tool));
  const namesOf = (keys: readonly string[]) => [
    ...new Set(keys.flatMap((key) => [...(usable.has(key) ? yuraAreaNames(key) : []), ...coreTools.filter((tool) => tool.followsBundle === key).flatMap((tool) => yuraAreaNames(tool.name))])),
  ];
  const [en, ko, ja] = [getYuraLevelsCopy("en"), getYuraLevelsCopy("ko"), getYuraLevelsCopy("ja")];
  const areas = YURA_LEVEL_ROW_KEYS.flatMap((row) => {
    const closed = namesOf(YURA_LEVEL_ROWS[row].filter((key) => levels.get(key) === "off"));
    const open = namesOf(YURA_LEVEL_ROWS[row].filter((key) => levels.get(key) !== "off"));
    if (closed.length === 0) return [];
    const what = open.length === 0 ? `everything (${closed.join(", ")})` : `only ${closed.join(", ")}. Still available: ${open.join(", ")}`;
    return [`- ${en.rows[row].name} / ${ko.rows[row].name} / ${ja.rows[row].name}: ${what}`];
  });
  if (areas.length === 0) return [];
  return [
    'The block below lists what the company settings have turned off for you; you have no tools for those parts. "everything" means the whole area is off. "only" means just the parts named right after it are off, and what follows "Still available" works as usual, so answer questions about it with your tools.',
    "If asked about a part that is off, say it is turned off for Yura in the company settings, instead of saying you cannot check it yet. Use the area name in the person's language. Do not answer it from earlier messages or notes, and do not try another area's tools to get around it.",
    "<turned_off_areas>",
    ...areas,
    "</turned_off_areas>",
  ];
}
