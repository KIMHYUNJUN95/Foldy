/**
 * 유라 「업무 개선 제안」 묶음(Y5-6b-2) — 보낸 · 받은 · 참조된 제안 목록과 한 건. 읽기만.
 *
 * - **회사가 켠 기능에만 있다**(새 회사의 기본은 꺼짐). 꺼진 회사에서 직접 불러도 실행 전에 거절한다.
 * - 보이는 범위 = 화면. 보낸 · 받은 · 참조된 사람에게만 — `suggestion.manage_any` 는 화면에서도 회사 전체가 「받은」 칸에 보여 그대로 따르고, 그렇다고 알린다.
 * - 글(제목 · 본문 · 댓글 · 이름 · 분류 · 사유 · 건물 · 방)은 `material` 안에만 — 로더가 가리고 여기서 자른다. 사진은 수만.
 * 문서: docs/product/51c-yura-actions-plan.md §8-1 「Y5-6b-2 에서 정한 세부」.
 */
import { sessionHasFeature } from "@/config/features";
import { hasOrganizationContext } from "@/lib/session-context";
import { isUuid, type YuraEvidenceRef } from "../chat/chat-model";
import { refuse } from "./core-bundle";
import { YURA_MATERIAL_NOTE } from "./guest-messages-bundle";
import { cleanLabel, cutText } from "./outside-text";
import type { YuraSuggestionBox, YuraSuggestionRow } from "./suggestions-types";
import type { YuraBundle, YuraTool, YuraToolContext, YuraToolResult } from "./types";

/** 목록 도구가 넘기는 줄 수 · 한 건에서 넘기는 댓글 수(최근 것). 나머지는 수만. */
export const SUGGESTIONS_LIST_MAX = 20;
export const SUGGESTIONS_COMMENTS_MAX = 30;
/** 목록의 본문 앞부분 · 한 건의 본문 · 댓글과 사유 · 제목 · 이름의 글자 상한. */
export const SUGGESTIONS_PREVIEW_MAX = 160;
export const SUGGESTIONS_BODY_MAX = 4000;
export const SUGGESTIONS_NOTE_MAX = 500;
export const SUGGESTIONS_TITLE_MAX = 120;
export const SUGGESTIONS_NAME_MAX = 40;

const BOXES = ["sent", "received", "referenced"] as const satisfies readonly YuraSuggestionBox[];
const READ = { capability: "own", guard: "loader", outside: "none", permissionSource: "own", risk: "read", secretOutput: false } as const;

const compact = <T extends Record<string, unknown>>(row: T) =>
  Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null && value !== undefined && value !== "" && value !== false && value !== 0)) as Partial<T>;

