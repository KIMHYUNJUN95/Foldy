// 로고 화면(스플래시)의 판정과 숫자 — 웹 src/components/mobile/app-splash.tsx · app-splash.css 와 같은 시간 · 크기 · 자리. 순수 파일.
// 다른 점 둘: 「하루」는 기기 날짜다(웹은 도쿄), 준비를 기다리는 시간이 2초가 아니라 3.5초다(앱은 로그인 확인과 첫 웹 화면을 이어서 연다).
// 「무조건 치움」 4초는 같다.
import type { HandoffStage } from './handoff';
import type { Phase } from './session';

/** `full` 막대가 모이는 전체 모션 · `quick` 이미 모인 로고 · `still` 움직임 줄이기(모인 로고가 흐려지기만). 글자는 셋 다 그린다. */
export type SplashKind = 'full' | 'quick' | 'still';

/** 이만큼 넘게 떠났다 돌아오면 다시(웹 entry-replay.ts HIDDEN_MS). */
export const RETURN_AFTER_MS = 30_000;
/** 로고를 적어도 이만큼은 보인다. */
const HOLD_MS: Record<SplashKind, number> = { full: 680, quick: 250, still: 250 };
/** 화면이 준비되지 않아도 이때는 걷기 시작한다. */
const WAIT_MAX_MS = 3500;
/** 걷기 시작해서 치울 때까지. */
export const OUT_MS = 500;
/** 무슨 일이 있어도 이때는 치운다. */
export const HARD_STOP_MS = 4000;

