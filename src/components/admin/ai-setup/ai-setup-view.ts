import type { AiAction, DecisionReason } from "@/lib/ai/decide";
import { AI_SETUP_SKIPPABLE_STEPS, AI_SETUP_TOPIC_KEYS, type AiPastRange, type AiSetupConsentKind, type AiSetupProfile, type AiSetupState, type AiSetupStep } from "@/lib/ai/setup-types";
import type { KbGrid, KbItemSummary } from "@/lib/ai/kb-types";
import type { ReferenceStatus } from "@/lib/ai/reference-model";
import { consentAllows } from "@/lib/ai/setup-model";
import type { Dictionary, Locale } from "@/lib/i18n";

/** AI 답장 세팅 마법사(묶음 F) 화면 판정 — 그리기와 떼어 시험한다. docs/product/51a §12. */

export type AiSetupCopy = Dictionary["aiSetup"];
export const AI_SETUP_STEPS: readonly AiSetupStep[] = [1, 2, 3, 4, 5, 6];
export const AI_SETUP_PATH = "/admin/ai/setup";

export type AiSetupStepTone = "done" | "skipped" | "empty" | "current" | "todo";

export function isSkippable(step: AiSetupStep): boolean {
  return AI_SETUP_SKIPPABLE_STEPS.includes(step);
}

/** 이 동의가 지금 판 글에 유효한가. */
export function consentValid(state: Pick<AiSetupState, "consents">, kind: AiSetupConsentKind): boolean {
  const consent = state.consents[kind];
  return consent.signed && !consent.outdated;
}

/**
 * 세팅에 필요한 동의가 다 있나 — 처음 세팅은 둘 다, 마친 회사는 해외 처리 하나(51a §12-4 결정 7).
 * 서버의 `setupConsentsOk` 와 같은 규칙이다.
 */
export function consentsValid(state: Pick<AiSetupState, "consents" | "setupCompletedAt">): boolean {
  return consentValid(state, "overseas_processing") && (Boolean(state.setupCompletedAt) || consentValid(state, "past_conversation_use"));
}

/** 1단계가 서명하고 넘어가는 화면이 아니라 동의를 보고 거두는 화면인가 — 세팅을 마친 회사. */
export function managesConsent(state: Pick<AiSetupState, "setupCompletedAt">): boolean {
  return Boolean(state.setupCompletedAt);
}

export type AiSetupPastBlock = "withdrawn" | "unsigned" | "overseas" | "paused" | null;

/** 지난 대화 가져오기를 막는 첫 이유 — 동의가 멈춤보다 먼저다(다시 켜려면 동의부터 해야 한다). */
export function pastBlock(state: Pick<AiSetupState, "consents" | "paused">): AiSetupPastBlock {
  if (state.consents.past_conversation_use.withdrawn) return "withdrawn";
  if (!consentValid(state, "past_conversation_use")) return "unsigned";
  if (!consentValid(state, "overseas_processing")) return "overseas";
  return state.paused ? "paused" : null;
}

/**
 * 지나온 단계에 실제로 넣은 것이 있나 — 서버 값(`stepHasData`)이 기준이다.
 * 건물이 아직 없는 회사는 4단계가 회사 공통 답이라 건물 답만 세는 서버 값이 늘 비어 있다 → 승인된 답이 있는지로 본다.
 */
function hasStepData(step: 3 | 4 | 5, state: AiSetupState, buildingCount: number): boolean {
  return state.stepHasData[step] || (step === 4 && buildingCount === 0 && state.approvedItems > 0);
}

/** 이 화면을 연 뒤 저장 · 건너뛴 단계. */
export type AiSetupOutcomes = ReadonlyMap<number, "saved" | "skipped">;

export function stepTone(step: AiSetupStep, current: AiSetupStep | null, state: AiSetupState, outcomes: AiSetupOutcomes, buildingCount = 1): AiSetupStepTone {
  if (step === current) return "current";
  // 1단계는 저장 기록이 아니라 지금 동의가 유효한지로 본다(약관이 바뀌면 다시 할 일이 된다).
  if (step === 1) return consentsValid(state) ? "done" : "todo";
  // 마지막 단계는 켠 뒤에만 끝.
  if (step === 6) return state.setupCompletedAt ? "done" : "todo";
  if (step > state.setupStep && !outcomes.has(step)) return "todo";
  // 방금 시작한 가져오기처럼 서버 값이 아직 안 찬 저장도 이번에는 끝낸 것으로 보인다(4단계 글은 바로 저장돼 서버 값이 맞다).
  if (step === 2 || (step !== 4 && outcomes.get(step) === "saved") || hasStepData(step, state, buildingCount)) return "done";
  return outcomes.get(step) === "skipped" ? "skipped" : "empty";
}

