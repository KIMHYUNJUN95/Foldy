// 요청 상세 셋(수리 · 분실물 · 주문) — 읽기만. 글자 · 순서는 웹 상세(`src/components/requests/*-detail`)와 같고, 값은 서버가 만든 그대로 그린다.
// 처리는 웹 상세로, 삭제는 웹 목록으로 이어진다(네이티브에는 아직 없다 — 단추를 숨겨 기능이 사라지지 않게 길을 둔다).
// 머리 줄 오른쪽 끝(웹의 「따라가기」 자리)의 「웹에서 열기」는 권한과 상관없이 누구나 쓴다 — 따라가기 · 손님 메시지 링크가 웹 상세에만 있다.
import { Check, ChevronLeft, ExternalLink } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View, type TextStyle } from 'react-native';

import type { AppLostItemDetail, AppMaintenanceDetail, AppOrderDetail } from '../../core/contract';
import { requestWebHref, type RequestRef } from '../../core/requests';
import { Unread } from '../../cleaning/ui/parts';
import type { Copy, RequestsCopy } from '../../i18n/copy';
import { AppText } from '../../ui/AppText';
import { Button } from '../../ui/Button';
import { Press } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import { req } from '../look';
import type { RequestDetail } from '../parse';
import type { RequestDetailState } from '../store';
import { PhotoStrip, Thumb, type PhotoHands } from './Photos';
import { useWebDelete } from '../webDelete';

/** 본문 글줄의 가장 넓은 폭 — 웹 상세와 같다. */
const COLUMN_MAX = 760;
const SIDE = 20;

type Props = {
  detail: RequestDetailState;
  c: RequestsCopy;
  t: Copy;
  /** 폰 · 폴드에서만 — 두 칸에서는 목록이 옆에 있어 뒤로 단추가 없다. */
  onBack: (() => void) | null;
  bottomInset: number;
  busy: boolean;
  hands: PhotoHands;
  onRetry: () => void;
  onOpenHref: (href: string) => void;
  onOutside: (url: string) => void;
};

