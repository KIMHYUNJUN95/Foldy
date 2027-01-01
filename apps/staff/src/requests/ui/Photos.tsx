// 요청 사진 — 가로 줄(96×96)과 크게 보기. 주소는 스토어가 받아 온 것만 쓰고(기기에 저장 · 기록하지 않는다), 만료 · 실패하면 스토어에 다시 받으라고 알린다.
// 크게 보기는 확대 없는 얇은 판이다 — 옆으로 넘기고 닫기만.
import { Image } from 'expo-image';
import { StatusBar } from 'expo-status-bar';
import { X } from 'lucide-react-native';
import { useState } from 'react';
import { FlatList, Modal, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { fill } from '../../i18n/copy';
import { PHOTO_CACHE } from '../../native/photoCache';
import { AppText } from '../../ui/AppText';
import { Press } from '../../ui/Press';
import { req } from '../look';
import type { PhotoEntry } from '../store';

export type PhotoHands = {
  photos: Readonly<Record<string, PhotoEntry>>;
  /** 글자 — `open` · `alt` 는 `{n}` 자리에 사진 번호. */
  copy: { open: string; alt: string; close: string; failed: string };
  /** 그리다 실패했다(주소 만료 등) — 다시 받는다. */
  onFailed: (path: string) => void;
  onOpen: (paths: readonly string[], index: number) => void;
};

/** 사진 한 칸 — 주소를 아직 못 받았으면 빈 자리, 받지 못했으면 눌러 다시 받는다. */
export function Thumb({ paths, index, size, radius, hands, testID }: { paths: readonly string[]; index: number; size: number; radius: number; hands: PhotoHands; testID?: string }) {
  const path = paths[index];
  const entry = hands.photos[path];
  const box = { width: size, height: size, borderRadius: radius };
  if (entry && entry.url === null) {
    return (
      <Press testID={testID} onPress={() => hands.onFailed(path)} accessibilityRole="button" accessibilityLabel={hands.copy.failed} contentStyle={[styles.tile, box]}>
        <AppText style={styles.failed}>!</AppText>
      </Press>
    );
  }
  return (
    <Press testID={testID} onPress={() => hands.onOpen(paths, index)} accessibilityRole="imagebutton" accessibilityLabel={fill(hands.copy.open, { n: index + 1 })} contentStyle={[styles.tile, box]}>
      {entry?.url ? (
        <Image source={{ uri: entry.url }} accessibilityIgnoresInvertColors contentFit="cover" cachePolicy={PHOTO_CACHE} onError={() => hands.onFailed(path)} style={StyleSheet.absoluteFill} />
      ) : null}
    </Press>
  );
}

export function PhotoStrip({ paths, hands, testID }: { paths: readonly string[]; hands: PhotoHands; testID: string }) {
  if (paths.length === 0) return null;
  return (
    // 상태 줄 누르기는 목록만 받는다.
    <ScrollView testID={testID} horizontal scrollsToTop={false} showsHorizontalScrollIndicator={false} style={styles.strip} contentContainerStyle={styles.stripContent}>
      {paths.map((path, index) => (
        <Thumb key={path} paths={paths} index={index} size={96} radius={12} hands={hands} />
      ))}
    </ScrollView>
  );
}

export type Viewing = { paths: readonly string[]; index: number } | null;

export function PhotoViewer({ viewing, hands, onClose }: { viewing: Viewing; hands: Omit<PhotoHands, 'onOpen'>; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [page, setPage] = useState(0);
  const [seen, setSeen] = useState(viewing);
  if (seen !== viewing) {
    setSeen(viewing);
    setPage(viewing?.index ?? 0);
  }
  if (!viewing) return null;
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      {/* 어두운 바탕 — 시계 · 배터리가 묻히지 않게 밝은 글자로(메시지 사진 보기와 같다). */}
      <StatusBar style="light" />
      <View testID="requests-photo-viewer" style={styles.backdrop}>
        <FlatList
          // 화면이 돌면 쪽 폭이 바뀐다 — 새로 놓는다.
          key={width}
          data={viewing.paths as string[]}
          keyExtractor={(path) => path}
          horizontal
          pagingEnabled
          scrollsToTop={false}
          showsHorizontalScrollIndicator={false}
          initialScrollIndex={Math.min(page, viewing.paths.length - 1)}
          getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
          onMomentumScrollEnd={({ nativeEvent }) => setPage(Math.round(nativeEvent.contentOffset.x / width))}
          renderItem={({ item, index }) => {
            const entry = hands.photos[item];
            return (
              <View style={[styles.page, { width, height }]}>
                {entry?.url ? (
                  <Image
                    source={{ uri: entry.url }}
                    accessible
                    accessibilityLabel={fill(hands.copy.alt, { n: index + 1 })}
                    contentFit="contain"
                    cachePolicy={PHOTO_CACHE}
                    onError={() => hands.onFailed(item)}
                    style={{ width, height }}
                  />
                ) : entry ? (
                  <AppText style={styles.lost}>{hands.copy.failed}</AppText>
                ) : null}
              </View>
            );
          }}
        />
        {viewing.paths.length > 1 ? (
          <View pointerEvents="none" style={[styles.countBox, { top: insets.top + 17 }]}>
            <AppText style={styles.count}>{`${page + 1} / ${viewing.paths.length}`}</AppText>
          </View>
        ) : null}
        <Press testID="requests-photo-close" onPress={onClose} accessibilityRole="button" accessibilityLabel={hands.copy.close} style={[styles.close, { top: insets.top + 8, right: Math.max(8, insets.right) }]} contentStyle={styles.closeBox}>
          <X size={22} color="#ffffff" strokeWidth={2} />
        </Press>
      </View>
    </Modal>
  );
}

/** 흰 글자 · 아이콘 뒤의 바탕 — 새하얀 사진 위에서도 대비가 난다. */
const VEIL = 'rgba(10,9,14,0.6)';

const styles = StyleSheet.create({
  strip: { marginHorizontal: -20 },
  stripContent: { paddingHorizontal: 20, gap: 8 },
  tile: { backgroundColor: req.tile, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  failed: { fontSize: 15, lineHeight: 20, fontWeight: '600', color: req.doneInk },
  backdrop: { flex: 1, backgroundColor: req.scrim },
  page: { alignItems: 'center', justifyContent: 'center' },
  lost: { fontSize: 14, lineHeight: 20, color: '#ffffff', textAlign: 'center', paddingHorizontal: 24 },
  countBox: { position: 'absolute', alignSelf: 'center', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: VEIL },
  count: { fontSize: 13, lineHeight: 18, color: '#ffffff', fontVariant: ['tabular-nums'] },
  close: { position: 'absolute' },
  closeBox: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: VEIL },
});
