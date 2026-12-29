/**
 * 유라 활동 로그 묶음(Y5-9b) — 문서 51c 「Y5-9b 에서 정한 세부」. 읽기만(가리기 · 내보내기는 화면에서).
 * 문은 화면과 같다: `activity_log.view`, 대시보드는 관리자 웹 접근도. 두 화면 모두에 로그 화면이 있다.
 */
import { ACTIVITY_FEATURE_KEYS, isActivityFeature } from "@/config/activity-log-features";
import { hasAdminWebAccess } from "@/config/capabilities";
import { isRealIsoDate } from "@/lib/iso-date-param";
import { hasOrganizationContext } from "@/lib/session-context";
import { isUuid } from "../chat/chat-model";
import { ACTIVITY_RANGE_DAYS_MAX, type YuraActivityArgs } from "./activity-log-types";
import { refuse, YURA_NAMES_NOTE } from "./core-bundle";
import { YURA_MATERIAL_NOTE } from "./guest-messages-bundle";
import type { YuraBundle, YuraTool } from "./types";

const TEXT_MAX = 80;
const KEYS = ["feature", "from", "person", "reservationId", "result", "search", "to", "who"];
const HIDDEN_NOTE = "valueHidden = the field changed but its value is not available here (pay, amounts, contact details, notes, links). Say it changed; never guess the value.";
const MORE_NOTE = "Only the newest records were read, so total and actions are at least these numbers. Suggest a shorter period, a person or a feature.";
const SEARCH_NOTE = "search looks at the action, the person and the target name. A change covering many rooms shows only its first rooms there, so one of the others may be missing: if nothing fits, read again without search, by feature. With search, total can be lower than the real number.";
const OLD_NAME_NOTE = "No current staff member has this name, so these are records whose saved name contains it (someone who left, or an old name). total can be lower than the real number.";
const WIDER_NOTE = "The linked screen cannot apply every filter used here, so it shows more records than this answer. Say so when you mention the screen.";
const NONE_NOTE = "No record matches. Records began when this log was introduced and old ones are deleted after their keeping period, so this does not prove nobody did it.";
const PARTIAL_NOTE = "personMatched is the only current staff member whose name contains what was asked; it is not the same name. Say whose records these are.";
const UNCLEAR_NOTE = "unclearOldRecords = older records with the same booking number that do not say which of its rooms they belong to; they are not counted here.";
const OTHER_NOTE = "otherFields = how many more fields changed that have no name here.";
const PERIOD_NOTES = {
  future: "from is after today, so nothing was read. Records only exist up to today.",
  reversed: "from is after to, so nothing was read. Ask again with the dates in order.",
  too_long: `At most ${ACTIVITY_RANGE_DAYS_MAX} days can be read at once, so nothing was read. Ask for a shorter period.`,
} as const;
const RESERVATION_NOTE = "Prices changed on the sales calendar belong to rooms and dates, not to a reservation: look for those with feature sales_calendar.";

const text = (value: unknown) => (typeof value === "string" && value.trim() && value.length <= TEXT_MAX ? value.trim() : null);
function activityArgs(input: Record<string, unknown>): YuraActivityArgs | null {
  if (Object.keys(input).some((key) => !KEYS.includes(key))) return null;
  const { feature, from, person, reservationId, result, search, to, who } = input;
  const args: YuraActivityArgs = {};
  if (feature !== undefined) {
    if (typeof feature !== "string" || !isActivityFeature(feature)) return null;
    args.feature = feature;
  }
  // 앞날 · 뒤집힌 기간은 회사의 「오늘」 을 아는 로더가 까닭과 함께 답한다.
  for (const day of [from, to]) if (day !== undefined && !(typeof day === "string" && isRealIsoDate(day))) return null;
  if (typeof from === "string") args.from = from;
  if (typeof to === "string") args.to = to;
  for (const [key, value] of [["person", person], ["search", search]] as const) {
    if (value === undefined) continue;
    const clean = text(value);
    if (!clean) return null;
    args[key] = clean;
  }
  if (result !== undefined) {
    if (result !== "failed" && result !== "succeeded") return null;
    args.result = result;
  }
  if (who !== undefined) {
    if ((who !== "staff" && who !== "system") || args.person) return null;
    args.who = who;
  }
  if (reservationId !== undefined) {
    if (!isUuid(reservationId) || args.feature) return null;
    args.reservationId = reservationId;
  }
  return args;
}