/** 완료 화면에서 다시 갈 수 있게 보여 줄 빈 단계. */
export function emptySteps(state: AiSetupState, outcomes: AiSetupOutcomes, buildingCount: number): { step: AiSetupStep; tone: "skipped" | "empty" }[] {
  return AI_SETUP_STEPS.flatMap((step) => {
    const tone = stepTone(step, null, state, outcomes, buildingCount);
    return tone === "skipped" || tone === "empty" ? [{ step, tone }] : [];
  });
}

/**
 * 메시지 받아오기(백필) 상태를 다시 읽을까 — 도는 중 · 저절로 이어지는 쉼 · 방금 시작함(`grace`)일 때만.
 * 시작 응답은 시작하기 전 상태라서 몇 번은 그대로 더 읽어 본다.
 */
export function storePolls(status: "idle" | "running" | "paused" | "done" | "failed" | null, grace: number, fails: number): boolean {
  if (pollBroken(fails)) return false;
  return grace > 0 || status === "running" || status === "paused";
}

/** 이어서 시작할 단계 — 동의가 빠졌으면 언제나 1단계. */
export function resumeStep(state: AiSetupState): AiSetupStep {
  if (!consentsValid(state)) return 1;
  return Math.min(6, Math.max(1, state.setupStep + 1)) as AiSetupStep;
}

/** Beds24 가 없을 때 「설정 › 연결」 링크 — 저장할 수 있고 연결 화면을 열 수 있는 사람에게만(매니저는 눌러도 권한 없음, 2026-12-18 결정). */
export function showConnectLink(state: Pick<AiSetupState, "canOpenIntegrations">, readOnly: boolean): boolean {
  return !readOnly && state.canOpenIntegrations;
}

/** 단계 목록에서 바로 갈 수 있나 — 저장한 데까지 + 그다음 하나. 보기만 하는 사람은 모두. */
export function canOpenStep(step: AiSetupStep, state: AiSetupState, readOnly: boolean): boolean {
  if (readOnly || state.setupCompletedAt) return true;
  if (step === 1) return true;
  return consentsValid(state) && step <= state.setupStep + 1;
}

export type AiSetupScreen = { kind: "welcome" } | { kind: "resume" } | { kind: "step"; step: AiSetupStep } | { kind: "done" };

/** 처음 열 화면. `?step=` 이 있으면 그 단계(갈 수 있을 때만). */
export function initialScreen(state: AiSetupState, requested: number | null, readOnly: boolean): AiSetupScreen {
  const step = AI_SETUP_STEPS.find((s) => s === requested);
  if (step && canOpenStep(step, state, readOnly)) return { kind: "step", step };
  if (state.setupCompletedAt) return { kind: "step", step: consentsValid(state) ? 6 : 1 };
  return state.setupStep > 0 ? { kind: "resume" } : { kind: "welcome" };
}

export type AiSetupDoneKind = "on" | "paused" | "capReached" | "capZero";

/** 끝 화면이 말할 것 — 초안이 안 생기는 까닭이 있으면 그것 먼저, 멈춤이 한도보다 먼저. */
export function doneKind(state: Pick<AiSetupState, "paused" | "capBlocked">): AiSetupDoneKind {
  if (state.paused) return "paused";
  if (state.capBlocked === "zero") return "capZero";
  return state.capBlocked === "reached" ? "capReached" : "on";
}

export type AiSetupBandKind = "off" | "resume" | "consent" | "withdrawn" | "paused" | null;

/**
 * 지식베이스 위 띠 — 꺼짐이 먼저, 켜졌으면 멈춤(초안이 안 생기는 까닭) → 동의 없음 순서로 하나만. 지난 대화 동의만 없으면 띠가 없다(51a §12-4).
 * 멈춘 데다 해외 처리 동의 기록도 없으면 다시 켤 수 없으므로(2026-12-24) 「다시 켜기」가 아니라 동의 띠를 보인다.
 */
export function bandKind(state: AiSetupState | null): AiSetupBandKind {
  if (!state) return null;
  if (state.enabled && state.paused) {
    const overseas = state.consents.overseas_processing;
    if (overseas.withdrawn) return "withdrawn";
    return consentAllows(overseas, "live") ? "paused" : "consent";
  }
  if (state.enabled) return consentValid(state, "overseas_processing") ? null : "consent";
  return state.setupStep > 0 ? "resume" : "off";
}

