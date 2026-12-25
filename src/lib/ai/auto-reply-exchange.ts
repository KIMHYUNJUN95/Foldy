import "server-only";

/**
 * 한 번의 주고받음 읽기 — AI 가 답한 고객 글(이어 쓴 글 묶음)과 그 뒤 첫 사람 답. docs/product/51d-ai-auto-reply.md §5-1 · §5-9.
 * 답 만들기 · 비교 · 비교 보기가 같은 규칙으로 읽는다(화면에 보이는 두 답 = 실제로 비교한 두 답).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { assistTextOf } from "@/lib/guest-messages/ai-assist-model";
import { planMediaCopy } from "@/lib/guest-messages/message-media";

type Service = SupabaseClient<Database>;
type Turn = Pick<Database["public"]["Tables"]["ai_auto_replies"]["Row"], "conversation_id" | "guest_sent_at">;

export const GUEST_ASK = {
  /** 묶어 읽는 메시지 수 · 판정에 넣는 글 길이 — 이보다 길면 다 읽지 못한 것이라 자동으로 보내지 않는다. */
  lines: 30,
  textMax: 4_000,
  /** 함께 보는 앞 대화 — 최근 이만큼만(§5-10). */
  earlierMax: 8,
} as const;

/** 직원 답을 기다리는 시간. */
export const STAFF_REPLY_WINDOW_MS = 24 * 3_600_000;

/** 앞 대화 한 줄 — us 는 직원 · AI · 자동 안내. */
export type EarlierLine = { from: "guest" | "us"; at: string; body: string };

export type GuestAsk = {
  text: string | null;
  /** AI 가 다 읽지 못한 글 — 넘김 판정은 하되, 자동 발송 · 확인 후 발송으로는 가지 않는다(비교만). */
  blocked: "guest_text_long" | "guest_attachment" | null;
  /** 묶은 고객 글(오래된 것부터). */
  messages: Array<{ id: string; body: string }>;
  /** 답할 글보다 앞의 대화(오래된 것부터, 사진 주소 · 인용은 뺌). 답할 글이 무슨 이야기인지 알 때만 쓴다. */
  earlier: EarlierLine[];
  /** 답할 글 앞의 마지막 사람 답 시각 — 묻기 전부터 직원이 대화 중이었는지 볼 때 쓴다. */
  lastStaffAt: string | null;
};

/** 답할 글 — 마지막 직원 · AI 답(자동 안내 제외) 뒤로 고객이 이어 쓴 글을 한데 묶는다. 너무 길거나 사진이 붙었으면 `blocked`. */
export async function readGuestAsk(service: Service, organizationId: string, row: Turn): Promise<GuestAsk> {
  const { data, error } = await service
    .from("guest_messages")
    .select("id, direction, origin, body, sent_at, attachments")
    .eq("organization_id", organizationId)
    .eq("conversation_id", row.conversation_id)
    .in("direction", ["guest", "host"])
    .lte("sent_at", row.guest_sent_at)
    .order("sent_at", { ascending: false })
    .limit(GUEST_ASK.lines);
  if (error) throw new Error(`auto reply messages read failed: ${error.code ?? "unknown"}`);
  const rows = data ?? [];
  // 자동 안내는 질문에 대한 답이 아니다 — 그 앞의 질문까지 함께 읽는다.
  const lastHost = rows.findIndex((message) => message.direction !== "guest" && message.origin !== "auto_rule");
  const asked = (lastHost < 0 ? rows : rows.slice(0, lastHost)).filter((message) => message.direction === "guest");
  const messages = asked
    .map((message) => ({ id: message.id, body: message.body.trim() }))
    .filter((message) => message.body)
    .reverse();
  const full = messages.map((message) => message.body).join("\n");
  const cut = (lastHost < 0 && rows.length >= GUEST_ASK.lines) || full.length > GUEST_ASK.textMax;
  // 사진은 첨부 줄로도, 본문 속 주소로도 온다(사본이 붙기 전).
  const attached = asked.some((message) => (Array.isArray(message.attachments) && message.attachments.length > 0) || planMediaCopy(message.body, message.attachments).length > 0);
  // 답할 글에 들지 않은 줄 모두 — 고객이 이어 쓰는 사이에 나간 자동 안내도 앞 대화다.
  const earlier = rows
    .filter((message) => !asked.includes(message))
    .map((message): EarlierLine => ({ from: message.direction === "guest" ? "guest" : "us", at: message.sent_at, body: assistTextOf(message.body) }))
    .filter((line) => line.body)
    .slice(0, GUEST_ASK.earlierMax)
    .reverse();
  return { text: full.slice(-GUEST_ASK.textMax).trim() || null, blocked: cut ? "guest_text_long" : attached ? "guest_attachment" : null, messages, earlier, lastStaffAt: rows.find((message) => message.direction !== "guest" && isHumanReply(message.origin))?.sent_at ?? null };
}

/** 사람이 쓴 답 — 채널에서 직접 · 직원 · 초안을 보낸 것. 자동 안내와 AI 가 보낸 답은 아니다. */
const isHumanReply = (origin: string | null) => origin === null || origin === "staff" || origin === "ai_draft";

/** 그 고객 글 뒤 24시간 안의 첫 사람 답. 없으면 null. */
export async function readStaffReply(service: Service, organizationId: string, row: Turn): Promise<{ body: string; lang: string | null } | null> {
  const { data, error } = await service
    .from("guest_messages")
    .select("origin, body, body_lang, sent_at")
    .eq("organization_id", organizationId)
    .eq("conversation_id", row.conversation_id)
    .eq("direction", "host")
    .gt("sent_at", row.guest_sent_at)
    .lte("sent_at", new Date(Date.parse(row.guest_sent_at) + STAFF_REPLY_WINDOW_MS).toISOString())
    .order("sent_at", { ascending: true })
    .limit(20);
  if (error) throw new Error(`auto reply staff reply read failed: ${error.code ?? "unknown"}`);
  const staff = (data ?? []).find((message) => isHumanReply(message.origin) && message.body.trim());
  return staff ? { body: staff.body, lang: staff.body_lang ?? null } : null;
}
