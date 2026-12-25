"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { X } from "lucide-react";
import { AI_SETTINGS_PATH } from "@/components/admin/ai-setup/ai-pause";
import { AI_SETUP_PATH } from "@/components/admin/ai-setup/ai-setup-view";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { rowActivateProps } from "@/components/admin/shared/row-activate";
import {
  AUTO_REPLY_CHANNELS,
  AUTO_REPLY_LIMITS,
  AUTO_REPLY_MODES,
  AUTO_REPLY_PRESETS,
  AUTO_REPLY_STAGES,
  type AutoReplyBuildingInput,
  type AutoReplyConditions,
  type AutoReplyMode,
  type AutoReplyPreset,
  type AutoReplyTopic,
  type AutoReplyView,
} from "@/lib/ai/auto-reply-types";
import type { AiAutoReplyCopy } from "@/lib/ai-auto-reply-i18n";
import type { Locale } from "@/lib/i18n";
import { ArCheck, ArModeSelect, ArRadioCard, ArRow, ArSwitch, type ArModeOption } from "./auto-reply-parts";
import {
  addHandoffWord,
  autoLock,
  autoLockText,
  buildingCell,
  buildingTopics,
  channelText,
  compareHref,
  compareLinkId,
  compareProgress,
  fill,
  groupTopics,
  hasComparisons,
  isComposingKey,
  joinList,
  modeButtonId,
  scheduleText,
  stoppedText,
  toggleIn,
  waitChoices,
  waitText,
  withTopic,
} from "./auto-reply-view";

/** 지식베이스 — 답변을 등록하는 곳. */
export const KB_PATH = "/admin/ai-replies";
/** AI 세팅 2단계(회사 소개 · 안내 문구) — 안내 문구를 고치는 기존 화면. */
const DISCLOSURE_EDIT_PATH = `${AI_SETUP_PATH}?step=2`;

// ── 처음 시작 ────────────────────────────────────────────────────────────────

