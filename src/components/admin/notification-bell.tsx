"use client";

import { PushSubscribeRow } from "@/components/notifications/push-subscribe-row";
import { requestBadgeSync } from "@/components/notifications/app-badge";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import {
  getAdminNotifications,
  markAllAdminNotificationsRead,
  type AdminNotifData,
} from "@/app/admin/notification-actions";
import { NotificationRowBody, rowLabelIds } from "@/components/notifications/notification-row";
import { useLiveRefresh } from "@/components/shared/live-refresh";
import { requestStaffCallReopen } from "@/lib/checkin/staff-call-events";
import { notificationLiveSources } from "@/lib/live-sources";
import { groupNotificationViews, groupObjectText, notificationGroupId, type NotificationGroup } from "@/lib/notifications/grouping";
import { AdminNotificationToasts } from "@/components/admin/notification-toasts";
import { pushToasts, syncToastIncidents, takeNewToasts, type AdminToastItem } from "@/lib/notifications/admin-toasts";
import { fillTemplate as fill } from "@/lib/notifications/urgent";
import "@/components/notifications/notification-white.css";

/**
 * Admin 콘솔 알림 벨 — 벨에 고정되는 드롭다운 팝오버
 * (모바일 알림 페이지로 이동하지 않음). 최근 알림과 실제 안 읽은 수를
 * 가져오고 "모두 읽음"을 지원하며
 * 전체 알림 센터로 연결한다. docs/product/05-admin-web-ia.md → "Notification Center" 참고.
 *
 * 화이트 리디자인(2026-10-15, 시안 NotifPop-PC): 400px · 머리 「알림 · 안 읽음 N · 모두 읽음」 · 모바일 알림 화면과 같은 줄
 * (짧은 제목 · 대상 · 시각 · 어디서, 같은 날 같은 종류는 묶어서 「N개 더」) · 아래 「알림 전체 보기」.
 * N2.5(2026-12-11) — 줄 · 「전체 보기」는 대시보드 안에서만 연다: 줄 주소는 서버가 대시보드 주소로 바꿔 보낸다
 * (`toAdminNotificationViews`), 같은 화면이 없으면 `/admin/notifications?id=` 에서 펼친다. 모바일 화면으로 가지 않는다.
 * 종에서 커지며 열림(오른쪽 위 기준 .96 → 1 + 페이드 160ms), Esc · 바깥 클릭으로 닫힘.
 */
const MAX_GROUPS = 6;

