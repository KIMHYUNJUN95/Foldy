"use client";

import { PushSubscribeRow, type PushRowCopy } from "@/components/notifications/push-subscribe-row";
import type { NotificationSettingsView } from "@/lib/notifications/settings-model";

import { CompanySettings } from "./company-settings";
import { NsToast, useNsToast, type NsCopy } from "./ns-shared";
import { PersonalSettings } from "./personal-settings";

/**
 * 알림 설정(N4) 한 화면 — 모바일(설정 › 알림)과 대시보드(설정 › 알림)가 같은 조각을 다르게 놓는다.
 * - 모바일: 폰 · 폴드 = 한 줄(내 알림 → 회사 알림), 태블릿 + 회사 칸 = 두 칸. 편집은 공용 BottomSheet(태블릿은 가운데 카드).
 * - 대시보드: 왼쪽 = 내 알림 + 회사 묶음 줄, 오른쪽 = 고른 묶음 편집 + 저장 막대. 모바일로 가는 링크는 없다.
 * 회사 칸은 서버가 `automation.manage` 일 때만 데이터를 준다(`view.company`).
 */
export function NotificationSettingsScreen({
  copy,
  view,
  variant,
  pushCopy,
}: {
  copy: NsCopy;
  view: NotificationSettingsView;
  variant: "mobile" | "admin";
  /** 모바일만 — 「이 기기」 줄(푸시 켜기). */
  pushCopy?: PushRowCopy;
}) {
  const { toast, show, hide } = useNsToast();

  const personal = (
    <PersonalSettings
      copy={copy}
      device={variant === "mobile" && pushCopy ? <PushSubscribeRow copy={pushCopy} presentation="card" /> : undefined}
      followHref={variant === "mobile" ? "/mobile/notifications" : null}
      showToast={show}
      variant={variant}
      view={view.personal}
    />
  );

  const toastNode = <NsToast onDismiss={hide} toast={toast} undoLabel={copy.undo} />;

  if (variant === "admin") {
    return (
      <div className="ns ns-admin-toast">
        {view.company ? (
          <CompanySettings copy={copy} personal={personal} showToast={show} variant="admin" view={view.company} />
        ) : (
          <div className="ns-admin-only">{personal}</div>
        )}
        {toastNode}
      </div>
    );
  }

  return (
    <div className={view.company ? "ns ns-m has-company" : "ns ns-m"}>
      <h1 data-large-title="">{copy.title}</h1>
      <div className="ns-cols">
        {personal}
        {view.company ? <CompanySettings copy={copy} showToast={show} variant="mobile" view={view.company} /> : null}
      </div>
      {toastNode}
    </div>
  );
}