/** 지식베이스 요약 줄에 「회사 AI 켜짐」을 보이나 — AI 가 실제로 도는 회사만. 해외 처리 동의가 살아 있지 않으면(기록 없음 · 거둠) 켜졌다고 말하지 않는다. */
export function showsPause(state: Pick<AiSetupState, "enabled" | "paused" | "consents"> | null): boolean {
  return Boolean(state?.enabled && !state.paused && consentAllows(state.consents.overseas_processing, "live"));
}

/** 직접 확인해야 하는 질문 수 — 70%(올림). 질문이 없으면 0. */
export function minChecks(total: number): number {
  return Math.ceil(total * 0.7);
}

export type AiSetupFinishBlock = "consent" | "profile" | "checks" | "checklist" | "approve" | null;

/** 「세팅 마치기」를 막는 첫 이유. null = 누를 수 있다. */
export function finishBlock(input: {
  state: AiSetupState;
  totalQuestions: number;
  askedQuestions: number;
  /** 손으로 체크하는 확인 줄이 모두 체크됐나. */
  checklistDone: boolean;
  approved: boolean;
}): AiSetupFinishBlock {
  if (!consentsValid(input.state)) return "consent";
  if (input.state.setupStep < 2) return "profile";
  // 질문을 못 읽었거나 없으면 확인한 것이 아니다 — 0개를 「다 했다」로 세지 않는다.
  if (input.totalQuestions === 0 || input.askedQuestions < minChecks(input.totalQuestions)) return "checks";
  if (!input.checklistDone) return "checklist";
  return input.approved ? null : "approve";
}

/** 이미 켠 회사의 6단계 안내 — 동의가 빠져 시험 채팅이 막힌 동안에는 「써 볼 수 있어요」라고 말하지 않는다. */
export function enabledHintKey(state: Pick<AiSetupState, "consents" | "setupCompletedAt" | "paused">): "alreadyOn" | "alreadyOnOnly" | "pausedOn" | "pausedOnly" {
  const chat = consentsValid(state);
  if (state.paused) return chat ? "pausedOn" : "pausedOnly";
  return chat ? "alreadyOn" : "alreadyOnOnly";
}

export function reasonKey(reason: DecisionReason | string): keyof AiSetupCopy["reasons"] | null {
  return reason.replace(".", "_") as keyof AiSetupCopy["reasons"];
}

/** 판정 이유 하나의 사람 말. 모르는 값(서버가 먼저 늘어난 경우)은 「사람이 확인」. */
export function reasonLabel(reason: DecisionReason | string, reasons: AiSetupCopy["reasons"]): string {
  const key = reasonKey(reason);
  return (key && Object.hasOwn(reasons, key) ? reasons[key] : null) ?? reasons.unknown;
}

export const NO_FACT_REASONS: readonly DecisionReason[] = ["no_evidence", "topic_unknown"];

/**
 * 「실제라면」 줄 — 회사가 아직 꺼져 있거나 멈춘 것은 세팅 중이라 당연해서 이유에서 뺀다.
 * 초안인데 남은 이유가 없으면 「초안 모드 n주」.
 */
export function testVerdict(action: AiAction, reasons: readonly DecisionReason[], draftWeeks: number, copy: Pick<AiSetupCopy, "reasons" | "test">) {
  const shown = reasons.filter((r) => r !== "org_ai_off" && r !== "org_paused");
  const why = shown.slice(0, 2).map((r) => reasonLabel(r, copy.reasons));
  if (action === "draft") {
    return { real: copy.test.realDraft, why: why.length ? why : [copy.test.whyDraftMode.replace("{n}", String(draftWeeks))] };
  }
  if (action === "auto") return { real: copy.test.realAuto, why };
  return { real: copy.test.realHandoff, why: why.length ? why : [copy.reasons.unknown] };
}

/** 마이크로달러 → 「1.23」. 1센트보다 작으면 0.01 로 올린다(0원처럼 보이지 않게). */
export function formatUsd(micro: number): string {
  if (!(micro > 0)) return "0";
  const usd = Math.max(0.01, micro / 1_000_000);
  return usd >= 100 ? String(Math.round(usd)) : usd.toFixed(2).replace(/\.00$/, "");
}

/** 서버(`resolvePastRange`)와 같은 한도 — 넘으면 보내지 않고 까닭을 보여 준다. */
export const PAST_RANGE_MAX_DAYS = 366;