const activityLog: YuraTool["run"] = async (input, ctx, loaders) => {
  const { session, surface } = ctx;
  if (session.supportMode || !hasOrganizationContext(session) || !session.capabilities.includes("activity_log.view")) return refuse("no_permission");
  if (surface === "admin" && !hasAdminWebAccess(session)) return refuse("no_permission");
  const args = activityArgs(input);
  if (!args) return refuse("invalid_input");
  const found = await loaders.activityLog(session, surface, args);
  if (!found.ok) return refuse(found.error);
  if (found.state === "person_unclear") return { data: { namesNote: YURA_NAMES_NOTE, people: found.people, personUnclear: true }, evidence: [], ok: true };
  if (found.state === "reservation_not_found") return refuse("not_found");
  if (found.state === "bad_period") return { data: { badPeriod: found.reason, note: PERIOD_NOTES[found.reason], today: found.today }, evidence: [], ok: true };
  const { actions, entries, entriesOmitted, from, moreExist, personFromOldName, personPartial, reservationUnclear, screen, screenWider, timeZone, to, total } = found;
  const notes = [
    ...(entries.length === 0 ? [NONE_NOTE] : []),
    ...(moreExist ? [MORE_NOTE] : []),
    ...(personFromOldName ? [OLD_NAME_NOTE] : []),
    ...(personPartial ? [PARTIAL_NOTE] : []),
    ...(reservationUnclear > 0 ? [UNCLEAR_NOTE] : []),
    ...(entries.some((entry) => entry.otherFields > 0) ? [OTHER_NOTE] : []),
    ...(args.search ? [SEARCH_NOTE] : []),
    ...(screenWider ? [WIDER_NOTE] : []),
    ...(args.reservationId ? [RESERVATION_NOTE] : []),
    ...(entries.some((entry) => entry.changes.some((change) => change.valueHidden)) ? [HIDDEN_NOTE] : []),
  ];
  const params = { ...(from ? { from } : {}), to, ...(args.feature ? { feature: args.feature } : {}), ...(args.result ? { result: args.result } : {}), ...(args.reservationId ? { feature: "reservations" } : {}), ...screen };
  return {
    data: {
      ...(from ? { from } : {}),
      to,
      timeZone,
      total,
      ...(moreExist ? { totalIsAtLeast: true } : {}),
      ...(personPartial ? { personMatched: personPartial } : {}),
      ...(reservationUnclear > 0 ? { unclearOldRecords: reservationUnclear } : {}),
      actions,
      material: entries.map(({ changesOmitted, count, importedOldRecord, otherFields, whoKind, ...entry }) => ({
        ...entry,
        ...(whoKind === "staff" ? {} : { whoKind }),
        ...(count > 1 ? { count } : {}),
        ...(changesOmitted > 0 ? { changesOmitted } : {}),
        ...(otherFields > 0 ? { otherFields } : {}),
        ...(importedOldRecord ? { importedOldRecord } : {}),
      })),
      ...(entriesOmitted > 0 ? { entriesOmitted } : {}),
      ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
      materialNote: YURA_MATERIAL_NOTE,
    },
    evidence: [{ href: `/${surface}/activity-log`, kind: "activity_log", label: from ? `${from} ~ ${to}` : `~ ${to}`, params }],
    ok: true,
  };
};

const DATE = (description: string) => ({ description, pattern: "^\\d{4}-\\d{2}-\\d{2}$", type: "string" });

