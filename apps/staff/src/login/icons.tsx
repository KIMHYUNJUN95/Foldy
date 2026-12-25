// 로그인 화면의 그림 — 웹 로그인(src/app/auth/login)의 SVG 와 같은 선. 뜻은 단추 이름이 말하므로 읽어 주지 않는다.
import Svg, { Circle, Path, type SvgProps } from 'react-native-svg';

type Props = { size: number; color: string };

function Icon({ size, children }: { size: number; children: SvgProps['children'] }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" accessibilityElementsHidden importantForAccessibility="no">
      {children}
    </Svg>
  );
}

const round = { strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export function BackIcon({ size, color }: Props) {
  return (
    <Icon size={size}>
      <Path d="M15 6l-6 6 6 6" stroke={color} strokeWidth={2} {...round} />
    </Icon>
  );
}

export function GlobeIcon({ size, color }: Props) {
  return (
    <Icon size={size}>
      <Circle cx={12} cy={12} r={8.5} stroke={color} strokeWidth={1.7} />
      <Path
        d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.3 3.6 8.5S14.4 18.2 12 20.5C9.6 18.2 8.4 15.2 8.4 12S9.6 5.8 12 3.5z"
        stroke={color}
        strokeWidth={1.7}
        strokeLinejoin="round"
      />
    </Icon>
  );
}

export function CheckIcon({ size, color }: Props) {
  return (
    <Icon size={size}>
      <Path d="M5 12l4.5 4.5L19 7" stroke={color} strokeWidth={2.6} {...round} />
    </Icon>
  );
}

export function WarnIcon({ size, color }: Props) {
  return (
    <Icon size={size}>
      <Path d="M12 4l9 16H3l9-16z" stroke={color} strokeWidth={1.8} strokeLinejoin="round" />
      <Path d="M12 10v4" stroke={color} strokeWidth={2} strokeLinecap="round" />
      <Circle cx={12} cy={17} r={1.1} fill={color} />
    </Icon>
  );
}

export function EyeIcon({ size, color }: Props) {
  return (
    <Icon size={size}>
      <Path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" stroke={color} strokeWidth={1.8} strokeLinejoin="round" />
      <Circle cx={12} cy={12} r={2.6} stroke={color} strokeWidth={1.8} />
    </Icon>
  );
}

export function EyeOffIcon({ size, color }: Props) {
  return (
    <Icon size={size}>
      <Path
        d="M9.6 5.8A10 10 0 0112 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 01-3 3.7M6.3 7.8A17 17 0 002.5 12S6 18.5 12 18.5a9.6 9.6 0 003.7-.7M3 3l18 18"
        stroke={color}
        strokeWidth={1.8}
        {...round}
      />
    </Icon>
  );
}
