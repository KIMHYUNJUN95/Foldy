import { memo, type ComponentRef, type RefObject } from 'react';
import { Pressable, StyleSheet, TextInput, View, type LayoutChangeEvent } from 'react-native';

import type { Dictionary } from '../i18n/dictionary';
import { colors, composer, layout, MAX_FONT_SCALE, type ComposerMetrics } from '../theme';

import { AppText, useFontStyle } from '../../ui/AppText';

/** KeyboardGestureArea 의 textInputNativeID 와 같아야 끌어서 닫기가 이 입력칸에 연결된다. */
export const COMPOSER_INPUT_NATIVE_ID = 'pilot-composer-input';

type Props = {
  t: Dictionary;
  inputRef: RefObject<ComponentRef<typeof TextInput> | null>;
  draft: string;
  onChangeDraft: (text: string) => void;
  noteMode: boolean;
  onToggleNote: () => void;
  onSend: () => void;
  metrics: ComposerMetrics;
  bottomInset: number;
  onLayout: (event: LayoutChangeEvent) => void;
};

/**
 * 하나뿐인 입력 바. 항상 마운트되어 있고, 포커스 여부는 어떤 스타일 · 구조에도 쓰지 않는다
 * (그래서 여기에는 onFocus / onBlur / 포커스 상태가 아예 없다). 높이는 글 줄 수로만 바뀐다.
 */
export const Composer = memo(function Composer({
  t,
  inputRef,
  draft,
  onChangeDraft,
  noteMode,
  onToggleNote,
  onSend,
  metrics,
  bottomInset,
  onLayout,
}: Props) {
  const font = useFontStyle();
  const canSend = draft.trim().length > 0;

  return (
    <View onLayout={onLayout} style={[styles.bar, { paddingBottom: composer.padBottom + bottomInset }]}>
      <View style={styles.column}>
        <View style={styles.tools}>
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel={t.noteToggle}
            accessibilityState={{ checked: noteMode }}
            hitSlop={TOOL_HIT_SLOP}
            onPress={onToggleNote}
            style={({ pressed }) => [styles.tool, noteMode && styles.toolOn, pressed && styles.pressed]}
          >
            <AppText style={[styles.toolLabel, noteMode && styles.toolLabelOn]}>{t.noteToggle}</AppText>
          </Pressable>
        </View>

        <View style={styles.inputRow}>
          <TextInput
            ref={inputRef}
            nativeID={COMPOSER_INPUT_NATIVE_ID}
            multiline
            value={draft}
            onChangeText={onChangeDraft}
            placeholder={noteMode ? t.notePlaceholder : t.inputPlaceholder}
            placeholderTextColor={colors.muted}
            accessibilityLabel={t.inputLabel}
            maxFontSizeMultiplier={MAX_FONT_SCALE}
            style={[font, styles.input, { minHeight: metrics.inputMinHeight, maxHeight: metrics.inputMaxHeight }]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t.send}
            accessibilityState={{ disabled: !canSend }}
            disabled={!canSend}
            hitSlop={SEND_HIT_SLOP}
            onPress={onSend}
            style={({ pressed }) => [styles.send, !canSend && styles.sendDisabled, pressed && styles.sendPressed]}
          >
            <AppText allowFontScaling={false} style={[styles.sendGlyph, !canSend && styles.sendGlyphDisabled]}>
              ↑
            </AppText>
          </Pressable>
        </View>
      </View>
    </View>
  );
});

// 보이는 크기는 작게, 누르는 영역은 44pt.
const TOOL_HIT_SLOP = { top: 7, bottom: 7, left: 4, right: 4 };
const SEND_HIT_SLOP = { top: 3, bottom: 3, left: 3, right: 3 };

const styles = StyleSheet.create({
  bar: {
    backgroundColor: colors.background,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.separator,
    paddingTop: composer.padTop,
    paddingHorizontal: 12,
  },
  column: { width: '100%', maxWidth: layout.columnMaxWidth - 24, alignSelf: 'center', gap: composer.gap },
  tools: { height: composer.toolsHeight, flexDirection: 'row', alignItems: 'center' },
  tool: { height: 30, paddingHorizontal: 10, borderRadius: 10, justifyContent: 'center' },
  toolOn: { backgroundColor: colors.select },
  toolLabel: { fontSize: 13, color: colors.muted },
  toolLabelOn: { color: colors.ink, fontWeight: '600' },
  pressed: { opacity: 0.6 },
  inputRow: { justifyContent: 'flex-end' },
  // .gm-composer--phone .gm-field__input: 16px, 둥근 22, 12 / 56 / 12 / 16
  input: {
    backgroundColor: colors.fill,
    borderRadius: 22,
    paddingTop: composer.inputPadV,
    paddingBottom: composer.inputPadV,
    paddingLeft: 16,
    paddingRight: 56,
    fontSize: composer.inputFontSize,
    lineHeight: composer.inputLineHeight,
    color: colors.ink,
  },
  send: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    width: composer.sendSize,
    height: composer.sendSize,
    borderRadius: composer.sendSize / 2,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendDisabled: { backgroundColor: colors.disabledFill },
  sendPressed: { backgroundColor: colors.primaryPress },
  sendGlyph: { fontSize: 20, lineHeight: 24, fontWeight: '700', color: '#ffffff' },
  sendGlyphDisabled: { color: colors.disabledInk },
});
