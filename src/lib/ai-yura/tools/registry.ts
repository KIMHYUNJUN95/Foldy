import { YURA_ACTIVITY_LOG_BUNDLE } from "./activity-log-bundle";
import { YURA_BUILDING_GUIDE_BUNDLE } from "./building-guide-bundle";
import { YURA_CHECKIN_BUNDLE, YURA_CHECKIN_CALLS_BUNDLE } from "./checkin-bundle";
import { YURA_CHAT_LIMITS, type YuraEvidenceRef } from "../chat/chat-model";
import { YURA_ATTENDANCE_ADMIN_BUNDLE, YURA_ATTENDANCE_ROSTER_BUNDLE, YURA_LEAVE_TRANSPORT_ADMIN_BUNDLE } from "./attendance-admin-bundle";
import { YURA_CLEANING_ASSIGN_BUNDLE, YURA_CLEANING_BUNDLE, YURA_LINEN_BUNDLE } from "./cleaning-bundle";
import { YURA_CORE_BUNDLE } from "./core-bundle";
import { YURA_GUEST_MESSAGES_BUNDLE, YURA_HANDOFFS_BUNDLE } from "./guest-messages-bundle";
import { YURA_KNOWLEDGE_ADMIN_BUNDLE, YURA_KNOWLEDGE_BUNDLE, YURA_REPLY_AI_BUNDLE } from "./knowledge-bundle";
import { YURA_MY_DAY_BUNDLE } from "./my-day-bundle";
import { YURA_MY_WORK_BUNDLE } from "./my-work-bundle";
import { YURA_NEWS_BUNDLE } from "./news-bundle";
import { YURA_AI_SETTINGS_BUNDLE, YURA_AUTO_REPLY_BUNDLE, YURA_AUTOMATION_BUNDLE, YURA_INTEGRATIONS_BUNDLE } from "./connections-bundle";
import { YURA_MY_PAY_BUNDLE, YURA_PAY_ALLOWANCES_BUNDLE, YURA_PAYROLL_BUNDLE } from "./payroll-bundle";
import { YURA_ANNOUNCEMENT_READS_BUNDLE, YURA_PEOPLE_BUNDLE, YURA_RECRUIT_BUNDLE, YURA_STAFF_DOCUMENTS_BUNDLE } from "./people-admin-bundle";
import { YURA_SUGGESTIONS_BUNDLE } from "./suggestions-bundle";
import { YURA_TASKS_BUNDLE, YURA_WORK_REPORT_BUNDLE } from "./tasks-bundle";
import { YURA_COMPLAINTS_BUNDLE, YURA_LOST_FOUND_BUNDLE, YURA_MAINTENANCE_BUNDLE, YURA_ORDERS_BUNDLE } from "./requests-bundle";
import { YURA_SALES_CALENDAR_BUNDLE } from "./sales-calendar-bundle";
import { YURA_SALES_REPORTS_BUNDLE } from "./sales-reports-bundle";
import type { YuraBundle, YuraTool, YuraToolContext, YuraToolDefinition, YuraToolLoaders, YuraToolResult } from "./types";

/**
 * 유라 묶음 등록부(Y5-0) — 문서 51c §2-2.
 *
 * - **순서가 계약이다.** 핵심 묶음이 맨 앞, 그 뒤는 여기 적힌 순서 그대로 모델에 실린다(더하기만 — 끼워 넣거나 순서를 바꾸면 캐시가 깨진다).
 *   새 묶음은 **맨 뒤에** 더한다.
 * - 쓰는 도구(위험 `low` 이상)는 확인 카드(Y6)가 생기기 전까지 실행되지 않는다 — `runYuraTool` 이 막는다.
 */
export const YURA_CORE_BUNDLE_KEY = "core";

