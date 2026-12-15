"use client";

import { useId, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { markAllNotificationsReadWithUndo, markNotificationsAsRead, markNotificationsAsUnread } from "@/actions/notifications";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { AdminSectionTabs } from "@/components/admin/shared/admin-section-tabs";
import { AdminUndoToast } from "@/components/admin/shared/admin-undo-toast";
import { requestBadgeSync } from "@/components/notifications/app-badge";
import { FollowingList } from "@/components/notifications/following-list";
import { NotificationRowBody, rowLabelIds } from "@/components/notifications/notification-row";
import { UrgentIncidentSheet, type UrgentCopy } from "@/components/notifications/urgent-incident-sheet";
import { requestStaffCallReopen } from "@/lib/checkin/staff-call-events";
import type { Dictionary } from "@/lib/i18n";
import type { AdminNotificationDestination } from "@/lib/notifications/admin-href";
import type { AdminFeatureCount, AdminNotificationView } from "@/lib/notifications/admin-views";
import type { FollowView } from "@/lib/notifications/follow-views";
import type { NotificationCategory } from "@/lib/notifications/grouping";
import {
  fillTemplate as fill,
  incidentRowStatus,
  isUrgentView,
  type IncidentSnapshot,
  type ListTab,
} from "@/lib/notifications/urgent";
import "./admin-notifications.css";

/**
 * 대시보드 알림 화면(N2.5, 2026-12-11) — 화이트 리디자인 알림 줄(`NotificationRowBody`)을 그대로 쓰고, 줄 오른쪽에 「여는 곳」을 둔다.
 * 줄을 누르면 읽음으로 바꾸고(낙관적) — 대시보드 주소가 있으면 그 화면으로, 없으면 줄 아래에 전체 문장을 펼친다.
 * 「모두 읽음」은 확인 창 대신 「실행 취소」 토스트(그때 읽음이 된 id 만 되돌린다). 모바일 화면으로 가는 링크는 없다.
 */
export type AdminNotificationsCopy = Dictionary["admin"]["notificationsPage"] & {
  typeLabels: Record<NotificationCategory, string>;
  unreadDot: string;
};

function destinationLabel(copy: AdminNotificationsCopy, destination: AdminNotificationDestination): string {
  switch (destination) {
    case "tasks":
      return copy.destTasks;
    case "announcements":
      return copy.destAnnouncements;
    case "maintenance":
      return copy.destMaintenance;
    case "orders":
      return copy.destOrders;
    case "attendance":
      return copy.destAttendance;
    case "users":
      return copy.destUsers;
    case "documents":
      return copy.destDocuments;
    case "leave":
      return copy.destLeave;
    case "payroll":
      return copy.destPayroll;
    case "lostFound":
      return copy.destLostFound;
    case "boardReports":
      return copy.destBoardReports;
    case "settings":
      return copy.destSettings;
    case "checkin":
      return copy.destCheckin;
    case "other":
      return copy.destOther;
    default:
      return copy.destInline;
  }
}

const SETTINGS_HREF = "/admin/settings/notifications";

export function AdminNotificationsConsole({
  copy,
  n4,
  items,
  incidents,
  follows,
  features,
  viewerName,
  timeZone,
  unreadTotal,
  tab,
  tabCounts,
  type,
  focusId,
  focusMissing,
  limit,
  loadError,
}: {
  copy: AdminNotificationsCopy;
  /** 급한 알림 · 따라가기 글(모바일과 같은 `w.n4`). */
  n4: UrgentCopy;
  items: AdminNotificationView[];
  incidents: Record<string, IncidentSnapshot>;
  follows: FollowView[];
  features: AdminFeatureCount[];
  viewerName: string;
  /** 회사 시간대 — 긴급 시트의 맡은 시각. */
  timeZone: string;
  unreadTotal: number;
  tab: ListTab;
  /** 탭 옆 안 읽음 개수(서버가 거르기 전 목록에서 셈). */
  tabCounts: { all: number; urgent: number };
  type: NotificationCategory | null;
  focusId: string | null;
  focusMissing: boolean;
  limit: number | null;
  loadError: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname() ?? "/admin/notifications";
  const [, startTransition] = useTransition();
  // 서버 값 위에 얹는 읽음 상태(낙관적) — 새로 고침된 서버 값과 겹쳐도 같은 답이라 지우지 않는다.
  const [readOverride, setReadOverride] = useState<Map<string, boolean>>(() => new Map());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(focusId ? [focusId] : []));
  const [undo, setUndo] = useState<{ stamp: number; ids: string[] } | null>(null);
  const [undoPending, setUndoPending] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [urgentOpen, setUrgentOpen] = useState<AdminNotificationView | null>(null);

  const rows = useMemo(
    () => items.map((item) => (readOverride.has(item.id) ? { ...item, unread: !readOverride.get(item.id) } : item)),
    [items, readOverride],
  );
  const overrideDelta = useMemo(() => {
    let delta = 0;
    for (const item of items) {
      const forced = readOverride.get(item.id);
      if (forced === undefined) continue;
      if (forced && item.unread) delta -= 1;
      if (!forced && !item.unread) delta += 1;
    }
    return delta;
  }, [items, readOverride]);
  // 「모두 읽음」 버튼은 종류와 관계없이 내 안 읽은 알림 전체를 본다.
  const unreadCount = Math.max(0, unreadTotal + overrideDelta);
  // 탭 개수에도 낙관적 읽음을 얹는다(읽은 줄은 바로 빠진다).
  const shownCounts = {
    all: Math.max(0, tabCounts.all + overrideDelta),
    urgent: Math.max(
      0,
      tabCounts.urgent +
        items.reduce((delta, item) => {
          const forced = readOverride.get(item.id);
          if (forced === undefined || !isUrgentView(item)) return delta;
          if (forced && item.unread) return delta - 1;
          if (!forced && !item.unread) return delta + 1;
          return delta;
        }, 0),
    ),
  };

  const hrefWith = (next: { tab?: ListTab; type?: NotificationCategory | null }) => {
    const params = new URLSearchParams();
    const nextTab = next.tab ?? tab;
    const t = next.type === undefined ? type : next.type;
    if (nextTab !== "all") params.set("tab", nextTab);
    if (t && nextTab !== "following") params.set("type", t);
    const query = params.toString();
    return query ? `${pathname}?${query}` : pathname;
  };

  const setRead = (ids: string[], read: boolean) =>
    setReadOverride((prev) => {
      const next = new Map(prev);
      for (const id of ids) next.set(id, read);
      return next;
    });

  const markRead = (item: AdminNotificationView) => {
    if (!item.unread) return;
    setRead([item.id], true);
    startTransition(async () => {
      const result = await markNotificationsAsRead([item.id]).catch(() => null);
      if (!result?.ok) {
        setRead([item.id], false);
        setError(copy.actionFailed);
        return;
      }
      requestBadgeSync();
    });
  };

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const markAll = () => {
    if (unreadCount === 0 || reading) return;
    setError(null);
    setReading(true); // 점이 위에서부터 차례로 사라진다(종 팝오버와 같은 움직임)
    startTransition(async () => {
      const result = await markAllNotificationsReadWithUndo().catch(() => null);
      if (!result?.ok) {
        setReading(false);
        setError(copy.actionFailed);
        return;
      }
      requestBadgeSync();
      window.setTimeout(() => {
        setRead(result.ids, true);
        setReading(false);
        if (result.ids.length > 0) setUndo({ stamp: Date.now(), ids: result.ids });
        router.refresh();
      }, 380);
    });
  };

  const runUndo = () => {
    if (!undo || undoPending) return;
    const ids = undo.ids;
    setUndoPending(true);
    startTransition(async () => {
      const result = await markNotificationsAsUnread(ids).catch(() => null);
      setUndoPending(false);
      setUndo(null);
      if (!result?.ok) {
        setError(copy.undoFailed);
        return;
      }
      setRead(ids, false);
      requestBadgeSync();
      router.refresh();
    });
  };

  const typeOptions = [
    { value: "all", label: copy.typeAll },
    ...(Object.keys(copy.typeLabels) as NotificationCategory[]).map((key) => ({ value: key, label: copy.typeLabels[key] })),
  ];

  const empty = (() => {
    if (type) return { title: copy.emptyType, body: null };
    if (tab === "urgent") return { title: n4.urgentEmpty, body: n4.urgentEmptyBody };
    return { title: copy.emptyAll, body: copy.emptyAllBody };
  })();

  const rowStatus = (item: AdminNotificationView): string | null => {
    const status = incidentRowStatus(item.incidentId ? incidents[item.incidentId] : null);
    if (!status) return null;
    return status.key === "takenBy" ? fill(n4.takenBy, { name: status.name }) : n4[status.key];
  };
  const tabLabel = (label: string, n: number) => (n > 0 ? `${label} ${n}` : label);

  let dotIndex = 0;

  return (
    <div className="anp nfw" data-reading={reading ? "" : undefined}>
      <div className="anp-head">
        <button className="anp-quiet" disabled={unreadCount === 0 || reading || loadError} onClick={markAll} type="button">
          {copy.markAll}
        </button>
        <Link aria-label={copy.settingsAria} className="anp-gear" href={SETTINGS_HREF}>
          <svg aria-hidden="true" fill="none" height="18" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="18">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
          </svg>
        </Link>
      </div>
      {tab === "following" ? null : (
        <p className="anp-intro">
          <b>{n4.introQ}</b> {n4.introA}
        </p>
      )}
      <div className="anp-cols">
      <div className="anp-main">
      <div className="anp-bar">
        <AdminSectionTabs
          ariaLabel={n4.tabsLabel}
          currentId={tab}
          tabs={[
            { id: "all", href: hrefWith({ tab: "all" }), label: tabLabel(copy.tabAll, shownCounts.all) },
            { id: "urgent", href: hrefWith({ tab: "urgent" }), label: tabLabel(copy.tabUrgent, shownCounts.urgent) },
            { id: "following", href: hrefWith({ tab: "following" }), label: copy.tabFollowing },
          ]}
        />
        {tab === "following" ? null : (
          <div className="anp-bar__type">
            <AdmDropdown
              ariaLabel={copy.typeAria}
              onChange={(value) => router.replace(hrefWith({ type: value === "all" ? null : (value as NotificationCategory) }))}
              options={typeOptions}
              size="sm"
              value={type ?? "all"}
            />
          </div>
        )}
      </div>

      {error ? (
        <p className="anp-msg" role="alert">
          {error}
        </p>
      ) : null}
      {focusMissing ? (
        <p className="anp-msg" role="status">
          {copy.notFound}
        </p>
      ) : null}

      {tab === "following" && !loadError ? (
        <FollowingList copy={n4} follows={follows} />
      ) : loadError ? (
        <div className="anp-empty" role="alert">
          <b>{copy.loadError}</b>
          <button className="anp-retry" onClick={() => router.refresh()} type="button">
            {copy.retry}
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="anp-empty">
          <b>{empty.title}</b>
          {empty.body ? <span>{empty.body}</span> : null}
        </div>
      ) : (
        <ul className="anp-list">
          {rows.map((item) => (
            <NotificationLine
              copy={copy}
              dotIndex={item.unread ? dotIndex++ : undefined}
              expanded={expanded.has(item.id)}
              focused={item.id === focusId}
              item={item}
              key={item.id}
              status={isUrgentView(item) ? rowStatus(item) : null}
              urgentLabel={isUrgentView(item) ? n4.urgent : null}
              onActivate={() => {
                markRead(item);
                if (item.incidentId && incidents[item.incidentId]) {
                  setUrgentOpen(item);
                  return;
                }
                if (item.staffCallId) requestStaffCallReopen(item.staffCallId);
                if (!item.adminHref) toggle(item.id);
              }}
            />
          ))}
        </ul>
      )}

      {limit && !loadError && rows.length > 0 && tab !== "following" ? (
        <p className="anp-limit">{fill(copy.limitNote, { n: limit })}</p>
      ) : null}
      </div>

      {features.length > 0 ? (
        <aside aria-labelledby="anp-feat-h" className="anp-feat">
          <h2 id="anp-feat-h">{copy.byFeature}</h2>
          <ul>
            {features.map((feature) => (
              <li data-urgent={feature.key === "urgent" ? "" : undefined} key={feature.key}>
                <span>{feature.key === "urgent" ? n4.urgent : destinationLabel(copy, feature.key)}</span>
                <b>{feature.count}</b>
              </li>
            ))}
          </ul>
          <p>{copy.byFeatureNote}</p>
        </aside>
      ) : null}
      </div>

      {urgentOpen && urgentOpen.incidentId && incidents[urgentOpen.incidentId] ? (
        <UrgentIncidentSheet
          copy={n4}
          key={urgentOpen.id}
          onClose={() => setUrgentOpen(null)}
          onOpenTarget={urgentOpen.adminHref ? (href) => router.push(href) : null}
          onStale={() => router.refresh()}
          snapshot={incidents[urgentOpen.incidentId]}
          view={{ ...urgentOpen, href: urgentOpen.adminHref ?? "" }}
          timeZone={timeZone}
          viewerName={viewerName}
        />
      ) : null}

      {undo ? (
        <AdminUndoToast
          message={fill(copy.markedAll, { n: undo.ids.length })}
          onExpire={() => setUndo(null)}
          onUndo={runUndo}
          pending={undoPending}
          stamp={undo.stamp}
          undoLabel={copy.undo}
        />
      ) : null}
    </div>
  );
}

function NotificationLine({
  item,
  copy,
  expanded,
  focused,
  dotIndex,
  onActivate,
  status,
  urgentLabel,
}: {
  status: string | null;
  urgentLabel: string | null;
  item: AdminNotificationView;
  copy: AdminNotificationsCopy;
  expanded: boolean;
  focused: boolean;
  dotIndex: number | undefined;
  onActivate: () => void;
}) {
  const baseId = useId();
  const bodyId = `${baseId}-body`;
  const destId = `${baseId}-dest`;
  const labelledBy = `${rowLabelIds(baseId, item.unread, Boolean(urgentLabel))} ${destId}`;
  const opensSheet = Boolean(urgentLabel && item.incidentId);
  const hit = opensSheet ? (
    <button aria-haspopup="dialog" aria-labelledby={labelledBy} className="nfw-hit" onClick={onActivate} type="button" />
  ) : item.adminHref ? (
    <Link aria-labelledby={labelledBy} className="nfw-hit" href={item.adminHref} onClick={onActivate} />
  ) : (
    <button
      aria-controls={bodyId}
      aria-expanded={expanded}
      aria-labelledby={labelledBy}
      className="nfw-hit"
      onClick={onActivate}
      type="button"
    />
  );
  return (
    <li className="anp-item" data-focused={focused ? "" : undefined}>
      <div className="anp-line">
        <NotificationRowBody
          baseId={baseId}
          dotIndex={dotIndex}
          hit={hit}
          object={item.object}
          status={status}
          unread={item.unread}
          urgentLabel={urgentLabel}
          unreadLabel={copy.unreadDot}
          view={item}
        />
        <span className="anp-dest" data-inline={item.adminHref ? undefined : ""} id={destId}>
          <span className="anp-dest__k">{copy.destLabel}</span>
          <span className="anp-dest__v">
            {item.adminHref ? destinationLabel(copy, item.destination) : expanded ? copy.collapse : copy.destInline}
          </span>
        </span>
      </div>
      {item.adminHref ? null : (
        <div className="anp-body" data-open={expanded ? "" : undefined} id={bodyId} inert={!expanded}>
          <div>
            <p>{item.body}</p>
            <time className="anp-body__time">{item.fullTime}</time>
          </div>
        </div>
      )}
    </li>
  );
}
