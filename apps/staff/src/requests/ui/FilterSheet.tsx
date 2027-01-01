// 요청 목록의 필터 시트 — 상태 · 기간 · 건물. 시트 안에서 고른 것은 「적용」을 눌러야 목록에 들어간다(웹과 같다).
// 날짜 직접 고르기는 달 격자 하나(순수 규칙은 view.ts) — 처음 누르면 시작일, 다음에 누르면 종료일.
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { AppRequestDatePreset } from '../../core/contract';
import { NO_RANGE, type RequestFilter, type RequestRange, type RequestStatus } from '../../core/requests';
import type { Locale, RequestsCopy } from '../../i18n/copy';
import { AppText } from '../../ui/AppText';
import { Button } from '../../ui/Button';
import { NativeSheet } from '../../ui/NativeSheet';
import { Press } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import { req } from '../look';
import { dayDate, dayMark, monthGrid, pickDay, shiftMonth, type DayRange } from '../view';

export type FilterPick = Pick<RequestFilter, 'status' | 'building' | 'range'>;
type DateChoice = AppRequestDatePreset | 'custom';
type Draft = { status: RequestStatus; building: string | null; date: DateChoice; days: DayRange; month: string };

const draftOf = (value: FilterPick, today: string): Draft => {
  const custom = value.range.startDate !== null || value.range.endDate !== null;
  const days = { start: value.range.startDate ?? value.range.endDate, end: value.range.startDate ? value.range.endDate : null };
  return { status: value.status, building: value.building, date: custom ? 'custom' : value.range.preset, days: custom ? days : { start: null, end: null }, month: (days.start ?? today).slice(0, 7) };
};

/** 시트에서 고른 것 → 서버에 물을 기간. 직접 고르기에서 하루만 골랐으면 그 하루다. */
const rangeOf = (draft: Draft): RequestRange => {
  if (draft.date !== 'custom') return { preset: draft.date, startDate: null, endDate: null };
  return draft.days.start ? { preset: 'all', startDate: draft.days.start, endDate: draft.days.end ?? draft.days.start } : NO_RANGE;
};

type Props = {
  open: boolean;
  value: FilterPick;
  /** 서버가 알려 준 오늘(회사 시간대) — 달 격자가 처음 여는 달. */
  today: string;
  buildings: readonly { key: string; label: string }[];
  c: RequestsCopy;
  locale: Locale;
  onApply: (next: FilterPick) => void;
  onClose: () => void;
};

export function FilterSheet({ open, value, today, buildings, c, locale, onApply, onClose }: Props) {
  const [draft, setDraft] = useState(() => draftOf(value, today));
  // 열 때마다 지금 목록의 값에서 시작한다.
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setDraft(draftOf(value, today));
  }
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  return (
    <NativeSheet
      open={open}
      onClose={onClose}
      title={c.filter}
      footer={
        <View style={styles.foot}>
          <View testID="requests-filter-clear" style={styles.footCell}>
            <Button kind="quiet" label={c.clear} onPress={() => setDraft(draftOf({ status: 'all', building: null, range: NO_RANGE }, today))} />
          </View>
          <View testID="requests-filter-apply" style={styles.footCell}>
            <Button
              label={c.apply}
              onPress={() => {
                onApply({ status: draft.status, building: draft.building, range: rangeOf(draft) });
                onClose();
              }}
            />
          </View>
        </View>
      }
    >
      <View testID="requests-filter" style={styles.body}>
        <Group label={c.statusGroup}>
          <Segment
            value={draft.status}
            onChange={(status) => set({ status })}
            options={[
              { value: 'all', label: c.all },
              { value: 'active', label: c.statusActive },
              { value: 'closed', label: c.statusClosed },
            ]}
          />
        </Group>
        <Group label={c.dateGroup}>
          <Segment
            value={draft.date}
            onChange={(date) => set({ date })}
            options={[
              { value: 'all', label: c.all },
              { value: 'today', label: c.today },
              { value: '7d', label: c.last7 },
              { value: '30d', label: c.last30 },
              { value: 'custom', label: c.custom },
            ]}
          />
          {draft.date === 'custom' ? <Month draft={draft} c={c} locale={locale} onMonth={(month) => set({ month })} onDay={(day) => set({ days: pickDay(draft.days, day) })} /> : null}
        </Group>
        {buildings.length > 0 ? (
          <Group label={c.building}>
            <View style={styles.wrap}>
              <Choice label={c.all} on={draft.building === null} onPress={() => set({ building: null })} />
              {buildings.map((building) => (
                <Choice key={building.key} label={building.label} on={draft.building === building.key} onPress={() => set({ building: building.key })} />
              ))}
            </View>
          </Group>
        ) : null}
      </View>
    </NativeSheet>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.group} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <AppText style={styles.groupLabel}>{label}</AppText>
      {children}
    </View>
  );
}

