"use client";

import type { AiSetupCopy } from "@/components/admin/ai-setup/ai-setup-view";
import type { YuraLevelsCopy } from "@/lib/yura-levels-i18n";
import { useAiSettingsSave, useYuraLevels } from "./use-ai-settings-save";
import { YuraLevels, type YuraLevelsData } from "./yura-levels";

/** 모바일 설정 › AI › 유라가 할 수 있는 일(51b §11-5) — 폰 · 폴드의 하위 화면 본문. */
export function YuraLevelsScreen({ copy, data, errors, managerNote }: { copy: YuraLevelsCopy; data: YuraLevelsData; errors: AiSetupCopy["errors"]; managerNote: string }) {
  const save = useAiSettingsSave("mobile", errors);
  const levels = useYuraLevels(data, { copy, managerNote }, save);
  return (
    <div className="gm-root ais ais--mobile ais--levels">
      {levels ? <YuraLevels {...levels} heading={false} variant="mobile" /> : null}
      {save.toast}
    </div>
  );
}
