// 세션 — core/session.ts(순수 로직)에 기기 저장소 · 네트워크 · 웹 화면 지우기를 이어 붙이고 화면에 상태를 준다.
// 판단은 여기서 하지 않는다. 토큰은 vault 밖으로 내보내지 않는다(넘기기 헤더 한 번 제외).
import * as Crypto from 'expo-crypto';
import Constants from 'expo-constants';
import { getLocales } from 'expo-localization';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';

import { createPayMask, type PayMask } from '../attendance/payMask';
import { createCleaningBoardGate, createCleaningBoardStore, type CleaningBoardGateKeeper, type CleaningBoardStore } from '../cleaning/boardStore';
import { createRequestsGate, createRequestsStore, type RequestsGateKeeper, type RequestsStore } from '../requests/store';
import { createCleaningGate, createCleaningStore, type CleaningGateKeeper, type CleaningStore } from '../cleaning/store';
import { createAttendanceGate, createAttendanceStore, type AttendanceGateKeeper, type AttendanceStore } from '../attendance/store';
import { createApi } from '../core/api';
import { readConfig, type AppConfig } from '../core/config';
import { formatAppClientHeader } from '../core/contract';
import { createGoogleSignIn, readGoogleConfig } from '../core/google';
import { HANDOFF_TIMEOUT_MS, type HandoffEvent } from '../core/handoff';
import type { LoginOutcome } from '../core/login';
import { createRefresher } from '../core/refresh';
import {
  INITIAL_SESSION,
  createSessionController,
  type HandoffTicket,
  type SaveTabsResult,
  type SessionController,
  type SessionState,
  type SwitchResult,
} from '../core/session';
import { createVault } from '../core/vault';
import { safeVersion } from '../core/version';
import { LOCALES, copyFor, resolveLocale, type Copy, type Locale } from '../i18n/copy';
import { createHomeLive, tablesClient } from '../home/live';
import { createServerClock } from '../home/serverClock';
import { createHomeGate, createHomeStore, type HomeGate, type HomeStore } from '../home/store';
import { createMessagesGate, type MessagesGate } from '../messages/gate';
import { createPhotos, type Photos } from '../messages/photos';
import { createLiveManager, type LiveClient } from '../messages/realtime';
import { createMessagesStore, type MessagesStore } from '../messages/store';
import { createGooglePort } from '../native/googleSignIn';
import { forgetPhotos } from '../native/photoCache';
import { clearReplyPhotoTemp, discardFile, preparePhoto, uploadPhoto } from '../native/replyPhotos';
import { createRealtimeHub } from '../native/realtimeClient';
import { createRefreshExchange } from '../native/refreshExchange';
import { localeStore, payMaskStore, sessionStorage } from '../native/tokenStore';
import { webData } from '../native/webData';

