"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { changeMemberTier } from "@/actions/member-tier";
import type { Capability, OrgTier } from "@/config/capabilities";
import { haptic } from "@/lib/haptics";
import type { getDictionary } from "@/lib/i18n";
import { tierConfirmBody, tierErrorText, tierLockMessage } from "@/lib/member-tier";
import { settleAction } from "@/lib/settle-action";

/**
 * 단계 바꾸기(0-J J5 ③) — 대시보드 패널 · 모바일 상세가 같이 쓰는 상태 · 문구(공용 — 대시보드 확인 창은 `admin/users/tier-change-confirm.tsx`). 판정은 서버(`panel.tierControl` · RPC)가 하고 여기는 그리기만.
 * - 고르면 저장하지 않고 확인부터(`request`), 확인하면 액션을 부른다(`confirm`). 되돌리기 토스트 없음(결정 7).
 * - 성공 햅틱은 서버가 ok 를 돌려준 뒤에만. stale 은 알림 줄(다음 행동까지 남김) + 지금 값 다시 읽기.
 */
type Dict = ReturnType<typeof getDictionary>;
type Console = Dict["admin"]["users"]["console"];

/** 단계 이름(대시보드 · 모바일 공용 — 모르는 값 · 없음은 「—」). */
export function tierLabel(c: Console, tier: OrgTier | string | null | undefined): string {
  return tier === "admin" ? c.wTierAdmin : tier === "manager" ? c.wTierManager : tier === "staff" ? c.wTierStaff : "—";
}

/**
 * 사람에게 붙는 표시 이름(0-J J-D7) — 활성 플랫폼 운영자면 단계 대신 「개발자」, 아니면 단계 이름.
 * 표시만 바꾼다: 단계 필터 · 단계 바꾸기 컨트롤 · 단계 권한 보기는 실제 단계(`tierLabel`)를 그대로 쓴다.
 * `isDeveloper` 는 서버가 platform_admins 를 읽어 내린 값 — 못 읽었으면 false(단계 이름으로 닫힘).
 */
export function memberTierDisplay(c: Console, tier: OrgTier | string | null | undefined, isDeveloper: boolean | undefined): string {
  return isDeveloper ? c.wTierDeveloper : tierLabel(c, tier);
}

/** 확인 창 · 시트 문구 한 벌. */
export function tierConfirmCopy(c: Console, name: string, from: OrgTier, to: OrgTier) {
  const toPhrase = c.histTierTo[to];
  const keys = c.keys as Record<string, { label?: string } | undefined>;
  return {
    title: c.tierConfirmTitle.replace("{name}", name || "—").replace("{to}", toPhrase),
    body: tierConfirmBody(from, to, (key: Capability) => keys[key]?.label ?? "—", c),
    button: c.tierConfirmBtn.replace("{to}", toPhrase),
  };
}

/**
 * 낙관적 값은 **저장이 진행 중일 때만** 보인다 — 끝나면 늘 서버 값(판정 한 곳, 단계 · 상태 공용).
 * 예전에는 서버 값이 「바뀔 때」만 비워서, 새로 읽은 값이 그대로면(남이 되돌림 · 서버가 다른 값을 돌려줌) 고른 값이 계속 남았다.
 * 정상 저장은 깜빡이지 않는다: 액션의 `revalidatePath` · `router.refresh()` 는 같은 전환에 묶여, 새 값이 그려질 때 `pending` 이 같이 풀린다.
 */
export function optimisticWhilePending<T>(pending: boolean, optimistic: T | null, server: T): T {
  return pending && optimistic !== null ? optimistic : server;
}

/** 위 규칙의 상태판 — `[보일 값, 낙관적 값 정하기(null = 되돌림)]`. 저장이 끝나면 고른 값을 버려 다음 저장에 섞이지 않게 한다(렌더 중 조정). */
export function usePendingOptimistic<T>(pending: boolean, server: T): [T, (next: T | null) => void] {
  const [optimistic, setOptimistic] = useState<T | null>(null);
  const [wasPending, setWasPending] = useState(pending);
  if (wasPending !== pending) {
    setWasPending(pending);
    if (!pending) setOptimistic(null);
  }
  return [optimisticWhilePending(pending, optimistic, server), setOptimistic];
}

export function useTierChange(input: {
  membershipId: string;
  currentTier: OrgTier | null;
  c: Console;
  onDone: (text: string) => void;
  onError: (text: string) => void;
}) {
  const { membershipId, currentTier, c } = input;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // 확인 중인 단계(확인 창 · 시트가 열려 있다).
  const [target, setTarget] = useState<OrgTier | null>(null);
  // 확인 뒤 저장 · 새로 읽기가 끝날 때까지만 보여 줄 값 — 끝나면 서버 값(`optimisticWhilePending`).
  const [value, setOptTier] = usePendingOptimistic<OrgTier | null>(pending, currentTier);
  const [staleText, setStaleText] = useState<string | null>(null);

  function request(next: OrgTier) {
    setStaleText(null);
    if (next === currentTier) return;
    haptic("light");
    setTarget(next);
  }

  function cancel() {
    setTarget(null);
  }

  function confirm() {
    const next = target;
    if (!next || !currentTier) return;
    const expected = currentTier;
    setTarget(null);
    setOptTier(next);
    startTransition(async () => {
      const settled = await settleAction(() => changeMemberTier(membershipId, next, expected));
      if (settled.thrown) {
        haptic("error");
        setOptTier(null);
        input.onError(c.errSaveFailed);
        return;
      }
      const result = settled.value;
      if (result.ok) {
        if (result.changed) {
          haptic("success");
          input.onDone(c.tierToastDone.replace("{to}", c.histTierTo[result.tier]));
        } else {
          input.onDone(c.tierNoChange.replace("{tier}", tierLabel(c, result.tier)));
        }
        router.refresh();
        return;
      }
      setOptTier(null);
      if (result.error === "stale") {
        // 다른 사람이 먼저 바꿨다 — 알림 줄은 다음 행동까지 남기고 지금 값으로 다시 그린다(햅틱 없음).
        setStaleText(tierErrorText(result, c));
        router.refresh();
        return;
      }
      haptic("error");
      input.onError(tierErrorText(result, c));
      if (result.error === "not_found" || result.error === "last_owner" || result.error === "forbidden") router.refresh();
    });
  }

  return {
    pending,
    target,
    value,
    staleText,
    clearStale: () => setStaleText(null),
    request,
    cancel,
    confirm,
  };
}

/** 잠긴 단계 칸의 안내 — 마지막 어드민 문구는 `tierLockMessage` 한 곳에서. 링크는 부르는 쪽이 주소를 준다. */
export function TierLockNote({
  reason,
  lastOwner,
  c,
  className,
  id,
  renderLink,
}: {
  id?: string;
  reason: "self" | "last_owner";
  lastOwner: boolean;
  c: Console;
  className: string;
  renderLink: (kind: "invite" | "people", label: string) => React.ReactNode;
}) {
  const message = tierLockMessage(reason, lastOwner, c);
  return (
    <p id={id} className={`${className}${message.tone === "warn" ? " is-warn" : ""}`}>
      {message.parts.map((part, index) =>
        "text" in part ? (
          <span key={index}>{part.text}</span>
        ) : (
          <span key={index} className={part.link === "invite" ? "tier-lock__link is-invite" : "tier-lock__link"}>
            {renderLink(part.link, part.link === "invite" ? c.tierInviteLink : c.tierLastOtherLink)}
          </span>
        ),
      )}
    </p>
  );
}