export function rangeTooLong(range: { kind: AiPastRange["kind"]; from: string; to: string }): boolean {
  if (range.kind !== "custom" || !range.from || !range.to) return false;
  return (Date.parse(range.to) - Date.parse(range.from)) / 86_400_000 > PAST_RANGE_MAX_DAYS;
}

/** 서명 · AI 고지 글자 수 — 서버(`normalizeSetupProfile`)와 같다. 시험이 어긋남을 잡는다. */
export const SETUP_TEXT_MAX = 200;

export function rangeReady(range: { kind: AiPastRange["kind"]; from: string; to: string }): AiPastRange | null {
  if (range.kind !== "custom") return { kind: range.kind };
  if (rangeTooLong(range)) return null;
  return range.from && range.to && range.from <= range.to ? { kind: "custom", from: range.from, to: range.to } : null;
}

/** 보내기 전 정리 — 빈 서명 · 고른 언어에 없는 값은 빼고, 기본값과 같은 고지는 저장하지 않는다. */
export function cleanProfile(profile: AiSetupProfile, defaults: Record<string, string>): AiSetupProfile {
  const pick = (src: Record<string, string>, drop: (lang: string, v: string) => boolean) =>
    Object.fromEntries(
      profile.languages.map((l) => [l, (src[l] ?? "").trim()] as const).filter(([l, v]) => v.length > 0 && !drop(l, v)),
    );
  return {
    ...profile,
    // 서버가 이어진 빈칸을 하나로 줄인다 — 같게 맞춰야 저장된 값과 비교할 수 있다.
    guestDisplayName: profile.guestDisplayName.trim().replace(/\s+/g, " "),
    signature: pick(profile.signature, () => false),
    disclosureText: pick(profile.disclosureText, (l, v) => v === defaults[l]),
  };
}

export function profileProblem(profile: AiSetupProfile): "name" | "lang" | null {
  if (!profile.guestDisplayName.trim()) return "name";
  return profile.languages.length === 0 ? "lang" : null;
}

/** 자동으로 보낸 첫 답에 붙는 줄 — 회사 문구, 없으면 제품 기본, 그것도 없으면 영어. */
export function disclosureFor(lang: string, profile: Pick<AiSetupProfile, "disclosureText">, defaults: Record<string, string>): string {
  return profile.disclosureText[lang]?.trim() || defaults[lang] || defaults.en || "";
}

/** 손님 언어에 맞는 예시 글. 없는 언어는 영어. */
export function sampleLocale(lang: string): Locale {
  const base = lang.slice(0, 2).toLowerCase();
  return base === "ko" || base === "ja" ? base : "en";
}

/** 답장 언어로 고를 수 있는 코드 — 이름은 Intl.DisplayNames 로 그린다. */
export const AI_REPLY_LANGUAGES = ["en", "ja", "ko", "zh", "fr", "de", "es", "it", "pt", "nl", "ru", "th", "vi", "id", "ms", "ar", "hi", "pl", "sv", "tr"] as const;

/* ── 4단계 ── */

export type TopicCell = { item: KbItemSummary | null; org: KbItemSummary | null };

const ORG = "org";
export const orgColumn = ORG;

/** 한 칸(주제 × 건물)의 지금 쓰는 답 — 건물 답과 회사 공통 답을 따로 준다. */
export function topicCell(items: readonly KbItemSummary[], topicKey: string, buildingId: string): TopicCell {
  // 마법사가 저장하는 칸은 예약 손님용(`booked`) — 문의용 · 직원용 답을 실수로 고치지 않게 거른다.
  const live = items.filter((i) => i.topicKey === topicKey && i.state === "active" && i.audience === "booked");
  const org = live.find((i) => i.scope === "org") ?? null;
  if (buildingId === ORG) return { item: org, org: null };
  return { item: live.find((i) => i.scope === "building" && i.buildingId === buildingId) ?? null, org };
}

export const draftKey = (buildingId: string, topicKey: string) => `${buildingId}|${topicKey}`;

const splitKey = (key: string) => {
  const at = key.lastIndexOf("|");
  return [key.slice(0, at), key.slice(at + 1)] as const;
};

/** 저장된 답이 있는데 글을 비운 칸 — 마법사는 지우지 않으므로 저장한 척 넘어가면 안 된다. */
export function clearedTopics(grid: Pick<KbGrid, "items">, drafts: Readonly<Record<string, string>>): string[] {
  return Object.keys(drafts).filter((key) => {
    const [buildingId, topicKey] = splitKey(key);
    return !drafts[key].trim() && topicCell(grid.items, topicKey, buildingId).item !== null;
  });
}