export const YURA_BUNDLES: readonly YuraBundle[] = [
  YURA_CORE_BUNDLE,
  YURA_SALES_CALENDAR_BUNDLE,
  YURA_SALES_REPORTS_BUNDLE,
  YURA_CLEANING_BUNDLE,
  YURA_CLEANING_ASSIGN_BUNDLE,
  YURA_LINEN_BUNDLE,
  YURA_GUEST_MESSAGES_BUNDLE,
  YURA_HANDOFFS_BUNDLE,
  YURA_KNOWLEDGE_BUNDLE,
  YURA_KNOWLEDGE_ADMIN_BUNDLE,
  YURA_REPLY_AI_BUNDLE,
  YURA_MAINTENANCE_BUNDLE,
  YURA_LOST_FOUND_BUNDLE,
  YURA_ORDERS_BUNDLE,
  YURA_COMPLAINTS_BUNDLE,
  YURA_MY_WORK_BUNDLE,
  YURA_NEWS_BUNDLE,
  YURA_TASKS_BUNDLE,
  YURA_WORK_REPORT_BUNDLE,
  YURA_SUGGESTIONS_BUNDLE,
  YURA_MY_DAY_BUNDLE,
  YURA_ATTENDANCE_ROSTER_BUNDLE,
  YURA_ATTENDANCE_ADMIN_BUNDLE,
  YURA_LEAVE_TRANSPORT_ADMIN_BUNDLE,
  YURA_PEOPLE_BUNDLE,
  YURA_STAFF_DOCUMENTS_BUNDLE,
  YURA_RECRUIT_BUNDLE,
  YURA_ANNOUNCEMENT_READS_BUNDLE,
  YURA_MY_PAY_BUNDLE,
  YURA_PAYROLL_BUNDLE,
  YURA_PAY_ALLOWANCES_BUNDLE,
  YURA_INTEGRATIONS_BUNDLE,
  YURA_AUTOMATION_BUNDLE,
  YURA_AI_SETTINGS_BUNDLE,
  YURA_AUTO_REPLY_BUNDLE,
  YURA_BUILDING_GUIDE_BUNDLE,
  YURA_ACTIVITY_LOG_BUNDLE,
  YURA_CHECKIN_BUNDLE,
  YURA_CHECKIN_CALLS_BUNDLE,
];

/** 모델에게 보내는 모양(이름 · 설명 · 입력)만 남긴다 — 판정용 칸 · 실행 함수는 나가지 않는다. */
export function yuraToolDefinitions(tools: readonly YuraTool[]): YuraToolDefinition[] {
  return tools.map((tool) => ({ description: tool.description, input_schema: tool.input_schema, name: tool.name }));
}

const CORE_TOOLS = YURA_CORE_BUNDLE.tools;

/** 핵심 묶음의 도구 설명 — 묶음을 하나도 더 싣지 않은 질문이 보내는 목록. */
export const YURA_TOOL_DEFINITIONS: readonly YuraToolDefinition[] = yuraToolDefinitions(CORE_TOOLS);

const refuse = (error: Extract<YuraToolResult, { ok: false }>["error"]): YuraToolResult => ({ error, ok: false });

/**
 * 근거 이름을 저장 검사(`normalizeYuraEvidence` — UTF-16 길이)에 맞춘다. 넘거나 비면 답 전체가 저장되지 않는다.
 * 묶음은 글자 수로 자르므로(그림 문자 = 2칸 이상) 여기 한 곳에서 다시 본다. 보이는 글자 단위로 잘라 그림 문자를 쪼개지 않는다.
 */
function fitEvidence(item: YuraEvidenceRef): YuraEvidenceRef {
  const { label, ...rest } = item;
  if (label === undefined || (label.length > 0 && label.length <= YURA_CHAT_LIMITS.contextFieldMax)) return item;
  let fitted = "";
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(label)) {
    if (fitted.length + segment.length > YURA_CHAT_LIMITS.contextFieldMax) break;
    fitted += segment;
  }
  return fitted ? { ...rest, label: fitted } : rest;
}

/**
 * 도구 한 번 실행. 던지지 않는다 — 실패는 `failed`(원인은 기록에 이름만, 내용은 남기지 않는다).
 * `tools` = 이번 질문에 실린 도구. 실리지 않은 도구는 이름을 알아도 부를 수 없다(`invalid_input`).
 */
export async function runYuraTool(
  name: string,
  input: unknown,
  ctx: YuraToolContext,
  loaders: YuraToolLoaders,
  tools: readonly YuraTool[] = CORE_TOOLS,
): Promise<YuraToolResult> {
  const tool = tools.find((item) => item.name === name);
  if (!tool || !input || typeof input !== "object" || Array.isArray(input)) return refuse("invalid_input");
  // 쓰는 도구는 확인 카드(Y6)를 거쳐서만 실행된다 — 모델의 호출만으로는 아무것도 바뀌지 않는다.
  if (tool.risk !== "read") return refuse("invalid_input");
  try {
    const result = await tool.run(input as Record<string, unknown>, ctx, loaders);
    // 답 도중 회사를 바꿨으면 두 회사의 값이 섞였을 수 있다 — 버린다. 「없음」 도 다른 회사에서 찾은 결과일 수 있다.
    if ((result.ok || result.error === "not_found") && loaders.sameCompany && !(await loaders.sameCompany(ctx.session))) throw new Error("company_changed");
    return result.ok ? { ...result, evidence: result.evidence.map(fitEvidence) } : result;
  } catch (error) {
    console.error("[yura-chat] tool failed", name, error instanceof Error ? error.name : "unknown");
    return refuse("failed");
  }
}
