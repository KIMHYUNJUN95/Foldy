// 「업무 요청」 응답 읽기 — 목록은 구역마다 따로 본다(모양이 틀린 구역은 `error` — 「없음」으로 바꾸지 않는다).
// 상세는 꼭 있어야 하는 값이 틀리면 통째로 못 읽은 것이다(반쯤 읽은 요청으로 단추 · 상태를 그리지 않는다).
// 다만 서버가 나중에 더한 값(모르는 `tone` · `tabGroup` · 주문 `status`)은 그 줄만 기본 모양으로 그린다 — 새 상태 하나 때문에 구역 · 상세 전체가 죽지 않는다.
import type {
  AppLostItemDetail,
  AppMaintenanceDetail,
  AppOrderDetail,
  AppOrderDetailItem,
  AppRequestBuilding,
  AppRequestDatePreset,
  AppRequestDetailCan,
  AppRequestDetailKind,
  AppRequestKind,
  AppRequestRow,
  AppRequestRows,
  AppRequestTabGroup,
  AppRequestTone,
  AppRequestsLabels,
  AppRequestsListSuccess,
} from '../core/contract';
import { all, record, section, text, timeOrNull } from '../home/parse';

/** `live` — 실시간으로 볼 표. 모양이 틀리면 빈 목록(실시간 없이 당겨서 새로고침으로 쓴다). */
export type RequestsData = Omit<AppRequestsListSuccess, 'ok'>;
export type RequestDetail = AppMaintenanceDetail | AppLostItemDetail | AppOrderDetail;
export type DetailRead = { serverNow: string; detail: RequestDetail | 'missing' };
export type PhotoUrlsRead = { urls: { path: string; url: string | null }[]; expiresInSeconds: number };

type Fields = Record<string, unknown>;

const TONES = ['open', 'prog', 'done', 'soon'] as const satisfies readonly AppRequestTone[];
const GROUPS = ['open', 'done', 'active', 'closed', 'deliv', 'past'] as const satisfies readonly AppRequestTabGroup[];
const PRESETS = ['all', 'today', '7d', '30d'] as const satisfies readonly AppRequestDatePreset[];
const ORDER_STATUS = ['requested', 'approved', 'ordered', 'closed'] as const satisfies readonly AppOrderDetail['status'][];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** 모르는 `tone` 의 기본 모양 — 점 없는 회색 글자. 글자(`statusLabel`)는 서버가 준 그대로다. */
const TONE_FALLBACK: AppRequestTone = 'done';
const toneOf = (value: unknown): AppRequestTone | null => (typeof value === 'string' && value ? (oneOf(TONES, value) ?? TONE_FALLBACK) : null);
/** 모르는 `tabGroup` 은 종류와 끝났는지로 기본 묶음에 넣는다(분실물 · 주문 탭의 묶음 열쇠와 같다). */
const GROUP_FALLBACK: Record<AppRequestKind, { open: AppRequestTabGroup; done: AppRequestTabGroup }> = {
  maintenance: { open: 'open', done: 'done' },
  lost: { open: 'active', done: 'closed' },
  order: { open: 'active', done: 'past' },
};
const groupOf = (value: unknown, kind: AppRequestKind, done: boolean): AppRequestTabGroup | null =>
  typeof value === 'string' && value ? (oneOf(GROUPS, value) ?? GROUP_FALLBACK[kind][done ? 'done' : 'open']) : null;

const oneOf = <T extends string>(known: readonly T[], value: unknown): T | null => known.find((item) => item === value) ?? null;
const isBool = (value: unknown): value is boolean => typeof value === 'boolean';
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
/** 글 목록 — 글이 아닌 것이 섞이면 null. */
const texts = (value: unknown): string[] | null => (Array.isArray(value) && value.every((item) => typeof item === 'string') ? (value as string[]) : null);
/** 비어 있지 않은 글 목록(사진 경로). */
const paths = (value: unknown): string[] | null => {
  const list = texts(value);
  return list && list.every(Boolean) ? list : null;
};
/** 없어도 되는 글 — null 이거나 글. 그 밖은 `undefined`(틀린 모양). */
const optional = (value: unknown): string | null | undefined => (value === null ? null : typeof value === 'string' ? value : undefined);
const dayOrNull = (value: unknown): string | null | undefined => (value === null ? null : typeof value === 'string' && DATE.test(value) ? value : undefined);

