// 유라 확인 카드 — 사람이 누른 뒤의 일(실행 · 취소 · 되돌리기 · 다시 확인하기 · 둘째 확인). 설계: docs/product/51c-yura-actions-plan.md §3
//
// - 실행에 쓰는 값은 저장된 입력값뿐이다. 화면은 제안 번호만 보낸다(고친 글은 예외 — 여기서 다시 검사한다).
// - 누르는 순간 전부 다시 본다: 주인 · 회사 → 상태 · 만료 → 회사 AI 문 → 회사 스위치 → 권한 → (중간 · 높음) 바꾸기 전 값.
//   여기서 막히면 카드는 기다리는 채로 남는다 — 풀리면 시간 안에 다시 누를 수 있다. 값이 바뀐 때만 새 카드로 바뀐다.
// - 그다음 한 문장으로 줄을 잡은(claim) 쪽만 원래 액션을 부른다. 던지거나 결과를 적지 못하면 「모름」 — 다시 실행하지 않는다.
// - 되돌리기는 회사 AI 문 · 스위치를 보지 않는다: 유라를 멈췄다고 이미 한 일을 못 되돌리면 안 된다. 주인 · 회사 · 권한 · 10분은 본다.

import "server-only";

import type { AppSession } from "@/lib/session";
import type { YuraChatGate } from "../chat/chat-gate";
import { isUuid } from "../chat/chat-model";
import { resolveYuraBundleLevels, yuraLevelAllows, type YuraBundleLevelRead } from "../tools/bundle-levels";
import { loadableYuraBundles, yuraBundleFeatureOn } from "../tools/bundle-select";
import { YURA_CORE_BUNDLE_KEY } from "../tools/registry";
import type { YuraBundle, YuraTool, YuraToolLoaders, YuraWriteInput, YuraWriteOutcome } from "../tools/types";
import { runAsYuraAction, type YuraActionScope } from "./action-context";
import { canonicalJson, markChanged, toYuraCardView, type YuraCardResult, type YuraCardView, type YuraCounts } from "./proposal-model";
import type { YuraProposalDraft, YuraProposalEnd, YuraProposalRow, YuraProposalStore } from "./proposal-store";
import { buildYuraProposal, yuraToolPermitted, type YuraPreparedProposal } from "./propose";

export type YuraActionDeps = {
  session: AppSession;
  store: YuraProposalStore;
  bundles: readonly YuraBundle[];
  /** 회사 AI 문 — 동의 · 멈춤. 월 한도는 보지 않는다(누르는 데는 모델 비용이 들지 않는다). */
  gate: () => Promise<YuraChatGate>;
  levels: () => Promise<YuraBundleLevelRead>;
  loaders: YuraToolLoaders;
  /** 회사 달력의 오늘. */
  today: () => Promise<string>;
  now: () => Date;
};

/** 누르지 못한 까닭 — 이 답에서는 아무것도 실행되지 않았다. */
export type YuraActionError =
  | "forbidden"
  | "invalid"
  /** 없거나 내 것이 아니다. */
  | "not_found"
  /** 내 카드인데 다른 회사에서 만들었다. */
  | "other_company"
  /** 이미 눌렀거나 닫힌 카드 — `card` 가 지금 상태. */
  | "already"
  | "expired"
  | "undo_expired"
  /** 높음: 둘째 확인이 없거나, 확인한 뒤 글이 바뀌었다. */
  | "review_required"
  /** 그 사이 값이 바뀌었다 — `next` 가 새 카드. */
  | "changed"
  | "no_permission"
  | "bundle_off"
  | "ai_off"
  | "consent_required"
  | "unavailable"
  | "failed";
export type YuraActionResult<T = { card: YuraCardView }> = { ok: true; data: T } | { ok: false; error: YuraActionError; card?: YuraCardView; next?: YuraCardView; /** 도구만의 까닭 — 문구 키. */ why?: string };