export function NotificationBell({
  labels,
}: {
  labels: { title: string; markAll: string; viewAll: string; empty: string };
}) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<AdminNotifData>({
    unread: 0,
    items: [],
    copy: null,
    userId: null,
    organizationId: null,
    incidents: {},
    viewerName: "",
  });
  // N4 PC 토스트 — 처음 **성공한** 읽기의 줄은 기준으로만 삼고, 그 뒤 다시 받을 때 새로 생긴 안 읽은 줄만 띄운다.
  // 떠 있는 긴급 토스트는 다시 읽은 사건 상태로 맞춘다(다른 사람이 맡으면 「OO님이 맡음」 → 2초 뒤 사라짐).
  const [toasts, setToasts] = useState<AdminToastItem[]>([]);
  const seenRef = useRef<Set<string> | null>(null);
  const [reading, setReading] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // 처음 한 번 + 내 알림이 바뀔 때마다(실시간 신호, 2026-10-29) 다시 받아 온다.
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let alive = true;
    getAdminNotifications()
      .then((d) => {
        if (!alive) return;
        if (d.failed) {
          // 읽기 실패 — 지난 목록 · 토스트를 그대로 둔다(빈 목록으로 바꾸지 않고, 기준도 만들지 않는다).
          setData((prev) => (prev.copy ? prev : d));
          return;
        }
        const fresh = takeNewToasts(seenRef, d);
        setToasts((current) => {
          const synced = syncToastIncidents(current, d.incidents);
          if (fresh.length > 0) return pushToasts(synced, fresh);
          return synced === current ? current : [...synced];
        });
        setData(d);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [reloadKey]);
  const reload = useCallback(() => setReloadKey((n) => n + 1), []);
  const dismissToast = useCallback((id: string) => setToasts((current) => current.filter((item) => item.view.id !== id)), []);
  useLiveRefresh(data.userId ? notificationLiveSources(data.userId, data.organizationId) : [], reload);

  // B1 — 안 읽은 수가 바뀌면(읽음 · 지우기 · 실시간) 탭 제목 「(n)」 · 앱 아이콘 숫자를 바로 다시 맞춘다(`AdminTabBadge` 가 듣는다).
  const unreadSeen = useRef<number | null>(null);
  useEffect(() => {
    if (!data.copy) return;
    if (unreadSeen.current !== null && unreadSeen.current !== data.unread) requestBadgeSync();
    unreadSeen.current = data.unread;
  }, [data.copy, data.unread]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const groups = useMemo(() => groupNotificationViews(data.items).slice(0, MAX_GROUPS), [data.items]);

  async function markAll() {
    setReading(true); // 점이 차례로 사라진다
    await markAllAdminNotificationsRead();
    requestBadgeSync();
    const fresh = await getAdminNotifications().catch(() => null);
    const ok = fresh && !fresh.failed ? fresh : null;
    if (ok) takeNewToasts(seenRef, ok); // 모두 읽음 뒤 받은 줄은 기준에만 넣는다(토스트 없음)
    window.setTimeout(() => {
      if (ok) setData(ok);
      setReading(false);
    }, 380);
  }

  const copy = data.copy;
  let dotIndex = 0;

  return (
    <div className="bellwrap" ref={wrapRef}>
      <button
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={labels.title}
        className="tbtn"
        onClick={() => setOpen((v) => !v)}
        ref={buttonRef}
        type="button"
      >
        <span className="ic"><Bell /></span>
        {data.unread > 0 && <span className="dot">{data.unread > 99 ? "99+" : data.unread}</span>}
      </button>

      {open && (
        <div aria-label={labels.title} className="nfw-pop" data-reading={reading ? "" : undefined} role="dialog">
          <div className="nfw-pop__h">
            <b>{labels.title}</b>
            {data.unread > 0 && copy ? <span>{fill(copy.unreadShort, { n: data.unread })}</span> : null}
            <button disabled={data.unread === 0 || reading} onClick={markAll} type="button">
              {labels.markAll}
            </button>
          </div>

          {groups.length === 0 ? (
            <div className="nfw-pop__empty">{labels.empty}</div>
          ) : (
            <div className="nfw-pop__list">
              {groups.map((group) => {
                const groupId = notificationGroupId(group);
                const headDot = group.unread ? dotIndex++ : undefined;
                const restDots = group.rest.map((item) => (item.unread ? dotIndex++ : undefined));
                return (
                  <PopGroup
                    copy={copy}
                    expanded={expanded.has(groupId)}
                    group={group}
                    headDot={headDot}
                    key={groupId}
                    onNavigate={() => setOpen(false)}
                    onToggle={() =>
                      setExpanded((prev) => {
                        const next = new Set(prev);
                        if (next.has(groupId)) next.delete(groupId);
                        else next.add(groupId);
                        return next;
                      })
                    }
                    restDots={restDots}
                    unreadLabel={copy?.unread ?? ""}
                  />
                );
              })}
            </div>
          )}

          {copy ? <PushSubscribeRow copy={copy} settingsHref="/admin/settings/notifications" /> : null}

          <Link className="nfw-pop__foot" href="/admin/notifications" onClick={() => setOpen(false)}>
            {copy?.viewAll ?? labels.viewAll}
          </Link>
        </div>
      )}

      {copy ? (
        <AdminNotificationToasts
          copy={copy.n4}
          items={toasts}
          onDismiss={dismissToast}
          urgentLabel={copy.n4.urgent}
          viewerName={data.viewerName}
        />
      ) : null}
    </div>
  );
}

function PopGroup({
  group,
  copy,
  expanded,
  headDot,
  restDots,
  unreadLabel,
  onToggle,
  onNavigate,
}: {
  group: NotificationGroup;
  copy: AdminNotifData["copy"];
  expanded: boolean;
  headDot: number | undefined;
  restDots: (number | undefined)[];
  unreadLabel: string;
  onToggle: () => void;
  onNavigate: () => void;
}) {
  const restId = useId();
  const hasMore = group.rest.length > 0 && copy != null;
  const object = copy ? groupObjectText(group, expanded, copy.objectMore) : group.head.object;
  return (
    <>
      <PopRow
        dotIndex={headDot}
        more={
          hasMore && copy
            ? {
                count: group.rest.length,
                expanded,
                onToggle,
                label: expanded ? copy.less : fill(copy.more, { n: group.rest.length }),
                controls: restId,
              }
            : null
        }
        object={object}
        onNavigate={onNavigate}
        unread={expanded ? group.head.unread : group.unread}
        unreadLabel={unreadLabel}
        view={group.head}
      />
      {hasMore ? (
        <div className="nfw-rest" data-open={expanded ? "" : undefined} id={restId} inert={!expanded}>
          <div>
            {group.rest.map((item, index) => (
              <PopRow
                dotIndex={restDots[index]}
                key={item.id}
                more={null}
                object={item.object}
                onNavigate={onNavigate}
                unread={item.unread}
                unreadLabel={unreadLabel}
                view={item}
              />
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}

function PopRow({
  view,
  object,
  unread,
  unreadLabel,
  more,
  dotIndex,
  onNavigate,
}: {
  view: NotificationGroup["head"];
  object: string;
  unread: boolean;
  unreadLabel: string;
  more: { count: number; expanded: boolean; onToggle: () => void; label: string; controls: string } | null;
  dotIndex: number | undefined;
  onNavigate: () => void;
}) {
  const baseId = useId();
  return (
    <div className="nfw-item">
      <div className="nfw-item__in">
        <div className="nfw-sw">
          <NotificationRowBody
            baseId={baseId}
            dotIndex={dotIndex}
            hit={
              view.href ? (
                <Link
                  aria-labelledby={rowLabelIds(baseId, unread)}
                  className="nfw-hit"
                  href={view.href}
                  onClick={() => {
                    if (view.staffCallId) requestStaffCallReopen(view.staffCallId);
                    onNavigate();
                  }}
                />
              ) : (
                <button
                  aria-labelledby={rowLabelIds(baseId, unread)}
                  className="nfw-hit"
                  onClick={() => {
                    if (view.staffCallId) requestStaffCallReopen(view.staffCallId);
                    onNavigate();
                  }}
                  type="button"
                />
              )
            }
            more={more}
            object={object}
            unread={unread}
            unreadLabel={unreadLabel}
            view={view}
          />
        </div>
      </div>
    </div>
  );
}
