"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ConfirmButton,
  type ConfirmRow,
} from "@/components/admin/ai-setup/ai-setup-confirm";
import {
  AI_SETUP_PATH,
  type AiSetupCopy,
} from "@/components/admin/ai-setup/ai-setup-view";
import { kbImportTime } from "@/components/admin/knowledge-base/kb-import-view";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import {
  aiSettingsStatus,
  aiUsageRowLabel,
  latestConsentEvent,
  overseasConsentMissing,
  type AiSettingsAccess,
  type AiSettingsStatus,
  type AiUsageRowLabel,
  type AiUsageSummary,
} from "@/lib/ai/ai-settings-model";
import {
  AI_CONSENT_VERSIONS,
  type AiConsentKind,
  type AiSetupState,
} from "@/lib/ai/setup-types";
import type { Dictionary } from "@/lib/i18n";
import type { YuraMemorySettingsCopy } from "@/lib/yura-memory-settings-i18n";
import { YuraLevels, YuraLevelsLink, type YuraLevelsProps } from "./yura-levels";

/**
 * 설정 › AI 한 화면(51a §12-1, 2026-12-18) — PC `/admin/settings/ai` · 모바일 `/mobile/settings/ai` 공용.
 * 머리(상태 · 멈추기/다시 켜기) · AI 를 쓰는 곳(+ 「유라 기억」 스위치, 51b §11-2) · 동의 · 이번 달 사용량. 저장 · 알림은 감싼 쪽(PC / 모바일)이 맡는다.
 * PC 는 세팅 마법사로 가는 링크가 있고, 모바일은 없다(마법사는 PC 만 · 대시보드와 모바일 완전 분리).
 */
export type AiSettingsCopy = {
  s: Dictionary["aiSettings"];
  setup: Pick<AiSetupCopy, "on" | "ask" | "consent" | "band">;
  yura: YuraMemorySettingsCopy;
};

/** 회사 설정 「유라 기억」(51b §11-2). canManage = 이 사람이 끄고 켤 수 있는지 — 서버가 정해 보내고 액션이 다시 거른다. */
export type AiSettingsYura = { memoryEnabled: boolean; canManage: boolean };

export type AiSettingsViewState = Pick<
  AiSetupState,
  | "enabled"
  | "paused"
  | "pausedAt"
  | "pausedByName"
  | "setupStep"
  | "capBlocked"
  | "consents"
>;

type Props = {
  copy: AiSettingsCopy;
  state: AiSettingsViewState;
  usage: AiUsageSummary;
  access: AiSettingsAccess;
  variant: "pc" | "mobile";
  localeTag: string;
  timeZone: string | null;
  /** 이번 달(도쿄) · 한도가 다시 시작하는 달 — 서버가 정해 보낸다(달이 바뀌는 순간 화면이 서버와 어긋나지 않게). */
  month: number;
  resetMonth: { year: number; month: number };
  /** 세팅 이어 하기 단계 링크(PC 만). */
  resumeHref: string;
  saving: boolean;
  /** null = 설정을 읽지 못함 — 「유라 기억」 줄을 그리지 않는다. */
  yura: AiSettingsYura | null;
  /** 「유라가 할 수 있는 일」(51b §11-5). 없으면 구역을 그리지 않는다. */
  levels?: YuraLevelsProps | null;
  onMemory: (enabled: boolean) => void;
  onPause: (paused: boolean) => void;
  onRevoke: (kind: AiConsentKind) => void;
};

const KINDS: AiConsentKind[] = [
  "overseas_processing",
  "past_conversation_use",
  "auto_send_terms",
];

/** 거두지 않은 동의(옛 판도) — 서버가 자동 발송을 허락하는 기준과 같다. */
const consentLive = (consent: { signed: boolean; outdated: boolean }) => consent.signed || consent.outdated;

