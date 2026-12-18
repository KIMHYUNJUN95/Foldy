"use client";

import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { revokeAiConsent, setAiPaused } from "@/actions/ai-setup";
import { setupError } from "@/components/admin/ai-setup/ai-setup-parts";
import type { AiSetupCopy } from "@/components/admin/ai-setup/ai-setup-view";
import {
  ADMIN_TOAST_ERROR_MS,
  AdminToast,
  useAdminToast,
} from "@/components/admin/shared/admin-toast";
import { TaskToast } from "@/components/tasks/task-toast";
import type {
  AiSettingsAccess,
  AiUsageSummary,
} from "@/lib/ai/ai-settings-model";
import type { AiSetupConsentKind } from "@/lib/ai/setup-types";
import { haptic } from "@/lib/haptics";
import {
  AiSettingsView,
  type AiSettingsCopy,
  type AiSettingsViewState,
} from "./ai-settings-view";

type Props = {
  copy: AiSettingsCopy & { errors: AiSetupCopy["errors"] };
  state: AiSettingsViewState;
  usage: AiUsageSummary;
  access: AiSettingsAccess;
  variant: "pc" | "mobile";
  localeTag: string;
  timeZone: string | null;
  month: number;
  resetMonth: { year: number; month: number };
  resumeHref: string;
};

/**
 * 설정 › AI 저장 · 알림(51a §12-1). 멈추기 · 다시 켜기 · 동의 거두기를 부르고 화면을 다시 읽는다 — 권한은 서버가 다시 거른다.
 * PC 는 대시보드 공용 알림(AdminToast), 모바일은 앱 공용 알림(TaskToast).
 */
export function AiSettingsScreen(props: Props) {
  const { copy, state, variant } = props;
  const router = useRouter();
  const admin = useAdminToast();
  const [mobileToast, setMobileToast] = useState<{
    message: string;
    error: boolean;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  /** 방금 바꾼 멈춤 값 — 다시 읽은 뒤 바뀐 버튼(또는 머리)으로 초점을 한 번만 옮긴다. */
  const target = useRef<boolean | null>(null);

  useEffect(() => {
    if (saving || refreshing || target.current === null) return;
    target.current = null;
    const lost =
      !document.activeElement || document.activeElement === document.body;
    if (!lost) return;
    document
      .querySelector<HTMLElement>("[data-ai-switch], [data-ai-band]")
      ?.focus({ preventScroll: true });
  }, [state.paused, saving, refreshing]);

  const notify = (message: string, error: boolean) => {
    if (variant === "pc") {
      admin.showToast(message, false, error ? ADMIN_TOAST_ERROR_MS : undefined);
    } else {
      setMobileToast({ message, error });
    }
  };

  const run = async (
    call: () => Promise<{ ok: boolean; error?: string } | null>,
    okMessage: string,
    pausedTarget: boolean | null,
  ) => {
    if (saving || refreshing) return;
    setSaving(true);
    const result = await call().catch(() => null);
    if (result?.ok) {
      haptic("success");
      notify(okMessage, false);
    } else {
      notify(
        setupError(
          result && !result.ok ? result.error : undefined,
          copy.errors,
        ),
        true,
      );
    }
    target.current = pausedTarget;
    // 막혔을 때도 다시 읽는다 — 다른 사람이 그사이 멈췄거나 동의를 거뒀을 수 있다.
    startRefresh(() => router.refresh());
    setSaving(false);
  };

  const onPause = (paused: boolean) =>
    void run(
      () => setAiPaused(paused),
      paused ? copy.setup.on.pausedToast : copy.setup.on.resumedToast,
      paused,
    );
  const onRevoke = (kind: AiSetupConsentKind) =>
    void run(
      () => revokeAiConsent(kind),
      copy.setup.consent.withdrawnToast,
      null,
    );

  return (
    <>
      <AiSettingsView
        {...props}
        saving={saving || refreshing}
        onPause={onPause}
        onRevoke={onRevoke}
      />
      {variant === "pc" && admin.toast ? (
        <AdminToast
          message={admin.toast.message}
          action={admin.toast.action}
          onDismiss={admin.dismiss}
          onPauseChange={admin.setPaused}
        />
      ) : null}
      {variant === "mobile" && mobileToast ? (
        <TaskToast
          icon={mobileToast.error ? undefined : Check}
          message={mobileToast.message}
          tone={mobileToast.error ? "danger" : "neutral"}
          role={mobileToast.error ? "alert" : "status"}
          onDismiss={() => setMobileToast(null)}
        />
      ) : null}
    </>
  );
}
