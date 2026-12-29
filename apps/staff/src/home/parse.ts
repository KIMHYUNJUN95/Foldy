// `GET /home` 응답 읽기 — 구역마다 따로 본다. 모양이 틀린 구역 · 모르는 `status` 는 `error` 다(「없음」으로 바꾸지 않는다 — 계약의 약속).
import type {
  AppHomeActivity,
  AppHomeActivityType,
  AppHomeCleaning,
  AppHomeCleaningTask,
  AppHomeClock,
  AppHomeImportantNotice,
  AppHomeLive,
  AppHomePlatformNotice,
  AppHomePopupNotice,
  AppHomeReservationGroup,
  AppHomeReservationList,
  AppHomeSection,
  AppHomeSuccess,
  AppHomeSupportRequest,
} from '../core/contract';

/** 화면이 쓰는 홈 자료. `live` 를 못 읽으면 null — 실시간 없이도 다시 읽기로 돌아간다. */
export type HomeData = Omit<AppHomeSuccess, 'ok' | 'live'> & { live: AppHomeLive | null };

type Fields = Record<string, unknown>;
const ACTIVITY = new Set<string>(['cleaning_completed', 'lost_item_reported', 'maintenance_reported', 'order_requested', 'linen_returned'] satisfies AppHomeActivityType[]);

export const record = (value: unknown): Fields | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : null);
export const text = (value: unknown) => (typeof value === 'string' ? value : '');
const textOrNull = (value: unknown) => (typeof value === 'string' && value ? value : null);
/** 셀 수 있는 시각만 — 모양이 틀리면 null(00:00 으로 그리지 않게). */
export const timeOrNull = (value: unknown) => (Number.isFinite(Date.parse(text(value))) ? text(value) : null);
export const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** 읽지 못한 줄이 하나라도 있으면 null — 일부만 보여 주면 빠진 줄을 알 수 없다. */
export function all<T>(value: unknown, read: (row: Fields) => T | null): T[] | null {
  if (!Array.isArray(value)) return null;
  const rows: T[] = [];
  for (const item of value) {
    const source = record(item);
    const row = source && read(source);
    if (!row) return null;
    rows.push(row);
  }
  return rows;
}

export function section<T>(value: unknown, read: (data: unknown) => T | null): AppHomeSection<T> {
  const source = record(value);
  if (source?.status === 'empty') return { status: 'empty' };
  const data = source?.status === 'ok' ? read(source.data) : null;
  return data === null ? { status: 'error' } : { status: 'ok', data };
}

function taskOf(value: unknown): AppHomeCleaningTask {
  const source = record(value);
  if (text(source?.text)) return { text: text(source?.text) };
  return text(source?.key) ? { key: text(source?.key) } : null;
}

function clockOf(value: unknown): AppHomeClock | null {
  const source = record(value);
  if (!source || (source.state !== 'working' && source.state !== 'on_break')) return null;
  return { state: source.state, clockInAt: timeOrNull(source.clockInAt), clockInTimeLabel: text(source.clockInTimeLabel), siteName: text(source.siteName) };
}

function importantOf(value: unknown): AppHomeImportantNotice | null {
  const source = record(value);
  return source && text(source.id) && text(source.title) && text(source.href) ? { id: text(source.id), title: text(source.title), href: text(source.href) } : null;
}

const popupsOf = (value: unknown) =>
  all(value, (row): AppHomePopupNotice | null =>
    text(row.id) && text(row.href)
      ? {
          id: text(row.id),
          title: text(row.title),
          content: text(row.content),
          imageUrls: Array.isArray(row.imageUrls) ? row.imageUrls.filter((url): url is string => typeof url === 'string') : [],
          isImportant: row.isImportant === true,
          publishedAt: textOrNull(row.publishedAt),
          href: text(row.href),
        }
      : null,
  );

function reservationsOf(value: unknown): AppHomeReservationList | null {
  const source = record(value);
  const groups = all(source?.groups, (row): AppHomeReservationGroup | null => {
    const items = all(row.items, (item) =>
      text(item.id) ? { id: text(item.id), guestName: text(item.guestName), place: text(item.place), source: text(item.source) } : null,
    );
    return items && text(row.key) ? { key: text(row.key), label: text(row.label), items } : null;
  });
  return groups && isCount(source?.count) ? { count: source.count, groups } : null;
}

