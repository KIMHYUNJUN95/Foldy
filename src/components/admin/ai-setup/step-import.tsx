"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { listReferenceSources } from "@/actions/knowledge-reference";
import { getKnowledgeImportJob, getKnowledgeImportStatus, runBeds24ImportNow } from "@/actions/knowledge-import";
import {
  KB_IMPORT_POLL_MS,
  kbImportButton,
  kbImportTime,
  kbJobErrorKey,
  kbJobFinished,
  knownKey,
} from "@/components/admin/knowledge-base/kb-import-view";
import type { KbBuilding, KbImportJob, KbImportJobItem, KbImportStatus } from "@/lib/ai/kb-types";
import type { Dictionary } from "@/lib/i18n";
import { LinkButton, Note, StepFrame, setupError, type AiSetupStepContext } from "./ai-setup-parts";
import { importOutcome, pollBroken, showConnectLink, usableReferences } from "./ai-setup-view";

const KbReferenceView = dynamic(() => import("@/components/admin/knowledge-base/kb-reference").then((m) => m.KbReferenceView), { ssr: false });

type Loaded = { status: KbImportStatus; job: KbImportJob | null; items: KbImportJobItem[]; at: Date };

async function load(): Promise<Loaded | null> {
  const result = await getKnowledgeImportStatus().catch(() => null);
  if (!result?.ok) return null;
  const job = result.status.lastJob;
  const detail = job && kbJobFinished(job) ? await getKnowledgeImportJob(job.id).catch(() => null) : null;
  return { status: result.status, job, items: detail?.ok ? detail.items : [], at: new Date() };
}