type SessionValue = SessionState & {
  config: AppConfig | null;
  version: string;
  locale: Locale;
  t: Copy;
  setLocale: (locale: Locale) => void;
  signIn: (email: string, password: string, captchaToken: string | null) => Promise<LoginOutcome>;
  /** 빌드에 Google 클라이언트 id 가 들어 있다 — 아니면 로그인 화면은 Google 단추를 그리지 않는다. */
  googleEnabled: boolean;
  /** `onSending` — 계정 창이 끝나고 토큰을 서버에 보내기 직전에 한 번. 그 전에는 비밀번호 로그인을 막지 않는다. */
  signInWithGoogle: (onSending?: () => void) => Promise<LoginOutcome>;
  /** `webSignOut` — 열려 있는 웹 화면에서 로그아웃 주소를 부르는 일(셸이 넘긴다). */
  logout: (webSignOut?: () => Promise<void>) => Promise<void>;
  switchOrganization: (organizationId: string) => Promise<SwitchResult>;
  /** 하단 탭 저장 — 화면에는 바로 반영되고, 실패하면 저절로 되돌아간다(`failed` 일 때만 알려 준다). */
  saveBottomTabs: (tabIds: readonly string[]) => Promise<SaveTabsResult>;
  reload: () => Promise<void>;
  /** 메뉴 · 탭을 조용히 다시 읽는다(화면은 그대로 — 연결이 안 되면 지금 값을 둔다). */
  refreshMe: () => void;
  prepareHandoff: () => Promise<HandoffTicket>;
  webEvent: (event: HandoffEvent) => void;
  retryHandoff: () => void;
  /** 손님 메시지 화면의 메모리 상태 — 설정을 읽기 전에는 없다. 기기 저장소에 남기지 않는다. */
  messages: MessagesStore | null;
  /** 답장에 붙이는 사진(한 번에 한 대화) — 회사 바꾸기 · 로그아웃 때 스토어와 함께 버린다. */
  photos: Photos | null;
  /** 메시지 화면이 보인다 / 안 보인다 — 보이는 동안 스토어가 비워지면 다시 채운다(`messages/gate.ts`). */
  wantMessages: (on: boolean) => void;
  /** 네이티브 홈의 자료 — 메모리에만 있다(손님 이름). 설정을 읽기 전에는 없다. */
  home: HomeStore | null;
  /** 네이티브 홈이 켜져 있다 / 아니다 — 꺼지면 구독과 자료를 버린다. */
  wantHome: (on: boolean) => void;
  /** 네이티브 근태의 자료 — 메모리에만 있다(급여 · 근무 시각). 설정을 읽기 전에는 없다. */
  attendance: AttendanceStore | null;
  /** 「오늘 내 방」 자료 — 네이티브 화면이 켜진 사람만 채운다. 문 번호는 여기에도 화면을 보는 동안만 있다. */
  cleaning: CleaningStore | null;
  /** 「청소 현황」 — 배정 권한이 있고 스위치가 켜진 사람만 쓴다. */
  cleaningBoard: CleaningBoardStore | null;
  /** 「업무 요청」 — 스위치가 켜진 사람만 쓴다. 읽기만 한다. */
  requests: RequestsStore | null;
  /** 네이티브 근태가 켜져 있다 / 아니다 — 꺼지면 자료를 버린다. */
  wantAttendance: (on: boolean) => void;
  wantCleaning: (on: boolean) => void;
  wantCleaningBoard: (on: boolean) => void;
  wantRequests: (on: boolean) => void;
  /** 급여 금액 가리기(기기에 남는 것은 가렸는지뿐). */
  payMask: PayMask;
  /** 알림 · 링크로 온 대화를 연다(문지기를 거친다). */
  openMessage: (threadId: string) => boolean;
};

const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('SessionProvider is missing');
  return value;
}

const payMask = createPayMask(payMaskStore);
const VERSION = safeVersion(Constants.expoConfig?.version);

function deviceLocale(): Locale {
  try {
    return resolveLocale(getLocales()[0]?.languageTag);
  } catch {
    return 'en';
  }
}

/**
 * Google 클라이언트 id(빌드 설정). 비밀이 아니고 회사마다 다르지도 않다 — 이 앱을 내는 쪽의 Google Cloud 값이다.
 * 없거나 모양이 다르면 null: Google 단추도, 네이티브 라이브러리를 부르는 일도 없다.
 */
const GOOGLE = readGoogleConfig(
  {
    webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
    iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
  },
  Platform.OS === 'android' ? 'android' : 'ios',
);

function isLocale(value: unknown): value is Locale {
  return (LOCALES as readonly unknown[]).includes(value);
}

