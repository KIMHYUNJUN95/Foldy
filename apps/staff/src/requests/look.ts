// 「업무 요청」의 색 — 웹 화면(`src/components/requests`)과 같은 값. 글자색은 흰 바탕 대비 4.5:1 이상만 쓴다.
import type { AppRequestTone } from '../core/contract';
import { ui } from '../ui/tokens';

export const req = {
  /** 바로가기 타일 · 사진 자리. */
  tile: '#f7f7f9',
  /** 두 칸에서 고른 줄 · 배송 달력 단추 — 옅은 배경만(왼쪽 막대 없음). */
  picked: '#f4f1fd',
  pickedInk: '#5a30cf',
  /** 상태 글자 — 열림 · 끝남(웹의 #8a8796 은 대비가 모자라 한 단 짙게). */
  openInk: '#4b4858',
  doneInk: '#6b6878',
  /** 글자가 아닌 작은 그림(휴지통 · 아래 화살표) — 웹의 #b4b1bf 는 3:1 에 못 미쳐 한 단 짙게. */
  faint: '#8a8796',
  /** 가운뎃점(꾸밈). */
  middot: '#c9c6d3',
  high: '#a8641c',
  body: '#3a3746',
  warnFill: '#fdf3e2',
  warnInk: '#b7791f',
  urgent: '#c4364b',
  soon: '#c5282e',
  track: '#e6e6eb',
  trackExtended: '#8e8b9b',
  step: '#ecebf0',
  okFill: '#e7f5ee',
  okInk: '#1f7a4d',
  scrim: 'rgba(0,0,0,0.92)',
} as const;

export const toneInk: Record<AppRequestTone, string> = { open: req.openInk, prog: req.pickedInk, done: req.doneInk, soon: req.soon };
export const toneBold: Record<AppRequestTone, boolean> = { open: false, prog: true, done: false, soon: false };
/** 상태 앞 점 — 열림은 빈 고리, 진행 · 임박은 채운 점, 끝남은 없음. */
export const toneDot: Record<AppRequestTone, 'ring' | 'fill' | 'none'> = { open: 'ring', prog: 'fill', done: 'none', soon: 'fill' };
export const toneDotColor: Record<AppRequestTone, string> = { open: ui.primary, prog: ui.primary, done: req.doneInk, soon: req.soon };
