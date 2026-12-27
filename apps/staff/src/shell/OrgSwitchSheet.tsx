// 회사 바꾸기 시트. 바꾸면 PC 화면도 같이 바뀐다는 안내를 먼저 보여 준다.
import { Check } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { AppMeSuccess } from '../core/contract';
import { AppText } from '../ui/AppText';
import { useSession } from '../session/SessionProvider';
import { notice } from '../ui/confirm';
import { NativeSheet } from '../ui/NativeSheet';
import { Press } from '../ui/Press';
import { ui } from '../ui/tokens';

type Props = { open: boolean; me: AppMeSuccess; onClose: () => void };

export function OrgSwitchSheet({ open, me, onClose }: Props) {
  const { t, switchOrganization, switching } = useSession();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 시트가 떠 있나 — 이 틀이 사라졌으면 null(알릴 곳이 없다). */
  const opened = useRef<boolean | null>(null);
  useEffect(() => {
    opened.current = open;
    return () => {
      opened.current = null;
    };
  }, [open]);

  const tierName = (tier: AppMeSuccess['user']['tier']) =>
    tier === 'admin' ? t.tierAdmin : tier === 'manager' ? t.tierManager : tier === 'staff' ? t.tierStaff : '';

  const choose = async (id: string) => {
    if (switching || busyId) return;
    setError(null);
    setBusyId(id);
    const result = await switchOrganization(id);
    setBusyId(null);
    // 성공하면 틀 전체가 새 회사로 다시 그려진다(이 시트도 닫힌다).
    if (result === 'ok') return;
    const text = result === 'unavailable' ? t.switchUnavailable : t.switchFailed;
    // Android 는 바꾸는 중에도 시트를 내릴 수 있다 — 내렸으면 안내 창으로 알린다.
    if (opened.current) setError(text);
    else if (opened.current === false) notice(text, undefined, t.ok);
  };

  return (
    <NativeSheet
      open={open}
      onClose={onClose}
      onClosed={() => setError(null)}
      locked={busyId !== null}
      header={
        <View style={styles.head}>
          <AppText accessibilityRole="header" style={styles.title}>
            {t.chooseCompany}
          </AppText>
          <AppText style={styles.notice}>{t.pcSwitchNotice}</AppText>
          {error ? (
            <View style={styles.error} accessibilityRole="alert">
              <AppText style={styles.errorText}>{error}</AppText>
            </View>
          ) : null}
        </View>
      }
    >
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
    </NativeSheet>
  );
}

const styles = StyleSheet.create({
  head: { marginBottom: 12 },
  title: { fontSize: 19, lineHeight: 26, fontWeight: '700', color: ui.ink },
  notice: { marginTop: 6, fontSize: 14, lineHeight: 21, color: ui.muted },
  error: { marginTop: 12, borderRadius: 12, backgroundColor: ui.dangerFill, paddingHorizontal: 14, paddingVertical: 10 },
  errorText: { fontSize: 13, lineHeight: 19, fontWeight: '600', color: ui.danger },
  row: { minHeight: 60, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 2 },
  rowOn: { backgroundColor: ui.activeFill },
  pressed: { backgroundColor: ui.pressFill },
  rowText: { flex: 1 },
  name: { fontSize: 16, lineHeight: 22, fontWeight: '600', color: ui.ink },
  nameOn: { color: ui.active },
  sub: { fontSize: 13, lineHeight: 18, color: ui.muted },
});
