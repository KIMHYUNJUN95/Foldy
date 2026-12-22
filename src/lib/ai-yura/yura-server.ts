// 유라 서버 읽기 — 회사 AI 켜짐 · 기다리는 손님. 순수 판정은 yura-access.ts.

import "server-only";

import { isOrgAiOn, overseasBlock } from "@/lib/ai/org-settings-server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { YURA_HIDDEN_SNAPSHOT, type YuraSnapshot } from "@/components/ai/yura-float-model";
import { hasYuraModelKey } from "@/lib/ai-yura/chat/chat-gate";
import { yuraOwnerFromSession } from "@/lib/ai-yura/chat/chat-model";
import { canAskYura, canManageYura, canSeeYura, orgGuestAiEnabled } from "@/lib/ai-yura/yura-access";
import { countAwaitingOrNull } from "@/lib/guest-messages/inbox-server";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSessionSupabaseClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { guestAiMonthlyCapMicroUsd, hasVoyageKey } from "@/lib/guest-messages/ai-config";
import { computeWaiting, isLongWait } from "@/lib/guest-messages/waiting";
import type { GuestConversationStatus } from "@/lib/guest-messages/types";
import { getOrgSettings } from "@/lib/org-settings";
import { resolveGuestAiCaps } from "@/lib/org-settings-model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- service · 세션 클라이언트 둘 다 받는다.
type AnyClient = SupabaseClient<any, any, any>;

/** 회사 AI 켜짐 — `getOrgSettings` 는 service 클라이언트로. 읽기 실패는 닫힌 쪽(숨김). */
export async function isOrgGuestAiEnabled(service: AnyClient, organizationId: string): Promise<boolean> {
  if (!hasVoyageKey()) return false;
  try {
    const [settings, orgSwitchOn] = await Promise.all([getOrgSettings(service, organizationId), isOrgAiOn(service, organizationId)]);
    const caps = resolveGuestAiCaps(settings.guestAiMonthlyCapMicroUsd, guestAiMonthlyCapMicroUsd());
    return orgGuestAiEnabled({ hasAssistKey: true, orgCapMicroUsd: caps.orgCapMicroUsd, orgSwitchOn });
  } catch {
    return false;
  }
}

/**
 * 유라 한 장이 보는 회사 문 두 개를 한 번에 읽는다 — `enabled`(떠 있는 유라: `isOrgGuestAiEnabled` 와 같은 규칙) ·
 * `ask`(「유라에게 묻기」 입구: `canAskYura`, 질문 문 `checkYuraChatGate` 와 같은 회사 조건). 읽기 실패는 닫힌 쪽.
 * 동의는 물을 수 있는 사람(`member`)일 때만 읽는다.
 */
async function readYuraDoors(service: AnyClient, organizationId: string, member: boolean): Promise<{ ask: boolean; enabled: boolean }> {
  const hasModelKey = hasYuraModelKey();
  const needAsk = member && hasModelKey;
  if (!needAsk && !hasVoyageKey()) return { ask: false, enabled: false };
  try {
    const [settings, orgSwitchOn, consent] = await Promise.all([
      getOrgSettings(service, organizationId),
      isOrgAiOn(service, organizationId),
      needAsk ? overseasBlock(service, organizationId) : ("failed" as const),
    ]);
    const { orgCapMicroUsd } = resolveGuestAiCaps(settings.guestAiMonthlyCapMicroUsd, guestAiMonthlyCapMicroUsd());
    return {
      ask: canAskYura({ consentOk: consent === null, hasModelKey, member, orgCapMicroUsd, orgSwitchOn }),
      enabled: orgGuestAiEnabled({ hasAssistKey: hasVoyageKey(), orgCapMicroUsd, orgSwitchOn }),
    };
  } catch {
    return { ask: false, enabled: false };
  }
}

type WaitingRow = {
  id: string;
  status: GuestConversationStatus;
  snooze_until: string | null;
  last_guest_at: string | null;
  last_reply_at: string | null;
};

/**
 * 기다리는 대화 — 가장 오래된 것(1시간 이상일 때만)과 가장 최근 손님 말 시각. 메뉴 숫자와 같은 거르기(47 §5-2).
 * 세션(RLS) 클라이언트로 부른다 — 읽기 정책이 `guest_messages.view` 를 다시 본다. 실패는 null.
 */
