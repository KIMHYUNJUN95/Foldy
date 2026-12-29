// 건물 지도의 여러 자리가 같이 쓰는 조각 — 실시간 표시 · 가동률 · 화살표가 붙은 링크.
import { ChevronRight } from 'lucide-react-native';
import { StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';

import { AppText } from '../../../ui/AppText';
import { Press } from '../../../ui/Press';
import { TOUCH } from '../../ui/parts';
import { map } from '../palette';

export function Live({ text }: { text: string }) {
  return (
    <View style={styles.live}>
      <View style={styles.halo}>
        <View style={styles.dot} />
      </View>
      <AppText style={styles.liveText}>{text}</AppText>
    </View>
  );
}

/** 이름과 값 — 화면 읽기에는 한 마디다. */
export function Figure({ name, value, style, nameStyle, valueStyle }: { name: string; value: string; style?: StyleProp<ViewStyle>; nameStyle: StyleProp<TextStyle>; valueStyle: StyleProp<TextStyle> }) {
  return (
    <View accessible accessibilityLabel={`${name} ${value}`} style={[styles.figure, style]}>
      <AppText style={[styles.figureName, nameStyle]}>{name}</AppText>
      <AppText style={[styles.figureValue, valueStyle]}>{value}</AppText>
    </View>
  );
}

export function TextLink({ text, size = 13, onPress }: { text: string; size?: number; onPress: () => void }) {
  return (
    <Press accessibilityRole="link" accessibilityLabel={text} onPress={onPress} style={styles.linkBox} contentStyle={styles.link}>
      <AppText style={[styles.linkText, { fontSize: size, lineHeight: Math.round(size * 1.5) }]}>{text}</AppText>
      <ChevronRight color={map.link} size={size + 1} />
    </Press>
  );
}

const styles = StyleSheet.create({
  live: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  // 옅은 테 3 을 자리에 넣고 왼쪽 선은 점에 맞춘다(웹은 그림자라 자리를 차지하지 않는다).
  halo: { width: 13, height: 13, marginLeft: -3, borderRadius: 6.5, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(43, 182, 115, 0.18)' },
  dot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: map.liveDot },
  liveText: { fontSize: 12, lineHeight: 18, fontWeight: '600', color: map.live },
  figure: { flexDirection: 'row', alignItems: 'baseline' },
  figureName: { flexShrink: 1 },
  figureValue: { fontWeight: '700', fontVariant: ['tabular-nums'] },
  linkBox: { alignSelf: 'flex-start' },
  link: { minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: 2 },
  linkText: { flexShrink: 1, fontWeight: '600', color: map.link },
});
