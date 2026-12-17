/**
 * 알림 화면 · PC 종 팝오버의 줄 모양(화이트 리디자인 2026-10-15) — 순수 함수만. i18n 을 읽지 않으므로 클라이언트에서
 * 써도 사전이 번들에 딸려 오지 않는다. 글자(짧은 제목 · 대상 · 시각)는 서버에서 `brief.ts` 가 만들어 넘긴다.
 *
 * 문서: docs/product/14-notification-design.md 「알림 화면 — 화이트 리디자인」
 */

/** 종류 탭. 「전체」는 탭에만 있다(알림 하나는 늘 아래 넷 중 하나). */
export type NotificationCategory = "work" | "notice" | "board" | "attendance";

export const NOTIFICATION_TABS = ["all", "work", "notice", "board", "attendance"] as const;
export type NotificationTab = (typeof NOTIFICATION_TABS)[number];

export type NotificationIconKey =
  | "flag"
  | "clock"
  | "user"
  | "check"
  | "comment"
  | "box"
  | "megaphone"
  | "at"
  | "bug"
  | "bulb"
  | "folder"
  | "bell";

/** 줄 하나에 필요한 것 — 직렬화 가능한 문자열만(서버 → 클라이언트). */
export type NotificationView = {
  id: string;
  href: string;
  unread: boolean;
  category: NotificationCategory;
  icon: NotificationIconKey;
  /** 무엇이 일어났나 — 「마감이 지났어요」. */
  title: string;
  /** 어느 것 · 누가 — 「‘작업 이름’」 · 「김현준 님 · ‘…’」. */
  object: string;
  /** `object` 가 이름이 아니라 문장 · 고정 글(「손님이 답장을 기다리고 있어요.」) — 묶어도 뒤에 「외」를 붙이지 않는다. */
  unnamed?: true;
  /** 짧은 시각 — 「오전 8:02」 · 「어제 18:20」 · 「10/13」. */
  time: string;
  /** 어디서 — 「투두이스트」. */
  source: string;
  /** 서버 정렬 자리 — DB 가 준 `created_at` 글자 그대로(마이크로초). 「더 보기」가 `id` 와 함께 앞뒤를 가린다. */
  createdAt: string;
  /** 도쿄 날짜(YYYY-MM-DD). 묶음 · 구간의 기준. */
  dayKey: string;
  /** 직원 통화 호출 알림 — 아직 울리는 중이면 받기 화면을 다시 띄운다. `href` 가 빈 줄은 이동하지 않는다. */
  staffCallId?: string | null;
  /** 같은 종류인가를 가르는 열쇠(종류 + 사건). 같은 날 · 같은 열쇠가 이어지면 한 줄로 묶는다. */
  groupKey: string;
  /**
   * 같은 날 안에서 **떨어져 있어도** 한 줄로 합치는 열쇠 — 손님 새 메시지(대화마다 하나)만 갖는다(2026-12-17).
   * 손님 메시지가 하루 수십 건이라 이어진 것만 묶으면 다른 알림이 목록에서 밀려난다.
   */
  mergeKey?: string | null;
  /** 급한 알림(N4) — 사건 id(`notification_acks.id`) · 사건 열쇠(맡기 액션에 넘긴다). 급한 알림이 아니면 없다. */
  incidentId?: string | null;
  incidentKey?: string | null;
};

export type NotificationGroup = {
  /** 묶음의 대표 줄 = 가장 최근 것. */
  head: NotificationView;
  /** 펼치면 나오는 나머지(최근 순). */
  rest: NotificationView[];
  ids: string[];
  unread: boolean;
};

export type NotificationSection = "today" | "week" | "earlier";

/** 알림 종류(enum 문자열) → 종류 탭. 모르는 종류는 「업무」로(「전체」에는 늘 보인다). */
export function categoryForType(type: string): NotificationCategory {
  if (type === "announcement_activity") return "notice";
  if (type === "board_activity") return "board";
  if (type === "attendance_activity") return "attendance";
  // 재류카드 만료 — 취로 자격(일할 수 있는가)이라 근태 탭(2026-10-23, docs/product/14).
  if (type === "id_document_expiring") return "attendance";
  return "work";
}

/**
 * 같은 날 · 같은 종류가 **이어지면** 한 줄로 묶는다(최근 순 목록을 그대로 받는다). 사이에 다른 종류가 끼면 끊는다 —
 * 시간 순서를 흐트러뜨리지 않는다.
 * 예외: `mergeKey` 가 있는 줄(손님 새 메시지)은 같은 날 같은 열쇠의 앞 묶음에 합친다 — 자리는 가장 최근 것의 자리.
 * 위로 합쳐진 줄은 화면에서 그 자리에 없으므로 나머지 줄의 「이어짐」을 끊지 않는다.
 */
