// 키보드가 웹 화면을 덮는 높이. 그만큼 웹 화면 틀을 줄여서, 웹이 문서를 통째로 밀어 올리지 않고
// (머리줄 · 대화가 화면 밖으로 사라지지 않고) 입력 줄이 키보드 바로 위에 오게 한다.
// 시스템이 이미 창을 줄여 주는 기기에서는 덮는 높이가 0 으로 나와 두 번 줄지 않는다.
import { useEffect, useState, type RefObject } from 'react';
import { Keyboard, Platform, View, type KeyboardEvent } from 'react-native';

type ViewRef = React.ComponentRef<typeof View>;

export function useKeyboardOverlap(target: RefObject<ViewRef | null>, enabled: boolean): number {
  const [overlap, setOverlap] = useState(0);

  useEffect(() => {
    if (!enabled) return undefined;
    const measure = (event: KeyboardEvent) => {
      const top = event.endCoordinates.screenY;
      target.current?.measureInWindow((_x: number, y: number, _width: number, height: number) => {
        const next = Math.max(0, Math.round(y + height - top));
        setOverlap((current) => (current === next ? current : next));
      });
    };
    const clear = () => setOverlap(0);
    const subs =
      Platform.OS === 'ios'
        ? [Keyboard.addListener('keyboardWillChangeFrame', measure), Keyboard.addListener('keyboardWillHide', clear)]
        : [Keyboard.addListener('keyboardDidShow', measure), Keyboard.addListener('keyboardDidHide', clear)];
    return () => {
      subs.forEach((sub) => sub.remove());
      setOverlap(0);
    };
  }, [enabled, target]);

  return enabled ? overlap : 0;
}
