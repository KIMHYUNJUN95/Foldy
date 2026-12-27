// 「나중에」 — 1시간 · 3시간 · 내일 9시, 또는 날짜와 시각. 자판 없이 고른다(시트가 자판에 가리지 않게).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { AppGuestStateRequest } from '../../core/contract';
import type { Copy, GuestCopy } from '../../i18n/copy';
import { AppText } from '../../ui/AppText';
import { Button } from '../../ui/Button';
import { NativeSheet } from '../../ui/NativeSheet';
import { Press } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import { snoozeDays, snoozeTargetOk, snoozeTimeOf, stripOffset } from '../compose';

import { gm } from './common';

type Props = { open: boolean; onClose: () => void; onPick: (request: AppGuestStateRequest) => void; copy: GuestCopy; t: Copy; locale: string; now: Date };

const HOURS = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, '0'));
const MINUTES = ['00', '10', '20', '30', '40', '50'];

function dayLabel(key: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', weekday: 'short', timeZone: 'UTC' }).format(new Date(`${key}T00:00:00Z`));
  } catch {
    return key;
  }
}

export function SnoozeSheet({ open, onClose, onPick, copy, t, locale, now }: Props) {
  const [custom, setCustom] = useState(false);
  const days = useMemo(() => snoozeDays(now), [now]);
  const [day, setDay] = useState<string | null>(null);
  const [hour, setHour] = useState('09');
  const [minute, setMinute] = useState('00');
  const [invalid, setInvalid] = useState(false);
  const picked = day ?? days[1] ?? days[0];

  const close = () => {
    setCustom(false);
    setInvalid(false);
    onClose();
  };
  const preset = (value: '1h' | '3h' | 'tomorrow9') => {
    close();
    onPick({ action: 'snooze', preset: value });
  };
  const apply = () => {
    const time = snoozeTimeOf(hour, minute);
    // 지난 시각 · 30일보다 먼 시각은 보내지 않고 바로 알린다(서버도 같은 판정으로 거절한다).
    if (!time || !picked || !snoozeTargetOk(picked, time, new Date())) return setInvalid(true);
    close();
    onPick({ action: 'snooze', date: picked, time });
  };

  return (
    <NativeSheet open={open} onClose={close} title={copy.snoozeTitle}>
      {custom ? (
        <View style={styles.custom}>
          <AppText style={styles.label}>{copy.snoozeDate}</AppText>
          <Strip
            values={days}
            value={picked}
            onPick={(value) => {
              setDay(value);
              setInvalid(false);
            }}
            label={(key) => dayLabel(key, locale)}
            wide
          />
          <AppText style={styles.label}>{`${copy.snoozeTime} · ${t.snoozeHour}`}</AppText>
          <Strip
            values={HOURS}
            value={hour}
            onPick={(value) => {
              setHour(value);
              setInvalid(false);
            }}
          />
          <AppText style={styles.label}>{t.snoozeMinute}</AppText>
          <Strip
            values={MINUTES}
            value={minute}
            onPick={(value) => {
              setMinute(value);
              setInvalid(false);
            }}
          />
          <AppText style={styles.zone}>{copy.snoozeTokyo}</AppText>
          {invalid ? (
            <AppText accessibilityRole="alert" style={styles.invalid}>
              {copy.snoozeInvalid}
            </AppText>
          ) : null}
          <Button label={copy.snoozeApply} onPress={apply} />
        </View>
      ) : (
        <View>
          <Row label={copy.snooze1h} onPress={() => preset('1h')} />
          <Row label={copy.snooze3h} onPress={() => preset('3h')} />
          <Row label={copy.snoozeTomorrow} onPress={() => preset('tomorrow9')} />
          <Row label={copy.snoozeCustom} onPress={() => setCustom(true)} />
        </View>
      )}
    </NativeSheet>
  );
}