type Opened = { row: YuraProposalRow; view: YuraCardView };
type Target = { bundle: YuraBundle; tool: YuraTool };
type Refusal = ReturnType<typeof refuse>;
const refuse = (error: YuraActionError, card?: YuraCardView, more: { next?: YuraCardView; why?: string } = {}) => ({ error, ok: false, ...(card ? { card } : {}), ...more }) as const;
const viewOf = (deps: YuraActionDeps, row: YuraProposalRow) => toYuraCardView(row, deps.now());

async function open(deps: YuraActionDeps, id: unknown): Promise<Opened | Refusal> {
  if (!isUuid(id)) return refuse("invalid");
  const row = await deps.store.load(id);
  if (row) return { row, view: viewOf(deps, row) };
  return refuse((await deps.store.elsewhere(id)) ? "other_company" : "not_found");
}

/** 기다리는 카드가 아니면 그 까닭. */
const notPending = (view: YuraCardView) => (view.status === "pending" ? null : refuse(view.status === "expired" ? "expired" : "already", view));

/** 잡지 못했다 — 그 사이 다른 기기가 눌렀거나 시간이 지났다. */
async function lost(deps: YuraActionDeps, id: string) {
  const row = await deps.store.load(id);
  if (!row) return refuse("not_found");
  const view = viewOf(deps, row);
  return notPending(view) ?? refuse("already", view);
}

function findTool(deps: YuraActionDeps, row: YuraProposalRow): Target | null {
  const bundle = deps.bundles.find((item) => item.key === row.bundle_key);
  const tool = bundle?.tools.find((item) => item.name === row.tool_name);
  return bundle && tool?.write ? { bundle, tool } : null;
}

/** 새로 실행하거나 새 카드를 만들어도 되는가. */
async function admit(deps: YuraActionDeps, { row, view }: Opened): Promise<Target | Refusal> {
  const [gate, read] = await Promise.all([deps.gate(), deps.levels()]);
  if (!gate.ok) return refuse(gate.reason === "ai_off" || gate.reason === "consent_required" || gate.reason === "unavailable" ? gate.reason : "failed", view);
  // 스위치를 읽지 못하면 쓰기는 닫힌다 — 껐다고 말하지 않고 확인하지 못했다고 말한다.
  if (!read.ok) return refuse("failed", view);
  const target = findTool(deps, row);
  const levels = resolveYuraBundleLevels(deps.bundles, read);
  if (!target || !yuraBundleFeatureOn(deps.session, target.bundle) || !yuraLevelAllows(levels.get(target.bundle.key) ?? "off", target.tool.risk)) return refuse("bundle_off", view);
  const open = target.bundle.key === YURA_CORE_BUNDLE_KEY || loadableYuraBundles({ levels, session: deps.session, surface: row.surface }, deps.bundles).includes(target.bundle);
  return open && yuraToolPermitted(deps.session, target.tool) ? target : refuse("no_permission", view);
}

const contextOf = async (deps: YuraActionDeps, row: YuraProposalRow) => ({ session: deps.session, surface: row.surface, today: await deps.today() });

const FAILED_MAX = 200;
function countsOf(outcome: Extract<YuraWriteOutcome, { ok: true }>): YuraCounts {
  const failed = outcome.failed ?? [];
  return { done: outcome.done ?? (failed.length > 0 ? 0 : 1), failed: failed.slice(0, FAILED_MAX), failedCount: failed.length };
}
const noCounts: YuraCounts = { done: 0, failed: [], failedCount: 0 };
/** 모두 같으면 그 값. */
const common = <T,>(values: readonly T[]): T | undefined => (values.every((value) => value === values[0]) ? values[0] : undefined);

function executionEnd(outcome: YuraWriteOutcome, canUndo: boolean): YuraProposalEnd {
  if (!outcome.ok) {
    if (outcome.error === "unknown") return { reason: null, result: null, status: "unknown" };
    const detail = { ...(outcome.why ? { why: outcome.why } : {}), ...(outcome.final ? { final: outcome.final } : {}) };
    return { reason: outcome.error, result: Object.keys(detail).length > 0 ? { ...noCounts, ...detail } : null, status: "failed" };
  }
  const counts = countsOf(outcome);
  const result: YuraCardResult = { ...counts, ...(outcome.params ? { params: outcome.params } : {}), ...(outcome.link ? { link: outcome.link } : {}) };
  if (counts.done === 0 && counts.failedCount > 0) {
    const why = common(outcome.failed!.map((item) => item.why));
    return { reason: common(outcome.failed!.map((item) => item.reason)) ?? "failed", result: { ...result, ...(why ? { why } : {}), ...(outcome.final ? { final: outcome.final } : {}) }, status: "failed" };
  }
  return { reason: null, result, status: counts.failedCount > 0 ? "partial" : "executed", undo: canUndo ? (outcome.undo ?? null) : null };
}

