// 누름 반응 하나로 — 살짝 줄어든다(웹의 공용 누름 규칙과 같은 0.97, 탭은 0.9). 움직임 줄이기면 흐려지기만 한다.
import { useEffect, useState, type ComponentRef, type Ref } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, type PressableProps, type StyleProp, type View, type ViewStyle } from 'react-native';

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (alive) setReduced(value);
    });
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      alive = false;
      subscription.remove();
    };
  }, []);
  return reduced;
}

type Props = Omit<PressableProps, 'style'> & {
  ref?: Ref<ComponentRef<typeof View>>;
  style?: StyleProp<ViewStyle>;
  /** 안쪽(줄어드는) 상자의 모양. */
  contentStyle?: StyleProp<ViewStyle>;
  scaleTo?: number;
  pressedStyle?: StyleProp<ViewStyle>;
};

export function Press({ style, contentStyle, scaleTo = 0.97, pressedStyle, children, onPressIn, onPressOut, ...rest }: Props) {
  const reduced = useReducedMotion();
  const [value] = useState(() => new Animated.Value(0));
  const [pressed, setPressed] = useState(false);
  const to = (next: number, ms: number) =>
    Animated.timing(value, { toValue: next, duration: ms, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  return (
    <Pressable
      {...rest}
      style={style}
      onPressIn={(event) => {
        setPressed(true);
        to(1, 100);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        setPressed(false);
        to(0, 160);
        onPressOut?.(event);
      }}
    >
      <Animated.View
        style={[
          contentStyle,
          pressed && pressedStyle,
          reduced
            ? { opacity: value.interpolate({ inputRange: [0, 1], outputRange: [1, 0.7] }) }
            : { transform: [{ scale: value.interpolate({ inputRange: [0, 1], outputRange: [1, scaleTo] }) }] },
        ]}
      >
        {children as React.ReactNode}
      </Animated.View>
    </Pressable>
  );
}
