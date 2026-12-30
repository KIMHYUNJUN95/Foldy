// 카메라 · 위치 부품을 흐름에 잇는 곳 — `expo-camera` · `expo-location` 의 함수를 부르는 파일은 이것뿐이다(그리는 카메라 부품은 `ui/Scanner.tsx`).
// 앞에 떠 있을 때의 위치만 묻고 받는다. 백그라운드 위치 함수는 쓰지 않는다(시험이 지킨다).
import { Camera } from 'expo-camera';
import * as Location from 'expo-location';
import { Platform } from 'react-native';

import { createLocator, GPS_GOOD_METERS, GPS_MAX_AGE_MS, type LocationPort, type Reading } from './gps';
import type { CameraPermission } from './flow';

export async function cameraPermission(ask: boolean): Promise<CameraPermission> {
  const now = await Camera.getCameraPermissionsAsync();
  return now.granted || !ask || !now.canAskAgain ? now : Camera.requestCameraPermissionsAsync();
}

const readingOf = ({ coords, timestamp }: Location.LocationObject): Reading => ({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy, timestamp });

/** 움직이지 않아도 더 정확한 값이 오도록 거리 조건을 없앤다. */
const LIVE = { accuracy: Location.Accuracy.High, distanceInterval: 0, timeInterval: 500, mayShowUserSettingsDialog: false };

const port: LocationPort = {
  servicesOn: Location.hasServicesEnabledAsync,
  async permission(ask) {
    const now = await Location.getForegroundPermissionsAsync();
    const { granted, canAskAgain, ios, android } = now.granted || !ask || !now.canAskAgain ? now : await Location.requestForegroundPermissionsAsync();
    return { granted, canAskAgain, coarse: ios?.accuracy === 'reduced' || android?.accuracy === 'coarse' };
  },
  last: async () => {
    const known = await Location.getLastKnownPositionAsync({ maxAge: GPS_MAX_AGE_MS, requiredAccuracy: GPS_GOOD_METERS });
    return known ? readingOf(known) : null;
  },
  // Android 는 `maxUpdateAge` = `timeInterval`(0.5초)로 물어 그보다 오래된 값을 주지 않는다(LocationHelpers.kt `prepareCurrentLocationRequest`).
  // iOS 는 `requestLocation` 이 준 값과 시각을 그대로 넘긴다(LocationRequester.swift) — 들고 있던 값일 수 있어 시각을 견준다.
  current: async () => ({ reading: readingOf(await Location.getCurrentPositionAsync(LIVE)), fresh: Platform.OS === 'android' }),
  watch(onReading, onError) {
    let stopped = false;
    let subscription: Location.LocationSubscription | null = null;
    Location.watchPositionAsync(LIVE, (location) => !stopped && onReading(readingOf(location)), () => !stopped && onError()).then(
      (started) => {
        if (stopped) started.remove();
        else subscription = started;
      },
      () => !stopped && onError(),
    );
    return () => {
      stopped = true;
      subscription?.remove();
      subscription = null;
    };
  },
};

export const locate = createLocator({
  port,
  wall: Date.now,
  mono: () => performance.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
});
