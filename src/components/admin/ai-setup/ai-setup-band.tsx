import Link from "next/link";
import { overseasConsentMissing } from "@/lib/ai/ai-settings-model";
import type { AiSetupState } from "@/lib/ai/setup-types";
import type { Dictionary } from "@/lib/i18n";
import { AI_SETTINGS_PATH } from "./ai-pause";
import { AI_SETUP_PATH, AI_SETUP_STEPS, bandKind, resumeStep, type AiSetupCopy } from "./ai-setup-view";

/**
 * 지식베이스 맨 위 띠 — AI 꺼짐 · 세팅 이어 하기 · 멈춤 · 동의를 거둬 멈춤 · 동의 필요. 할 일이 없으면 그리지 않는다.
 * 멈춤 띠의 다시 켜기는 설정 › AI 로 가는 링크(51a §12-1 · 결정 3) — 켜고 멈추기는 그 한 곳에서.
 */
export function AiSetupBand({ copy, settingsCopy, state, supportMode }: { copy: AiSetupCopy; settingsCopy: Pick<Dictionary["aiSettings"], "kbResume" | "viewSetup">; state: AiSetupState | null; supportMode: boolean }) {
  const kind = bandKind(state);
  if (!state || !kind) return null;
  const c = copy.band;
  const canManage = state.canManage && !supportMode;
  const next = resumeStep(state);
  const total = AI_SETUP_STEPS.length;
  const done = next - 1;

  const text =
    kind === "consent"
      ? { title: c.consentTitle, body: consentBody(state, c) }
      : kind === "withdrawn"
        ? { title: c.withdrawnTitle, body: canManage ? c.withdrawnBody : c.withdrawnStaff }
        : kind === "paused"
          ? { title: c.pausedTitle, body: c.pausedBody }
          : kind === "resume"
            ? { title: c.resumeTitle, body: c.resumeBody.replace("{a}", String(next)).replace("{b}", String(total)).replace("{step}", copy.steps[`s${next}` as keyof AiSetupCopy["steps"]]) }
            : { title: c.offTitle, body: c.offBody };
  const link =
    kind === "consent" || kind === "withdrawn"
      ? { href: `${AI_SETUP_PATH}?step=1`, label: kind === "withdrawn" ? copy.consent.again : c.sign }
      : { href: kind === "resume" ? `${AI_SETUP_PATH}?step=${next}` : AI_SETUP_PATH, label: kind === "resume" ? c.go : c.start };

  return (
    <section className="as-band" tabIndex={-1} data-ai-band="" aria-label={text.title}>
      <div className="as-band__text">
        <strong>{text.title}</strong>
        <span>{text.body}</span>
        {canManage ? null : <span>{kind === "withdrawn" ? c.withdrawnAsk : kind === "paused" ? c.pausedAsk : c.askAdmin}</span>}
        {kind === "resume" ? (
          <div className="as-bar" role="progressbar" aria-label={c.progressAria} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
            <span style={{ transform: `scaleX(${done / total})` }} />
          </div>
        ) : null}
      </div>
      {canManage && kind !== "paused" ? (
        <Link className="gm-btn gm-btn--primary" href={link.href}>
          {link.label}
        </Link>
      ) : kind !== "withdrawn" && (state.canTest || state.canManage) ? (
        <div className="as-band__acts">
          <Link className={kind === "paused" ? "gm-btn gm-btn--ghost" : "gm-btn"} href={AI_SETUP_PATH}>
            {kind === "paused" ? settingsCopy.viewSetup : c.view}
          </Link>
          {kind === "paused" && canManage ? (
            <Link className="gm-btn gm-btn--primary" href={AI_SETTINGS_PATH}>
              {settingsCopy.kbResume}
            </Link>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** 한도에 걸린 동안에는 「초안은 계속 만든다」고 말하지 않는다. 동의 기록이 없는 회사는 AI 가 돌지 않으므로 「초안이 생기지 않는다」고 말한다. */
function consentBody(state: AiSetupState, c: AiSetupCopy["band"]): string {
  if (overseasConsentMissing(state.consents.overseas_processing)) return c.withdrawnStaff;
  const outdated = state.consents.overseas_processing.outdated;
  if (state.capBlocked) return outdated ? c.consentOutdatedCap : c.consentBodyCap;
  return outdated ? c.consentOutdated : c.consentBody;
}
