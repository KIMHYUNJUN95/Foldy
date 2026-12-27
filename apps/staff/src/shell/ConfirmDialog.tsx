import { StyleSheet, View } from 'react-native';

import { AppText } from '../ui/AppText';
import { Button } from '../ui/Button';
import { Overlay } from '../ui/Overlay';
import { ui } from '../ui/tokens';
import { useScrollTopLayer } from './scrollTopLayers';

type Props = {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  closeLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/** 가운데 확인 창(로그아웃). 웹의 확인 창과 같은 문구 · 같은 순서(취소 → 확인). */
export function ConfirmDialog({ open, title, body, confirmLabel, cancelLabel, closeLabel, busy, onConfirm, onCancel }: Props) {
  useScrollTopLayer(open);
  return (
    <Overlay open={open} onClose={busy ? () => undefined : onCancel} closeLabel={closeLabel} from="center" panelStyle={styles.card}>
      <AppText accessibilityRole="header" style={styles.title}>
        {title}
      </AppText>
      <AppText style={styles.body}>{body}</AppText>
      <View style={styles.actions}>
        <View style={styles.action}>
          <Button kind="quiet" label={cancelLabel} onPress={onCancel} disabled={busy} />
        </View>
        <View style={styles.action}>
          <Button label={confirmLabel} onPress={onConfirm} busy={busy} />
        </View>
      </View>
    </Overlay>
  );
}

const styles = StyleSheet.create({
  card: { width: '100%', maxWidth: 360, borderRadius: 24, backgroundColor: ui.background, padding: 24 },
  title: { fontSize: 19, lineHeight: 26, fontWeight: '700', color: ui.ink },
  body: { marginTop: 8, fontSize: 15, lineHeight: 23, color: ui.muted },
  actions: { marginTop: 20, flexDirection: 'row', gap: 10 },
  action: { flex: 1 },
});