function Segment<T extends string>({ value, options, onChange }: { value: T; options: readonly { value: T; label: string }[]; onChange: (next: T) => void }) {
  return (
    <View style={styles.wrap}>
      {options.map((option) => (
        <Choice key={option.value} label={option.label} on={option.value === value} onPress={() => onChange(option.value)} />
      ))}
    </View>
  );
}

function Choice({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Press onPress={onPress} accessibilityRole="radio" accessibilityState={{ checked: on }} contentStyle={[styles.choice, on && styles.choiceOn]}>
      <AppText style={[styles.choiceText, on && styles.choiceTextOn]}>{label}</AppText>
    </Press>
  );
}

/** 요일 머리에 쓸 한 주(일요일부터) — 2023-01-01 은 일요일이다. */
const WEEK = ['2023-01-01', '2023-01-02', '2023-01-03', '2023-01-04', '2023-01-05', '2023-01-06', '2023-01-07'];

function Month({ draft, c, locale, onMonth, onDay }: { draft: Draft; c: RequestsCopy; locale: Locale; onMonth: (month: string) => void; onDay: (day: string) => void }) {
  const title = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(dayDate(`${draft.month}-01`));
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' });
  const full = new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeZone: 'UTC' });
  return (
    <View testID="requests-filter-month" style={styles.month}>
      <View style={styles.monthHead}>
        <Press onPress={() => onMonth(shiftMonth(draft.month, -1))} accessibilityRole="button" accessibilityLabel={c.prevMonth} contentStyle={styles.monthMove}>
          <ChevronLeft size={20} color={ui.ink} strokeWidth={2} />
        </Press>
        <AppText accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.monthTitle}>
          {title}
        </AppText>
        <Press onPress={() => onMonth(shiftMonth(draft.month, 1))} accessibilityRole="button" accessibilityLabel={c.nextMonth} contentStyle={styles.monthMove}>
          <ChevronRight size={20} color={ui.ink} strokeWidth={2} />
        </Press>
      </View>
      <View style={styles.week} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {WEEK.map((day) => (
          <AppText key={day} style={styles.weekday}>
            {weekday.format(dayDate(day))}
          </AppText>
        ))}
      </View>
      {monthGrid(draft.month).map((week, row) => (
        <View key={row} style={styles.week}>
          {week.map((day, column) => {
            if (!day) return <View key={column} style={styles.day} />;
            const mark = dayMark(draft.days, day);
            return (
              <Press
                key={day}
                style={styles.day}
                scaleTo={0.94}
                onPress={() => onDay(day)}
                accessibilityRole="button"
                accessibilityLabel={full.format(dayDate(day))}
                accessibilityState={{ selected: mark !== 'none' }}
                contentStyle={[styles.dayBox, mark === 'between' && styles.dayBetween, mark === 'edge' && styles.dayEdge]}
              >
                <AppText style={[styles.dayText, mark === 'between' && styles.dayTextBetween, mark === 'edge' && styles.dayTextEdge]}>
                  {Number(day.slice(8))}
                </AppText>
              </Press>
            );
          })}
        </View>
      ))}
      <AppText style={styles.hint}>{!draft.days.start || draft.days.end ? c.pickStart : c.pickEnd}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 24, paddingTop: 4, paddingBottom: 8 },
  group: { gap: 10 },
  groupLabel: { fontSize: 13, lineHeight: 18, fontWeight: '500', color: ui.muted },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { minHeight: 44, paddingHorizontal: 16, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: req.tile },
  choiceOn: { backgroundColor: req.picked },
  choiceText: { fontSize: 15, lineHeight: 20, color: ui.ink },
  choiceTextOn: { fontWeight: '600', color: req.pickedInk },
  month: { gap: 2, paddingTop: 6 },
  monthHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  monthMove: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  monthTitle: { fontSize: 16, lineHeight: 21, fontWeight: '600', color: ui.ink },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', fontSize: 12, lineHeight: 24, color: ui.muted },
  day: { flex: 1, minHeight: 44 },
  dayBox: { flex: 1, minHeight: 44, margin: 1, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  dayBetween: { backgroundColor: req.picked },
  dayEdge: { backgroundColor: ui.primary },
  dayText: { fontSize: 15, lineHeight: 20, color: ui.ink },
  dayTextBetween: { color: req.pickedInk },
  dayTextEdge: { fontWeight: '600', color: '#ffffff' },
  hint: { paddingTop: 6, fontSize: 13, lineHeight: 18, color: ui.muted },
  foot: { flexDirection: 'row', gap: 10 },
  footCell: { flex: 1 },
});
