"use client";

import { Bell, BellOff, ChevronRight, CirclePause, MoreHorizontal } from "lucide-react";
import { useCallback, useEffect, useId, useState, useSyncExternalStore, useTransition } from "react";

import { saveNotificationAlertStyle, saveNotificationMute } from "@/actions/notification-settings";
import { listPushDevices, removePushDevice, updatePushDevice } from "@/actions/push-subscriptions";
import { SegmentedControl } from "@/components/shared/segmented-control";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { haptic } from "@/lib/haptics";
import { deviceCounts, deviceLastSeenLabel, deviceRowState, effectivePreview, isMuted, muteTimeLabel, personalPreviewUi, sortDevices, statusCardState, styleRollback } from "@/lib/notifications/b1-screen";
import type { NativeNotificationSettings, NotificationAlertStylePatch } from "@/lib/notifications/native-settings-core";
import type { BadgeCount, DesktopSound, DeviceLevelFilter, MutePreset, NotificationSound, PreviewLevel } from "@/lib/notifications/native-settings";
import type { PushDeviceSummary } from "@/lib/notifications/push-devices-core";

import { NsConfirm, NsSwitch, fill, type NsCopy } from "./ns-shared";
import type { useWebPush } from "./use-web-push";

/**
 * B1 「네이티브 급」 개인 설정 조각(문서 24b §4 · 캔버스 CR1kVTAo…) — 모바일(설정 › 알림)과 대시보드가 같이 쓴다.
 * 저장은 모두 서버가 확인한 뒤에만 햅틱 success · 토스트. 실패면 화면 값을 되돌린다. 권한 · 잠금은 서버가 다시 본다(`locked` · `forbidden`).
 */

type ShowToast = (text: string, opts?: { tone?: "ok" | "error"; undo?: () => void }) => void;
type WebPush = ReturnType<typeof useWebPush>;
export type NsLocale = "ko" | "ja" | "en";

const PRESETS: MutePreset[] = ["1h", "work_end", "tomorrow_morning"];
const SOUNDS: NotificationSound[] = ["foldy_alert", "default", "none"];
const PREVIEWS: PreviewLevel[] = ["title_only", "safe", "full"];
const INTL_LOCALE: Record<NsLocale, string> = { ko: "ko-KR", ja: "ja-JP", en: "en-GB" };

const noop = () => () => {};
/** 서버 렌더에서는 false — 지금 시각에 기대는 글(잠깐 끄기 끝 시각)은 붙은 뒤에만 그린다(시간대는 회사 설정). */
function useMounted() {
  return useSyncExternalStore(noop, () => true, () => false);
}

/** 30초마다 바뀌는 지금 시각 — 잠깐 끄기가 끝나면 줄이 저절로 「끔」으로 돌아간다. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

function errorKeyText(copy: NsCopy, key: string): string {
  return (copy.errors as Record<string, string>)[key] ?? copy.errors.failed;
}

/* ── 상태 묶음 ── */

export type NativeApi = {
  native: NativeNotificationSettings;
  pending: boolean;
  locale: NsLocale;
  saveStyle: (patch: NotificationAlertStylePatch) => void;
  saveMute: (preset: MutePreset | null, after?: () => void) => void;
};