function createController(
  config: AppConfig,
  onChange: (state: SessionState) => void,
  onLanguage: (language: unknown) => void,
): { controller: SessionController; messages: MessagesStore; gate: MessagesGate; photos: Photos; home: HomeStore; homeGate: HomeGate; attendance: AttendanceStore; attendanceGate: AttendanceGateKeeper; cleaning: CleaningStore; cleaningGate: CleaningGateKeeper; cleaningBoard: CleaningBoardStore; cleaningBoardGate: CleaningBoardGateKeeper; requests: RequestsStore; requestsGate: RequestsGateKeeper } {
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
      save: async (tokens, generation) => {
        const saved = await vault.replaceTokens(slot, tokens, generation);
        // 접근 토큰이 새로 나왔다 — 붙어 있는 실시간에도 넣는다.
        if (slot === 'app') {
          messages.tokenChanged();
          home.tokenChanged();
          cleaning.tokenChanged();
          cleaningBoard.tokenChanged();
          requests.tokenChanged();
        }
        return saved;
      },
      exchange: createRefreshExchange(config),
      discard: (tokens) => void api({ method: 'POST', path: 'auth/logout', token: tokens.accessToken }),
    });
  const appRefresher = refresherFor('app');
  const webRefresher = refresherFor('web');
  // 실시간 소켓은 처음 구독할 때 하나 만들어 메시지 · 홈이 같이 쓴다. 쓰는 곳마다 제 몫(lane)을 받는다.
  const hub = createRealtimeHub(config);
  const liveOn = (client: LiveClient) =>
    createLiveManager({
      client: () => client,
      accessToken: async () => vault.record()?.app.accessToken ?? null,
      expiresAt: () => vault.record()?.app.expiresAt ?? null,
      // 세션의 갱신 한 줄을 그대로 탄다 — 401 뒤 갱신과 겹쳐도 한 번만 바꾼다.
      ensureFresh: (skewSeconds) => appRefresher.ensureFresh(Date.now(), skewSeconds),
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    });
  const messages: MessagesStore = createMessagesStore({
    call: api,
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    live: liveOn(hub.lane()),
    // 확인이 끝난 뒤에도 세션이 준비 상태면(연결 문제 등) 문지기가 다시 들어가게 한다.
    onSessionDoubt: () => void controller.refreshQuietly().finally(() => gate.sync()),
    // 스토어가 비워질 때(회사 바꾸기 · 로그아웃 · 401 · 403) 붙이던 사진도 올림을 끊고 임시 파일을 지운다.
    // 답장의 중복 방지 키 — 기기의 안전한 난수로 만든다(Hermes 에 `crypto` 가 없어도 같다).
    newKey: () => Crypto.randomUUID(),
    // 실려 간 사진은 그 대화를 떠나 있어도 치운다.
    onPhotosSent: (conversationId, photoIds) => photos.sent(photoIds, conversationId),
    // 서버가 사진이 없다고 거절하면 다시 올릴 수 있게 실패로 돌린다.
    onPhotosMissing: (conversationId, photoIds) => photos.missing(photoIds, conversationId),
    forgetMedia: () => {
      forgetPhotos();
      photos.drop();
    },
  });
  // 앱을 시작할 때 한 번 — 지난번에 남은 줄인 사진(내가 만든 폴더만)을 지운다.
  clearReplyPhotoTemp();
  let photoSeq = 0;
  const photos: Photos = createPhotos({
    prepare: preparePhoto,
    slots: (conversationId, mimes, signal) => messages.writer.photoSlots(conversationId, mimes, signal),
    upload: (slot, uri, onProgress, signal) => uploadPhoto(config, slot, uri, onProgress, signal),
    discard: discardFile,
    newId: () => `p${(photoSeq += 1)}`,
    // 보내는 중이거나 결과를 모르는 대화의 사진은 대화를 바꿔도 지킨다 — 같은 키로 다시 보낼 수 있게.
    held: (conversationId) => messages.writer.holds(conversationId),
  });
  const gate = createMessagesGate({ store: messages, session: () => controller.state() });
  const home: HomeStore = createHomeStore({
    clock: createServerClock({ mono: () => performance.now(), wall: () => Date.now(), monoCountsSleep: Platform.OS === 'ios' }),
    call: api,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    live: createHomeLive({ broadcast: liveOn(hub.lane()), tables: liveOn(tablesClient(hub.lane())) }),
    onSessionDoubt: () => void controller.refreshQuietly().finally(() => homeGate.sync()),
  });
  const homeGate = createHomeGate({ store: home, session: () => controller.state() });
  const attendance: AttendanceStore = createAttendanceStore({
    clock: createServerClock({ mono: () => performance.now(), wall: () => Date.now(), monoCountsSleep: Platform.OS === 'ios' }),
    call: api,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    onSessionDoubt: () => void controller.refreshQuietly().finally(() => attendanceGate.sync()),
  });
  const attendanceGate = createAttendanceGate({ store: attendance, session: () => controller.state() });
  const cleaning: CleaningStore = createCleaningStore({
    clock: createServerClock({ mono: () => performance.now(), wall: () => Date.now(), monoCountsSleep: Platform.OS === 'ios' }),
    call: api,
    live: liveOn(hub.lane()),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    onSessionDoubt: () => void controller.refreshQuietly().finally(() => cleaningGate.sync()),
  });
  const cleaningGate = createCleaningGate({ store: cleaning, session: () => controller.state() });
  const cleaningBoard: CleaningBoardStore = createCleaningBoardStore({
    clock: createServerClock({ mono: () => performance.now(), wall: () => Date.now(), monoCountsSleep: Platform.OS === 'ios' }),
    call: api,
    // 같은 주제는 허브가 채널 하나로 나눠 쓴다(「오늘 내 방」과 같은 주제여도 구독은 하나).
    live: liveOn(hub.lane()),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    onSessionDoubt: () => void controller.refreshQuietly().finally(() => cleaningBoardGate.sync()),
  });
  const cleaningBoardGate = createCleaningBoardGate({ store: cleaningBoard, session: () => controller.state() });
  const requests: RequestsStore = createRequestsStore({
    clock: createServerClock({ mono: () => performance.now(), wall: () => Date.now(), monoCountsSleep: Platform.OS === 'ios' }),
    call: api,
    // 표 변경(수리 · 분실물 · 주문) — 무엇을 들을지는 목록 응답이 정한다.
    live: liveOn(tablesClient(hub.lane())),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    onSessionDoubt: () => void controller.refreshQuietly().finally(() => requestsGate.sync()),
  });
  const requestsGate = createRequestsGate({ store: requests, session: () => controller.state() });
  const controller: SessionController = createSessionController({
    origin: config.origin,
    vault,
    api,
    // 회사 바꾸기 · 로그아웃 · 세션 끝: 구독을 먼저 끊고 메모리의 메시지 · 홈 · 근태 자료를 비운다. 하나가 실패해도 나머지는 비운다.
    onLeave: () => {
      try {
        messages.leave();
      } finally {
        try {
          home.leave();
        } finally {
          try {
            attendance.leave();
          } finally {
            try {
              cleaning.leave();
            } finally {
              try {
                cleaningBoard.leave();
              } finally {
                requests.leave();
                payMask.reset();
              }
            }
          }
        }
      }
    },
    google: GOOGLE
      ? createGoogleSignIn({
          port: createGooglePort(GOOGLE),
          randomBytes: (count) => Crypto.getRandomBytes(count),
          sha256Hex: (text) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text),
        })
      : undefined,
    ensureWebFresh: () => webRefresher.ensureFresh(Date.now(), 120),
    wipe: { everything: () => webData.clearAll(), storage: () => webData.clearStorage(config.origin) },
    now: () => Date.now(),
    onLanguage,
    onChange: (state) => {
      onChange(state);
      // 회사 바꾸기가 거절 · 응답을 잃어 같은 회사로 돌아왔을 때 등 — 비워진 스토어를 다시 채운다.
      gate.sync();
      homeGate.sync();
      attendanceGate.sync();
      cleaningGate.sync();
      cleaningBoardGate.sync();
      requestsGate.sync();
    },
  });
  return { controller, messages, gate, photos, home, homeGate, attendance, attendanceGate, cleaning, cleaningGate, cleaningBoard, cleaningBoardGate, requests, requestsGate };
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>(INITIAL_SESSION);
  const [locale, setLocaleState] = useState<Locale>(deviceLocale);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const controller = useRef<SessionController | null>(null);
  const [messages, setMessages] = useState<MessagesStore | null>(null);
  const [photos, setPhotos] = useState<Photos | null>(null);
  const gate = useRef<MessagesGate | null>(null);
  const [home, setHome] = useState<HomeStore | null>(null);
  const homeGate = useRef<HomeGate | null>(null);
  const [attendance, setAttendance] = useState<AttendanceStore | null>(null);
  const attendanceGate = useRef<AttendanceGateKeeper | null>(null);
  const [cleaning, setCleaning] = useState<CleaningStore | null>(null);
  const cleaningGate = useRef<CleaningGateKeeper | null>(null);
  const [cleaningBoard, setCleaningBoard] = useState<CleaningBoardStore | null>(null);
  const cleaningBoardGate = useRef<CleaningBoardGateKeeper | null>(null);
  const [requests, setRequests] = useState<RequestsStore | null>(null);
  const requestsGate = useRef<RequestsGateKeeper | null>(null);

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
    controller.current = created.controller;
    gate.current = created.gate;
    homeGate.current = created.homeGate;
    setHome(created.home);
    attendanceGate.current = created.attendanceGate;
    setAttendance(created.attendance);
    cleaningGate.current = created.cleaningGate;
    setCleaning(created.cleaning);
    cleaningBoardGate.current = created.cleaningBoardGate;
    setCleaningBoard(created.cleaningBoard);
    requestsGate.current = created.requestsGate;
    setRequests(created.requests);
    setMessages(created.messages);
    setPhotos(created.photos);
    setConfig(read.config);
    void (async () => {
      const saved = await localeStore.load();
      if (isLocale(saved)) setLocaleState(saved);
      await created.controller.boot();
    })();
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        // 뒤에 있는 동안은 실시간의 토큰 갱신 · 다시 붙기를 돌리지 않는다.
        messages?.paused();
        home?.paused();
        attendance?.paused();
        // 뒤로 가면 열어 둔 문 번호도 지운다.
        cleaning?.paused();
        cleaningBoard?.paused();
        requests?.paused();
        return;
      }
      void controller.current?.resumed();
      messages?.resumed();
      home?.resumed();
      attendance?.resumed();
      cleaning?.resumed();
      cleaningBoard?.resumed();
      requests?.resumed();
    });
    return () => subscription.remove();
  }, [attendance, cleaning, cleaningBoard, home, messages, requests]);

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
      signInWithGoogle: async (onSending?: () => void): Promise<LoginOutcome> =>
        controller.current?.signInWithGoogle(onSending) ?? { kind: 'cancelled' },
      logout: async (webSignOut?: () => Promise<void>) => controller.current?.logout(webSignOut),
      switchOrganization: async (id: string): Promise<SwitchResult> => controller.current?.switchOrganization(id) ?? 'failed',
      saveBottomTabs: async (tabIds: readonly string[]): Promise<SaveTabsResult> => controller.current?.saveBottomTabs(tabIds) ?? 'failed',
      reload: async () => controller.current?.reload(),
      refreshMe: () => {
        const now = controller.current?.state();
        if (now?.phase.kind === 'ready' && !now.switching && !now.ending) void controller.current?.refreshQuietly();
      },
      prepareHandoff: async (): Promise<HandoffTicket> => controller.current?.prepareHandoff() ?? { kind: 'unreachable' },
      webEvent: (event: HandoffEvent) => controller.current?.webEvent(event),
      retryHandoff: () => controller.current?.retryHandoff(),
      wantHome: (on: boolean) => homeGate.current?.want(on),
      wantAttendance: (on: boolean) => attendanceGate.current?.want(on),
      wantCleaning: (on: boolean) => cleaningGate.current?.want(on),
      wantCleaningBoard: (on: boolean) => cleaningBoardGate.current?.want(on),
      wantRequests: (on: boolean) => requestsGate.current?.want(on),
      wantMessages: (on: boolean) => gate.current?.want(on),
      openMessage: (threadId: string) => gate.current?.open(threadId) ?? false,
    }),
    [],
  );

  const value = useMemo<SessionValue>(
    () => ({ ...state, ...actions, googleEnabled: GOOGLE !== null, config, version: VERSION, locale, t: copyFor(locale), setLocale, messages, photos, home, attendance, cleaning, cleaningBoard, requests, payMask }),
    [actions, attendance, cleaning, cleaningBoard, config, home, locale, messages, photos, requests, setLocale, state],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
