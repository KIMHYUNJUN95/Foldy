/*
 * 뒤집힌 목록의 「맨 끝(최신 메시지)」 판정 — 순수 함수.
 *
 * 뒤집힌 목록에서 키보드 · 늘어난 입력 바는 contentInset.top 으로 들어간다. 그래서 맨 끝의 스크롤 위치는
 * 0 이 아니라 -insetTop 이다(키보드 300 이면 -300). keyboard-controller 1.22.7 의 isScrollAtEnd 는
 * 뒤집힌 목록에서 `스크롤 ≤ 20` 만 보고 inset 을 보지 않아, 키보드가 열린 채 300pt 가까이 올려 읽어도
 * 「맨 끝」이라고 답한다. 화면의 「최신 메시지로」 단추 · 보낸 뒤 이동은 이 파일의 판정을 쓴다.
 */

/** 끝에서 이만큼까지는 「맨 끝」으로 본다(라이브러리 AT_END_THRESHOLD 와 같은 값). */
export const AT_LATEST_THRESHOLD = 20;

/** 스크롤 위치 + 위쪽 inset 이 문턱 이하면 맨 끝. 끝을 지나 당긴 상태(음수)도 맨 끝이다. */
export function isAtLatest(scrollY: number, insetTop: number, threshold: number = AT_LATEST_THRESHOLD): boolean {
  return scrollY + insetTop <= threshold;
}

/** 맨 끝의 스크롤 위치. */
export function latestOffset(insetTop: number): number {
  return 0 - insetTop;
}

/**
 * 보낸 뒤 끝으로 가는 시점.
 * 여러 줄 초안을 보내면 입력 바가 줄면서 inset 이 뒤따라 바뀐다. 그 전에 가면 옛 inset 으로 가게 되므로,
 * 줄어들 것이 있으면(extraPadding > 0) inset 이 바뀌었다는 신호를 받은 뒤에 간다. 없으면 바로 간다.
 */
export function jumpTimingAfterSend(extraPadding: number): 'now' | 'afterInsetChange' {
  return extraPadding > 0.5 ? 'afterInsetChange' : 'now';
}

/**
 * 판정에 쓸 inset. iOS 는 contentInset 이라 맨 끝의 스크롤 위치가 -inset 이지만, Android 에는 contentInset 이 없어
 * 라이브러리가 안쪽 여백으로 대신한다 — 자판이 열려도 맨 끝은 0 이다(에뮬레이터에서 잰 값: inset 312, 스크롤 0).
 */
export function offsetInset(insetTop: number, platform: string): number {
  return platform === 'ios' ? insetTop : 0;
}