type ItemVersion = Pick<KbItemSummary, "id" | "version">;

/** 글을 적기 시작할 때 저장돼 있던 판. 빈 칸이면 "". */
export const draftBase = (item: ItemVersion | null): string => (item ? `${item.id}:${item.version}` : "");

/** 적는 동안 저장된 글이 바뀌었나(다른 사람이 고침 · 새로 넣음 · 지움) — 그러면 말없이 덮지 않고 고르게 한다. */
export const draftIsStale = (base: string, item: ItemVersion | null): boolean => base !== draftBase(item);

/** 채운 주제 수 — 그 건물 답만 센다(서버 `stepHasData[4]` 와 같은 기준). 회사 공통 답은 칸에 「회사 공통 답」으로만 보인다. */
export function filledTopics(
  grid: Pick<KbGrid, "items">,
  buildingId: string,
  drafts: Readonly<Record<string, string>>,
): number {
  return AI_SETUP_TOPIC_KEYS.filter((key) => {
    const draft = drafts[draftKey(buildingId, key)];
    const cell = topicCell(grid.items, key, buildingId);
    if (draft !== undefined && draft.trim()) return true;
    return Boolean(cell.item);
  }).length;
}

/** 다른 건물에 복사 — 받는 건물의 빈 주제에만 들어갈 초안. */
export function copyTopics(
  grid: Pick<KbGrid, "items">,
  from: Readonly<Record<string, string>>,
  toBuildingId: string,
  drafts: Readonly<Record<string, string>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of AI_SETUP_TOPIC_KEYS) {
    const text = from[key]?.trim();
    const target = draftKey(toBuildingId, key);
    if (!text || drafts[target]?.trim() || topicCell(grid.items, key, toBuildingId).item) continue;
    out[target] = text;
  }
  return out;
}

/** 지난 대화 가져오기가 끝난 모양. */
export function pastOutcome(job: { status: string; errorCode: string | null } | null): "none" | "running" | "done" | "cap" | "cancelled" | "failed" {
  if (!job) return "none";
  if (job.status === "queued" || job.status === "running") return "running";
  if (job.errorCode === "cap_reached" || job.errorCode === "cap_zero") return "cap";
  if (job.status === "done") return "done";
  return job.status === "cancelled" ? "cancelled" : "failed";
}

/** 미리보기 · 시험 채팅을 처음 열 때 고를 손님 언어 — 보는 사람의 언어가 답장 언어에 있으면 그것, 없으면 첫 언어. */
export function initialGuestLang(languages: readonly string[], localeTag: string): string {
  const mine = localeTag.slice(0, 2);
  return languages.includes(mine) ? mine : (languages[0] ?? "en");
}

const PAST_WHY = {
  cap_reached: "whyCap_reached",
  cap_zero: "whyCap_zero",
  pending_full: "whyPending_full",
  mask_unavailable: "whyMask_unavailable",
  consent_required: "whyConsent_required",
  ai_disabled: "whyAi_disabled",
  stale: "whyStale",
  failed: "whyFailed",
} as const;

/**
 * 지난 대화 가져오기가 멈춘 이유 문구 키. 동의 때문에 멈췄어도 그 뒤 다시 동의했으면(`consented`) 지난 일로만 말한다. 모르는 코드는 일반 실패, 다 읽었거나 사람이 멈췄으면 없음. */
export function pastWhyKey(job: { status: string; errorCode: string | null }, consented = false): (typeof PAST_WHY)[keyof typeof PAST_WHY] | "whyConsentBefore" | null {
  if (job.errorCode === "consent_required" && consented) return "whyConsentBefore";
  if (!job.errorCode) return job.status === "failed" ? PAST_WHY.failed : null;
  return Object.hasOwn(PAST_WHY, job.errorCode) ? PAST_WHY[job.errorCode as keyof typeof PAST_WHY] : PAST_WHY.failed;
}

export function progressRatio(done: number, total: number): number {
  return total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
}

/** 초안 모드가 끝나는 날(YYYY-MM-DD) — 켠 날부터 n주. `today` 는 회사 날짜. */
export function draftUntil(today: string, weeks: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + weeks * 7);
  return d.toISOString().slice(0, 10);
}

