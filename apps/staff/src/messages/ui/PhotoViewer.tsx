// 사진 크게 보기 — 화면 전체, 옆으로 넘기기. 두 손가락 · 두 번 두드려 확대, 아래로 밀어 닫기. 셈은 core/photoZoom.ts.
// 넘기기는 OS 의 쪽 넘김(FlatList) 그대로다. 확대한 동안과 두 손가락이 닿은 동안만 멈춰 손짓이 섞이지 않게 한다.
import { Image } from 'expo-image';
import { StatusBar } from 'expo-status-bar';
import { X } from 'lucide-react-native';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FlatList, Modal, StyleSheet, useWindowDimensions, View, type GestureResponderEvent } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withDecay, withTiming, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import type { AppGuestMessageImage } from '../../core/contract';
import {
  canPage,
  dragged,
  newPaging,
  pageZoomed,
  pagingAt,
  panLimit,
  pinched,
  pullCloses,
  restingPage,
  settled,
  sharpSource,
  tapZoom,
  type Size,
  type Zoom,
} from '../../core/photoZoom';
import { fill, type GuestCopy } from '../../i18n/copy';
import { PHOTO_CACHE } from '../../native/photoCache';
import { useScrollTopLayer } from '../../shell/scrollTopLayers';
import { AppText } from '../../ui/AppText';
import { Press } from '../../ui/Press';
import { photoSource } from '../rows';

import { photoKey, usePhoto, type AskRetry } from './MessageBody';

const SETTLE = { duration: 220 } as const;

type Shared = { copy: GuestCopy; mediaEpoch: number; onImageFailed: AskRetry; onClose: () => void };

type Props = Shared & {
  /** 볼 수 있는 사진만(채널에서만 보이는 사진은 뺀 것). */
  images: readonly AppGuestMessageImage[];
  /** 처음 보여 줄 자리. */
  at: number;
};

/** 열 때마다 새로 만든다(닫혀 있으면 그리지 않는다). */
export function PhotoViewer({ images, at, copy, mediaEpoch, onImageFailed, onClose }: Props) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [settledPage, setPage] = useState(at);
  const page = Math.min(settledPage, images.length - 1);
  // 화면이 돌면 쪽을 새로 그려 확대가 풀린다.
  const [kept, setLock] = useState(() => newPaging(width));
  const lock = pagingAt(kept, width);
  if (lock !== kept) setLock(lock);
  const zoomChanged = useCallback((turn: number, index: number, on: boolean) => setLock((at) => pageZoomed(at, turn, index, on)), []);
  const paging = useRef(false);
  /** 아래로 민 거리. */
  const pull = useSharedValue(0);
  useScrollTopLayer(true);
  useEffect(() => {
    pull.set(0);
    paging.current = false;
  }, [pull, lock.turn]);

  const fingers = ({ nativeEvent }: GestureResponderEvent) => {
    // 넘기던 중이면 멈추지 않는다 — 쪽 사이에 걸린 채 남는다.
    if (nativeEvent.touches.length >= 2 && !paging.current) setLock((at) => ({ ...at, pinching: true }));
    else if (nativeEvent.touches.length === 0) setLock((at) => ({ ...at, pinching: false }));
  };
  const shade = useAnimatedStyle(() => ({ opacity: Math.max(0.35, 1 - Math.max(0, pull.get()) / 420) }));

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      {/* 어두운 바탕 위라 상태 줄 글자를 밝게 — 닫혀 이 화면이 사라지면 OS 가 앱 뿌리의 어두운 글자로 돌아간다. */}
      <StatusBar style="light" />
      {/* Android 의 Modal 은 따로 뜨는 창이라 손짓의 뿌리를 안에 하나 더 둔다(없으면 손짓이 오지 않는다). */}
      <GestureHandlerRootView style={styles.fill}>
        <View style={styles.fill} accessibilityViewIsModal onAccessibilityEscape={onClose} onTouchStart={fingers} onTouchEnd={fingers} onTouchCancel={fingers}>
          <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, shade]} />
          <FlatList
            // 화면이 돌면 쪽 너비가 바뀐다 — 새로 그려 자리를 맞춘다.
            key={lock.turn}
            data={images}
            keyExtractor={photoKey}
            horizontal
            scrollsToTop={false}
            pagingEnabled
            scrollEnabled={canPage(lock)}
            initialScrollIndex={page}
            initialNumToRender={1}
            windowSize={3}
            getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
            showsHorizontalScrollIndicator={false}
            onScrollBeginDrag={() => (paging.current = true)}
            onScrollEndDrag={({ nativeEvent }) => {
              // 쪽에 딱 맞춰 놓으면 이어 구르는 신호가 오지 않는다 — 쪽 번호도 여기서 정한다.
              const rest = restingPage(nativeEvent.contentOffset.x, width);
              if (rest === null) return;
              paging.current = false;
              setPage(rest);
            }}
            onMomentumScrollEnd={(event) => {
              paging.current = false;
              setPage(Math.round(event.nativeEvent.contentOffset.x / width));
            }}
            renderItem={({ item, index }) => (
              <ViewerPage
                image={item}
                index={index}
                current={index === page}
                width={width}
                height={height}
                pull={pull}
                copy={copy}
                mediaEpoch={mediaEpoch}
                onImageFailed={onImageFailed}
                turn={lock.turn}
                onZoomed={zoomChanged}
                onClose={onClose}
              />
            )}
          />
          {images.length > 1 ? (
            <View pointerEvents="none" style={[styles.countBox, { top: insets.top + 17 }]}>
              <AppText style={styles.count}>{`${page + 1} / ${images.length}`}</AppText>
            </View>
          ) : null}
          <Press
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel={copy.photoClose}
            style={[styles.close, { top: insets.top + 8, right: Math.max(8, insets.right) }]}
            contentStyle={styles.closeBox}
          >
            <X size={22} color="#ffffff" strokeWidth={2} />
          </Press>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

