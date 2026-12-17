"use client";

import { useEffect, useRef, useState } from "react";
import { revokeAiConsent, signAiConsents } from "@/actions/ai-setup";
import { kbImportTime } from "@/components/admin/knowledge-base/kb-import-view";
import { haptic } from "@/lib/haptics";
import { AI_CONSENT_VERSIONS, type AiSetupConsentKind } from "@/lib/ai/setup-types";
import { CheckRow, Note, StepFrame, setupError, type AiSetupStepContext } from "./ai-setup-parts";
import { ConfirmButton } from "./ai-setup-confirm";
import { consentsValid, managesConsent, resumeStep } from "./ai-setup-view";

export function StepConsent({ ctx }: { ctx: AiSetupStepContext }) {
  const { copy, state, readOnly } = ctx;
  const c = copy.consent;
  const rows: Array<{ kind: AiSetupConsentKind; title: string; body: string; full: string[] }> = [
    { kind: "overseas_processing", title: c.aTitle, body: c.aBody, full: [c.aFull1, c.aFull2, c.aFull3] },
    { kind: "past_conversation_use", title: c.bTitle, body: c.bBody, full: [c.bFull1, c.bFull2, c.bFull3] },
  ];
  const [checked, setChecked] = useState<ReadonlySet<AiSetupConsentKind>>(new Set());
  const [open, setOpen] = useState<AiSetupConsentKind | null>(null);

  const signed = consentsValid(state);
  const manages = managesConsent(state);
  const missing = rows.filter((r) => !state.consents[r.kind].signed || state.consents[r.kind].outdated).map((r) => r.kind);
  const ready = missing.every((k) => checked.has(k));

  const sign = () => ctx.run(async () => {
    if (signed) return void (await ctx.advance(1, "saved"));
    const result = await signAiConsents(missing).catch(() => null);
    if (!result?.ok) return ctx.toast(setupError(result?.error, copy.errors), "error");
    ctx.onState(result.state);
    haptic("success");
    ctx.toast(c.agreedToast);
    // 세팅 도중 약관이 바뀌어 다시 서명했으면 2단계부터가 아니라 하던 단계로.
    if (state.setupStep >= 1) return ctx.go(resumeStep(result.state));
    await ctx.advance(1, "saved");
  });

  /**
   * 누른 버튼은 사라지거나 저장하는 동안 꺼진다 — 저장이 끝난 뒤 그 줄에 남은 버튼(없으면 체크칸)으로 초점을 옮긴다.
   * 버튼이 아직 꺼져 있을 때 옮기면 초점이 사라져서 `saving` 이 풀린 뒤의 화면을 기다린다.
   */
  const acted = useRef<AiSetupConsentKind | null>(null);
  const { saving } = ctx;
  useEffect(() => {
    if (saving || !acted.current) return;
    const row = document.getElementById(`as-consent-${acted.current}`);
    acted.current = null;
    const next = row?.querySelector<HTMLElement>(".as-consent__again button") ?? row?.querySelector<HTMLElement>(".as-consent__withdraw > button") ?? row?.querySelector<HTMLElement>("input:not(:disabled)");
    next?.focus();
  }, [saving, state]);

  /** 마친 회사 — 줄마다 따로 다시 동의한다. 회사 AI 는 저절로 켜지지 않는다(51a §12-4 결정 2). */
  const signOne = (kind: AiSetupConsentKind) => ctx.run(async () => {
    acted.current = kind;
    const result = await signAiConsents([kind]).catch(() => null);
    if (!result?.ok) return ctx.toast(setupError(result?.error, copy.errors), "error");
    ctx.onState(result.state);
    haptic("success");
    ctx.toast(result.state.paused && kind === "overseas_processing" ? c.agreedPausedToast : c.agreedToast);
  });

  const withdraw = (kind: AiSetupConsentKind) => ctx.run(async () => {
    acted.current = kind;
    const result = await revokeAiConsent(kind).catch(() => null);
    if (!result?.ok) return ctx.toast(setupError(result?.error, copy.errors), "error");
    setChecked(new Set());
    ctx.onState(result.state);
    haptic("success");
    ctx.toast(c.withdrawnToast);
  });

  const ask = copy.ask;
  const askRows = {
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
  };
  const askTitle = { overseas_processing: ask.seaTitle, past_conversation_use: ask.pastTitle };

  return (
    <StepFrame
      ctx={ctx}
      step={1}
      foot={!manages}
      title={manages ? c.manageH : c.h}
      lead={manages ? c.manageLead : c.lead}
      hint={!readOnly && !ready ? c.need : null}
      primary={{ label: signed ? copy.nextPlain : c.agree, onClick: () => void sign(), disabled: !signed && !ready }}
    >
      <div className="as-two">
        <section aria-labelledby="as-consent-h">
          <h2 id="as-consent-h">{manages ? c.manageTitle : c.requiredTitle}</h2>
          {rows.map((row) => {
            const consent = state.consents[row.kind];
            const valid = consent.signed && !consent.outdated;
            const time = kbImportTime(consent.signedAt, ctx.localeTag, ctx.timeZone);
            const revoked = kbImportTime(consent.revokedAt, ctx.localeTag, ctx.timeZone);
            return (
              <div key={row.kind} className="as-consent" id={`as-consent-${row.kind}`}>
                <CheckRow
                  checked={valid || checked.has(row.kind)}
                  disabled={readOnly || valid || manages || ctx.saving}
                  title={row.title}
                  body={row.body}
                  onChange={(on) =>
                    setChecked((prev) => {
                      const next = new Set(prev);
                      if (on) next.add(row.kind);
                      else next.delete(row.kind);
                      return next;
                    })
                  }
                />
                <div className="as-consent__meta">
                  <span>{c.version.replace("{version}", AI_CONSENT_VERSIONS[row.kind])}</span>
                  {valid ? (
                    <span>{consent.signedByName ? c.signed.replace("{name}", consent.signedByName).replace("{time}", time) : c.signedNoName.replace("{time}", time)}</span>
                  ) : consent.withdrawn ? (
                    <span>{consent.revokedByName ? c.withdrawn.replace("{name}", consent.revokedByName).replace("{time}", revoked) : c.withdrawnNoName.replace("{time}", revoked)}</span>
                  ) : consent.outdated ? (
                    <span className="as-warn">{c.outdated}</span>
                  ) : readOnly || manages ? (
                    <span>{c.notSigned}</span>
                  ) : null}
                  <span className="as-consent__acts">
                    <button
                      type="button"
                      className="gm-link"
                      aria-expanded={open === row.kind}
                      aria-controls={`as-full-${row.kind}`}
                      onClick={() => setOpen(open === row.kind ? null : row.kind)}
                    >
                      {open === row.kind ? c.fullClose : c.full}
                      <span className="gm-sr-only"> {row.title}</span>
                    </button>
                    {!readOnly && consent.signed ? (
                      <span className="as-consent__withdraw">
                        <ConfirmButton
                          label={c.withdraw}
                          srLabel={row.title}
                          className="gm-link"
                          disabled={ctx.saving}
                          title={askTitle[row.kind]}
                          rows={askRows[row.kind]}
                          cancel={ask.cancel}
                          confirm={c.withdraw}
                          danger
                          onConfirm={() => void withdraw(row.kind)}
                        />
                      </span>
                    ) : null}
                  </span>
                </div>
                {manages && !readOnly && !valid ? (
                  <div className="as-consent__again">
                    <button type="button" className="gm-btn" disabled={ctx.saving} onClick={() => void signOne(row.kind)}>
                      {consent.withdrawn || consent.outdated ? c.again : c.agreeOnly}
                      <span className="gm-sr-only"> {row.title}</span>
                    </button>
                  </div>
                ) : null}
                <ul className="as-consent__full" id={`as-full-${row.kind}`} hidden={open !== row.kind}>
                  {row.full.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            );
          })}
        </section>
        <div>
          <Note title={c.laterTitle}>
            <p>{c.laterBody}</p>
          </Note>
          <div className="as-note">
            <dl className="as-dl">
              <div>
                <dt>{c.whoLabel}</dt>
                <dd>{c.who}</dd>
              </div>
              <div>
                <dt>{c.recordLabel}</dt>
                <dd>{c.record}</dd>
              </div>
              <div>
                <dt>{c.changeLabel}</dt>
                <dd>{c.change}</dd>
              </div>
              <div>
                <dt>{c.revokeLabel}</dt>
                <dd>{c.revoke}</dd>
              </div>
            </dl>
          </div>
        </div>
      </div>
    </StepFrame>
  );
}
