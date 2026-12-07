import { NextResponse, type NextRequest } from "next/server";
import { ingestJobApplication, resolveRecruitTargetResult } from "@/lib/recruit/ingest";
import type { RecruitSource } from "@/lib/recruit/payload";
import { requestMatchesSecret } from "@/lib/api-secret";
import { takeRateLimit } from "@/lib/auth-attempt-limit";
import { clientIpFromHeaders } from "@/lib/client-ip";

/**
 * 채용 지원서 수신 엔드포인트 (2026-09-09).
 *
 * 보내는 쪽은 채용 사이트의 Cloud Function 이다(예정 — 지금 실제로 들어오는 길은 끌어오기 `/api/recruit/sync`).
 * 받는 회사는 회사 설정(`organization_settings.recruit_*`)으로 정한다 — 문서 30 「회사 연결」.
 *
 * **브라우저에서 부르지 않는다.** 공유 시크릿이 번들에 노출되기 때문이다. 반드시 함수(서버)에서만
 * 호출한다.
 *
 * 계약:
 *   POST /api/recruit/applications
 *   Header: x-recruit-webhook-secret: <RECRUIT_WEBHOOK_SECRET>
 *   Body:   { source?: "applications" | "applicants",
 *             docId: string,
 *             document: { ...Firestore 문서 그대로 } }
 *           또는 여러 건: { items: [{ docId, document, source? }, ...] }
 *
 * 도메인 계약: docs/product/30-recruit-workflow.md
 */

export const dynamic = "force-dynamic";

const SOURCES: readonly RecruitSource[] = ["applications", "applicants"];

/** 한 번에 받는 최대 건수(2026-12-03 채용 점검). 넘으면 나눠 보내게 400 — 한 요청이 함수 시간을 다 쓰지 않게. */
export const RECRUIT_MAX_ITEMS = 50;

// 시크릿 비교는 공용 헬퍼(api-secret)가 상수 시간 · 길이 무관으로 한다 — 앞글자부터 다르면 즉시 반환하는
// `===` 는 응답 시간으로 정답 접두사를 흘린다(공개 URL 이라 시도 횟수 제한 없음).

type Item = { source: RecruitSource; docId: string; document: Record<string, unknown> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readItem(raw: unknown, fallbackSource: RecruitSource): Item | null {
  if (!isRecord(raw)) return null;
  const docId = typeof raw.docId === "string" ? raw.docId.trim() : "";
  const document = isRecord(raw.document) ? raw.document : null;
  if (!docId || !document) return null;
  const source =
    typeof raw.source === "string" && (SOURCES as readonly string[]).includes(raw.source)
      ? (raw.source as RecruitSource)
      : fallbackSource;
  return { source, docId, document };
}

export async function POST(request: NextRequest) {
  const requiredSecret = process.env.RECRUIT_WEBHOOK_SECRET?.trim();
  // 시크릿이 설정되지 않았으면 **열어 두지 않고 막는다.** Beds24 웹훅은 설정 전 배포를 견디려고
  // 미설정 시 통과시키지만, 이쪽은 개인정보가 들어오는 입구라 기본값이 거부여야 한다.
  if (!requiredSecret) {
    console.error("[recruit/webhook] RECRUIT_WEBHOOK_SECRET is not set — rejecting delivery");
    return NextResponse.json({ ok: false, error: "not_configured" }, { status: 503 });
  }
  // 시크릿 맞혀 보기 막기(2026-12-02): 시크릿을 먼저 본다 — 맞으면 절대 막지 않는다(정상 전송 · 백필 묶음).
  // 틀리면 그 IP 의 「틀림」을 한 번에 세고 · 판정한다(보기만 하는 단계 없음). 1시간 10번을 넘으면 429.
  // IP 는 바꿀 수 있어 소음 · 로그만 줄인다 — 실제 방어는 시크릿 길이(32바이트↑, 07-environment-setup).
  if (!requestMatchesSecret(request, [requiredSecret], { headers: ["x-recruit-webhook-secret"] })) {
    const ip = clientIpFromHeaders(request.headers);
    const limited = ip ? await takeRateLimit("recruit", { ip }) : { allowed: true as const };
    if (!limited.allowed) {
      return NextResponse.json(
        { ok: false, error: "too_many_attempts" },
        { status: 429, headers: { "Retry-After": String(limited.retryAfterSeconds) } },
      );
    }
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  if (!isRecord(body)) {
    return NextResponse.json({ ok: false, error: "invalid_body" }, { status: 400 });
  }

  const fallbackSource =
    typeof body.source === "string" && (SOURCES as readonly string[]).includes(body.source)
      ? (body.source as RecruitSource)
      : "applications";

  const rawItems = Array.isArray(body.items) ? body.items : [body];
  if (rawItems.length > RECRUIT_MAX_ITEMS) {
    return NextResponse.json({ ok: false, error: "too_many_items", max: RECRUIT_MAX_ITEMS }, { status: 400 });
  }
  const items = rawItems.map((raw) => readItem(raw, fallbackSource)).filter((v): v is Item => v !== null);

  if (items.length === 0) {
    return NextResponse.json({ ok: false, error: "no_items" }, { status: 400 });
  }

  const resolved = await resolveRecruitTargetResult();
  if (!resolved.ok) {
    // 스위치를 못 읽은 것은 잠깐의 오류 — 「연결 안 됨」과 구분해 돌려준다(둘 다 503 · 보내는 쪽이 다시 보낸다).
    const error = resolved.reason === "feature_check_failed" ? "feature_check_failed" : "not_connected";
    return NextResponse.json({ ok: false, error }, { status: 503 });
  }
  const target = resolved.target;

  let created = 0;
  let updated = 0;
  // 지워진 지원서는 되살리지 않는다. 재전송이 와도 마찬가지다.
  let skippedDeleted = 0;
  const failed: { docId: string; error: string }[] = [];

  for (const item of items) {
    const result = await ingestJobApplication({
      source: item.source,
      externalId: item.docId,
      document: item.document,
      target,
    });
    if (result.ok) {
      if ("skipped" in result) skippedDeleted += 1;
      else if (result.created) created += 1;
      else updated += 1;
    } else {
      failed.push({ docId: item.docId, error: result.error });
    }
  }

  // 일부만 실패해도 200 으로 답한다 — 성공한 건까지 재전송되면 무의미한 중복 처리가 생긴다.
  // 실패 목록은 응답에 담아 보내는 쪽 로그에 남게 한다.
  if (failed.length > 0) {
    console.error("[recruit/webhook] some items failed:", failed);
  }
  return NextResponse.json(
    { ok: failed.length === 0, created, updated, skippedDeleted, failed },
    { status: 200 },
  );
}
