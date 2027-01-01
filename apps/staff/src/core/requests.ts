// 「업무 요청」 — 주소 판정 · 주소의 거르기 값 · 웹으로 잇는 주소 · 스위치 바꾸기. 순수 규칙(그리기는 `requests/ui`).
//
// 네이티브가 받는 주소는 목록과 상세 세 가지뿐이다. 새로 쓰기 · 반환/폐기 내역 · 리넨 · 배송 달력은 웹이다.
import { parseRequestId, REQUEST_DETAIL_KINDS, type AppRequestDatePreset, type AppRequestDetailKind } from './contract';

export const REQUESTS_SCREEN_ID = 'requests';
export const REQUESTS_HREF = '/mobile/requests';

/** 웹으로 잇는 주소 — 이 묶음에서는 네이티브로 만들지 않는다. */
export const REQUEST_NEW_LOST_HREF = '/mobile/lost-found/new';
export const REQUEST_NEW_MAINTENANCE_HREF = '/mobile/maintenance/new';
export const REQUEST_NEW_ORDER_HREF = '/mobile/requests/orders/new';
export const REQUEST_LOST_RETURNED_HREF = '/mobile/requests/lost-found/returned';
export const REQUEST_LOST_DISPOSED_HREF = '/mobile/requests/lost-found/disposed';
/** 배송 달력은 웹 목록 안의 시트라 주소가 없다 — 웹 목록의 주문 탭을 열어 거기서 누르게 한다. */
export const REQUEST_DELIVERY_CALENDAR_HREF = '/mobile/requests?type=order&app=web';
/** 섹션 탭(`/me` 의 메뉴)에 이 id 가 있으면 리넨 링크를 그린다 — 주소는 서버가 준 것을 쓴다. */
export const LINEN_TAB_ID = 'linen-return';

export type RequestRef = { kind: AppRequestDetailKind; id: string };

export const requestKey = (ref: RequestRef) => `${ref.kind}/${ref.id}`;

/** `maintenance/{uuid}` 꼴의 글 → 상세. 모양이 틀리면 null. */
export function requestRefOf(value: string | null | undefined): RequestRef | null {
  const [kind, raw, ...rest] = (value ?? '').split('/');
  const id = parseRequestId(raw);
  return id && rest.length === 0 && (REQUEST_DETAIL_KINDS as readonly string[]).includes(kind) ? { kind: kind as AppRequestDetailKind, id } : null;
}

/** 웹 상세 주소 — 네이티브 상세와 같은 주소다(스위치가 켜져 있으면 네이티브가 받는다). */
export const requestHref = (ref: RequestRef) => `${REQUESTS_HREF}/${ref.kind}/${ref.id}`;

/**
 * 웹 상세로 여는 주소 — 처리 · 삭제처럼 아직 네이티브에 없는 일을 하러 갈 때.
 * `app=web` 이 붙은 주소는 네이티브가 받지 않는다(`matchRequests`). 웹은 모르는 쿼리를 무시한다.
 */
export const requestWebHref = (ref: RequestRef) => `${requestHref(ref)}?app=web`;

/**
 * 「웹 화면으로 열기」 표시 — 이 쿼리가 붙은 요청 주소는 네이티브가 받지 않는다.
 * `created=1` 은 웹의 새로 쓰기가 끝나고 가는 상세다 — 「방금 만들었어요」 알림줄은 웹 상세에만 있다.
 */
const WEB_MARK_RE = /[?&](app=web|created=1)(&|$)/;

/**
 * 네이티브 「업무 요청」이 여는 주소 — 목록(`/mobile/requests`)과 상세 셋(`/mobile/requests/{maintenance|lost-found|orders}/{uuid}`).
 * 새로 쓰기(`…/orders/new`) · 반환/폐기 내역 · 모양이 틀린 id 는 웹이다. `?app=web`(웹에서 처리 · 삭제 · 배송 달력) · `?created=1`(방금 만든 요청)이 붙어도 웹이다.
 */
export function matchRequests(path: string, search = ''): { target: string | null } | null {
  if (WEB_MARK_RE.test(search)) return null;
  if (path === REQUESTS_HREF) return { target: null };
  if (!path.startsWith(`${REQUESTS_HREF}/`)) return null;
  const ref = requestRefOf(path.slice(REQUESTS_HREF.length + 1));
  return ref ? { target: requestKey(ref) } : null;
}

