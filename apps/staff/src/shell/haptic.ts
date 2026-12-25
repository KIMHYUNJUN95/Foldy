// 가벼운 진동 — 웹 공용 규칙(src/lib/haptics.ts)과 같은 때: 여닫기 · 고르기는 light, 서버가 거절하면 error.
import * as Haptics from 'expo-haptics';

export function haptic(kind: 'light' | 'error'): void {
  const run =
    kind === 'light'
      ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
      : Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  void run.catch(() => undefined);
}
