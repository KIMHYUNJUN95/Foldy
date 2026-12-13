"use client";

import { useId, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { markAllNotificationsReadWithUndo, markNotificationsAsRead, markNotificationsAsUnread } from "@/actions/notifications";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { AdminSectionTabs } from "@/components/admin/shared/admin-section-tabs";
import { AdminUndoToast } from "@/components/admin/shared/admin-undo-toast";
import { NotificationRowBody, rowLabelIds } from "@/components/notifications/notification-row";
import { requestStaffCallReopen } from "@/lib/checkin/staff-call-events";
import type { Dictionary } from "@/lib/i18n";
import type { AdminNotificationDestination } from "@/lib/notifications/admin-href";
import type { AdminNotificationView } from "@/lib/notifications/admin-views";
import type { NotificationCategory } from "@/lib/notifications/grouping";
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

const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((text, [key, value]) => text.split(`{${key}}`).join(String(value)), template);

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
    case "checkin":
      return copy.destCheckin;
    case "other":
      return copy.destOther;
    default:
      return copy.destInline;
  }
}

export function AdminNotificationsConsole({
  copy,
  items,
  unreadTotal,
  filter,
  type,
  focusId,
  extraId,
  focusMissing,
  limit,
  loadError,
}: {
  copy: AdminNotificationsCopy;
  items: AdminNotificationView[];
  unreadTotal: number;
  filter: "unread" | "all";
  type: NotificationCategory | null;
  focusId: string | null;
  /** `?id=` 때문에 거르기 밖에서 붙은 줄 — 개수에 넣지 않는다. */
  extraId: string | null;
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
  // 보이는 개수 — 종류로 거르면 그 종류 줄에서 센다. `?id=` 로 붙은 줄은 빼고 센다.
  const counted = extraId ? rows.filter((row) => row.id !== extraId) : rows;
  const shownUnread = type ? counted.filter((row) => row.unread).length : unreadCount;

  const hrefWith = (next: { filter?: "unread" | "all"; type?: NotificationCategory | null }) => {
    const params = new URLSearchParams();
    const f = next.filter ?? filter;
    const t = next.type === undefined ? type : next.type;
    if (f === "unread") params.set("filter", "unread");
    if (t) params.set("type", t);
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
      }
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
      router.refresh();
    });
  };

  const typeOptions = [
    { value: "all", label: copy.typeAll },
    ...(Object.keys(copy.typeLabels) as NotificationCategory[]).map((key) => ({ value: key, label: copy.typeLabels[key] })),
  ];

  const empty = (() => {
    if (type) return { title: copy.emptyType, body: null };
    if (filter === "unread") return { title: copy.emptyUnread, body: copy.emptyUnreadBody };
    return { title: copy.emptyAll, body: copy.emptyAllBody };
  })();

  let dotIndex = 0;

  return (
    <div className="anp nfw" data-reading={reading ? "" : undefined}>
      <div className="anp-bar">
        <AdminSectionTabs
          ariaLabel={copy.filterAria}
          currentId={filter}
          tabs={[
            { id: "unread", href: hrefWith({ filter: "unread" }), label: copy.filterUnread },
            { id: "all", href: hrefWith({ filter: "all" }), label: copy.filterAll },
          ]}
        />
        <div className="anp-bar__type">
          <AdmDropdown
            ariaLabel={copy.typeAria}
            onChange={(value) => router.replace(hrefWith({ type: value === "all" ? null : (value as NotificationCategory) }))}
            options={typeOptions}
            size="sm"
            value={type ?? "all"}
          />
        </div>
        <p aria-live="polite" className="anp-bar__count">
          {filter === "unread" ? fill(copy.countUnread, { n: shownUnread }) : fill(copy.countAll, { n: counted.length })}
        </p>
        <button className="anp-bar__all" disabled={unreadCount === 0 || reading || loadError} onClick={markAll} type="button">
          {copy.markAll}
        </button>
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

      {loadError ? (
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
              onActivate={() => {
                markRead(item);
                if (item.staffCallId) requestStaffCallReopen(item.staffCallId);
                if (!item.adminHref) toggle(item.id);
              }}
            />
          ))}
        </ul>
      )}

      {limit && !loadError && rows.length > 0 ? <p className="anp-limit">{fill(copy.limitNote, { n: limit })}</p> : null}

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
}: {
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
  const labelledBy = `${rowLabelIds(baseId, item.unread)} ${destId}`;
  const hit = item.adminHref ? (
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
          unread={item.unread}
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
