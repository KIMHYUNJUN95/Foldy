// 하단 탭 · 레일의 그림 — 웹(src/components/shell/nav-glyphs.tsx)과 같은 도형. 고른 항목은 속을 채우고,
// 채운 면 위의 선은 바탕색으로 비워 보인다(globals.css 「고른 탭은 채운 아이콘」).
import { createElement } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { iconFor } from './icons';

/** fill = 고르면 채우는 면, knock = 고르면 바탕색이 되는 선. */
type Role = 'fill' | 'knock';
type Shape = { w: number; role?: Role } & (
  | { d: string }
  | { circle: readonly [number, number, number] }
  | { rect: readonly [x: number, y: number, width: number, height: number, radius: number] }
);

const CALENDAR: readonly Shape[] = [
  { rect: [4, 5.5, 16, 14, 3], w: 1.9, role: 'fill' },
  { d: 'M5 9.5h14', w: 1.9, role: 'knock' },
  { d: 'M8 4v3M16 4v3', w: 1.9 },
];

const GLYPHS: Readonly<Record<string, readonly Shape[]>> = {
  home: [
    { d: 'M4 11.5L12 5l8 6.5', w: 1.9, role: 'fill' },
    { d: 'M6 10.5V19h12v-8.5', w: 1.9, role: 'fill' },
  ],
  calendar: CALENDAR,
  cleaning: [
    { d: 'M12 4l1.4 3.6L17 9l-3.6 1.4L12 14l-1.4-3.6L7 9l3.6-1.4L12 4z', w: 1.7, role: 'fill' },
    { d: 'M18 14l.7 1.8 1.8.7-1.8.7L18 19l-.7-1.8-1.8-.7 1.8-.7L18 14z', w: 1.5, role: 'fill' },
  ],
  requests: [
    { rect: [5.5, 4.5, 13, 16, 2.5], w: 1.9, role: 'fill' },
    { d: 'M9 3.5h6v3H9z', w: 1.9, role: 'fill' },
    { d: 'M9 12l2 2 4-4', w: 1.9, role: 'knock' },
  ],
  announcements: [
    { d: 'M4 10v4h3l6 4V6l-6 4H4z', w: 1.8, role: 'fill' },
    { d: 'M17.5 9.2a3.6 3.6 0 010 5.6', w: 1.8 },
  ],
  'ops-calendar': [
    ...CALENDAR,
    { d: 'M13.6 12.4h-2.1a1.2 1.2 0 000 2.4h1a1.2 1.2 0 010 2.4H10.4M12 11.6v.8M12 17.2v.8', w: 1.5, role: 'knock' },
  ],
  notifications: [
    { d: 'M6 10a6 6 0 0112 0c0 5 2 6 2 6H4s2-1 2-6z', w: 1.8, role: 'fill' },
    { d: 'M10 19.5a2 2 0 004 0', w: 1.8 },
  ],
  directory: [
    { circle: [9, 8.5, 3.1], w: 1.8, role: 'fill' },
    { d: 'M3.6 19c.9-2.6 3-4 5.4-4s4.5 1.4 5.4 4', w: 1.8, role: 'fill' },
    { d: 'M16.3 6.3a2.8 2.8 0 010 5M18.2 18.8c-.3-1.3-.8-2.4-1.6-3.2', w: 1.8 },
  ],
  users: [
    { circle: [10, 8.5, 3.3], w: 1.8, role: 'fill' },
    { d: 'M3.8 19.2c.9-2.8 3.3-4.4 6.2-4.4 1.1 0 2.1.2 3 .6', w: 1.8, role: 'fill' },
    { circle: [17.5, 17, 2], w: 1.6 },
    { d: 'M17.5 13.4v1.2M17.5 19.4v1.2M21.1 17h-1.2M15.1 17h-1.2M20 14.5l-.8.8M15.8 18.7l-.8.8M20 19.5l-.8-.8M15.8 15.3l-.8-.8', w: 1.4 },
  ],
  suggestions: [
    { d: 'M4 13l2.2-7.2A2 2 0 018.1 4.4h7.8a2 2 0 011.9 1.4L20 13v4.5a1.5 1.5 0 01-1.5 1.5h-13A1.5 1.5 0 014 17.5V13z', w: 1.8, role: 'fill' },
    { d: 'M4 13h4l1.2 2.2h5.6L16 13h4', w: 1.8, role: 'knock' },
  ],
  messages: [{ d: 'M20 11.5a7.5 7.5 0 01-10.9 6.7L4.5 19.5l1.2-4.2A7.5 7.5 0 1120 11.5z', w: 1.9, role: 'fill' }],
  handoffs: [
    { d: 'M4 13.5l2.1-6.3A2 2 0 018 5.8h8a2 2 0 011.9 1.4l2.1 6.3v4a1.5 1.5 0 01-1.5 1.5h-13A1.5 1.5 0 014 17.5v-4z', w: 1.8, role: 'fill' },
    { d: 'M4 13.5h4.2l1.3 2.2h5l1.3-2.2H20', w: 1.8, role: 'knock' },
    { d: 'M12 8.2v4M10.2 10.6L12 12.4l1.8-1.8', w: 1.7, role: 'knock' },
  ],
  attendance: [
    { circle: [12, 12, 8.5], w: 1.9, role: 'fill' },
    { d: 'M12 7.5v5l3.2 2', w: 1.9, role: 'knock' },
  ],
};

export const hasGlyph = (glyph: string) => Object.hasOwn(GLYPHS, glyph);

type Props = {
  glyph: string;
  on: boolean;
  color: string;
  size: number;
  knock?: string;
};

export function NavGlyph({ glyph, on, color, size, knock = '#ffffff' }: Props) {
  // 그림이 없는 항목은 메뉴 아이콘 — 칸을 꽉 채우는 그림이라 레일(22 · 21)처럼 한 치수 작게, 칸 크기는 그대로.
  if (!hasGlyph(glyph)) {
    return (
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        {createElement(iconFor(glyph), { color, size: size - 1 })}
      </View>
    );
  }
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {GLYPHS[glyph].map((shape, index) => {
        const paint = {
          stroke: on && shape.role === 'knock' ? knock : color,
          fill: on && shape.role === 'fill' ? color : 'none',
          strokeWidth: shape.w,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        } as const;
        if ('d' in shape) return <Path key={index} d={shape.d} {...paint} />;
        if ('circle' in shape) return <Circle key={index} cx={shape.circle[0]} cy={shape.circle[1]} r={shape.circle[2]} {...paint} />;
        const [x, y, width, height, radius] = shape.rect;
        return <Rect key={index} x={x} y={y} width={width} height={height} rx={radius} {...paint} />;
      })}
    </Svg>
  );
}