export async function readWaitingEdges(
  db: AnyClient,
  organizationId: string,
  now: Date = new Date(),
): Promise<{ longWait: { conversationId: string; since: string; minutes: number } | null; latestWaitingAt: string | null } | null> {
  const filter = `status.eq.awaiting,and(status.eq.snoozed,snooze_until.lte.${now.toISOString()})`;
  const columns = "id, status, snooze_until, last_guest_at, last_reply_at";
  try {
    const [oldest, newest] = await Promise.all([
      db
        .from("guest_conversations")
        .select(columns)
        .eq("organization_id", organizationId)
        .or(filter)
        .not("last_guest_at", "is", null)
        .order("last_guest_at", { ascending: true })
        .limit(1),
      db
        .from("guest_conversations")
        .select("last_guest_at")
        .eq("organization_id", organizationId)
        .or(filter)
        .not("last_guest_at", "is", null)
        .order("last_guest_at", { ascending: false })
        .limit(1),
    ]);
    if (oldest.error || newest.error) return null;
    const row = ((oldest.data ?? []) as WaitingRow[])[0] ?? null;
    let longWait: { conversationId: string; since: string; minutes: number } | null = null;
    if (row?.last_guest_at) {
      const { waitingMinutes } = computeWaiting(row, now);
      if (isLongWait(waitingMinutes)) longWait = { conversationId: row.id, since: row.last_guest_at, minutes: waitingMinutes };
    }
    const latest = ((newest.data ?? []) as { last_guest_at: string | null }[])[0]?.last_guest_at ?? null;
    return { longWait, latestWaitingAt: latest };
  } catch {
    return null;
  }
}

/**
 * 떠 있는 유라 한 장 — GET `/api/yura/snapshot` 이 부른다(모바일 · 대시보드 공용).
 * 보이기는 여기서: `guest_messages.view` 단계 AND 회사 AI 켜짐, 아니면 숨김 한 장(redirect 없음). 조직 id 는 세션에서만.
 * `chat`(「유라에게 묻기」 입구)은 따로: 그 회사 사람 AND 질문 문과 같은 회사 조건(`canAskYura`) — 스태프는 `visible:false, chat:true` 로 간다(Y4b).
 * 숫자는 세션(RLS) 클라이언트, 회사 설정은 service 클라이언트. 던지지 않는다 — 실패한 숫자는 null.
 */
export async function readYuraSnapshot(): Promise<YuraSnapshot> {
  const session = await getCurrentAppSession().catch(() => null);
  if (!session || !hasOrganizationContext(session)) return YURA_HIDDEN_SNAPSHOT;
  // 물을 수 있는 사람(그 회사 사람)인가 — 손님 메시지 권한과 상관없다. 유라를 볼 수도, 물을 수도 없으면 회사 설정도 읽지 않는다.
  const member = yuraOwnerFromSession(session) !== null;
  if (!member && !canSeeYura(session.capabilities, true)) return YURA_HIDDEN_SNAPSHOT;
  const organizationId = session.organization.id;
  const { ask: chat, enabled } = await readYuraDoors(getSupabaseServiceClient(), organizationId, member);
  // 스태프(유라는 안 보임) — 물을 수 있는지만 싣고 손님 숫자는 읽지 않는다.
  if (!canSeeYura(session.capabilities, enabled)) return chat ? { ...YURA_HIDDEN_SNAPSHOT, chat } : YURA_HIDDEN_SNAPSHOT;
  const manage = canManageYura(session.capabilities);
  try {
    const db = await getSessionSupabaseClient(session);
    const now = new Date();
    const [awaiting, edges] = await Promise.all([countAwaitingOrNull(db, organizationId, now), readWaitingEdges(db, organizationId, now)]);
    return { visible: true, chat, manage, awaiting, longWait: edges?.longWait ?? null, latestWaitingAt: edges?.latestWaitingAt ?? null };
  } catch {
    return { visible: true, chat, manage, awaiting: null, longWait: null, latestWaitingAt: null };
  }
}