function monthDay(year: number, month: number, localeTag: string): string {
  return new Intl.DateTimeFormat(localeTag, {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function monthName(month: number, localeTag: string): string {
  return new Intl.DateTimeFormat(localeTag, {
    month: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2026, month - 1, 1)));
}

function labelText(
  label: AiUsageRowLabel,
  s: Dictionary["aiSettings"],
): string {
  switch (label) {
    case "paused":
      return s.labelPaused;
    case "cap":
      return s.labelCap;
    case "consent":
      return s.labelConsent;
    case "notSetUp":
      return s.labelNotSetUp;
    case "setupInProgress":
      return s.labelInProgress;
  }
}

export function AiSettingsView(props: Props) {
  const {
    copy,
    state,
    usage,
    access,
    variant,
    localeTag,
    timeZone,
    month,
    resetMonth,
  } = props;
  const s = copy.s;
  const status = aiSettingsStatus(state);
  const resetDate = monthDay(resetMonth.year, resetMonth.month, localeTag);
  const capped = status === "capReached" || status === "capZero";

  return (
    <div className={`gm-root ais ais--${variant}`}>
      <div className="ais-main">
        <Header {...props} status={status} resetDate={resetDate} />
        <Uses
          copy={copy}
          status={status}
          variant={variant}
          canOpenSetup={access.view}
          yura={props.yura}
          saving={props.saving}
          onMemory={props.onMemory}
          levels={variant === "mobile" ? props.levels : null}
        />
        {props.levels ? <YuraLevels {...props.levels} variant={variant} /> : null}
        <Consents
          copy={copy}
          state={state}
          access={access}
          localeTag={localeTag}
          timeZone={timeZone}
          saving={props.saving}
          onRevoke={props.onRevoke}
          variant={variant}
        />
      </div>
      <Usage
        s={s}
        y={copy.yura}
        localeTag={localeTag}
        usage={usage}
        monthLabel={monthName(month, localeTag)}
        resetDate={resetDate}
        capped={capped}
      />
    </div>
  );
}

function pauseRows(ask: AiSetupCopy["ask"]): ConfirmRow[] {
  return [
    { term: ask.stops, lines: [ask.pauseStops] },
    { term: ask.stays, lines: [ask.staysBody] },
    { term: ask.resume, lines: [ask.resumeBody] },
  ];
}

function Header({
  copy,
  state,
  access,
  variant,
  localeTag,
  timeZone,
  resumeHref,
  saving,
  onPause,
  status,
  resetDate,
}: Props & { status: AiSettingsStatus; resetDate: string }) {
  const s = copy.s;
  const { on, ask, band } = copy.setup;
  const pc = variant === "pc";
  const text: { title: string; body: string } =
    status === "on"
      ? { title: s.onTitle, body: consentLive(state.consents.auto_send_terms) ? s.onBodyAuto : s.onBody }
      : status === "capZero"
        ? { title: s.capZeroTitle, body: s.capZeroBody }
        : status === "capReached"
          ? { title: s.capTitle, body: s.capBody.replace("{date}", resetDate) }
        : status === "consent"
          ? {
              title: band.consentTitle,
              // 동의 기록이 없으면 AI 가 돌지 않는다 — 「초안은 계속 만든다」고 말하지 않는다.
              body: state.consents.overseas_processing.outdated
                ? band.consentOutdated
                : overseasConsentMissing(state.consents.overseas_processing)
                  ? s.pausedBody
                  : band.consentBody,
            }
          : status === "pausedConsent"
            ? { title: band.consentTitle, body: s.pausedBody }
          : status === "paused"
            ? { title: s.pausedTitle, body: s.pausedBody }
            : status === "withdrawn"
              ? { title: s.pausedTitle, body: s.withdrawnBody }
              : status === "resume"
                ? { title: band.resumeTitle, body: s.newBody }
                : { title: s.newTitle, body: s.newBody };

  const pausedLine =
    (status === "paused" || status === "withdrawn" || status === "pausedConsent") && state.pausedAt
      ? state.pausedByName
        ? s.pausedBy
            .replace("{name}", state.pausedByName)
            .replace(
              "{time}",
              kbImportTime(state.pausedAt, localeTag, timeZone),
            )
        : s.pausedByNoName.replace(
            "{time}",
            kbImportTime(state.pausedAt, localeTag, timeZone),
          )
      : null;

  const canPauseHere =
    access.pause &&
    (status === "on" ||
      status === "capReached" ||
      status === "capZero" ||
      status === "consent");
  // 세팅 · 다시 동의는 마법사(PC 만)에서. 모바일은 「PC 에서」 한 줄만.
  const setupLink =
    status === "new" || status === "resume"
      ? {
          href: status === "resume" ? resumeHref : AI_SETUP_PATH,
          label: status === "resume" ? band.go : s.start,
        }
      : status === "withdrawn" || status === "consent" || status === "pausedConsent"
        ? {
            href: `${AI_SETUP_PATH}?step=1`,
            label: status === "withdrawn" ? s.agreeAgain : band.sign,
          }
        : null;

  return (
    <section
      className="ais-head"
      aria-labelledby="ais-head-h"
      data-ai-band=""
      tabIndex={-1}
    >
      <div className="ais-head__text">
        <h2 id="ais-head-h">{text.title}</h2>
        <p>{text.body}</p>
        {pausedLine ? <p className="ais-head__by">{pausedLine}</p> : null}
        {setupLink && !pc && access.revoke ? (
          <p className="ais-head__by">{s.pcOnly}</p>
        ) : null}
        {/* 다시 켜려면 동의가 먼저인데 매니저는 동의할 수 없다 — 누구에게 말할지 알려 준다. */}
        {status === "pausedConsent" && !access.revoke ? (
          <p className="ais-head__by">{band.withdrawnAsk}</p>
        ) : null}
      </div>
      <div className="ais-head__acts">
        {status === "paused" && access.resume ? (
          <button
            type="button"
            className="gm-btn gm-btn--primary ais-btn"
            data-ai-switch=""
            disabled={saving}
            onClick={() => onPause(false)}
          >
            {on.resume}
          </button>
        ) : null}
        {setupLink && pc && access.revoke ? (
          <Link
            className="gm-btn gm-btn--primary ais-btn"
            href={setupLink.href}
          >
            {setupLink.label}
          </Link>
        ) : null}
        {canPauseHere ? (
          pc ? (
            <ConfirmButton
              label={on.pause}
              className="gm-btn ais-btn"
              buttonProps={{ "data-ai-switch": "" }}
              disabled={saving}
              title={ask.pauseTitle}
              rows={pauseRows(ask)}
              cancel={ask.cancel}
              confirm={on.pause}
              onConfirm={() => onPause(true)}
            />
          ) : (
            <MobilePause
              copy={copy}
              saving={saving}
              onPause={() => onPause(true)}
            />
          )
        ) : null}
      </div>
    </section>
  );
}

/** 모바일 멈추기 — 되묻기는 공용 BottomSheet(「회사 AI를 멈출까요?」 · 멈추는 것 · 남는 것 · 다시 켜려면). */
function MobilePause({
  copy,
  saving,
  onPause,
}: {
  copy: AiSettingsCopy;
  saving: boolean;
  onPause: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { on, ask } = copy.setup;
  return (
    <>
      <button
        type="button"
        className="gm-btn ais-btn ais-btn--wide"
        data-ai-switch=""
        aria-haspopup="dialog"
        disabled={saving}
        onClick={() => setOpen(true)}
      >
        {on.pause}
      </button>
      {open ? (
        <BottomSheet
          onClose={() => setOpen(false)}
          ariaLabelledBy="ais-pause-h"
        >
          {({ close }) => (
            <div className="gm-root ais-sheet">
              <h2 id="ais-pause-h">{ask.pauseTitle}</h2>
              <dl>
                {pauseRows(ask).map((row) => (
                  <div key={row.term}>
                    <dt>{row.term}</dt>
                    <dd>{row.lines.join(" ")}</dd>
                  </div>
                ))}
              </dl>
              <div className="ais-sheet__acts">
                <button
                  type="button"
                  className="gm-btn ais-btn"
                  onClick={close}
                >
                  {ask.cancel}
                </button>
                <button
                  type="button"
                  className="gm-btn gm-btn--primary ais-btn"
                  disabled={saving}
                  onClick={() => {
                    onPause();
                    close();
                  }}
                >
                  {on.pause}
                </button>
              </div>
            </div>
          )}
        </BottomSheet>
      ) : null}
    </>
  );
}

function Uses({
  copy,
  status,
  variant,
  canOpenSetup,
  yura,
  saving,
  onMemory,
  levels,
}: {
  copy: AiSettingsCopy;
  status: AiSettingsStatus;
  variant: "pc" | "mobile";
  canOpenSetup: boolean;
  yura: AiSettingsYura | null;
  saving: boolean;
  onMemory: (enabled: boolean) => void;
  levels?: YuraLevelsProps | null;
}) {
  const s = copy.s;
  const label = aiUsageRowLabel(status);
  // 세팅 전 회사는 「세팅 전」만 — 볼 세팅이 아직 없다.
  const link = variant === "pc" && canOpenSetup && status !== "new";
  return (
    <section className="ais-sec" aria-labelledby="ais-uses-h">
      <h3 id="ais-uses-h">{s.usesH}</h3>
      <div className="ais-row">
        <div className="ais-row__text">
          <strong>{s.useReply}</strong>
          <span>{s.useReplySub}</span>
          {variant === "mobile" ? <span>{s.pcOnly}</span> : null}
        </div>
        <div className="ais-row__end">
          {label ? (
            <span className="ais-label">{labelText(label, s)}</span>
          ) : null}
          {link ? (
            <Link className="gm-link" href={AI_SETUP_PATH}>
              {s.viewSetup}
            </Link>
          ) : null}
        </div>
      </div>
      {yura ? (
        <div className="ais-row ais-row--switch">
          <div className="ais-row__text">
            <strong id="ais-yura-memory">{copy.yura.memoryTitle}</strong>
            <span>{copy.yura.memoryBody}</span>
            {yura.canManage ? null : <span>{copy.yura.managerNote}</span>}
          </div>
          <div className="ais-row__end">
            {yura.canManage ? (
              <button
                type="button"
                role="switch"
                aria-checked={yura.memoryEnabled}
                aria-labelledby="ais-yura-memory"
                className={yura.memoryEnabled ? "ais-switch is-on" : "ais-switch"}
                disabled={saving}
                onClick={() => onMemory(!yura.memoryEnabled)}
              >
                <span aria-hidden="true" />
              </button>
            ) : (
              <span className="ais-label">
                {yura.memoryEnabled ? copy.yura.stateOn : copy.yura.stateOff}
              </span>
            )}
          </div>
        </div>
      ) : null}
      {levels ? <YuraLevelsLink copy={levels.copy} data={levels.data} href="/mobile/settings/ai/yura" /> : null}
    </section>
  );
}

function Consents({
  copy,
  state,
  access,
  localeTag,
  timeZone,
  saving,
  onRevoke,
  variant,
}: {
  copy: AiSettingsCopy;
  state: AiSettingsViewState;
  access: AiSettingsAccess;
  localeTag: string;
  timeZone: string | null;
  saving: boolean;
  onRevoke: (kind: AiConsentKind) => void;
  variant: "pc" | "mobile";
}) {
  const s = copy.s;
  const c = copy.setup.consent;
  const ask = copy.setup.ask;
  const [open, setOpen] = useState<AiConsentKind | null>(null);
  const rows: Record<
    AiConsentKind,
    { title: string; body: string; full: string[] }
  > = {
    overseas_processing: {
      title: c.aTitle,
      body: c.aBody,
      full: [c.aFull1, c.aFull2, c.aFull3],
    },
    past_conversation_use: {
      title: c.bTitle,
      body: c.bBody,
      full: [c.bFull1, c.bFull2, c.bFull3],
    },
    auto_send_terms: {
      title: c.cTitle,
      body: c.cBody,
      full: [c.cFull1, c.cFull2, c.cFull3, c.cFull4, c.cFull5],
    },
  };
  const askRows: Record<AiConsentKind, ConfirmRow[]> = {
    overseas_processing: [
      { term: ask.stops, lines: [ask.seaStops, ask.seaTranslate] },
      { term: ask.stays, lines: [ask.staysBody] },
      { term: ask.again, lines: [ask.againBody] },
    ],
    past_conversation_use: [
      { term: ask.deletes, lines: [ask.pastDeletes, ask.pastFinal] },
      { term: ask.stops, lines: [ask.pastStops] },
      { term: ask.stays, lines: [ask.pastStays] },
    ],
    auto_send_terms: [
      { term: ask.stops, lines: [ask.autoStops, ask.autoChanges] },
      { term: ask.stays, lines: [ask.autoStays] },
      { term: ask.again, lines: [ask.autoAgain] },
    ],
  };
  const askTitle = {
    overseas_processing: ask.seaTitle,
    past_conversation_use: ask.pastTitle,
    auto_send_terms: ask.autoTitle,
  };

  return (
    <section className="ais-sec" aria-labelledby="ais-consent-h">
      <h3 id="ais-consent-h">{s.consentH}</h3>
      {access.revoke ? null : <p className="ais-note">{s.managerNote}</p>}
      {KINDS.map((kind) => {
        const row = rows[kind];
        const consent = state.consents[kind];
        const event = latestConsentEvent(consent);
        // 자동 발송 동의는 주제를 켤 때 받는다 — 기록이 생기기 전에는 여기서 묻지 않는다.
        if (kind === "auto_send_terms" && event.event === "none") return null;
        // 옛 판이어도 자동 발송은 계속 나가므로 거둘 수 있어야 한다.
        const canRevoke = kind === "auto_send_terms" ? consentLive(consent) : consent.signed;
        const time = kbImportTime(event.at, localeTag, timeZone);
        const who =
          event.event === "signed"
            ? event.by
              ? s.agreedLine.replace("{name}", event.by).replace("{time}", time)
              : s.agreedNoName.replace("{time}", time)
            : event.event === "revoked"
              ? event.by
                ? s.revokedLine
                    .replace("{name}", event.by)
                    .replace("{time}", time)
                : s.revokedNoName.replace("{time}", time)
              : null;
        const version = c.version.replace(
          "{version}",
          event.version ?? AI_CONSENT_VERSIONS[kind],
        );
        return (
          <div key={kind} className="ais-row ais-row--consent">
            <div className="ais-row__text">
              <strong>{row.title}</strong>
              <span>{row.body}</span>
              <span className="ais-meta">
                {who ? (
                  <>
                    <span>{version}</span>
                    {variant === "pc" ? (
                      <span aria-hidden="true"> · </span>
                    ) : null}
                    <span>{who}</span>
                  </>
                ) : (
                  <span>{s.notAgreed}</span>
                )}
              </span>
              {consent.outdated ? (
                <span className="ais-warn">{c.outdated}</span>
              ) : null}
            </div>
            <div className="ais-row__end">
              <button
                type="button"
                className="gm-link"
                aria-expanded={open === kind}
                aria-controls={`ais-full-${kind}`}
                onClick={() => setOpen(open === kind ? null : kind)}
              >
                {open === kind ? c.fullClose : c.full}
                <span className="gm-sr-only"> {row.title}</span>
              </button>
              {access.revoke && canRevoke ? (
                <ConfirmButton
                  label={c.withdraw}
                  srLabel={row.title}
                  className="gm-link"
                  disabled={saving}
                  title={askTitle[kind]}
                  rows={askRows[kind]}
                  cancel={ask.cancel}
                  confirm={c.withdraw}
                  danger
                  onConfirm={() => onRevoke(kind)}
                />
              ) : null}
            </div>
            <ul
              className="ais-full"
              id={`ais-full-${kind}`}
              hidden={open !== kind}
            >
              {row.full.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

function Usage({
  s,
  y,
  usage,
  monthLabel,
  resetDate,
  capped,
  localeTag,
}: {
  s: Dictionary["aiSettings"];
  y: YuraMemorySettingsCopy;
  localeTag: string;
  usage: AiUsageSummary;
  monthLabel: string;
  resetDate: string;
  capped: boolean;
}) {
  const counts = usage.counts;
  const num = new Intl.NumberFormat(localeTag);
  const empty =
    counts !== null &&
    counts.drafts +
      counts.kbCandidates +
      counts.testChats +
      counts.autoReplies +
      counts.yuraChats +
      counts.yuraMemories ===
      0 &&
    !usage.percent;
  const full = usage.percent !== null && usage.percent >= 100;
  return (
    <section className="ais-usage" aria-labelledby="ais-usage-h">
      <div className="ais-usage__head">
        <h3 id="ais-usage-h">{s.usageH}</h3>
        <span>{monthLabel}</span>
      </div>
      {counts === null && usage.percent === null ? (
        <p className="ais-usage__empty">{s.usageFailed}</p>
      ) : empty ? (
        <p className="ais-usage__empty">{s.usageEmpty}</p>
      ) : (
        <>
          {usage.percent !== null ? (
            <div className="ais-usage__pct">
              <strong className="num">{usage.percent}%</strong>
              <span>{s.usageOfCap}</span>
              <div
                className={full ? "ais-bar is-full" : "ais-bar"}
                role="progressbar"
                aria-label={s.usageAria.replace("{n}", String(usage.percent))}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={usage.percent}
              >
                <span style={{ transform: `scaleX(${usage.percent / 100})` }} />
              </div>
            </div>
          ) : null}
          {counts ? (
            <dl className="ais-counts">
              <div>
                <dt>{s.rowDrafts}</dt>
                <dd className="num">
                  {s.count.replace("{n}", num.format(counts.drafts))}
                </dd>
              </div>
              <div>
                <dt>{s.rowKb}</dt>
                <dd className="num">
                  {s.count.replace("{n}", num.format(counts.kbCandidates))}
                </dd>
              </div>
              <div>
                <dt>{s.rowTest}</dt>
                <dd className="num">
                  {s.count.replace("{n}", num.format(counts.testChats))}
                </dd>
              </div>
              <div>
                <dt>{s.rowAuto}</dt>
                <dd className="num">
                  {s.count.replace("{n}", num.format(counts.autoReplies))}
                </dd>
              </div>
              <div>
                <dt>{y.rowChats}</dt>
                <dd className="num">
                  {s.count.replace("{n}", num.format(counts.yuraChats))}
                </dd>
              </div>
              <div>
                <dt>{y.rowMemories}</dt>
                <dd className="num">
                  {s.count.replace("{n}", num.format(counts.yuraMemories))}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="ais-usage__empty">{s.usageFailed}</p>
          )}
        </>
      )}
      <p className="ais-usage__foot">
        {capped ? s.usageFootCap : s.usageFoot.replace("{date}", resetDate)}
      </p>
    </section>
  );
}
