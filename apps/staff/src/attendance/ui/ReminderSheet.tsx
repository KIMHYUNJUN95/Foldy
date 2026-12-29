// 「아직 근무 중인가요」 — 퇴근 알림을 받고도 퇴근하지 않은 근무(웹 attendance-home.tsx `ReminderPrompt`). 저장된 것을 확인한 뒤에만 닫는다.
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { fill, type AttendanceCopy } from '../../i18n/copy';
import { Notice } from '../../messages/ui/common';
import { AppText } from '../../ui/AppText';
import { NativeSheet } from '../../ui/NativeSheet';
import { REMINDER, look } from '../look';
import type { ReminderAnswer, ReminderPrompt } from '../store';
import { ActionButton, Icon } from './parts';

export function ReminderSheet({ t, prompt, onAnswer, onClose }: { t: AttendanceCopy; prompt: ReminderPrompt | null; onAnswer: (answer: ReminderAnswer) => void; onClose: () => void }) {
  // 내려가는 동안 글이 사라지지 않게 마지막 내용을 잡아 둔다(시각 글자뿐).
  const [last, setLast] = useState(prompt);
  if (prompt && prompt !== last) setLast(prompt);
  const shown = prompt ?? last;
  const sending = prompt?.sending ?? null;
  return (
    <NativeSheet open={prompt !== null} onClose={onClose} locked={sending !== null}>
      <View style={styles.body}>
        <View style={styles.icon}>
          <Icon name="warn" color={REMINDER.ink} size={28} />
        </View>
        <AppText accessibilityRole="header" style={styles.title}>
          {t.reminderTitle}
        </AppText>
        <AppText style={styles.text}>{fill(t.reminderBody, { time: shown?.timeLabel ?? '' })}</AppText>
        {prompt?.failed ? (
          <Notice text={t.actionNetworkError}>
            <AppText style={styles.failed}>{t.actionNetworkError}</AppText>
          </Notice>
        ) : null}
        <View style={styles.buttons}>
          <ActionButton kind="main" label={t.ringWorking} disabled={sending !== null} busy={sending === 'still_working'} onPress={() => onAnswer('still_working')} />
          <ActionButton kind="soft" icon="edit" label={t.reminderLeft} disabled={sending !== null} busy={sending === 'left_work'} onPress={() => onAnswer('left_work')} />
        </View>
      </View>
    </NativeSheet>
  );
}

const styles = StyleSheet.create({
  body: { alignItems: 'center', paddingTop: 12, paddingBottom: 4 },
  icon: { width: 56, height: 56, borderRadius: 18, marginBottom: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: REMINDER.fill },
  title: { fontSize: 19, lineHeight: 26, fontWeight: '600', letterSpacing: -0.38, color: look.ink, textAlign: 'center' },
  text: { marginTop: 8, maxWidth: 300, fontSize: 13.5, lineHeight: 21, color: look.muted, textAlign: 'center' },
  failed: { marginTop: 12, fontSize: 13, fontWeight: '600', color: REMINDER.fail, textAlign: 'center' },
  buttons: { alignSelf: 'stretch', marginTop: 20, gap: 10 },
});
