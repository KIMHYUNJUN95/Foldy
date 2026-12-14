"use client";

import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { IdDocumentPanel } from "@/components/identity/id-document-panel";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, Printer, Search, X } from "lucide-react";
import "./users-white.css";
import Link from "next/link";
import { AdmDropdown } from "../shared/adm-dropdown";
import { SegmentedControl } from "@/components/shared/segmented-control";
import { AdminToast, useAdminToast } from "../shared/admin-toast";
import { useAdminPanelA11y } from "../shared/use-admin-panel-a11y";
import { UsersSectionTabs } from "./users-section-tabs";
import { formatMemberHistory } from "./member-history";
import { TierLockNote, memberTierDisplay, tierConfirmCopy, tierLabel, useTierChange } from "@/components/shared/member-tier-ui";
import { AdminConfirmDialog, TierChangeConfirm } from "./tier-change-confirm";
import {
  deleteMember,
  setMemberStatus,
  unlockMemberLogin,
} from "@/actions/users";
import { TierPermissionTable } from "@/components/shared/tier-permission-table";
import { ORG_TIERS } from "@/config/capabilities";
import { isOrgTier } from "@/lib/member-tier";
import { getDictionary, type Locale } from "@/lib/i18n";
import { haptic } from "@/lib/haptics";
import { idDocChip } from "@/lib/staff-documents/chip";
import { MAX_PRINT_PEOPLE } from "@/lib/staff-documents/print";
import { settleAction } from "@/lib/settle-action";
import { formatPhoneDisplay, phoneHref } from "@/lib/phone-format";
import { dotDateKey, dotDateOfIso } from "@/lib/users-display";
import { resolveTeamName } from "@/lib/team-name";
import type { TeamRow } from "@/lib/teams";

/**
 * 사용자 콘솔 — 화이트 리디자인(2026-10-14, 시안 Users-PC · UsersGrant-PC · UsersDeact-PC).
 * 목록(이름+이메일 · 단계 · 고용 형태 · 팀 · 전화 · 상태 · 가입일) + 오른쪽 패널(연락처 · 단계/팀/고용 형태 · 상태 · 권한 보기).
 * J5(2026-12-11): 역할 칸 · 거르기 · 고르기를 뺐다(결정 1) — 권한은 단계로만 정해진다. 단계는 여기서 보여 주기만(바꾸기 · 확인 · 충돌은 ③).
 * 상태는 공용 고르기 버튼(`SegmentedControl`), 비활성은 확인 창.
 * 서버 계약은 그대로(`src/actions/users.ts`). docs/product/23-user-management.md
 */

// 화면 데이터 모양은 서버 공용 로더와 같다(모바일 `/mobile/users` 도 같이 쓴다).
export type { DirectoryMemberVM, MemberPanelVM } from "@/lib/user-management-data";
import type { DirectoryMemberVM, MemberPanelVM } from "@/lib/user-management-data";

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
    case "expiry_in_past":
    case "invalid_expiry":
      return c.errExpiry;
    case "not_locked":
      return c.errNotLocked;
    default:
      return c.errSaveFailed;
  }
}

