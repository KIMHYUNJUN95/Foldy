// 사진 크게 보기의 확대 · 옮기기 · 밀어 닫기 셈. 순수 함수이고 손짓을 따라 UI 스레드에서도 돈다(`worklet`).
// 자리는 화면 가운데가 (0, 0) 이다. 화면의 점 = 사진의 점 × scale + (x, y).

export type Size = { width: number; height: number };
export type Zoom = { scale: number; x: number; y: number };

export const MAX_SCALE = 4;
export const DOUBLE_TAP_SCALE = 2.5;
/** 손을 떼기 전까지 더 갈 수 있는 끝 — 떼면 돌아온다. */
const SOFT_MIN = 0.6;
const SOFT_MAX = MAX_SCALE * 1.25;
/** 끝을 넘겨 끌 때 따라오는 정도. */
const RESIST = 0.35;
const CLOSE_DISTANCE = 110;
const FLICK_DISTANCE = 24;
/** 초당 px. */
const FLICK_VELOCITY = 800;

const clamp = (value: number, limit: number) => {
  'worklet';
  // `+ 0` — 끝이 0 일 때 -0 이 나오지 않게.
  return Math.min(limit, Math.max(-limit, value)) + 0;
};

export function fittedSize(page: Size, photo: Size | null): Size {
  'worklet';
  if (!photo || !(photo.width > 0) || !(photo.height > 0)) return page;
  const ratio = Math.min(page.width / photo.width, page.height / photo.height);
  return { width: photo.width * ratio, height: photo.height * ratio };
}

/** 가운데에서 양쪽으로 옮길 수 있는 거리. */
export function panLimit(page: Size, photo: Size | null, scale: number): { x: number; y: number } {
  'worklet';
  const fit = fittedSize(page, photo);
  return { x: Math.max(0, (fit.width * scale - page.width) / 2), y: Math.max(0, (fit.height * scale - page.height) / 2) };
}

/** 두 손가락 사이(focal)를 그대로 두고 `change` 배. */
export function pinched(at: Zoom, change: number, focalX: number, focalY: number): Zoom {
  'worklet';
  const scale = Math.min(SOFT_MAX, Math.max(SOFT_MIN, at.scale * change));
  const k = scale / at.scale;
  return { scale, x: focalX - (focalX - at.x) * k, y: focalY - (focalY - at.y) * k };
}

/** 손을 뗀 뒤 있을 자리. */
export function settled(at: Zoom, page: Size, photo: Size | null): Zoom {
  'worklet';
  if (at.scale <= 1) return { scale: 1, x: 0, y: 0 };
  const over = Math.min(1, MAX_SCALE / at.scale);
  const scale = at.scale * over;
  const limit = panLimit(page, photo, scale);
  return { scale, x: clamp(at.x * over, limit.x), y: clamp(at.y * over, limit.y) };
}

export function tapZoom(at: Zoom, tapX: number, tapY: number, page: Size, photo: Size | null): Zoom {
  'worklet';
  if (at.scale > 1) return { scale: 1, x: 0, y: 0 };
  return settled(pinched({ scale: 1, x: 0, y: 0 }, DOUBLE_TAP_SCALE, tapX, tapY), page, photo);
}

/** 확대한 사진을 끈다 — 끝을 넘어 더 가려 하면 무거워진다. */
export function dragged(value: number, change: number, limit: number): number {
  'worklet';
  const outward = (value >= limit && change > 0) || (value <= -limit && change < 0);
  return value + change * (outward ? RESIST : 1);
}

/** 확대하지 않은 사진을 아래로 밀고 놓았다 — 닫을까. */
export function pullCloses(distance: number, velocity: number): boolean {
  'worklet';
  if (velocity < -200) return false;
  return distance >= CLOSE_DISTANCE || (distance >= FLICK_DISTANCE && velocity >= FLICK_VELOCITY);
}

/** 옆으로 넘겨도 되는가를 정하는 상태. `turn` 은 너비가 바뀔 때마다 오른다 — 쪽을 새로 그리는 열쇠이고, 앞 쪽에서 늦게 온 신호를 거른다. */
export type Paging = { width: number; turn: number; /** 확대한 쪽. */ zoomed: number | null; pinching: boolean };

export const newPaging = (width: number): Paging => ({ width, turn: 0, zoomed: null, pinching: false });

/** 너비가 바뀌면 확대 · 두 손가락을 모두 푼다(되돌려도 다시 잠기지 않는다). */
export function pagingAt(at: Paging, width: number): Paging {
  return at.width === width ? at : { ...newPaging(width), turn: at.turn + 1 };
}

/** 「풀림」은 확대한 그 쪽의 것만 받는다 — 옆 쪽이 사라지거나 사진을 잃어도 잠금이 풀리지 않는다. */
export function pageZoomed(at: Paging, turn: number, page: number, on: boolean): Paging {
  if (at.turn !== turn || (at.zoomed === page) === on) return at;
  return { ...at, zoomed: on ? page : null };
}

export const canPage = (at: Paging) => at.zoomed === null && !at.pinching;

/** 멈춘 자리의 쪽 — 쪽 사이면 null(이어 구르는 신호를 기다린다). */
export function restingPage(offset: number, width: number): number | null {
  if (!(width > 0)) return null;
  const page = Math.round(offset / width) + 0;
  return page >= 0 && Math.abs(offset - page * width) < 1 ? page : null;
}

/** 보이는 사진 위에 겹칠 선명한 사진. `lost` = 못 읽은 주소 — 그때는 보이던 사진 그대로 둔다. */
export function sharpSource(uri: string | null, wanted: boolean, lost: string | null): string | null {
  return wanted && uri !== lost ? uri : null;
}
