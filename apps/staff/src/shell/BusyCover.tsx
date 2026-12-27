// 로그아웃 · 회사 바꾸는 동안 앱 틀을 덮는 막 — 확인 창은 누르면 바로 닫히므로, 끝날 때까지 다른 것을 못 누르게 한다.
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { ui } from '../ui/tokens';

export function BusyCover({ label }: { label: string }) {
  return (
    <View accessible accessibilityViewIsModal accessibilityRole="progressbar" accessibilityLabel={label} accessibilityLiveRegion="polite" style={styles.cover}>
      <ActivityIndicator size="large" color="#ffffff" />
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: ui.scrim },
});