export function StepImport({ ctx, kbCopy, buildings }: { ctx: AiSetupStepContext; kbCopy: Dictionary["knowledgeBase"]; buildings: KbBuilding[] }) {
  const { copy, state, readOnly } = ctx;
  const c = copy.import;
  const [data, setData] = useState<Loaded | null>(null);
  // 연속으로 못 읽은 횟수 — 한 번은 그냥 다시 읽고, 거듭되면 오류 + 다시 시도.
  const [fails, setFails] = useState(0);
  const [sending, setSending] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(!state.hasBeds24);
  const alive = useRef(true);

  const take = useCallback((next: Loaded | null) => {
    if (!alive.current) return;
    setFails((n) => (next ? 0 : n + 1));
    if (next) setData(next);
  }, []);
  const refresh = useCallback(async () => take(await load()), [take]);

  useEffect(() => {
    alive.current = true;
    if (state.hasBeds24) void load().then(take);
    return () => {
      alive.current = false;
    };
  }, [state.hasBeds24, take]);

  const broke = data ? pollBroken(fails) : fails > 0;
  const running = sending || Boolean(data?.status.running);
  useEffect(() => {
    if (!data?.status.running || pollBroken(fails)) return;
    const timer = setTimeout(() => void refresh(), KB_IMPORT_POLL_MS);
    return () => clearTimeout(timer);
  }, [data, fails, refresh]);

  async function run() {
    setSending(true);
    const result = await runBeds24ImportNow().catch(() => null);
    // 동의가 빠진 거절은 아래 다시 읽기가 안내로 바꿔 보여 준다.
    if (!result?.ok && !result?.needsConsent) {
      const key = knownKey(result?.error ?? null, kbCopy.importErrors);
      ctx.toast(key ? kbCopy.importErrors[key] : setupError(result?.error, copy.errors), "error");
    }
    await refresh();
    if (alive.current) setSending(false);
  }

  const button = data ? kbImportButton(data.status, data.at, sending) : null;
  const job = data?.job && kbJobFinished(data.job) ? data.job : null;
  const jobError = job ? kbJobErrorKey(job.errorCode) : null;
  const broken = Boolean(job && (job.status === "failed" || jobError));

  const imported = (data?.items ?? []).filter((i) => i.outcome === "imported");
  const byBuilding = new Map<string, number>();
  for (const item of imported) byBuilding.set(item.buildingId ?? "", (byBuilding.get(item.buildingId ?? "") ?? 0) + 1);
  const rows = [...byBuilding].map(([id, n]) => ({ id, n, name: buildings.find((b) => b.id === id)?.name ?? c.noBuilding }));
  const pending = data?.status.pendingCandidates ?? state.pendingCandidates;

  // 파일 · 링크만 넣고 넘어가도 「건너뜀」이 아니다 — 넣은 자료를 그 자리에서 다시 센다(실패 · 읽는 중은 빼고).
  const next = () =>
    ctx.run(async () => {
      const refs = await listReferenceSources().catch(() => null);
      const references = refs?.ok ? usableReferences(refs.sources) : 0;
      await ctx.advance(3, importOutcome({ running, hasJob: Boolean(job) && !broken, pending, references }));
    });

  return (
    <StepFrame
      ctx={ctx}
      step={3}
      title={state.hasBeds24 ? c.h : c.hNone}
      lead={state.hasBeds24 ? c.lead : c.leadNone}
      skipLabel={running ? null : state.hasBeds24 ? copy.skip : c.skipToTopics}
      primary={{ label: running ? c.skipRunning : copy.nextPlain, onClick: () => void next() }}
    >
      <div className="as-two">
        <div>
          {!state.hasBeds24 ? (
            <Note title={c.noneTitle}>
              <p>{c.noneBody}</p>
              {showConnectLink(state, readOnly) ? <LinkButton href="/admin/settings/integrations">{c.connect}</LinkButton> : null}
            </Note>
          ) : broke ? (
            <Note title={c.statusFailed} error>
              <button type="button" className="gm-btn" onClick={() => void refresh()}>
                {copy.retry}
              </button>
            </Note>
          ) : !data ? (
            <p className="as__muted" role="status">
              {copy.loading}
            </p>
          ) : (
            <>
              {running ? (
                <div className="as-prog" role="status">
                  <p className="as-prog__line">
                    <span className="as-spin" aria-hidden="true" />
                    {c.running}
                  </p>
                  <p className="as__sub">{c.leave}</p>
                </div>
              ) : null}
              {button?.kind === "consent" ? (
                <Note title={readOnly ? kbCopy.importConsentStaff : c.needConsent}>
                  {readOnly ? null : (
                    <button type="button" className="gm-btn" onClick={() => ctx.go(1)}>
                      {state.consents.overseas_processing.withdrawn ? copy.consent.again : copy.past.goConsent}
                    </button>
                  )}
                </Note>
              ) : null}
              {broken && !running ? (
                <Note title={c.failTitle} error>
                  <p>{jobError ? kbCopy.importJobErrors[jobError] : c.failBody}</p>
                  {jobError ? <p>{c.failBody}</p> : null}
                  {job && job.created > 0 ? <p>{c.failKept.replace("{n}", String(job.created))}</p> : null}
                </Note>
              ) : null}
              {job && !running && !broken ? (
                <section aria-labelledby="as-import-h">
                  <h2 id="as-import-h">{c.result}</h2>
                  <ul className="as-rows" style={{ marginTop: 8 }}>
                    {rows.map((row) => (
                      <li key={row.id}>
                        <span className="as-rows__title">{row.name}</span>
                        <span className="as-rows__meta">{c.buildingCount.replace("{n}", String(row.n))}</span>
                      </li>
                    ))}
                    {rows.length === 0 ? (
                      <li>
                        <span className="as__muted">{pending > 0 ? c.resultCount.replace("{n}", String(pending)) : c.noText}</span>
                      </li>
                    ) : null}
                  </ul>
                </section>
              ) : null}
              {!readOnly && !running && button && button.kind !== "hidden" && button.kind !== "consent" ? (
                <div className="as-actions">
                  <button type="button" className={job ? "gm-btn" : "gm-btn gm-btn--primary"} disabled={button.kind !== "ready"} onClick={() => void run()}>
                    {job ? c.runAgain : c.run}
                  </button>
                  {button.kind === "cooldown" ? (
                    <span className="as__sub">{c.cooldown.replace("{time}", kbImportTime(button.retryAt, ctx.localeTag, ctx.timeZone, false))}</span>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>
        <div>
          <Note title={c.notYetTitle}>
            <p>{c.notYetBody}</p>
            {pending > 0 ? (
              <LinkButton href="/admin/ai-replies?view=queue" newTab>
                {c.review.replace("{n}", String(pending))}
              </LinkButton>
            ) : null}
          </Note>
          <Note title={c.secretTitle}>
            <p>{c.secretBody}</p>
            <LinkButton href="/admin/ai-replies" newTab>
              {c.secretOpen}
            </LinkButton>
          </Note>
        </div>
      </div>
      {readOnly ? null : (
        <section className="as-upload" aria-labelledby="as-upload-h">
          <div className="as-topics__head">
            <h2 id="as-upload-h">{state.hasBeds24 ? c.upload : c.uploadAll}</h2>
            {state.hasBeds24 ? (
              <button type="button" className="gm-btn" aria-expanded={uploadOpen} aria-controls="as-upload" onClick={() => setUploadOpen((v) => !v)}>
                {uploadOpen ? c.uploadClose : c.uploadAll}
              </button>
            ) : null}
          </div>
          <p className="as__sub">{c.uploadHelp}</p>
          <div id="as-upload" hidden={!uploadOpen} style={{ marginTop: 16 }}>
            {uploadOpen ? <KbReferenceView copy={kbCopy} locale={ctx.locale} timeZone={ctx.timeZone} buildings={buildings} onToast={(m, tone) => ctx.toast(m, tone === "error" ? "error" : undefined)} /> : null}
          </div>
        </section>
      )}
    </StepFrame>
  );
}