export function StartScreen({
  copy,
  aiOn,
  canManage,
  supportMode,
  starting,
  onStart,
}: {
  copy: AiAutoReplyCopy;
  aiOn: boolean;
  canManage: boolean;
  supportMode: boolean;
  starting: boolean;
  onStart: (preset: AutoReplyPreset) => void;
}) {
  const [preset, setPreset] = useState<AutoReplyPreset>("late");
  const name = useId();
  const s = copy.start;
  const can = aiOn && canManage && !supportMode;
  return (
    <div className="ar ar--start">
      <header className="ar-head">
        <div className="ar-head__text">
          <h2>{s.title}</h2>
          <p>{s.body}</p>
        </div>
      </header>
      <div className="ar-w ar-w--narrow">
        <div className="ar-radios" role="radiogroup" aria-label={s.groupAria}>
          {AUTO_REPLY_PRESETS.map((value) => (
            <ArRadioCard
              key={value}
              name={name}
              checked={preset === value}
              title={s.presets[value].title}
              desc={s.presets[value].desc}
              badge={value === "late" ? s.recommended : undefined}
              disabled={!can || starting}
              onSelect={() => setPreset(value)}
            />
          ))}
        </div>
        <p className="ar-note">{s.note}</p>
        {!aiOn ? (
          <p className="ar-note" data-tone="strong">
            {s.aiOff}{" "}
            <Link className="ar-link" href={AI_SETTINGS_PATH}>
              {copy.head.aiOffLink}
            </Link>
          </p>
        ) : !canManage ? (
          <p className="ar-note" data-tone="strong">
            {s.readOnly}
          </p>
        ) : null}
        <div>
          <button type="button" className="gm-btn gm-btn--primary ar-start" disabled={!can || starting} onClick={() => onStart(preset)}>
            {starting ? s.starting : s.go}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── 주제 ─────────────────────────────────────────────────────────────────────

function modeOptions(topic: AutoReplyTopic, view: AutoReplyView, copy: AiAutoReplyCopy): ArModeOption[] {
  const lock = autoLock(topic, view.thresholds);
  return AUTO_REPLY_MODES.map((value) => ({
    value,
    name: copy.modes[value].name,
    // 잠긴 자동 발송은 설명 자리에 고를 수 없는 이유를 적는다.
    desc: value === "auto" && lock ? autoLockText(lock, copy.topics) : copy.modes[value].desc,
    locked: value === "auto" && lock !== null,
  }));
}

/** 주제 응답 방식 — 주제 줄과 비교 보기가 같은 것을 쓴다. */
export function TopicModeSelect({
  topic,
  view,
  copy,
  editable,
  onMode,
}: {
  topic: AutoReplyTopic;
  view: AutoReplyView;
  copy: AiAutoReplyCopy;
  editable: boolean;
  onMode: (topicKey: string, mode: AutoReplyMode) => void;
}) {
  const t = copy.topics;
  return (
    <ArModeSelect
      id={modeButtonId(topic.key)}
      value={topic.mode}
      options={modeOptions(topic, view, copy)}
      buttonLabel={fill(t.modeAria, { name: topic.name, mode: copy.modes[topic.mode].name })}
      menuLabel={fill(t.menuAria, { name: topic.name })}
      disabled={!editable}
      onChange={(mode) => onMode(topic.key, mode)}
    />
  );
}

function TopicRow({
  topic,
  view,
  copy,
  locale,
  now,
  canFix,
  editable,
  onMode,
  onCompare,
}: {
  topic: AutoReplyTopic;
  view: AutoReplyView;
  copy: AiAutoReplyCopy;
  locale: Locale;
  now: Date;
  canFix: boolean;
  editable: boolean;
  onMode: (topicKey: string, mode: AutoReplyMode) => void;
  onCompare: (topicKey: string) => void;
}) {
  const t = copy.topics;
  const progress = compareProgress(topic.samples, view.thresholds.minSamples);
  const stopped = stoppedText(topic, { thresholds: view.thresholds, timeZone: view.timezone, locale, now }, t);
  const desc =
    stopped !== null ? (
      <>
        {stopped}
        {canFix ? (
          <Link className="ar-link ar-fix" href={KB_PATH}>
            {t.fixAnswer}
            <span className="gm-sr-only"> {topic.name}</span>
          </Link>
        ) : null}
      </>
    ) : topic.state === "ready" ? (
      topic.matchPct === null ? null : (
        fill(t.matched, { pct: topic.matchPct })
      )
    ) : topic.state === "collecting" ? (
      <span className="ar-progress">
        <span
          className="ar-progress__bar"
          role="progressbar"
          aria-label={fill(t.progressAria, { name: topic.name })}
          aria-valuemin={0}
          aria-valuemax={progress.total}
          aria-valuenow={progress.shown}
        >
          <span style={{ width: `${progress.pct}%` }} />
        </span>
        <span>{fill(t.compared, { total: progress.total, n: progress.shown })}</span>
      </span>
    ) : topic.state === "low_match" ? (
      t.lowMatch
    ) : (
      t.highReask
    );
  return (
    <ArRow
      title={topic.name}
      desc={
        hasComparisons(topic) ? (
          <>
            <span>{desc}</span>
            <Link
              id={compareLinkId(topic.key)}
              className="ar-link"
              href={compareHref({ topicKey: topic.key, filter: "different" })}
              prefetch={false}
              onClick={(event) => {
                // 새 탭으로 여는 누름은 브라우저에 맡긴다.
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                event.preventDefault();
                onCompare(topic.key);
              }}
            >
              {copy.compare.link}
              <span className="gm-sr-only"> {topic.name}</span>
            </Link>
          </>
        ) : (
          desc
        )
      }
    >
      <TopicModeSelect topic={topic} view={view} copy={copy} editable={editable} onMode={onMode} />
    </ArRow>
  );
}

export function TopicsView({
  view,
  copy,
  locale,
  now,
  canFix,
  editable,
  onMode,
  onCompare,
  onOpenStaff,
}: {
  view: AutoReplyView;
  copy: AiAutoReplyCopy;
  locale: Locale;
  /** 「오늘 멈췄어요」를 정하는 지금. */
  now: Date;
  /** 지식베이스 답변을 고칠 수 있는 사람 — 멈춘 주제에 「답변 고치기」를 보인다. */
  canFix: boolean;
  editable: boolean;
  onMode: (topicKey: string, mode: AutoReplyMode) => void;
  onCompare: (topicKey: string) => void;
  onOpenStaff: () => void;
}) {
  const t = copy.topics;
  const groups = groupTopics(view.topics);
  const names = (list: AutoReplyTopic[]) =>
    joinList(
      list.map((topic) => topic.name),
      copy.format,
    );
  if (view.topics.length === 0) {
    return (
      <div className="ar-w">
        <p className="ar-note">{t.empty}</p>
      </div>
    );
  }
  return (
    <div className="ar-w">
      {groups.ready.length > 0 ? (
        <section className="ar-sec">
          <h3>
            {t.readyTitle} <span>{groups.ready.length}</span>
          </h3>
          <div className="ar-rows">
            {groups.ready.map((topic) => (
              <TopicRow key={topic.key} topic={topic} view={view} copy={copy} locale={locale} now={now} canFix={canFix} editable={editable} onMode={onMode} onCompare={onCompare} />
            ))}
          </div>
        </section>
      ) : null}
      {groups.preparing.length > 0 ? (
        <section className="ar-sec">
          <h3>
            {t.preparingTitle} <span>{groups.preparing.length}</span>
          </h3>
          <div className="ar-rows">
            {groups.preparing.map((topic) => (
              <TopicRow key={topic.key} topic={topic} view={view} copy={copy} locale={locale} now={now} canFix={canFix} editable={editable} onMode={onMode} onCompare={onCompare} />
            ))}
          </div>
        </section>
      ) : null}
      {groups.noAnswer.length > 0 ? (
        <section className="ar-sec">
          <h3>
            {t.noAnswerTitle} <span>{groups.noAnswer.length}</span>
          </h3>
          <div className="ar-line">
            <p>{names(groups.noAnswer)}</p>
            <Link className="ar-link" href={KB_PATH}>
              {t.addAnswer}
            </Link>
          </div>
        </section>
      ) : null}
      <section className="ar-sec">
        <h3>
          {t.staffTitle} <span>{groups.staffOnly.length}</span>
        </h3>
        <div className="ar-line">
          <p data-empty={groups.staffOnly.length === 0 || undefined}>{groups.staffOnly.length > 0 ? names(groups.staffOnly) : t.staffNone}</p>
          {editable ? (
            <button type="button" className="ar-link" onClick={onOpenStaff}>
              {t.editStaff}
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );
}

// ── 건물별 ───────────────────────────────────────────────────────────────────

/** 줄 안의 버튼 · 체크 · 스위치를 누른 것은 줄 열기가 아니다. */
function fromControl(event: MouseEvent<HTMLElement>): boolean {
  return event.target instanceof Element && event.target.closest("button, input, a, label") !== null;
}

export function BuildingsView({
  view,
  copy,
  editable,
  selectedId,
  onPatch,
  onOpen,
}: {
  view: AutoReplyView;
  copy: AiAutoReplyCopy;
  editable: boolean;
  selectedId: string | null;
  /** 바꿀 칸만 돌려준다 — 지금 값(연달아 눌러도 가장 새 값)에서 계산한다. */
  onPatch: (buildingId: string, patch: (input: AutoReplyBuildingInput) => Partial<AutoReplyBuildingInput>) => void;
  onOpen: (buildingId: string) => void;
}) {
  const b = copy.buildings;
  const topics = buildingTopics(view.topics);
  if (view.buildings.length === 0) {
    return (
      <div className="ar-w ar-w--wide">
        <p className="ar-note">{b.empty}</p>
      </div>
    );
  }
  return (
    <div className="ar-w ar-w--wide">
      <p className="ar-note">{b.hint}</p>
      {topics.length === 0 ? <p className="ar-note">{b.noTopics}</p> : null}
      {/* 주제가 많으면 표 안에서만 가로로 넘긴다 — 건물 열은 왼쪽에 붙어 있다. */}
      <div className="ar-scroll" role="region" aria-label={b.tableAria} tabIndex={topics.length > 4 ? 0 : undefined}>
        <table className="ar-table" style={{ "--ar-topics": topics.length } as CSSProperties}>
          <thead>
            <tr>
              <th scope="col" className="ar-table__name">
                {b.colBuilding}
              </th>
              <th scope="col" className="ar-table__auto">
                {b.colAuto}
              </th>
              {topics.map((topic) => (
                <th scope="col" key={topic.key} className="ar-table__topic" title={topic.name}>
                  {topic.name}
                </th>
              ))}
              <th scope="col" className="ar-table__time">
                {b.colTime}
              </th>
              <th scope="col" className="ar-table__channel">
                {b.colChannel}
              </th>
            </tr>
          </thead>
          <tbody>
            {view.buildings.map((building) => {
              const open = () => onOpen(building.id);
              return (
                <tr
                  key={building.id}
                  data-off={!building.enabled || undefined}
                  data-selected={selectedId === building.id || undefined}
                  onClick={(event) => {
                    if (!fromControl(event)) open();
                  }}
                  {...rowActivateProps(open)}
                  aria-label={fill(b.openAria, { name: building.name })}
                >
                  <th scope="row" className="ar-table__name">
                    {building.name}
                  </th>
                  <td className="ar-table__auto">
                    <ArSwitch
                      checked={building.enabled}
                      label={fill(b.autoAria, { name: building.name })}
                      disabled={!editable}
                      onChange={(enabled) => onPatch(building.id, () => ({ enabled }))}
                    />
                  </td>
                  {topics.map((topic) => {
                    const cell = buildingCell(building, topic);
                    return (
                      <td key={topic.key} className="ar-table__topic">
                        {cell === "hidden" ? null : cell === "no_answer" ? (
                          <span className="ar-table__none">{b.noAnswer}</span>
                        ) : (
                          <ArCheck
                            checked={cell === "on"}
                            label={fill(b.topicAria, { building: building.name, topic: topic.name })}
                            disabled={!editable}
                            onChange={(included) => onPatch(building.id, (input) => ({ excludedTopics: withTopic(input, topic.key, included).excludedTopics }))}
                          />
                        )}
                      </td>
                    );
                  })}
                  <td className="ar-table__time" data-own={building.schedule !== null || undefined}>
                    {building.enabled ? (building.schedule ? scheduleText(building.schedule, copy.schedule) : b.companyDefault) : null}
                  </td>
                  <td className="ar-table__channel" data-own={building.channels !== null || undefined}>
                    {building.enabled ? (building.channels ? channelText(AUTO_REPLY_CHANNELS, building.channels, copy) : b.companyDefault) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── 운영 조건 ────────────────────────────────────────────────────────────────

function HandoffWords({
  words,
  copy,
  editable,
  onSave,
}: {
  words: readonly string[];
  copy: AiAutoReplyCopy;
  editable: boolean;
  onSave: (words: string[]) => void;
}) {
  const c = copy.conditions;
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const inputId = useId();
  const noteId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const focusAfterRemove = useRef<number | null>(null);

  // 지운 단어의 버튼이 사라지면 포커스가 문서 처음으로 떨어진다 — 다음 단어(없으면 입력칸)로 옮긴다.
  useEffect(() => {
    const index = focusAfterRemove.current;
    if (index === null) return;
    focusAfterRemove.current = null;
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>(".ar-tag button");
    (buttons?.[index] ?? listRef.current?.querySelector<HTMLInputElement>("input"))?.focus();
  }, [words]);

  function remove(index: number) {
    focusAfterRemove.current = index;
    onSave(words.filter((_, i) => i !== index));
  }

  function add() {
    const result = addHandoffWord(words, text);
    if (!result.ok) {
      setProblem(result.reason === "duplicate" ? c.wordDuplicate : result.reason === "full" ? fill(c.wordFull, { n: AUTO_REPLY_LIMITS.handoffWords }) : null);
      if (result.reason === "duplicate") setText("");
      return;
    }
    setProblem(null);
    setText("");
    onSave(result.words);
  }

  return (
    <div className="ar-words">
      <div className="ar-tags" ref={listRef}>
        {words.map((word, index) => (
          <span className="ar-tag" key={word}>
            {word}
            {editable ? (
              <button type="button" aria-label={fill(c.wordRemove, { word })} onClick={() => remove(index)}>
                <X aria-hidden="true" />
              </button>
            ) : null}
          </span>
        ))}
        {editable ? (
          <>
            <label className="gm-sr-only" htmlFor={inputId}>
              {c.wordInputLabel}
            </label>
            <input
              id={inputId}
              type="text"
              className="ar-tags__input"
              value={text}
              placeholder={c.wordInput}
              maxLength={AUTO_REPLY_LIMITS.handoffWordLength}
              autoComplete="off"
              enterKeyHint="done"
              aria-describedby={noteId}
              onChange={(event) => {
                setText(event.target.value);
                if (problem) setProblem(null);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                // 한글 · 일본어 글자를 확정하는 Enter 는 단어를 넣지 않는다.
                if (isComposingKey(event)) return;
                event.preventDefault();
                add();
              }}
            />
          </>
        ) : null}
      </div>
      <p className="ar-note" id={noteId}>
        {c.wordsFixed}
      </p>
      <p className="ar-note" data-tone="error" role="status">
        {problem}
      </p>
    </div>
  );
}

export function ConditionsView({
  view,
  copy,
  editable,
  timePanelOpen,
  onConditions,
  onWords,
  onOpenTime,
}: {
  view: AutoReplyView;
  copy: AiAutoReplyCopy;
  editable: boolean;
  timePanelOpen: boolean;
  /** 바꿀 칸만 돌려준다. */
  onConditions: (patch: (current: AutoReplyConditions) => Partial<AutoReplyConditions>) => void;
  onWords: (words: string[]) => void;
  onOpenTime: () => void;
}) {
  const c = copy.conditions;
  const { conditions } = view;
  const timeText = scheduleText(conditions.schedule, copy.schedule);
  return (
    <div className="ar-w ar-w--wide ar-cond">
      <section className="ar-sec">
        <h3>{c.when}</h3>
        <div className="ar-rows">
          <ArRow title={c.time} desc={c.timeDesc}>
            <button type="button" className="ar-sel" aria-haspopup="dialog" aria-expanded={timePanelOpen} aria-label={fill(c.timeAria, { value: timeText })} onClick={onOpenTime}>
              {timeText}
            </button>
          </ArRow>
          <ArRow title={c.wait} desc={c.waitDesc}>
            <div className="ar-dd">
              <AdmDropdown
                options={waitChoices(conditions.waitMinutes).map((n) => ({ value: String(n), label: waitText(n, copy.wait) }))}
                value={String(conditions.waitMinutes)}
                onChange={(next) => onConditions(() => ({ waitMinutes: Number(next) }))}
                ariaLabel={c.wait}
                disabled={!editable}
              />
            </div>
          </ArRow>
          <div className="ar-row" role="group" aria-label={c.channels}>
            <div className="ar-row__text">
              <strong>{c.channels}</strong>
              {conditions.channels.length === 0 ? <span className="ar-row__desc">{c.noChannels}</span> : null}
            </div>
            <div className="ar-checks ar-checks--inline">
              {AUTO_REPLY_CHANNELS.map((channel) => (
                <label className="ar-checkline" key={channel}>
                  <ArCheck
                    checked={conditions.channels.includes(channel)}
                    label={copy.channels[channel]}
                    disabled={!editable}
                    onChange={(on) => onConditions((current) => ({ channels: toggleIn(AUTO_REPLY_CHANNELS, current.channels, channel, on) }))}
                  />
                  <span>{copy.channels[channel]}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="ar-row ar-row--top" role="group" aria-label={c.stages}>
            <div className="ar-row__text">
              <strong>{c.stages}</strong>
              {conditions.stages.length === 0 ? <span className="ar-row__desc">{c.noStages}</span> : null}
            </div>
            <div className="ar-checks ar-checks--grid">
              {AUTO_REPLY_STAGES.map((stage) => (
                <label className="ar-checkline" key={stage}>
                  <ArCheck
                    checked={conditions.stages.includes(stage)}
                    label={copy.stages[stage]}
                    disabled={!editable}
                    onChange={(on) => onConditions((current) => ({ stages: toggleIn(AUTO_REPLY_STAGES, current.stages, stage, on) }))}
                  />
                  <span>{copy.stages[stage]}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      </section>
      <div className="ar-cond__side">
        <section className="ar-sec">
          <h3>{c.words}</h3>
          <p className="ar-note">{c.wordsDesc}</p>
          <HandoffWords words={view.handoffWords} copy={copy} editable={editable} onSave={onWords} />
        </section>
        <section className="ar-sec">
          <h3>{c.disclosure}</h3>
          <p className="ar-note">{c.disclosureDesc}</p>
          <p className="ar-quote">{view.disclosure}</p>
          {editable ? (
            <div>
              <Link className="ar-link" href={DISCLOSURE_EDIT_PATH}>
                {c.disclosureEdit}
              </Link>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