export function UsersConsole({
  members,
  teams,
  panel,
  selectedId,
  locale,
  inviteCount,
  docsCount,
  canViewEmployment,
}: {
  members: DirectoryMemberVM[];
  teams: TeamRow[];
  /** 고용 형태 열 · 거르기를 그릴지 — 서버가 `payroll.view` 로 정한다(없으면 데이터도 null). */
  canViewEmployment: boolean;
  panel: MemberPanelVM | null;
  selectedId: string | null;
  locale: Locale;
  inviteCount: number | null;
  /** 「직원 서류」 탭 숫자 — `staff_documents.view` 가 없으면 null(탭 없음). */
  docsCount: number | null;
}) {
  const router = useRouter();
  const dict = getDictionary(locale);
  const u = dict.admin.users;
  const c = u.console;
  const { toast, showToast, dismiss } = useAdminToast();
  const empLabel = (type: string | undefined) => (type === "salaried" ? c.empSalaried : type === "hourly" ? c.empHourly : "—");
  const teamById = new Map(teams.map((team) => [team.id, resolveTeamName(team, c)]));
  const teamLabel = (id: string | null) => (id ? (teamById.get(id) ?? c.teamUnassigned) : c.teamUnassigned);

  const [query, setQuery] = useState("");
  const [fTier, setFTier] = useState("");
  const [fEmp, setFEmp] = useState("");
  const [fTeam, setFTeam] = useState("");
  const [fStatus, setFStatus] = useState("");
  const [fDoc, setFDoc] = useState(false);
  // idDoc 은 서버가 `staff_documents.view` 가 있을 때만 채운다 — 권한 없는 화면엔 칩도 거르기 칸도 없다.
  const pendingDocs = useMemo(() => members.filter((m) => m.idDoc?.status === "pending").length, [members]);
  // 재류카드 A4 인쇄(R3) — 고르기 모드에서 줄을 누르면 고르고(서류 있는 사람만), 「N명 인쇄」가 새 탭으로 인쇄 화면을 연다.
  const printable = useMemo(() => members.some((m) => m.idDoc), [members]);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const togglePick = (userId: string) => {
    haptic("light");
    setPicked((list) =>
      list.includes(userId) ? list.filter((id) => id !== userId) : list.length >= MAX_PRINT_PEOPLE ? list : [...list, userId],
    );
  };
  const stopSelecting = () => {
    setSelecting(false);
    setPicked([]);
  };

  // 검색 · 거르기를 바꾸면 안 보이는 사람은 인쇄에서 뺀다(고른 줄이 화면에 다 보이게, 2026-10-23 점검) — 아래 filtered 다음에 계산.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    return members.filter((m) => {
      const hay = [m.name, m.email].join(" ").toLowerCase();
      const matchesQuery = !q || hay.includes(q) || (digits.length >= 2 && m.phone.replace(/\D/g, "").includes(digits));
      const matchesTier = !fTier || m.tier === fTier;
      const matchesEmp = !fEmp || m.employment?.type === fEmp;
      const matchesTeam = !fTeam || (fTeam === "none" ? !m.teamId : m.teamId === fTeam);
      const matchesStatus = !fStatus || (fStatus === "active" ? m.status === "active" : m.status !== "active");
      const matchesDoc = !fDoc || m.idDoc?.status === "pending";
      return matchesQuery && matchesTier && matchesEmp && matchesTeam && matchesStatus && matchesDoc;
    });
  }, [members, query, fTier, fEmp, fTeam, fStatus, fDoc]);
  const visibleIds = useMemo(() => new Set(filtered.map((m) => m.userId)), [filtered]);
  const pickedVisible = picked.filter((id) => visibleIds.has(id));

  // 가입일은 도쿄 날짜로(timestamptz 를 UTC 로 자르면 오전 0~9시 가입이 하루 전으로 보인다) — 패널과 같은 「2026.11.19」.
  const joined = (value: string | null) => dotDateOfIso(value) || "—";
  const open = (id: string) => router.push(`/admin/users?member=${id}`, { scroll: false });
  const close = () => router.push("/admin/users", { scroll: false });
  const filtersOn = Boolean(query || fTier || fEmp || fTeam || fStatus || fDoc);

  return (
    <div className={canViewEmployment ? "usw" : "usw usw--noemp"}>
      <div className="usw-bar">
        <UsersSectionTabs
          active="members"
          labels={{ members: c.tabMembers, invites: c.tabInvites, documents: docsCount != null ? c.mTabDocs : null }}
          counts={{ members: members.length, invites: inviteCount ?? undefined, documents: docsCount ?? undefined }}
        />
        <form className="usw-search" role="search" onSubmit={(event) => event.preventDefault()}>
          <Search size={14} aria-hidden="true" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={c.wSearch}
            aria-label={c.wSearch}
            autoComplete="off"
            type="text"
          />
          {query ? (
            <button type="button" className="usw-search__x" aria-label={c.wClear} onClick={() => setQuery("")}>
              <X size={14} aria-hidden="true" />
            </button>
          ) : null}
        </form>
      </div>
      <div className="usw-filters">
        <AdmDropdown
          size="sm"
          ariaLabel={c.colTier}
          value={fTier}
          onChange={setFTier}
          options={[
            { value: "", label: c.filterAllTiers },
            { value: "admin", label: c.wTierAdmin },
            { value: "manager", label: c.wTierManager },
            { value: "staff", label: c.wTierStaff },
          ]}
        />
        {/* 고용 형태 거르기는 급여 보기 권한이 있을 때만(RLS 와 같은 범위). */}
        {canViewEmployment ? (
          <AdmDropdown
            size="sm"
            ariaLabel={c.colEmployment}
            value={fEmp}
            onChange={setFEmp}
            options={[
              { value: "", label: c.filterAllEmployment },
              { value: "salaried", label: c.empSalaried },
              { value: "hourly", label: c.empHourly },
            ]}
          />
        ) : null}
        {/* 팀이 없는 회사(빈 회사)는 팀 거르기를 그리지 않는다. */}
        {teams.length > 0 ? (
          <AdmDropdown
            size="sm"
            ariaLabel={c.colTeam}
            value={fTeam}
            onChange={setFTeam}
            options={[
              { value: "", label: c.filterAllTeams },
              ...teams.map((team) => ({ value: team.id, label: resolveTeamName(team, c) })),
              { value: "none", label: c.teamUnassigned },
            ]}
          />
        ) : null}
        <AdmDropdown
          size="sm"
          ariaLabel={u.status}
          value={fStatus}
          onChange={setFStatus}
          options={[
            { value: "", label: c.filterAllStatuses },
            { value: "active", label: c.statusActive },
            { value: "inactive", label: c.statusInactive },
          ]}
        />
        {pendingDocs > 0 || fDoc ? (
          <button type="button" className="usw-flag" aria-pressed={fDoc} aria-label={c.idDocFilterAria} onClick={() => setFDoc((on) => !on)}>
            {c.idDocFilter.replace("{n}", String(pendingDocs))}
          </button>
        ) : null}
        {printable && !selecting ? (
          <button type="button" className="usw-flag usw-printsel" onClick={() => setSelecting(true)}>
            <Printer size={14} aria-hidden="true" />
            {c.printSelect}
          </button>
        ) : null}
        {selecting ? (
          <div className="usw-printbar" role="group" aria-label={c.printSelect}>
            <span className="usw-printbar__hint">
              {picked.length >= MAX_PRINT_PEOPLE ? c.printMaxHint.replace("{n}", String(MAX_PRINT_PEOPLE)) : c.printSelectHint}
            </span>
            <button
              type="button"
              className="usw-link"
              onClick={() => {
                haptic("light");
                // 앞에서 고른 사람에 더한다(바꾸지 않음) — 상한은 아래 안내로 알린다.
                setPicked((list) =>
                  [...new Set([...list, ...filtered.filter((m) => m.idDoc).map((m) => m.userId)])].slice(0, MAX_PRINT_PEOPLE),
                );
              }}
            >
              {c.printSelectAll}
            </button>
            <button type="button" className="usw-btn" onClick={stopSelecting}>
              {c.printSelectCancel}
            </button>
            {pickedVisible.length > 0 ? (
              <a
                className="usw-btn is-pri"
                href={`/account/id-card/print?u=${pickedVisible.join(",")}`}
                rel="noopener"
                target="_blank"
              >
                <Printer size={14} aria-hidden="true" />
                {c.printSelected.replace("{n}", String(pickedVisible.length))}
              </a>
            ) : (
              <button type="button" className="usw-btn is-pri" disabled>
                <Printer size={14} aria-hidden="true" />
                {c.printSelected.replace("{n}", "0")}
              </button>
            )}
          </div>
        ) : null}
      </div>

      <div className="usw-th" aria-hidden="true">
        <span>{u.name}</span>
        <span>{c.colTier}</span>
        {canViewEmployment ? <span>{c.colEmployment}</span> : null}
        <span>{c.colTeam}</span>
        <span>{c.wPhoneShort}</span>
        <span>{u.status}</span>
        <span className="r">{c.wJoined}</span>
      </div>
      {filtered.length === 0 ? (
        <div className="usw-empty">
          <b>{filtersOn ? c.wEmpty : u.empty}</b>
          {filtersOn ? (
            <button
              type="button"
              className="usw-link"
              onClick={() => {
                setQuery("");
                setFTier("");
                setFEmp("");
                setFTeam("");
                setFStatus("");
                setFDoc(false);
              }}
            >
              {c.wClear}
            </button>
          ) : null}
        </div>
      ) : (
        <div className="usw-rows">
          {filtered.map((m) => {
            const isPicked = selecting && picked.includes(m.userId);
            return (
            <button
              key={m.membershipId}
              type="button"
              className={`usw-tr${!selecting && m.membershipId === selectedId ? " on" : ""}${isPicked ? " is-picked" : ""}`}
              aria-current={!selecting && m.membershipId === selectedId ? "true" : undefined}
              aria-pressed={selecting ? isPicked : undefined}
              disabled={selecting && !m.idDoc}
              onClick={() => (selecting ? togglePick(m.userId) : open(m.membershipId))}
            >
              <span className="usw-who">
                {selecting ? (
                  <span className="usw-pick" aria-hidden="true" title={m.idDoc ? undefined : c.printNoDoc}>
                    {isPicked ? <Check size={13} strokeWidth={3} /> : null}
                  </span>
                ) : null}
                <span className="usw-av" aria-hidden="true">
                  {initialOf(m.name)}
                </span>
                <span className="usw-who__t">
                  <span className="usw-nm">
                    <b>
                      {m.name || "—"}
                      {m.isSelf ? <span className="usw-me">{c.selfChip}</span> : null}
                    </b>
                    {(() => {
                      const chip = idDocChip(m.idDoc, c);
                      return chip ? <span className={`usw-doc is-${chip.kind}`}>{chip.label}</span> : null;
                    })()}
                    {m.loginLocked ? <span className="usw-doc is-expired">{c.loginLockedChip}</span> : null}
                  </span>
                  <span>{m.email || "—"}</span>
                </span>
              </span>
              <span className="usw-c">{memberTierDisplay(c, m.tier, m.isDeveloper)}</span>
              {canViewEmployment ? <span className="usw-c">{empLabel(m.employment?.type)}</span> : null}
              <span className="usw-c">{teamLabel(m.teamId)}</span>
              <span className="usw-c num">{formatPhoneDisplay(m.phone) || "—"}</span>
              <span className={`usw-c${m.status === "active" ? "" : " is-dim"}`}>
                {m.status === "active" ? c.statusActive : c.statusInactive}
              </span>
              <span className="usw-c r num is-soft">{joined(m.joinedAt)}</span>
            </button>
            );
          })}
        </div>
      )}

      {panel ? (
        <MemberPanel
          key={panel.member.membershipId}
          panel={panel}
          dict={dict}
          locale={locale}
          onClose={close}
          onToast={showToast}
        />
      ) : null}
      {toast ? <AdminToast message={toast.message} onDismiss={dismiss} /> : null}
    </div>
  );
}

