"use server";

// 「유라에게 묻기」 Y6-0 — 확인 카드의 버튼 · 회사 스위치가 부르는 서버 액션(/mobile · /admin 공용). 설계: docs/product/51c-yura-actions-plan.md §3 · §6
//
// 화면이 알아 둘 것
// - 카드 액션: { ok: true, data: { card, … } } | { ok: false, error, card?, next?, why? }. card 가 오면 화면의 카드를 그것으로 바꾼다.
//   ok: true 는 「일이 됐다」가 아니라 「누르기를 처리했다」 — 됐는지는 card.status(executed · partial · failed · unknown …)를 본다.
//   ok: false 는 이 답에서 아무것도 실행되지 않았다는 뜻이다. 까닭은 run-action.ts 의 YuraActionError.
// - 화면은 제안 번호만 보낸다. 높음은 reviewYuraCardAction 이 준 reviewToken 을 같이 보낸다. 회사 · 사람 · 입력값은 실어 보내도 읽지 않는다.
// - error "changed" 의 next = 지금 값으로 만든 새 카드(같은 답 아래). recheck 의 closedCardId = 그 때문에 닫힌, 기다리던 다른 카드.
// - 세션 없음 · 운영자 지원 보기는 forbidden. redirect 하지 않는다.
// - 회사 스위치는 guest_messages.manage 만 저장한다. 여러 묶음을 한 줄로 고르는 화면이면 keys 에 같이 넣는다 — 묶음마다 할 수 있는 단계까지만 저장된다.