/**
 * 원래 액션을 유라 맥락 안에서 부른다. 던지면 됐는지 모른다.
 * `stopped` = 세션을 받지 못해 **아무것도 하지 않은 것**(누르는 사이 회사를 바꿈). 한 번이라도 세션을 받은 뒤 던졌으면 앞의 일이 됐을 수 있어 「모름」 그대로다.
 */
async function call(deps: YuraActionDeps, row: YuraProposalRow, via: "yura" | "yura_undo", run: () => Promise<YuraWriteOutcome>): Promise<{ outcome: YuraWriteOutcome; stopped?: "company_changed" | "no_permission" }> {
  const fields = row.card.fields.flatMap(({ label, log, value }) => (log ? [{ label, value }] : []));
  const scope: YuraActionScope = {
    card: { copy: row.card.copy, ...(fields.length > 0 ? { fields } : {}), proposed_at: row.created_at },
    organizationId: deps.session.organization.id,
    ref: row.id,
    userId: deps.session.user.id,
    via,
  };
  let outcome: YuraWriteOutcome;
  try {
    outcome = await runAsYuraAction(scope, run);
  } catch (error) {
    console.error("[yura-action] call threw", row.tool_name, via, error instanceof Error ? error.name : "unknown");
    outcome = { error: "unknown", ok: false };
  }
  const nothing = outcome.ok ? !scope.granted && countsOf(outcome).done === 0 : outcome.error !== "unknown" || !scope.granted;
  return { outcome, ...(scope.denied && nothing ? { stopped: scope.denied } : {}) };
}

/** 결과 적기 — 못 적었다고 오면 줄을 읽어 본다(적히고 답만 잃었을 수 있다). 그래도 안 되면 「모름」으로 답한다(줄은 시간이 지나 같은 상태로 읽힌다). */
async function finish(deps: YuraActionDeps, claimed: YuraProposalRow, end: YuraProposalEnd): Promise<YuraActionResult> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const row = (await deps.store.finish(claimed.id, end).catch(() => null)) ?? (await deps.store.load(claimed.id).catch(() => null));
    if (row && row.status !== "executing" && row.status !== "undoing") return { data: { card: viewOf(deps, row) }, ok: true };
  }
  console.error("[yura-action] finish not recorded", claimed.tool_name);
  return { data: { card: viewOf(deps, { ...claimed, reason: claimed.status === "undoing" ? "undo_unknown" : null, status: "unknown" }) }, ok: true };
}

/** 지금 값으로 카드를 다시 만든다. 사람이 고친 글이라는 표시는 이어진다. */
async function rebuild(deps: YuraActionDeps, target: Target, row: YuraProposalRow, input: YuraWriteInput): Promise<YuraPreparedProposal> {
  const fresh = await buildYuraProposal(target.bundle, target.tool, input, await contextOf(deps, row), deps.loaders);
  const body = fresh.ok ? fresh.draft.card.body : undefined;
  if (body && (row.card.body?.edited || body.text !== row.card.body?.text)) body.edited = true;
  return fresh;
}
/** 다시 만들지 못한 까닭 — 카드는 그대로 둔다. */
const refuseRebuild = (made: Extract<YuraPreparedProposal, { ok: false }>, view: YuraCardView): Refusal =>
  refuse(made.error === "company_changed" ? "other_company" : made.error === "invalid_input" ? "failed" : made.error, view, made.why ? { why: made.why } : {});