export type RequestTab = 'all' | 'maintenance' | 'lost' | 'orders';
export type RequestScope = 'all' | 'mine';
export type RequestStatus = 'all' | 'active' | 'closed';
export type RequestRange = { preset: AppRequestDatePreset; startDate: string | null; endDate: string | null };
export type RequestFilter = { tab: RequestTab; scope: RequestScope; status: RequestStatus; building: string | null; range: RequestRange };

export const NO_RANGE: RequestRange = { preset: 'all', startDate: null, endDate: null };
export const NO_FILTER: RequestFilter = { tab: 'all', scope: 'all', status: 'all', building: null, range: NO_RANGE };

const TAB_OF: Record<string, RequestTab> = { 'lost-found': 'lost', maintenance: 'maintenance', order: 'orders' };
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (value: string | null) => (value && DAY_RE.test(value) ? value : null);

/**
 * 주소의 거르기 값(웹과 같은 이름: `type` · `scope` · `status` · `building` · `date` · `startDate` · `endDate`). 모르는 값은 「전체」.
 * 범위가 있으면 `date` 는 보지 않는다(서버와 같다).
 */
export function requestFilterOf(search: string): RequestFilter {
  const params = new Map<string, string>();
  for (const part of search.replace(/^\?/, '').split('&')) {
    const at = part.indexOf('=');
    if (at <= 0) continue;
    try {
      params.set(part.slice(0, at), decodeURIComponent(part.slice(at + 1).replace(/\+/g, ' ')));
    } catch {
      // 깨진 값은 없는 것으로 본다.
    }
  }
  const startDate = dayOf(params.get('startDate') ?? null);
  const endDate = dayOf(params.get('endDate') ?? null);
  const date = params.get('date');
  const status = params.get('status');
  return {
    tab: TAB_OF[params.get('type') ?? ''] ?? 'all',
    scope: params.get('scope') === 'mine' ? 'mine' : 'all',
    status: status === 'active' || status === 'closed' ? status : 'all',
    building: params.get('building') || null,
    range: startDate || endDate ? { preset: 'all', startDate, endDate } : { preset: date === 'today' || date === '7d' || date === '30d' ? date : 'all', startDate: null, endDate: null },
  };
}

/** 목록 API 에 붙일 쿼리(`requests` 뒤) — 기간만 서버가 거른다. */
export function requestsQuery(range: RequestRange): string {
  const parts: string[] = [];
  if (range.startDate || range.endDate) {
    if (range.startDate) parts.push(`startDate=${range.startDate}`);
    if (range.endDate) parts.push(`endDate=${range.endDate}`);
  } else if (range.preset !== 'all') parts.push(`date=${range.preset}`);
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

export const sameRange = (a: RequestRange, b: RequestRange) => a.preset === b.preset && a.startDate === b.startDate && a.endDate === b.endDate;

const pathOf = (href: string | undefined) => (href ?? '').split(/[?#]/)[0].replace(/\/+$/, '');

type SwapState = { toNative: boolean; active: string; activePath: string | undefined; path: string | undefined; sheet: boolean; writing: boolean; opened: readonly string[] };

/** 이 주소가 「업무 요청」(목록 · 상세 · 새로 쓰기 · 내역)의 것인가 — 스위치를 바꿀 때 「보고 있는가」를 넓게 본다. */
const inRequests = (href: string | undefined) => {
  const path = pathOf(href);
  return path === REQUESTS_HREF || path.startsWith(`${REQUESTS_HREF}/`);
};

/**
 * 서버 스위치가 바뀌었다 — 지금 바꿔도 되면 남는 자리들, 아직이면 null(청소 화면과 같은 규칙).
 * 보고 있는 동안(네이티브 자리 · 요청 주소를 보는 웹 자리)과 시트가 열린 동안은 미룬다.
 * 웹 → 네이티브는 웹 자리가 목록에 있을 때만 — 상세 · 쓰던 양식을 보던 자리를 갑자기 바꾸지 않는다.
 */
export function requestsSwap({ toNative, active, activePath, path, sheet, writing, opened }: SwapState): string[] | null {
  if (active === REQUESTS_SCREEN_ID || inRequests(activePath) || writing || sheet) return null;
  if (toNative && path !== undefined && pathOf(path) !== REQUESTS_HREF) return null;
  return opened.filter((id) => id !== REQUESTS_SCREEN_ID);
}