export function useNativeSettings(initial: NativeNotificationSettings, copy: NsCopy, locale: NsLocale, showToast: ShowToast): NativeApi {
  const [native, setNative] = useState(initial);
  const [pending, startTransition] = useTransition();
  const timeZone = native.timeZone;

  const saveStyle = useCallback(
    (patch: NotificationAlertStylePatch) => {
      const rollback = styleRollback(native, patch);
      setNative((cur) => {
        const next = { ...cur, ...(patch as Partial<NativeNotificationSettings>) };
        if (patch.previewLevel !== undefined) {
          next.previewLevel = patch.previewLevel;
          next.effectivePreviewLevel = effectivePreview({
            companyLevel: cur.company.previewLevel,
            companyLocked: cur.company.previewLocked,
            myLevel: patch.previewLevel,
          });
        }
        return next;
      });
      startTransition(async () => {
        const result = await saveNotificationAlertStyle(patch);
        if (!result.ok) {
          setNative((cur) => ({ ...cur, ...rollback })); // 보낸 칸만 되돌린다(그사이 바꾼 다른 칸은 그대로)
          haptic("error");
          showToast(result.errorKey === "locked" ? copy.b1.previewLockedHint : errorKeyText(copy, result.errorKey), { tone: "error" });
          return;
        }
        haptic("success");
        showToast(copy.saved);
      });
    },
    [copy, native, showToast],
  );

  const saveMute = useCallback(
    (preset: MutePreset | null, after?: () => void) => {
      startTransition(async () => {
        const result = await saveNotificationMute(preset);
        if (!result.ok) {
          haptic("error");
          showToast(errorKeyText(copy, result.errorKey), { tone: "error" });
          return;
        }
        setNative((cur) => ({ ...cur, mutedUntil: result.mutedUntil }));
        haptic("success");
        showToast(
          result.mutedUntil
            ? fill(copy.b1.muteSaved, { time: muteTimeLabel(result.mutedUntil, Date.now(), INTL_LOCALE[locale], timeZone) })
            : copy.b1.muteResumed,
        );
        after?.();
      });
    },
    [copy, locale, showToast, timeZone],
  );

  return { native, pending, locale, saveStyle, saveMute };
}

/* ── 잠깐 끄기 상태 — 상태 카드 · 잠깐 끄기 줄이 같은 판정을 쓴다 ── */

function useSnooze(api: NativeApi, copy: NsCopy) {
  const mounted = useMounted();
  const now = useNow();
  const muted = mounted && isMuted(api.native.mutedUntil, now);
  const untilText =
    muted && api.native.mutedUntil
      ? fill(copy.b1.muteUntil, { time: muteTimeLabel(api.native.mutedUntil, now, INTL_LOCALE[api.locale], api.native.timeZone) })
      : copy.b1.muteOffValue;
  return { muted, untilText };
}

/** 이 기기가 켜져 있고 잠깐 끄기 중이면 상태 카드가 「잠깐 꺼짐」 으로 바뀐다(카드 밖 줄은 숨김). */
function isSnoozedCard(push: WebPush, muted: boolean) {
  return statusCardState(push.state, muted) === "snoozed";
}

/* ── 상태 카드(결정 ②) ── */