type PageProps = Shared & Size & { image: AppGuestMessageImage; index: number; current: boolean; pull: SharedValue<number>; turn: number; onZoomed: (turn: number, index: number, on: boolean) => void };

function ViewerPage({ image, index, current, width, height, pull, copy, mediaEpoch, onImageFailed, turn, onZoomed, onClose }: PageProps) {
  const { photo, failed } = usePhoto(image, mediaEpoch, onImageFailed);
  const uri = photoSource(image, photo, 'full');
  const [size, setSize] = useState<Size | null>(null);
  const [zoomed, setZoomed] = useState(false);
  /** 한 번이라도 확대했다 — 이때부터 화면 크기로 줄이지 않은 사진을 위에 겹친다(그 전에는 메모리를 아낀다). */
  const [sharp, setSharp] = useState(false);
  // 다른 쪽으로 다 넘어간 뒤에 선명한 사진을 놓는다 — 이미 안 보이고, 밑의 사진은 남아 있어 돌아와도 깜빡이지 않는다.
  if (sharp && !current) setSharp(false);
  /** 선명한 사진을 못 읽은 주소. 보이던 사진은 그대로 있으므로 사진이 실패했다고 알리지 않는다. */
  const [lost, setLost] = useState<string | null>(null);
  const sharpUri = sharpSource(uri, sharp, lost);
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const canZoom = !!uri;
  const zoomable = useRef(canZoom);
  useLayoutEffect(() => {
    zoomable.current = canZoom;
  }, [canZoom]);

  const tellZoomed = (asked: boolean) => {
    // 사진이 없어진 뒤에 늦게 온 「확대했다」는 버린다.
    const on = asked && zoomable.current;
    setZoomed(on);
    if (on) setSharp(true);
    onZoomed(turn, index, on);
  };
  // 그릴 사진이 없어지면(다시 읽기 실패 · 쪽이 사라짐) 확대를 처음으로 — 남아 있으면 넘기기와 밀어 닫기가 막힌다.
  useEffect(() => {
    if (!canZoom) return;
    return () => {
      scale.set(1);
      x.set(0);
      y.set(0);
      setZoomed(false);
      onZoomed(turn, index, false);
    };
  }, [canZoom, turn, index, onZoomed, scale, x, y]);
  const now = (): Zoom => {
    'worklet';
    return { scale: scale.get(), x: x.get(), y: y.get() };
  };
  const glide = (to: Zoom) => {
    'worklet';
    scale.set(withTiming(to.scale, SETTLE));
    x.set(withTiming(to.x, SETTLE));
    y.set(withTiming(to.y, SETTLE));
    scheduleOnRN(tellZoomed, to.scale > 1);
  };

  const pinch = usePinchGesture({
    enabled: canZoom,
    onUpdate: (event) => {
      'worklet';
      const next = pinched(now(), event.scaleChange, event.focalX - width / 2, event.focalY - height / 2);
      scale.set(next.scale);
      x.set(next.x);
      y.set(next.y);
    },
    onDeactivate: () => {
      'worklet';
      glide(settled(now(), { width, height }, size));
    },
  });
  const twice = useTapGesture({
    enabled: canZoom,
    numberOfTaps: 2,
    // 기본 0.2초는 짧아 iPhone 에서 놓친다. 한 번 두드리기에 걸린 일은 없어 기다리게 하는 것도 없다.
    maxDelay: 300,
    onActivate: (event) => {
      'worklet';
      glide(tapZoom(now(), event.x - width / 2, event.y - height / 2, { width, height }, size));
    },
  });
  /** 확대한 사진을 옮긴다. */
  const move = usePanGesture({
    enabled: zoomed,
    averageTouches: true,
    onUpdate: (event) => {
      'worklet';
      const limit = panLimit({ width, height }, size, scale.get());
      x.set(dragged(x.get(), event.changeX, limit.x));
      y.set(dragged(y.get(), event.changeY, limit.y));
    },
    onDeactivate: (event) => {
      'worklet';
      const at = now();
      const to = settled(at, { width, height }, size);
      // 두 손가락 확대가 함께 끝나는 중이면 자리는 그쪽이 맞춘다.
      if (to.scale !== at.scale) return;
      const limit = panLimit({ width, height }, size, at.scale);
      x.set(to.x === at.x ? withDecay({ velocity: event.velocityX, clamp: [-limit.x, limit.x] }) : withTiming(to.x, SETTLE));
      y.set(to.y === at.y ? withDecay({ velocity: event.velocityY, clamp: [-limit.y, limit.y] }) : withTiming(to.y, SETTLE));
    },
  });
  /** 확대하지 않은 사진을 아래로 밀어 닫는다. 옆으로 가면 놓아주어 쪽 넘김이 받는다. */
  const dismiss = usePanGesture({
    enabled: !zoomed,
    maxPointers: 1,
    activeOffsetY: 12,
    failOffsetY: -12,
    failOffsetX: [-12, 12],
    onUpdate: (event) => {
      'worklet';
      pull.set(Math.max(0, event.translationY));
    },
    onDeactivate: (event) => {
      'worklet';
      // 닫히면 그 자리에서 창이 옅어진다.
      if (!event.canceled && pullCloses(event.translationY, event.velocityY)) scheduleOnRN(onClose);
      else pull.set(withTiming(0, SETTLE));
    },
  });
  const gesture = useSimultaneousGestures(pinch, twice, move, dismiss);

  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }, { translateY: y.get() + pull.get() }, { scale: scale.get() * (1 - Math.min(0.2, pull.get() / 1600)) }],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false} style={[styles.page, { width, height }]}>
        <Animated.View style={[styles.page, { width, height }, style]}>
          {uri ? (
            <Image
              source={{ uri }}
              accessible
              accessibilityLabel={fill(copy.photoAlt, { n: index + 1 })}
              contentFit="contain"
              cachePolicy={PHOTO_CACHE}
              onLoad={({ source }) => setSize({ width: source.width, height: source.height })}
              onError={failed}
              style={{ width, height }}
            />
          ) : photo.stage === 'waiting' ? null : (
            <AppText style={styles.failed}>{copy.photoLoadFailed}</AppText>
          )}
          {sharpUri ? (
            <Image
              source={{ uri: sharpUri }}
              accessible={false}
              allowDownscaling={false}
              contentFit="contain"
              cachePolicy={PHOTO_CACHE}
              onError={() => setLost(sharpUri)}
              style={StyleSheet.absoluteFill}
            />
          ) : null}
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

/** 흰 글자 · 아이콘 뒤의 바탕 — 새하얀 사진 위에서도 대비 5:1 이 넘는다. */
const VEIL = 'rgba(10,9,14,0.6)';

const styles = StyleSheet.create({
  fill: { flex: 1 },
  backdrop: { backgroundColor: 'rgba(10,9,14,0.96)' },
  page: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  failed: { fontSize: 14, lineHeight: 20, color: '#ffffff', textAlign: 'center', paddingHorizontal: 24 },
  countBox: { position: 'absolute', alignSelf: 'center', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: VEIL },
  count: { fontSize: 13, lineHeight: 18, color: '#ffffff', fontVariant: ['tabular-nums'] },
  close: { position: 'absolute' },
  closeBox: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: VEIL },
});