/** 기기 날짜(YYYY-MM-DD). */
export function dayKey(now: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** `lastDay` — 마지막으로 전체 모션을 본 날. 본 적 없으면 null, 저장소를 못 쓰면 undefined(짧은 쪽). */
export function splashKind(state: { reduced: boolean; login: boolean; lastDay: string | null | undefined; today: string }): SplashKind {
  if (state.reduced) return 'still';
  if (state.login) return 'full';
  return state.lastDay !== undefined && state.lastDay !== state.today ? 'full' : 'quick';
}

/** 로고 뒤의 화면이 보여 줄 만한가. 홈 · 가입 화면은 첫 문서가 열리거나 실패할 때까지, 나머지(로그인 · 막힘 · 점검 · 오류)는 바로. */
export function splashReady(state: { phase: Phase['kind']; webStage: HandoffStage; pageShown: boolean; outdated: boolean }): boolean {
  if (state.phase === 'booting' || state.phase === 'loading') return false;
  if (state.phase !== 'ready' && state.phase !== 'onboarding') return true;
  return state.outdated || state.pageShown || state.webStage === 'unreachable' || state.webStage === 'rejected';
}

/**
 * 로고 · 글자가 들어오는 모양. 마지막 모양(로고는 가운데보다 `TILE_LIFT` 위, 그 아래 「Foldy」와 한 줄 소개)은 넷이 같다.
 * `gather` 전체 모션 · `lift` 켤 때 짧은 쪽 — 시스템 시작 화면의 가운데 로고가 그대로 올라가고 글자가 뒤따른다 ·
 * `swap` 켤 때 움직임 줄이기 — 아무것도 움직이지 않고 가운데 로고가 옅어지며 제 모양이 진해진다 · `none` 돌아올 때 — 처음부터 제 모양.
 */
export type SplashEntry = 'gather' | 'lift' | 'swap' | 'none';

export function splashEntry(kind: SplashKind, cold: boolean): SplashEntry {
  if (kind === 'full') return 'gather';
  if (!cold) return 'none';
  return kind === 'still' ? 'swap' : 'lift';
}

/** `lift` · `swap` 이 끝나는 때. 전체 모션에서 로고가 올라가는 시간(320ms)과 비슷하다. */
export const SETTLE_MS = 300;
/**
 * 글자가 나오는 쪽(`lift` · `swap`)이 머무는 시간 — 다 나온 뒤 0.22초. 250ms 그대로면 글자가 다 나오기도 전에 걷혀 깜빡임으로 보인다.
 * 화면이 이보다 먼저 준비된 켜기에서만 0.27초 늘고, 전체 모션(680ms)보다는 짧다.
 */
const SETTLE_HOLD_MS = 520;
const SWAP_MS = 200;

/**
 * 걷기 시작까지 남은 시간. `shownMs` = 로고가 배치돼 움직임이 실제로 시작한 뒤 흐른 시간(아직이면 null).
 * 글자가 나오는 쪽(`lift` · `swap`)은 머무는 시간을 그때부터 센다 — 켠 때부터 세면 느린 기기에서 글자가 나오다 말고 걷힌다.
 * 배치 신호가 끝내 안 와도 준비 안 된 화면과 같은 한도(3.5초)에서 걷는다.
 */
export function leaveIn(kind: SplashKind, elapsedMs: number, ready: boolean, entry: SplashEntry = 'none', shownMs: number | null = elapsedMs): number {
  if (!ready) return Math.max(0, WAIT_MAX_MS - elapsedMs);
  if (entry !== 'lift' && entry !== 'swap') return Math.max(0, HOLD_MS[kind] - elapsedMs);
  return shownMs === null ? Math.max(0, WAIT_MAX_MS - elapsedMs) : Math.max(0, SETTLE_HOLD_MS - shownMs);
}

/** 로그인 화면에서 막 들어갔다. */
export function isLoginEntry(before: Phase['kind'], after: Phase['kind']): boolean {
  return before === 'signed-out' && (after === 'loading' || after === 'onboarding' || after === 'ready');
}

/**
 * 로고를 다시 틀어도 되는 화면인가 — 웹 탭 화면을 보고 있고 시트 · 메뉴 · 자판이 없을 때만. 탭 바를 숨기는 화면(상세 · 글쓰기),
 * 탭 바가 잠깐 비킨 화면(아래로 스크롤 · 웹 선택 막대), 네이티브 메시지 화면은 하던 일이 있을 수 있어 가리지 않는다.
 */
export function isCalmScreen(state: {
  entered: boolean;
  /** 앱 메뉴 · 시트 · 확인 창. */
  covered: boolean;
  /** 웹 시트. */
  webSheet: boolean;
  keyboard: boolean;
  native: boolean;
  tabBarHidden: boolean;
  tabBarAway: boolean;
  /** 로그아웃 · 회사 바꾸는 중. */
  locked: boolean;
}): boolean {
  const { entered, ...busy } = state;
  return entered && !Object.values(busy).some(Boolean);
}

/** 돌아왔을 때 다시 트는가. `calm` — 글 쓰던 화면 · 열린 시트 · 자판이 없는 화면인가(떠날 때와 돌아온 때 모두). */
export function playsOnReturn(state: { awayMs: number | null; calmBefore: boolean; calmNow: boolean; reduced: boolean }): boolean {
  return !state.reduced && state.calmBefore && state.calmNow && state.awayMs !== null && state.awayMs >= RETURN_AFTER_MS;
}

/** 감쇠 진동을 고르게 샘플링한 값 — css 의 `--sp` · `--sps`. */
export const SPRING = [0, 0.034, 0.123, 0.247, 0.39, 0.536, 0.677, 0.804, 0.912, 0.999, 1.064, 1.109, 1.136, 1.147, 1.146, 1.135, 1.119, 1.098, 1.077, 1.055, 1.036, 1.019, 1.005, 0.994, 0.986, 0.981, 0.979, 0.978, 0.979, 0.981, 0.984, 0.987, 0.991, 0.994, 0.996, 0.999, 1, 1.002, 1.003, 1.003, 1] as const;
export const SPRING_SOFT = [0, 0.027, 0.096, 0.189, 0.294, 0.401, 0.505, 0.6, 0.685, 0.759, 0.822, 0.873, 0.915, 0.947, 0.972, 0.99, 1.003, 1.011, 1.016, 1.019, 1.02, 1.019, 1.018, 1.016, 1.014, 1.012, 1.01, 1.008, 1.006, 1.005, 1.004, 1.003, 1.002, 1.001, 1.001, 1, 1, 1, 1, 1, 1] as const;

/** css `linear()` 처럼 — 고르게 놓인 값 사이를 곧게 잇는다. */
export function sample(curve: readonly number[], progress: number): number {
  'worklet';
  if (progress <= 0) return curve[0];
  if (progress >= 1) return curve[curve.length - 1];
  const at = progress * (curve.length - 1);
  const i = Math.floor(at);
  return curve[i] + (curve[i + 1] - curve[i]) * (at - i);
}

/** 로고 네모 한 변 · 막대 높이. */
export const TILE = 110;
export const BAR_HEIGHT = 18;
/** 글자까지 있는 모양에서 로고 네모의 가운데는 화면 가운데보다 이만큼 위(웹의 `margin-top: -60px` + 글자 두 줄 몫). */
export const TILE_LIFT = 80;

// worklet 은 만들어질 때 바깥 값을 잡아 둔다 — `sample` · `SPRING_SOFT` · `TILE_LIFT` 보다 뒤에 있어야 한다(시험 `workletOrder.test.ts`).
/** `ms` 일 때 — `lift` 로고가 제자리보다 아래에 있는 만큼 · `words` 글자(움직임 줄이기는 제자리 로고도)의 진하기 · `ghost` 가운데 남은 로고의 진하기. */
export function settlePose(entry: SplashEntry, ms: number): { lift: number; words: number; wordsY: number; ghost: number } {
  'worklet';
  if (entry === 'lift') {
    const t = Math.min(1, Math.max(0, (ms - 80) / (SETTLE_MS - 80)));
    const words = 1 - (1 - t) * (1 - t) * (1 - t);
    return { lift: TILE_LIFT * (1 - sample(SPRING_SOFT, ms / SETTLE_MS)) + 0, words, wordsY: 8 * (1 - words), ghost: 0 };
  }
  if (entry === 'swap') {
    const words = Math.min(1, Math.max(0, ms / SWAP_MS));
    return { lift: 0, words, wordsY: 0, ghost: 1 - words };
  }
  return { lift: 0, words: 1, wordsY: 0, ghost: 0 };
}

export type Bar = {
  id: 1 | 2 | 3;
  color: string;
  left: number;
  top: number;
  width: number;
  sx: number;
  sy: number;
  sz: number;
  rx: number;
  ry: number;
  delay: number;
};

/** 날아오는 순서 · 깊이(뒤 → 앞) — 그리는 순서도 이대로. */
export const BARS: readonly Bar[] = [
  { id: 1, color: '#5b2bd6', left: 21, top: 68, width: 68, sx: -118, sy: -40, sz: -20, rx: 20, ry: -76, delay: 160 },
  { id: 2, color: '#8a63f0', left: 29, top: 48, width: 52, sx: 96, sy: -70, sz: 120, rx: -46, ry: 60, delay: 110 },
  { id: 3, color: '#b9a0fa', left: 36, top: 28, width: 38, sx: -55, sy: 108, sz: 260, rx: 64, ry: -30, delay: 70 },
];

const FLY_MS = 480;
const PERSPECTIVE = 700;
/** 원근의 중심 — 로고 네모 왼쪽 위에서 잰 자리(웹은 네모와 글자를 묶은 상자의 가운데). */
const EYE_X = TILE / 2;
const EYE_Y = 105;

/**
 * `ms` 일 때 막대의 자세. RN 에는 `translateZ` 가 없어(Android 는 행렬도 z 를 버린다) 깊이를 크기와 자리로 바꿔 준다:
 * 눈에서 700 떨어진 곳에서 z 만큼 다가온 것은 700/(700−z) 배로, 원근 중심에서 그만큼 멀리 보인다.
 */
export function barPose(bar: Bar, ms: number) {
  'worklet';
  const progress = (ms - bar.delay) / FLY_MS;
  const left = 1 - sample(SPRING, progress);
  const depth = PERSPECTIVE - bar.sz * left;
  const scale = PERSPECTIVE / depth;
  const fromEyeX = bar.left + bar.width / 2 - EYE_X;
  const fromEyeY = bar.top + BAR_HEIGHT / 2 - EYE_Y;
  return {
    opacity: progress <= 0 ? 0 : Math.min(1, sample(SPRING, progress / 0.08)),
    x: (fromEyeX + bar.sx * left) * scale - fromEyeX,
    y: (fromEyeY + bar.sy * left) * scale - fromEyeY,
    scale,
    perspective: depth,
    // 제자리에서는 -0 이 아니라 0.
    rotateX: bar.rx * left + 0,
    rotateY: bar.ry * left + 0,
  };
}
