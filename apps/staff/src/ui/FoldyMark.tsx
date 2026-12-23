import Svg, { Path, Rect } from 'react-native-svg';

/** Foldy 표시 — 웹의 `FoldyMark` 와 같은 도형. 꾸밈이라 읽어 주지 않는다. */
export function FoldyMark({ size = 44 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessibilityElementsHidden importantForAccessibility="no">
      <Rect width={100} height={100} rx={22.5} fill="#EFE7FF" />
      <Rect x={18} y={62} width={64} height={17} rx={8.5} fill="#5B2BD6" />
      <Rect x={25} y={43} width={50} height={17} rx={8.5} fill="#8A63F0" />
      <Rect x={32} y={24} width={36} height={17} rx={8.5} fill="#B9A0FA" />
      <Path d="M30 70.5 H52" stroke="#EFE7FF" strokeWidth={2.5} strokeLinecap="round" />
    </Svg>
  );
}