function rowOf(source: Fields, kind: AppRequestKind): AppRequestRow | null {
  const tone = toneOf(source.tone);
  const tabGroup = groupOf(source.tabGroup, kind, source.done === true);
  const meta = texts(source.meta);
  const tabMeta = texts(source.tabMeta);
  const urgentLabel = optional(source.urgentLabel);
  const buildingKey = optional(source.buildingKey);
  const time = timeOrNull(source.time);
  if (!text(source.id) || source.kind !== kind || !text(source.title) || !tone || !tabGroup || !meta || !tabMeta || !time) return null;
  if (urgentLabel === undefined || buildingKey === undefined) return null;
  if (!isBool(source.done) || !isBool(source.active) || !isBool(source.mine) || !isBool(source.canDelete)) return null;
  if (!isNumber(source.allOrder) || !isNumber(source.tabOrder)) return null;
  return {
    id: text(source.id),
    kind,
    title: text(source.title),
    meta,
    tabMeta,
    status: text(source.status),
    statusLabel: text(source.statusLabel),
    tone,
    done: source.done,
    active: source.active,
    urgentLabel: urgentLabel || null,
    dateLabel: text(source.dateLabel),
    time,
    mine: source.mine,
    canDelete: source.canDelete,
    buildingKey: buildingKey || null,
    tabGroup,
    allOrder: source.allOrder,
    tabOrder: source.tabOrder,
  };
}

const rowsOf = (kind: AppRequestKind) => (value: unknown): AppRequestRows | null => {
  const source = record(value);
  const rows = all(source?.rows, (row) => rowOf(row, kind));
  return source && rows && isBool(source.truncated) ? { rows, truncated: source.truncated } : null;
};

function labelsOf(value: unknown): AppRequestsLabels | null {
  const source = record(value);
  const tabs = record(source?.tabs);
  const groups = record(source?.groups);
  const all_ = record(groups?.all);
  const lost = record(groups?.lost);
  const orders = record(groups?.orders);
  if (!tabs || !all_ || !lost || !orders) return null;
  const out: AppRequestsLabels = {
    tabs: { all: text(tabs.all), maintenance: text(tabs.maintenance), lost: text(tabs.lost), orders: text(tabs.orders) },
    groups: {
      all: { open: text(all_.open), done: text(all_.done) },
      lost: { active: text(lost.active), closed: text(lost.closed) },
      orders: { active: text(orders.active), deliv: text(orders.deliv), past: text(orders.past) },
    },
  };
  const filled = [...Object.values(out.tabs), ...Object.values(out.groups.all), ...Object.values(out.groups.lost), ...Object.values(out.groups.orders)].every(Boolean);
  return filled ? out : null;
}

export function parseRequests(body: unknown): RequestsData | null {
  const root = record(body);
  const filter = record(root?.filter);
  const can = record(root?.can);
  const preset = oneOf(PRESETS, filter?.preset);
  const startDate = dayOrNull(filter?.startDate);
  const endDate = dayOrNull(filter?.endDate);
  const labels = labelsOf(root?.labels);
  const buildings = all(root?.buildings, (row): AppRequestBuilding | null => (text(row.key) && text(row.label) ? { key: text(row.key), label: text(row.label) } : null));
  if (!root || !timeOrNull(root.serverNow) || !DATE.test(text(root.today)) || !preset || startDate === undefined || endDate === undefined || !can || !labels || !buildings) return null;
  const sources = all(record(root.live)?.sources, (row) => {
    const filterText = optional(row.filter);
    return text(row.table) && filterText !== undefined ? { table: text(row.table), filter: filterText } : null;
  });
  return {
    serverNow: text(root.serverNow),
    today: text(root.today),
    filter: { preset, startDate, endDate },
    // 단추를 보일지일 뿐이다 — 모양이 틀리면 안 보이는 쪽.
    can: { handleMaintenance: can.handleMaintenance === true, handleLostFound: can.handleLostFound === true, processOrders: can.processOrders === true, deleteAny: can.deleteAny === true },
    buildings,
    labels,
    maintenance: section(root.maintenance, rowsOf('maintenance')),
    lost: section(root.lost, rowsOf('lost')),
    orders: section(root.orders, rowsOf('order')),
    live: { sources: sources ?? [] },
  };
}

type Common = { id: string; title: string; status: string; tone: AppRequestTone; reporterName: string; mine: boolean; can: AppRequestDetailCan; basis: { status: string; updatedAt: string } };

