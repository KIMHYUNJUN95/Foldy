"use client";

import { useState } from "react";
import { signAiConsents } from "@/actions/ai-setup";
import { kbImportTime } from "@/components/admin/knowledge-base/kb-import-view";
import { haptic } from "@/lib/haptics";
import { AI_CONSENT_VERSIONS, type AiSetupConsentKind } from "@/lib/ai/setup-types";
import { CheckRow, Note, StepFrame, setupError, type AiSetupStepContext } from "./ai-setup-parts";
import { consentsValid, resumeStep } from "./ai-setup-view";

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
  const missing = rows.filter((r) => !state.consents[r.kind].signed || state.consents[r.kind].outdated).map((r) => r.kind);
  const ready = missing.every((k) => checked.has(k));

  const sign = () => ctx.run(async () => {
    if (signed) return void (await ctx.advance(1, "saved"));
    const result = await signAiConsents(missing).catch(() => null);
    if (!result?.ok) return ctx.toast(setupError(result?.error, copy.errors), "error");
    ctx.onState(result.state);
    haptic("success");
    ctx.toast(c.agreedToast);
    // 이미 켜 둔 회사가 다시 서명한 때는 이 화면에 남는다 — 할 일은 서명뿐이었다.
    if (state.setupCompletedAt) return;
    // 세팅 도중 약관이 바뀌어 다시 서명했으면 2단계부터가 아니라 하던 단계로.
    if (state.setupStep >= 1) return ctx.go(resumeStep(result.state));
    await ctx.advance(1, "saved");
  });

  return (
    <StepFrame
      ctx={ctx}
      step={1}
      title={c.h}
      lead={c.lead}
      hint={!readOnly && !ready ? c.need : null}
      primary={{ label: signed ? copy.nextPlain : state.setupCompletedAt ? c.agreeOnly : c.agree, onClick: () => void sign(), disabled: !signed && !ready }}
    >
      <div className="as-two">
        <section aria-labelledby="as-consent-h">
          <h2 id="as-consent-h">{c.requiredTitle}</h2>
          {rows.map((row) => {
            const consent = state.consents[row.kind];
            const valid = consent.signed && !consent.outdated;
            const time = kbImportTime(consent.signedAt, ctx.localeTag, ctx.timeZone);
            return (
              <div key={row.kind} className="as-consent">
                <CheckRow
                  checked={valid || checked.has(row.kind)}
                  disabled={readOnly || valid || ctx.saving}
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
                  ) : consent.outdated ? (
                    <span className="as-warn">{c.outdated}</span>
                  ) : readOnly ? (
                    <span>{c.notSigned}</span>
                  ) : null}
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
                </div>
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
            </dl>
          </div>
        </div>
      </div>
    </StepFrame>
  );
}
