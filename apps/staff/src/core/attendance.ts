// 근태 화면의 자리 규칙 — 어느 주소를 네이티브가 맡는가, 쓰는 중에 스위치가 바뀌면 언제 바꾸는가, QR 토큰이 든 주소를 어떻게 남기지 않는가. 순수 함수.

export const ATTENDANCE_HREF = '/mobile/attendance';
/** 자리 id — 메뉴 · 하단 탭의 근태와 같은 id 다. */
export const ATTENDANCE_SCREEN_ID = 'attendance';
/** 웹 촬영 화면(QR · 위치). */
export const CAPTURE_PATH = '/mobile/attendance/capture';

/** 네이티브 근태가 여는 주소 — 근태 홈 하나뿐(촬영 · 기록 · 급여 · 정정 · 연차 · 명단 · 교통비는 웹). */
export function matchAttendance(path: string): { target: null } | null {
  return path === ATTENDANCE_HREF ? { target: null } : null;
}

const pathOf = (href: string | undefined) => (href ?? '').split(/[?#]/)[0].replace(/\/+$/, '');
export const isCapture = (href: string | undefined) => pathOf(href) === CAPTURE_PATH;
/** 근태 홈에서 들어간 웹 화면인가. */
export const isAttendanceSub = (href: string | undefined) => pathOf(href).startsWith(`${ATTENDANCE_HREF}/`);

/**
 * 서버 스위치가 바뀌었을 때 지금 바꿔도 되는가. 바꾸면 그 자리의 화면이 사라지므로 하던 일이 있으면 미룬다.
 * 보고 있는 동안은 늘 미루고(누르려던 단추가 바뀌지 않게), 숨어 있어도 쓰기를 보내는 중(`writing`)이거나
 * 웹 근태 자리가 하위 화면 · 시트를 열어 두었으면 미룬다. `path` = 웹 근태 자리의 지금 주소(없으면 undefined).
 */
export function attendanceCanSwitch(state: { toNative: boolean; watching: boolean; path: string | undefined; sheet: boolean; writing: boolean }): boolean {
  if (state.watching || state.writing || state.sheet) return false;
  return !state.toNative || state.path === undefined || pathOf(state.path) === ATTENDANCE_HREF;
}

/** 근태 웹 화면을 보고 있는가 — 메뉴 자리에서 촬영 · 정정 중일 수 있다. */
export const watchesAttendance = (activeId: string, path: string | undefined) => activeId === ATTENDANCE_SCREEN_ID || pathOf(path) === ATTENDANCE_HREF || isAttendanceSub(path);

type SwapState = { toNative: boolean; active: string; activePath: string | undefined; path: string | undefined; sheet: boolean; writing: boolean; opened: readonly string[] };

/** 미뤄 둔 스위치를 지금 바꾸면 남는 자리들, 아직이면 null. 근태 자리는 닫아 두고 다음에 갈 때 새 쪽으로 연다. */
export function attendanceSwap({ active, activePath, opened, ...rest }: SwapState): string[] | null {
  return attendanceCanSwitch({ ...rest, watching: watchesAttendance(active, activePath) }) ? opened.filter((id) => id !== ATTENDANCE_SCREEN_ID) : null;
}

/** 촬영 화면을 떠나는가 — 그 웹 자리를 닫는다(숨은 채 카메라 · 위치가 살아 있거나, 다음에 열 때 끝난 화면이 나오지 않게). */
export const leavesCapture = (state: { on: boolean; active: string; to: string; menuPane: string; path: string | undefined }) =>
  state.on && state.active === state.menuPane && state.to !== state.menuPane && isCapture(state.path);

/** 네이티브 주소로 간 웹 자리를 `before` 로 되돌려도 되는가 — 근태의 하위 화면은 되돌리면 숨은 채 카메라가 다시 켜진다. */
export const canRevertTo = (before: string | null, on: boolean) => before !== null && !(on && isAttendanceSub(before));

/** 메뉴 자리를 연 네이티브 화면(홈 제외). 메뉴 자리 안에서 이어 연 것이면 처음 연 곳(`before`)을 지킨다. */
export function menuOpener(state: { active: string; before: string | null; menuPane: string; homeId: string; native: (id: string) => boolean }): string | null {
  if (state.active === state.menuPane) return state.before;
  return state.active !== state.homeId && state.native(state.active) ? state.active : null;
}

/** Android 뒤로가 홈 대신 갈 네이티브 화면. 없으면 null(홈으로). */
export const backFromMenu = (state: { active: string; menuPane: string; opener: string | null; native: (id: string) => boolean }) =>
  state.active === state.menuPane && state.opener !== null && state.native(state.opener) ? state.opener : null;

const keyOf = (pair: string) => {
  const raw = pair.split('=')[0];
  try {
    return decodeURIComponent(raw).toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
};

/**
 * 근태 주소에서 QR 토큰을 뺀다. 화면을 처음 열 때만 토큰이 든 주소를 쓰고, 다시 열거나 되돌아갈 때 쓰려고 남기는 주소는 모두 이것을 거친다.
 * 토큰만 있던 촬영 주소는 빼고 나면 「출근」 스캐너가 되므로(퇴근하려던 사람일 수 있다) 근태 홈으로 바꾼다.
 * 네이티브 근태 스위치와 상관없이 늘 쓰인다. 다른 화면의 `token` 은 건드리지 않는다. 절대 주소 · 경로 모두 받는다.
 */
export function withoutQrToken(href: string): string {
  const [, head, query = '', hash = ''] = /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(href) ?? [];
  if (!query || !head?.includes(ATTENDANCE_HREF)) return href;
  const pairs = query.slice(1).split('&').filter(Boolean);
  const kept = pairs.filter((pair) => keyOf(pair) !== 'token');
  const scanned = kept.length < pairs.length && /\/capture\/*$/.test(head) && !kept.some((pair) => keyOf(pair) === 'mode');
  if (scanned) return head.slice(0, head.indexOf(ATTENDANCE_HREF)) + ATTENDANCE_HREF;
  return `${head}${kept.length ? `?${kept.join('&')}` : ''}${hash}`;
}
