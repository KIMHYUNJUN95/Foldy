// 메시지 본문 — 글 · 링크 · 사진 칸. HTML 을 그대로 그리지 않고 조각(`body.ts`)을 네이티브 요소로 그린다.
import { X } from 'lucide-react-native';
import { memo, useMemo, useState } from 'react';
import { FlatList, Linking, Modal, StyleSheet, useWindowDimensions, View, type StyleProp, type TextStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Image } from 'expo-image';

import type { AppGuestMessageImage } from '../../core/contract';
import { PHOTO_CACHE } from '../../native/photoCache';
import { fill, type GuestCopy } from '../../i18n/copy';
import { useScrollTopLayer } from '../../shell/scrollTopLayers';
import { AppText } from '../../ui/AppText';
import { Press } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import { parseMessageBody, type MessageSegment } from '../body';
import { initialPhoto, photoAfterEpoch, photoAfterError, photoSource, type PhotoState } from '../rows';

import { gm } from './common';

type AskRetry = (sourceUrl: string) => 'retrying' | 'gave-up';

type Block = { kind: 'text'; key: string; parts: Exclude<MessageSegment, { type: 'image' }>[] } | { kind: 'photos'; key: string; indexes: number[] };

function blocksOf(body: string): Block[] {
  const blocks: Block[] = [];
  parseMessageBody(body).forEach((segment, i) => {
    const last = blocks[blocks.length - 1];
    if (segment.type === 'image') {
      if (last?.kind === 'photos') last.indexes.push(segment.index);
      else blocks.push({ kind: 'photos', key: `p${i}`, indexes: [segment.index] });
    } else if (last?.kind === 'text') last.parts.push(segment);
    else blocks.push({ kind: 'text', key: `t${i}`, parts: [segment] });
  });
  return blocks;
}