export const YURA_ACTIVITY_LOG_BUNDLE: YuraBundle = {
  anyCapability: ["activity_log.view"],
  defaultLevel: "read",
  key: "activity_log",
  keywordPatternsKeepSlot: true,
  keywordPatterns: [
    /(?:바꾼|고친|수정한|막은|닫은|옮긴|지운|삭제한|취소한|등록한|끈|켠|만든|풀어 준|올린|내린|추가한|저장한|확정한|초대한)\s?(?:사람|직원|분|게|건|것은|거)[은는이가]?\s?누구/,
    /누가.{0,30}(?:바꿨|바꾼|고쳤|고친|수정|막았|막은|옮겼|옮긴|지웠|지운|삭제|취소|등록했|등록한|껐|켰|만들었|만든|열었|풀었|올렸|내렸|추가했|확정했|확정한|저장했|로그인|초대했|(?<=\s)했)/,
    /(?:誰|だれ)が.{0,30}(?:変え|変更|直し|編集|修正|削除|消し|キャンセル|取り消|登録|ブロック|止め|閉じ|移動|移し|動かし|作っ|作成|追加|確定|オフ|オン|ログイン|招待し)/,
    /(?:変え|変更し|直し|編集し|修正し|削除し|消し|キャンセルし|取り消し|登録し|ブロックし|止め|移動し|移し|動かし|作っ|作成し|追加し|ログインし|確定し|オフにし|オンにし)た(?:の|人)は(?:誰|だれ)/,
    /\bwho\b.{0,20}\b(?:changed|edited|updated|modified|blocked|unblocked|moved|deleted|removed|cancell?ed|created|added|turned|raised|lowered|invited|finali[sz]ed|confirmed|did|logged in|signed in)\b/,
    // 「지난달 얼마 벌었어」(we) · 「손님이 뭐 했어」 는 아니다.
    /what did (?!we\b|you\b|the\b|our\b|guests?\b|customers?\b)[\p{L}' .-]{1,30}? (?:do|change)\b/u,
    // 「何をしたらいい」 는 할 일을 묻는 말이다.
    /何をした(?!ら|い|ほう|方)/,
  ],
  keywords: {
    en: ["changed by whom", "activity log", "activity history", "audit log", "login history", "sign-in history", "login record", "change history", "history of changes"],
    ja: ["変更した人", "操作ログ", "操作履歴", "アクティビティログ", "活動ログ", "変更履歴", "ログイン履歴", "ログイン記録", "いつ変更された", "いつ変わった"],
    ko: ["바꾼 사람", "바꿨는지", "가격 바꿨", "설정 바꿨", "뭐 했어", "뭐 했는지", "뭘 했", "활동 이력", "활동 로그", "활동 기록", "활동 내역", "작업 기록", "작업 이력", "변경 이력", "변경 내역", "변경 기록", "로그인 기록", "로그인 이력", "로그인 내역", "언제 바뀌", "언제 바꿨"],
  },
  screens: ["/admin/activity-log", "/mobile/activity-log"],
  // 내가 한 일 · 손님이 한 일은 다른 묶음이 답한다.
  softExclude: {
    unless: { en: ["who ", "log"], ja: ["誰が", "ログ", "履歴"], ko: ["누가", "누구", "로그", "기록", "이력"] },
    words: { en: ["guest", "customer"], ja: ["ゲスト", "お客"], ko: ["손님", "게스트", "고객"] },
  },
  summary: "Activity log: who changed, created, cancelled or deleted what and when, by person, feature and period, with old and new values",
  surfaces: ["admin", "mobile"],
  tools: [
    {
      action: "src/actions/activity-log.ts#listActivityLogsAction",
      capability: ["activity_log.view"],
      description:
        "Who did what in the company's activity log, newest first: staff, automatic systems and platform support. Each entry has when, who, action, targets, result and changes (before -> after); continuous work of the same kind is one entry with count. actions = how many records per action in the whole period. For one reservation ('who changed this booking') give reservationId. Default period: the last 7 days; with reservationId, all kept records. Pay, contact details, notes and text sent to guests are never available. Use this for questions about who or when something was changed, not for current values. failed = the attempt did not go through.",
      guard: "loader",
      input_schema: {
        additionalProperties: false,
        properties: {
          feature: { description: "Only this area. Prices on the sales calendar are sales_calendar; turning automations on or off is settings; not together with reservationId.", enum: ACTIVITY_FEATURE_KEYS, type: "string" },
          from: DATE("First day, company date. Default: 7 days up to `to`. Given alone, everything from that day to today is read."),
          person: { description: "Staff name, or me for the person asking.", type: "string" },
          reservationId: { description: "Reservation id from find_reservations.", type: "string" },
          result: { enum: ["succeeded", "failed"], type: "string" },
          search: { description: "Word in the action or target name (room, building, guest, title).", type: "string" },
          to: DATE(`Last day. Default: today. At most ${ACTIVITY_RANGE_DAYS_MAX} days.`),
          who: { description: "Only staff or only automatic systems.", enum: ["staff", "system"], type: "string" },
        },
        type: "object",
      },
      name: "activity_log",
      outside: "none",
      permissionSource: "db",
      risk: "read",
      run: activityLog,
      secretOutput: false,
    },
  ],
};
