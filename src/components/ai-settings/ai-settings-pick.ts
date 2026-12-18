import type { AiSetupState } from "@/lib/ai/setup-types";
import type { AiSettingsViewState } from "./ai-settings-view";

/** 설정 › AI 화면에 필요한 칸만 — 세팅 상태 전체(프로필 · 주제 등)를 클라이언트로 보내지 않는다. */
export function pickAiSettingsState(state: AiSetupState): AiSettingsViewState {
  return {
    enabled: state.enabled,
    paused: state.paused,
    pausedAt: state.pausedAt,
    pausedByName: state.pausedByName,
    setupStep: state.setupStep,
    capBlocked: state.capBlocked,
    consents: state.consents,
  };
}
