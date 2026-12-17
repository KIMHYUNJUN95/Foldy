"use client";

/**
 * 설정 › 현장 · QR 위 「이른 출근 막기」 상자(24 · 시안 P1, 2026-12-17) — 회사 전체 설정.
 * 바꾼 뒤 「저장」을 눌러야 적용된다(저장 · 실패 알림은 다른 설정처럼 화면 맨 위 한 줄).
 */
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { ChevronRight, Minus, Plus } from "lucide-react";
import { haptic } from "@/lib/haptics";
import {
  dayMinutesLabel,
  EARLY_CLOCK_IN_OPEN_MINUTES_MAX,
  LATE_GRACE_MINUTES_MAX,
  type EarlyClockInSettings as Settings,
} from "@/lib/attendance-first-start";
import type { Dictionary } from "@/lib/i18n";
import { FALLBACK_FIRST_START_MINUTES } from "@/lib/work-conditions";

type Copy = Dictionary["admin"]["settings"]["earlyClockIn"];

/** 근무 조건을 넣는 곳 — 회사 기본 줄이 맨 위에 있는 탭. */
const WORK_CONDITIONS_HREF = "/admin/cleaning-assign/settings?tab=people";

/** 저장하는 동안 스위치 · 숫자 · 취소를 함께 잠근다 — 보낸 뒤 바꾼 값은 저장되지 않고 사라지기 때문. */
function PendingLock({ children }: { children: ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <fieldset disabled={pending} className="eci__lock">
      {children}
    </fieldset>
  );
}

function SaveButton({ copy }: { copy: Copy }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="stw-btn is-pri" disabled={pending} aria-busy={pending}>
      {pending ? copy.saving : copy.save}
    </button>
  );
}

