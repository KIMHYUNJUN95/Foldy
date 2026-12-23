/**
 * 시험판 화면의 색 · 치수. 웹 손님 메시지 화면(src/components/guest-messages/guest-messages.css 의 --gm-* 값,
 * .gm-mthread / .gm-composer--phone 규칙)과 같은 값을 쓴다.
 * 순수 파일(react-native import 없음) — node --test 에서 그대로 읽는다.
 */
import { MAX_FONT_SCALE } from '../ui/tokens';

export { MAX_FONT_SCALE };

export const colors = {
  background: '#ffffff',
  ink: '#16141f',
  muted: '#6b6878',
  separator: '#E4E3E9',
  fill: '#f7f7f9', // 손님 말풍선 · 입력칸
  select: '#f3effd', // 직원 말풍선 · 고른 줄(왼쪽 막대 없음)
  note: '#f4f4f6',
  noteInk: '#3d3a48',
  primary: '#7A52E6',
  primaryPress: '#5f3cc4',
  disabledFill: '#ececf0',
  disabledInk: '#9a98a6',
  pane: '#fafafb',
  /** 측정 모드에서만 쓰는 마지막 말풍선 색(프레임 분석용). */
  measureGreen: '#00c800',
} as const;


export const layout = {
  foldMinWidth: 600,
  tabletMinWidth: 1000,
  tabletMinHeight: 600,
  columnMaxWidth: 760,
  listPaneWidth: 320,
} as const;

export const composer = {
  padTop: 6,
  toolsHeight: 36,
  gap: 4,
  /** 입력칸 아래 ~ 키보드(또는 홈 인디케이터 안전 영역) 사이 간격. */
  padBottom: 8,
  inputFontSize: 16,
  inputLineHeight: 22,
  inputPadV: 12,
  maxLines: 6,
  sendSize: 38,
} as const;

export type ComposerMetrics = {
  /** 한 줄일 때 입력칸 높이. minHeight 로 직접 지정하므로 측정 없이 정해진다. */
  inputMinHeight: number;
  /** 약 6줄에서 멈추는 입력칸 최대 높이. */
  inputMaxHeight: number;
  /** 한 줄일 때 입력 바 전체 높이(윗선 · 아래 안전 영역 포함) = 목록의 고정 아래 여백. */
  baseHeight: number;
};

/**
 * 입력 바의 「한 줄 높이」를 측정하지 않고 계산한다.
 * 목록의 고정 여백(baseHeight)이 onLayout 순서에 좌우되면 한 프레임 어긋날 수 있어서,
 * 글자 크기 배율 · 아래 안전 영역 · 윗선 두께만으로 결정되게 했다. 포커스 여부는 들어가지 않는다.
 * hairline 은 입력 바 윗선 두께(StyleSheet.hairlineWidth — 화면 배율마다 다르다)라 밖에서 받는다.
 */
export function composerMetrics(fontScale: number, bottomInset: number, hairline: number): ComposerMetrics {
  const scale = Math.min(Math.max(fontScale, 1), MAX_FONT_SCALE);
  const line = Math.ceil(composer.inputLineHeight * scale);
  const inputMinHeight = line + composer.inputPadV * 2;
  const inputMaxHeight = line * composer.maxLines + composer.inputPadV * 2;
  const baseHeight =
    Math.max(hairline, 0) +
    composer.padTop +
    composer.toolsHeight +
    composer.gap +
    inputMinHeight +
    composer.padBottom +
    Math.max(bottomInset, 0);
  return { inputMinHeight, inputMaxHeight, baseHeight };
}

export type LayoutMode = 'phone' | 'fold' | 'tablet';

/** 웹 셸과 같은 기준: fold ≥ 600, tablet ≥ 1000 너비 + ≥ 600 높이. */
export function layoutModeOf(width: number, height: number): LayoutMode {
  if (width >= layout.tabletMinWidth && height >= layout.tabletMinHeight) return 'tablet';
  if (width >= layout.foldMinWidth) return 'fold';
  return 'phone';
}