/** 진행 읽기가 이만큼 이어서 실패하면 멈추고 「다시 시도」를 보인다. 한두 번은 그냥 다시 읽는다. */
export const POLL_FAIL_LIMIT = 3;
export const pollBroken = (fails: number): boolean => fails >= POLL_FAIL_LIMIT;
/** 연속 실패 수 — 한 번이라도 읽히면 0. */
export const pollFails = (fails: number, ok: boolean): number => (ok ? 0 : fails + 1);

/**
 * 지난 대화 읽기 시작을 막나 — 이번 달 한도를 이미 다 쓴 때만.
 * 예상이 한도를 넘는 것(`exceedsCap`)은 막지 않는다: 서버가 한도에서 멈추고 그때까지의 후보는 남긴다.
 */
export function pastStartBlocked(e: { monthlyCapMicroUsd: number; monthlySpentMicroUsd: number }): boolean {
  return e.monthlySpentMicroUsd >= e.monthlyCapMicroUsd;
}

/** 「건너뛰면 초안 모드 4주」 — 저장된 대화가 있는 회사는 건너뛰어도 2주라 보이지 않는다. */
export const showsFourWeekNote = (state: Pick<AiSetupState, "hasStoredConversations">): boolean => !state.hasStoredConversations;

/** AI 가 읽을 수 있는 참고 자료만 센다 — 실패 · 읽는 중은 아직 채운 것이 아니다(서버 `stepHasData` 와 같은 기준). */
export const usableReferences = (sources: readonly { status: ReferenceStatus }[]): number =>
  sources.filter((s) => s.status === "active" || s.status === "warning" || s.status === "stale").length;

/** 시험 채팅 「근거 없음」 답에 넣을 질문 — 길면 앞부분만. */
export const QUESTION_ECHO_MAX = 40;
export function shortQuestion(text: string): string {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  return chars.length > QUESTION_ECHO_MAX ? `${chars.slice(0, QUESTION_ECHO_MAX).join("").trimEnd()}…` : chars.join("");
}

/** 3단계를 넘어갈 때 — 가져오는 중 · 가져온 글 · 참고 자료가 하나라도 있으면 저장, 없으면 건너뜀. */
export function importOutcome(input: { running: boolean; hasJob: boolean; pending: number; references: number }): "saved" | "skipped" {
  return input.running || input.hasJob || input.pending > 0 || input.references > 0 ? "saved" : "skipped";
}

const filled = (src: Record<string, string>) =>
  Object.entries(src).filter(([, v]) => v.trim()).sort(([a], [b]) => (a < b ? -1 : 1));

/** 2단계 글이 저장된 것과 다른가. */
export function profileDirty(a: AiSetupProfile, b: AiSetupProfile): boolean {
  const shape = (p: AiSetupProfile) =>
    JSON.stringify([p.guestDisplayName, p.tone, p.emoji, p.languages, filled(p.signature), filled(p.disclosureText)]);
  return shape(a) !== shape(b);
}

/** 고지 설명을 붙일 답 — 자동 답장의 고지는 첫 답에만 붙는다. */
export function firstAnswerId<Id extends string | number>(log: readonly { id: Id; answer?: { body: string | null } | null }[]): Id | null {
  return log.find((t) => t.answer?.body)?.id ?? null;
}

/** 2단계에서 적는 글과, 그 글을 시작할 때의 저장된 값 · 시각. */
export type AiSetupProfileForm = { draft: AiSetupProfile; base: AiSetupProfileBase };
export type AiSetupProfileBase = { profile: AiSetupProfile; savedAt: string | null };

export const profileBase = (state: AiSetupState): AiSetupProfileBase => ({ profile: state.profile, savedAt: state.profileSavedAt });

/** 「적은 것이 있다」는 지금 저장된 값이 아니라 내가 시작한 값과 견준다 — 남이 바꾼 것을 내 글로 세지 않게. */
export const profileTouched = (form: AiSetupProfileForm, defaults: Record<string, string>): boolean =>
  profileDirty(cleanProfile(form.draft, defaults), form.base.profile);

/** 새 state 를 받을 때 — 적은 것이 없으면 새 값과 시각을 함께 받고, 있으면 글과 옛 기준을 지킨다(저장할 때 서버가 알려 준다). */
export function mergeProfileForm(form: AiSetupProfileForm, next: AiSetupState): AiSetupProfileForm {
  return profileTouched(form, next.disclosureDefaults) ? form : { draft: next.profile, base: profileBase(next) };
}

export function accessDaysKey(days: number): "chk3Zero" | "chk3One" | "chk3" {
  if (days <= 0) return "chk3Zero";
  return days === 1 ? "chk3One" : "chk3";
}
