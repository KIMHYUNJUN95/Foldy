// 답장 사진의 기기 쪽 — 고르기 · 찍기 · 줄이기 · 올리기 · 임시 파일 지우기. 판정은 `messages/photos.ts`.
//
// - 줄일 때 언제나 JPEG 로 다시 그린다. 다시 그린 파일에는 위치 · 기기 같은 사진 속 정보(EXIF)가 없다. 원본은 올리지 않는다.
// - 고른 사진의 복사본 · 줄인 파일은 앱의 임시 폴더에만 있고, 다 쓰면 지운다. 사진 보관함에 저장하지 않는다.
//   줄인 파일은 이 앱이 만든 폴더(`reply-photos`) 한 곳에 모으고, 앱을 시작할 때 그 폴더만 비운다(앱이 죽어 남은 것).
// - 올림 표(token) · 경로 · 파일 주소는 로그에 찍지 않는다.
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import { GUEST_WRITE_LIMITS } from '../core/contract';
import { onAbort, resizeFor, type PhotoSource, type PreparedPhoto } from '../messages/photos';

const STEPS = [
  { maxDim: 2000, quality: 0.8 },
  // 3MB 를 넘으면 한 번 더 줄인다(웹의 `REPLY_PHOTO_SHRINK` 와 같은 값).
  { maxDim: 1200, quality: 0.6 },
] as const;

export type PickResult = { kind: 'picked'; sources: PhotoSource[] } | { kind: 'cancelled' } | { kind: 'denied' };

const sourcesOf = (result: ImagePicker.ImagePickerResult): PickResult =>
  result.canceled ? { kind: 'cancelled' } : { kind: 'picked', sources: result.assets.map((asset) => ({ uri: asset.uri, width: asset.width, height: asset.height })) };

/** 사진 보관함에서 고르기 — 시스템 고르기 화면이라 보관함 전체 권한을 묻지 않는다. */
export async function pickFromLibrary(limit: number): Promise<PickResult> {
  try {
    return sourcesOf(
      await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: limit > 1, selectionLimit: limit, orderedSelection: true, exif: false, quality: 1 }),
    );
  } catch {
    return { kind: 'denied' };
  }
}

export async function takePhoto(): Promise<PickResult> {
  try {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return { kind: 'denied' };
    return sourcesOf(await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], exif: false, quality: 1 }));
  } catch {
    return { kind: 'denied' };
  }
}

/** 줄인 사진을 모아 두는 폴더 — 이 앱이 만든 것만 들어간다. */
const tempDir = () => new Directory(Paths.cache, 'reply-photos');

/** 앱을 시작할 때 한 번 — 지난번에 남은 줄인 사진을 지운다. 다른 폴더는 건드리지 않는다. */
export function clearReplyPhotoTemp(): void {
  try {
    const dir = tempDir();
    if (dir.exists) dir.delete();
  } catch {
    // 못 지워도 그만 — 임시 폴더는 OS 가 비운다.
  }
}

/** 줄인 파일을 내 폴더로 옮긴다. 못 옮기면 있던 자리 그대로 쓴다. */
async function keep(uri: string): Promise<string> {
  try {
    const dir = tempDir();
    if (!dir.exists) dir.create({ intermediates: true });
    const file = new File(uri);
    await file.move(dir);
    return file.uri;
  } catch {
    return uri;
  }
}

/** 임시 파일 지우기 — 없거나 못 지워도 던지지 않는다. */
export function discardFile(uri: string): void {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // 임시 폴더는 OS 가 비운다.
  }
}

function sizeOf(uri: string): number {
  try {
    return new File(uri).size ?? 0;
  } catch {
    return 0;
  }
}

/** 줄이고 JPEG 로 다시 그린다. 원본(고르기 화면이 만든 복사본)은 끝나면 지운다. */
export async function preparePhoto(source: PhotoSource): Promise<PreparedPhoto> {
  try {
    let tooLarge = false;
    let width = source.width ?? 0;
    let height = source.height ?? 0;
    if (width <= 0 || height <= 0) {
      // 크기를 모르면 먼저 그대로 그려서 알아낸다 — 작은 사진을 한도 크기로 키우지 않게.
      const probe = await ImageManipulator.manipulate(source.uri).renderAsync();
      width = probe.width;
      height = probe.height;
    }
    for (const step of STEPS) {
      const context = ImageManipulator.manipulate(source.uri);
      const resize = resizeFor(width, height, step.maxDim);
      if (resize) context.resize(resize);
      const image = await context.renderAsync();
      const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: step.quality });
      const bytes = sizeOf(saved.uri);
      if (bytes > 0 && bytes <= GUEST_WRITE_LIMITS.photoMaxBytes) return { ok: true, uri: await keep(saved.uri), bytes, width: saved.width, height: saved.height };
      discardFile(saved.uri);
      if (bytes <= 0) return { ok: false, reason: 'unreadable' };
      tooLarge = true;
    }
    return { ok: false, reason: tooLarge ? 'too_large' : 'unreadable' };
  } catch {
    return { ok: false, reason: 'unreadable' };
  } finally {
    discardFile(source.uri);
  }
}

/** 서버가 준 서명 올림 자리로 바로 올린다(supabase-js `uploadToSignedUrl` 과 같은 요청). 진행은 실제 올린 바이트. */
export function uploadPhoto(
  config: { supabaseUrl: string; supabaseKey: string },
  slot: { bucket: string; path: string; token: string; mime: string },
  uri: string,
  onProgress: (progress: number) => void,
  signal: AbortSignal,
): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `${config.supabaseUrl}/storage/v1/object/upload/sign/${slot.bucket}/${slot.path}?token=${encodeURIComponent(slot.token)}`);
    xhr.setRequestHeader('apikey', config.supabaseKey);
    xhr.setRequestHeader('Authorization', `Bearer ${config.supabaseKey}`);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    // 끝나면(성공 · 실패 · 끊김) 신호에 건 리스너를 푼다 — 같은 신호를 여러 사진이 함께 쓴다.
    const unlink = onAbort(signal, () => xhr.abort());
    const settle = (ok: boolean) => {
      unlink();
      resolve(ok);
    };
    xhr.onload = () => settle(xhr.status >= 200 && xhr.status < 300);
    xhr.onerror = () => settle(false);
    xhr.onabort = () => settle(false);
    xhr.ontimeout = () => settle(false);
    xhr.timeout = 60_000;
    const body = new FormData();
    body.append('cacheControl', '3600');
    // RN 의 FormData 는 파일을 `{ uri, name, type }` 으로 받는다.
    body.append('', { uri, name: 'photo.jpg', type: slot.mime } as unknown as Blob);
    xhr.send(body);
  });
}