function checkInOutOf(value: unknown): { checkIns: AppHomeReservationList; checkOuts: AppHomeReservationList } | null {
  const source = record(value);
  const checkIns = reservationsOf(source?.checkIns);
  const checkOuts = reservationsOf(source?.checkOuts);
  return checkIns && checkOuts ? { checkIns, checkOuts } : null;
}

function cleaningOf(value: unknown): AppHomeCleaning | null {
  const source = record(value);
  const startedAt = timeOrNull(source?.startedAt);
  return source && text(source.id) && startedAt ? { id: text(source.id), place: text(source.place), task: taskOf(source.task), startedAt } : null;
}

/** 모르는 종류의 줄만 뺀다(계약). 장소가 없는 줄은 남긴다 — 화면이 장소 글자만 뺀다(웹과 같다). 아는 줄이 하나도 없으면 못 읽은 것이다. */
function activityOf(value: unknown): AppHomeActivity[] | null {
  if (!Array.isArray(value)) return null;
  const rows = value.flatMap((item): AppHomeActivity[] => {
    const row = record(item);
    if (!row || !text(row.id) || !ACTIVITY.has(text(row.type))) return [];
    return [{ id: text(row.id), type: row.type as AppHomeActivityType, task: taskOf(row.task), place: text(row.place), at: text(row.at), timeLabel: text(row.timeLabel) }];
  });
  return rows.length === 0 && value.length > 0 ? null : rows;
}

const platformNoticesOf = (value: unknown) =>
  all(value, (row): AppHomePlatformNotice | null =>
    text(row.id)
      ? {
          id: text(row.id),
          title: text(row.title),
          body: text(row.body),
          severity: row.severity === 'warning' || row.severity === 'critical' ? row.severity : 'info',
          updatedAt: text(row.updatedAt),
        }
      : null,
  );

function supportOf(value: unknown): AppHomeSupportRequest | null {
  const source = record(value);
  if (!source || !isCount(source.count) || !text(source.href)) return null;
  return {
    count: source.count,
    operatorName: textOrNull(source.operatorName),
    reason: text(source.reason),
    durationHours: typeof source.durationHours === 'number' && Number.isFinite(source.durationHours) ? source.durationHours : 0,
    href: text(source.href),
  };
}

function liveOf(value: unknown): AppHomeLive | null {
  const source = record(value);
  const broadcast = record(source?.broadcast);
  const tables = all(source?.tables, (row) => (text(row.table) && text(row.filter) ? { table: text(row.table), filter: text(row.filter) } : null));
  if (!broadcast || !text(broadcast.topic) || !text(broadcast.event) || !Array.isArray(broadcast.kinds) || !tables) return null;
  const kinds = broadcast.kinds.filter((kind): kind is string => typeof kind === 'string');
  return { broadcast: { topic: text(broadcast.topic), event: text(broadcast.event), kinds }, tables };
}

/** 날짜 · 시각이 없으면 홈 응답이 아니다 → null(오류 화면). */
export function parseHome(body: unknown): HomeData | null {
  const root = record(body);
  if (!root || !text(root.serverNow) || !text(root.today) || !text(root.dateTitle)) return null;
  const notice = record(root.notice);
  const bands = record(root.bands);
  return {
    serverNow: text(root.serverNow),
    today: text(root.today),
    dateTitle: text(root.dateTitle),
    clock: section(root.clock, clockOf),
    notice: { important: section(notice?.important, importantOf), popups: section(notice?.popups, popupsOf) },
    checkInOut: section(root.checkInOut, checkInOutOf),
    cleaning: section(root.cleaning, cleaningOf),
    activity: section(root.activity, activityOf),
    bands: {
      platformNotices: section(bands?.platformNotices, platformNoticesOf),
      supportRequests: section(bands?.supportRequests, supportOf),
    },
    live: liveOf(root.live),
  };
}