const valuesMoved = (row: YuraProposalRow, draft: YuraProposalDraft) => canonicalJson(draft.before) !== canonicalJson(row.before);
/** 카드가 나온 뒤 값이 바뀌었다 — 이 카드를 닫고 「새로 바뀜」을 단 새 카드를 만든다. */
async function replaceMoved(deps: YuraActionDeps, { row, view }: Opened, draft: YuraProposalDraft): Promise<Refusal> {
  const made = await deps.store.replace(row.id, "changed", { ...draft, card: markChanged(draft.card, row.card) });
  if (!made) return lost(deps, row.id);
  const old = await deps.store.load(row.id);
  return refuse("changed", old ? viewOf(deps, old) : view, { next: viewOf(deps, made.proposal) });
}

/** 카드의 버튼. 높음은 `reviewToken`(둘째 확인이 돌려준 값)이 있어야 한다. */
export async function runYuraAction(deps: YuraActionDeps, input: { id: unknown; reviewToken?: unknown }): Promise<YuraActionResult> {
  const opened = await open(deps, input.id);
  if ("ok" in opened) return opened;
  const { row, view } = opened;
  const closed = notPending(view);
  if (closed) return closed;
  const target = await admit(deps, opened);
  if ("ok" in target) return target;
  if (row.risk === "high" && (input.reviewToken !== row.input_hash || row.reviewed_hash !== row.input_hash)) return refuse("review_required", view);
  const write = target.tool.write!;
  const ctx = await contextOf(deps, row);

  let gone = false;
  if (row.risk === "low") {
    if (deps.loaders.sameCompany && !(await deps.loaders.sameCompany(deps.session))) return refuse("other_company", view);
  } else {
    const fresh = await rebuild(deps, target, row, row.input);
    if (fresh.ok) {
      if (valuesMoved(row, fresh.draft)) return replaceMoved(deps, opened, fresh.draft);
    } else if (fresh.error === "not_found") {
      gone = true;
    } else {
      return refuseRebuild(fresh, view);
    }
  }

  const claimed = await deps.store.claim(row.id, "execute", row.input_hash);
  if (!claimed) return lost(deps, row.id);
  if (gone) return finish(deps, claimed, { reason: "not_found", result: null, status: "failed" });
  const { outcome, stopped } = await call(deps, claimed, "yura", () => write.execute(claimed.input, { ...ctx, proposalId: claimed.id }, deps.loaders));
  if (stopped) return finish(deps, claimed, { reason: stopped, result: null, status: "failed" });
  return finish(deps, claimed, executionEnd(outcome, write.undo !== undefined));
}

export async function undoYuraAction(deps: YuraActionDeps, input: { id: unknown }): Promise<YuraActionResult> {
  const opened = await open(deps, input.id);
  if ("ok" in opened) return opened;
  const { row, view } = opened;
  if (view.status === "undoing" || view.status === "undone" || view.status === "unknown") return refuse("already", view);
  const target = findTool(deps, row);
  const undo = target?.tool.write?.undo;
  if ((view.status !== "executed" && view.status !== "partial") || !row.undo_until || !undo) return refuse("invalid", view);
  if (!view.undoUntil) return refuse("undo_expired", view);
  if (!yuraToolPermitted(deps.session, target.tool)) return refuse("no_permission", view);
  const ctx = await contextOf(deps, row);
  if (deps.loaders.sameCompany && !(await deps.loaders.sameCompany(deps.session))) return refuse("other_company", view);

  const claimed = await deps.store.claim(row.id, "undo", row.input_hash);
  if (!claimed) return lost(deps, row.id);
  const { outcome, stopped } = await call(deps, claimed, "yura_undo", () => undo(claimed.undo_data, { ...ctx, proposalId: claimed.id }, deps.loaders));
  // 한 일의 결과는 그대로 두고, 까닭은 이번 되돌리기의 것만(앞서 못 되돌린 까닭은 지운다).
  const kept = (why?: string): YuraCardResult => ({ ...noCounts, ...row.result, why });
  if (stopped) return finish(deps, claimed, { reason: stopped, result: kept(), status: view.status });
  if (!outcome.ok && outcome.error === "unknown") return finish(deps, claimed, { reason: "undo_unknown", result: kept(outcome.why), status: "unknown" });
  const counts = outcome.ok ? countsOf(outcome) : null;
  // 하나도 못 되돌렸다 — 한 일은 그대로다. 10분 안이면 다시 해 볼 수 있다.
  if (!counts || (counts.done === 0 && counts.failedCount > 0)) {
    const why = outcome.ok ? common((outcome.failed ?? []).map((item) => item.why)) : outcome.why;
    return finish(deps, claimed, { reason: "undo_failed", result: kept(why), status: view.status });
  }
  return finish(deps, claimed, { reason: null, result: { ...kept(), undo: counts }, status: "undone" });
}

