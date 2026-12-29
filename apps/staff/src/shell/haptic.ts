// 가벼운 진동 — 웹 공용 규칙(src/lib/haptics.ts)과 같은 때: 여닫기 · 고르기는 light, 서버가 거절하면 error.
// success 는 기록이 남는 일이 **서버 확인 뒤** 끝났을 때만 — 누른 순간이 아니다.
import * as Haptics from 'expo-haptics';

export function haptic(kind: 'light' | 'success' | 'error'): void {
  const run =
    kind === 'light'
      ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
      : Haptics.notificationAsync(kind === 'success' ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error);
  void run.catch(() => undefined);
}
