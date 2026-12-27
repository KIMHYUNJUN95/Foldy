// OS 메뉴에서 고른 것을 누구에게 언제 하는가. 순수 함수(그리기는 ui/NativeMenu.tsx).

export type MenuItem = {
  /** 이 메뉴 안에서 하나뿐인 값. */
  key: string;
  label: string;
  /** 덧붙이는 짧은 말. */
  note?: string;
  /** 지금 고른 것 — 체크. */
  on?: boolean;
  disabled?: boolean;
  /** 지우거나 되돌리기 어려운 일 — 빨간 글자. */
  danger?: boolean;
};

export type MenuAction = { id: string; title: string; subtitle?: string; state?: 'on'; attributes?: { disabled?: boolean; destructive?: boolean } };

/** 메뉴의 값에 대상(대화 · 회사)을 함께 적는다 — 떠 있던 메뉴의 답이 바뀐 대상에 가지 않게. */
const idOf = (target: string, key: string) => JSON.stringify([target, key]);

export function menuActions(target: string, items: readonly MenuItem[], os: string): MenuAction[] {
  return items.map(({ key, label, note, on, disabled, danger }) => ({
    id: idOf(target, key),
    // Android 메뉴에는 부제가 없다 — 잃지 않게 줄 끝에 붙인다.
    title: note && os !== 'ios' ? `${label} · ${note}` : label,
    ...(note && os === 'ios' ? { subtitle: note } : null),
    // 안 고른 것에 「꺼짐」을 주면 Android 는 줄마다 빈 네모를 그려 여럿 고르기처럼 보인다.
    ...(on ? { state: 'on' as const } : null),
    ...(disabled || danger ? { attributes: { disabled, destructive: danger } } : null),
  }));
}

/** 고른 줄. 대상이 바뀌었거나 그 줄이 없어졌거나 막혔으면 null. */
export function pickedItem<T extends MenuItem>(id: string, target: string | null, items: readonly T[]): T | null {
  if (target === null) return null;
  return items.find((item) => !item.disabled && idOf(target, item.key) === id) ?? null;
}

/**
 * iOS 의 닫힘 신호는 사라지기 「시작할 때」 온다(`willEndFor`). 그 순간 시트나 사진 고르기를 띄우면 사라지는 메뉴 위에 올리려다
 * 조용히 버려지고, 시트는 뜨는 중으로 남아 다시 열리지 않는다. 다 사라진 신호는 라이브러리가 주지 않아 이만큼 더 기다린다.
 */
export const MENU_LEAVE_MS = 450;
/** 닫힘 신호를 놓쳐도 이때는 연다. */
export const MENU_SIGNAL_LIMIT_MS = 1000;

export type MenuLife = {
  target: string | null;
  open: boolean;
  /** 고른 줄의 값 — 메뉴가 사라진 뒤에 할 일. */
  waiting: string | null;
  /** 바뀌면 네이티브 메뉴를 새로 붙인다(떠 있던 것은 닫힌다). */
  mount: number;
};

export const newMenu = (target: string | null): MenuLife => ({ target, open: false, waiting: null, mount: 0 });

export const openedMenu = (life: MenuLife): MenuLife => ({ ...life, open: true, waiting: null });

export const closedMenu = (life: MenuLife): MenuLife => (life.open ? { ...life, open: false } : life);

export const pickedMenu = (life: MenuLife, id: string): MenuLife => ({ ...life, waiting: id });

export function followTarget(life: MenuLife, target: string | null): MenuLife {
  return life.target === target ? life : { ...newMenu(target), mount: life.mount + (life.open ? 1 : 0) };
}

/** 고른 일을 하기까지 기다릴 시간. 할 일이 없으면 null. */
export function menuWait(life: MenuLife, os: string): number | null {
  if (life.waiting === null) return null;
  if (life.open) return MENU_SIGNAL_LIMIT_MS;
  return os === 'ios' ? MENU_LEAVE_MS : 0;
}
