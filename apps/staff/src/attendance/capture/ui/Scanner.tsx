// 카메라 — QR 만 읽는다. 이 부품이 붙어 있는 동안만 카메라가 켜진다(언제 붙일지는 `flow.ts` 의 `cameraOn`).
import { CameraView } from 'expo-camera';
import { useEffect, useRef } from 'react';
import { Platform, StyleSheet } from 'react-native';

/** 이 안에 준비됐다는 신호도 오류도 없으면 카메라가 안 되는 것으로 본다. */
const READY_LIMIT_MS = 8_000;

export function Scanner({ onScan, onFail }: { onScan: (data: string) => void; onFail: () => void }) {
  const view = useRef<CameraView>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  const tell = useRef({ onScan, onFail });
  useEffect(() => {
    tell.current = { onScan, onFail };
  });
  useEffect(() => {
    alive.current = true;
    timer.current = setTimeout(() => tell.current.onFail(), READY_LIMIT_MS);
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const ready = async () => {
    if (timer.current) clearTimeout(timer.current);
    // iOS 는 카메라가 없어도(시뮬레이터 · 고장) 준비됐다고만 알린다 — 렌즈가 하나도 없으면 없는 것이다.
    if (Platform.OS !== 'ios') return;
    const lenses = await view.current?.getAvailableLensesAsync().catch(() => null);
    if (alive.current && lenses?.length === 0) tell.current.onFail();
  };

  return (
    <CameraView
      ref={view}
      style={styles.camera}
      facing="back"
      barcodeScannerSettings={QR_ONLY}
      onBarcodeScanned={({ data }) => tell.current.onScan(data)}
      onCameraReady={() => void ready()}
      onMountError={() => tell.current.onFail()}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    />
  );
}

const QR_ONLY = { barcodeTypes: ['qr' as const] };
const styles = StyleSheet.create({ camera: { ...StyleSheet.absoluteFill, opacity: 0.9 } });