export function Row({ label, onPress, selected, danger, disabled }: { label: string; onPress: () => void; selected?: boolean; danger?: boolean; disabled?: boolean }) {
  return (
    <Press
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={selected === undefined && !disabled ? undefined : { selected, disabled: Boolean(disabled) }}
      scaleTo={0.985}
      contentStyle={[styles.row, selected && styles.rowOn]}
      pressedStyle={styles.rowPressed}
    >
      <AppText style={[styles.rowText, selected && styles.rowTextOn, danger && styles.danger, disabled && !selected && styles.rowTextOff]}>{label}</AppText>
    </Press>
  );
}

function Strip({
  values,
  value,
  onPick,
  label,
  wide,
}: {
  values: readonly string[];
  value: string;
  onPick: (value: string) => void;
  label?: (value: string) => string;
  wide?: boolean;
}) {
  // 고른 칸이 줄 밖에 숨지 않게 한다: 처음 열 때(09시)는 바로, 값이 바뀌면 부드럽게 가운데로.
  // `contentOffset` 은 iOS 에서 내용 너비가 정해지기 전에 들어가 0 으로 잘려서, 잰 뒤 `scrollTo` 로 옮긴다.
  const ref = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const chips = useRef(new Map<string, { x: number; width: number }>());
  const sizes = useRef({ view: 0, content: 0 });
  const placed = useRef(false);
  const reveal = useCallback(() => {
    const chip = chips.current.get(value);
    const { view, content } = sizes.current;
    if (!chip || view <= 0 || content <= 0) return;
    ref.current?.scrollTo({ x: stripOffset(chip, view, content), y: 0, animated: placed.current });
    placed.current = true;
  }, [value]);
  useEffect(reveal, [reveal]);
  return (
    <ScrollView
      ref={ref}
      horizontal
      scrollsToTop={false}
      showsHorizontalScrollIndicator={false}
      style={styles.strip}
      contentContainerStyle={styles.stripContent}
      keyboardShouldPersistTaps="handled"
      onLayout={(event) => {
        sizes.current.view = event.nativeEvent.layout.width;
        if (!placed.current) reveal();
      }}
      onContentSizeChange={(width) => {
        sizes.current.content = width;
        if (!placed.current) reveal();
      }}
    >
      {values.map((item) => {
        const on = item === value;
        return (
          <View
            key={item}
            onLayout={(event) => {
              chips.current.set(item, { x: event.nativeEvent.layout.x, width: event.nativeEvent.layout.width });
              if (on && !placed.current) reveal();
            }}
          >
            <Press
              onPress={() => onPick(item)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              contentStyle={[styles.chip, wide && styles.chipWide, on && styles.chipOn]}
            >
              <AppText style={[styles.chipText, on && styles.chipTextOn]}>{label ? label(item) : item}</AppText>
            </Press>
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 52, justifyContent: 'center', borderRadius: 12, paddingHorizontal: 12, marginHorizontal: -12 },
  rowOn: { backgroundColor: gm.select },
  rowPressed: { backgroundColor: ui.pressFill },
  rowText: { fontSize: 16, lineHeight: 22, color: ui.ink },
  rowTextOn: { fontWeight: '600', color: ui.active },
  rowTextOff: { color: ui.disabledInk },
  danger: { color: gm.urgent },
  custom: { gap: 8, paddingBottom: 4 },
  label: { fontSize: 13, lineHeight: 18, color: ui.muted, marginTop: 4 },
  strip: { marginHorizontal: -20, flexGrow: 0 },
  stripContent: { gap: 6, paddingHorizontal: 20 },
  chip: { minWidth: 48, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: gm.fill, paddingHorizontal: 10 },
  chipWide: { paddingHorizontal: 14 },
  chipOn: { backgroundColor: gm.select },
  chipText: { fontSize: 15, lineHeight: 21, color: ui.ink, fontVariant: ['tabular-nums'] },
  chipTextOn: { fontWeight: '700', color: ui.active },
  zone: { fontSize: 12, lineHeight: 17, color: ui.muted, marginTop: 2 },
  invalid: { fontSize: 13, lineHeight: 18, color: gm.urgent },
});