/** 링크는 http(s) 만 연다(본문 조각이 이미 걸렀지만 한 번 더). 못 열어도 조용히 둔다. */
function openLink(href: string) {
  if (!/^https?:\/\//i.test(href)) return;
  Linking.openURL(href).catch(() => undefined);
}

type Props = {
  body: string;
  /** 번역문 — 있으면 글 자리에 이것을 보인다(사진 칸은 그대로). */
  textOverride?: string | null;
  images: readonly AppGuestMessageImage[];
  copy: GuestCopy;
  textStyle: StyleProp<TextStyle>;
  mediaEpoch: number;
  onImageFailed: AskRetry;
  /** 사진을 눌렀다 — 이 메시지의 몇 번째 사진인지. */
  onOpenPhoto: (index: number) => void;
};

export const MessageBody = memo(function MessageBody({ body, textOverride, images, copy, textStyle, mediaEpoch, onImageFailed, onOpenPhoto }: Props) {
  const blocks = useMemo(() => {
    const parsed = blocksOf(body);
    if (!textOverride) return parsed;
    // 번역문은 글 한 덩이 — 첫 글 자리에 두고 나머지 글은 뺀다.
    let placed = false;
    return parsed.flatMap((block): Block[] => {
      if (block.kind !== 'text') return [block];
      if (placed) return [];
      placed = true;
      return [{ kind: 'text', key: block.key, parts: [{ type: 'text', text: textOverride }] }];
    });
  }, [body, textOverride]);
  if (blocks.length === 0) return <AppText style={textStyle}>{copy.attachmentOnly}</AppText>;
  return (
    <View style={styles.body}>
      {blocks.map((block) =>
        block.kind === 'text' ? (
          <AppText key={block.key} selectable style={textStyle}>
            {block.parts.map((part, i) =>
              part.type === 'text' ? (
                part.text
              ) : (
                <AppText key={i} accessibilityRole="link" onPress={() => openLink(part.href)} style={styles.link}>
                  {part.label}
                  {/* 글과 실제 가는 곳이 다르면 호스트를 옅게 같이 — 가는 곳을 속이지 못하게. */}
                  {part.showHost ? <AppText style={styles.host}>{` (${part.host})`}</AppText> : null}
                </AppText>
              ),
            )}
          </AppText>
        ) : (
          <View key={block.key} style={[styles.photos, block.indexes.length > 1 && styles.photosMany]}>
            {block.indexes.map((index) => {
              const image = images[index];
              return (
                <View key={index} style={block.indexes.length > 1 ? styles.cellHalf : styles.cellFull}>
                  {image ? (
                    <PhotoTile
                      image={image}
                      n={index + 1}
                      copy={copy}
                      mediaEpoch={mediaEpoch}
                      onImageFailed={onImageFailed}
                      onOpen={() => onOpenPhoto(index)}
                    />
                  ) : (
                    <View style={styles.tileText}>
                      <AppText style={styles.tileMsg}>{copy.photoLoadFailed}</AppText>
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        ),
      )}
    </View>
  );
});

/** 사진 칸의 상태를 `rows.ts` 의 규칙대로 굴린다 — 못 불러오면 원래 주소 → 대화 한 번 다시 읽기 → 대체 모양. */
// 같은 사진 주소가 한 메시지에 두 번 올 수 있다 — 자리 번호를 붙여 겹치지 않게 한다.
const photoKey = (image: AppGuestMessageImage, index: number) => `${index}:${image.sourceUrl}`;

function usePhoto(image: AppGuestMessageImage, mediaEpoch: number, onImageFailed: AskRetry) {
  const [photo, setPhoto] = useState<PhotoState>(() => initialPhoto(mediaEpoch));
  const settled = photoAfterEpoch(photo, mediaEpoch);
  if (settled !== photo) setPhoto(settled);
  const failed = () => setPhoto((current) => photoAfterError(current, image, onImageFailed));
  return { photo: settled, failed };
}

type TileProps = {
  image: AppGuestMessageImage;
  n: number;
  copy: GuestCopy;
  mediaEpoch: number;
  onImageFailed: AskRetry;
  onOpen: () => void;
};

function PhotoTile({ image, n, copy, mediaEpoch, onImageFailed, onOpen }: TileProps) {
  const { photo, failed } = usePhoto(image, mediaEpoch, onImageFailed);
  const [loaded, setLoaded] = useState(false);
  const uri = photoSource(image, photo, 'thumb');

  if (image.unavailable) {
    return (
      <View style={styles.tileText}>
        <AppText style={styles.tileMsg}>{copy.photoUnavailable}</AppText>
      </View>
    );
  }
  if (!uri) {
    // 새 주소를 기다리는 동안은 빈 칸, 다 해 봤으면 웹과 같은 대체 모양.
    if (photo.stage === 'waiting') return <View style={styles.tile} />;
    return (
      <View style={styles.tileText}>
        <AppText style={styles.tileMsg}>{copy.photoLoadFailed}</AppText>
        {image.fallback ? (
          <AppText accessibilityRole="link" onPress={() => openLink(image.fallback as string)} style={[styles.tileMsg, styles.link]}>
            {copy.photoOpenOriginal}
          </AppText>
        ) : null}
      </View>
    );
  }
  return (
    <Press onPress={onOpen} accessibilityRole="imagebutton" accessibilityLabel={fill(copy.photoOpen, { n })} contentStyle={styles.tile}>
      <Image
        source={{ uri }}
        accessibilityIgnoresInvertColors
        contentFit="cover"
        cachePolicy={PHOTO_CACHE}
        onLoad={() => setLoaded(true)}
        onError={failed}
        style={[StyleSheet.absoluteFill, !loaded && styles.unloaded]}
      />
    </Press>
  );
}

type ViewerProps = {
  /** 볼 수 있는 사진만(채널에서만 보이는 사진은 뺀 것). */
  images: readonly AppGuestMessageImage[];
  /** 처음 보여 줄 자리. */
  at: number;
  copy: GuestCopy;
  mediaEpoch: number;
  onImageFailed: AskRetry;
  onClose: () => void;
};

/** 사진 크게 보기 — 화면 전체, 옆으로 넘기기. 열 때마다 새로 만든다(닫혀 있으면 그리지 않는다). */
export function PhotoViewer({ images, at, copy, mediaEpoch, onImageFailed, onClose }: ViewerProps) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [page, setPage] = useState(at);
  useScrollTopLayer(true);
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      <View style={styles.viewer} accessibilityViewIsModal>
        <FlatList
          // 화면이 돌면 쪽 너비가 바뀐다 — 새로 그려 자리를 맞춘다.
          key={width}
          data={images}
          keyExtractor={photoKey}
          horizontal
          scrollsToTop={false}
          pagingEnabled
          initialScrollIndex={Math.min(page, images.length - 1)}
          getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={(event) => setPage(Math.round(event.nativeEvent.contentOffset.x / width))}
          renderItem={({ item, index }) => (
            <ViewerPage image={item} n={index + 1} width={width} height={height} copy={copy} mediaEpoch={mediaEpoch} onImageFailed={onImageFailed} />
          )}
        />
        {images.length > 1 ? (
          <AppText style={[styles.count, { top: insets.top + 22 }]}>{`${Math.min(page, images.length - 1) + 1} / ${images.length}`}</AppText>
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
    </Modal>
  );
}

function ViewerPage({ image, n, width, height, copy, mediaEpoch, onImageFailed }: Omit<TileProps, 'onOpen'> & { width: number; height: number }) {
  const { photo, failed } = usePhoto(image, mediaEpoch, onImageFailed);
  const uri = photoSource(image, photo, 'full');
  return (
    <View style={[styles.page, { width, height }]}>
      {uri ? (
        <Image source={{ uri }} accessible accessibilityLabel={fill(copy.photoAlt, { n })} contentFit="contain" cachePolicy={PHOTO_CACHE} onError={failed} style={{ width, height }} />
      ) : photo.stage === 'waiting' ? null : (
        <AppText style={styles.viewerMsg}>{copy.photoLoadFailed}</AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 8 },
  link: { color: ui.active, textDecorationLine: 'underline' },
  host: { color: ui.muted, textDecorationLine: 'none' },
  photos: { width: 232, maxWidth: '100%' },
  photosMany: { width: 264, flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  cellFull: { width: '100%' },
  cellHalf: { width: '48.5%', flexGrow: 1 },
  tile: { width: '100%', aspectRatio: 4 / 3, borderRadius: 12, overflow: 'hidden', backgroundColor: gm.tile },
  tileText: { width: '100%', aspectRatio: 4 / 3, borderRadius: 12, backgroundColor: gm.tile, alignItems: 'center', justifyContent: 'center', padding: 10, gap: 4 },
  tileMsg: { fontSize: 12, lineHeight: 17, color: ui.muted, textAlign: 'center' },
  unloaded: { opacity: 0 },
  viewer: { flex: 1, backgroundColor: 'rgba(10,9,14,0.96)' },
  page: { alignItems: 'center', justifyContent: 'center' },
  viewerMsg: { fontSize: 14, lineHeight: 20, color: '#ffffff', textAlign: 'center', paddingHorizontal: 24 },
  count: { position: 'absolute', alignSelf: 'center', fontSize: 13, lineHeight: 18, color: '#ffffff', fontVariant: ['tabular-nums'] },
  close: { position: 'absolute' },
  closeBox: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.16)' },
});
