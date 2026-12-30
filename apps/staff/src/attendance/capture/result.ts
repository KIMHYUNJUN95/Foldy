// 결과 → 글과 단추. 문구 · 순서 · 단추는 웹 `ResultSheet`(src/components/attendance/attendance-capture.tsx)와 같다. 순수 함수.
import { fill, type AttendanceCopy, type Copy } from '../../i18n/copy';
import { minutesText } from '../view';

import type { CaptureState, ShownOutcome } from './flow';

export const CORRECTION_PATH = '/mobile/attendance/correction';

/** 「86m」 · 「1.4km」 · 「1,234km」 — 웹 `formatAttendanceDistance` 와 같다(시험이 견준다). Hermes 의 숫자 형식에 기대지 않는다. */
export function distanceText(meters: number): string {
  const m = Math.max(0, Math.round(meters));
  if (m < 1000) return `${m}m`;
  const km = m / 1000;
  const shown = km < 10 ? Math.round(km * 10) / 10 : Math.round(km);
  return `${String(shown).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}km`;
}

export type ResultView = {
  tone: 'bad' | 'warn' | 'ok';
  icon: 'alert' | 'lock' | 'check';
  title: string;
  lines: string[];
  /** 큰 단추. 시트를 닫으면(바탕 · 뒤로) `retry` 는 다시 찍기, 나머지는 홈. */
  primary: { action: 'retry' | 'home' | 'recheck'; label: string };
  link: { label: string; href: string; strong?: boolean } | null;
  /** 「설정 열기」를 함께 보인다. */
  settings: boolean;
};

/**
 * 위치 때문에 거절된 까닭. 웹은 늘 「권한이 꺼져 있어요」라고 하지만, 앱은 까닭을 알므로 권한이 있는 사람에게 그렇게 말하지 않는다.
 */
function gpsText(c: AttendanceCopy, t: Copy, gps: CaptureState['gps']): [title: string, ...lines: string[]] {
  switch (gps) {
    case 'denied':
      return [c.resultGpsTitle, c.resultGpsSub];
    case 'blocked':
      return [c.resultGpsTitle, c.resultGpsSub, t.punchGpsBlockedHint];
    case 'coarse':
      return [t.punchGpsTitle, t.punchGpsCoarseHint];
    case 'off':
      return [t.punchGpsTitle, t.punchGpsOffHint];
    default:
      return [t.punchGpsTitle, t.punchGpsWeakHint];
  }
}