function commonOf(source: Fields): Common | null {
  const tone = toneOf(source.tone);
  const can = record(source.can);
  const basis = record(source.basis);
  if (!text(source.id) || !text(source.title) || !text(source.status) || !tone || !isBool(source.mine) || !can) return null;
  return {
    id: text(source.id),
    title: text(source.title),
    status: text(source.status),
    tone,
    reporterName: text(source.reporterName),
    mine: source.mine,
    can: { handle: can.handle === true, delete: can.delete === true },
    basis: { status: text(basis?.status), updatedAt: text(basis?.updatedAt) },
  };
}

/** 없어도 되는 글 여러 개를 한 번에 — 하나라도 틀린 모양이면 null. */
function optionals<K extends string>(source: Fields, keys: readonly K[]): Record<K, string | null> | null {
  const out = {} as Record<K, string | null>;
  for (const key of keys) {
    const value = optional(source[key]);
    if (value === undefined) return null;
    out[key] = value || null;
  }
  return out;
}

function maintenanceOf(source: Fields): AppMaintenanceDetail | null {
  const common = commonOf(source);
  const notes = optionals(source, ['fromCleaningLabel', 'roomLabel', 'buildingLabel', 'guestName', 'description', 'adminNote', 'resolutionMemo'] as const);
  const photos = paths(source.photos);
  const resolutionPhotos = paths(source.resolutionPhotos);
  const createdAt = timeOrNull(source.createdAt);
  if (!common || source.kind !== 'maintenance' || !notes || !photos || !resolutionPhotos || !createdAt || !isBool(source.terminal) || !isBool(source.urgent)) return null;
  let completed: AppMaintenanceDetail['completed'] = null;
  if (source.completed !== null) {
    const done = record(source.completed);
    const at = timeOrNull(done?.at);
    const byName = optional(done?.byName);
    if (!done || !at || byName === undefined) return null;
    completed = { at, label: text(done.label), byName: byName || null };
  }
  return {
    ...common,
    kind: 'maintenance',
    statusLabel: text(source.statusLabel),
    terminal: source.terminal,
    priority: text(source.priority),
    priorityLabel: text(source.priorityLabel),
    urgent: source.urgent,
    categoryLabel: text(source.categoryLabel),
    ...notes,
    createdAt,
    createdLabel: text(source.createdLabel),
    photos,
    completed,
    resolutionPhotos,
  };
}

function lostOf(source: Fields): AppLostItemDetail | null {
  const common = commonOf(source);
  const notes = optionals(source, ['statusLabel', 'flagLabel', 'fromCleaningLabel', 'roomLabel', 'buildingLabel', 'memo', 'guestName', 'holdReason'] as const);
  const photos = paths(source.photos);
  const handlingPhotos = paths(source.handlingPhotos);
  const foundAt = timeOrNull(source.foundAt);
  const nextStatuses = all(source.nextStatuses, (row) => (text(row.status) && text(row.label) ? { status: text(row.status), label: text(row.label) } : null));
  if (!common || source.kind !== 'lost' || !notes || !photos || !handlingPhotos || !foundAt || !nextStatuses || !isBool(source.terminal)) return null;
  let clock: AppLostItemDetail['clock'] = null;
  if (source.clock !== null) {
    const c = record(source.clock);
    if (!c || !DATE.test(text(c.dueDate)) || !isNumber(c.daysLeft) || !isNumber(c.storedDays) || !isNumber(c.percent)) return null;
    if (!isBool(c.isDueSoon) || !isBool(c.isExpired) || !isBool(c.isExtended)) return null;
    clock = {
      dueDate: text(c.dueDate),
      daysLeft: c.daysLeft,
      storedDays: c.storedDays,
      isDueSoon: c.isDueSoon,
      isExpired: c.isExpired,
      isExtended: c.isExtended,
      headLabel: text(c.headLabel),
      dueLabel: text(c.dueLabel),
      storedLabel: text(c.storedLabel),
      percent: Math.min(100, Math.max(0, c.percent)),
    };
  }
  let handled: AppLostItemDetail['handled'] = null;
  if (source.handled !== null) {
    const h = record(source.handled);
    const rest = h && optionals(h, ['at', 'atLabel', 'methodLabel', 'trackingNo', 'memo'] as const);
    if (!h || !rest) return null;
    handled = { byName: text(h.byName), ...rest };
  }
  return {
    ...common,
    kind: 'lost',
    terminal: source.terminal,
    categoryLabel: text(source.categoryLabel),
    ...notes,
    foundAt,
    foundLabel: text(source.foundLabel),
    photos,
    clock,
    handled,
    handlingPhotos,
    editableMemo: text(source.editableMemo),
    nextStatuses,
  };
}

