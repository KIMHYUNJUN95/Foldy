// 홈 맨 위 띠 — 지원 접근 요청(어드민 단계에게만 온다) 위, Foldy 안내 아래. 웹의 support-access-home-band · platform-notice-banner 와 같다.
// 못 읽은 띠는 웹처럼 그리지 않는다.
import { Info, TriangleAlert, X } from 'lucide-react-native';
import { useEffect, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';

import type { AppHomePlatformNotice } from '../../core/contract';
import type { HomeCopy } from '../../i18n/copy';
import { noticeDismissStore } from '../../native/tokenStore';
import { AppText } from '../../ui/AppText';
import { Press } from '../../ui/Press';
import { createNoticeDismiss } from '../noticeDismiss';
import type { HomeData } from '../parse';
import { supportText } from '../view';
import { TOUCH } from './parts';

const dismissals = createNoticeDismiss(noticeDismissStore);

const TONE: Record<AppHomePlatformNotice['severity'], { background: string; ink: string; label: 'bandInfo' | 'bandWarning' | 'bandCritical' }> = {
  // 웹의 color-mix(보라 8%, 흰색)을 셈한 값.
  info: { background: '#f3f2ff', ink: '#3a3746', label: 'bandInfo' },
  warning: { background: '#fff6e5', ink: '#5c3d00', label: 'bandWarning' },
  critical: { background: '#fdecec', ink: '#7d1d2d', label: 'bandCritical' },
};

export function Bands({ t, bands, onOpenHref }: { t: HomeCopy; bands: HomeData['bands']; onOpenHref: (href: string) => void }) {
  const dismissed = useSyncExternalStore(dismissals.subscribe, dismissals.getState);
  const { platformNotices, supportRequests } = bands;
  useEffect(() => {
    if (platformNotices.status !== 'error') dismissals.keepOnly(platformNotices.status === 'ok' ? platformNotices.data : []);
  }, [platformNotices]);
  const notices = platformNotices.status === 'ok' ? dismissals.visible(platformNotices.data, dismissed) : [];
  const support = supportRequests.status === 'ok' ? supportRequests.data : null;
  const line = support ? supportText(t, support) : null;

  return (
    <>
      {support && line ? (
        <Press
          accessibilityRole="button"
          accessibilityLabel={line.more ? `${line.text} ${line.more}` : line.text}
          onPress={() => onOpenHref(support.href)}
          style={styles.supportSpace}
          contentStyle={styles.support}
        >
          <AppText numberOfLines={1} style={[styles.supportText, styles.shrink]}>
            {line.text}
          </AppText>
          {line.more ? <AppText style={styles.supportText}>{line.more}</AppText> : null}
        </Press>
      ) : null}
      {notices.length > 0 ? (
        <View style={styles.notices}>
          {notices.map((notice) => {
            const { background, ink, label } = TONE[notice.severity];
            const Icon = notice.severity === 'info' ? Info : TriangleAlert;
            return (
              <View key={notice.id} style={[styles.notice, { backgroundColor: background }]}>
                <View
                  accessible
                  accessibilityRole={notice.severity === 'critical' ? 'alert' : 'text'}
                  accessibilityLabel={`${t[label]}: ${notice.title}\n${notice.body}`}
                  style={styles.noticeBody}
                >
                  <Icon color={ink} size={18} style={styles.noticeIcon} />
                  <View style={styles.fill}>
                    <AppText style={[styles.noticeText, styles.strong, { color: ink }]}>{notice.title}</AppText>
                    <AppText style={[styles.noticeText, styles.noticeDetail, { color: ink }]}>{notice.body}</AppText>
                  </View>
                </View>
                <Press
                  accessibilityRole="button"
                  accessibilityLabel={`${t.bandDismiss}: ${notice.title}`}
                  onPress={() => dismissals.dismiss(notice)}
                  style={styles.dismiss}
                  contentStyle={styles.dismissIcon}
                >
                  <X color={ink} size={16} />
                </Press>
              </View>
            );
          })}
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  supportSpace: { marginBottom: 12 },
  shrink: { flexShrink: 1 },
  support: { minHeight: TOUCH, borderRadius: 14, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: '#f3effd' },
  supportText: { fontSize: 13, lineHeight: 19, fontWeight: '600', color: '#5a30cf' },
  notices: { gap: 8, marginBottom: 12 },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 12 },
  noticeBody: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  noticeIcon: { marginTop: 2 },
  noticeText: { fontSize: 13, lineHeight: 20 },
  strong: { fontWeight: '600' },
  noticeDetail: { marginTop: 2, opacity: 0.9 },
  // 보이는 자리는 28(웹과 같다) — 누르는 자리만 밖으로 넓힌다.
  dismiss: { margin: (28 - TOUCH) / 2 },
  dismissIcon: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
});
