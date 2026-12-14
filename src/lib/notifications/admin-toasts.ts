import type { AdminNotificationView } from "@/lib/notifications/admin-views";
import type { IncidentSnapshot } from "@/lib/notifications/urgent";

/** N4 대시보드 PC 토스트 — 쌓기 규칙(순수 함수). 그리는 곳은 `src/components/admin/notification-toasts.tsx`. */
export type AdminToastItem = {
  view: AdminNotificationView;
  snapshot: IncidentSnapshot | null;
  /**
   * 긴급 토스트로 떴나(뜰 때 사건이 열려 있었음) — 뒤에 누가 맡아도 긴급 모양을 유지해 「OO님이 맡음」을 2초 보여 주고 사라진다.
   * 없으면(예전 모양) 뜰 때 상태로 본다.
   */
  urgent?: boolean;
};

export const NORMAL_TOAST_MS = 5000;
export const TAKEN_TOAST_MS = 2000;
/** 한꺼번에 보이는 토스트 수 — 넘치면 오래된 일반 토스트부터 뺀다(긴급은 남긴다). */
export const MAX_TOASTS = 4;

/** 새 토스트를 붙이고 한도를 넘으면 오래된 일반 토스트부터 뺀다 — 순수 함수(테스트). */
export function pushToasts(
  current: readonly AdminToastItem[],
  incoming: readonly AdminToastItem[],
  max = MAX_TOASTS,
): AdminToastItem[] {
  const seen = new Set(current.map((item) => item.view.id));
  const next = [...current, ...incoming.filter((item) => !seen.has(item.view.id))];
  while (next.length > max) {
    const dropAt = next.findIndex((item) => !isUrgentToast(item));
    next.splice(dropAt === -1 ? 0 : dropAt, 1);
  }
  return next;
}

/** 긴급 토스트 = 사건이 있고 아직 열린(아무도 안 맡은) 알림. 이미 맡았거나 닫힌 사건은 일반 토스트로(쌓기 · 흐리게 판단용). */
export function isUrgentToast(item: AdminToastItem): boolean {
  return Boolean(item.view.incidentId && item.snapshot && item.snapshot.status === "open");
}

/** 긴급 모양으로 그릴 토스트 — 뜰 때 긴급이었으면 맡음 · 해결로 바뀌어도 긴급 모양(맡음 줄 2초 뒤 사라짐). */
export function rendersAsUrgentToast(item: AdminToastItem): boolean {
  return Boolean(item.view.incidentId && item.snapshot && (item.urgent ?? item.snapshot.status === "open"));
}

function sameIncident(a: IncidentSnapshot, b: IncidentSnapshot): boolean {
  return (
    a.status === b.status &&
    a.takenByName === b.takenByName &&
    a.takenByMe === b.takenByMe &&
    a.step === b.step &&
    a.nextStep === b.nextStep &&
    a.stepStartedAt === b.stepStartedAt &&
    a.receivedNow === b.receivedNow
  );
}

/**
 * 종이 다시 읽은 사건 상태로 떠 있는 긴급 토스트를 맞춘다 — 다른 사람이 맡으면 「OO님이 맡음」 → 2초 뒤 사라짐.
 * 바뀐 게 없으면 같은 배열을 돌려준다(다시 그리지 않게). 목록 밖으로 밀려 상태가 없는 사건은 그대로 둔다.
 */
export function syncToastIncidents(
  current: readonly AdminToastItem[],
  incidents: Readonly<Record<string, IncidentSnapshot>>,
): readonly AdminToastItem[] {
  let changed = false;
  const next = current.map((item) => {
    const id = item.view.incidentId;
    if (!id || !item.snapshot) return item;
    const fresh = incidents[id];
    if (!fresh || sameIncident(fresh, item.snapshot)) return item;
    changed = true;
    return { ...item, snapshot: fresh, urgent: item.urgent ?? item.snapshot.status === "open" };
  });
  return changed ? next : current;
}

/**
 * 새로 생긴 안 읽은 줄 → 토스트. 첫 **성공한** 읽기는 기준만 만들고 아무것도 띄우지 않는다.
 * 읽기가 실패했으면(`failed`) 기준을 만들지도 바꾸지도 않는다 — 빈 목록이 기준이 되어 다음에 토스트가 한꺼번에 뜨지 않게.
 */
export function takeNewToasts(
  seenRef: { current: Set<string> | null },
  data: {
    items: readonly AdminNotificationView[];
    incidents: Readonly<Record<string, IncidentSnapshot>>;
    failed?: boolean;
  },
): AdminToastItem[] {
  if (data.failed) return [];
  const seen = seenRef.current;
  if (!seen) {
    seenRef.current = new Set(data.items.map((item) => item.id));
    return [];
  }
  const fresh: AdminToastItem[] = [];
  // 목록은 최근 순 — 토스트는 오래된 것부터 쌓아 새 것이 맨 아래(가장 가까운 자리)에 오게 한다.
  for (const item of [...data.items].reverse()) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    if (!item.unread) continue;
    const snapshot = item.incidentId ? (data.incidents[item.incidentId] ?? null) : null;
    fresh.push({ view: item, snapshot, urgent: Boolean(snapshot && snapshot.status === "open") });
  }
  return fresh;
}
