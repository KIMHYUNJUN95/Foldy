// 「유라에게 묻기」 채팅 — 모양 · 한도 · 입력 확인(순수, 서버 · 화면 같이 씀). 설계: docs/product/51b-yura-chat-design.md

import type { AppSession } from "@/lib/session";
import { hasOrganizationContext } from "@/lib/session-context";

/** 대화의 주인 — 서버가 세션에서만 만든다. 화면이 보낸 회사 · 사람 id 는 받지 않는다. */
export type YuraOwner = { organizationId: string; userId: string };

/** 주인 표시(「사람id:회사id」) — 셸(yura-float.tsx)과 서버(목록 액션 응답)가 같은 모양으로 만든다. 화면이 이미 아는 자기 id 둘뿐이다. */
export const yuraChatOwnerKey = (userId: string, organizationId: string) => `${userId}:${organizationId}`;

export type YuraError = "forbidden" | "not_found" | "invalid" | "failed";
export type YuraResult<T> = { ok: true; data: T } | { ok: false; error: YuraError };

export type YuraConversation = {
  id: string;
  title: string;
  archivedAt: string | null;
  favoritedAt: string | null;
  lastMessageAt: string;
  createdAt: string;
};

export type YuraMessageRole = "user" | "assistant";

/** 물을 때 보고 있던 화면 — 가리키는 값만(업무 데이터 사본을 넣지 않는다). */
export type YuraMessageContext = { kind: string; id?: string; path?: string };
/**
 * 근거 카드 — 가리키는 값만(업무 데이터 사본을 넣지 않는다). 답할 때마다 지금 권한으로 다시 읽는다.
 * kind = 무엇의 근거인지(화면이 이름을 붙인다) · label = 그 근거의 범위(날짜 · 달 등) · href + params = 열 화면(앱 안의 관리자 · 모바일 화면만) ·
 * id = 가리키는 한 건. href 나 id 중 하나는 있어야 한다.
 */
export type YuraEvidenceRef = { kind: string; id?: string; label?: string; href?: string; params?: Record<string, string> };

export type YuraMessage = {
  id: string;
  /** 대화 안의 읽는 순서 · 「더 보기」 기준. */
  seq: number;
  role: YuraMessageRole;
  content: string;
  context: YuraMessageContext | null;
  evidence: YuraEvidenceRef[];
  createdAt: string;
};

export type YuraSearchHit = YuraConversation & { titleHit: boolean; matchedMessageId: string | null; snippet: string | null };

export type YuraMemory = {
  id: string;
  conversationId: string;
  conversationTitle: string;
  summary: string;
  createdAt: string;
  updatedAt: string;
};

