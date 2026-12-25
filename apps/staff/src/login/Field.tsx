// 로그인 입력칸 — 테두리에 걸린 이름표(웹 auth-white.css 의 `.field`). 포커스 · 오류에 따라 이름표 · 테두리 색이 함께 바뀐다.
import { useState, type ReactNode, type Ref } from 'react';
import { StyleSheet, View, type TextInputInstance, type TextInputProps } from 'react-native';

import { AppText, AppTextInput } from '../ui/AppText';
import { MAX_FONT_SCALE, ui } from '../ui/tokens';

type Props = Omit<TextInputProps, 'style'> & {
  label: string;
  bad?: boolean;
  /** 칸 오른쪽 안의 단추(비밀번호 보기). */
  trailing?: ReactNode;
  ref?: Ref<TextInputInstance>;
};

export function Field({ label, bad, trailing, ref, ...input }: Props) {
  const [focused, setFocused] = useState(false);
  return (
    <View>
      <View style={[styles.box, bad && styles.bad, focused && (bad ? styles.badFocused : styles.focused)]}>
        <AppTextInput
          {...input}
          ref={ref}
          accessibilityLabel={label}
          autoCapitalize="none"
          autoCorrect={false}
          maxFontSizeMultiplier={MAX_FONT_SCALE}
          onBlur={() => setFocused(false)}
          onFocus={() => setFocused(true)}
          placeholderTextColor="#9a97a6"
          spellCheck={false}
          style={[styles.input, trailing ? styles.withTrailing : null]}
        />
      </View>
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.notch}>
        <AppText style={[styles.label, focused && styles.labelFocused, bad && styles.labelBad]}>{label}</AppText>
      </View>
      {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // 테두리 · 포커스 고리는 바깥 상자에 — Android 는 입력칸의 그림자가 바뀌면 안쪽 여백을 기본값(4)으로 되돌려 글자가 왼쪽으로 튄다.
  box: { borderRadius: 12, borderWidth: 1, borderColor: ui.line, backgroundColor: ui.background },
  input: { minHeight: 50, paddingHorizontal: 16, paddingVertical: 12, fontSize: 16, color: ui.ink },
  withTrailing: { paddingRight: 52 },
  focused: { borderColor: ui.primary, boxShadow: `0 0 0 0.5px ${ui.primary}, 0 0 0 4px ${ui.ring}` },
  bad: { borderColor: ui.danger },
  badFocused: { boxShadow: `0 0 0 0.5px ${ui.danger}, 0 0 0 4px ${ui.dangerFill}` },
  // 이름표는 글자가 커져도 테두리 한가운데에 걸린다(웹: 위로 8, 줄 높이 16).
  notch: { position: 'absolute', top: -12, left: 11, height: 24, justifyContent: 'center' },
  label: { paddingHorizontal: 5, backgroundColor: ui.background, fontSize: 12, lineHeight: 16, fontWeight: '600', color: ui.muted },
  labelFocused: { color: ui.primary },
  labelBad: { color: ui.danger },
  trailing: { position: 'absolute', right: 4, top: 0, bottom: 0, justifyContent: 'center' },
});
