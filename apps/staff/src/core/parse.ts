// 서버 응답 모양 확인 — 틀리면 null(부른 쪽이 「다시 시도」로 다룬다). 모르는 새 필드는 무시하고, 없어도 되는 값은 빈 값으로 채운다.
import type { AppLoginTokenStatus, AppMeSuccess, AppSessionTokens } from './contract';
import { cleanItems } from './menu';
import { jwtSubject, readTokens } from './vault';

type Fields = Record<string, unknown>;

function record(value: unknown): Fields | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : null;
}
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const texts = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

function tierOf(value: unknown): AppMeSuccess['user']['tier'] {
  return value === 'admin' || value === 'manager' || value === 'staff' ? value : null;
}

/** 누구인지 · 어느 회사인지는 꼭 있어야 한다. */
export function parseMe(data: unknown): AppMeSuccess | null {
  const root = record(data);
  const user = record(root?.user);
  const organization = record(root?.organization);
  if (!root || !text(user?.id) || !text(organization?.id)) return null;
  const menu = record(root.menu);
  const minimum = record(root.minimumClientVersion);
  const language = user?.language;
  return {
    ok: true,
    user: {
      id: text(user?.id),
      name: text(user?.name),
      email: text(user?.email),
      // 모르는 언어는 그대로 넘긴다 — 세션이 아는 언어일 때만 쓴다.
      language: language as AppMeSuccess['user']['language'],
      tier: tierOf(user?.tier),
      platformOperator: user?.platformOperator === true,
    },
    organization: { id: text(organization?.id), name: text(organization?.name) },
    switchableOrganizations: (Array.isArray(root.switchableOrganizations) ? root.switchableOrganizations : []).flatMap((item) => {
      const org = record(item);
      return org && text(org.id) ? [{ id: text(org.id), name: text(org.name), tier: tierOf(org.tier) }] : [];
    }),
    capabilities: texts(root.capabilities),
    enabledFeatures: texts(root.enabledFeatures),
    bottomTabs: cleanItems(root.bottomTabs),
    menu: {
      main: cleanItems(menu?.main),
      ops: cleanItems(menu?.ops),
      pinned: cleanItems(menu?.pinned),
      tabCandidates: cleanItems(menu?.tabCandidates),
    },
    minimumClientVersion: { ios: text(minimum?.ios), android: text(minimum?.android) },
  };
}

export type ParsedLogin = { status: AppLoginTokenStatus; userId: string; app: AppSessionTokens; web: AppSessionTokens };

/** 앱 토큰과 웹 화면용 토큰이 같은 사람 것일 때만 받는다. */
export function parseLogin(data: unknown): ParsedLogin | null {
  const root = record(data);
  const status = root?.status;
  if (status !== 'ready' && status !== 'needs_profile' && status !== 'needs_membership') return null;
  const app = readTokens(root?.app);
  const web = readTokens(root?.web);
  const userId = jwtSubject(app?.accessToken);
  if (!app || !web || !userId || jwtSubject(web.accessToken) !== userId) return null;
  return { status, userId, app, web };
}
