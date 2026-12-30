// 근태 홈 아이콘 — 웹 src/components/attendance/att-icons.tsx 의 모양 그대로(24칸, 획만). 순수 파일(`__tests__/look.test.ts` 가 웹과 견준다).
type Shape = { d: string; w: number } | { rect: readonly [x: number, y: number, width: number, height: number, rx: number]; w: number } | { circle: readonly [cx: number, cy: number, r: number]; w: number | null };

/** `w` = 획 굵기, null 이면 채운 점. */
export const ICONS = {
  qr: [{ rect: [4, 4, 6, 6, 1], w: 1.9 }, { rect: [14, 4, 6, 6, 1], w: 1.9 }, { rect: [4, 14, 6, 6, 1], w: 1.9 }, { d: 'M14 14h3v3M20 14v6M14 20h3', w: 1.9 }],
  clock: [{ circle: [12, 12, 8.5], w: 1.8 }, { d: 'M12 7.5v5l3.2 2', w: 1.8 }],
  logout: [{ d: 'M10 4H6a1.5 1.5 0 00-1.5 1.5v13A1.5 1.5 0 006 20h4M16 8l4 4-4 4M20 12H10', w: 1.9 }],
  coffee: [{ d: 'M5 8h12v5a4 4 0 01-4 4H9a4 4 0 01-4-4V8z', w: 1.8 }, { d: 'M17 9h2.2a2.3 2.3 0 010 4.6H17', w: 1.8 }, { d: 'M8 3.5c-.6.8-.6 1.7 0 2.5M12 3.5c-.6.8-.6 1.7 0 2.5', w: 1.6 }],
  play: [{ d: 'M8 5.5l11 6.5-11 6.5v-13z', w: 1.8 }],
  warn: [{ d: 'M12 4l9 16H3l9-16z', w: 1.8 }, { d: 'M12 10v4', w: 2 }, { circle: [12, 17, 1.1], w: null }],
  edit: [{ d: 'M4 20l.8-3.6L15.4 5.8a2 2 0 0 1 2.8 2.8L7.6 19.2 4 20z', w: 1.8 }],
  chevR: [{ d: 'M9 6l6 6-6 6', w: 2.2 }],
  lock: [{ rect: [5, 10.5, 14, 9.5, 2], w: 1.7 }, { d: 'M8 10.5V8a4 4 0 018 0v2.5', w: 1.7 }],
  wallet: [{ rect: [3.5, 6, 17, 13, 2.5], w: 1.8 }, { d: 'M3.5 10h17M16 14.5h1.5', w: 1.8 }],
  eye: [{ d: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z', w: 1.8 }, { circle: [12, 12, 2.6], w: 1.8 }],
  eyeOff: [{ d: 'M9.6 5.8A10 10 0 0112 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 01-3 3.7M6.3 7.8A17 17 0 002.5 12S6 18.5 12 18.5a9.6 9.6 0 003.7-.7', w: 1.8 }, { d: 'M3 3l18 18', w: 1.8 }],
  users: [{ circle: [9, 9, 3.2], w: 1.8 }, { d: 'M3.5 19c.9-2.7 3-4.2 5.5-4.2S13.6 16.3 14.5 19', w: 1.8 }, { d: 'M16 6.2a3 3 0 010 5.6M18 18.6c-.5-1.7-1.6-2.9-3-3.6', w: 1.8 }],
  bus: [{ rect: [4, 4, 16, 13, 2.5], w: 1.8 }, { d: 'M4 9h16', w: 1.8 }, { d: 'M8 17v2M16 17v2', w: 1.8 }, { circle: [8.5, 14.5, 1.3], w: null }, { circle: [15.5, 14.5, 1.3], w: null }],
  beach: [{ d: 'M12 20V9M12 9a7 7 0 00-8 3l16-2a7 7 0 00-8-1z', w: 1.7 }, { d: 'M4 20h16', w: 1.8 }],
  refresh: [{ d: 'M20 11a8 8 0 10-1.5 5', w: 1.9 }, { d: 'M20 5v6h-6', w: 1.9 }],
} as const satisfies Record<string, readonly Shape[]>;

export type IconName = keyof typeof ICONS;
export const shapesOf = (name: IconName): readonly Shape[] => ICONS[name];
