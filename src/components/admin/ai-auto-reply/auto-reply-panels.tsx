"use client";

import { useId, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { AdminTimePicker } from "@/components/admin/shared/admin-time-picker";
import { useAdminPanelA11y } from "@/components/admin/shared/use-admin-panel-a11y";
import {
  AUTO_REPLY_CHANNELS,
  AUTO_REPLY_DAYS,
  AUTO_REPLY_STAGES,
  type AutoReplyBuilding,
  type AutoReplyBuildingInput,
  type AutoReplyConditions,
  type AutoReplyDayHours,
  type AutoReplySchedule,
  type AutoReplyTopic,
} from "@/lib/ai/auto-reply-types";
import type { AiAutoReplyCopy } from "@/lib/ai-auto-reply-i18n";
import { ArCheck, ArRadioCard, ArSwitch } from "./auto-reply-parts";
import {
  allLikeMonday,
  DEFAULT_RANGE,
  buildingCell,
  buildingInput,
  buildingTopics,
  draftPatch,
  draftedInput,
  isEmptyPatch,
  channelText,
  crossesMidnight,
  fill,
  sameInput,
  scheduleProblem,
  scheduleText,
  stageText,
  timezoneName,
  toggleIn,
  waitChoices,
  waitText,
  weeklyDays,
  withDay,
  type BuildingDraft,
} from "./auto-reply-view";

/** 오른쪽 패널 껍데기 — 공용 `.panel`(지식베이스 패널과 같은 폭 · 머리 · 발). 스크림 없는 비모달. */
function PanelShell({
  kicker,
  title,
  label,
  closeLabel,
  onClose,
  foot,
  children,
}: {
  kicker: string;
  title: string;
  /** 읽어 주는 이름(머리말 + 제목). */
  label: string;
  closeLabel: string;
  onClose: () => void;
  foot?: ReactNode;
  children: ReactNode;
}) {
  // 시각 고르기는 Esc 를 막지 않는다 — 열린 채 누른 Esc 는 그 팝업만 닫고 패널은 남긴다.
  const panelRef = useAdminPanelA11y<HTMLElement>(() => {
    if (document.querySelector(".ar-panel .atp__pop")) return;
    onClose();
  });
  return (
    <aside className="panel kb-panel ar-panel" ref={panelRef} role="dialog" tabIndex={-1} aria-label={label}>
      <div className="panel__h">
        <div className="panel__top">
          <span className="panel__kicker">{kicker}</span>
          <button type="button" className="panel__x" aria-label={closeLabel} onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </div>
        <h2 className="kb-panel__title">{title}</h2>
      </div>
      <div className="panel__body">{children}</div>
      {foot ? <div className="panel__foot">{foot}</div> : null}
    </aside>
  );
}

/** 시간 정하기 — 항상 / 요일마다. 시간 패널과 건물 패널이 같이 쓴다. */
export function ScheduleEditor({
  value,
  copy,
  disabled = false,
  onChange,
}: {
  value: AutoReplySchedule;
  copy: AiAutoReplyCopy;
  disabled?: boolean;
  onChange: (next: AutoReplySchedule) => void;
}) {
  const name = useId();
  const s = copy.schedule;
  const days = weeklyDays(value);
  const problem = scheduleProblem(value);
  const kinds = [
    { value: "all", label: s.allDay },
    { value: "range", label: s.range },
    { value: "off", label: s.off },
  ];

  function setKind(day: (typeof AUTO_REPLY_DAYS)[number], kind: string) {
    const hours: AutoReplyDayHours = kind === "range" ? DEFAULT_RANGE : kind === "off" ? { kind: "off" } : { kind: "all" };
    onChange(withDay(value, day, hours));
  }

  return (
    <div className="ar-sched">
      <div className="ar-radios" role="radiogroup" aria-label={copy.timePanel.groupAria}>
        <ArRadioCard
          name={name}
          checked={value.mode === "always"}
          title={s.always}
          desc={copy.timePanel.alwaysDesc}
          disabled={disabled}
          onSelect={() => onChange({ mode: "always" })}
        />
        <ArRadioCard
          name={name}
          checked={value.mode === "weekly"}
          title={copy.timePanel.weekly}
          desc={copy.timePanel.weeklyDesc}
          disabled={disabled}
          onSelect={() => onChange({ mode: "weekly", days })}
        />
      </div>
      {value.mode === "weekly" ? (
        <div className="ar-days">
          {AUTO_REPLY_DAYS.map((day) => {
            const hours = days[day];
            const dayName = copy.days[day];
            return (
              <div className="ar-day" key={day}>
                <span className="ar-day__name">{dayName}</span>
                <div className="ar-day__kind">
                  <AdmDropdown
                    options={kinds}
                    value={hours.kind}
                    onChange={(kind) => setKind(day, kind)}
                    ariaLabel={fill(s.kindAria, { day: dayName })}
                    disabled={disabled}
                  />
                </div>
                {hours.kind === "range" ? (
                  <div className="ar-day__range">
                    <AdminTimePicker
                      value={hours.from}
                      onChange={(from) => onChange(withDay(value, day, { ...hours, from }))}
                      ariaLabel={fill(s.from, { day: dayName })}
                      disabled={disabled}
                    />
                    <span aria-hidden="true">–</span>
                    <AdminTimePicker
                      value={hours.to}
                      onChange={(to) => onChange(withDay(value, day, { ...hours, to }))}
                      ariaLabel={fill(s.to, { day: dayName })}
                      disabled={disabled}
                    />
                    {crossesMidnight(hours) ? <span className="ar-day__next">{fill(s.nextDay, { time: hours.to })}</span> : null}
                  </div>
                ) : null}
              </div>
            );
          })}
          {disabled || sameInput(value, allLikeMonday(value)) ? null : (
            <button type="button" className="ar-link ar-days__copy" onClick={() => onChange(allLikeMonday(value))}>
              {copy.timePanel.copyMonday}
            </button>
          )}
        </div>
      ) : null}
      {problem ? (
        <p className="ar-note" data-tone="error" role="alert">
          {copy.timePanel.sameTime}
        </p>
      ) : null}
    </div>
  );
}

/** 운영 조건 › AI가 답하는 시간. 「저장」을 눌러야 반영된다(요일 일곱 줄을 한 번에 고치니까). */
export function TimePanel({
  schedule,
  timezone,
  locale,
  copy,
  editable,
  onSave,
  onClose,
}: {
  schedule: AutoReplySchedule;
  timezone: string;
  locale: string;
  copy: AiAutoReplyCopy;
  editable: boolean;
  /** `done(ok)` — 저장이 끝나면 불린다. 성공하면 바깥이 이 패널을 닫고, 실패하면 고친 내용을 그대로 둔다. */
  onSave: (next: AutoReplySchedule, done: (ok: boolean) => void) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<AutoReplySchedule | null>(null);
  const [saving, setSaving] = useState(false);
  const shown = draft ?? schedule;
  const dirty = !sameInput(shown, schedule);
  return (
    <PanelShell
      kicker={copy.timePanel.kicker}
      title={copy.timePanel.title}
      label={fill(copy.format.pair, { a: copy.timePanel.kicker, b: copy.timePanel.title })}
      closeLabel={copy.panel.close}
      onClose={onClose}
      foot={
        editable ? (
          <>
            <button type="button" className="gm-btn" onClick={onClose}>
              {copy.panel.cancel}
            </button>
            <button
              type="button"
              className="gm-btn gm-btn--primary"
              disabled={!dirty || saving || scheduleProblem(shown) !== null}
              onClick={() => {
                setSaving(true);
                onSave(shown, () => setSaving(false));
              }}
            >
              {saving ? copy.panel.saving : copy.panel.save}
            </button>
          </>
        ) : null
      }
    >
      <ScheduleEditor value={shown} copy={copy} disabled={!editable} onChange={setDraft} />
      <p className="ar-note">{fill(copy.timePanel.tzNote, { tz: timezoneName(timezone, locale) })}</p>
    </PanelShell>
  );
}

type OwnKey = "time" | "channel" | "stage";

/** 건물별 › 한 건물. 초안을 고친 뒤 「저장」. */
export function BuildingPanel({
  building,
  topics,
  company,
  copy,
  editable,
  onSave,
  onClose,
}: {
  building: AutoReplyBuilding;
  topics: readonly AutoReplyTopic[];
  company: AutoReplyConditions;
  copy: AiAutoReplyCopy;
  editable: boolean;
  /** 고친 칸만 보낸다. `done(ok)` — 저장이 끝나면 불린다. 성공하면 바깥이 이 패널을 닫고, 실패하면 초안이 남는다. */
  onSave: (patch: Partial<AutoReplyBuildingInput>, done: (ok: boolean) => void) => void;
  onClose: () => void;
}) {
  // 초안은 사용자가 고친 칸만 든다 — 나머지는 늘 최신 서버 값이라, 표에서 같은 건물을 바꿔도 초안이 사라지지 않는다.
  const saved = buildingInput(building);
  const [edits, setEdits] = useState<BuildingDraft>({});
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState<OwnKey | null>(null);
  const draft = draftedInput(saved, edits);
  const patch = draftPatch(saved, edits);
  const setDraft = (change: BuildingDraft) => setEdits((current) => ({ ...current, ...change, topics: { ...current.topics, ...change.topics } }));

  const p = copy.panel;
  const shown = buildingTopics(topics);
  const own = draft.schedule !== null || draft.waitMinutes !== null || draft.channels !== null || draft.stages !== null;
  const dirty = !isEmptyPatch(patch);
  const problem = draft.schedule ? scheduleProblem(draft.schedule) : null;
  const waitValue = draft.waitMinutes === null ? "default" : String(draft.waitMinutes);

  // 보기만 권한도 펼쳐 볼 수 있다 — 안의 칸만 잠긴다.
  function ownRow(key: OwnKey, label: string, value: string, isOwn: boolean, editor: ReactNode, note: string | null = null) {
    const expanded = open === key;
    return (
      <div className="ar-own">
        <div className="ar-own__row">
          <span className="ar-own__label">{label}</span>
          <button
            type="button"
            className="ar-own__val"
            data-own={isOwn || undefined}
            aria-expanded={expanded}
            aria-label={fill(copy.format.labelValue, { label, value })}
            onClick={() => setOpen(expanded ? null : key)}
          >
            {value}
          </button>
        </div>
        {expanded ? <div className="ar-own__edit">{editor}</div> : null}
        {note ? <p className="ar-note ar-own__note">{note}</p> : null}
      </div>
    );
  }

  const channels = draft.channels ?? company.channels;
  const stages = draft.stages ?? company.stages;

  return (
    <PanelShell
      kicker={p.kicker}
      title={building.name}
      label={fill(copy.format.pair, { a: p.kicker, b: building.name })}
      closeLabel={p.close}
      onClose={onClose}
      foot={
        editable ? (
          <>
            <button type="button" className="gm-btn" onClick={onClose}>
              {p.cancel}
            </button>
            <button
              type="button"
              className="gm-btn gm-btn--primary"
              disabled={!dirty || saving || problem !== null}
              onClick={() => {
                setSaving(true);
                onSave(patch, () => setSaving(false));
              }}
            >
              {saving ? p.saving : p.save}
            </button>
          </>
        ) : null
      }
    >
      <section className="ar-psec">
        <div className="ar-pline">
          <strong>{p.auto}</strong>
          <ArSwitch checked={draft.enabled} label={fill(copy.buildings.autoAria, { name: building.name })} disabled={!editable} onChange={(enabled) => setDraft({ enabled })} />
        </div>
      </section>

      <section className="ar-psec">
        <h3 className="ar-psec__h">{p.topics}</h3>
        {shown.length === 0 ? (
          <p className="ar-note">{p.noTopics}</p>
        ) : (
          <ul className="ar-plist">
            {shown.map((topic) => {
              const cell = buildingCell({ ...draft, id: building.id, enabled: true }, topic);
              return (
                <li key={topic.key}>
                  {cell === "no_answer" ? (
                    <div className="ar-ptopic" data-off="">
                      <span className="ar-ptopic__name">{topic.name}</span>
                      <span className="ar-ptopic__sub">{copy.buildings.noAnswer}</span>
                    </div>
                  ) : (
                    <label className="ar-ptopic">
                      <ArCheck
                        checked={cell === "on"}
                        label={topic.name}
                        disabled={!editable || !draft.enabled}
                        onChange={(included) => setDraft({ topics: { [topic.key]: included } })}
                      />
                      <span className="ar-ptopic__name">{topic.name}</span>
                      {cell === "excluded" ? <span className="ar-ptopic__sub">{p.excluded}</span> : null}
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="ar-psec">
        <h3 className="ar-psec__h">{p.own}</h3>
        <div className="ar-owns">
          {ownRow(
            "time",
            p.time,
            draft.schedule ? scheduleText(draft.schedule, copy.schedule) : p.companyDefault,
            draft.schedule !== null,
            <ScheduleEditor value={draft.schedule ?? company.schedule} copy={copy} disabled={!editable} onChange={(schedule) => setDraft({ schedule })} />,
          )}
          {ownRow(
            "channel",
            p.channel,
            draft.channels ? channelText(AUTO_REPLY_CHANNELS, draft.channels, copy) : p.companyDefault,
            draft.channels !== null,
            <div className="ar-checks">
              {AUTO_REPLY_CHANNELS.map((channel) => (
                <label className="ar-checkline" key={channel}>
                  <ArCheck
                    checked={channels.includes(channel)}
                    label={copy.channels[channel]}
                    disabled={!editable}
                    onChange={(on) => setDraft({ channels: toggleIn(AUTO_REPLY_CHANNELS, channels, channel, on) })}
                  />
                  <span>{copy.channels[channel]}</span>
                </label>
              ))}
            </div>,
            channels.length === 0 ? p.noChannels : null,
          )}
          <div className="ar-own">
            <div className="ar-own__row">
              <span className="ar-own__label">{p.wait}</span>
              <div className="ar-own__dd" data-own={draft.waitMinutes !== null || undefined}>
                <AdmDropdown
                  options={[{ value: "default", label: p.companyDefault }, ...waitChoices(draft.waitMinutes).map((n) => ({ value: String(n), label: waitText(n, copy.wait) }))]}
                  value={waitValue}
                  onChange={(next) => setDraft({ waitMinutes: next === "default" ? null : Number(next) })}
                  ariaLabel={p.wait}
                  disabled={!editable}
                />
              </div>
            </div>
          </div>
          {ownRow(
            "stage",
            p.stage,
            draft.stages ? stageText(AUTO_REPLY_STAGES, draft.stages, copy) : p.companyDefault,
            draft.stages !== null,
            <div className="ar-checks">
              {AUTO_REPLY_STAGES.map((stage) => (
                <label className="ar-checkline" key={stage}>
                  <ArCheck
                    checked={stages.includes(stage)}
                    label={copy.stages[stage]}
                    disabled={!editable}
                    onChange={(on) => setDraft({ stages: toggleIn(AUTO_REPLY_STAGES, stages, stage, on) })}
                  />
                  <span>{copy.stages[stage]}</span>
                </label>
              ))}
            </div>,
            stages.length === 0 ? p.noStages : null,
          )}
        </div>
        {own && editable ? (
          <button
            type="button"
            className="ar-link"
            onClick={() => {
              setOpen(null);
              setDraft({ schedule: null, waitMinutes: null, channels: null, stages: null });
            }}
          >
            {p.reset}
          </button>
        ) : null}
      </section>
    </PanelShell>
  );
}

/** 주제 › 항상 직원이 답변 — 회사가 고르는 주제. 제품이 정한 주제는 켜진 채 잠겨 있다. */
export function StaffPanel({
  topics,
  pending,
  copy,
  editable,
  onToggle,
  onClose,
}: {
  topics: readonly AutoReplyTopic[];
  /** 저장 중인 값(주제 key → 고른 값). 끝나면 서버 값으로 다시 그린다. */
  pending: Readonly<Record<string, boolean>>;
  copy: AiAutoReplyCopy;
  editable: boolean;
  onToggle: (topicKey: string, staffOnly: boolean) => void;
  onClose: () => void;
}) {
  const s = copy.staffPanel;
  return (
    <PanelShell kicker={s.kicker} title={s.title} label={fill(copy.format.pair, { a: s.kicker, b: s.title })} closeLabel={copy.panel.close} onClose={onClose}>
      <p className="ar-note">{s.body}</p>
      <ul className="ar-plist">
        {topics.map((topic) => {
          const fixed = topic.state === "staff_only" && !topic.companyRule;
          const on = pending[topic.key] ?? topic.state === "staff_only";
          return (
            <li key={topic.key}>
              <div className="ar-pline">
                <span className="ar-pline__text">
                  <strong>{topic.name}</strong>
                  {fixed ? <span className="ar-ptopic__sub">{s.fixedNote}</span> : null}
                </span>
                <ArSwitch checked={on} label={fill(copy.format.pair, { a: topic.name, b: s.fixed })} disabled={!editable || fixed} onChange={(next) => onToggle(topic.key, next)} />
              </div>
            </li>
          );
        })}
      </ul>
    </PanelShell>
  );
}
