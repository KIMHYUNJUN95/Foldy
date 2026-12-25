/**
 * AI 세팅 마법사 순수 규칙(51a §12-3) — 권한 · 동의 판 · 단계 · 말투 값 · 지난 대화 기간. DB 를 부르지 않는다.
 */
import type { Capability } from "@/config/capabilities";
import { AI_CONSENT_VERSIONS, AI_SETUP_SKIPPABLE_STEPS, type AiConsentKind, type AiSetupConsentKind, type AiSetupErrorKey, type AiSetupProfile, type AiSetupStep } from "@/lib/ai/setup-types";
import { addDaysKey } from "@/lib/japan-holidays";

// ── 권한 ────────────────────────────────────────────────────────

/** 멈추기는 답장하는 사람도, 다시 켜기는 관리(어드민)만(결정 7). 지원 보기(운영자)는 읽기만. */
export const AI_SETUP_ACTION_CAPABILITY = {
  read: "guest_messages.view",
  manage: "guest_messages.manage",
  pause: "guest_messages.reply",
  resume: "guest_messages.manage",
  test: "guest_messages.reply",
} as const satisfies Record<string, Capability>;
export type AiSetupAction = keyof typeof AI_SETUP_ACTION_CAPABILITY;

export function canDoAiSetupAction(action: AiSetupAction, capabilities: readonly string[], supportMode: unknown): boolean {
  if (action !== "read" && supportMode) return false;
  return capabilities.includes(AI_SETUP_ACTION_CAPABILITY.read) && capabilities.includes(AI_SETUP_ACTION_CAPABILITY[action]);
}

// ── 동의 ────────────────────────────────────────────────────────

/** 세팅 · 가져오기가 보는 동의 둘. 자동 발송 동의는 넣지 않는다 — 넣으면 세팅을 마치지 못한다. */
export const AI_SETUP_CONSENT_KINDS: readonly AiSetupConsentKind[] = ["overseas_processing", "past_conversation_use"];
/** 서명하고 거둘 수 있는 동의 전부. */
export const AI_CONSENT_KINDS: readonly AiConsentKind[] = [...AI_SETUP_CONSENT_KINDS, "auto_send_terms"];

export type ConsentRow = { id?: string; kind: string; text_version: string; signed_at: string; signed_by: string | null; revoked_at?: string | null; revoked_by?: string | null };
export type ConsentState = {
  signed: boolean;
  outdated: boolean;
  signedAt: string | null;
  signedBy: string | null;
  id: string | null;
  /** 거둔 기록이 있고 살아 있는 동의가 하나도 없음. 한 번도 서명하지 않은 것과 다르다(51a §12-4). DB `ai_consent_withdrawn` 과 같은 조건. */
  withdrawn: boolean;
  revokedAt: string | null;
  revokedBy: string | null;
  /** 마지막 기록(살아 있는 동의, 없으면 거둔 동의)의 약관 판. 기록이 없으면 null. */
  textVersion: string | null;
};
export type ConsentStates = Record<AiConsentKind, ConsentState>;

/**
 * 사람이 누른 가져오기를 지금 하면 안 되는 이유 — **동의가 먼저, 그다음 멈춤 · 꺼짐**(동의를 거둔 회사에 「먼저 켜 주세요」라고 하지 않게).
 * - 지난 대화: 늘 지금 판의 동의 둘 다.
 * - Beds24: 세팅을 마친(또는 켜진 · 멈춘) 회사는 살아 있는 해외 처리 동의가 있으면(옛 판도 됨 — 기록이 없으면 막는다), 세팅 중이면 둘 다.
 *   이 경우 동의 기록이 없는 채 멈춘 회사에는 멈춤을 먼저 말한다(거둔 회사만 동의가 먼저) — 띠 · `pastUseBlock` 과 같은 차례.
 * 마법사는 켜기 전에 가져오므로 꺼져 있다는 것만으로는 막지 않는다.
 */
export function importBlocker(
  kind: "past" | "beds24",
  consents: ConsentStates,
  settings: { enabled: boolean; paused_at: string | null; setup_completed_at: string | null } | null,
): "consent_required" | "ai_disabled" | null {
  const stopped = Boolean(settings?.paused_at || (settings?.setup_completed_at && !settings.enabled));
  const inUse = stopped || settings?.enabled === true;
  if (kind === "beds24" && inUse) {
    if (consents.overseas_processing.withdrawn) return "consent_required";
    if (stopped) return "ai_disabled";
    return consentAllows(consents.overseas_processing, "live") ? null : "consent_required";
  }
  if (!bothConsentsSigned(consents)) return "consent_required";
  return stopped ? "ai_disabled" : null;
}

