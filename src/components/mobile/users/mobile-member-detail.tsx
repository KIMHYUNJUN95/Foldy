"use client";

import { Fragment, useEffect, useRef, useState, useTransition } from "react";
import { IdDocumentPanel } from "@/components/identity/id-document-panel";
import { useRouter } from "next/navigation";
import { Check, ChevronRight, CircleAlert, Lock, Phone } from "lucide-react";
import Link from "next/link";
import {
  deleteMember,
  setMemberStatus,
  unlockMemberLogin,
} from "@/actions/users";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { haptic } from "@/lib/haptics";
import { settleAction } from "@/lib/settle-action";
import { formatPhoneDisplay, phoneHref } from "@/lib/phone-format";
import { dotDateKey, dotDateOfIso } from "@/lib/users-display";
import { getDictionary, type Locale } from "@/lib/i18n";
import type { MemberPanelVM } from "@/lib/user-management-data";
import { formatMemberHistory } from "@/components/admin/users/member-history";
import { SegmentedControl } from "@/components/shared/segmented-control";
import { resolveTeamName } from "@/lib/team-name";
import { ORG_TIERS } from "@/config/capabilities";
import { isOrgTier } from "@/lib/member-tier";
import { TierLockNote, memberTierDisplay, tierConfirmCopy, tierLabel, useTierChange } from "@/components/shared/member-tier-ui";
import { MobileUsersToast, type UsersToast } from "./mobile-users-toast";
import "./mobile-users.css";

/**
 * 모바일 사용자 관리 — 멤버 상세(2026-10-20, 시안 ④ ~ ⑩). 대시보드 오른쪽 패널(`users-console.tsx` 의 MemberPanel)과 **같은 서버 액션 ·
 * 같은 판정**이고 모양만 모바일이다:
 * - 연락처(전화는 누르면 걸기) → 단계(J5 ③ 고르기 버튼 · 시트 안 확인) · 팀 · 고용 형태 · 상태(비활성은 확인 시트).
 * - 권한은 단계로만 정해진다(17f §3-1) — 스위치 없이 「권한 보기 ›」 줄 하나 → `/mobile/users/[id]/permissions`(J5 ④ 읽기 전용 표).
 * - 바꿀 수 없는 계정(나 · 대표/전무 · 개발자)은 자물쇠 안내와 값만. 삭제는 이름 옆 빨간 휴지통 → 확인 시트.
 * docs/product/17-user-profile-directory.md 「모바일 사용자 관리」
 */

type Dict = ReturnType<typeof getDictionary>;

const initialOf = (name: string) => name.replace(/\(.*\)/, "").trim().charAt(0) || "?";

function errorText(code: string | undefined, dict: Dict): string {
  const c = dict.admin.users.console;
  switch (code) {
    case "forbidden":
      return c.errForbidden;
    case "self_update_blocked":
    case "self_grant_blocked":
      return dict.admin.users.errors.self_update_blocked;
    case "has_activity":
      return c.errHasActivity;
    case "has_id_documents":
      return c.errHasIdDocuments;
    case "protected_member":
      return c.errProtected;
    case "last_owner":
      return c.errLastOwner;
    case "stale":
      return c.errStale;
    case "delete_failed":
      return c.errDeleteFailed;
    case "invalid_member":
      return c.errInvalidMember;
    case "invalid_override":
      return c.errInvalidOverride;
    case "min_one_approver":
      return c.errMinApprover;
    case "hourly_excluded":
      return c.errHourly;
    case "not_locked":
      return c.errNotLocked;
    case "expiry_in_past":
    case "invalid_expiry":
      return c.errExpiry;
    default:
      return c.errSaveFailed;
  }
}