export function DetailPane({ detail, c, t, onBack, bottomInset, busy, hands, onRetry, onOpenHref, onOutside }: Props) {
  const { ref, data, phase } = detail;
  const problem =
    phase === 'missing'
      ? { id: 'requests-detail-missing', title: t.requestsMissingTitle, body: null, retry: false }
      : phase === 'denied'
        ? { id: 'requests-detail-denied', title: t.roomsDeniedTitle, body: null, retry: false }
        : data
          ? null
          : phase === 'offline'
            ? { id: 'requests-detail-failed', title: t.networkTitle, body: t.errNetwork, retry: true }
            : phase === 'maintenance'
              ? { id: 'requests-detail-failed', title: t.pauseTitle, body: t.pauseBody, retry: true }
              : phase === 'error'
                ? { id: 'requests-detail-failed', title: t.errorTitle, body: t.errorBody, retry: true }
                : null;
  const web = ref ? (
    <Press testID="requests-detail-web" onPress={() => onOpenHref(requestWebHref(ref))} accessibilityRole="link" accessibilityLabel={t.requestsOpenWeb} hitSlop={8} contentStyle={styles.web}>
      <AppText style={styles.webText}>{t.requestsOpenWeb}</AppText>
      <ExternalLink size={13} color={req.pickedInk} strokeWidth={2} />
    </Press>
  ) : null;
  return (
    <View testID="requests-detail" style={styles.root}>
      {onBack ? (
        <View style={styles.head}>
          <Press testID="requests-detail-back" onPress={onBack} accessibilityRole="button" accessibilityLabel={c.back} contentStyle={styles.back} pressedStyle={styles.pressed}>
            <ChevronLeft size={22} color={ui.ink} strokeWidth={2} />
          </Press>
        </View>
      ) : null}
      {/* 상태 줄 누르기는 목록만 받는다. */}
      <ScrollView scrollsToTop={false} showsVerticalScrollIndicator={false} contentContainerStyle={[styles.content, !onBack && styles.contentPane, { paddingBottom: 24 + bottomInset }]}>
        <View style={styles.column}>
          {problem ? (
            <View testID={problem.id} style={styles.problem}>
              <AppText accessibilityRole="header" style={styles.problemTitle}>
                {problem.title.replace(/\n/g, ' ')}
              </AppText>
              {problem.body ? <AppText style={styles.problemBody}>{problem.body}</AppText> : null}
              {problem.retry ? <Button label={t.retry} onPress={onRetry} busy={busy} /> : null}
            </View>
          ) : !data || !ref ? (
            <View testID="requests-detail-loading" accessible accessibilityRole="progressbar" accessibilityLabel={t.loading} style={styles.bones}>
              <View style={[styles.bone, styles.boneShort]} />
              <View style={[styles.bone, styles.boneWide]} />
              <View style={styles.bone} />
              <View style={[styles.bone, styles.boneShort]} />
            </View>
          ) : (
            <>
              {detail.stale ? <Unread testID="requests-detail-not-fresh" title={t.roomsNotFresh} retry={t.retry} onRetry={onRetry} busy={busy} /> : null}
              {data.kind === 'maintenance' ? <Maintenance data={data} c={c} hands={hands} end={web} /> : data.kind === 'lost' ? <Lost data={data} c={c} hands={hands} end={web} /> : <Order data={data} c={c} hands={hands} end={web} onOutside={onOutside} />}
              <Actions data={data} reference={ref} c={c} t={t} onOpenHref={onOpenHref} />
            </>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

/** 웹으로 이어지는 길 — 처리(웹 상세) · 삭제(웹 목록의 그 종류 탭, 알림창이 먼저 알린다). 권한은 서버가 준 값만 본다. */
function Actions({ data, reference, c, t, onOpenHref }: { data: RequestDetail; reference: RequestRef; c: RequestsCopy; t: Copy; onOpenHref: (href: string) => void }) {
  const askDelete = useWebDelete(t, onOpenHref);
  if (!data.can.handle && !data.can.delete) return null;
  return (
    <View style={styles.actions}>
      {data.can.handle ? (
        <View testID="requests-detail-handle">
          <Button label={t.requestsHandle} onPress={() => onOpenHref(requestWebHref(reference))} />
        </View>
      ) : null}
      {data.can.delete ? (
        <Press testID="requests-detail-delete" onPress={() => askDelete(reference.kind)} accessibilityRole="button" accessibilityLabel={c.remove} contentStyle={styles.remove} pressedStyle={styles.pressed}>
          <AppText style={styles.removeText}>{c.remove}</AppText>
        </Press>
      ) : null}
    </View>
  );
}

function Maintenance({ data, c, hands, end }: { data: AppMaintenanceDetail; c: RequestsCopy; hands: PhotoHands; end: ReactNode }) {
  const urgent = data.priority === 'urgent';
  return (
    <>
      <Top
        kick={[
          { text: data.priorityLabel, style: urgent ? styles.kickUrgent : data.priority === 'high' ? styles.kickHigh : styles.kickStrong },
          { text: data.statusLabel },
          { text: data.categoryLabel },
          { text: data.fromCleaningLabel, style: styles.kickFrom },
        ]}
        title={data.title}
        titleStyle={styles.titleMaintenance}
        sub={[{ text: data.roomLabel, style: styles.subStrong }, { text: data.buildingLabel }, { text: data.reporterName }, { text: data.createdLabel }]}
        end={end}
      />
      {data.guestName ? (
        // 웹과 같다 — 알림 글일 뿐 누르는 곳이 아니다.
        <View style={styles.warn} accessible accessibilityLabel={`${c.linkedReservation}, ${data.guestName}`}>
          <View style={styles.warnMark}>
            <AppText style={styles.warnMarkText}>!</AppText>
          </View>
          <AppText style={styles.warnText}>{`${c.linkedReservation} · ${data.guestName}`}</AppText>
        </View>
      ) : null}
      <PhotoStrip testID="requests-detail-photos" paths={data.photos} hands={hands} />
      {data.description ? <AppText style={styles.text}>{data.description}</AppText> : null}
      <Facts
        rows={[
          [c.category, data.categoryLabel],
          [c.urgency, data.priorityLabel, urgent],
          [c.completedAt, data.terminal && data.completed ? [data.completed.label, data.completed.byName].filter(Boolean).join(' · ') : null],
        ]}
      />
      {data.adminNote ? <AppText style={styles.note}>{data.adminNote}</AppText> : null}
      {data.terminal && data.resolutionMemo ? <Block label={c.handlingMemo} small>{<AppText style={styles.text}>{data.resolutionMemo}</AppText>}</Block> : null}
      {data.resolutionPhotos.length > 0 ? (
        <Block label={c.handlingPhotos} small>
          <PhotoStrip testID="requests-detail-result-photos" paths={data.resolutionPhotos} hands={hands} />
        </Block>
      ) : null}
    </>
  );
}

function Lost({ data, c, hands, end }: { data: AppLostItemDetail; c: RequestsCopy; hands: PhotoHands; end: ReactNode }) {
  const clock = data.clock;
  const handled = data.handled;
  return (
    <>
      <Top
        kick={[
          { text: data.flagLabel, style: styles.kickFlag, dot: true },
          // 웹과 같다 — 「폐기 예정」 깃발이 있으면 같은 말의 상태는 다시 적지 않는다.
          { text: data.flagLabel && data.status === 'disposal_scheduled' ? null : data.statusLabel, style: data.status === 'returned' ? styles.kickOk : undefined },
          { text: data.categoryLabel },
          { text: data.fromCleaningLabel, style: styles.kickFrom },
        ]}
        title={data.title}
        sub={[{ text: data.roomLabel }, { text: data.buildingLabel }, { text: data.reporterName }, { text: data.foundLabel }]}
        end={end}
      />
      <PhotoStrip testID="requests-detail-photos" paths={data.photos} hands={hands} />
      {clock ? (
        <View testID="requests-detail-clock" style={styles.clock} accessible accessibilityLabel={[clock.headLabel, clock.dueLabel, clock.storedLabel].filter(Boolean).join(', ')}>
          <View style={styles.clockHead}>
            <AppText style={styles.cap}>{clock.headLabel}</AppText>
            <AppText style={[styles.due, (clock.isDueSoon || clock.isExpired) && styles.dueSoon]}>{clock.dueLabel}</AppText>
          </View>
          <View style={styles.track}>
            <View style={[styles.trackOn, { width: `${Math.max(0, Math.min(100, clock.percent))}%` }, clock.isExtended ? styles.trackExtended : null]} />
          </View>
          <AppText style={styles.capTiny}>{clock.storedLabel}</AppText>
        </View>
      ) : null}
      {data.memo ? <AppText style={styles.text}>{data.memo}</AppText> : null}
      <Facts
        rows={[
          [c.lostGuest, data.guestName],
          [c.lostExtendReason, clock?.isExtended ? data.holdReason : null],
        ]}
      />
      {handled ? (
        <Block label={c.lostHistory} icon>
          <Facts
            flat
            rows={[
              [c.lostHandledBy, [handled.byName, handled.atLabel].filter(Boolean).join(' · ')],
              [c.lostMethod, [handled.methodLabel, handled.trackingNo].filter(Boolean).join(' · ')],
              [c.lostMemo, handled.memo],
            ]}
          />
          <PhotoStrip testID="requests-detail-result-photos" paths={data.handlingPhotos} hands={hands} />
          <AppText style={styles.capSmall}>{c.lostAdminNote}</AppText>
        </Block>
      ) : data.handlingPhotos.length > 0 ? (
        <Block label={c.lostPhotos} small>
          <PhotoStrip testID="requests-detail-result-photos" paths={data.handlingPhotos} hands={hands} />
        </Block>
      ) : null}
    </>
  );
}

function Order({ data, c, hands, end, onOutside }: { data: AppOrderDetail; c: RequestsCopy; hands: PhotoHands; end: ReactNode; onOutside: (url: string) => void }) {
  const { steps, current } = data.progress;
  return (
    <>
      <Top kick={[{ text: data.urgentLabel, style: styles.kickUrgent }, { text: data.statusLabel }]} title={data.title} titleStyle={styles.titleOrder} sub={[{ text: data.placeLabel }, { text: data.reporterName }, { text: data.createdLabel }]} end={end} />
      {!data.closed ? (
        <View testID="requests-detail-delivery" style={styles.delivery}>
          <View style={styles.deliveryText}>
            <AppText style={styles.cap}>{c.orderDelivery}</AppText>
            <AppText style={styles.deliveryDate}>
              {data.delivery?.label || c.orderDeliveryTbd}
            </AppText>
          </View>
          {data.delivery?.relativeLabel ? (
            <AppText style={[styles.deliveryLeft, data.delivery.daysLeft !== null && data.delivery.daysLeft < 0 && styles.deliveryPast]}>
              {data.delivery.relativeLabel}
            </AppText>
          ) : null}
        </View>
      ) : null}
      <Block label={c.orderItems} trailing={data.itemCountLabel ?? undefined} line>
        {data.items.length === 0 ? <AppText style={styles.text}>-</AppText> : null}
        {data.items.map((item, index) => (
          <View key={item.id}>
            <View style={styles.separator} />
            <View testID="requests-detail-item" style={[styles.item, item.photos.length > 0 && styles.itemTall]}>
              {item.photos.length > 0 ? (
                <View>
                  <Thumb paths={item.photos} index={0} size={44} radius={10} hands={hands} />
                  {item.photos.length > 1 ? (
                    <View pointerEvents="none" style={styles.badge}>
                      <AppText style={styles.badgeText}>
                        {item.photos.length}
                      </AppText>
                    </View>
                  ) : null}
                </View>
              ) : null}
              <View style={styles.itemText}>
                <AppText style={styles.itemName}>{item.name}</AppText>
                {item.memo ? (
                  <AppText numberOfLines={1} style={styles.capTiny}>
                    {item.memo}
                  </AppText>
                ) : null}
                {item.link ? (
                  <Press
                    testID="requests-detail-link"
                    onPress={() => onOutside(item.link!.url)}
                    accessibilityRole="link"
                    accessibilityLabel={`${c.orderLink}, ${item.link.host}`}
                    hitSlop={{ top: 8, bottom: 8, right: 16 }}
                    contentStyle={styles.link}>
                    <ExternalLink size={13} color={ui.muted} strokeWidth={2} />
                    <AppText style={styles.linkText}>{item.link.host}</AppText>
                  </Press>
                ) : null}
              </View>
              <AppText style={styles.quantity}>{`× ${item.quantity}`}</AppText>
            </View>
          </View>
        ))}
      </Block>
      <Facts
        rows={[
          [c.orderReason, data.reason],
          [c.orderRejectReason, data.adminMemo],
        ]}
      />
      <Block label={c.orderProgress} trailing={c.orderRequestedAt.replace('{t}', data.createdLabel)} line>
        {data.closed ? (
          <AppText style={styles.capTiny}>{c.orderClosed}</AppText>
        ) : (
          <View testID="requests-detail-progress" accessible accessibilityLabel={`${c.orderProgress}, ${steps[current]?.label ?? data.statusLabel}`} style={styles.steps}>
            {steps.map((step, index) => (
              <View key={step.status} style={styles.step}>
                <View style={[styles.stepBar, index <= current && styles.stepBarOn]} />
                <AppText style={[styles.stepLabel, index === current && styles.stepLabelNow]}>{step.label}</AppText>
              </View>
            ))}
          </View>
        )}
      </Block>
    </>
  );
}

type KickPart = { text: string | null; style?: TextStyle; dot?: boolean };
type SubPart = { text: string | null; style?: TextStyle };

function Top({ kick, title, titleStyle, sub, end }: { kick: KickPart[]; title: string; titleStyle?: TextStyle; sub: SubPart[]; end: ReactNode }) {
  const parts = kick.filter((part): part is KickPart & { text: string } => !!part.text);
  const subs = sub.filter((part): part is SubPart & { text: string } => !!part.text);
  return (
    <View style={styles.top}>
      <View style={styles.kickRow}>
        <View style={styles.kick} accessible accessibilityLabel={parts.map((part) => part.text).join(', ')}>
          {parts.map((part, index) => (
            <View key={index} style={styles.kickPart}>
              {index > 0 ? <AppText style={styles.middot}>·</AppText> : null}
              {part.dot ? <View style={styles.kickDot} /> : null}
              <AppText style={[styles.kickText, part.style]}>{part.text}</AppText>
            </View>
          ))}
        </View>
        {end}
      </View>
      <AppText accessibilityRole="header" style={[styles.title, titleStyle]}>
        {title}
      </AppText>
      <AppText style={styles.sub}>
        {subs.map((part, index) => (
          <AppText key={index} style={part.style}>
            {index > 0 ? <AppText style={styles.sub}>{' · '}</AppText> : null}
            {part.text}
          </AppText>
        ))}
      </AppText>
    </View>
  );
}

/** 이름 · 값 줄 — 값이 없는 줄은 그리지 않는다. 셋째 값이 참이면 값을 빨갛게(긴급). */
function Facts({ rows, flat = false }: { rows: [string, string | null, boolean?][]; flat?: boolean }) {
  const shown = rows.filter((row): row is [string, string, boolean?] => !!row[1]);
  if (shown.length === 0) return null;
  return (
    <View style={[styles.facts, !flat && styles.factsLine]}>
      {shown.map(([name, value, urgent]) => (
        <View key={name} style={styles.fact} accessible accessibilityLabel={`${name}, ${value}`}>
          <AppText style={styles.factName}>{name}</AppText>
          <AppText style={[styles.factValue, urgent && styles.factUrgent]}>{value}</AppText>
        </View>
      ))}
    </View>
  );
}

/** 구역 — `small` 은 작은 이름표(웹 `.mdw-k`), `line` 은 위 구분선이 있는 구역(주문 품목 · 진행), `icon` 은 처리 기록. */
function Block({ label, trailing, icon = false, small = false, line = false, children }: { label: string; trailing?: string; icon?: boolean; small?: boolean; line?: boolean; children: ReactNode }) {
  return (
    <View style={[styles.block, small && styles.blockSmall, line && styles.blockLine]}>
      <View style={styles.blockHead}>
        {icon ? (
          <View style={styles.ok}>
            <Check size={15} color={req.okInk} strokeWidth={2.6} />
          </View>
        ) : null}
        <AppText accessibilityRole="header" style={[styles.blockLabel, icon && styles.blockLabelBig, small && styles.blockLabelSmall]}>
          {label}
        </AppText>
        {trailing ? <AppText style={styles.capTiny}>{trailing}</AppText> : null}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  head: { minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, paddingVertical: 4 },
  back: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  pressed: { backgroundColor: ui.pressFill },
  content: { flexGrow: 1, paddingHorizontal: SIDE, paddingTop: 4 },
  contentPane: { paddingTop: 28 },
  column: { width: '100%', maxWidth: COLUMN_MAX, alignSelf: 'center', gap: 14 },
  problem: { gap: 12, paddingTop: 24 },
  problemTitle: { fontSize: 22, lineHeight: 28, fontWeight: '600', color: ui.ink },
  problemBody: { fontSize: 15, lineHeight: 22, color: ui.muted },
  bones: { gap: 20, paddingTop: 12 },
  bone: { height: 10, borderRadius: 5, backgroundColor: req.track },
  boneWide: { height: 24, width: '70%' },
  boneShort: { width: '40%' },
  // 웹 `.mdw` — 머리 줄 13 · 가운뎃점 간격 6, 제목은 머리 줄에서 10 · 덧글은 제목에서 8.
  top: { gap: 8 },
  kickRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 },
  kick: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6, rowGap: 2 },
  kickPart: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  middot: { fontSize: 13, lineHeight: 18, color: req.middot },
  kickDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: req.soon },
  kickText: { fontSize: 13, lineHeight: 18, color: ui.muted },
  kickStrong: { fontWeight: '600' },
  kickUrgent: { color: req.soon, fontWeight: '600' },
  kickHigh: { color: req.high, fontWeight: '600' },
  kickFlag: { color: req.soon, fontWeight: '500' },
  kickFrom: { color: ui.primary, fontWeight: '600' },
  kickOk: { color: req.okInk, fontWeight: '600' },
  web: { minHeight: 28, flexDirection: 'row', alignItems: 'center', gap: 4 },
  webText: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: req.pickedInk },
  title: { fontSize: 24, lineHeight: 30, fontWeight: '600', letterSpacing: -0.72, color: ui.ink },
  titleMaintenance: { fontSize: 22, lineHeight: 28 },
  titleOrder: { fontWeight: '700' },
  sub: { fontSize: 13, lineHeight: 18, fontWeight: '400', color: ui.muted },
  subStrong: { fontWeight: '500', color: ui.ink },
  warn: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  warnMark: { width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: req.warnFill },
  warnMarkText: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: req.warnInk },
  warnText: { flex: 1, fontSize: 13, lineHeight: 18, color: req.body },
  text: { fontSize: 15, lineHeight: 24, color: ui.ink },
  note: { fontSize: 13, lineHeight: 19, fontWeight: '600', color: req.high },
  facts: { gap: 12 },
  factsLine: { paddingTop: 14, borderTopWidth: 0.5, borderTopColor: ui.separator },
  factUrgent: { color: req.soon, fontWeight: '600' },
  fact: { flexDirection: 'row', gap: 12 },
  factName: { width: 84, fontSize: 14, lineHeight: 21, color: ui.muted },
  factValue: { flex: 1, fontSize: 14, lineHeight: 21, color: ui.ink },
  block: { gap: 12 },
  blockSmall: { gap: 8 },
  blockLine: { gap: 8, paddingTop: 14, borderTopWidth: 0.5, borderTopColor: ui.separator },
  blockHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  blockLabel: { flex: 1, fontSize: 15, lineHeight: 20, fontWeight: '600', color: ui.ink },
  blockLabelBig: { fontSize: 16, lineHeight: 21 },
  blockLabelSmall: { fontSize: 13, lineHeight: 18, color: req.body },
  ok: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: req.okFill },
  cap: { fontSize: 13, lineHeight: 18, color: ui.muted },
  capSmall: { fontSize: 13, lineHeight: 18, color: ui.muted },
  capTiny: { fontSize: 12, lineHeight: 18, color: ui.muted },
  clock: { gap: 10 },
  clockHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 12 },
  due: { fontSize: 24, lineHeight: 30, fontWeight: '600', letterSpacing: -0.48, color: ui.ink, fontVariant: ['tabular-nums'] },
  dueSoon: { color: req.soon },
  track: { height: 6, borderRadius: 3, backgroundColor: req.track, overflow: 'hidden' },
  trackOn: { height: 6, borderRadius: 3, backgroundColor: ui.ink },
  trackExtended: { backgroundColor: req.trackExtended },
  delivery: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  deliveryText: { flex: 1, gap: 2 },
  deliveryDate: { fontSize: 17, lineHeight: 22, fontWeight: '600', color: ui.ink },
  deliveryLeft: { fontSize: 15, lineHeight: 22, fontWeight: '600', color: req.pickedInk },
  deliveryPast: { color: ui.muted, fontWeight: '500' },
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: ui.separator },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  itemTall: { minHeight: 60 },
  itemText: { flex: 1, gap: 2, alignItems: 'flex-start' },
  link: { minHeight: 28, flexDirection: 'row', alignItems: 'center', gap: 5 },
  linkText: { fontSize: 13, lineHeight: 18, color: ui.muted },
  itemName: { fontSize: 15, lineHeight: 21, fontWeight: '500', color: ui.ink },
  quantity: { fontSize: 15, lineHeight: 21, fontWeight: '600', color: ui.ink, fontVariant: ['tabular-nums'] },
  badge: { position: 'absolute', right: 2, bottom: 2, minWidth: 16, height: 16, paddingHorizontal: 4, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(22,20,31,0.62)' },
  badgeText: { fontSize: 10, lineHeight: 13, fontWeight: '600', color: '#ffffff' },
  steps: { flexDirection: 'row', gap: 6 },
  step: { flex: 1, gap: 6 },
  stepBar: { height: 4, borderRadius: 2, backgroundColor: req.step },
  stepBarOn: { backgroundColor: ui.primary },
  stepLabel: { fontSize: 12, lineHeight: 16, color: ui.muted },
  stepLabelNow: { fontWeight: '600', color: ui.ink },
  actions: { gap: 10, marginTop: 8, paddingTop: 18, borderTopWidth: 0.5, borderTopColor: ui.separator },
  remove: { minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  removeText: { fontSize: 15, lineHeight: 20, fontWeight: '600', textAlign: 'center', color: req.soon },
});
