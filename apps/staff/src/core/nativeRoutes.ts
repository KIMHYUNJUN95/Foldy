// 주소 → 화면. 메뉴 · 하단 탭 · 웹 화면 안의 링크 · 네이티브 화면이 여는 링크가 모두 여기로 정한다. 순수 함수.
// 네이티브 화면이 스스로 「내가 열 수 있다」고 한 주소만 네이티브로 가고, 나머지(모르는 주소 · 꺼진 화면)는 웹이다.
import { withoutQrToken } from './attendance';
import { normalizePath } from './urls';

/** 네이티브 화면이 아는 주소. `target` = 그 화면에서 바로 열 것(예: 대화 id), 첫 화면이면 null. 모르는 주소면 null 을 돌려준다. */
/** `search` — 주소의 `?` 뒤(`?work=1`, 없으면 빈 글). 쿼리로 갈리는 화면(청소 현황)만 본다. */
export type NativeRoute = { id: string; match: (path: string, search: string) => { target: string | null } | null };

/** `search` — 주소의 `?` 뒤(`?mode=in`, 없으면 빈 글). 앱 틀의 상태에 남으므로 QR 토큰은 빼고 준다. */
export type Destination = { kind: 'native'; screen: string; target: string | null; search: string } | { kind: 'web'; href: string };

/** 서버가 켜고 끄는 화면(`server`)은 `/me` 의 `nativeScreens` 에 있을 때만 남긴다. 표시가 없는 화면은 빌드 스위치가 정한 그대로다. */
export function servedRoutes<T extends NativeRoute & { server?: string }>(routes: readonly T[], served: readonly string[] | undefined): T[] {
  return routes.filter((route) => route.server === undefined || (served ?? []).includes(route.server));
}

/** 이 사람에게 켜진 네이티브 화면 — 서버가 준 메뉴 · 탭의 주소가 그 화면의 것일 때만(같은 id 라도 다른 주소를 줄 때가 있다). */
export function openNatives<T extends NativeRoute>(routes: readonly T[], rows: readonly { id: string; href: string }[]): T[] {
  return routes.filter((route) => rows.some((row) => row.id === route.id && resolveHref(row.href, [route]).kind === 'native'));
}

/** `natives` — 지금 켜진 화면만 준다(`openNatives`). */
export function resolveHref(href: string, natives: readonly NativeRoute[]): Destination {
  const path = href.startsWith('/') && !href.startsWith('//') ? normalizePath(href.split(/[?#]/)[0]) : null;
  if (path) {
    const query = /\?[^#]*/.exec(href.split('#')[0])?.[0] ?? '';
    for (const { id, match } of natives) {
      const found = match(path, query);
      if (found) return { kind: 'native', screen: id, target: found.target, search: /\?[^#]*/.exec(withoutQrToken(href).split('#')[0])?.[0] ?? '' };
    }
  }
  return { kind: 'web', href };
}
