import { after, NextResponse, type NextRequest } from "next/server";
import { hasAdminWebAccess } from "@/config/capabilities";
import { reserveYuraRun, settleAiRun } from "@/lib/ai/run-budget";
import {
  YURA_CHAT_RESERVE_MICRO_USD,
  answerYuraQuestion,
  type YuraAnswerError,
  type YuraAnswerEvent,
  type YuraAnswerResult,
} from "@/lib/ai-yura/chat/chat-answer";
import { checkYuraChatGate } from "@/lib/ai-yura/chat/chat-gate";
import { callYuraModel } from "@/lib/ai-yura/chat/chat-llm";
import { recallYuraMemories, refreshYuraMemoryFor } from "@/lib/ai-yura/chat/chat-memory";
import { resolveYuraChatAccess } from "@/lib/ai-yura/chat/chat-server";
import { appendYuraTurn, getYuraConversation } from "@/lib/ai-yura/chat/chat-store";
import { yuraToolLoaders } from "@/lib/ai-yura/chat/chat-tool-loaders";
import { loadYuraBundleSettings } from "@/lib/ai-yura/tools/bundle-settings";
import { readOrgLocale } from "@/lib/org-locale";
import { zonedToday } from "@/lib/zoned-date";

/**
 * 「유라에게 묻기」 답 만들기(Y2 — docs/product/51b-yura-chat-design.md §5).
 *
 * POST { question, surface: "admin" | "mobile", conversationId?, context? }
 * - 회사 · 사람은 **세션에서만** 온다(몸에 실어 보낸 값은 읽지 않는다). 운영자 지원 보기는 403.
 * - `surface` 도 그대로 믿지 않는다 — 대시보드에 들어갈 수 없는 사람이 "admin" 을 보내면 "mobile" 로 본다.
 * - 시작 전에 막히면 JSON `{ ok: false, error }` + 상태 코드. 시작한 뒤에는 `application/x-ndjson` 한 줄씩:
 *   `start` → `tool` · `delta` · `discard` … → 끝줄 `done`(저장된 글, 확인 카드가 떴으면 `card` · `closedCardId`) 또는 `error`.
 * - 연결이 끊기면 모델 호출을 멈추고 예약을 정산한다. 답을 끝까지 만들지 못하면 질문도 답도 저장하지 않는다.
 * - 시간: 요청이 들어온 때부터 `ANSWER_BUDGET_MS` 안에 답 만들기(지난 글 · 문 · 모델 · 도구)를 끝낸다. 남은 시간(`maxDuration` 까지)은
 *   저장 · 정산 · 끝줄 몫이다. 화면이 먼저 떠나도 정산이 끝까지 돌도록 `after()` 에 맡긴다.
 * - 기억(Y3 — 문서 §10): 회사 설정이 켜져 있으면 질문 앞에 내 지난 대화 메모를 찾아 지시문에 넣고, 답이 저장된 뒤 `after()` 에서
 *   그 대화의 요약 한 줄을 새로 만든다(답을 늦추지 않는다 · 남은 시간이 모자라면 다음 답 뒤로 미룬다).
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;
/** 답 만들기 마감 — 요청 시작부터. `maxDuration`(60초)까지 남는 15초가 저장 · 정산 · 끝줄 몫이다. */
const ANSWER_BUDGET_MS = 45_000;

const NO_STORE = { "Cache-Control": "private, no-store" } as const;
const STATUS: Record<YuraAnswerError, number> = {
  aborted: 499,
  ai_off: 409,
  cap_reached: 429,
  cap_zero: 409,
  consent_required: 409,
  failed: 500,
  forbidden: 403,
  invalid: 400,
  not_found: 404,
  timeout: 504,
  unavailable: 503,
  yura_daily_reached: 429,
  yura_guard_reached: 429,
};

const refuse = (error: YuraAnswerError | "unauthorized", status: number) => NextResponse.json({ error, ok: false }, { headers: NO_STORE, status });