/** 동의 줄(거둔 것 포함) → 종류별 상태. 지금 판이 있어야 signed, 옛 판만 있으면 outdated(다시 동의). */
export function consentStates(rows: readonly ConsentRow[]): ConsentStates {
  const stateOf = (kind: AiConsentKind): ConsentState => {
    const mine = rows.filter((row) => row.kind === kind);
    const active = mine.filter((row) => !row.revoked_at);
    const current = active.find((row) => row.text_version === AI_CONSENT_VERSIONS[kind]);
    const row = current ?? [...active].sort((a, b) => (a.signed_at < b.signed_at ? 1 : -1))[0];
    const revoked = row ? undefined : [...mine].sort((a, b) => ((a.revoked_at ?? "") < (b.revoked_at ?? "") ? 1 : -1))[0];
    return {
      signed: Boolean(current),
      outdated: !current && Boolean(row),
      signedAt: row?.signed_at ?? null,
      signedBy: row?.signed_by ?? null,
      id: current?.id ?? null,
      withdrawn: Boolean(revoked),
      revokedAt: revoked?.revoked_at ?? null,
      revokedBy: revoked?.revoked_by ?? null,
      textVersion: (row ?? revoked)?.text_version ?? null,
    };
  };
  return { overseas_processing: stateOf("overseas_processing"), past_conversation_use: stateOf("past_conversation_use"), auto_send_terms: stateOf("auto_send_terms") };
}

/**
 * 동의로 막을지 정하는 판정은 이것 하나(51a §12-4). 부르는 쪽은 어느 기준인지만 고른다.
 * - `signed`: 지금 판 서명이 있어야 한다 — 매일 자동 가져오기 · 링크 새로 고침 · 시험 채팅 · 세팅 단계.
 * - `live`: 거두지 않은 동의가 있어야 한다(옛 판도 됨) — **AI(Claude · Voyage)로 보내는 모든 일과 켜기 · 다시 켜기**(2026-12-24).
 *   기록이 없는 회사는 막는다. 판을 올려도 모든 회사의 AI 가 한꺼번에 꺼지지 않게 옛 판은 통과시킨다. DB `ai_setup_finish` 와 같은 조건.
 * - `not_withdrawn`: 거두지만 않았으면 된다(기록이 없어도 통과) — **번역(DeepL)만** 쓴다. AI 호출에는 쓰지 않는다.
 */
export type ConsentRule = "signed" | "live" | "not_withdrawn";
export function consentAllows(state: Pick<ConsentState, "signed" | "outdated" | "withdrawn">, need: ConsentRule): boolean {
  if (need === "signed") return state.signed;
  if (need === "live") return state.signed || state.outdated;
  return !state.withdrawn;
}

export function bothConsentsSigned(states: ConsentStates): boolean {
  return AI_SETUP_CONSENT_KINDS.every((kind) => states[kind].signed);
}

/** 세팅 단계를 저장해도 되는 동의. 처음 세팅은 둘 다, 세팅을 마친 회사는 해외 처리만(결정 7). */
export function setupConsentsOk(states: ConsentStates, setupCompleted: boolean): boolean {
  return setupCompleted ? consentAllows(states.overseas_processing, "signed") : bothConsentsSigned(states);
}

// ── 단계 ────────────────────────────────────────────────────────

type StepFacts = { current: number; consentsOk: boolean; profileSaved: boolean };

/** 저장 · 건너뛰기를 막을 이유. 괜찮으면 null. */
export function stepBlocker(step: unknown, outcome: unknown, facts: StepFacts): AiSetupErrorKey | null {
  if (typeof step !== "number" || !Number.isInteger(step) || step < 1 || step > 6) return "invalid";
  if (outcome !== "saved" && outcome !== "skipped") return "invalid";
  if (outcome === "skipped" && !AI_SETUP_SKIPPABLE_STEPS.includes(step as AiSetupStep)) return "invalid";
  if (step > facts.current + 1) return "invalid";
  if (!facts.consentsOk) return "consent_required";
  // 이미 지난 단계는 묻지 않는다 — 말투를 정한 적 없이 AI 를 쓰던 회사(6단계로 표시)도 3~5단계를 다시 열 수 있게.
  if (step >= 2 && step > facts.current && !facts.profileSaved) return "invalid";
  return null;
}

