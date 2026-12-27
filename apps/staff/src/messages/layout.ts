// 메시지 화면의 자리 · 순서 규칙 — 웹 셸(mobile-shell · globals.css)과 guest-messages.css 의 값. 순수 로직(화면 없이 시험).
import type { GuestCopy } from '../i18n/copy';
import { MAX_FONT_SCALE } from '../ui/tokens';
import type { SourceLine } from './assist';
import type { PhotoBlock } from './compose';

/** 태블릿 두 칸의 왼쪽 목록 폭(웹 `.split-list__list`). */
export const LIST_PANE_WIDTH = 400;

/** 글자가 시작하는 좌우 여백. 웹 셸 px-5(20) · fold:px-7(28), 두 칸이면 목록 20 · 대화(`html[data-pane]`) 24. */
export function sideGap({ width, pane }: { width: number; pane: 'list' | 'thread' | null }): number {
  if (pane === 'list') return 20;
  if (pane === 'thread') return 24;
  return width >= 600 ? 28 : 20;
}

/** 대화 머리줄의 칩과 「처리 끝」 표시가 같이 쓰는 높이 · 모서리. */
export const headChip = { height: 24, radius: 8 } as const;

/** 대화 머리의 「넘긴 일」을 이름 아래 둘째 줄에 적을지 — 칩으로 두면 폰에서는 이름이 몇 글자만 남는다. `width` 는 대화 칸의 폭. */
export function handoffInSub({ width, fontScale }: { width: number; fontScale: number }): boolean {
  return width < 480 * Math.min(Math.max(fontScale, 1), MAX_FONT_SCALE);
}

export type ComposerTool = 'photo' | 'saved' | 'building' | 'note';

/**
 * 도구 줄의 차례. 묶음 안에서는 줄이 갈라지지 않고, 폭이 모자라면 묶음째 다음 줄로 간다(웹 `.gm-tools` · `.gm-inserts`).
 * 사진을 못 받는 채널에는 사진 단추가 없다. 취소 예약처럼 까닭이 있는 막힘은 단추를 흐리게 남긴다.
 */
export function composerTools({ note, photoBlock }: { note: boolean; photoBlock: PhotoBlock }): ComposerTool[][] {
  if (note) return [['note']];
  const groups: ComposerTool[][] = [['saved', 'building'], ['note']];
  return photoBlock === 'channel' ? groups : [['photo'], ...groups];
}

/** 입력 바 치수(웹 `.gm-mfoot` · `.gm-composer--phone`). `padBottom` 은 자판 · 안전 영역과의 간격. */
export const composerBar = {
  padTop: 10,
  gap: 6,
  /** 도구 줄 · 번역 줄 — 웹도 손가락 화면에서 44. */
  rowHeight: 44,
  padBottom: 8,
  inputFontSize: 16,
  inputLineHeight: 22,
  inputPadV: 12,
  sendSize: 38,
} as const;

/** 이보다 낮은 화면(가로 폰)은 입력 바를 줄인다 — 웹 `@media (max-height: 560px)`. */
const SHORT_HEIGHT = 560;

export type ComposerSizes = { inputMinHeight: number; inputMaxHeight: number; baseHeight: number };

/**
 * 재지 않고 계산하는 입력 바 높이. `baseHeight`(빈 답장 칸일 때)는 목록의 고정 아래 여백이라 자판 · 포커스가 들어가면 안 된다.
 * 입력칸은 웹처럼 두 줄에서 시작한다. 가로 폰은 자리가 없어 한 줄에서 시작한다.
 */
export function composerSizes({ fontScale, height, bottomInset, hairline }: { fontScale: number; height: number; bottomInset: number; hairline: number }): ComposerSizes {
  const scale = Math.min(Math.max(fontScale, 1), MAX_FONT_SCALE);
  const line = Math.ceil(composerBar.inputLineHeight * scale);
  const short = height <= SHORT_HEIGHT;
  const maxLines = short ? 3 : height < 700 ? 4 : 6;
  const inputMinHeight = line * (short ? 1 : 2) + composerBar.inputPadV * 2;
  return {
    inputMinHeight,
    inputMaxHeight: line * maxLines + composerBar.inputPadV * 2,
    baseHeight:
      Math.max(hairline, 0) + composerBar.padTop + composerBar.rowHeight * 2 + composerBar.gap * 2 + inputMinHeight + composerBar.padBottom + Math.max(bottomInset, 0),
  };
}

export const isShortScreen = (height: number): boolean => height <= SHORT_HEIGHT;

export type ComposerView = 'write' | 'preview' | 'blocked';
export type ComposerPart = 'status' | 'tools' | 'mode' | 'preview' | 'blocked' | 'wait' | 'input' | 'lang';
export type ComposerRoom = {
  /** 위쪽 줄의 한도 — null 은 묶지 않음, 0 은 숨김. */
  topMax: number | null;
  inputMax: number;
  padTop: number;
  padBottom: number;
  /** 낮은 화면에서 자판이 떠 있다. */
  compact: boolean;
  scroll: ComposerPart[];
  fixed: ComposerPart[];
};

/** 자판이 뜬 낮은 화면의 위아래 여백. */
const TIGHT_PAD = 4;
/** 입력 바 윗선. */
const TOP_LINE = 1;