export async function POST(request: NextRequest) {
  const requestStartedAt = Date.now();
  const resolved = await resolveYuraChatAccess();
  if (resolved.status === "unauthenticated") return refuse("unauthorized", 401);
  if (resolved.status === "forbidden") return refuse("forbidden", 403);
  const { access, session } = resolved;
  const { db, owner } = access;

  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return refuse("invalid", 400);
  const { conversationId, context, question, surface: claimedSurface } = body as Record<string, unknown>;
  // 화면이 보낸 값은 힌트일 뿐이다 — 대시보드 권한이 없는 사람은 대시보드 쪽 링크 · 문맥을 받지 않는다.
  const surface = claimedSurface === "admin" && !hasAdminWebAccess(session) ? "mobile" : claimedSurface;

  const now = new Date();
  let today: string;
  try {
    today = zonedToday((await readOrgLocale(db.service, owner.organizationId)).timezone, now);
  } catch {
    console.error("[yura-chat] company timezone read failed");
    return refuse("failed", 500);
  }

  // 연결이 끊기거나(요청 signal) 화면이 읽기를 그만두면(stream cancel) 모델 호출을 멈춘다.
  const abort = new AbortController();
  if (request.signal.aborted) abort.abort();
  request.signal.addEventListener("abort", () => abort.abort(), { once: true });

  const encoder = new TextEncoder();
  let sink: ReadableStreamDefaultController<Uint8Array> | null = null;
  const pending: unknown[] = [];
  const write = (line: unknown) => {
    if (!sink) {
      pending.push(line);
      return;
    }
    try {
      sink.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
    } catch {
      // 화면이 이미 닫았다 — 버린다.
    }
  };
  let markStarted = () => {};
  const started = new Promise<"stream">((resolve) => {
    markStarted = () => resolve("stream");
  });

  const answering: Promise<YuraAnswerResult> = answerYuraQuestion(
    {
      deadlineAt: requestStartedAt + ANSWER_BUDGET_MS,
      gate: () => checkYuraChatGate(db.service, owner.organizationId, now),
      // 회사 스위치(Y5-0) — 핵심 말고 다른 묶음이 등록돼 있을 때만 불린다. 못 읽으면 쓰기는 닫힌다.
      loadBundleLevels: () => loadYuraBundleSettings(db.service, owner.organizationId),
      loadHistory: async (id) => {
        const loaded = await getYuraConversation(db, owner, id, { limit: 20 });
        return loaded.ok ? { cards: loaded.data.cards, data: loaded.data.messages, ok: true } : loaded;
      },
      loaders: yuraToolLoaders,
      model: callYuraModel,
      // 내 지난 대화 메모만(회사 · 사람은 세션 값). 회사 설정 「유라 기억」이 켜져 있을 때만 불린다.
      recallMemories: ({ excludeConversationId, question: asked, signal }) => recallYuraMemories(db.service, owner, { excludeConversationId, question: asked, signal }),
      reserve: () =>
        reserveYuraRun(db.service, { kind: "yura_chat", now, organizationId: owner.organizationId, reserveMicroUsd: YURA_CHAT_RESERVE_MICRO_USD, userId: owner.userId }),
      saveTurn: (turn) => appendYuraTurn(db, owner, turn),
      session,
      settle: (runId, usage, extra) => settleAiRun(db.service, owner.organizationId, runId, usage, extra),
      signal: abort.signal,
      today,
    },
    { context, conversationId, question, surface },
    (event: YuraAnswerEvent) => {
      write(event);
      markStarted();
    },
  ).catch((): YuraAnswerResult => {
    console.error("[yura-chat] answer failed before reservation");
    return { error: "failed", ok: false };
  });

  // 시작 전에 끝났으면(입력 · 남의 대화 · 문 · 예약 거절) 흘려보낼 것이 없다 — 상태 코드로 답한다.
  const first = await Promise.race([started, answering]);
  if (first !== "stream" && !first.ok) return refuse(first.error, STATUS[first.error]);

  // 화면이 읽기를 그만두거나 응답이 먼저 닫혀도 정산까지 끝낸다. after 를 못 쓰는 곳이어도 답은 그대로 — 던지지 않는다.
  try {
    after(async () => {
      const result = await answering;
      if (!result.ok) return;
      // 기억(Y3) — 답이 저장된 뒤에만, 답 흐름 밖에서. 문(동의 · AI 멈춤 · 기억 설정)은 안에서 다시 본다. 실패해도 답에는 영향이 없다.
      try {
        await refreshYuraMemoryFor(db.service, owner, result.conversationId, { deadlineAt: requestStartedAt + maxDuration * 1000 });
      } catch {
        console.error("[yura-memory] refresh threw");
      }
    });
  } catch {
    console.error("[yura-chat] settle-after-response schedule failed");
  }

  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      abort.abort();
    },
    start(controller) {
      sink = controller;
      for (const line of pending.splice(0)) write(line);
      void answering.then((result) => {
        write(
          result.ok
            ? {
                assistantMessage: result.assistantMessage,
                ...(result.card ? { card: result.card, closedCardId: result.closedCardId } : {}),
                conversationId: result.conversationId,
                created: result.created,
                grounded: result.grounded,
                type: "done",
                userMessage: result.userMessage,
              }
            : { error: result.error, type: "error" },
        );
        try {
          controller.close();
        } catch {
          // 이미 닫혔다.
        }
      });
    },
  });
  return new Response(stream, { headers: { ...NO_STORE, "Content-Type": "application/x-ndjson; charset=utf-8", "X-Accel-Buffering": "no" } });
}
