import { Modal, StyleSheet } from 'react-native';

import { useScrollTopLayer } from '../shell/scrollTopLayers';
import { AppText } from './AppText';
import { Button } from './Button';
import { Overlay } from './Overlay';
import { ui } from './tokens';

type Props = { open: boolean; title: string; body: string; closeLabel: string; onClose: () => void };

/** 알려 주기만 하는 가운데 창(단추 하나) — 웹 화면 안에서 열려도 탭 바 · 레일까지 화면 전체를 덮는다. */
export function NoticeDialog({ open, title, body, closeLabel, onClose }: Props) {
  useScrollTopLayer(open);
  return (
    <Modal transparent statusBarTranslucent navigationBarTranslucent visible={open} animationType="fade" onRequestClose={onClose}>
      <Overlay open={open} onClose={onClose} closeLabel={closeLabel} from="center" panelStyle={styles.card}>
        <AppText accessibilityRole="header" style={styles.title}>
          {title}
        </AppText>
        <AppText style={styles.body}>{body}</AppText>
        <Button label={closeLabel} onPress={onClose} />
      </Overlay>
    </Modal>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: ui.background, borderRadius: 24, padding: 24, width: '100%', maxWidth: 380, gap: 8 },
  title: { fontSize: 19, lineHeight: 26, fontWeight: '700', color: ui.ink },
  body: { fontSize: 15, lineHeight: 23, color: ui.muted, marginBottom: 12 },
});
