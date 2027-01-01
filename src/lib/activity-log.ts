import "server-only";

import { isIP } from "node:net";

import { headers } from "next/headers";
import { after } from "next/server";

import type { ActivityFeature, ActivitySystemSource } from "@/config/activity-log-features";
import type { ActivityChange, ActivityResult } from "@/lib/activity-log-model";
import { currentYuraAction } from "@/lib/ai-yura/actions/action-context";
import { APP_CLIENT_HEADER, formatAppClientHeader, parseAppClientHeader } from "@/lib/app-api/contract/headers";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database, Json } from "@/types/database";

/**
 * 활동 로그 쓰기 — 직원 행동(`logActivity`) · 시스템 행동(`logSystemActivity` · `logSystemActivities`).
 *
 * - **절대 던지지 않는다.** 기록 실패가 본 작업(가격 바꾸기 · 답장 보내기 · 웹훅 처리)을 막으면 안 된다 — 실패는 경고 로그만.
 * - 보관 등급 · 만료 · 민감 키 · 시각은 DB 트리거(`audit_logs_fill_defaults`, 202612070101)가 정한다. 여기서는 보내지 않는다.
 * - 직원 행동은 요청 헤더에서 IP · 기기(User-Agent)를 같이 남긴다(보기는 대표 · 개발자만).
 * - 쓰기는 service_role 의 넣기만 — 고치기 · 지우기는 DB 가 막는다.
 * - 유라 확인 카드로 도는 중이면(`currentYuraAction`) 그 회사 · 그 사람의 줄에 via · via_ref 가 붙는다(시스템 줄 · 다른 회사 줄에는 안 붙는다 — `after` 의 공용 작업이 섞인다). 그 밖에는 두 칸을 아예 보내지 않는다.
 * 설계: docs/product/57-activity-log.md §5.
 */

type AuditInsert = Database["public"]["Tables"]["audit_logs"]["Insert"];

export type ActivitySummary = { key: string; params?: Record<string, string | number> };

export type ActivityEntryBase = {
  organizationId: string;
  feature: ActivityFeature;
  /** 행동 키(예: `price.change`). 화면 이름은 `dictionary.activityLog.actions[action]`. */
  action: string;
  targetType?: string | null;
  /** uuid 대상만. uuid 가 아니면 `metadata.target_ref` 로 옮긴다. */
  targetId?: string | null;
  /** 대상 이름(방 · 손님 · 직원 등) — 찾기 · 표시용. 건물 이름은 원래 이름(정규 이름) 그대로 넣고 화면이 번역한다. */
  targetLabel?: string | null;
  changes?: readonly ActivityChange[];
  summary?: ActivitySummary | null;
  result?: ActivityResult;
  errorCode?: string | null;
  /** 1분을 넘어도 한 묶음으로 보일 줄의 같은 키(예: 가격 작업 id). */
  groupKey?: string | null;
  metadata?: Record<string, Json>;
};

export type UserActivityEntry = ActivityEntryBase & {
  actorUserId: string;
  /** 넣지 않으면 DB 가 profiles.name 으로 채운다. */
  actorName?: string | null;
  /** IP · 기기를 남길지(기본 true). 요청 밖(after · 크론)에서는 어차피 비어 있다. */
  captureRequest?: boolean;
  /** 이미 읽어 둔 요청 정보(`logActivityAfterResponse` 가 응답 전에 읽어 넘긴다). 있으면 헤더를 다시 읽지 않는다. */
  request?: { ip: string | null; userAgent: string | null };
};

export type SystemActivityEntry = ActivityEntryBase & { source: ActivitySystemSource };

const MAX_CHANGES = 500;
const MAX_LABEL = 300;
const MAX_UA = 512;
const INSERT_CONCURRENCY = 8;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function clip(value: string | null | undefined, max: number): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

/** 순수 — 넣을 한 줄을 만든다(테스트 대상). */
export function buildActivityInsert(
  entry: ActivityEntryBase,
  actor: { kind: "user"; userId: string; name: string | null } | { kind: "system"; source: ActivitySystemSource },
  request: { ip: string | null; userAgent: string | null } = { ip: null, userAgent: null },
): AuditInsert {
  const metadata: Record<string, Json> = { ...(entry.metadata ?? {}) };
  let targetId: string | null = null;
  if (entry.targetId) {
    if (UUID_RE.test(entry.targetId)) targetId = entry.targetId;
    else metadata.target_ref = entry.targetId;
  }
  const changes = (entry.changes ?? []).slice(0, MAX_CHANGES);
  if ((entry.changes?.length ?? 0) > MAX_CHANGES) metadata.changes_truncated = entry.changes!.length;
  return {
    organization_id: entry.organizationId,
    actor_kind: actor.kind,
    actor_user_id: actor.kind === "user" ? actor.userId : null,
    actor_name: actor.kind === "user" ? clip(actor.name, MAX_LABEL) : null,
    system_source: actor.kind === "system" ? actor.source : null,
    feature: entry.feature,
    action: entry.action,
    target_type: entry.targetType ?? null,
    target_id: targetId,
    target_label: clip(entry.targetLabel, MAX_LABEL),
    changes: changes as unknown as Json,
    summary: (entry.summary ?? null) as unknown as Json,
    result: entry.result ?? "succeeded",
    error_code: clip(entry.errorCode, 120),
    group_key: clip(entry.groupKey, 200),
    metadata,
    // inet 칸 — 진짜 IP 만(node:net). 아니면 IP 만 버리고 줄은 남긴다(모양만 비슷한 값이 넣기를 통째로 실패시키지 않게).
    ip: request.ip && isIP(request.ip) !== 0 ? request.ip : null,
    user_agent: clip(request.userAgent, MAX_UA),
  };
}

