// 세션 — core/session.ts(순수 로직)에 기기 저장소 · 네트워크 · 웹 화면 지우기를 이어 붙이고 화면에 상태를 준다.
// 판단은 여기서 하지 않는다. 토큰은 vault 밖으로 내보내지 않는다(넘기기 헤더 한 번 제외).
import Constants from 'expo-constants';
import { getLocales } from 'expo-localization';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';

import { createApi } from '../core/api';
import { readConfig, type AppConfig } from '../core/config';
import { formatAppClientHeader } from '../core/contract';
import { HANDOFF_TIMEOUT_MS, type HandoffEvent } from '../core/handoff';
import type { LoginOutcome } from '../core/login';
import { createRefresher } from '../core/refresh';
import {
  INITIAL_SESSION,
  createSessionController,
  type HandoffTicket,
  type SessionController,
  type SessionState,
  type SwitchResult,
} from '../core/session';
import { createVault } from '../core/vault';
import { safeVersion } from '../core/version';
import { LOCALES, copyFor, resolveLocale, type Copy, type Locale } from '../i18n/copy';
import { createRefreshExchange } from '../native/refreshExchange';
import { localeStore, sessionStorage } from '../native/tokenStore';
import { webData } from '../native/webData';

type SessionValue = SessionState & {
  config: AppConfig | null;
  version: string;
  locale: Locale;
  t: Copy;
  setLocale: (locale: Locale) => void;
  signIn: (email: string, password: string, captchaToken: string | null) => Promise<LoginOutcome>;
  /** `webSignOut` — 열려 있는 웹 화면에서 로그아웃 주소를 부르는 일(셸이 넘긴다). */
  logout: (webSignOut?: () => Promise<void>) => Promise<void>;
  switchOrganization: (organizationId: string) => Promise<SwitchResult>;
  reload: () => Promise<void>;
  prepareHandoff: () => Promise<HandoffTicket>;
  webEvent: (event: HandoffEvent) => void;
  retryHandoff: () => void;
};

const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('SessionProvider is missing');
  return value;
}

const VERSION = safeVersion(Constants.expoConfig?.version);

function deviceLocale(): Locale {
  try {
    return resolveLocale(getLocales()[0]?.languageTag);
  } catch {
    return 'en';
  }
}

function isLocale(value: unknown): value is Locale {
  return (LOCALES as readonly unknown[]).includes(value);
}

function createController(
  config: AppConfig,
  onChange: (state: SessionState) => void,
  onLanguage: (language: unknown) => void,
): SessionController {
  const vault = createVault(sessionStorage);
  // 앱 API 는 Bearer 만 쓴다 — 웹 화면의 쿠키를 싣지도, 받은 쿠키를 남기지도 않는다.
  const api = createApi({
    origin: config.origin,
    clientHeader: formatAppClientHeader({ platform: Platform.OS === 'android' ? 'android' : 'ios', version: VERSION }),
    fetch: (url, init) => fetch(url, { ...init, credentials: 'omit' }),
    accessToken: async () => vault.record()?.app.accessToken ?? null,
    refresh: (used) => appRefresher.refresh(used),
  });
  const refresherFor = (slot: 'app' | 'web') =>
    createRefresher({
      load: () => {
        const record = vault.record();
        const tokens = slot === 'app' ? record?.app : record?.web.state === 'pending' ? record.web.tokens : null;
        return tokens ? { tokens, generation: vault.generation() } : null;
      },
      save: (tokens, generation) => vault.replaceTokens(slot, tokens, generation),
      exchange: createRefreshExchange(config),
      discard: (tokens) => void api({ method: 'POST', path: 'auth/logout', token: tokens.accessToken }),
    });
  const appRefresher = refresherFor('app');
  const webRefresher = refresherFor('web');
  return createSessionController({
    origin: config.origin,
    vault,
    api,
    ensureWebFresh: () => webRefresher.ensureFresh(Date.now(), 120),
    wipe: { everything: () => webData.clearAll(), storage: () => webData.clearStorage(config.origin) },
    now: () => Date.now(),
    onLanguage,
    onChange,
  });
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>(INITIAL_SESSION);
  const [locale, setLocaleState] = useState<Locale>(deviceLocale);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const controller = useRef<SessionController | null>(null);

  // 앱을 켤 때: 설정 → 저장된 로그인 → `/me`.
  useEffect(() => {
    if (controller.current) return;
    const read = readConfig(
      {
        serverUrl: process.env.EXPO_PUBLIC_FOLDY_SERVER_URL,
        supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
        supabaseKey: process.env.EXPO_PUBLIC_SUPABASE_KEY,
      },
      __DEV__,
    );
    if (!read.ok) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 켤 때 한 번, 빌드 설정을 읽은 결과
      setState({ ...INITIAL_SESSION, phase: { kind: 'config-error', issues: read.issues } });
      return;
    }
    const created = createController(read.config, setState, (language) => {
      if (isLocale(language)) setLocaleState(language);
    });
    controller.current = created;
    setConfig(read.config);
    void (async () => {
      const saved = await localeStore.load();
      if (isLocale(saved)) setLocaleState(saved);
      await created.boot();
    })();
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void controller.current?.resumed();
    });
    return () => subscription.remove();
  }, []);

  // 넘기기가 끝나지 않으면 빈 화면에 멈추지 않고 「다시 시도」로. 확인 · 넘기는 중을 통틀어 한 번만 잰다.
  const { phase, webStage, handoffAttempt, epoch } = state;
  const handing = (phase.kind === 'ready' || phase.kind === 'onboarding') && (webStage === 'checking' || webStage === 'moving');
  useEffect(() => {
    if (!handing) return;
    const timer = setTimeout(() => controller.current?.webEvent({ type: 'timeout' }), HANDOFF_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [epoch, handing, handoffAttempt]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    void localeStore.save(next);
  }, []);

  const actions = useMemo(
    () => ({
      signIn: async (email: string, password: string, captchaToken: string | null): Promise<LoginOutcome> =>
        controller.current?.signIn(email, password, captchaToken) ?? { kind: 'message', message: { key: 'generic' } },
      logout: async (webSignOut?: () => Promise<void>) => controller.current?.logout(webSignOut),
      switchOrganization: async (id: string): Promise<SwitchResult> => controller.current?.switchOrganization(id) ?? 'failed',
      reload: async () => controller.current?.reload(),
      prepareHandoff: async (): Promise<HandoffTicket> => controller.current?.prepareHandoff() ?? { kind: 'unreachable' },
      webEvent: (event: HandoffEvent) => controller.current?.webEvent(event),
      retryHandoff: () => controller.current?.retryHandoff(),
    }),
    [],
  );

  const value = useMemo<SessionValue>(
    () => ({ ...state, ...actions, config, version: VERSION, locale, t: copyFor(locale), setLocale }),
    [actions, config, locale, setLocale, state],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
