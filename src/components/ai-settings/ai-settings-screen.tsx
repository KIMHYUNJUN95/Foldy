"use client";

import { useState } from "react";
import { revokeAiConsent, setAiPaused } from "@/actions/ai-setup";
import { setYuraMemoryEnabledAction } from "@/actions/yura-chat";
import type { AiSetupCopy } from "@/components/admin/ai-setup/ai-setup-view";
import type {
  AiSettingsAccess,
  AiUsageSummary,
} from "@/lib/ai/ai-settings-model";
import type { AiConsentKind } from "@/lib/ai/setup-types";
import type { YuraLevelsCopy } from "@/lib/yura-levels-i18n";
import {
  AiSettingsView,
  type AiSettingsCopy,
  type AiSettingsViewState,
  type AiSettingsYura,
} from "./ai-settings-view";
import { useAiSettingsSave, useYuraLevels } from "./use-ai-settings-save";
import type { YuraLevelsData } from "./yura-levels";

type Props = {
  copy: AiSettingsCopy & { errors: AiSetupCopy["errors"]; levels: YuraLevelsCopy };
  state: AiSettingsViewState;
  usage: AiUsageSummary;
  access: AiSettingsAccess;
  /** 회사 설정 「유라 기억」(51b §11-2). null = 읽지 못함. */
  yura: AiSettingsYura | null;
  /** 「유라가 할 수 있는 일」(51b §11-5). null = 이 세션에는 없음(지원 보기), "failed" = 읽지 못함. */
  yuraLevels: YuraLevelsData | null;
  variant: "pc" | "mobile";
  localeTag: string;
  timeZone: string | null;
  month: number;
  resetMonth: { year: number; month: number };
  resumeHref: string;
};

/**
 * 설정 › AI(51a §12-1). 멈추기 · 다시 켜기 · 동의 거두기 · 「유라 기억」(51b §11-2) · 「유라가 할 수 있는 일」(51b §11-5)을 부르고
 * 화면을 다시 읽는다 — 권한은 서버가 다시 거른다.
 */
export function AiSettingsScreen(props: Props) {
  const { copy, variant } = props;
  const save = useAiSettingsSave(variant, copy.errors);
  const { busy, run } = save;
  const levels = useYuraLevels(props.yuraLevels, { copy: copy.levels, managerNote: copy.yura.managerNote }, save);
  /** 방금 누른 「유라 기억」 값 — 저장하고 다시 읽는 동안만 보여 준다(누르자마자 움직이게). 실패하면 바로 버린다. */
  const [memoryPending, setMemoryPending] = useState<boolean | null>(null);

  const onMemory = (enabled: boolean) => {
    if (busy) return;
    setMemoryPending(enabled);
    void run(() => setYuraMemoryEnabledAction({ enabled }), enabled ? copy.yura.onToast : copy.yura.offToast, { onFail: () => setMemoryPending(null) });
  };
  const yura =
    props.yura && busy && memoryPending !== null
      ? { ...props.yura, memoryEnabled: memoryPending }
      : props.yura;

  const onPause = (paused: boolean) => {
    setMemoryPending(null);
    // 멈춤이 바뀌면 누른 버튼이 다른 버튼(또는 머리)으로 바뀐다.
    void run(() => setAiPaused(paused), paused ? copy.setup.on.pausedToast : copy.setup.on.resumedToast, { focus: "[data-ai-switch], [data-ai-band]" });
  };
  const onRevoke = (kind: AiConsentKind) => {
    setMemoryPending(null);
    void run(() => revokeAiConsent(kind), copy.setup.consent.withdrawnToast);
  };

  return (
    <>
      <AiSettingsView {...props} levels={levels} saving={busy} yura={yura} onMemory={onMemory} onPause={onPause} onRevoke={onRevoke} />
      {save.toast}
    </>
  );
}
