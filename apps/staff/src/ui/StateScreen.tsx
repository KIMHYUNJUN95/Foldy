// 안내 화면 하나 — 막힘 · 점검 · 연결 실패 · 업데이트 · 설정 빠짐이 같은 모양을 쓴다(웹의 로그인 막힘 화면과 같은 배치).
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useScreenScrollsToTop } from '../shell/scrollTopLayers';
import { AppText } from './AppText';
import { FoldyMark } from './FoldyMark';
import { metrics, ui } from './tokens';

type Props = {
  eyebrow?: string;
  title: string;
  body?: string;
  note?: string;
  children?: ReactNode;
};

export function StateScreen({ eyebrow, title, body, note, children }: Props) {
  const scrollsToTop = useScreenScrollsToTop();
  return (
    <SafeAreaView style={styles.root}>
      <ScrollView scrollsToTop={scrollsToTop} contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.column}>
          <FoldyMark size={44} />
          {eyebrow ? <AppText style={styles.eyebrow}>{eyebrow}</AppText> : null}
          <AppText accessibilityRole="header" style={styles.title}>
            {title}
          </AppText>
          {body ? <AppText style={styles.body}>{body}</AppText> : null}
          {note ? <AppText style={styles.note}>{note}</AppText> : null}
          {children ? <View style={styles.actions}>{children}</View> : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  column: { width: '100%', maxWidth: metrics.loginMaxWidth, alignSelf: 'center' },
  eyebrow: { marginTop: 24, fontSize: 13, fontWeight: '700', color: ui.active },
  title: { marginTop: 8, fontSize: 26, lineHeight: 34, fontWeight: '700', color: ui.ink },
  body: { marginTop: 10, fontSize: 15, lineHeight: 23, color: ui.muted },
  note: { marginTop: 10, fontSize: 13, lineHeight: 20, color: ui.muted },
  actions: { marginTop: 28, gap: 10 },
});

export function LoadingScreen({ label }: { label: string }) {
  return (
    <View style={loading.root} accessible accessibilityRole="progressbar" accessibilityLabel={label}>
      <FoldyMark size={56} />
    </View>
  );
}

const loading = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background, alignItems: 'center', justifyContent: 'center' },
});
