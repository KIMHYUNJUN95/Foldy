"use client";

import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import { getYuraBundleLevelsAction, setYuraBundleLevelAction } from "@/actions/yura-actions";
import { setupError } from "@/components/admin/ai-setup/ai-setup-parts";
import type { AiSetupCopy } from "@/components/admin/ai-setup/ai-setup-view";
import { ADMIN_TOAST_ERROR_MS, AdminToast, useAdminToast } from "@/components/admin/shared/admin-toast";
import { TaskToast } from "@/components/tasks/task-toast";
import type { YuraBundleLevel } from "@/lib/ai-yura/tools/types";
import { haptic } from "@/lib/haptics";
import type { YuraLevelRow } from "@/lib/yura-level-rows";
import type { YuraLevelsData, YuraLevelsProps } from "./yura-levels";

type SaveResult = { ok: boolean; error?: string } | null;

/**
 * 설정 › AI 의 저장 · 알림 · 다시 읽기(51a §12-1). PC 는 대시보드 공용 알림(AdminToast), 모바일은 앱 공용 알림(TaskToast).
 * 서버가 거절했을 때도 다시 읽는다 — 다른 사람이 그사이 멈췄거나 동의를 거뒀을 수 있다.
 * 요청 자체가 실패하면(연결 끊김) 알리기만 한다 — 그때 `router.refresh()` 를 부르면 화면이 브라우저 오류 페이지로 바뀐다.
 */
export function useAiSettingsSave(variant: "pc" | "mobile", errors: AiSetupCopy["errors"]) {
  const router = useRouter();
  const admin = useAdminToast();
  const [mobileToast, setMobileToast] = useState<{ message: string; error: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = saving || refreshing;
  /** 저장하는 동안 버튼이 꺼지면 초점이 사라진다 — 끝난 뒤 한 번만 돌려줄 자리. */
  const focusTarget = useRef<string | null>(null);

  useEffect(() => {
    if (busy || focusTarget.current === null) return;
    const selector = focusTarget.current;
    focusTarget.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    document.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  }, [busy]);

  const notify = (message: string, error: boolean) => {
    if (variant === "pc") admin.showToast(message, false, error ? ADMIN_TOAST_ERROR_MS : undefined);
    else setMobileToast({ error, message });
  };
  const run = async (call: () => Promise<SaveResult>, okMessage: string | null, options: { focus?: string; forbidden?: string; onFail?: () => void } = {}) => {
    if (busy) return;
    setSaving(true);
    const result = await call().catch(() => null);
    if (result?.ok) {
      if (okMessage !== null) {
        haptic("success");
        notify(okMessage, false);
      }
    } else {
      options.onFail?.();
      notify(result?.error === "forbidden" && options.forbidden ? options.forbidden : setupError(result?.error, errors), true);
    }
    focusTarget.current = options.focus ?? null;
    if (result) startRefresh(() => router.refresh());
    setSaving(false);
  };

  const toast =
    variant === "pc" ? (
      admin.toast ? <AdminToast message={admin.toast.message} action={admin.toast.action} onDismiss={admin.dismiss} onPauseChange={admin.setPaused} /> : null
    ) : mobileToast ? (
      <TaskToast
        icon={mobileToast.error ? undefined : Check}
        message={mobileToast.message}
        tone={mobileToast.error ? "danger" : "neutral"}
        role={mobileToast.error ? "alert" : "status"}
        onDismiss={() => setMobileToast(null)}
      />
    ) : null;

  return { busy, run, toast };
}

/** 「유라가 할 수 있는 일」의 값과 저장. 서버가 됐다고 돌려준 값만 보이고, 다시 읽은 값이 오면 그것을 따른다. */
export function useYuraLevels(
  loaded: YuraLevelsData | null,
  { copy, managerNote }: Pick<YuraLevelsProps, "copy" | "managerNote">,
  { busy, run }: Pick<ReturnType<typeof useAiSettingsSave>, "busy" | "run">,
): YuraLevelsProps | null {
  const [saved, setSaved] = useState<{ over: YuraLevelsData | null; data: YuraLevelsData } | null>(null);
  if (!loaded) return null;
  /** 서버가 돌려준 값을 바로 보인다(다시 읽은 값이 오면 그것이 이긴다). */
  const show = async (call: ReturnType<typeof getYuraBundleLevelsAction>) => {
    const result = await call;
    if (result.ok) setSaved({ data: result.data, over: loaded });
    return result;
  };
  return {
    copy,
    data: saved?.over === loaded ? saved.data : loaded,
    managerNote,
    onLevel: (row: YuraLevelRow, level: YuraBundleLevel) =>
      void run(
        () => show(setYuraBundleLevelAction({ keys: row.keys, level })),
        copy.savedToast.replace("{name}", copy.rows[row.key].name),
        { focus: `[data-yura-row="${row.key}"] button, button[data-yura-row="${row.key}"]`, forbidden: managerNote },
      ),
    onRetry: () => void run(() => show(getYuraBundleLevelsAction()), null),
    saving: busy,
  };
}