export function resultView(outcome: Exclude<ShownOutcome, { kind: 'done' }>, gps: CaptureState['gps'], c: AttendanceCopy, t: Copy): ResultView {
  const correction = { label: `${c.scanNoQr} ›`, href: CORRECTION_PATH };
  const view = (title: string, lines: string[], action: ResultView['primary']['action'], more: Partial<ResultView> = {}): ResultView => ({
    tone: action === 'home' ? 'warn' : 'bad',
    icon: 'alert',
    title,
    lines,
    primary: { action, label: action === 'retry' ? c.resultRetry : action === 'home' ? c.resultHomeButton : t.punchRecheck },
    link: null,
    settings: false,
    ...more,
  });
  // 퇴근을 안 찍고 날짜가 넘어간 근무 — 서버가 거절했을 때도, 읽어서 알았을 때도 같은 안내.
  const stale = (session: { id: string; dateLabel: string } | null) => {
    const date = session?.dateLabel ?? '—';
    return view(fill(c.resultStaleTitle, { date }), [c.resultStaleSub, c.resultStaleHint], 'home', {
      link: { label: `${fill(c.resultStaleCorrection, { date })} ›`, href: session ? `${CORRECTION_PATH}?sessionId=${encodeURIComponent(session.id)}` : CORRECTION_PATH },
    });
  };
  switch (outcome.kind) {
    case 'closed':
      return view(t.punchClosedTitle, [fill(c.cinTrackOut, { time: outcome.timeLabel })], 'home', { tone: 'ok', icon: 'check' });
    case 'lapsed':
      return stale({ id: outcome.id, dateLabel: outcome.dateLabel });
    case 'voided':
      return view(t.punchVoidedTitle, [t.punchVoidedBody], 'home', { link: correction });
    case 'changed':
      return view(t.punchChangedTitle, [t.punchChangedBody], 'home');
    case 'unsure':
      return view(t.punchUnsureTitle, [t.punchUnsureBody], 'recheck', { tone: 'warn' });
    case 'not_recorded':
      return outcome.why === 'network' ? view(t.punchNotRecordedTitle, [t.punchNotRecordedBody], 'retry', { primary: { action: 'retry', label: t.punchAgain }, link: correction }) : view(c.resultGenericTitle, [c.resultGenericSub], 'retry');
  }
  const { reason, siteName, radiusMeters, distanceMeters, early } = outcome.refusal;
  switch (reason) {
    case 'too_early':
      return view(
        c.tooEarlyTitle,
        early ? [fill(c.tooEarlyOpens, { time: early.opensAtLabel, left: minutesText(early.minutesLeft, c) }), fill(c.tooEarlyStart, { time: early.startLabel })] : [],
        'home',
        { icon: 'lock', link: { label: c.tooEarlyCorrection, href: CORRECTION_PATH, strong: true } },
      );
    case 'radius':
      return view(
        c.resultRadiusTitle,
        [
          fill(c.resultRadiusDetail, { site: siteName ?? c.resultSiteFallback, radius: radiusMeters ?? '—' }),
          fill(c.resultRadiusDistance, { distance: distanceMeters === null ? '—' : distanceText(distanceMeters) }),
        ],
        'retry',
        { link: correction },
      );
    case 'gps': {
      const [title, ...lines] = gpsText(c, t, gps);
      return view(title, lines, 'retry', { link: correction, settings: gps === 'blocked' || gps === 'coarse' });
    }
    case 'qr':
      return view(c.resultQrTitle, [c.resultQrSub], 'retry', { link: correction });
    case 'open_session':
      return view(c.resultOpenSessionTitle, [c.resultOpenSessionSub, c.resultOpenSessionCanRetry], 'home');
    case 'no_session':
      return view(c.resultNoSessionTitle, [c.resultNoSessionSub, c.resultNoSessionHint], 'home', { link: correction });
    case 'open_break':
      return view(c.resultOpenBreakTitle, [c.resultOpenBreakSub, c.resultOpenBreakHint], 'home');
    case 'month_finalized':
      return view(c.resultMonthFinalizedTitle, [c.resultMonthFinalizedSub], 'home');
    case 'stale_session':
      return stale(outcome.refusal.stale);
  }
}

/** 위치 알약의 글과 점 색. */
export function gpsPill(gps: CaptureState['gps'], c: AttendanceCopy, t: Copy): { text: string; tone: 'wait' | 'ok' | 'bad' } {
  switch (gps) {
    case 'pending':
      return { text: c.gpsPending, tone: 'wait' };
    case 'ok':
      return { text: c.gpsOk, tone: 'ok' };
    case 'coarse':
      return { text: t.punchGpsCoarse, tone: 'bad' };
    case 'off':
      return { text: t.punchGpsOff, tone: 'bad' };
    case 'unavailable':
      return { text: c.gpsUnavailable, tone: 'bad' };
    default:
      return { text: c.gpsDenied, tone: 'bad' };
  }
}

/** 제목 아래 한 줄 — 순서는 웹과 같다. */
export function scanHint(state: Pick<CaptureState, 'camera' | 'stage' | 'outcome'>, c: AttendanceCopy): string {
  if (isTooEarly(state.outcome)) return c.landingScanned;
  if (state.stage !== 'scan') return state.stage === 'sending' ? c.captureHintSubmitting : c.captureHintScan;
  return state.camera === 'on' || state.camera === 'asking' ? c.captureHintScan : c.captureHintCamera;
}
export const isTooEarly = (outcome: ShownOutcome | null) => outcome?.kind === 'refused' && outcome.refusal.reason === 'too_early';
