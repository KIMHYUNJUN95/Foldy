// 메시지 본문 — 글 · 링크 · 사진 칸. HTML 을 그대로 그리지 않고 조각(`body.ts`)을 네이티브 요소로 그린다.
import { memo, useMemo, useState } from 'react';
import { StyleSheet, View, type StyleProp, type TextStyle } from 'react-native';

import { Image } from 'expo-image';

import type { AppGuestMessageImage } from '../../core/contract';
import { useOpenOutside } from '../../native/openOutside';
import { PHOTO_CACHE } from '../../native/photoCache';
import { fill, type GuestCopy } from '../../i18n/copy';
import { AppText } from '../../ui/AppText';
import { Press } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import { parseMessageBody, type MessageSegment } from '../body';
import { initialPhoto, photoAfterEpoch, photoAfterError, photoSource, type PhotoState } from '../rows';

import { gm } from './common';

export type AskRetry = (sourceUrl: string) => 'retrying' | 'gave-up';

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
  const openOutside = useOpenOutside();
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
                <AppText key={i} accessibilityRole="link" onPress={() => openOutside(part.href, 'message')} style={styles.link}>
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
export const photoKey = (image: AppGuestMessageImage, index: number) => `${index}:${image.sourceUrl}`;

export function usePhoto(image: AppGuestMessageImage, mediaEpoch: number, onImageFailed: AskRetry) {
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
  const openOutside = useOpenOutside();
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
          <AppText accessibilityRole="link" onPress={() => openOutside(image.fallback as string, 'message')} style={[styles.tileMsg, styles.link]}>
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
});
