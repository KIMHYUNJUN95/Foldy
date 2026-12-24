/**
 * 유라 「업무 개선 제안」 묶음(Y5-6b-2)의 로더 모양 — 제안 목록 · 제안 한 건.
 *
 * - 모든 로더는 **세션의 회사 · 세션의 사람**이 화면에서 보는 것만 읽는다 — 보낸 · 받은 · 참조된 제안(사람을 고르는 인자가 없다).
 * - **아무것도 바꾸지 않는다**(상태 · 댓글 · 서명 주소 만들기를 부르지 않는다).
 * - 글(제목 · 본문 · 댓글 · 이름 · 보류 사유 · 완료 메모 · 건물 · 방)은 로더가 가린 뒤 넘긴다 — 도구는 자르기만 한다.
 * - 사진은 수만 넘긴다(주소 · 저장 경로 없음). 사람 id · 건물 id 는 넘기지 않는다.
 * - 읽기 실패는 던진다(도구 실행기가 `failed` 로 바꾼다). `null` = 없거나 이 사람에게 보이지 않는다.
 */
import type { AppSession } from "@/lib/session";

export type YuraSuggestionBox = "sent" | "received" | "referenced";

export type YuraSuggestionRow = {
  id: string;
  status: string;
  title: string;
  /** 가린 본문 전체 — 목록 도구는 앞부분만, 한 건 도구는 길게 자른다. */
  body: string;
  author: string;
  recipient: string;
  /** 참조된 사람 수 · 댓글 수. `null` = 모른다(화면 본체가 읽기 실패를 삼켰거나 한 번에 읽는 줄 수를 넘었다) — 0 으로 읽지 않는다. */
  referenceCount: number | null;
  commentCount: number | null;
  createdAt: string;
};
export type YuraSuggestionsArgs = { box: YuraSuggestionBox; activeOnly: boolean; limit: number };
export type YuraSuggestions = {
  rows: YuraSuggestionRow[];
  /** 거르기를 통과한 제안 수(`rows` 는 그중 앞의 `limit` 개). */
  matched: number;
  /** 칸별 수 — `active` = 접수 · 검토 중(화면이 처음에 거르는 상태), `all` = 모든 상태. */
  counts: Record<YuraSuggestionBox, { active: number; all: number }>;
  /** 받은 칸이 회사 전체의 제안이다(회사의 제안을 모두 다루는 권한 — 화면과 같다). 이 사람이 받는 사람이라는 뜻이 아니다. */
  companyWide: boolean;
  /** 한 번에 읽는 줄 수(1,000)를 넘어 오래된 것을 읽지 못했다. */
  readCapped: boolean;
};

export type YuraSuggestionComment = { author: string; role: string; body: string; mine: boolean; at: string; imageCount: number };
export type YuraSuggestionEvent = { actor: string; status: string; at: string };
export type YuraSuggestionDetail = {
  suggestion: Omit<YuraSuggestionRow, "referenceCount" | "commentCount">;
  /** 이 사람의 자리(author · recipient · referenced · managerView = 관계는 없고 회사의 제안을 모두 다루는 권한으로만 본다) · 상태를 바꿀 수 있는지. */
  role: string;
  canChangeStatus: boolean;
  category: string;
  holdReason: string;
  completionNote: string;
  building: string;
  room: string;
  imageCount: number;
  updatedAt: string;
  references: string[];
  /** 최근 `commentsLimit` 개(오래된 순). */
  comments: YuraSuggestionComment[];
  commentsTotal: number;
  events: YuraSuggestionEvent[];
};

export type YuraSuggestionsLoaders = {
  suggestionsList: (session: AppSession, args: YuraSuggestionsArgs) => Promise<YuraSuggestions>;
  suggestionsOne: (session: AppSession, args: { id: string; commentsLimit: number }) => Promise<YuraSuggestionDetail | null>;
};