export function groupNotificationViews(items: readonly NotificationView[]): NotificationGroup[] {
  const groups: NotificationGroup[] = [];
  const merged = new Map<string, NotificationGroup>();
  for (const item of items) {
    const mergeId = mergeIdOf(item);
    const last = groups[groups.length - 1];
    const target = mergeId
      ? merged.get(mergeId)
      : last && !last.head.mergeKey && last.head.dayKey === item.dayKey && last.head.groupKey === item.groupKey
        ? last
        : undefined;
    if (target) {
      target.rest.push(item);
      target.ids.push(item.id);
      if (item.unread) target.unread = true;
      continue;
    }
    const group: NotificationGroup = { head: item, rest: [], ids: [item.id], unread: item.unread };
    groups.push(group);
    if (mergeId) merged.set(mergeId, group);
  }
  return groups;
}

function mergeIdOf(item: NotificationView): string | null {
  return item.mergeKey ? `${item.dayKey}|${item.mergeKey}` : null;
}

/**
 * 묶음 줄의 둘째 줄 글 — 접혀 있으면 「‘대표’ 외」(`objectMore` 틀). 모바일 · PC 종이 같이 쓴다.
 * 같은 대화로 합친 묶음(나머지도 같은 손님)과 이름이 없는 글에는 붙이지 않는다 — 더 있다는 것은 「n개 더」가 말한다(2026-12-17).
 */
export function groupObjectText(group: NotificationGroup, expanded: boolean, objectMore: string): string {
  const { object, unnamed, mergeKey } = group.head;
  if (group.rest.length === 0 || expanded || unnamed || mergeKey || !object) return object;
  return objectMore.split("{object}").join(object);
}

/** 묶음의 화면 열쇠(React key · 펼침 기억) — 합친 묶음은 새 메시지가 와서 대표가 바뀌어도 같은 열쇠. */
export function notificationGroupId(group: NotificationGroup): string {
  return mergeIdOf(group.head) ?? group.head.id;
}

/** 줄을 열면 읽음이 되는 알림 — 합친 묶음(같은 대화 · 같은 날)은 같은 화면을 여는 것이라 모두, 나머지는 그 줄만. */
export function idsReadByOpening(view: NotificationView, items: readonly NotificationView[]): string[] {
  const mergeId = mergeIdOf(view);
  return mergeId ? items.filter((item) => mergeIdOf(item) === mergeId).map((item) => item.id) : [view.id];
}

/** 두 YYYY-MM-DD 사이의 날 수(b − a). */
function dayDiff(a: string, b: string): number {
  const toUtc = (key: string) => {
    const [y, m, d] = key.split("-").map(Number);
    return Date.UTC(y, (m ?? 1) - 1, d ?? 1);
  };
  return Math.round((toUtc(b) - toUtc(a)) / 86_400_000);
}

/** 오늘 · 이번 주(오늘을 뺀 최근 6일 — 오늘 포함 7일) · 이전. 도쿄 날짜끼리 비교한다. */
export function notificationSection(dayKey: string, todayKey: string): NotificationSection {
  const diff = dayDiff(dayKey, todayKey);
  if (diff <= 0) return "today";
  if (diff <= 6) return "week";
  return "earlier";
}

/** 묶음들을 구간별로 — 빈 구간은 빠진다. 순서는 오늘 → 이번 주 → 이전. */
export function sectionizeGroups(
  groups: readonly NotificationGroup[],
  todayKey: string,
): { section: NotificationSection; groups: NotificationGroup[] }[] {
  const order: NotificationSection[] = ["today", "week", "earlier"];
  const buckets = new Map<NotificationSection, NotificationGroup[]>();
  for (const group of groups) {
    const section = notificationSection(group.head.dayKey, todayKey);
    const list = buckets.get(section) ?? [];
    list.push(group);
    buckets.set(section, list);
  }
  return order.filter((section) => buckets.has(section)).map((section) => ({ section, groups: buckets.get(section)! }));
}

/** 탭에 맞는 알림만. */
export function filterByTab<T extends { category: NotificationCategory }>(items: readonly T[], tab: NotificationTab): T[] {
  return tab === "all" ? [...items] : items.filter((item) => item.category === tab);
}

/** 탭별 안 읽은 수. */
export function unreadByTab(items: readonly NotificationView[]): Record<NotificationTab, number> {
  const counts: Record<NotificationTab, number> = { all: 0, work: 0, notice: 0, board: 0, attendance: 0 };
  for (const item of items) {
    if (!item.unread) continue;
    counts.all += 1;
    counts[item.category] += 1;
  }
  return counts;
}