export function MobileMemberDetail({
  panel,
  locale,
  shiftSlot,
  payrollSlot,
  followSlot,
}: {
  panel: MemberPanelVM;
  locale: Locale;
  /** 「시프트」 줄(배정 권한이 있을 때만 서버가 그려 넘긴다 — docs/product/37 「4-6」). */
  shiftSlot?: React.ReactNode;
  /** 「급여 설정」 구역(`wages.manage` 가 있을 때만 서버가 그려 넘긴다 — docs/product/39 §3-A). */
  payrollSlot?: React.ReactNode;
  /** N4 「따라가기」 버튼(따라갈 수 있을 때만 서버가 그려 넘긴다). */
  followSlot?: React.ReactNode;
}) {
  const router = useRouter();
  const dict = getDictionary(locale);
  const u = dict.admin.users;
  const c = u.console;
  const m = panel.member;
  const [pending, startTransition] = useTransition();
  const [sheet, setSheet] = useState<"deactivate" | "delete" | null>(null);
  const [toast, setToast] = useState<UsersToast | null>(null);
  const [optStatus, setOptStatus] = useState<string | null>(null);
  const readOnly = m.isSelf || panel.lock !== null;
  // 권한은 단계로 정해진다(0-J J3) — 권한 줄 · 안내 글이 쓰는 단계 이름.
  // 표시 이름 — 활성 운영자면 「개발자」(J-D7). 단계 고르기 · 권한 보기는 실제 단계(`tierLabel`) 그대로.
  const tierName = memberTierDisplay(c, isOrgTier(m.tier) ? m.tier : "staff", m.isDeveloper);
  // 팀 · 고용 형태(J5 ②) — 보여 주기만. 팀 이름은 `resolveTeamName`(기본 이름 그대로인 기본 팀만 번역).
  const team = m.teamId ? panel.teams.find((t) => t.id === m.teamId) : undefined;
  const teamName = team ? resolveTeamName(team, c) : c.teamUnassigned;
  const empType = m.employment ? (m.employment.type === "salaried" ? c.empSalaried : c.empHourly) : null;
  const empText = m.employment && empType ? (m.employment.since ? c.empSince.replace("{type}", empType).replace("{date}", dotDateKey(m.employment.since)) : empType) : "—";
  const dataKey = JSON.stringify([m.tier, m.status]);
  const lastKey = useRef(dataKey);
  useEffect(() => {
    if (lastKey.current === dataKey) return;
    lastKey.current = dataKey;
    setOptStatus(null);
  }, [dataKey]);

  const status = optStatus ?? (m.status === "active" ? "active" : "suspended");

  const show = (next: Omit<UsersToast, "id">) => {
    setToast((prev) => ({ ...next, id: (prev?.id ?? 0) + 1 }));
  };

  // 단계 바꾸기(J5 ③) — 단계 줄을 누르면 시트에서 고르고, 같은 시트가 확인으로 바뀐다. 되돌리기 없음(결정 7) · 판정은 서버.
  const tierCtl = panel.tierControl;
  const memberTier = isOrgTier(m.tier) ? m.tier : null;
  const [tierSheet, setTierSheet] = useState(false);
  // 시트의 확인 버튼 — 시트가 다 닫힌 뒤 보낸다(닫히는 동안 목록으로 되돌아가 보이지 않게).
  const tierConfirmOnClose = useRef(false);
  const tierChange = useTierChange({
    membershipId: m.membershipId,
    currentTier: memberTier,
    c,
    onDone: (text) => show({ kind: "done", text }),
    onError: (text) => show({ kind: "bad", text }),
  });
  const shownTierName = tierLabel(c, tierChange.value);

  // 날짜는 사용자 관리 전체가 한 모양 — 「2026.11.19」(src/lib/users-display.ts).
  const longDate = (iso: string | null) => dotDateOfIso(iso) || "—";

  function run(task: () => Promise<{ ok: boolean; error?: string }>, success: string, rollback?: () => void, undo?: () => void) {
    startTransition(async () => {
      const settled = await settleAction(task);
      if (settled.thrown) {
        haptic("error");
        rollback?.();
        show({ kind: "bad", text: c.errSaveFailed });
        return;
      }
      const result = settled.value;
      if (result.ok) {
        haptic("success");
        show({ kind: undo ? "undo" : "done", text: success, onUndo: undo });
      } else {
        haptic("error");
        rollback?.();
        show({ kind: "bad", text: errorText(result.error, dict) });
        // 다른 사람이 먼저 바꿨다 — 화면이 보여 준 값이 낡았으니 새로 불러온다.
        if (result.error === "stale") router.refresh();
      }
    });
  }

  function changeStatus(next: "active" | "suspended") {
    const before = status;
    setOptStatus(next);
    run(
      () => setMemberStatus(m.membershipId, next),
      c.wToastStatus,
      () => setOptStatus(null),
      () => {
        setOptStatus(before);
        run(() => setMemberStatus(m.membershipId, before), c.mUndone, () => setOptStatus(next));
      },
    );
  }

  const summary = [m.name, tierName, m.email].filter(Boolean);
  const history = formatMemberHistory(panel.history, { dict, locale, teams: panel.teams, memberName: m.name });

  return (
    <div className="muw muw-d">
      <div className="muw-dh">
        <span className="muw-av is-lg" aria-hidden="true">
          {initialOf(m.name)}
        </span>
        <div className="muw-dh__t">
          <h1>
            {m.name || "—"}
            {m.isSelf ? <span className="me">{c.selfChip}</span> : null}
          </h1>
          <span>{tierName}</span>
        </div>
        {followSlot}
      </div>
      {/* 알림 줄 자리는 늘 두고 글만 채운다(화면 읽기가 새 글을 놓치지 않게 — 빈 동안은 CSS 로 자리 없음). */}
      <p className="muw-stale" role="status" data-empty={tierChange.staleText ? undefined : ""}>
        {tierChange.staleText ?? ""}
      </p>

      <div className="muw-kvs">
        <div className="muw-kv">
          <span>{u.email}</span>
          <b>{m.email || "—"}</b>
        </div>
        <div className="muw-kv">
          <span>{c.wPhoneShort}</span>
          {m.phone ? (
            <a href={phoneHref(m.phone)} className="num" aria-label={`${c.mCall} ${formatPhoneDisplay(m.phone)}`}>
              {formatPhoneDisplay(m.phone)}
              <Phone aria-hidden="true" />
            </a>
          ) : (
            <b>—</b>
          )}
        </div>
        <div className="muw-kv">
          <span>{c.wJoinedShort}</span>
          <b className="num">{longDate(m.joinedAt)}</b>
        </div>
        {/* 단계 · 팀 · 고용 형태(J5 ②) — 보여 주기만. 단계 바꾸기(확인 · 충돌)는 ③, 고용 형태 바꾸기 시트는 ⑤. */}
        <div className="muw-kv">
          <span>{c.colTier}</span>
          {tierCtl.mode === "edit" ? (
            <button
              type="button"
              className="val is-fill"
              aria-haspopup="dialog"
              aria-label={`${c.colTier} ${shownTierName}`}
              disabled={tierChange.pending}
              onClick={() => {
                haptic("light");
                tierChange.clearStale();
                setTierSheet(true);
              }}
            >
              {shownTierName}
              <ChevronRight aria-hidden="true" />
            </button>
          ) : tierCtl.mode === "locked" ? (
            <button
              type="button"
              className="val is-fill is-locked"
              aria-disabled="true"
              aria-label={`${c.colTier} ${shownTierName}`}
              aria-describedby="muw-tier-lock"
              onClick={() => haptic("warning")}
            >
              {shownTierName}
              <Lock aria-hidden="true" />
            </button>
          ) : (
            <b>{tierName}</b>
          )}
        </div>
        {tierCtl.mode === "locked" ? (
          <TierLockNote
            id="muw-tier-lock"
            reason={tierCtl.reason}
            lastOwner={panel.lastOwner}
            c={c}
            className="muw-note muw-tier-lock"
            renderLink={(kind, label) => (
              <Link className="muw-inline-link" href={kind === "invite" ? "/mobile/users/invites" : "/mobile/users"}>
                {label}
              </Link>
            )}
          />
        ) : null}
        <div className="muw-kv">
          <span>{c.colTeam}</span>
          <b>{teamName}</b>
        </div>
        {/* 고용 형태는 급여 보기 권한이 있을 때만(서버가 데이터부터 뺀다 — RLS 와 같은 범위). */}
        {panel.canViewEmployment ? (
          <div className="muw-kv">
            <span>{c.colEmployment}</span>
            <b className="num">{empText}</b>
          </div>
        ) : null}
        {/* 국적 + 이름 세 가지(docs/product/41 §2) — 서버가 화면 언어로 만든 줄. */}
        {m.identityRows.map((row) => (
          <div className="muw-kv" key={row.label}>
            <span>{row.label}</span>
            <b>{row.value || "—"}</b>
          </div>
        ))}
        {/* 신분 서류(docs/product/41 R2) — 서버가 staff_documents.view 를 본 뒤에만 실어 보낸다. */}
        {panel.idDocument.canView ? <IdDocumentPanel canReview={panel.idDocument.canReview} doc={panel.idDocument.doc} locale={locale} printHref={panel.idDocument.printHref} /> : null}
      </div>
      {shiftSlot}

      {readOnly ? (
        <>
          <div className="muw-lock" role="note">
            <Lock aria-hidden="true" />
            <span>{m.isSelf ? c.wSelfNote : c.wLockTierNote}</span>
          </div>
          <h2 className="muw-sec">{c.mSettingsTitle}</h2>
          <div className="muw-kv">
            <span>{u.status}</span>
            <b>{m.status === "active" ? c.statusActive : c.statusInactive}</b>
          </div>
          {payrollSlot}
        </>
      ) : (
        <>
          <h2 className="muw-sec">{c.mSettingsTitle}</h2>
          <div style={{ marginTop: 4 }}>
            <div className="muw-kv">
              <span>{u.status}</span>
              <SegmentedControl
                className="muw-kv__seg"
                activation="manual"
                aria-label={u.status}
                value={status}
                pending={pending}
                options={[
                  { value: "active", label: c.statusActive },
                  { value: "suspended", label: c.statusInactive, tone: "danger", disabled: panel.lastOwner && status === "active" },
                ]}
                onChange={(next) => {
                  haptic("light");
                  if (next === "active") {
                    changeStatus("active");
                    return;
                  }
                  setSheet("deactivate");
                }}
              />
            </div>
          </div>
          {panel.lastOwner ? <p className="muw-note">{c.wLastOwnerNote}</p> : null}
          {m.loginLocked ? (
            <>
              <div className="muw-kv">
                <span>{c.loginKey}</span>
                <span className="muw-doc is-expired">{c.loginLockedChip}</span>
                <button
                  type="button"
                  className="val muw-unlock"
                  disabled={pending}
                  onClick={() => run(() => unlockMemberLogin(m.membershipId), c.wToastUnlocked)}
                >
                  {c.unlockLogin}
                </button>
              </div>
              <p className="muw-note">{c.loginLockedNote}</p>
            </>
          ) : null}

          {payrollSlot}

        </>
      )}

      {/* 단계별 권한 보기(J5 ④) — 폰은 새 화면, 태블릿은 오른쪽 칸 안에서 바뀐다(split 패턴이 `/permissions` 를 받는다). */}
      {panel.tierView && memberTier ? (
        <Link className="muw-tpv-entry" href={`/mobile/users/${m.membershipId}/permissions`}>
          <span className="muw-tpv-entry__t">{c.tpvEntry}</span>
          <span className="muw-tpv-entry__m">{c.tpvEntryMeta.replace("{tier}", tierLabel(c, memberTier))}</span>
          <ChevronRight aria-hidden="true" />
        </Link>
      ) : null}

      <section aria-label={c.histTitle}>
        <h2 className="muw-sec">{c.histTitle}</h2>
        {history.length === 0 ? (
          <p className="muw-note">{c.histEmpty}</p>
        ) : (
          <ol className="muw-hist">
            {history.map((line) => (
              <li key={line.id}>
                <span>{line.text}</span>
                <span className="num">{line.meta}</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {/* 멤버에서 빼기(2026-11-19) — 머리의 빨간 휴지통 대신 맨 아래 글자 단추. 확인 시트 · 권한 · 마지막 소유자 잠금은 그대로. */}
      {!readOnly && !panel.lastOwner ? (
        <div className="muw-remove">
          <button type="button" className="muw-remove__btn" onClick={() => setSheet("delete")}>
            {c.wRemoveMember}
          </button>
        </div>
      ) : null}

      {sheet === "deactivate" || sheet === "delete" ? (
        <BottomSheet onClose={() => setSheet(null)} ariaLabel={sheet === "delete" ? c.wDeleteTitle : c.wDeactTitle}>
          {({ close }) => (
            <div className="muw-sh">
              <b>{sheet === "delete" ? c.wDeleteTitle : c.wDeactTitle}</b>
              <p>
                {sheet === "delete"
                  ? panel.otherOrgs
                    ? c.wDeleteBodyShared
                    : c.wDeleteBody
                  : panel.otherOrgsActive
                    ? c.wDeactBodyShared
                    : c.wDeactBody}
              </p>
              <div className="muw-sh__who">
                <span className="muw-av" aria-hidden="true">
                  {initialOf(m.name)}
                </span>
                <span className="muw-rb">
                  <span className="muw-rt">{summary[0] ?? "—"}</span>
                  <span className="muw-rm">{summary.slice(1).join(" · ")}</span>
                </span>
              </div>
              {sheet === "delete" ? (
                <span className="muw-sh__warn">
                  <CircleAlert aria-hidden="true" />
                  {c.wDeleteWarn}
                </span>
              ) : null}
              <button
                type="button"
                className={`muw-btn ${sheet === "delete" ? "is-red" : "is-ink"}`}
                style={{ marginTop: 6 }}
                disabled={pending}
                onClick={() => {
                  if (sheet === "deactivate") {
                    close();
                    changeStatus("suspended");
                    return;
                  }
                  startTransition(async () => {
                    const settled = await settleAction(() => deleteMember(m.membershipId));
                    if (settled.thrown) {
                      haptic("error");
                      close();
                      show({ kind: "bad", text: c.errSaveFailed });
                      return;
                    }
                    const result = settled.value;
                    if (result.ok) {
                      haptic("success");
                      close();
                      router.replace("/mobile/users");
                    } else {
                      haptic("error");
                      close();
                      show({ kind: "bad", text: errorText(result.error, dict) });
                    }
                  });
                }}
              >
                {sheet === "delete" ? c.deleteBtn : c.wDeactConfirm}
              </button>
              {/* 「그대로 두기」 — 되돌릴 수 없는 일이 한 번에 일어나지 않게 아래에 둔다(HIG: 취소는 스택 맨 아래). */}
              <button type="button" className="muw-btn is-ghost" disabled={pending} onClick={close}>
                {c.wKeep}
              </button>
            </div>
          )}
        </BottomSheet>
      ) : null}

      {tierSheet && memberTier ? (
        <BottomSheet
          onClose={() => {
            setTierSheet(false);
            if (tierConfirmOnClose.current) {
              tierConfirmOnClose.current = false;
              tierChange.confirm();
              return;
            }
            tierChange.cancel();
          }}
          ariaLabel={tierChange.target ? tierConfirmCopy(c, m.name, memberTier, tierChange.target).title : c.colTier}
        >
          {({ close }) => {
            if (tierChange.target) {
              const copy = tierConfirmCopy(c, m.name, memberTier, tierChange.target);
              return (
                <div className="muw-sh">
                  <b>{copy.title}</b>
                  <p>{copy.body}</p>
                  <button
                    type="button"
                    className="muw-btn is-pri"
                    style={{ marginTop: 6 }}
                    disabled={tierChange.pending}
                    onClick={() => {
                      tierConfirmOnClose.current = true;
                      close();
                    }}
                  >
                    {copy.button}
                  </button>
                  <button type="button" className="muw-btn is-ghost" disabled={tierChange.pending} onClick={close}>
                    {c.wKeep}
                  </button>
                </div>
              );
            }
            return (
              <div className="muw-sh">
                <b>{c.colTier}</b>
                <p>{c.tierSheetSub}</p>
                {/* 일반 버튼 목록(누르면 바로 확인으로 넘어가는 동작이라 radio 대신) — 지금 단계는 aria-current. Tab 으로 차례로 옮긴다. */}
                <div className="muw-opts" role="group" aria-label={c.colTier}>
                  {ORG_TIERS.map((tier) => {
                    const on = tier === memberTier;
                    return (
                      <button
                        key={tier}
                        type="button"
                        aria-current={on ? "true" : undefined}
                        className="muw-opt muw-opt--tier"
                        onClick={() => {
                          if (on) {
                            close();
                            return;
                          }
                          tierChange.request(tier);
                        }}
                      >
                        <span className="muw-opt__t">
                          <span>{tierLabel(c, tier)}</span>
                          <small>{c.tierSum[tier]}</small>
                        </span>
                        {on ? <Check aria-hidden="true" /> : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          }}
        </BottomSheet>
      ) : null}

      {toast ? <MobileUsersToast key={toast.id} toast={toast} undoLabel={c.mUndo} onDismiss={() => setToast(null)} /> : null}
    </div>
  );
}
