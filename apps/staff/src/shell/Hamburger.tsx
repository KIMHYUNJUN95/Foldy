import Svg, { Path } from 'react-native-svg';

/** 세 줄 메뉴 — 가운데 줄이 짧다(웹 셸과 같은 그림). */
export function Hamburger({ color, size = 19 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M3 6h18M3 12h12M3 18h18" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}
