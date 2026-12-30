// 개발 빌드 전용 — 카메라가 없는 시뮬레이터에서 QR 글을 넣어 본다. 정식 묶음에는 들어가지 않는다(`npm run check:bundle` 이 표지 글자로 확인한다).
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, AppTextInput } from '../../../ui/AppText';
import { Press } from '../../../ui/Press';

const MARK = '[dev-scan]';

export function DevScan({ onScan }: { onScan: (data: string) => void }) {
  const [text, setText] = useState('');
  return (
    <View style={styles.row}>
      <AppTextInput testID="dev-scan-input" value={text} onChangeText={setText} placeholder={MARK} placeholderTextColor="#b4b1bf" autoCapitalize="none" autoCorrect={false} style={styles.input} />
      <Press testID="dev-scan-send" accessibilityRole="button" accessibilityLabel={MARK} onPress={() => onScan(text)} contentStyle={styles.send}>
        <AppText style={styles.text}>QR</AppText>
      </Press>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { zIndex: 2, width: 260, marginTop: 14, flexDirection: 'row', gap: 8 },
  input: { flex: 1, height: 40, borderRadius: 10, paddingHorizontal: 12, fontSize: 14, color: '#ffffff', backgroundColor: 'rgba(255,255,255,.12)' },
  send: { height: 40, paddingHorizontal: 14, borderRadius: 10, justifyContent: 'center', backgroundColor: 'rgba(255,255,255,.12)' },
  text: { fontSize: 14, color: '#ffffff' },
});