/** 앱 밖으로 여는 주소는 http(s) 만 — 그 밖은 링크 없이 그린다. */
const linkOf = (value: unknown): AppOrderDetailItem['link'] => {
  const source = record(value);
  return source && /^https?:\/\//i.test(text(source.url)) ? { url: text(source.url), host: text(source.host) || text(source.url) } : null;
};

function orderOf(source: Fields): AppOrderDetail | null {
  const common = commonOf(source);
  // 모르는 상태는 닫혔는지로 기본값 — 글자(`statusLabel`) · 단계(`progress`)는 서버가 준 그대로 그린다.
  const status = oneOf(ORDER_STATUS, source.status) ?? (source.closed === true ? 'closed' : 'requested');
  const notes = optionals(source, ['urgentLabel', 'reason', 'adminMemo'] as const);
  const progress = record(source.progress);
  const steps = all(progress?.steps, (row) => (text(row.status) && text(row.label) ? { status: text(row.status), label: text(row.label) } : null));
  const delivery = record(source.delivery);
  const start = dayOrNull(delivery?.start);
  const end = dayOrNull(delivery?.end);
  const relativeLabel = optional(delivery?.relativeLabel);
  const createdAt = timeOrNull(source.createdAt);
  const items = all(source.items, (row): AppOrderDetailItem | null => {
    const photos = paths(row.photos);
    return text(row.id) && photos ? { id: text(row.id), name: text(row.name), quantity: text(row.quantity), memo: text(row.memo), link: linkOf(row.link), photos } : null;
  });
  if (!common || source.kind !== 'order' || !notes || !progress || !steps || !isNumber(progress.current) || !delivery || !createdAt || !items || !isBool(source.closed)) return null;
  if (start === undefined || end === undefined || relativeLabel === undefined) return null;
  return {
    ...common,
    kind: 'order',
    status,
    statusLabel: text(source.statusLabel),
    closed: source.closed,
    ...notes,
    progress: { steps, current: progress.current },
    delivery: { start, end, label: text(delivery.label), daysLeft: isNumber(delivery.daysLeft) ? delivery.daysLeft : null, relativeLabel: relativeLabel || null },
    placeLabel: text(source.placeLabel),
    createdAt,
    createdLabel: text(source.createdLabel),
    itemCountLabel: text(source.itemCountLabel),
    items,
  };
}

const DETAIL_OF: Record<AppRequestDetailKind, (source: Fields) => RequestDetail | null> = { maintenance: maintenanceOf, 'lost-found': lostOf, orders: orderOf };

/** 상세 하나. 없는(지워진 · 다른 회사) 요청은 `missing`. 모양이 틀리면 null. */
export function parseRequestDetail(kind: AppRequestDetailKind, body: unknown): DetailRead | null {
  const root = record(body);
  const detail = record(root?.detail);
  if (!root || !timeOrNull(root.serverNow) || !detail) return null;
  if (detail.status === 'not_found') return { serverNow: text(root.serverNow), detail: 'missing' };
  const source = detail.status === 'ok' ? record(detail.data) : null;
  const data = source && DETAIL_OF[kind](source);
  return data ? { serverNow: text(root.serverNow), detail: data } : null;
}

/** 사진 보기 주소 — 물은 경로의 것만 받는다. `url: null` 은 못 보는 사진(자리 표시). */
export function parsePhotoUrls(body: unknown, asked: readonly string[]): PhotoUrlsRead | null {
  const root = record(body);
  const seconds = root?.expiresInSeconds;
  const urls = all(root?.urls, (row) => {
    const url = optional(row.url);
    return text(row.path) && url !== undefined ? { path: text(row.path), url: url && /^https?:\/\//i.test(url) ? url : null } : null;
  });
  if (!urls || !isNumber(seconds) || seconds <= 0) return null;
  return { urls: urls.filter((item) => asked.includes(item.path)), expiresInSeconds: seconds };
}

/** 상세에 나오는 사진 경로 전부(겹치는 것은 한 번). */
export function photoPathsOf(detail: RequestDetail): string[] {
  const list = detail.kind === 'maintenance' ? [...detail.photos, ...detail.resolutionPhotos] : detail.kind === 'lost' ? [...detail.photos, ...detail.handlingPhotos] : detail.items.flatMap((item) => item.photos);
  return [...new Set(list)];
}
