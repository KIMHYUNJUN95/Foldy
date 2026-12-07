"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { switchOrganization } from "@/actions/organization-switch";
import type { Role } from "@/config/roles";
import type { SwitchableOrganization } from "@/lib/active-organization";
import { haptic } from "@/lib/haptics";
import { finishOrgSwitch } from "@/lib/org-switch-client";
import {
  ORG_SWITCH_IDLE,
  decideOrgPick,
  orgInitial,
  orgLogoColor,
  settleOrgSwitch,
  type OrgSwitchState,
} from "@/lib/org-switch-view";
import "@/components/shell/org-switch.css";

/**
 * 회사 줄 목록 — PC 내 메뉴의 「회사 고르기」와 모바일 시트가 같이 쓴다(PMS 0-B UI, 2026-12-07).
 * 지금 회사를 누르면 닫기만. 다른 회사 → `switchOrganization` → 서버가 받아 주면 성공 햅틱 · 흰 화면(120ms) ·
 * `finishOrgSwitch`(회사별 저장값 · 화면 저장본 지우고 전체 새로 불러오기). 실패하면 줄을 되살리고 빨간 안내 한 줄.
 * docs/engineering/17-appendix/17a-0ABE.md 「0-B」
 */

const FADE_MS = 120;

function fadePageToWhite(): Promise<void> {
  const cover = document.createElement("div");
  cover.className = "osw-fade";
  cover.setAttribute("aria-hidden", "true");
  // 스와이프 뒤로가기가 이 덮개를 겹친 화면으로 보고 시작하지 않게(src/lib/swipe-back/controller.ts OVERLAY_SELECTOR).
  cover.setAttribute("data-native-back-overlay", "");
  document.body.appendChild(cover);
  // 붙인 직후 값을 한 번 읽어 시작 상태(투명)를 확정한 뒤 켠다 — 안 그러면 전환 없이 바로 흰색.
  void cover.getBoundingClientRect();
  cover.setAttribute("data-on", "");
  return new Promise((resolve) => setTimeout(resolve, FADE_MS));
}

export function OrgSwitchList({
  copy,
  currentId,
  focusCurrentOnMount = false,
  itemRole,
  onBusyChange,
  onClose,
  organizations,
  roleLabels,
}: {
  copy: { switching: string; failed: string; unavailable: string };
  currentId: string;
  /** 키보드 · 메뉴에서 열었을 때 지금 회사 줄에 초점. */
  focusCurrentOnMount?: boolean;
  /** PC 메뉴 안에서는 `menuitem`. */
  itemRole?: "menuitem";
  onBusyChange?: (busy: boolean) => void;
  onClose: () => void;
  organizations: readonly SwitchableOrganization[];
  roleLabels: Record<Role, string>;
}) {
  const [state, setState] = useState<OrgSwitchState>(ORG_SWITCH_IDLE);
  // 두 번 누르기 막기 — 상태 반영 전에 온 두 번째 누름도 같은 값으로 거른다.
  const stateRef = useRef<OrgSwitchState>(ORG_SWITCH_IDLE);
  const listRef = useRef<HTMLDivElement | null>(null);
  const router = useRouter();

  // 뒤로 가기로 bfcache(Safari · iOS WebView)에서 이 화면이 되살아나면 흰 덮개 · 이동 중 상태가 그대로 남는다 —
  // 이전 회사 화면이라 어차피 낡았으니 새로 불러온다.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  // 실패하면 누른 줄로 초점을 돌려준다 — 이동 중엔 줄이 막혀 초점이 body 로 빠졌다(Esc · 화살표가 계속 되게).
  const failedTargetId = state.status === "failed" ? state.targetId : null;
  useEffect(() => {
    if (!failedTargetId) return;
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-org-id]") ?? []);
    const target =
      rows.find((row) => row.dataset.orgId === failedTargetId) ??
      rows.find((row) => row.getAttribute("aria-current") === "true");
    target?.focus();
  }, [failedTargetId]);

  useEffect(() => {
    if (!focusCurrentOnMount) return;
    const current = listRef.current?.querySelector<HTMLButtonElement>('[aria-current="true"]');
    (current ?? listRef.current?.querySelector<HTMLButtonElement>("button"))?.focus();
  }, [focusCurrentOnMount]);

  const update = (next: OrgSwitchState) => {
    stateRef.current = next;
    setState(next);
    onBusyChange?.(next.status === "pending");
  };

  const pick = async (organizationId: string) => {
    const decision = decideOrgPick(stateRef.current, organizationId, currentId);
    if (decision.action === "ignore") return;
    if (decision.action === "close") {
      onClose();
      return;
    }
    update(decision.next);
    let result: Awaited<ReturnType<typeof switchOrganization>>;
    try {
      result = await switchOrganization({ organizationId });
    } catch {
      result = { ok: false, error: "failed" };
    }
    const settled = settleOrgSwitch(stateRef.current, result);
    if (!result.ok) {
      update(settled);
      // 서버가 그 회사는 안 된다고 하면(정지 · 소속 빠짐) 목록이 낡은 것 — 세션 목록을 다시 받는다.
      if (settled.status === "failed" && settled.kind === "unavailable") router.refresh();
      return;
    }
    // 서버가 확정한 뒤에만 성공 햅틱(src/lib/haptics.ts 규칙).
    haptic("success");
    await fadePageToWhite();
    await finishOrgSwitch(result.landing);
  };

  const pendingId = state.status === "pending" ? state.targetId : null;

  return (
    <div>
      <div className="osw-list" ref={listRef} role={itemRole ? "group" : undefined}>
        {organizations.map((org) => {
          const current = org.id === currentId;
          const pending = org.id === pendingId;
          return (
            <button
              aria-busy={pending || undefined}
              aria-current={current ? "true" : undefined}
              className="osw-row"
              data-dim={pendingId && !pending ? "" : undefined}
              data-org-id={org.id}
              data-osw-item=""
              disabled={pendingId !== null}
              key={org.id}
              onClick={() => void pick(org.id)}
              role={itemRole}
              type="button"
            >
              <span aria-hidden="true" className="osw-row__logo" style={{ background: orgLogoColor(org.id) }}>
                {orgInitial(org.name)}
              </span>
              <span className="osw-row__txt">
                <span className="osw-row__nm">{org.name}</span>
                <span className="osw-row__role">{roleLabels[org.role] ?? ""}</span>
              </span>
              <span className="osw-row__end">
                {pending ? (
                  <span aria-label={copy.switching} className="osw-spin" role="status" />
                ) : current ? (
                  <Check aria-hidden="true" strokeWidth={2.4} />
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
      {state.status === "failed" ? (
        <p className="osw-error" role="alert">
          {state.kind === "unavailable" ? copy.unavailable : copy.failed}
        </p>
      ) : null}
    </div>
  );
}
