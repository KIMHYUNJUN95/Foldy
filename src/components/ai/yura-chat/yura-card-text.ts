// 유라 확인 카드 — 값과 문구 키를 사람 말로(Y6-0 ②). 순수. 카드에 온 이름 · 글은 데이터라 그대로 글자로만 쓴다.
import { YURA_UNDO_MINUTES, type YuraCardValue, type YuraCardView } from "@/lib/ai-yura/actions/proposal-model";
import type { Locale } from "@/lib/i18n";
import { getDisplayRoomLabel } from "@/lib/room-label-normalization";
import { YURA_CARD_COPIES, type YuraCardCase, type YuraCardCopy, type YuraCardDictionary, type YuraCardNote, type YuraCardText } from "@/lib/yura-chat-i18n";
import { YURA_CHAT_CLOCK, yuraZoneFormat } from "@/components/ai/yura-chat/yura-chat-model";

export type YuraCardWords = { t: YuraCardDictionary; locale: Locale; /** 회사 시간대. */ timeZone: string; building: (name: string) => string };
type Params = Record<string, string | number | undefined>;

/** 줄이 이름 가운데서 갈리지 않게 표시해 둔다(그릴 때 `yuraCardParts` 로 나눈다 · 읽는 글에서는 지운다). */
const NAME_OPEN = "\u2068";
const NAME_CLOSE = "\u2069";
const NAME = /\u2068([^\u2068\u2069]*)\u2069/;
const named = (name: string) => `${NAME_OPEN}${name.replace(/[\u2068\u2069]/g, "")}${NAME_CLOSE}`;
/** 홀수 자리가 이름이다. */
export const yuraCardParts = (text: string): string[] => text.split(NAME);
export const yuraCardPlain = (text: string): string => text.replace(/[\u2068\u2069]/g, "");

/** `{이름}` 을 채운다. 채울 값이 없으면 `plain`, 그것도 없으면 null(부르는 쪽이 공통 문구로). */
export function fillYuraText(text: YuraCardText | undefined, params: Params): string | null {
  if (text === undefined) return null;
  const pattern = typeof text === "string" ? text : Number(params.count) === 1 && text.one ? text.one : text.other;
  let missing = false;
  const out = pattern.replace(/\{(\w+)\}/g, (_, key: string) => {
    const value = Object.hasOwn(params, key) ? params[key] : undefined;
    if (value === undefined || value === "") missing = true;
    return String(value ?? "");
  });
  if (!missing) return out;
  return typeof text === "object" && text.plain && text.plain !== pattern ? fillYuraText(text.plain, params) : null;
}

const DAY: Record<Locale, Intl.DateTimeFormatOptions> = {
  en: { day: "numeric", month: "short" },
  ja: { day: "numeric", month: "long" },
  ko: { day: "numeric", month: "long" },
};
const WEEKDAY: Record<Locale, "short" | "long"> = { en: "short", ja: "short", ko: "long" };
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** 날짜(YYYY-MM-DD). 카드를 만든 날에서 반년 넘게 떨어져 있으면 연도까지(12월 30일 ~ 1월 2일에는 붙이지 않는다). */
function dayText(day: string, locale: Locale, weekday: boolean, today: string): string {
  if (!YMD.test(day)) return day;
  const far = Math.abs(Date.parse(day) - Date.parse(today)) > 183 * 86_400_000;
  const options = { ...DAY[locale], ...(weekday ? { weekday: WEEKDAY[locale] } : {}), ...(far ? { year: "numeric" as const } : {}) };
  return yuraZoneFormat(locale, "UTC", options)
    .format(new Date(`${day}T00:00:00Z`))
    // 날짜 가운데서 줄이 갈리지 않게.
    .replace(/ /g, "\u00a0");
}

export const yuraCardCopy = (copy: string, locale: Locale): YuraCardCopy | null => (Object.hasOwn(YURA_CARD_COPIES, copy) ? YURA_CARD_COPIES[copy][locale] : null);