/** `forever` = 무기한(기한 없이 켬 · 끔, 2026-10-20 사용자 결정). */

function MemberPanel({
  panel,
  dict,
  locale,
  onClose,
  onToast,
}: {
  panel: MemberPanelVM;
  dict: Dict;
  locale: Locale;
  onClose: () => void;
  onToast: (message: string) => void;
}) {
  const router = useRouter();
  const u = dict.admin.users;
  const c = u.console;
  const m = panel.member;
  const [pending, startTransition] = useTransition();
  const [confirm, setConfirm] = useState<"deactivate" | "delete" | null>(null);
  // 단계별 권한 보기(J5 ④) — 패널 안에서 바뀌는 읽기 전용 화면. 들어가면 뒤로 단추, 나오면 「권한 보기」 줄로 포커스를 돌린다.
  const [permView, setPermView] = useState(false);
  const permEntryRef = useRef<HTMLButtonElement>(null);
  const permBackRef = useRef<HTMLButtonElement>(null);
  const permViewShown = useRef(false);
  useEffect(() => {
    if (permView) permBackRef.current?.focus();
    else if (permViewShown.current) permEntryRef.current?.focus();
    permViewShown.current = permView;
  }, [permView]);
  // 하위 보기에서 Esc = 사람 정보로 돌아가기(패널 전체를 닫지 않는다). 패널 훅(document 버블)보다 먼저 받도록 window 캡처에서 가로챈다.
  useEffect(() => {
    if (!permView) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      setPermView(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [permView]);
  const [optStatus, setOptStatus] = useState<string | null>(null);
  // 단계 바꾸기(J5 ③) — 고르면 확인 창부터, 되돌리기 토스트 없음(결정 7). 판정은 서버(`panel.tierControl` · RPC).
  const tierCtl = panel.tierControl;
  const memberTier = isOrgTier(m.tier) ? m.tier : null;
  const tierChange = useTierChange({ membershipId: m.membershipId, currentTier: memberTier, c, onDone: onToast, onError: onToast });
  const shownTier = tierChange.value;

  const panelRef = useAdminPanelA11y<HTMLElement>(onClose, { disabled: confirm !== null || pending || tierChange.target !== null || tierChange.pending });
  const readOnly = m.isSelf || panel.lock !== null;
  // 권한은 단계로 정해진다(0-J J3) — 권한 줄 · 안내 글이 쓰는 단계 이름.
  // 표시 이름 — 활성 운영자면 「개발자」(J-D7). 단계 고르기 · 권한 보기는 실제 단계(`tierLabel`) 그대로.
  const tierName = memberTierDisplay(c, isOrgTier(m.tier) ? m.tier : "staff", m.isDeveloper);
  // 소속(현장 · 사무실)은 화면에서 뺐다(2026-10-28 사용자 — 역할로 이미 정해진다). DB `memberships.team_id` 는 그대로 둔다.
  const dataKey = JSON.stringify([m.tier, m.status]);
  const lastKey = useRef(dataKey);
  useEffect(() => {
    if (lastKey.current === dataKey) return;
    lastKey.current = dataKey;
    setOptStatus(null);
  }, [dataKey]);

  const status = optStatus ?? (m.status === "active" ? "active" : "suspended");

  // 날짜는 사용자 관리 전체가 한 모양 — 「2026.11.19」(src/lib/users-display.ts).
  const longDate = (iso: string | null) => dotDateOfIso(iso) || "—";

  function run(task: () => Promise<{ ok: boolean; error?: string }>, success: string, rollback?: () => void) {
    startTransition(async () => {
      const settled = await settleAction(task);
      if (settled.thrown) {
        haptic("error");
        rollback?.();
        onToast(c.errSaveFailed);
        return;
      }
      const result = settled.value;
      if (result.ok) {
        haptic("success");
        onToast(success);
      } else {
        haptic("error");
        rollback?.();
        onToast(errorText(result.error, dict));
        // 다른 사람이 먼저 바꿨다 — 화면이 보여 준 값이 낡았으니 새로 불러온다.
        if (result.error === "stale") router.refresh();
      }
    });
  }

  // 팀 · 고용 형태(J5) — 팀 이름은 `resolveTeamName`(기본 이름 그대로인 기본 팀만 번역).
  const team = m.teamId ? panel.teams.find((t) => t.id === m.teamId) : undefined;
  const teamName = team ? resolveTeamName(team, c) : c.teamUnassigned;
  const empText = m.employment
    ? m.employment.since
      ? c.empSince.replace("{type}", m.employment.type === "salaried" ? c.empSalaried : c.empHourly).replace("{date}", dotDateKey(m.employment.since))
      : m.employment.type === "salaried"
        ? c.empSalaried
        : c.empHourly
    : "—";

  const history = formatMemberHistory(panel.history, { dict, locale, teams: panel.teams, memberName: m.name });

  return (
    <>
      <div className="panel-scrim on" onClick={pending ? undefined : onClose} />
      <aside ref={panelRef} className="panel on usw-panel" role="dialog" aria-label={m.name || c.breadcrumb} tabIndex={-1}>
        <div className="usw-ph">
          <span className="usw-av is-lg" aria-hidden="true">
            {initialOf(m.name)}
          </span>
          <div className="usw-ph__main">
            <h2>
              {m.name || "—"}
              {m.isSelf ? <span className="usw-me">{c.selfChip}</span> : null}
            </h2>
            <span>{tierName}</span>
          </div>
          <button type="button" className="usw-ic usw-ph__x" aria-label={c.wClose} onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </div>

        {permView && panel.tierView && memberTier ? (
          <div className="panel__body usw-pb usw-tpv">
            <TierPermissionTable
              view={panel.tierView}
              initialTier={memberTier}
              c={c}
              idPrefix="usw-tpv"
              leading={
                <button ref={permBackRef} type="button" className="usw-ic usw-tpv__back" aria-label={c.tpvBack} onClick={() => setPermView(false)}>
                  <ChevronLeft aria-hidden="true" />
                </button>
              }
            />
          </div>
        ) : (
        <div className="panel__body usw-pb">
          {/* 알림 줄 자리는 늘 두고 글만 채운다 — 화면 읽기가 새 글을 놓치지 않게(빈 동안은 CSS 로 숨김). */}
          <p className="usw-stale" role="status" data-empty={tierChange.staleText ? undefined : ""}>
            {tierChange.staleText ?? ""}
          </p>
          <dl className="usw-kv">
            <dt>{u.email}</dt>
            <dd>{m.email || "—"}</dd>
            <dt>{c.wPhoneShort}</dt>
            <dd className="num">{m.phone ? <a href={phoneHref(m.phone)}>{formatPhoneDisplay(m.phone)}</a> : "—"}</dd>
            <dt>{c.wJoinedShort}</dt>
            <dd className="num">{longDate(m.joinedAt)}</dd>
            {/* 단계를 바꿀 수 없는 사람(매니저 · 스태프)에게는 글자만. 어드민에게는 아래 고르기 버튼(J5 ③). */}
            {tierCtl.mode === "text" ? (
              <>
                <dt>{c.colTier}</dt>
                <dd>{tierName}</dd>
              </>
            ) : null}
            <dt>{c.colTeam}</dt>
            <dd>{teamName}</dd>
            {/* 고용 형태는 급여 보기 권한이 있을 때만(RLS `employment_type_history` 와 같은 범위 — 서버가 데이터부터 뺀다). */}
            {panel.canViewEmployment ? (
              <>
                <dt>{c.colEmployment}</dt>
                <dd className="usw-kv__row">
                  <span className="num">{empText}</span>
                  {/* 고용 형태 바꾸기는 어드민만(결정 5 — 서버 `apply_employment_type_change` 도 어드민만). 바꾸는 화면은 근태 › 시급. */}
                  {panel.canChangeEmployment ? (
                    <Link className="usw-link" href="/admin/attendance/wages">
                      {c.empChange}
                    </Link>
                  ) : null}
                </dd>
              </>
            ) : null}
            {m.identityRows.map((row) => (
              <Fragment key={row.label}>
                <dt>{row.label}</dt>
                <dd>{row.value || "—"}</dd>
              </Fragment>
            ))}
          </dl>
          {/* 신분 서류(docs/product/41 R2) — 서버가 staff_documents.view 를 본 뒤에만 실어 보낸다. */}
          {panel.idDocument.canView ? <IdDocumentPanel canReview={panel.idDocument.canReview} doc={panel.idDocument.doc} locale={locale} printHref={panel.idDocument.printHref} /> : null}

          {tierCtl.mode !== "text" && shownTier ? (
            <div className="usw-set usw-tier">
              <span className="usw-set__k">{c.colTier}</span>
              <SegmentedControl
                fullWidth
                activation="manual"
                aria-label={c.colTier}
                value={shownTier}
                pending={tierChange.pending}
                locked={tierCtl.mode === "locked"}
                aria-describedby={tierCtl.mode === "locked" ? "usw-tier-lock" : undefined}
                onLockedPress={() => haptic("warning")}
                options={ORG_TIERS.map((tier) => ({ value: tier, label: tierLabel(c, tier) }))}
                onChange={tierChange.request}
              />
              <p className="usw-note">{c.tierSum[shownTier]}</p>
              {tierCtl.mode === "locked" ? (
                <TierLockNote
                  id="usw-tier-lock"
                  reason={tierCtl.reason}
                  lastOwner={panel.lastOwner}
                  c={c}
                  className="usw-note usw-tier__lock"
                  renderLink={(kind, label) =>
                    kind === "invite" ? (
                      <Link className="usw-inline-link" href="/admin/users/invites">
                        {label}
                      </Link>
                    ) : (
                      <button type="button" className="usw-inline-link" onClick={onClose}>
                        {label}
                      </button>
                    )
                  }
                />
              ) : null}
            </div>
          ) : null}

          {readOnly ? (
            <p className="usw-note">{m.isSelf ? c.wSelfNote : c.wLockTierNote}</p>
          ) : (
            <div className="usw-set">
              <span className="usw-set__k">{u.status}</span>
              <SegmentedControl
                fullWidth
                activation="manual"
                aria-label={u.status}
                value={status}
                pending={pending}
                options={[
                  { value: "active", label: c.statusActive },
                  { value: "suspended", label: c.statusInactive, tone: "danger", disabled: panel.lastOwner && status === "active" },
                ]}
                onChange={(next) => {
                  if (next === "active") {
                    setOptStatus("active");
                    run(() => setMemberStatus(m.membershipId, "active"), c.wToastStatus, () => setOptStatus(null));
                    return;
                  }
                  setConfirm("deactivate");
                }}
              />
              {m.loginLocked ? (
                <>
                  <span className="usw-set__k">{c.loginKey}</span>
                  <div className="usw-lock">
                    <span className="usw-doc is-expired">{c.loginLockedChip}</span>
                    <button
                      type="button"
                      className="usw-btn is-gray"
                      disabled={pending}
                      onClick={() => run(() => unlockMemberLogin(m.membershipId), c.wToastUnlocked)}
                    >
                      {c.unlockLogin}
                    </button>
                  </div>
                  <p className="usw-note usw-lock__note">{c.loginLockedNote}</p>
                </>
              ) : null}
            </div>
          )}

          {panel.tierView && memberTier ? (
            <button ref={permEntryRef} type="button" className="usw-tpv-entry" onClick={() => setPermView(true)}>
              <span className="usw-tpv-entry__t">{c.tpvEntry}</span>
              <span className="usw-tpv-entry__m">{c.tpvEntryMeta.replace("{tier}", tierLabel(c, memberTier))}</span>
              <ChevronRight aria-hidden="true" />
            </button>
          ) : null}

          <section className="usw-hist" aria-label={c.histTitle}>
            <b>{c.histTitle}</b>
            {history.length === 0 ? (
              <p className="usw-note">{c.histEmpty}</p>
            ) : (
              <ol>
                {history.map((line) => (
                  <li key={line.id}>
                    <span>{line.text}</span>
                    <span className="num">{line.meta}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {/* 멤버에서 빼기(2026-11-19) — 머리의 빨간 휴지통 대신 맨 아래 글자 단추. 확인 창 · 권한 · 마지막 소유자 잠금은 그대로. */}
          {!readOnly && !panel.lastOwner ? (
            <div className="usw-remove">
              <button type="button" className="usw-remove__btn" onClick={() => setConfirm("delete")}>
                {c.wRemoveMember}
              </button>
            </div>
          ) : null}
        </div>
        )}
      </aside>

      {tierChange.target && memberTier ? (
        <TierChangeConfirm
          copy={tierConfirmCopy(c, m.name, memberTier, tierChange.target)}
          keepLabel={c.wKeep}
          pending={tierChange.pending}
          onCancel={tierChange.cancel}
          onConfirm={tierChange.confirm}
        />
      ) : null}

      {confirm ? (
        <ConfirmModal
          kind={confirm}
          sharedAccount={confirm === "delete" ? panel.otherOrgs : panel.otherOrgsActive}
          summary={[m.name, tierName, m.email].filter(Boolean).join(" · ")}
          dict={dict}
          pending={pending}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            if (confirm === "deactivate") {
              setConfirm(null);
              setOptStatus("suspended");
              run(() => setMemberStatus(m.membershipId, "suspended"), c.wToastStatus, () => setOptStatus(null));
              return;
            }
            startTransition(async () => {
              const settled = await settleAction(() => deleteMember(m.membershipId));
              setConfirm(null);
              if (settled.thrown) {
                haptic("error");
                onToast(c.errSaveFailed);
                return;
              }
              const result = settled.value;
              if (result.ok) {
                haptic("success");
                onToast(c.wToastDeleted);
                router.push("/admin/users", { scroll: false });
              } else {
                haptic("error");
                onToast(errorText(result.error, dict));
              }
            });
          }}
        />
      ) : null}
    </>
  );
}

function ConfirmModal({
  kind,
  sharedAccount,
  summary,
  dict,
  pending,
  onCancel,
  onConfirm,
}: {
  kind: "deactivate" | "delete";
  /** 다른 조직에서도 쓰는 로그인 계정이라 이 조직 멤버십만 바뀐다. */
  sharedAccount: boolean;
  summary: string;
  dict: Dict;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const c = dict.admin.users.console;
  const title = kind === "delete" ? c.wDeleteTitle : c.wDeactTitle;
  return (
    <AdminConfirmDialog
      labelledBy="usw-confirm-t"
      describedBy="usw-confirm-b"
      pending={pending}
      onCancel={onCancel}
      keepLabel={c.wKeep}
      confirmLabel={kind === "delete" ? c.deleteBtn : c.wDeactConfirm}
      confirmClass="is-danger"
      onConfirm={onConfirm}
    >
      <div className="usw-modal__h">
        <h2 id="usw-confirm-t">{title}</h2>
        <span>{summary}</span>
      </div>
      <p id="usw-confirm-b" className="usw-modal__b">
        {kind === "delete" ? (sharedAccount ? c.wDeleteBodyShared : c.wDeleteBody) : sharedAccount ? c.wDeactBodyShared : c.wDeactBody}
      </p>
      {kind === "delete" ? <p className="usw-modal__b is-warn">{c.wDeleteWarn}</p> : null}
    </AdminConfirmDialog>
  );
}
