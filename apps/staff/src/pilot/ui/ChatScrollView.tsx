import { createContext, forwardRef, useContext } from 'react';
import type { ScrollViewProps } from 'react-native';
import { KeyboardChatScrollView, type KeyboardChatScrollViewRef } from 'react-native-keyboard-controller';
import type { SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * FlashList 의 renderScrollComponent 는 「바뀌지 않는 컴포넌트」여야 한다(바뀌면 FlashList 가
 * 스크롤 뷰를 통째로 다시 만든다 — useSecondaryProps 의 useMemo 의존성). 그래서 화면마다 달라지는 값은
 * props 로 감싸 넘기지 않고 컨텍스트로 받는다.
 */
export type ChatScrollBridge = {
  /** 입력 바가 한 줄 높이보다 커진 만큼(px). */
  extraContentPadding: SharedValue<number>;
  /**
   * 지금 적용된 inset. 뒤집힌 목록에서 「맨 끝」의 스크롤 위치는 -top 이다.
   * 라이브러리의 onEndVisible 은 쓰지 않는다 — 뒤집힌 목록에서 inset 을 보지 않는 판정이라(scroll/atEnd.ts).
   */
  onContentInsetChange: (insets: { top: number; bottom: number }) => void;
};

export const ChatScrollBridgeContext = createContext<ChatScrollBridge | null>(null);

export const ChatScrollView = forwardRef<KeyboardChatScrollViewRef, ScrollViewProps>(function ChatScrollView(props, ref) {
  const bridge = useContext(ChatScrollBridgeContext);
  const { bottom } = useSafeAreaInsets();

  return (
    <KeyboardChatScrollView
      ref={ref}
      // iOS 가 스스로 inset 을 더하면 라이브러리 계산과 겹친다(가이드 권장 설정).
      automaticallyAdjustContentInsets={false}
      contentInsetAdjustmentBehavior="never"
      keyboardDismissMode="interactive"
      // 메시지 영역을 누르면 키보드가 내려간다(RN ScrollView 기본 동작을 명시).
      keyboardShouldPersistTaps="never"
      {...props}
      // 읽던 자리를 지킨다.
      scrollsToTop={false}
      // FlashList 는 inverted 를 스크롤 뷰에 넘기지 않고 바깥 뷰를 scaleY(-1) 로 뒤집는다.
      // 라이브러리에는 직접 알려 줘야 inset · 이동을 위쪽(화면에서는 아래쪽)에 적용한다.
      inverted
      // 옛 메시지를 읽는 중이면 키보드가 올라와도 내용을 밀지 않는다.
      keyboardLiftBehavior="whenAtEnd"
      // 입력 바는 닫혔을 때 아래 안전 영역만큼 떠 있으므로, 키보드 높이에서 그만큼 뺀다
      // (KeyboardStickyView 의 offset.opened 와 같은 값).
      offset={bottom}
      extraContentPadding={bridge?.extraContentPadding}
      onContentInsetChange={bridge?.onContentInsetChange}
    />
  );
});