import { logActivityAfterResponse } from "@/lib/activity-log";
import type { YuraCardView } from "@/lib/ai-yura/actions/proposal-model";
import { yuraProposalStore } from "@/lib/ai-yura/actions/proposal-store";
import {
  cancelYuraAction,
  recheckYuraAction,
  reviewYuraAction,
  runYuraAction,
  undoYuraAction,
  type YuraActionDeps,
  type YuraActionResult,
} from "@/lib/ai-yura/actions/run-action";
import { checkYuraChatGate } from "@/lib/ai-yura/chat/chat-gate";
import type { YuraResult } from "@/lib/ai-yura/chat/chat-model";
import { resolveYuraChatAccess, type YuraChatAccess } from "@/lib/ai-yura/chat/chat-server";
import { yuraToolLoaders } from "@/lib/ai-yura/chat/chat-tool-loaders";
import { isYuraBundleLevel, planYuraLevelSave, resolveYuraBundleLevels, yuraBundleChoice, yuraSelectableLevels, type YuraBundleChoice } from "@/lib/ai-yura/tools/bundle-levels";
import { YURA_BUNDLES_WITHOUT_ROW } from "@/lib/ai-yura/tools/bundle-rows";
import { yuraBundleFeatureOn } from "@/lib/ai-yura/tools/bundle-select";
import { loadYuraBundleSettings, saveYuraBundleSettings } from "@/lib/ai-yura/tools/bundle-settings";
import { YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import type { YuraBundleLevel } from "@/lib/ai-yura/tools/types";
import { canManageYura } from "@/lib/ai-yura/yura-access";
import { readOrgLocale } from "@/lib/org-locale";
import type { AppSession } from "@/lib/session";
import { zonedToday } from "@/lib/zoned-date";

const FORBIDDEN = { error: "forbidden", ok: false } as const;
const INVALID = { error: "invalid", ok: false } as const;
const FAILED = { error: "failed", ok: false } as const;

/** 서버 액션 인자는 화면이 보낸 아무 값일 수 있다. */
const fields = (input: unknown): Record<string, unknown> =>
  typeof input === "object" && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : {};

function depsOf({ db, owner }: YuraChatAccess, session: AppSession): YuraActionDeps {
  return {
    bundles: YURA_BUNDLES,
    // 누르는 데는 모델 비용이 들지 않는다 — 월 한도를 다 썼다고 이미 뜬 카드를 막지 않는다. 동의 · 멈춤은 막는다.
    gate: () => checkYuraChatGate(db.service, owner.organizationId, new Date(), { skipCap: true }),
    levels: () => loadYuraBundleSettings(db.service, owner.organizationId),
    loaders: yuraToolLoaders,
    now: () => new Date(),
    session,
    store: yuraProposalStore(db.service, owner),
    today: async () => zonedToday((await readOrgLocale(db.service, owner.organizationId)).timezone, new Date()),
  };
}

/** 누를 때마다 세션을 새로 읽는다. 카드를 잡기 전의 읽기 오류는 모두 failed(아무것도 실행되지 않음). */
async function withCard<T>(run: (deps: YuraActionDeps) => Promise<YuraActionResult<T>>): Promise<YuraActionResult<T>> {
  const resolved = await resolveYuraChatAccess();
  if (resolved.status !== "ok") return FORBIDDEN;
  try {
    return await run(depsOf(resolved.access, resolved.session));
  } catch (error) {
    console.error("[yura-action] threw", error instanceof Error ? error.message : "unknown");
    return FAILED;
  }
}

/** 카드의 버튼(만들기 · 바꾸기 · 보내기). */
export async function runYuraCardAction(input: { id: string; reviewToken?: string }): Promise<YuraActionResult> {
  const { id, reviewToken } = fields(input);
  return withCard((deps) => runYuraAction(deps, { id, reviewToken }));
}

export async function cancelYuraCardAction(input: { id: string }): Promise<YuraActionResult> {
  const { id } = fields(input);
  return withCard((deps) => cancelYuraAction(deps, { id }));
}

export async function undoYuraCardAction(input: { id: string }): Promise<YuraActionResult> {
  const { id } = fields(input);
  return withCard((deps) => undoYuraAction(deps, { id }));
}

/** 「다시 확인하기」 — 지금 값으로 새 카드만 만든다. text = 시간이 지나기 전에 고쳐 둔 글(높음). */
export async function recheckYuraCardAction(input: { id: string; text?: string }): Promise<YuraActionResult<{ card: YuraCardView; closedCardId: string | null }>> {
  const { id, text } = fields(input);
  return withCard((deps) => recheckYuraAction(deps, { id, text }));
}

/** 높음의 첫 단계 「받는 사람 확인」 — 고친 글을 저장하고 둘째 단계에 쓸 표시를 준다. */
export async function reviewYuraCardAction(input: { id: string; text?: string }): Promise<YuraActionResult<{ card: YuraCardView; reviewToken: string }>> {
  const { id, text } = fields(input);
  return withCard((deps) => reviewYuraAction(deps, { id, text }));
}

type BundleLevels = { canManage: boolean; bundles: YuraBundleChoice[] };

/** 설정에 나오는 묶음 — 줄이 없는 묶음(핵심 · 내 하루)과 회사에 꺼진 기능은 빠진다. */
const settableBundles = (session: AppSession) => YURA_BUNDLES.filter((bundle) => !Object.hasOwn(YURA_BUNDLES_WITHOUT_ROW, bundle.key) && yuraBundleFeatureOn(session, bundle));

export async function getYuraBundleLevelsAction(): Promise<YuraResult<BundleLevels>> {
  const resolved = await resolveYuraChatAccess();
  if (resolved.status !== "ok") return FORBIDDEN;
  const { capabilities, db, owner } = resolved.access;
  const read = await loadYuraBundleSettings(db.service, owner.organizationId);
  if (!read.ok) return FAILED;
  const levels = resolveYuraBundleLevels(YURA_BUNDLES, read);
  return { data: { bundles: settableBundles(resolved.session).map((bundle) => yuraBundleChoice(bundle, levels.get(bundle.key) ?? "off")), canManage: canManageYura(capabilities) }, ok: true };
}

/** 묶음의 단계 저장. 고른 묶음 가운데 그 단계를 할 수 있는 것이 하나도 없으면 invalid. */
export async function setYuraBundleLevelAction(input: { keys: string[]; level: YuraBundleLevel }): Promise<YuraResult<BundleLevels>> {
  const resolved = await resolveYuraChatAccess();
  if (resolved.status !== "ok" || !canManageYura(resolved.access.capabilities)) return FORBIDDEN;
  const { actorName, db, owner } = resolved.access;
  const { keys, level } = fields(input);
  if (!Array.isArray(keys) || keys.length === 0 || !isYuraBundleLevel(level)) return INVALID;
  const known = settableBundles(resolved.session);
  const chosen = known.filter((bundle) => keys.includes(bundle.key));
  if (chosen.length !== new Set(keys).size || !chosen.some((bundle) => yuraSelectableLevels(bundle).includes(level))) return INVALID;

  const read = await loadYuraBundleSettings(db.service, owner.organizationId);
  if (!read.ok) return FAILED;
  const levels = resolveYuraBundleLevels(YURA_BUNDLES, read);
  // 화면에 보이는 값을 다시 골라도 여기서 저장된 값과 견준다 — 그사이 다른 사람이 바꿨으면 고른 값으로 되돌아온다.
  const { changes, saves } = planYuraLevelSave({ bundles: YURA_BUNDLES, chosen, level, stored: read.levels, visible: known });
  if (saves.length > 0 && !(await saveYuraBundleSettings(db.service, owner, saves))) return FAILED;
  if (changes.length > 0) {
    for (const item of changes) levels.set(item.key, item.after);
    await logActivityAfterResponse({
      action: "guest_ai.yura_bundle_level",
      actorName,
      actorUserId: owner.userId,
      changes: changes.map(({ after, before, key }) => ({ after, before, field: "yura_level", subject: key })),
      feature: "guest_messages",
      organizationId: owner.organizationId,
      targetId: owner.organizationId,
      targetType: "ai_org_settings",
    });
  }
  return { data: { bundles: known.map((bundle) => yuraBundleChoice(bundle, levels.get(bundle.key) ?? "off")), canManage: true }, ok: true };
}
