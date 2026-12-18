import Link from "next/link";
import type { Dictionary } from "@/lib/i18n";
import { AI_SETUP_PATH } from "./ai-setup-view";

/** 회사 AI 켜고 멈추기 · 사용량 · 동의는 설정 › AI 한 곳에서(51a §12-1 · 결정 3, 2026-12-18). */
export const AI_SETTINGS_PATH = "/admin/settings/ai";

/**
 * 지식베이스 요약 줄 오른쪽 — 회색 「회사 AI 켜짐」 · 답장 세팅 보기 · 회사 AI 설정. 멈추기는 설정 › AI 로 옮겼다(결정 3).
 */
export function AiOnLine({ copy, canView }: { copy: Pick<Dictionary["aiSettings"], "kbOn" | "kbSettings" | "viewSetup">; canView: boolean }) {
  return (
    <div className="as-on">
      <span>{copy.kbOn}</span>
      {canView ? (
        <Link className="gm-btn as-on__btn" href={AI_SETUP_PATH}>
          {copy.viewSetup}
        </Link>
      ) : null}
      <Link className="gm-btn as-on__btn" href={AI_SETTINGS_PATH}>
        {copy.kbSettings}
      </Link>
    </div>
  );
}
