// 네이티브 홈이 그리는 글과 배치 — 웹 홈(src/app/mobile/page.tsx · home-screen.css)과 같은 규칙. 순수 함수.
import type { AppHomeActivity, AppHomeCleaningTask, AppHomeClock, AppHomeSection, AppHomeSupportRequest } from '../core/contract';
import { CARD_MIN_WIDTH, RAIL_MIN_WIDTH, SIDEBAR_MIN_HEIGHT } from '../core/layout';
import { fill, type HomeCopy } from '../i18n/copy';
import { MAX_FONT_SCALE } from '../ui/tokens';

/** `phone` 한 줄 · `fold` 두 칸 · `tablet` 왼쪽 업무 | 오른쪽 기록. 창 전체 크기로 정한다(웹의 화면 폭과 같다 — 레일도 그 안에 있다). */
export type HomeLayout = 'phone' | 'fold' | 'tablet';

export function homeLayout(width: number, height: number): HomeLayout {
  if (width >= CARD_MIN_WIDTH && height >= SIDEBAR_MIN_HEIGHT) return 'tablet';
  return width >= RAIL_MIN_WIDTH ? 'fold' : 'phone';
}

/** `now` 는 서버 시계에 맞춘 지금. */
export function elapsedText(startedAt: string, now: number): string {
  const total = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000)) || 0;
  const two = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const rest = `${two(Math.floor((total % 3600) / 60))}:${two(total % 60)}`;
  return hours > 0 ? `${hours}:${rest}` : rest;
}

/** 사전에 있는 키만 — 서버가 준 글자로 찾으므로 없는 키는 undefined. */
function lookup(t: HomeCopy, key: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(t, key) ? t[key as keyof HomeCopy] : undefined;
}

/** 청소 종류 — 회사가 적은 글자는 그대로, 모르는 키는 「청소」. 없으면 빈 글자. */
export function taskText(t: HomeCopy, task: AppHomeCleaningTask): string {
  if (!task) return '';
  return 'text' in task ? task.text : (lookup(t, `task.${task.key}`) ?? t.taskUnknown);
}

/** 오늘 기록 한 줄의 「무슨 일」. */
export function activityText(t: HomeCopy, { type, task }: Pick<AppHomeActivity, 'type' | 'task'>): string {
  switch (type) {
    case 'cleaning_completed': {
      if (!task) return t['what.cleaningNone'];
      const known = 'key' in task ? lookup(t, `what.cleaningByType.${task.key}`) : undefined;
      return known ?? fill(t['what.cleaningOther'], { task: taskText(t, task) });
    }
    case 'lost_item_reported':
      return t['what.lostItem'];
    case 'maintenance_reported':
      return t['what.maintenance'];
    case 'order_requested':
      return t['what.order'];
    case 'linen_returned':
      return t['what.linen'];
  }
}

/** `more` 는 나머지 요청의 수 — 화면이 앞 글만 줄이도록 따로 준다. */
export function supportText(t: HomeCopy, request: AppHomeSupportRequest): { text: string; more: string } {
  return {
    text: fill(t.support, { name: request.operatorName ?? t.supportOperator, reason: request.reason, hours: request.durationHours }),
    more: request.count > 1 ? fill(t.supportMore, { count: request.count - 1 }).trim() : '',
  };
}

/** 출근 칸의 글. `empty` 만 「출근 전」이고, 못 읽었으면 상태를 말하지 않는다. `title` 은 경과 시간을 못 셀 때도 쓴다. */
export function clockView(t: HomeCopy, clock: AppHomeSection<AppHomeClock>): { status: string; title: string; sub: string; cta: string } {
  if (clock.status === 'error') return { status: '', title: t.loadError, sub: '', cta: t.clockOpenCta };
  if (clock.status === 'empty') return { status: t.clockBefore, title: t.clockIdleTitle, sub: t.clockIdleSub, cta: t.clockIn };
  const resting = clock.data.state === 'on_break';
  return { status: resting ? t.clockOnBreak : t.clockWorking, title: t.clockOpenTitle, sub: resting ? t.clockBreakSub : t.clockOpenSub, cta: t.clockOpenCta };
}

export const QUICK_GAP = 4;
/** 가장 긴 이름(「분실물 등록」 · 「遺失物登録」)의 폭이 글자 크기의 몇 배인가. 그림(58)보다 좁아지지도 않는다. */
const QUICK_NAME_EM = 5.3;

/** 빠른 실행을 한 줄에 네 칸 놓을지 두 칸씩 놓을지 — 좁은 칸에서 그림이 붙고 이름이 단어 중간에서 끊기지 않게. */
export function quickColumns(rowWidth: number, fontSize: number, fontScale: number): 2 | 4 {
  const cell = Math.max(62, QUICK_NAME_EM * fontSize * Math.min(fontScale, MAX_FONT_SCALE));
  return rowWidth >= cell * 4 + QUICK_GAP * 3 ? 4 : 2;
}
