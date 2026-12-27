// 회사 바꾸기 — 폰 · 폴드는 아래 시트, 태블릿은 가운데 카드. 바꾸면 PC 화면도 같이 바뀐다는 안내를 먼저 보여 준다.
import { Check } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { AppMeSuccess } from '../core/contract';
import { AppText } from '../ui/AppText';
import { useSession } from '../session/SessionProvider';
import { Overlay } from '../ui/Overlay';
import { Press } from '../ui/Press';
import { metrics, ui } from '../ui/tokens';
import { useScrollTopLayer } from './scrollTopLayers';

type Props = { open: boolean; centred: boolean; me: AppMeSuccess; bottomInset: number; onClose: () => void };

export function OrgSwitchSheet({ open, centred, me, bottomInset, onClose }: Props) {
  const { t, switchOrganization, switching } = useSession();
  const scrollsToTop = useScrollTopLayer(open);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tierName = (tier: AppMeSuccess['user']['tier']) =>
    tier === 'admin' ? t.tierAdmin : tier === 'manager' ? t.tierManager : tier === 'staff' ? t.tierStaff : '';

  const choose = async (id: string) => {
    if (switching || busyId) return;
    setError(null);
    setBusyId(id);
    const result = await switchOrganization(id);
    // 성공하면 틀 전체가 새 회사로 다시 그려진다(이 시트도 사라진다).
    if (result === 'ok') return;
    setBusyId(null);
    setError(result === 'unavailable' ? t.switchUnavailable : t.switchFailed);
  };

  return (
    <Overlay
      open={open}
      onClose={busyId ? () => undefined : onClose}
      closeLabel={t.close}
      from={centred ? 'center' : 'bottom'}
      panelStyle={[styles.panel, centred ? styles.card : [styles.sheet, { paddingBottom: Math.max(20, bottomInset) }]]}
    >
      {centred ? null : <View style={styles.handle} />}
      <AppText accessibilityRole="header" style={styles.title}>
        {t.chooseCompany}
      </AppText>
      <AppText style={styles.notice}>{t.pcSwitchNotice}</AppText>
      {error ? (
        <View style={styles.error} accessibilityRole="alert">
          <AppText style={styles.errorText}>{error}</AppText>
        </View>
      ) : null}
      <ScrollView scrollsToTop={scrollsToTop} style={styles.list} showsVerticalScrollIndicator={false}>
        {me.switchableOrganizations.map((org) => {
          const current = org.id === me.organization.id;
          const busy = busyId === org.id;
          const tier = tierName(org.tier);
          return (
            <Press
              key={org.id}
              accessibilityRole="button"
              accessibilityState={{ selected: current, busy, disabled: current || !!busyId }}
              accessibilityLabel={[org.name, tier, current ? t.currentCompany : ''].filter(Boolean).join(', ')}
              disabled={current || !!busyId}
              onPress={() => void choose(org.id)}
              contentStyle={[styles.row, current && styles.rowOn]}
              pressedStyle={styles.pressed}
            >
              <View style={styles.rowText}>
                <AppText style={[styles.name, current && styles.nameOn]}>{org.name}</AppText>
                <AppText style={styles.sub}>{busy ? t.switching : current ? [tier, t.currentCompany].filter(Boolean).join(' · ') : tier}</AppText>
              </View>
              {current ? <Check color={ui.active} size={20} /> : null}
            </Press>
          );
        })}
      </ScrollView>
    </Overlay>
  );
}

const styles = StyleSheet.create({
  panel: { backgroundColor: ui.background, width: '100%', maxWidth: metrics.sheetMaxWidth, paddingHorizontal: 20, maxHeight: '80%' },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 10 },
  card: { borderRadius: 24, paddingVertical: 24 },
  handle: { alignSelf: 'center', width: 38, height: 5, borderRadius: 3, backgroundColor: '#d9d7e0', marginBottom: 14 },
  title: { fontSize: 19, lineHeight: 26, fontWeight: '700', color: ui.ink },
  notice: { marginTop: 6, fontSize: 14, lineHeight: 21, color: ui.muted },
  error: { marginTop: 12, borderRadius: 12, backgroundColor: ui.dangerFill, paddingHorizontal: 14, paddingVertical: 10 },
  errorText: { fontSize: 13, lineHeight: 19, fontWeight: '600', color: ui.danger },
  list: { marginTop: 12, flexGrow: 0 },
  row: { minHeight: 60, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 2 },
  rowOn: { backgroundColor: ui.activeFill },
  pressed: { backgroundColor: ui.pressFill },
  rowText: { flex: 1 },
  name: { fontSize: 16, lineHeight: 22, fontWeight: '600', color: ui.ink },
  nameOn: { color: ui.active },
  sub: { fontSize: 13, lineHeight: 18, color: ui.muted },
});
