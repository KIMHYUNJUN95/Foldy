import type { AiSetupState } from "@/lib/ai/setup-types";
import type { YuraResult } from "@/lib/ai-yura/chat/chat-model";
import type { AiSettingsViewState } from "./ai-settings-view";
import type { YuraLevelsData } from "./yura-levels";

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

/** 「유라가 할 수 있는 일」 — 볼 수 없는 세션은 null(구역 없음), 읽지 못했으면 "failed"(「사용 안 함」과 다르게 보인다). */
export function pickYuraLevels(result: YuraResult<Exclude<YuraLevelsData, "failed">> | null): YuraLevelsData | null {
  if (result?.ok) return result.data;
  return result?.error === "forbidden" ? null : "failed";
}
