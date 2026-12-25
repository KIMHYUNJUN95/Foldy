// 가운데 단추의 시트 — 빠른 실행 → 「하단바 편집」 → 탭 편집이 한 시트 안에서 이어진다(웹 mobile-shell.tsx 의 tabSheet).
import { ChevronRight, Package, Search, SlidersHorizontal, Sparkles, Wrench, type LucideIcon } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import type { MenuRow } from '../core/menu';
import type { QuickActionId, TabSheet } from '../core/tabEdit';
import type { Copy, Locale } from '../i18n/copy';
import { AppText } from '../ui/AppText';
import { Press } from '../ui/Press';
import { ui } from '../ui/tokens';
import { Sheet } from './Sheet';
import { TabEditor } from './TabEditor';

const LOOK: Record<QuickActionId, { icon: LucideIcon; label: keyof Copy }> = {
  cleaning: { icon: Sparkles, label: 'quickCleaning' },
  maintenance: { icon: Wrench, label: 'quickMaintenance' },
  lostItem: { icon: Search, label: 'quickLostItem' },
  order: { icon: Package, label: 'quickOrder' },
};

export type QuickSheetState = TabSheet & { open: boolean };

type Props = {
  state: QuickSheetState;
  setState: (update: (state: QuickSheetState | null) => QuickSheetState | null) => void;
  actions: readonly { id: QuickActionId; href: string }[];
  pool: MenuRow[];
  candidates: MenuRow[];
  locale: Locale;
  t: Copy;
  centred: boolean;
  topInset: number;
  bottomInset: number;
  onOpenHref: (href: string) => void;
  onClose: () => void;
};

export function QuickSheet({ state, setState, actions, pool, candidates, locale, t, centred, topInset, bottomInset, onOpenHref, onClose }: Props) {
  const editing = state.kind === 'edit';
  return (
    <Sheet
      open={state.open}
      centred={centred}
      topInset={topInset}
      bottomInset={bottomInset}
      closeLabel={t.close}
      onClose={onClose}
      onClosed={() => setState(() => null)}
      header={
        <View style={styles.head}>
          <AppText accessibilityRole="header" style={styles.title}>
            {editing ? t.tabEditTitle : t.quickTitle}
          </AppText>
          {editing ? <AppText style={styles.sub}>{t.tabEditSub}</AppText> : null}
        </View>
      }
    >
      {editing ? (
        <TabEditor
          pool={pool}
          candidates={candidates}
          ids={state.ids}
          setIds={(update) => setState((now) => now && { ...now, ids: update(now.ids) })}
          locale={locale}
          t={t}
          onDone={onClose}
        />
      ) : (
        <>
          {actions.length > 0 ? (
            <View style={styles.actions}>
              {actions.map(({ id, href }) => {
                const { icon: Icon, label } = LOOK[id];
                return (
                  <Press key={id} accessibilityRole="button" onPress={() => onOpenHref(href)} style={styles.actionSpace} contentStyle={styles.action}>
                    <View style={styles.icon}>
                      <Icon color={ui.primary} size={24} />
                    </View>
                    <AppText style={styles.label}>{t[label]}</AppText>
                  </Press>
                );
              })}
            </View>
          ) : null}
          <Press
            accessibilityRole="button"
            onPress={() => setState((now) => now && { ...now, kind: 'edit' })}
            contentStyle={[styles.edit, actions.length > 0 && styles.editLine]}
          >
            <SlidersHorizontal color={ui.muted} size={19} />
            <AppText style={styles.editText}>{t.editBottomBar}</AppText>
            <ChevronRight color={ui.muted} size={16} />
          </Press>
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  head: { gap: 4, paddingBottom: 18 },
  title: { fontSize: 20, lineHeight: 28, fontWeight: '600', letterSpacing: -0.4, color: ui.ink },
  sub: { fontSize: 13, lineHeight: 19, color: '#6f6c7c' },
  actions: { flexDirection: 'row', gap: 4, paddingTop: 4, paddingBottom: 22 },
  actionSpace: { flex: 1 },
  action: { alignItems: 'center', gap: 9 },
  icon: { width: 56, height: 56, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f4f1fd' },
  label: { textAlign: 'center', fontSize: 13, lineHeight: 17.5, fontWeight: '500', color: ui.ink },
  edit: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 6, paddingTop: 17, paddingBottom: 6 },
  editLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.separator },
  editText: { flex: 1, fontSize: 15, lineHeight: 21, fontWeight: '500', color: ui.ink },
});
