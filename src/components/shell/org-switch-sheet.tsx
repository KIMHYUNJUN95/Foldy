"use client";

import { useId, useState } from "react";
import { ArrowLeftRight, ChevronRight } from "lucide-react";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { OrgSwitchList } from "@/components/shell/org-switch-list";
import type { Role } from "@/config/roles";
import type { SwitchableOrganization } from "@/lib/active-organization";
import { otherOrganizationCount, shouldShowOrgSwitch } from "@/lib/org-switch-view";
import "@/components/shell/org-switch.css";

/**
 * 모바일 회사 바꾸기(PMS 0-B UI) — 「다른 회사로 이동」 줄과 「회사 고르기」 시트.
 * 줄은 메뉴 서랍(`MobileMenuPanel`)과 태블릿 사이드바(`MobileSideNav`) 두 곳에 서고, 시트는 셸(`MobileShell`)이
 * **하나만** 그린다(열림 상태도 셸에). docs/product/16-mobile-navigation.md 「메뉴 서랍 — 다른 회사로 이동」
 */

export type MobileOrgSwitchData = {
  copy: {
    chooseCompany: string;
    failed: string;
    moreCount: string;
    switchCompany: string;
    switching: string;
    unavailable: string;
  };
  currentId: string;
  organizations: readonly SwitchableOrganization[];
  roleLabels: Record<Role, string>;
};

/**
 * 2곳 미만이면 아무것도 그리지 않는다.
 * `compact` = 태블릿 사이드바(248px) — 「N곳 더」를 빼서 이름표가 한 줄에 들어가게(〉는 남김). 서랍 · 폰은 그대로.
 */
export function OrgSwitchRow({
  className,
  compact = false,
  data,
  onOpen,
}: {
  className?: string;
  compact?: boolean;
  data: MobileOrgSwitchData;
  onOpen: () => void;
}) {
  if (!shouldShowOrgSwitch(data.organizations)) return null;
  const others = otherOrganizationCount(data.organizations, data.currentId);
  return (
    <button aria-haspopup="dialog" className={className ? `osw-mrow ${className}` : "osw-mrow"} onClick={onOpen} type="button">
      <ArrowLeftRight aria-hidden="true" />
      <span className="osw-mrow__lbl">{data.copy.switchCompany}</span>
      {compact ? null : (
        <span className="osw-mrow__meta">{data.copy.moreCount.replace("{count}", String(others))}</span>
      )}
      <ChevronRight aria-hidden="true" className="osw-mrow__chev" />
    </button>
  );
}

export function OrgSwitchSheet({
  data,
  onClose,
  open,
}: {
  data: MobileOrgSwitchData;
  onClose: () => void;
  open: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  if (!open || !shouldShowOrgSwitch(data.organizations)) return null;
  return (
    <BottomSheet ariaLabelledBy={titleId} dismissDisabled={busy} onClose={onClose}>
      {({ close }) => (
        <div className="px-1 pb-2">
          <h2 className="osw-sheet__t" id={titleId}>
            {data.copy.chooseCompany}
          </h2>
          <OrgSwitchList
            copy={{ switching: data.copy.switching, failed: data.copy.failed, unavailable: data.copy.unavailable }}
            currentId={data.currentId}
            onBusyChange={setBusy}
            onClose={close}
            organizations={data.organizations}
            roleLabels={data.roleLabels}
          />
        </div>
      )}
    </BottomSheet>
  );
}