/**
 * 기기 칸에 남길 글 — 앱이 보낸 `X-Foldy-Client`(`ios/1.2.3` 모양만, 그 밖은 버림)를 User-Agent 앞에 붙인다.
 * 칸을 늘리지 않고 한 칸에 같이 남긴다(planning/23a §5). 순수 — 테스트 대상.
 */
export function describeRequestDevice(userAgent: string | null, clientHeader: string | null): string | null {
  const client = parseAppClientHeader(clientHeader);
  if (!client) return userAgent;
  const label = `[Foldy ${formatAppClientHeader(client)}]`;
  const ua = userAgent?.trim();
  return ua ? `${label} ${ua}` : label;
}

async function readRequestMeta(): Promise<{ ip: string | null; userAgent: string | null }> {
  try {
    const h = await headers();
    const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
    return {
      ip: forwarded || h.get("x-real-ip")?.trim() || null,
      userAgent: describeRequestDevice(h.get("user-agent"), h.get(APP_CLIENT_HEADER)),
    };
  } catch {
    return { ip: null, userAgent: null };
  }
}

/** 유라 확인 카드로 도는 중이면 그 표시(문서 51c §6-3). 아니면 빈 객체 — 칸이 아직 없는 DB 에서도 보통 기록은 저장된다. */
function yuraColumns(row: AuditInsert): Partial<AuditInsert> {
  const scope = currentYuraAction();
  if (!scope || row.actor_kind !== "user" || row.organization_id !== scope.organizationId || row.actor_user_id !== scope.userId) return {};
  return { metadata: { ...(row.metadata as Record<string, Json>), yura_card: scope.card as unknown as Json }, via: scope.via, via_ref: scope.ref };
}

async function insertRows(rows: AuditInsert[], label: string): Promise<boolean> {
  if (rows.length === 0) return true;
  try {
    // 줄마다 organization_id 를 키로 적은 리터럴로 넣는다(0-F 조직 조건 가드 · lint 규칙). 회사 없는 줄은 버린다(DB 트리거도 거절).
    // 일괄 삭제 · 크론은 수백 줄일 수 있다 — 동시에 보내는 요청은 INSERT_CONCURRENCY 개까지만(연결 · 요청 한도에 몰리지 않게).
    const client = getSupabaseServiceClient();
    const results: boolean[] = [];
    for (let start = 0; start < rows.length; start += INSERT_CONCURRENCY) {
      const chunk = await Promise.all(
        rows.slice(start, start + INSERT_CONCURRENCY).map(async (row) => {
          const organizationId = row.organization_id;
          if (!organizationId) {
            console.warn(`[activity-log] ${label} dropped: no organization`);
            return false;
          }
          const { error } = await client.from("audit_logs").insert({ ...row, ...yuraColumns(row), organization_id: organizationId });
          if (error) {
            console.warn(`[activity-log] ${label} insert failed:`, error.message);
            return false;
          }
          return true;
        }),
      );
      results.push(...chunk);
    }
    const failed = results.filter((ok) => !ok).length;
    if (failed > 0 && rows.length > 1) console.warn(`[activity-log] ${label} ${failed}/${rows.length} rows not written`);
    return failed === 0;
  } catch (error) {
    console.warn(`[activity-log] ${label} insert threw:`, error instanceof Error ? error.message : error);
    return false;
  }
}

/** 직원 행동 한 줄. 실패해도 던지지 않고 false. */
export async function logActivity(entry: UserActivityEntry): Promise<boolean> {
  try {
    const request =
      entry.captureRequest === false ? { ip: null, userAgent: null } : (entry.request ?? (await readRequestMeta()));
    const row = buildActivityInsert(entry, { kind: "user", userId: entry.actorUserId, name: entry.actorName ?? null }, request);
    return insertRows([row], entry.action);
  } catch (error) {
    console.warn("[activity-log] logActivity failed:", error instanceof Error ? error.message : error);
    return false;
  }
}

/**
 * 응답을 기다리게 하지 않는 직원 기록 — 헤더(IP · 기기)는 **지금** 읽고, 넣기는 응답 뒤(`after`)로 미룬다.
 * `after` 를 쓸 수 없는 자리(요청 밖)면 기다리지 않고 바로 흘려 보낸다. 던지지 않는다.
 */
export async function logActivityAfterResponse(entry: UserActivityEntry): Promise<void> {
  try {
    const request = entry.captureRequest === false ? { ip: null, userAgent: null } : await readRequestMeta();
    const run = () => logActivity({ ...entry, request }).then(() => undefined);
    try {
      after(run);
    } catch {
      void run();
    }
  } catch (error) {
    console.warn("[activity-log] logActivityAfterResponse failed:", error instanceof Error ? error.message : error);
  }
}

/** 시스템 행동 한 줄(Beds24 · 자동 안내 · 크론). */
export async function logSystemActivity(entry: SystemActivityEntry): Promise<boolean> {
  return logSystemActivities([entry]);
}

/** 시스템 행동 여러 줄을 한 번에(웹훅 한 배달 · 자동 안내 한 번 돌기). */
export async function logSystemActivities(entries: readonly SystemActivityEntry[]): Promise<boolean> {
  try {
    const rows = entries.map((entry) => buildActivityInsert(entry, { kind: "system", source: entry.source }));
    return insertRows(rows, `system:${entries[0]?.action ?? "none"}`);
  } catch (error) {
    console.warn("[activity-log] logSystemActivities failed:", error instanceof Error ? error.message : error);
    return false;
  }
}
