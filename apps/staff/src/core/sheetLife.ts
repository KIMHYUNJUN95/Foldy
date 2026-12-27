// OS 시트의 여닫기 순서와 크기 규칙. 순수 함수(그리기는 ui/NativeSheet.tsx).

export type SheetLife = {
  /** `open` 떠 있다 · `closing` 내려가는 중(내용은 아직 보인다) · `gone` 다 사라졌다. */
  phase: 'open' | 'closing' | 'gone';
  /** 부른 쪽이 마지막으로 준 `open` — 사용자가 닫은 시트가 저절로 다시 뜨지 않게, 바뀐 때만 따라간다. */
  want: boolean;
};

export const NO_SHEET: SheetLife = { phase: 'gone', want: false };

export function followOpen(life: SheetLife, open: boolean): SheetLife {
  if (life.want === open) return life;
  if (open) return { phase: 'open', want: true };
  return { phase: life.phase === 'open' ? 'closing' : life.phase, want: false };
}

/**
 * 사용자가 끌어내리기 · 바탕 · 뒤로로 닫았다. 돌려준 값이 받은 값과 다를 때만 닫힘을 알린다(한 번).
 * `gone` — iOS 는 다 내려간 뒤에, Android 는 내려가기 시작할 때 알려 준다.
 */
export function dismissed(life: SheetLife, gone: boolean): SheetLife {
  return life.phase === 'open' ? { ...life, phase: gone ? 'gone' : 'closing' } : life;
}

/** 다 내려갔다. 그사이 다시 열렸으면 앞 닫힘의 늦은 신호이므로 버린다. */
export function left(life: SheetLife): SheetLife {
  return life.phase === 'closing' ? { ...life, phase: 'gone' } : life;
}

/**
 * 언제 시트를 올리나. iPhone 의 시트는 내용 높이가 「바뀔 때」만 그 값을 받는데, 처음 높이는 시트에 이어지기 전에 정해져 버려진다 —
 * 그대로 올리면 높이를 몰라 화면 전체로 뜬다. 그래서 1만큼 키운 채 붙이고, 붙은 것을 본 뒤 되돌리면서(높이가 바뀐다) 올린다.
 * 떠 있는 채 iPad 창이 좁아져 다시 붙을 때(`raised`)는 내리지 않고 높이만 한 번 더 바꾼다.
 */
export function sheetRise(at: { os: string; fit: boolean; attached: boolean; open: boolean; raised: boolean }): { isOpen: boolean; extra: number } {
  const ready = at.os !== 'ios' || !at.fit || at.attached;
  return { isOpen: at.open && (ready || at.raised), extra: ready ? 0 : 1 };
}

/** 이보다 넓은 iPad 창에서 OS 는 아래 시트 대신 가운데 카드로 띄운다. */
const PAD_CARD_WIDTH = 600;
/** Material 아래 시트의 최대 폭 · 손잡이 줄의 높이. */
const ANDROID_MAX_WIDTH = 640;
const ANDROID_GRABBER = 48;
/** iOS 손잡이는 내용 위에 겹쳐 그려진다. */
const IOS_GRABBER = 24;
const TOP_GAP = 8;
const SIDE = 20;
/** 이보다 낮은 iPhone 창(가로)에서 OS 는 시트를 전체 화면으로 띄운다 — 손잡이도 끌어내리기도 없다. */
const FLAT_HEIGHT = 500;

export type SheetFrame = {
  /** 내용 높이에 맞춘다. 아니면 OS 가 크기를 정한 카드라 안을 채운다. */
  fit: boolean;
  /** 처음 높이를 잴 때 쓰는 폭 — 시트의 실제 폭은 뜬 뒤에야 안다. */
  width: number;
  maxHeight: number;
  padTop: number;
  padBottom: number;
  padLeft: number;
  padRight: number;
  /** 끌어내려 닫을 수 없다 — 닫기 단추를 그린다. */
  close: boolean;
};

export type SheetSpace = {
  os: string;
  pad: boolean;
  width: number;
  height: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
  keyboard: number;
  /** 떠 있는 iPad 카드의 높이. 아직 모르면 0. */
  card: number;
};

export function sheetFrame(at: SheetSpace): SheetFrame {
  const android = at.os === 'android';
  const base = at.bottom > 0 ? 8 : 20;
  const fit = !(at.pad && at.width >= PAD_CARD_WIDTH);
  const flat = at.os === 'ios' && !at.pad && at.height < FLAT_HEIGHT;
  // 아래 안전 영역은 두 OS 모두 시트가 스스로 더한다. iOS 는 자판이 뜨면 아래 시트를 그 위로 올린다.
  const below = android ? at.bottom : Math.max(at.bottom, at.keyboard);
  // iPad 카드는 OS 가 조금만 올려 아래가 자판 뒤에 남는다. 올린 뒤의 자리는 잴 수 없어(RN 의 좌표는 시트 안 기준) 가운데 있던 자리로 센다 —
  // OS 가 올린 만큼 더 비우는 쪽이라, 끝까지 밀면 맨 아래 단추가 늘 자판 위로 나온다.
  const underCard = at.card > 0 ? Math.max(0, (at.height - at.card) / 2) : 0;
  const covered = fit ? 0 : Math.max(0, at.keyboard - underCard);
  return {
    fit,
    width: android ? Math.min(at.width, ANDROID_MAX_WIDTH) : at.width,
    maxHeight: Math.max(120, at.height - at.top - below - TOP_GAP),
    padTop: android ? 0 : IOS_GRABBER,
    // Android 시트는 손잡이 줄을 내용 높이에 넣지 않아 그만큼 아래가 잘리고, 자판이 떠도 움직이지 않는다.
    padBottom: base + covered + (android ? ANDROID_GRABBER + Math.max(0, at.keyboard - at.bottom) : 0),
    padLeft: SIDE + (flat ? at.left : 0),
    padRight: SIDE + (flat ? at.right : 0),
    close: flat,
  };
}