/** 바깥 글 — 칸마다 `[글, 상한]`. 잘렸으면 `<칸>Cut: true`. 글이 하나도 없으면 칸 자체가 없다. */
function material(fields: Record<string, readonly [string | null | undefined, number]>) {
  const out: Record<string, string | true> = {};
  for (const [key, [raw, max]] of Object.entries(fields)) {
    if (!raw) continue;
    const { cut, text } = cutText(raw, max);
    if (!text) continue;
    out[key] = text;
    if (cut) out[`${key}Cut`] = true;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
const oneLine = (text: string) => cleanLabel(text);

function gate(input: Record<string, unknown>, ctx: YuraToolContext, allowed: readonly string[]): YuraToolResult | null {
  if (!hasOrganizationContext(ctx.session) || !sessionHasFeature(ctx.session, "suggestions")) return refuse("no_permission");
  if (Object.keys(input).some((key) => !allowed.includes(key))) return refuse("invalid_input");
  return null;
}

/** 제안함은 PC 화면이 없다 — PC 에서는 링크 없이 근거만. */
const evidence = (ctx: YuraToolContext, row: { id: string; title: string }): YuraEvidenceRef => ({
  id: row.id,
  kind: "suggestions",
  label: cutText(cleanLabel(row.title), SUGGESTIONS_TITLE_MAX).text || "–",
  ...(ctx.surface === "mobile" ? { href: `/mobile/suggestions/${row.id}` } : {}),
});

const texts = (row: Pick<YuraSuggestionRow, "author" | "recipient" | "title">) => ({
  author: [oneLine(row.author), SUGGESTIONS_NAME_MAX] as const,
  recipient: [oneLine(row.recipient), SUGGESTIONS_NAME_MAX] as const,
  title: [oneLine(row.title), SUGGESTIONS_TITLE_MAX] as const,
});

const RUN = {
  my_suggestions: async (input, ctx, loaders) => {
    const denied = gate(input, ctx, ["box", "activeOnly"]);
    if (denied) return denied;
    const box = input.box === undefined ? "sent" : BOXES.find((value) => value === input.box);
    if (!box || (input.activeOnly !== undefined && typeof input.activeOnly !== "boolean")) return refuse("invalid_input");
    const activeOnly = input.activeOnly === true;
    const found = await loaders.suggestionsList(ctx.session, { activeOnly, box, limit: SUGGESTIONS_LIST_MAX });
    return {
      data: {
        ...compact({
          activeOnly,
          companyWide: found.companyWide && box === "received",
          countsUnknown: found.rows.some((row) => row.commentCount === null || row.referenceCount === null),
          readCapped: found.readCapped,
        }),
        box,
        counts: found.counts,
        items: found.rows.map((row) => ({
          ...compact({ createdAt: row.createdAt, id: row.id, material: material({ ...texts(row), preview: [oneLine(row.body), SUGGESTIONS_PREVIEW_MAX] }), status: row.status }),
          // 0 도 뜻이 있다 — 모르면(null) 칸을 뺀다.
          ...(row.commentCount === null ? {} : { comments: row.commentCount }),
          ...(row.referenceCount === null ? {} : { references: row.referenceCount }),
        })),
        matched: found.matched,
        materialNote: YURA_MATERIAL_NOTE,
        omitted: Math.max(0, found.matched - found.rows.length),
      },
      evidence: found.rows.map((row) => evidence(ctx, row)),
      ok: true,
    };
  },

  suggestion: async (input, ctx, loaders) => {
    const denied = gate(input, ctx, ["id"]);
    if (denied) return denied;
    if (!isUuid(input.id)) return refuse("invalid_input");
    const found = await loaders.suggestionsOne(ctx.session, { commentsLimit: SUGGESTIONS_COMMENTS_MAX, id: input.id });
    if (!found) return refuse("not_found");
    const { suggestion } = found;
    return {
      data: {
        ...compact({
          canChangeStatus: found.canChangeStatus,
          createdAt: suggestion.createdAt,
          id: suggestion.id,
          images: found.imageCount,
          material: material({
            ...texts(suggestion),
            body: [suggestion.body, SUGGESTIONS_BODY_MAX],
            building: [oneLine(found.building), SUGGESTIONS_NAME_MAX],
            category: [oneLine(found.category), SUGGESTIONS_NAME_MAX],
            completionNote: [found.completionNote, SUGGESTIONS_NOTE_MAX],
            holdReason: [found.holdReason, SUGGESTIONS_NOTE_MAX],
            references: [found.references.map(oneLine).filter(Boolean).join(", "), SUGGESTIONS_PREVIEW_MAX],
            room: [oneLine(found.room), SUGGESTIONS_NAME_MAX],
          }),
          myRole: found.role,
          status: suggestion.status,
          updatedAt: found.updatedAt,
        }),
        commentItems: found.comments.map((comment) =>
          compact({
            at: comment.at,
            images: comment.imageCount,
            material: material({ author: [oneLine(comment.author), SUGGESTIONS_NAME_MAX], body: [comment.body, SUGGESTIONS_NOTE_MAX] }),
            mine: comment.mine,
            role: comment.role,
          }),
        ),
        commentsOmitted: Math.max(0, found.commentsTotal - found.comments.length),
        events: found.events.map((event) => compact({ at: event.at, material: material({ actor: [oneLine(event.actor), SUGGESTIONS_NAME_MAX] }), status: event.status })),
        materialNote: YURA_MATERIAL_NOTE,
      },
      evidence: [evidence(ctx, suggestion)],
      ok: true,
    };
  },
} satisfies Record<string, YuraTool["run"]>;

const TOOLS: readonly YuraTool[] = [
  {
    description: `Work improvement suggestions of one box: sent (default, written by the asker), received (addressed to the asker), referenced (the asker is copied in). sent and received are newest first; referenced is ordered by when the asker was copied in. Status: submitted, reviewing, on_hold, completed. counts per box: active = submitted or reviewing (what the screen shows first), all = every status; matched = rows passing activeOnly. companyWide = this person may handle every suggestion of the company, so received lists the whole company's, not only those addressed to them. countsUnknown = a row without comments or references has an unknown number, not zero. readCapped = some were not read. Up to ${SUGGESTIONS_LIST_MAX} rows; omitted = the rest.`,
    input_schema: {
      additionalProperties: false,
      properties: { activeOnly: { type: "boolean" }, box: { enum: BOXES, type: "string" } },
      type: "object",
    },
    name: "my_suggestions",
    action: "src/lib/suggestions-queries.ts#getSuggestionListData",
    ...READ,
    run: RUN.my_suggestions,
  },
  {
    description: `One suggestion in full (id from my_suggestions): body, status, hold reason, completion note, place, people copied in, status changes (events, oldest first) and comments, oldest first (latest ${SUGGESTIONS_COMMENTS_MAX}; commentsOmitted = older ones). myRole = the asker's place in it: author, recipient, referenced (copied in), or managerView (not involved; sees it only because they may handle every suggestion). Images are counts only. not_found = it does not exist or the asker cannot see it.`,
    input_schema: { additionalProperties: false, properties: { id: { type: "string" } }, required: ["id"], type: "object" },
    name: "suggestion",
    action: "src/lib/suggestions-queries.ts#getSuggestionDetail",
    ...READ,
    run: RUN.suggestion,
  },
];

/** 업무 개선 제안 — 회사가 켰을 때 회사 사람이면 누구나(본인이 관계된 것만). 등록부의 맨 뒤. */
export const YURA_SUGGESTIONS_BUNDLE: YuraBundle = {
  anyCapability: [],
  defaultLevel: "read",
  // 손님의 건의 · AI 답장 제안 · 청소 배정 제안 · 요금 제안은 다른 묶음의 일이다. 홑 「제안」 은 낱말로 쓰지 않는다.
  excludeKeywords: {
    en: ["reply", "replies", "price", "pricing", "rate", "assign", "guest"],
    ja: ["返信", "割り当て", "料金", "価格", "ゲスト", "お客", "客から", "客の声"],
    ko: ["답장", "배정", "가격", "요금", "후보", "손님", "고객", "게스트"],
  },
  excludeKeywordsWeakenScreen: true,
  excludeKeywordsYieldToSelf: true,
  featureKey: "suggestions",
  key: "suggestions",
  keywords: {
    en: ["improvement suggestion", "staff suggestion", "suggestion box", "new suggestion", "my suggestion", "suggestion i"],
    ja: ["改善提案", "業務改善", "受けた提案", "受け取った提案", "送った提案", "提案箱"],
    ko: ["제안함", "건의", "개선 제안", "보낸 제안", "받은 제안", "참조된 제안", "낸 제안", "올린 제안"],
  },
  screens: ["/mobile/suggestions"],
  summary: "Work improvement suggestions the asker sent, received or is copied in on, with comments and status changes (read only)",
  surfaces: ["admin", "mobile"],
  tools: TOOLS,
};
