import { FlashList, type FlashListRef, type ListRenderItem } from '@shopify/flash-list';
import { memo, useCallback, useMemo, type RefObject } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

import type { ChatRow } from '../data/rows';
import type { Dictionary, Locale } from '../i18n/dictionary';

import { ChatScrollView } from './ChatScrollView';
import { DaySeparatorRow, MessageBubbleRow } from './MessageRows';

type Props = {
  listRef: RefObject<FlashListRef<ChatRow> | null>;
  /** 최신이 0번인 줄 목록. */
  rows: ChatRow[];
  t: Dictionary;
  locale: Locale;
  timeZone: string;
  /** 한 줄짜리 입력 바 높이 = 목록 끝(화면 아래쪽)의 고정 여백. */
  baseHeight: number;
  /** 측정 모드일 때만 값이 있다: 초록으로 칠할 마지막 메시지 id. */
  measureMessageId: string | null;
  /** 「맨 끝」 판정용 스크롤 위치(화면이 inset 과 합쳐 판정한다). */
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onScrollBeginDrag: () => void;
};

/*
 * 왜 뒤집힌(inverted) 목록인가 — 설치된 FlashList 2.3 · keyboard-controller 1.22.7 소스를 읽고 정했다.
 *
 * 1. FlashList 2 는 아직 그리지 않은 줄의 높이를 평균으로 추정하고, 실제로 재면 그 뒤 줄들의 y 를 다시 계산한다.
 *    뒤집지 않으면 최신 메시지의 y 가 「위쪽 모든 줄 높이의 합」이라서, 키보드가 닫히며 위쪽에 새 줄이 그려지는 순간
 *    보이는 내용의 y 가 바뀌고 FlashList 가 스크롤 위치를 고쳐야 한다(한 프레임 점프가 생길 수 있는 자리).
 *    뒤집으면 최신 메시지가 y = 0 에 고정되고, 새로 재는 옛 줄은 더 먼 쪽 y 만 바꾼다 → 키보드 움직임 중에 보정이 필요 없다.
 * 2. 라이브러리의 whenAtEnd(맨 끝일 때만 키보드가 내용을 민다) 판정이 뒤집힌 목록에서는 `스크롤 위치 ≤ 20` 뿐이라
 *    (helpers.isScrollAtEnd) 추정 높이로 만든 contentSize 에 기대지 않는다.
 *    단, 이 판정은 inset 을 보지 않는다: 키보드가 열려 있으면 실제 끝은 -inset 인데 스크롤 0 근처(약 300pt 올려 읽은
 *    위치)까지도 「맨 끝」으로 본다. 그래서 「최신 메시지로」 단추 · 보낸 뒤 이동은 라이브러리 판정(onEndVisible)을 쓰지
 *    않고 scroll/atEnd.ts 의 `스크롤 + inset ≤ 20` 으로 직접 판정한다. 키보드 이동 자체(whenAtEnd)는 라이브러리
 *    판정 그대로다 — 그 구간에서는 내용이 입력 바와 같이 움직일 뿐 읽던 줄이 화면 밖으로 나가지 않는다(README).
 * 3. FlashList 2 는 inverted 를 지원한다(바깥 뷰와 각 줄을 scaleY(-1)). 다만 그 값을 스크롤 뷰에는 넘기지 않으므로
 *    ChatScrollView 에서 KeyboardChatScrollView 에 inverted 를 직접 준다(라이브러리 가이드의 FlashList 예와 같은 구성).
 * 4. 시작 위치가 스크롤 0 이라 「처음부터 맨 아래」를 위한 초기 스크롤이 필요 없다.
 *
 * maintainVisibleContentPosition 은 끈다: 켜 두면 최신 메시지를 0번에 넣을 때 FlashList 가 「보던 줄을 제자리에」
 * 두려고 스크롤을 옮겨서(applyOffsetCorrection) 맨 끝에 있던 사람에게 새 메시지가 화면 밖으로 밀린다.
 * 뒤집힌 목록은 1번 이유로 그 보정 없이도 보이는 내용이 안정적이다.
 * (옛 메시지를 읽는 중에 새 메시지가 「들어올」 때 위치 지키기는 이 시험판 범위 밖 — README 참고.)
 */
const MVCP_OFF = { disabled: true } as const;

export const MessageList = memo(function MessageList({
  listRef,
  rows,
  t,
  locale,
  timeZone,
  baseHeight,
  measureMessageId,
  onScroll,
  onScrollBeginDrag,
}: Props) {
  const renderItem = useCallback<ListRenderItem<ChatRow>>(
    ({ item }) =>
      item.type === 'day' ? (
        <DaySeparatorRow row={item} locale={locale} timeZone={timeZone} />
      ) : (
        <MessageBubbleRow row={item} t={t} locale={locale} timeZone={timeZone} measureGreen={item.id === measureMessageId} />
      ),
    [t, locale, timeZone, measureMessageId],
  );

  // 뒤집힌 목록에서 paddingTop 은 화면 아래쪽(입력 바 자리), paddingBottom 은 가장 옛 메시지 위쪽이다.
  const contentContainerStyle = useMemo(() => ({ paddingTop: baseHeight, paddingBottom: 12 }), [baseHeight]);

  return (
    <FlashList
      ref={listRef}
      data={rows}
      inverted
      renderItem={renderItem}
      extraData={renderItem}
      keyExtractor={keyOf}
      getItemType={typeOf}
      renderScrollComponent={ChatScrollView}
      contentContainerStyle={contentContainerStyle}
      maintainVisibleContentPosition={MVCP_OFF}
      scrollsToTop={false}
      onScroll={onScroll}
      onScrollBeginDrag={onScrollBeginDrag}
      scrollEventThrottle={16}
      accessibilityLabel={t.conversationLabel}
    />
  );
});

const keyOf = (row: ChatRow) => row.id;
const typeOf = (row: ChatRow) => row.type;
