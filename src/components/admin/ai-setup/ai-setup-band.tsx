import Link from "next/link";
import type { AiSetupState } from "@/lib/ai/setup-types";
import { AI_SETUP_PATH, AI_SETUP_STEPS, bandKind, resumeStep, type AiSetupCopy } from "./ai-setup-view";

/** 지식베이스 맨 위 띠 — AI 꺼짐 · 세팅 이어 하기 · 멈춤 · 동의 필요. 할 일이 없으면 그리지 않는다. */
export function AiSetupBand({ copy, state, supportMode }: { copy: AiSetupCopy; state: AiSetupState | null; supportMode: boolean }) {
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
      : kind === "paused"
        ? { title: c.pausedTitle, body: c.pausedBody }
        : kind === "resume"
          ? { title: c.resumeTitle, body: c.resumeBody.replace("{a}", String(next)).replace("{b}", String(total)).replace("{step}", copy.steps[`s${next}` as keyof AiSetupCopy["steps"]]) }
          : { title: c.offTitle, body: c.offBody };
  const link =
    kind === "consent"
      ? { href: `${AI_SETUP_PATH}?step=1`, label: c.sign }
      : { href: kind === "resume" ? `${AI_SETUP_PATH}?step=${next}` : AI_SETUP_PATH, label: kind === "resume" ? c.go : c.start };

  return (
    <section className="as-band" aria-label={text.title}>
      <div className="as-band__text">
        <strong>{text.title}</strong>
        <span>{text.body}</span>
        {canManage || kind === "paused" ? null : <span>{c.askAdmin}</span>}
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
      ) : state.canTest || state.canManage ? (
        <Link className="gm-btn" href={AI_SETUP_PATH}>
          {c.view}
        </Link>
      ) : null}
    </section>
  );
}

/** 한도에 걸린 동안에는 「초안은 계속 만든다」고 말하지 않는다. */
function consentBody(state: AiSetupState, c: AiSetupCopy["band"]): string {
  const outdated = Object.values(state.consents).some((consent) => consent.outdated);
  if (state.capBlocked) return outdated ? c.consentOutdatedCap : c.consentBodyCap;
  return outdated ? c.consentOutdated : c.consentBody;
}