export function finishBlocker(facts: StepFacts): AiSetupErrorKey | null {
  if (!facts.consentsOk) return "consent_required";
  return facts.current >= 5 && facts.profileSaved ? null : "invalid";
}

// ── 말투 · 서명 ──────────────────────────────────────────────────

/** 첫 AI 자동 답장에만 붙는 한 줄(51 R1) — AI 회사 · 모델 이름은 적지 않는다. */
export const AI_DISCLOSURE_DEFAULTS: Record<string, string> = {
  ko: "자동 도우미가 답하고 팀이 함께 확인해요.",
  ja: "自動アシスタントがお答えし、スタッフも確認しています。",
  en: "An automated assistant replies here, and our team checks in too.",
};

export const AI_PROFILE_DEFAULT: AiSetupProfile = { guestDisplayName: "", tone: "polite", emoji: false, languages: ["ko", "ja", "en"], signature: {}, disclosureText: {} };

const LANG_CODE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/;
const NAME_MAX = 80;
const TEXT_MAX = 200;
/** 줄바꿈만 빼고 제어 · 보이지 않는 글자 전부. */
const CONTROL = /[^\P{C}\n]|[\p{Zl}\p{Zp}]/gu;

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value.length > max * 4) return null;
  const text = value.normalize("NFC").replace(/\r\n?/g, "\n").replace(CONTROL, "").trim();
  return Array.from(text).length <= max ? text : null;
}

/** 언어 코드 → 글. 빈 값은 `blank` 에 따라 버리거나(서명) 거부(고지 — 빈 문구로 고지를 끌 수 없다). */
function cleanTextMap(value: unknown, blank: "drop" | "reject"): Record<string, string> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > 20) return null;
  const out: Record<string, string> = {};
  for (const [rawCode, rawText] of entries) {
    const code = rawCode.trim().toLowerCase();
    const text = cleanText(rawText, TEXT_MAX);
    if (!LANG_CODE.test(code) || text === null) return null;
    if (text) out[code] = text;
    else if (blank === "reject") return null;
  }
  return out;
}

/** 화면이 보낸 말투 값 → 저장할 값. 틀리면 null. */
export function normalizeSetupProfile(input: unknown): AiSetupProfile | null {
  if (typeof input !== "object" || input === null) return null;
  const raw = input as Record<string, unknown>;
  const guestDisplayName = cleanText(raw.guestDisplayName, NAME_MAX)?.replace(/\s+/g, " ");
  if (guestDisplayName === undefined) return null;
  if (raw.tone !== "polite" && raw.tone !== "friendly") return null;
  if (typeof raw.emoji !== "boolean") return null;
  if (!Array.isArray(raw.languages) || !raw.languages.every((code): code is string => typeof code === "string")) return null;
  const languages = [...new Set(raw.languages.map((code) => code.trim().toLowerCase()))];
  if (languages.length < 1 || languages.length > 20 || !languages.every((code) => LANG_CODE.test(code))) return null;
  const signature = cleanTextMap(raw.signature, "drop");
  const disclosureText = cleanTextMap(raw.disclosureText, "reject");
  if (!signature || !disclosureText) return null;
  return { guestDisplayName, tone: raw.tone, emoji: raw.emoji, languages, signature, disclosureText };
}

/** jsonb 칸 → 글 지도(모양이 틀리면 빈 값). */
export function textMapOf(value: unknown): Record<string, string> {
  return cleanTextMap(value ?? {}, "drop") ?? {};
}

// ── 지난 대화 기간 ───────────────────────────────────────────────

const PAST_MAX_DAYS = 366;

function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** 고른 기간 → 회사 시간대 날짜 `from`~`to`(둘 다 포함). 앞날 · 뒤집힘 · 1년 넘음은 null. `today` 는 회사 시간대의 오늘. */
export function resolvePastRange(range: unknown, today: string): { from: string; to: string } | null {
  if (typeof range !== "object" || range === null) return null;
  const raw = range as Record<string, unknown>;
  if (raw.kind === "90d") return { from: addDaysKey(today, -90), to: today };
  if (raw.kind === "1y") return { from: addDaysKey(today, -365), to: today };
  if (raw.kind !== "custom" || !isDateKey(raw.from) || !isDateKey(raw.to)) return null;
  if (raw.from > raw.to || raw.to > today || raw.from < addDaysKey(raw.to, -PAST_MAX_DAYS)) return null;
  return { from: raw.from, to: raw.to };
}