function Stepper({ title, hint, value, text, max, disabled, copy, onChange }: {
  title: string;
  hint: string;
  value: number;
  text: string;
  max: number;
  disabled: boolean;
  copy: Copy;
  onChange: (next: number) => void;
}) {
  return (
    <div className="eci__row" role="group" aria-label={title}>
      <div className="eci__t">
        <h4>{title}</h4>
        <p>{hint}</p>
      </div>
      <div className="eci__step">
        <button type="button" aria-label={`${title} · ${copy.decrease}`} disabled={disabled || value <= 0} onClick={() => onChange(value - 1)}>
          <Minus aria-hidden="true" />
        </button>
        <output aria-live="polite">{text}</output>
        <button type="button" aria-label={`${title} · ${copy.increase}`} disabled={disabled || value >= max} onClick={() => onChange(value + 1)}>
          <Plus aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function EarlyClockInSettings({ action, copy, settings, members, canOpenWorkConditions }: {
  action: (formData: FormData) => void | Promise<void>;
  copy: Copy;
  /** null = 못 읽음 — 모르는 값 위에 저장하지 않게 칸을 그리지 않는다. */
  settings: Settings | null;
  /** 근무 조건이 없어 마지막 기본값으로 막히는 사람. null = 못 읽음. */
  members: { userId: string; name: string; startMinutes: number }[] | null;
  canOpenWorkConditions: boolean;
}) {
  return (
    <section className="eci" aria-labelledby="eci-title">
      <p className="eci__scope">{copy.scope}</p>
      {settings ? (
        // 저장하고 돌아오면 새 값으로 다시 시작한다.
        <SettingsForm
          key={`${settings.enabled}-${settings.openMinutes}-${settings.graceMinutes}`}
          action={action}
          copy={copy}
          settings={settings}
          members={members}
          canOpenWorkConditions={canOpenWorkConditions}
        />
      ) : (
        <>
          <h3 id="eci-title">{copy.title}</h3>
          <p className="eci__fail" role="status">{copy.loadFailed}</p>
        </>
      )}
    </section>
  );
}

function SettingsForm({ action, copy, settings, members, canOpenWorkConditions }: {
  action: (formData: FormData) => void | Promise<void>;
  copy: Copy;
  settings: Settings;
  members: { userId: string; name: string; startMinutes: number }[] | null;
  canOpenWorkConditions: boolean;
}) {
  const [enabled, setEnabled] = useState(settings.enabled);
  const [open, setOpen] = useState(settings.openMinutes);
  const [grace, setGrace] = useState(settings.graceMinutes);
  const [listOpen, setListOpen] = useState(false);
  const dirty = enabled !== settings.enabled || open !== settings.openMinutes || grace !== settings.graceMinutes;
  const defaultTime = dayMinutesLabel(FALLBACK_FIRST_START_MINUTES);
  const order = [copy.orderApplication, copy.orderAssignment, copy.orderWorkConditions, copy.orderDefault.replace("{time}", defaultTime)];
  const [blockedBefore, blockedAfter] = splitCount(copy.blockedCount);

  return (
    <form action={action}>
      <input type="hidden" name="enabled" value={enabled ? "1" : "0"} />
      <input type="hidden" name="openMinutes" value={open} />
      <input type="hidden" name="lateGraceMinutes" value={grace} />
      <PendingLock>
        <div className="eci__head">
          <h3 id="eci-title">
            {copy.title} <span>{enabled ? copy.on : copy.off}</span>
          </h3>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-labelledby="eci-title"
            className={`switch${enabled ? " on" : ""}`}
            onClick={() => {
              haptic("light");
              setEnabled(!enabled);
            }}
          >
            <span className="switch__k" aria-hidden="true" />
          </button>
        </div>
        <p className="eci__intro">{copy.intro}</p>

        <div className="eci__body">
          <div className="eci__order">
            <h4>{copy.orderTitle}</h4>
            <ol>
              {order.map((label, index) => (
                <li key={label}>
                  <span>{label}</span>
                  {index < order.length - 1 ? <ChevronRight aria-hidden="true" /> : null}
                </li>
              ))}
            </ol>
          </div>
          <Stepper
            title={copy.openTitle}
            hint={open === 0 ? copy.openHintZero : copy.openHint.replace("{n}", String(open))}
            value={open}
            text={open === 0 ? copy.openValueZero : copy.openValue.replace("{n}", String(open))}
            max={EARLY_CLOCK_IN_OPEN_MINUTES_MAX}
            disabled={!enabled}
            copy={copy}
            onChange={setOpen}
          />
          <Stepper
            title={copy.graceTitle}
            hint={copy.graceHint}
            value={grace}
            text={copy.graceValue.replace("{n}", String(grace))}
            max={LATE_GRACE_MINUTES_MAX}
            disabled={!enabled}
            copy={copy}
            onChange={setGrace}
          />
        </div>

        {members === null ? (
          <p className="eci__fail" role="status">{copy.membersFailed}</p>
        ) : members.length > 0 ? (
          <div className="eci__warn">
            <div className="eci__warn-h">
              <p className="eci__warn-t">
                {copy.blocked.replace("{time}", defaultTime)}{" "}
                <button type="button" aria-expanded={listOpen} aria-controls="eci-members" onClick={() => setListOpen(!listOpen)}>
                  {blockedBefore}
                  {members.length}
                  {blockedAfter}
                </button>
              </p>
              {canOpenWorkConditions ? (
                <Link className="stw-link" href={WORK_CONDITIONS_HREF}>
                  {copy.blockedLink}
                </Link>
              ) : null}
            </div>
            <p>{enabled ? copy.blockedNote : copy.blockedNoteOff}</p>
            <ul id="eci-members" hidden={!listOpen}>
              {members.map((member) => (
                <li key={member.userId}>
                  <span>{member.name}</span>
                  <span>{copy.memberDefault.replace("{time}", dayMinutesLabel(member.startMinutes))}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <p className="eci__self">{copy.selfOnly}</p>

        {dirty ? (
          <div className="eci__foot">
            <span role="status">{copy.unsaved}</span>
            <button
              type="button"
              className="stw-btn is-gray"
              onClick={() => {
                setEnabled(settings.enabled);
                setOpen(settings.openMinutes);
                setGrace(settings.graceMinutes);
              }}
            >
              {copy.cancel}
            </button>
            <SaveButton copy={copy} />
          </div>
        ) : null}
      </PendingLock>
    </form>
  );
}

function splitCount(template: string): [string, string] {
  const [before = "", after = ""] = template.split("{n}");
  return [before, after];
}