export const YURA_CHAT_LIMITS = {
  titleMax: 80,
  userMessageMax: 4000,
  assistantMessageMax: 100_000,
  queryMax: 100,
  listDefault: 50,
  listMax: 100,
  messagesDefault: 50,
  messagesMax: 100,
  searchDefault: 30,
  contextFieldMax: 200,
  evidenceMax: 20,
  offsetMax: 100000,
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

/**
 * 세션 → 대화 주인. 세션이 없거나, 운영자 지원 보기(읽기 전용 · 그 회사 멤버가 아님)면 null.
 * 단계(어드민 · 매니저 · 스태프)는 보지 않는다 — 유라 채팅은 모두에게 열려 있고, 답은 각자 권한 안에서만(Y2).
 */
export function yuraOwnerFromSession(session: AppSession | null | undefined): YuraOwner | null {
  if (!session || !hasOrganizationContext(session) || session.supportMode) return null;
  if (!isUuid(session.organization.id) || !isUuid(session.user.id)) return null;
  return { organizationId: session.organization.id, userId: session.user.id };
}

/** Postgres text 는 NUL 글자를 받지 않는다 — DB 오류(failed)가 되기 전에 입력에서 거른다(invalid). */
const hasNul = (text: string) => text.includes("\u0000");

/** 제목 — 줄바꿈 · 겹친 빈칸을 한 칸으로, 길면 자른다. 빈 글은 「제목 없음」(화면이 「새 대화」로 그린다). */
export function normalizeYuraTitle(raw: unknown): string | null {
  if (typeof raw !== "string" || hasNul(raw)) return null;
  return Array.from(raw.replace(/\s+/g, " ").trim()).slice(0, YURA_CHAT_LIMITS.titleMax).join("");
}

export function normalizeYuraContent(raw: unknown, role: YuraMessageRole): string | null {
  if (typeof raw !== "string" || hasNul(raw)) return null;
  const text = raw.trim();
  const max = role === "user" ? YURA_CHAT_LIMITS.userMessageMax : YURA_CHAT_LIMITS.assistantMessageMax;
  return text.length >= 1 && text.length <= max ? text : null;
}

export function normalizeYuraQuery(raw: unknown): string | null {
  if (typeof raw !== "string" || hasNul(raw)) return null;
  const text = raw.trim();
  return text.length >= 1 && text.length <= YURA_CHAT_LIMITS.queryMax ? text : null;
}

const shortText = (value: unknown): value is string =>
  typeof value === "string" && !hasNul(value) && value.length >= 1 && value.length <= YURA_CHAT_LIMITS.contextFieldMax;

/** undefined = 모양이 틀림. 아는 칸(kind · id · path)만 남긴다 — 그 밖의 값은 저장하지 않는다. */
export function normalizeYuraContext(raw: unknown): YuraMessageContext | null | undefined {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const { kind, id, path } = raw as Record<string, unknown>;
  if (!shortText(kind)) return undefined;
  if (id !== undefined && !shortText(id)) return undefined;
  if (path !== undefined && !(shortText(path) && path.startsWith("/"))) return undefined;
  return { kind, ...(id !== undefined ? { id } : {}), ...(path !== undefined ? { path } : {}) };
}

/** 근거가 여는 화면 — 앱 안의 관리자 · 모바일 화면 경로만(바깥 주소 · API · 쿼리 문자열 · 위로 가기 없음). */
const EVIDENCE_HREF = /^\/(admin|mobile)(\/[A-Za-z0-9_-]+)*$/;
const EVIDENCE_PARAM_KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const EVIDENCE_PARAMS_MAX = 8;

function normalizeEvidenceParams(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > EVIDENCE_PARAMS_MAX) return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (!EVIDENCE_PARAM_KEY.test(key) || !shortText(value)) return undefined;
    out[key] = value;
  }
  return out;
}

/** undefined = 모양이 틀림. 아는 칸만 남긴다 — 본문 사본 같은 그 밖의 값은 저장하지 않는다. */
export function normalizeYuraEvidence(raw: unknown): YuraEvidenceRef[] | undefined {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > YURA_CHAT_LIMITS.evidenceMax) return undefined;
  const out: YuraEvidenceRef[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return undefined;
    const { kind, id, label, href, params } = item as Record<string, unknown>;
    if (!shortText(kind)) return undefined;
    if (id !== undefined && !shortText(id)) return undefined;
    if (label !== undefined && !shortText(label)) return undefined;
    if (href !== undefined && !(shortText(href) && EVIDENCE_HREF.test(href))) return undefined;
    // 화면을 여는 근거는 이름(범위)이 있어야 한다. 화면도 id 도 없으면 가리키는 것이 없다.
    if (href !== undefined ? label === undefined : id === undefined) return undefined;
    const cleanParams = params === undefined ? undefined : normalizeEvidenceParams(params);
    if (params !== undefined && (cleanParams === undefined || href === undefined)) return undefined;
    out.push({
      ...(href !== undefined ? { href } : {}),
      ...(id !== undefined ? { id } : {}),
      kind,
      ...(label !== undefined ? { label } : {}),
      ...(cleanParams !== undefined ? { params: cleanParams } : {}),
    });
  }
  return out;
}

/** 건너뛸 줄 수. 없으면 0, 0 이상의 정수가 아니면 null(invalid). */
export function normalizeOffset(raw: unknown): number | null {
  if (raw === undefined) return 0;
  return typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0 && raw <= YURA_CHAT_LIMITS.offsetMax ? raw : null;
}

export function clampLimit(raw: unknown, fallback: number, max: number): number {
  const n = typeof raw === "number" && Number.isFinite(raw) ? Math.floor(raw) : fallback;
  return Math.min(Math.max(n, 1), max);
}