export async function cancelYuraAction(deps: YuraActionDeps, input: { id: unknown }): Promise<YuraActionResult> {
  const opened = await open(deps, input.id);
  if ("ok" in opened) return opened;
  const closed = notPending(opened.view);
  if (closed) return closed;
  const row = await deps.store.cancel(opened.row.id);
  return row ? { data: { card: viewOf(deps, row) }, ok: true } : lost(deps, opened.row.id);
}

/** 화면에서 고친 글 → 새 입력값. null = 고칠 수 없는 카드이거나 글이 틀렸다. */
function withText(target: Target, row: YuraProposalRow, text: unknown) {
  const body = row.card.body;
  if (typeof text !== "string" || !body?.editable || !target.tool.write?.editText) return null;
  const clean = text.trim();
  if (!clean || clean.length > body.maxLength || clean.includes("\u0000")) return null;
  return target.tool.write.editText(row.input, clean);
}

/** 「다시 확인하기」 — 저장된 입력값(또는 고친 글)으로 지금 값을 읽어 새 카드만 만든다. 실행하지 않는다. */
export async function recheckYuraAction(deps: YuraActionDeps, input: { id: unknown; text?: unknown }): Promise<YuraActionResult<{ card: YuraCardView; closedCardId: string | null }>> {
  const opened = await open(deps, input.id);
  if ("ok" in opened) return opened;
  const { row, view } = opened;
  if (!view.canRecheck) return refuse(view.status === "expired" && !view.replacedBy ? "expired" : "already", view);
  const target = await admit(deps, opened);
  if ("ok" in target) return target;
  const next = input.text === undefined ? row.input : withText(target, row, input.text);
  if (!next) return refuse("invalid", view);
  const fresh = await rebuild(deps, target, row, next);
  if (!fresh.ok) return refuseRebuild(fresh, view);
  const made = await deps.store.replace(row.id, "recheck", fresh.draft);
  return made ? { data: { card: viewOf(deps, made.proposal), closedCardId: made.closed_id }, ok: true } : lost(deps, row.id);
}

/** 높음의 첫 단계 — 고친 글을 저장하고 둘째 확인 표시를 준다. 이 표시는 바로 그 글에만 맞는다. */
export async function reviewYuraAction(deps: YuraActionDeps, input: { id: unknown; text?: unknown }): Promise<YuraActionResult<{ card: YuraCardView; reviewToken: string }>> {
  const opened = await open(deps, input.id);
  if ("ok" in opened) return opened;
  const { row, view } = opened;
  if (row.risk !== "high") return refuse("invalid", view);
  const closed = notPending(view);
  if (closed) return closed;
  const target = await admit(deps, opened);
  if ("ok" in target) return target;
  const edited = input.text === undefined ? row.input : withText(target, row, input.text);
  if (!edited) return refuse("invalid", view);
  // 확인하는 값과 누를 때 견줄 값이 같아야 한다 — 그 사이 바뀌었으면 여기서 새 카드로 보인다.
  const fresh = await rebuild(deps, target, row, edited);
  if (!fresh.ok) return refuseRebuild(fresh, view);
  if (valuesMoved(row, fresh.draft)) return replaceMoved(deps, opened, fresh.draft);
  const { card, input: next, input_hash } = fresh.draft;
  const saved = await deps.store.review(row.id, row.input_hash, { card, input: next, input_hash });
  return saved ? { data: { card: viewOf(deps, saved), reviewToken: saved.input_hash }, ok: true } : lost(deps, row.id);
}
