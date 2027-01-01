// 로고 화면 — 앱을 켤 때 · 로그인 직후 · 30초 넘게 떠났다 돌아왔을 때 화면 맨 위에 잠깐 덮는다. 뒤의 화면은 그동안 그대로 열린다
// (떼거나 다시 그리지 않는다). 무엇을 언제는 core/splash.ts, 그림은 SplashLogo.tsx.
import * as SplashScreen from 'expo-splash-screen';
import { useCallback, useEffect, useState } from 'react';
import { AccessibilityInfo, AppState, Platform } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { HARD_STOP_MS, OUT_MS, dayKey, isLoginEntry, leaveIn, playsOnReturn, splashEntry, splashKind, splashReady, type SplashKind } from '../core/splash';
import { isBelowMinimum } from '../core/version';
import { splashDayStore } from '../native/tokenStore';
import { useSession } from '../session/SessionProvider';
import { SplashLogo } from './SplashLogo';
import { isCalm, takeBrowsing, takeLoginSpot, usePageShown, type Spot } from './signals';

// 시스템 시작 화면은 앱의 로고가 그려진 뒤에 치운다. 같은 자리 · 같은 그림이라 흐리게 겹칠 것이 없다.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);
SplashScreen.setOptions({ duration: 0, fade: false });

type Play = { id: number; kind: SplashKind; from: 'cold' | 'login' | 'return'; spot: Spot | null };
let plays = 0;

function newPlay(from: Play['from'], reduced: boolean): Play {
  const today = dayKey(new Date());
  const kind = splashKind({ reduced, login: from === 'login', lastDay: splashDayStore.load(), today });
  // 오늘 봤다고 적지 못하면 짧은 쪽 — 켤 때마다 긴 모션이 나오지 않게(로그인 직후는 늘 전체).
  const saved = kind !== 'full' || splashDayStore.save(today);
  return { id: (plays += 1), kind: saved || from === 'login' ? kind : 'quick', from, spot: from === 'login' && !reduced ? takeLoginSpot() : null };
}

export function SplashGate() {
  const { phase, epoch, webStage, version, t } = useSession();
  // 앱을 켤 때의 값(바뀌지 않는다). 켜 둔 채 바꾼 것은 아래에서 돌아올 때마다 다시 묻는다.
  const reducedAtStart = useReducedMotion();
  const [reduced, setReduced] = useState(reducedAtStart);
  const pageShown = usePageShown(epoch);
  const [play, setPlay] = useState<Play | null>(() => newPlay('cold', reduced));

  // 로그인 화면이 사라지는 바로 그 그림에 로고가 있어야 한다(사이에 흰 화면이 끼지 않게) — effect 가 아니라 그리는 중에 바꾼다.
  const [seen, setSeen] = useState(phase.kind);
  if (seen !== phase.kind) {
    setSeen(phase.kind);
    if (isLoginEntry(seen, phase.kind)) setPlay(newPlay('login', reduced || reducedAtStart));
  }

  useEffect(() => {
    let awaySince: number | null = null;
    let calmBefore: boolean | null = null;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        // iOS 는 떠나는 길에 자판을 내린다 — 처음 멈추는 순간의 모습을 적어 둔다.
        calmBefore ??= isCalm();
        if (next === 'background') awaySince ??= Date.now();
        return;
      }
      const awayMs = awaySince === null ? null : Date.now() - awaySince;
      const browsed = takeBrowsing();
      const before = !browsed && (calmBefore ?? false);
      awaySince = null;
      calmBefore = null;
      void AccessibilityInfo.isReduceMotionEnabled()
        .catch(() => true)
        .then((now) => {
          setReduced(now);
          // 묻는 사이 또 떠났으면 틀지 않는다. 켤 때 줄이기였으면 움직임 도구가 계속 줄이기로 돌아 로고가 뚝 사라진다 — 다시 켤 때부터.
          if (AppState.currentState !== 'active') return;
          if (playsOnReturn({ awayMs, calmBefore: before, calmNow: isCalm(), reduced: now || reducedAtStart })) setPlay((current) => current ?? newPlay('return', false));
        });
    });
    return () => subscription.remove();
  }, [reducedAtStart]);

  const done = useCallback((id: number) => setPlay((current) => (current?.id === id ? null : current)), []);

  if (!play) return null;
  const minimum = phase.kind === 'ready' ? phase.me.minimumClientVersion?.[Platform.OS === 'ios' ? 'ios' : 'android'] : undefined;
  const ready = splashReady({ phase: phase.kind, webStage, pageShown, outdated: isBelowMinimum(version, minimum) });
  return <Splash key={play.id} play={play} ready={ready} tagline={t.splashTagline} onDone={done} />;
}

function Splash({ play, ready, tagline, onDone }: { play: Play; ready: boolean; tagline: string; onDone: (id: number) => void }) {
  const { id, kind, from, spot } = play;
  const [startedAt] = useState(() => Date.now());
  // 로고가 배치돼 움직임이 시작한 때 — 글자가 나오는 쪽은 머무는 시간을 여기서부터 센다.
  const [shownAt, setShownAt] = useState<number | null>(null);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (leaving) return;
    const now = Date.now();
    const timer = setTimeout(() => setLeaving(true), leaveIn(kind, now - startedAt, ready, splashEntry(kind, from === 'cold'), shownAt === null ? null : now - shownAt));
    return () => clearTimeout(timer);
  }, [from, kind, leaving, ready, shownAt, startedAt]);

  useEffect(() => {
    const timer = setTimeout(() => onDone(id), leaving ? OUT_MS : HARD_STOP_MS);
    return () => clearTimeout(timer);
  }, [id, leaving, onDone]);

  // 그림이 올라갔다는 신호를 못 받아도 시스템 시작 화면이 남지 않게.
  useEffect(() => () => SplashScreen.hide(), []);

  return (
    <SplashLogo
      kind={kind}
      cold={from === 'cold'}
      spot={spot}
      tagline={tagline}
      leaving={leaving}
      onShown={() => {
        SplashScreen.hide();
        setShownAt((current) => current ?? Date.now());
      }}
    />
  );
}