/** 이 카드의 문구를 만드는 것들. 모르는 키는 null — 뜻 모를 코드를 화면에 찍지 않는다. */
export function yuraCardText(view: YuraCardView, words: YuraCardWords) {
  const { building, locale, t, timeZone } = words;
  const { card, result } = view;
  const copy = yuraCardCopy(card.copy, locale);
  const dayKey = yuraZoneFormat("en-CA", timeZone, { day: "2-digit", month: "2-digit", year: "numeric" });
  const today = dayKey.format(new Date(view.createdAt));
  const clock = (iso: string) => yuraZoneFormat(locale, timeZone, YURA_CHAT_CLOCK).format(new Date(iso));
  const moment = (iso: string) => `${dayText(dayKey.format(new Date(iso)), locale, false, today)} ${clock(iso)}`;
  const word = (key: string, params: Params = {}) => (copy?.words && Object.hasOwn(copy.words, key) ? fillYuraText(copy.words[key], params) : null);

  function value(item: YuraCardValue, short = false): string | null {
    switch (item.t) {
      case "text":
        return item.v;
      case "key":
        return word(item.v, item.params);
      case "date":
        return dayText(item.v, locale, !short, today);
      case "dates":
        return item.from === item.to ? dayText(item.from, locale, !short, today) : fillYuraText(t.dates, { from: dayText(item.from, locale, false, today), to: dayText(item.to, locale, false, today) });
      case "time":
        return Number.isNaN(Date.parse(item.v)) ? null : moment(item.v);
      case "number":
        return new Intl.NumberFormat(locale).format(item.v);
      case "building":
        return building(item.v);
      case "room": {
        const room = getDisplayRoomLabel(item.building, item.room);
        const place = building(item.building);
        // 독채는 방 이름이 곧 건물이다. 숫자가 아닌 방 이름에는 「호」를 붙이지 않는다.
        if (!room || item.room === item.building) return place;
        return /^\d+[A-Za-z]?$/.test(room) ? fillYuraText(t.room, { building: place, room }) : `${place} ${room}`;
      }
      case "list": {
        const parts = item.v.map((child) => value(child, short));
        return parts.includes(null) ? null : parts.join(t.listSep);
      }
      default:
        return null;
    }
  }

  const params: Params = { count: result?.done };
  for (const source of [card.params, result?.params]) {
    for (const [key, item] of Object.entries(source ?? {})) params[key] = key === "count" && item.t === "number" ? item.v : (value(item) ?? undefined);
  }
  if (card.outside) Object.assign(params, { channel: card.outside.channel, to: card.outside.to });
  const askParams: Params = { ...params };
  if (!card.params?.count) askParams.count = card.table?.rows.length;

  const fill = (text: YuraCardText | undefined, more: Params = {}) => fillYuraText(text, { ...params, ...more });
  const title = fillYuraText(copy?.title, askParams) ?? t.generic.title;
  const subtitle = (card.subtitle ?? []).map((item) => value(item)).filter((item) => item !== null);
  const fields = card.fields.map((field) => ({ changed: field.changed === true, label: word(field.label), value: value(field.value) }));
  const lead = card.outside ? `${card.outside.channel}${t.sep}${card.outside.to}` : (fields[0]?.value ?? (subtitle.join(t.sep) || null));
  const dropped = card.trimmed === true;
  const what = dropped ? title : (fill(copy?.short) ?? (lead ? `${title}${t.sep}${lead}` : title));
  const why = (key: string | null | undefined) => (key ? word(key, params) : null);

  /** 누르게 해도 되는 카드인가 — 문구를 하나라도 모르면 무슨 일인지 다 보여 주지 못한다. */
  const readable =
    copy !== null &&
    fillYuraText(copy.title, askParams) !== null &&
    fillYuraText(copy.button, askParams) !== null &&
    subtitle.length === (card.subtitle ?? []).length &&
    fields.every((field) => field.label !== null && field.value !== null) &&
    (card.table?.columns.every((column) => word(column) !== null) ?? true) &&
    (card.table?.rows.every((row) => [row.label, row.before, row.after].every((cell) => cell === null || value(cell, true) !== null)) ?? true);

  /** 알림 받는 사람이 정말 있는 카드. */
  const notified = card.notify.kind !== "none" && card.notify.count > 0;
  const undoCounts = result?.undo;
  /** `kept` = 남아 있는 보낼 글(쓴 그대로 · 고침) — 「바뀐 것은 없어요」 대신 그 말을 한다. */
  function endText(at: YuraCardCase, refusedWhy: string | null, kept: "written" | "edited" | null = null): { title: string; sub: string | null } {
    const counts = at === "undone" || at === "undone_partial" ? undoCounts : result;
    const numbers = { done: counts?.done ?? 0, failed: counts?.failedCount ?? 0, total: (counts?.done ?? 0) + (counts?.failedCount ?? 0) };
    const base = t.end[at];
    const reason = why(refusedWhy ?? result?.why);
    const rest = result?.failedCount ?? 0;
    const heading =
      at === "done"
        ? (fill(copy?.done) ?? t.generic.done)
        : at === "partial"
          ? (fill(copy?.partial, numbers) ?? fillYuraText(t.generic.partial, numbers))
          : at === "expired"
            ? (copy?.late ?? base.title)
            : at === "undone" && rest > 0
              ? fillYuraText(t.undoneCount, numbers)
              : fillYuraText(base.title, { ...numbers, failed: at === "failed" ? (copy?.failed ?? t.generic.failed) : numbers.failed, kept: copy?.kept ?? t.generic.kept });
    let sub: string | null;
    if (dropped) sub = [title, moment(view.finishedAt ?? view.createdAt)].join(t.sep);
    else if (at === "done") sub = fill(copy?.doneSub) ?? ([...subtitle, ...fields.slice(0, 3).map((field) => field.value)].filter(Boolean).join(t.sep) || null);
    else if (at === "undone" && rest > 0) sub = fillYuraText(t.undoneRest, { rest, title });
    else if (at === "undone") sub = sentence(fill(copy?.undone) ?? what, notified ? t.notifiedStays : null);
    else if (kept) sub = sentence(what, kept === "edited" ? t.bodyKept : t.bodyWritten);
    else sub = fillYuraText(base.sub, { title, what });
    if (sub && reason && !dropped && at !== "done" && at !== "undone") sub = sentence(sub, reason);
    return { sub, title: heading ?? t.generic.title };
  }
  const sentence = (a: string, b: string | null) => (b ? `${a}${t.stop}${b}` : a);

  function names(list: readonly string[], all: boolean): string {
    const marked = list.map((name) => named(t.nameTag.replace("{name}", () => name)));
    if (!all || marked.length < 2) return marked.join(t.nameSep);
    const last = marked.length === 2 ? t.namePair : t.nameLast;
    return `${marked.slice(0, -1).join(t.nameSep)}${last}${marked[marked.length - 1]}`;
  }
  function notifyText(): string {
    const { notify } = card;
    if (notify.kind === "none" || !notified) return t.notifyNone;
    if (notify.kind === "everyone") return fillYuraText(t.notifyEveryone, { count: notify.count }) ?? t.notifyNone;
    const shown = notify.names.slice(0, 3);
    const more = notify.count - shown.length;
    const text = shown.length === 0 ? t.notifyCount : more > 0 ? t.notifyMore : shown.length === 1 ? t.notifyOne : t.notifyMany;
    return fillYuraText(text, { count: notify.count, more, names: names(shown, more <= 0) }) ?? "";
  }
  function undoText(): string {
    const minutes = { minutes: YURA_UNDO_MINUTES };
    const lead = fillYuraText(copy?.undoable, minutes) ?? fillYuraText(t.undoable, minutes) ?? "";
    return card.undoNotifies && card.notify.kind !== "none" && notified ? sentence(lead, fillYuraText(t.undoNotifies, { count: card.notify.count })) : lead;
  }

  return {
    button: fillYuraText(copy?.button, askParams) ?? "",
    busy: copy?.busy ?? "",
    clock,
    confirm: fillYuraText(copy?.confirm, askParams) ?? title,
    endText,
    fields,
    noUndo: copy?.noUndo ?? t.noUndo,
    notified,
    note: (note: YuraCardNote | YuraCardCase, reason: string | null) =>
      why(reason) ?? (Object.hasOwn(t.note, note) ? t.note[note as YuraCardNote].replace("{max}", () => value({ t: "number", v: card.body?.maxLength ?? 0 }) ?? "") : (fillYuraText(t.end[note as YuraCardCase].title, { kept: copy?.kept ?? t.generic.kept }) ?? t.note.failed)),
    notifyText,
    outside: fill(copy?.outside) ?? fill(t.outside),
    place: copy?.place ?? null,
    readable,
    subtitle,
    title,
    undoText,
    /** 「22:05까지 확인」. */
    until: fillYuraText(t.until, { time: clock(view.expiresAt) }) ?? "",
    value,
    why,
    word,
  };
}

/** 보낼 글을 보내지 못하는 까닭 — 서버와 같은 기준(앞뒤 빈칸을 뺀 길이). */
export function yuraBodyFault(text: string, maxLength: number): "empty_text" | "long_text" | null {
  const { length } = text.trim();
  return length === 0 ? "empty_text" : length > maxLength ? "long_text" : null;
}
export type YuraCardTexts = ReturnType<typeof yuraCardText>;