/**
 * 낮은 화면(가로 폰)에서 입력 바를 대화 머리와 자판 사이에 넣는다. `area` 는 머리 아래부터 화면 맨 아래까지의 잰 높이,
 * `fixed` 는 스크롤 밖 줄의 잰 높이다. 차례는 입력칸 · 보내기 · 모드 표시가 먼저, 위쪽 줄(AI 상태 · 칩 · 도구)이 나머지다.
 * 자판이 떠 있는 동안(`compact`) 모드 표시는 입력칸 곁으로 오고 번역 줄은 접는다. 도구 한 줄이 다 안 들어가면 위쪽 줄은 숨긴다.
 * 보통 화면은 묶지 않는다.
 */
export function composerRoom({
  height,
  area,
  bottomInset,
  keyboard,
  view,
  waiting = false,
  fixed,
  inputMinHeight,
  inputMaxHeight,
}: {
  height: number;
  area: number;
  bottomInset: number;
  keyboard: number;
  view: ComposerView;
  /** 사진이 올라가는 중이라 보낼 수 없다. */
  waiting?: boolean;
  fixed: number;
  inputMinHeight: number;
  inputMaxHeight: number;
}): ComposerRoom {
  const { gap, rowHeight } = composerBar;
  const short = isShortScreen(height);
  const compact = short && keyboard > 0;
  const padTop = compact ? TIGHT_PAD : composerBar.padTop;
  const padBottom = compact ? TIGHT_PAD : composerBar.padBottom;
  // 안내 줄이 접힌 동안에는 보내기가 막힌 까닭을 입력칸 곁에 적는다.
  const wait: ComposerPart[] = compact && waiting ? ['wait'] : [];
  const parts: Pick<ComposerRoom, 'scroll' | 'fixed'> =
    view === 'write'
      ? compact
        ? { scroll: ['status', 'tools'], fixed: ['mode', ...wait, 'input'] }
        : { scroll: ['status', 'tools', 'mode'], fixed: ['input', 'lang'] }
      : { scroll: compact && view === 'preview' ? [...wait, 'preview'] : ['status', view], fixed: [] };
  const base = { padTop, padBottom, compact, ...parts };
  if (!short) return { topMax: null, inputMax: inputMaxHeight, ...base };

  const inside = area - Math.max(keyboard, bottomInset) - padTop - padBottom - TOP_LINE;
  // 도구 한 줄을 남길 수 있으면 남기고 자란다. 못 남기면 남은 자리를 모두 입력칸이 쓴다.
  const withTools = inside - gap - rowHeight;
  const inputRoom = view === 'write' && withTools >= inputMinHeight ? withTools : inside;
  const inputMax = compact ? Math.min(inputMaxHeight, Math.max(inputMinHeight, inputRoom)) : inputMaxHeight;
  // 번역문 칸은 위쪽 줄 안에 있다 — 묶으면 그 칸이 가려진다.
  if (compact && view === 'preview') return { topMax: null, inputMax, ...base };
  const top = inside - (fixed > 0 ? fixed + gap : 0);
  return { topMax: top >= rowHeight ? top : 0, inputMax, ...base };
}

/** 지금 쓰는 것이 답장인지 내부 메모인지 — 입력칸 곁 표시의 글자(화면 읽기 이름도 같다)와 누르면 바뀔 것. */
export function modeMark(mode: 'reply' | 'note', copy: GuestCopy): { text: string; hint: string } {
  return mode === 'note' ? { text: copy.noteLabel, hint: copy.replyPlaceholder } : { text: copy.replyLabel, hint: copy.writeNote };
}

/** 들을 자판 신호. iOS 는 움직이기 전 신호로 함께 움직이고, 다 뜬(내려간) 뒤 신호로 놓친 것을 바로잡는다. */
export function keyboardEvents(os: string): { show: ('keyboardWillShow' | 'keyboardDidShow')[]; hide: ('keyboardWillHide' | 'keyboardDidHide')[] } {
  return os === 'ios'
    ? { show: ['keyboardWillShow', 'keyboardDidShow'], hide: ['keyboardWillHide', 'keyboardDidHide'] }
    : { show: ['keyboardDidShow'], hide: ['keyboardDidHide'] };
}

/** 자판이 화면 아래에서 차지하는 높이. Android(화면 끝까지 그릴 때)는 높이에서 아래 시스템 줄이 빠져 온다 — 윗선부터 화면 아래까지를 잰다. */
export function keyboardHeight(at: { height: number; screenY: number } | null | undefined, windowHeight: number): number {
  return at ? Math.max(at.height, windowHeight - at.screenY) : 0;
}

/** 보낸 말풍선 아래 줄의 항목 — 상태가 먼저, 누가 보냈는지는 그 뒤(웹 `HostMessage` · `SourceFoot`). 넘치면 항목째 다음 줄로 간다. */
export function hostFootParts(status: string, source: SourceLine, copy: GuestCopy): string[] {
  switch (source.kind) {
    case 'auto':
      return [status, copy.autoMessageLabel];
    case 'ai_auto':
      return [status, copy['aiState.srcAiAuto']];
    case 'ai_draft':
      return [status, ...(source.name ? [source.name] : []), copy['aiState.srcAiDraft']];
    case 'staff':
      return [status, source.name];
    default:
      return [status];
  }
}
