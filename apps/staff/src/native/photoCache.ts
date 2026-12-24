// 손님 사진 캐시 — 기기 디스크에 남기지 않는다(메모리에만). 화면은 `PHOTO_CACHE` 로만 그린다.
import { Image } from 'expo-image';

/** 사진을 그릴 때 쓰는 캐시 방식 — 디스크에 쓰지 않는다. */
export const PHOTO_CACHE = 'memory' as const;

/**
 * 로그아웃 · 회사 바꾸기 · 401 · 403 — 받아 둔 사진을 메모리에서 버린다.
 * 디스크는 쓰지 않지만, 혹시 남은 것이 있어도 같이 지운다(실패해도 화면을 막지 않는다).
 */
export function forgetPhotos(): void {
  void Image.clearMemoryCache().catch(() => undefined);
  void Image.clearDiskCache().catch(() => undefined);
}