export function StatusCard({ copy, push, api, showToast }: { copy: NsCopy; push: WebPush; api: NativeApi; showToast: ShowToast }) {
  const b1 = copy.b1;
  const snooze = useSnooze(api, copy);
  const snoozed = isSnoozedCard(push, snooze.muted);
  const [sent, setSent] = useState(false);
  useEffect(() => {
    if (!sent) return;
    const id = window.setTimeout(() => setSent(false), 2000);
    return () => window.clearTimeout(id);
  }, [sent]);

  const text = {
    loading: [b1.statusLoading, ""],
    unsupported: [b1.statusUnsupported, b1.statusUnsupportedHint],
    denied: [b1.statusDenied, b1.statusDeniedHint],
    off: [b1.statusOff, b1.statusOffHint],
    paused: [b1.statusPaused, b1.statusPausedHint],
    on: [b1.statusOn, b1.statusOnHint],
  }[push.state];

  const run = async (action: () => Promise<string>, okText: string) => {
    const outcome = await action();
    if (outcome === "failed") {
      haptic("error");
      showToast(copy.errors.failed, { tone: "error" });
      return;
    }
    if (outcome === "denied" || outcome === "paused") return; // 막힘 · 「받는 기기」에서 끈 기기 — 상태 카드 안내만
    haptic("success");
    showToast(okText);
  };

  const test = async () => {
    const ok = await push.testSend(b1.testTitle, b1.testBody);
    if (!ok) {
      haptic("error");
      showToast(b1.testFailed, { tone: "error" });
      return;
    }
    haptic("success");
    setSent(true);
  };

  if (snoozed) {
    return (
      <div className="ns-status" data-state="snoozed" id="ns-sec-status">
        <span aria-hidden="true" className="ns-status__icon">
          <BellOff />
        </span>
        <div aria-live="polite" className="ns-status__t">
          <b>{b1.statusSnoozed}</b>
          <span className="num">{snooze.untilText}</span>
        </div>
        <p className="ns-status__note">{b1.statusSnoozedHint}</p>
        <div className="ns-status__acts">
          <button aria-disabled={api.pending} className="ns-btn is-pri" onClick={() => !api.pending && api.saveMute(null)} type="button">
            {b1.muteResume}
          </button>
        </div>
      </div>
    );
  }

  const on = push.state === "on";
  return (
    <div className="ns-status" data-state={push.state} id="ns-sec-status">
      <span aria-hidden="true" className="ns-status__icon">
        {on ? <Bell /> : push.state === "paused" ? <CirclePause /> : <BellOff />}
      </span>
      <div aria-live="polite" className="ns-status__t">
        <b>{text[0]}</b>
        {text[1] ? <span>{text[1]}</span> : null}
      </div>
      {push.state === "off" || push.state === "paused" || on ? (
        <div className="ns-status__acts">
          {on ? (
            <>
              <button aria-disabled={push.busy} className="ns-btn" data-sent={sent ? "" : undefined} onClick={() => !push.busy && test()} type="button">
                {sent ? b1.testSent : b1.test}
              </button>
              <button aria-disabled={push.busy} className="ns-btn is-quiet" onClick={() => !push.busy && run(push.turnOff, b1.turnedOff)} type="button">
                {b1.turnOff}
              </button>
            </>
          ) : (
            <button aria-disabled={push.busy} className="ns-btn is-pri" onClick={() => !push.busy && run(push.turnOn, b1.turnedOn)} type="button">
              {b1.turnOn}
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}

/* ── 잠깐 끄기 ── */

export function MuteControl({ copy, api, push, variant }: { copy: NsCopy; api: NativeApi; push: WebPush; variant: "mobile" | "admin" }) {
  const b1 = copy.b1;
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const { muted, untilText } = useSnooze(api, copy);
  // 잠깐 꺼짐이 상태 카드 안에 보이면 카드 밖의 「…까지 꺼짐 · 다시 켜기」 는 겹치니 그리지 않는다.
  const inCard = isSnoozedCard(push, muted);

  const presets = (onPick: (preset: MutePreset) => void) =>
    PRESETS.map((preset) => {
      const blocked = preset === "work_end" && !api.native.workEndMuteAvailable;
      return (
        <button
          aria-describedby={blocked ? `${titleId}-we` : undefined}
          aria-disabled={blocked || api.pending}
          className="ns-row"
          key={preset}
          onClick={() => !blocked && !api.pending && onPick(preset)}
          type="button"
        >
          <span className="ns-row__t">
            <b>{b1.mutePresets[preset]}</b>
            {blocked ? <span id={`${titleId}-we`}>{b1.muteWorkEndUnavailable}</span> : null}
          </span>
        </button>
      );
    });

  const resume = muted ? (
    <button aria-disabled={api.pending} className="ns-btn is-pri" onClick={() => !api.pending && api.saveMute(null, () => setOpen(false))} type="button">
      {b1.muteResume}
    </button>
  ) : null;

  if (variant === "admin") {
    return (
      <div className="ns-block" id="ns-sec-mute">
        <h3 id={titleId}>{b1.muteTitle}</h3>
        <p className="ns-hint">{b1.muteHint}</p>
        {muted && !inCard ? (
          <div className="ns-mute-on">
            <b className="num">{untilText}</b>
            {resume}
          </div>
        ) : (
          <div className="ns-rows" role="group" aria-labelledby={titleId}>
            {presets((preset) => api.saveMute(preset))}
          </div>
        )}
      </div>
    );
  }

  if (inCard) return null;

  return (
    <div className="ns-block" id="ns-sec-mute">
      <div className="ns-rows">
        <div className="ns-rowwrap">
          <button aria-haspopup="dialog" className="ns-row" onClick={() => setOpen(true)} type="button">
            <span className="ns-row__t">
              <b>{b1.muteTitle}</b>
            </span>
            <span className={muted ? "ns-row__v num is-mute" : "ns-row__v is-quiet"}>
              <span>{untilText}</span>
              {muted ? null : <ChevronRight aria-hidden="true" />}
            </span>
          </button>
          {muted ? (
            <button aria-disabled={api.pending} className="ns-btn is-pri ns-rowwrap__act" onClick={() => !api.pending && api.saveMute(null)} type="button">
              {b1.muteResume}
            </button>
          ) : null}
        </div>
      </div>
      {open ? (
        <BottomSheet ariaLabelledBy={titleId} dismissDisabled={api.pending} onClose={() => setOpen(false)}>
          {({ close }) => (
            <div className="ns-sheet">
              <header>
                <h2 id={titleId}>{b1.muteTitle}</h2>
                <p>{b1.muteHint}</p>
              </header>
              <div className="ns-rows">{presets((preset) => api.saveMute(preset, close))}</div>
              {muted ? <div className="ns-sheet__foot">{resume}</div> : null}
            </div>
          )}
        </BottomSheet>
      ) : null}
    </div>
  );
}

/* ── 소리 · 진동 · 숫자 ── */

export function SoundPane({ copy, api, variant }: { copy: NsCopy; api: NativeApi; variant: "mobile" | "admin" }) {
  const b1 = copy.b1;
  const n = api.native;
  const id = useId();
  const soundOptions = SOUNDS.map((value) => ({ value, label: b1.soundsShort[value] }));
  return (
    <div className="ns-pane" id="ns-sec-sound">
      {variant === "admin" ? (
        <>
          <div className="ns-block">
            <h3 id={`${id}-ds`}>{b1.desktopSoundTitle}</h3>
            <SegmentedControl<DesktopSound>
              aria-describedby={`${id}-dsh`}
              aria-labelledby={`${id}-ds`}
              fullWidth
              onChange={(desktopSound) => api.saveStyle({ desktopSound })}
              options={(["off", "urgent", "immediate"] as const).map((value) => ({ value, label: b1.desktopSounds[value] }))}
              pending={api.pending}
              size="sm"
              value={n.desktopSound}
            />
            <p className="ns-hint" id={`${id}-dsh`}>
              {b1.desktopSoundHint}
            </p>
          </div>
          <div className="ns-block">
            <NsSwitch checked={n.tabBadge} disabled={api.pending} hint={b1.tabBadgeHint} label={b1.tabBadgeTitle} onChange={(tabBadge) => api.saveStyle({ tabBadge })} />
          </div>
        </>
      ) : null}
      <div className="ns-block">
        <h3 id={`${id}-b`}>{b1.badgeTitle}</h3>
        <SegmentedControl<BadgeCount>
          aria-describedby={`${id}-bh`}
          aria-labelledby={`${id}-b`}
          fullWidth
          onChange={(badgeCount) => api.saveStyle({ badgeCount })}
          options={(["unread", "off"] as const).map((value) => ({ value, label: b1.badgeCounts[value] }))}
          pending={api.pending}
          size="sm"
          value={n.badgeCount}
        />
        <p className="ns-hint" id={`${id}-bh`}>
          {b1.badgeHint}
        </p>
      </div>
      <div className="ns-block">
        <h3 id={`${id}-su`}>{b1.soundUrgentTitle}</h3>
        <SegmentedControl<NotificationSound>
          aria-labelledby={`${id}-su`}
          fullWidth
          onChange={(soundUrgent) => api.saveStyle({ soundUrgent })}
          options={soundOptions}
          pending={api.pending}
          size="sm"
          value={n.soundUrgent}
        />
        <h3 id={`${id}-sn`} style={{ marginTop: 16 }}>
          {b1.soundNormalTitle}
        </h3>
        <SegmentedControl<NotificationSound>
          aria-labelledby={`${id}-sn`}
          fullWidth
          onChange={(soundNormal) => api.saveStyle({ soundNormal })}
          options={soundOptions}
          pending={api.pending}
          size="sm"
          value={n.soundNormal}
        />
        <NsSwitch checked={n.vibrate} disabled={api.pending} hint={b1.vibrateHint} label={b1.vibrate} onChange={(vibrate) => api.saveStyle({ vibrate })} />
        <p className="ns-hint">{b1.appOnlyNote}</p>
      </div>
    </div>
  );
}

/* ── 미리보기 ── */

export function PreviewPane({ copy, api }: { copy: NsCopy; api: NativeApi }) {
  const b1 = copy.b1;
  const n = api.native;
  const name = useId();
  const ui = personalPreviewUi({
    companyLevel: n.company.previewLevel,
    companyLocked: n.company.previewLocked,
    myLevel: n.previewLevel,
    effective: n.effectivePreviewLevel,
  });
  const choices: Array<PreviewLevel | "company"> = ["company", ...PREVIEWS];
  return (
    <div className="ns-pane" id="ns-sec-preview">
      <div className="ns-block" role="radiogroup" aria-describedby={`${name}-h`} aria-labelledby={`${name}-t`}>
        <h3 className="sr-only" id={`${name}-t`}>{b1.previewTitle}</h3>
        <p className="ns-hint" id={`${name}-h`}>
          {ui.editable ? b1.previewHint : b1.previewLockedHint}
        </p>
        <div className="ns-choices">
          {choices.map((value) => {
            const on = value === ui.selected;
            const label = value === "company" ? fill(b1.previewCompany, { level: b1.previewLevels[n.company.previewLevel].label }) : b1.previewLevels[value].label;
            const desc = value === "company" ? b1.previewLevels[n.company.previewLevel].desc : b1.previewLevels[value].desc;
            const disabled = !ui.editable || api.pending;
            return (
              <label className={on ? "ns-choice is-on" : "ns-choice"} data-disabled={!ui.editable ? "" : undefined} key={value}>
                <input
                  checked={on}
                  disabled={!ui.editable}
                  name={name}
                  onChange={() => {
                    if (disabled || on) return;
                    api.saveStyle({ previewLevel: value === "company" ? null : value });
                  }}
                  type="radio"
                  value={value}
                />
                <span aria-hidden="true" className="ns-radio" />
                <span className="ns-choice__t">
                  <b>{label}</b>
                  <span>{desc}</span>
                </span>
              </label>
            );
          })}
        </div>
        {ui.overriddenByCompany ? (
          <p className="ns-hint" style={{ marginTop: 10 }}>
            {b1.previewMoreHiddenNote} {fill(b1.previewEffective, { level: b1.previewLevels[n.effectivePreviewLevel].label })}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/* ── 내 기기 ── */

type DevicesLoad = { status: "loading" } | { status: "failed" } | { status: "ok"; devices: PushDeviceSummary[] };

export function DevicesPane({
  copy,
  push,
  locale,
  timeZone,
  showToast,
}: {
  copy: NsCopy;
  push: WebPush;
  locale: NsLocale;
  /** 회사 시간대(회사 설정) — 「마지막 사용」 날짜를 이 시간대로. */
  timeZone: string;
  showToast: ShowToast;
}) {
  const b1 = copy.b1;
  const [load, setLoad] = useState<DevicesLoad>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [pending, startTransition] = useTransition();
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const ready = push.state !== "loading";
  const endpoint = push.endpoint;

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    listPushDevices({ currentEndpoint: endpoint })
      .then((res) => {
        if (alive) setLoad(res.ok ? { status: "ok", devices: res.devices } : { status: "failed" });
      })
      .catch(() => alive && setLoad({ status: "failed" }));
    return () => {
      alive = false;
    };
  }, [ready, endpoint, attempt, push.state]);

  const patchLocal = (id: string, patch: Partial<PushDeviceSummary> | null) =>
    setLoad((cur) =>
      cur.status !== "ok"
        ? cur
        : { status: "ok", devices: patch === null ? cur.devices.filter((d) => d.id !== id) : cur.devices.map((d) => (d.id === id ? { ...d, ...patch } : d)) },
    );

  const update = (device: PushDeviceSummary, input: { enabled?: boolean; label?: string | null; levelFilter?: DeviceLevelFilter }, after?: () => void) => {
    const previous = device;
    patchLocal(device.id, input);
    startTransition(async () => {
      const res = await updatePushDevice({ deviceId: device.id, ...input });
      if (!res.ok) {
        patchLocal(device.id, previous);
        haptic("error");
        showToast(errorKeyText(copy, res.errorKey), { tone: "error" });
        return;
      }
      haptic("success");
      showToast(b1.deviceSaved);
      after?.();
    });
  };

  const remove = (id: string) => {
    startTransition(async () => {
      const res = await removePushDevice({ deviceId: id });
      setRemoving(null);
      if (!res.ok) {
        haptic("error");
        showToast(errorKeyText(copy, res.errorKey), { tone: "error" });
        return;
      }
      patchLocal(id, null);
      haptic("success");
      showToast(b1.deviceRemoved);
    });
  };

  const lastSeenText = (iso: string | null) => {
    const date = iso ? deviceLastSeenLabel(iso, INTL_LOCALE[locale], timeZone) : null;
    return date ? fill(b1.deviceLastSeen, { date }) : null;
  };

  let body: React.ReactNode;
  if (load.status === "loading") body = <p className="ns-hint">{b1.statusLoading}</p>;
  else if (load.status === "failed")
    body = (
      <div className="ns-mute-on">
        <span className="ns-hint">{b1.devicesLoadFailed}</span>
        <button className="ns-btn" onClick={() => setAttempt((a) => a + 1)} type="button">
          {b1.retry}
        </button>
      </div>
    );
  else if (!load.devices.length) body = <p className="ns-hint">{b1.devicesEmpty}</p>;
  else {
    const counts = deviceCounts(load.devices);
    body = (
      <>
        <p className="ns-hint num">{fill(b1.devicesCount, counts)}</p>
        <ul className="ns-devices">
          {sortDevices(load.devices).map((device) => {
            const row = deviceRowState(device);
            const editing = renaming?.id === device.id;
            return (
              <li className="ns-dev" data-off={row.enabled ? undefined : ""} key={device.id}>
                <div className="ns-dev__hd">
                  <span className="ns-dev__t">
                    <b>
                      {row.name ?? b1.unknownDevice}
                      {row.isThisDevice ? <span className="ns-tag">{b1.thisDevice}</span> : null}
                      {!row.enabled ? <span className="ns-tag is-grey">{b1.deviceOff}</span> : null}
                    </b>
                    <span>
                      {[row.detail, lastSeenText(row.lastSeenAt)].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  {row.isThisDevice ? null : (
                    <label className="ns-switch ns-switch--bare">
                      <input
                        aria-label={`${b1.deviceOn} · ${row.name ?? b1.unknownDevice}`}
                        checked={row.enabled}
                        disabled={pending}
                        onChange={(e) => update(device, { enabled: e.target.checked })}
                        role="switch"
                        type="checkbox"
                      />
                      <span aria-hidden="true" className="ns-track" />
                    </label>
                  )}
                </div>
                <SegmentedControl<DeviceLevelFilter>
                  aria-label={`${b1.deviceFilterLabel} · ${row.name ?? b1.unknownDevice}`}
                  fullWidth
                  onChange={(levelFilter) => update(device, { levelFilter })}
                  options={(["all", "urgent_only"] as const).map((value) => ({ value, label: b1.deviceFilters[value], disabled: row.filterDisabled }))}
                  pending={pending}
                  size="sm"
                  value={row.levelFilter}
                />
                {editing ? (
                  <form
                    className="ns-dev__rename"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (pending) return;
                      update(device, { label: renaming.value.trim() || null }, () => setRenaming(null));
                    }}
                  >
                    <label className="ns-field">
                      <span>{b1.deviceNameLabel}</span>
                      <input
                        autoFocus
                        className="ns-input"
                        maxLength={60}
                        onChange={(e) => setRenaming({ id: device.id, value: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") setRenaming(null);
                        }}
                        value={renaming.value}
                      />
                    </label>
                    <div className="ns-actions">
                      <button className="ns-btn" onClick={() => setRenaming(null)} type="button">
                        {copy.cancel}
                      </button>
                      <button aria-disabled={pending} className="ns-btn is-pri" type="submit">
                        {b1.deviceRenameSave}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="ns-dev__acts">
                    <button className="ns-btn is-quiet" onClick={() => setRenaming({ id: device.id, value: device.label ?? "" })} type="button">
                      {b1.deviceRename}
                    </button>
                    {row.canRemove ? (
                      <button className="ns-btn is-quiet is-danger" onClick={() => setRemoving(device.id)} type="button">
                        {b1.deviceRemove}
                      </button>
                    ) : (
                      <span className="ns-hint">{b1.deviceThisNote}</span>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </>
    );
  }

  return (
    <div className="ns-pane" id="ns-sec-devices">
      <div className="ns-block">
        <h3 className="sr-only">{b1.devicesTitle}</h3>
        <p className="ns-hint">{b1.devicesHint}</p>
        {body}
      </div>
      {removing ? (
        <NsConfirm
          body={b1.deviceRemoveBody}
          cancelLabel={copy.cancel}
          confirmLabel={b1.deviceRemove}
          onCancel={() => setRemoving(null)}
          onConfirm={() => remove(removing)}
          pending={pending}
          title={b1.deviceRemoveTitle}
        />
      ) : null}
    </div>
  );
}

/* ── 모바일 「자세히」 줄들 ── */

export type NsSub = "sound" | "preview" | "devices" | "company";
export const NS_SUBS: readonly NsSub[] = ["sound", "preview", "devices", "company"];
export const isNsSub = (value: string | null): value is NsSub => !!value && (NS_SUBS as readonly string[]).includes(value);

export function MoreGroup({ copy, api, active, onOpen }: { copy: NsCopy; api: NativeApi; active: NsSub | null; onOpen: (sub: NsSub) => void }) {
  const b1 = copy.b1;
  const [open, setOpen] = useState(active === "sound" || active === "preview" || active === "devices");
  const bodyId = useId();
  const rows: Array<{ sub: NsSub; title: string; value: string }> = [
    { sub: "sound", title: b1.soundTitle, value: fill(b1.soundSummary, { sound: b1.sounds[api.native.soundUrgent] }) },
    { sub: "preview", title: b1.previewTitle, value: b1.previewLevels[api.native.effectivePreviewLevel].label },
    { sub: "devices", title: b1.devicesTitle, value: "" },
  ];
  return (
    <div className="ns-block ns-more">
      <button aria-controls={bodyId} aria-expanded={open} className="ns-more__hd" onClick={() => setOpen((o) => !o)} type="button">
        <MoreHorizontal aria-hidden="true" />
        <span>{b1.moreTitle}</span>
        <ChevronRight aria-hidden="true" className="ns-more__chev" />
      </button>
      <div className="ns-rows" hidden={!open} id={bodyId}>
        {rows.map((row) => (
          <button className={active === row.sub ? "ns-row is-on" : "ns-row"} key={row.sub} onClick={() => onOpen(row.sub)} type="button">
            <span className="ns-row__t">
              <b>{row.title}</b>
            </span>
            <span className="ns-row__v">
              {row.value ? <span>{row.value}</span> : null}
              <ChevronRight aria-hidden="true" />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
