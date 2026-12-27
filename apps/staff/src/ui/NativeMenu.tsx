// 단추에 붙는 고르기 메뉴 — OS 의 것을 쓰는 공용 부품. iPhone · iPad 는 UIMenu, Android 는 PopupMenu(Material 드롭다운).
// 단추 모양은 부른 쪽이 그린 그대로다. 바깥 누르기 · Android 뒤로 · 긴 목록 스크롤 · 자리는 OS 가 맡는다.
// 누구에게 언제 하는가는 core/menuPick.ts. 라이브러리를 부르는 곳은 이 파일 하나다(시험이 지킨다).
import { MenuView, type MenuComponentRef } from '@react-native-menu/menu';
import { useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

import { createMenuHold } from '../core/menuHold';
import { closedMenu, followTarget, menuActions, menuWait, newMenu, openedMenu, pickedItem, pickedMenu, type MenuItem } from '../core/menuPick';
import { useScrollTopLayer } from '../shell/scrollTopLayers';

import { SheetScope } from './NativeSheet';
import { Press } from './Press';

const ANDROID = Platform.OS === 'android';
const hold = createMenuHold();

/** 앱 화면 전체를 감싼다(앱 틀에 하나). 고른 화면을 여는 짧은 사이 누름을 막고, 손이 닿으면 떠 있다고 아는 메뉴에 알린다. */
export function MenuShield(props: ViewProps) {
  const held = useSyncExternalStore(hold.subscribe, hold.held);
  // `collapsable` — 값이 바뀔 때 Android 가 안의 웹 화면을 떼었다 붙이지 않게.
  return <View {...props} collapsable={false} pointerEvents={held ? 'none' : 'auto'} onTouchStart={hold.touched} />;
}

/** Android 에서 TalkBack 이 켜져 있나. */
function useTalkBack(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!ANDROID) return;
    let alive = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((value) => {
      if (alive) setOn(value);
    });
    const subscription = AccessibilityInfo.addEventListener('screenReaderChanged', setOn);
    return () => {
      alive = false;
      subscription.remove();
    };
  }, []);
  return on;
}

export type NativeMenuItem = MenuItem & {
  /** 시트 · 화면 · 사진 고르기를 연다 — 메뉴가 다 사라진 뒤에 부른다. */
  opens?: boolean;
  onPick?: () => void;
};

type Props = {
  /** 무엇에 대한 메뉴인가(대화 · 회사). 떠 있는 사이 바뀌면 메뉴를 닫고, 고른 것은 하지 않는다. */
  target: string | null;
  items: readonly NativeMenuItem[];
  accessibilityLabel: string;
  disabled?: boolean;
  /** 화면 오른쪽 끝의 단추 — Android 메뉴를 오른쪽에 맞춘다. */
  alignEnd?: boolean;
  /** 자리(폭 · 줄어들기). */
  style?: StyleProp<ViewStyle>;
  /** 단추의 모양. 여백은 여기에 둔다. */
  contentStyle?: StyleProp<ViewStyle>;
  /** 누르는 동안과 메뉴가 떠 있는 동안의 모양. */
  pressedStyle?: StyleProp<ViewStyle>;
  scaleTo?: number;
  children: ReactNode;
};

export function NativeMenu({ target, items, accessibilityLabel, disabled = false, alignEnd = false, style, contentStyle, pressedStyle, scaleTo, children }: Props) {
  const visible = useContext(SheetScope);
  const live = visible && !disabled ? target : null;
  const [life, setLife] = useState(() => newMenu(live));
  const next = followTarget(life, live);
  useScrollTopLayer(life.open);
  const menu = useRef<MenuComponentRef>(null);
  const [pressed, setPressed] = useState(false);
  if (next !== life) {
    setLife(next);
    setPressed(false);
  }
  const talkBack = useTalkBack();
  /** 메뉴를 `Press` 가 여는가 — 아니면 안의 네이티브 단추가 연다. */
  const opensHere = ANDROID && !talkBack;

  // iOS 는 메뉴를 준비할 때 「열림」을 알린다 — 뜨기 전에 취소되면 「닫힘」이 오지 않아 열림으로 남는다.
  useEffect(() => (life.open ? hold.onTouch(() => setLife(closedMenu)) : undefined), [life.open]);

  const now = useRef({ live, items });
  useLayoutEffect(() => {
    now.current = { live, items };
  });

  const { waiting } = life;
  const wait = menuWait(life, Platform.OS);
  useEffect(() => {
    if (wait === null || waiting === null) return;
    const timer = setTimeout(() => {
      setLife((at) => ({ ...at, waiting: null }));
      pickedItem(waiting, now.current.live, now.current.items)?.onPick?.();
    }, wait);
    const release = hold.hold();
    return () => {
      clearTimeout(timer);
      release();
    };
  }, [wait, waiting]);

  const button = <View style={[contentStyle, (life.open || pressed) && pressedStyle]}>{children}</View>;
  if (disabled || target === null) {
    return (
      <View accessible accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled: true }} style={style}>
        {button}
      </View>
    );
  }
  return (
    // 손길은 여기서도 받는다 — 누르는 반응을 주고, 바깥 스크롤이 「빈 곳을 눌렀다」로 보고 자판을 내리지 않게.
    // iOS 는 안의 네이티브 단추가 메뉴를 연다. Android 는 그 단추가 짧은 탭만 받아 길게 누르면 열리지 않으므로,
    // 손길이 안으로 가지 않게 막고(`box-only`) 여기서 연다. TalkBack 이 켜져 있으면 막지 않는다 — 막으면 손끝으로 훑어 찾는 신호도
    // 안의 단추에 닿지 않는다. 그때는 안의 단추가 누르기를 받아 연다.
    <Press
      accessible={false}
      focusable={false}
      pointerEvents={opensHere ? 'box-only' : 'auto'}
      onPress={opensHere ? () => menu.current?.show() : undefined}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      scaleTo={scaleTo}
      style={style}
    >
      <MenuView
        ref={menu}
        key={life.mount}
        accessible
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ expanded: life.open }}
        actions={menuActions(target, items, Platform.OS)}
        // 위로 펼쳐질 때도 차례를 뒤집지 않는다.
        preferredMenuElementOrder="fixed"
        isAnchoredToRight={alignEnd}
        onOpenMenu={() => setLife(openedMenu)}
        onCloseMenu={() => setLife(closedMenu)}
        onPressAction={({ nativeEvent }) => {
          const item = pickedItem(nativeEvent.event, now.current.live, now.current.items);
          if (!item) return;
          if (item.opens) setLife((at) => pickedMenu(at, nativeEvent.event));
          else item.onPick?.();
        }}
      >
        {button}
      </MenuView>
    </Press>
  );
}
