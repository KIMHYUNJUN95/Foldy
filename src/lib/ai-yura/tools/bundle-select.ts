import { sessionHasFeature } from "@/config/features";
import type { AppSession } from "@/lib/session";
import type { YuraMessageContext } from "../chat/chat-model";
import { yuraLevelAllows } from "./bundle-levels";
import { YURA_BUNDLES, YURA_CORE_BUNDLE_KEY } from "./registry";
import type { YuraBundle, YuraBundleLevel, YuraSurface, YuraTool, YuraToolDefinition } from "./types";

/**
 * 질문마다 어떤 묶음을 싣는가(Y5-0) — 문서 51c §2-3. 순수하다(DB · 네트워크 없음).
 *
 * 1. 핵심 묶음은 늘 싣는다 — 단, 회사가 「사용 안 함」으로 끈 업무의 핵심 도구는 뺀다(`followsBundle`).
 * 2. 첫 고르기는 공짜로: 질문의 낱말 + 보고 있는 화면. 질문 하나에 최대 2개.
 * 3. 모자라면 모델이 `load_bundle(key)` 로 더 싣는다 — 지시문에 「이 사람이 쓸 수 있는 묶음」이 한 줄씩 있다.
 * 4. 대화 안에서는 **더하기만** 한다. 순서는 등록부 순서로 고정(캐시가 깨지지 않게).
 * 5. 목록에 올리기 전에 거른다: 회사 스위치 꺼짐 · 기능 스위치 꺼짐 · `anyCapability` 하나도 없음 · `allCapability` 중 하나라도 없음 · 이 화면 쪽이 아님 · 지원 보기 ·
 *    모으는 묶음(`combines`)인데 모을 묶음이 하나도 안 열림.
 *    **걸러진 묶음은 이름도 모델에 보이지 않는다.**
 */

export const YURA_LOAD_BUNDLE_TOOL = "load_bundle";
export const YURA_FIRST_PICK_MAX = 2;
/** 화면이 그 묶음의 것이면 낱말 몇 개가 맞은 것으로 칠지. */
const SCREEN_SCORE = 2;
/** 빼는 낱말에 걸린 묶음(`excludeKeywordsWeakenScreen`)의 화면 점수 — 낱말 한 개(1)보다 낮다. */
const WEAK_SCREEN_SCORE = 0.5;

/** 회사의 기능 스위치(D11)가 이 묶음을 허락하는가. */
export const yuraBundleFeatureOn = (session: AppSession, bundle: YuraBundle): boolean => !bundle.featureKey || sessionHasFeature(session, bundle.featureKey);

/** 이 사람 · 이 화면 쪽에서 실을 수 있는 묶음(핵심 묶음 제외, 등록부 순서). */
export function loadableYuraBundles(
  input: { session: AppSession; surface: YuraSurface; levels: ReadonlyMap<string, YuraBundleLevel> },
  bundles: readonly YuraBundle[] = YURA_BUNDLES,
): YuraBundle[] {
  // 지원 보기(운영자가 고객 회사를 들여다보는 세션)에는 묶음이 없다.
  if (input.session.supportMode) return [];
  const capabilities: readonly string[] = input.session.capabilities;
  const open = bundles.filter((bundle) => {
    if (bundle.key === YURA_CORE_BUNDLE_KEY) return false;
    if ((input.levels.get(bundle.key) ?? "off") === "off") return false;
    if (!yuraBundleFeatureOn(input.session, bundle)) return false;
    if (bundle.anyCapability.length > 0 && !bundle.anyCapability.some((key) => capabilities.includes(key))) return false;
    if (bundle.allCapability && !bundle.allCapability.every((key) => capabilities.includes(key))) return false;
    return bundle.surfaces.includes(input.surface);
  });
  // 모으는 묶음은 모을 묶음이 하나라도 열려 있어야 있다.
  return open.filter((bundle) => !bundle.combines || open.some((item) => bundle.combines?.includes(item.key)));
}

const normalize = (text: string) => text.normalize("NFKC").toLowerCase();
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 화면 주소가 그 화면이거나 그 아래인가 — 경로 경계로 본다(`/admin/cleaning` 이 `/admin/cleaning-assign` 에 맞지 않게). */
const onScreen = (path: string | undefined, screen: string) => path !== undefined && (path === screen || path.startsWith(`${screen}/`) || path.startsWith(`${screen}?`));

/**
 * 질문이 묻는 사람 본인을 가리키는가 — 낱말의 경계를 지킨다(「안내」 「하나」 「나중」 「제출」 「저녁」 「내일」 「mystay」 는 아니다).
 * ko: 띄어 쓴 「내 · 내가 · 나 · 나는 · 난 · 나도 · 나의 · 나한테 · 제 · 제가 · 저는 · 저도 · 저의 · 저한테」. 홑 「저」 · 「전」 은 「저 손님」 「전 직원」 과 가를 수 없어 뺀다.
 * ja: 私 · 自分 · 僕 · 俺 · わたし(띄어쓰기가 없어 글자로 본다). en: 낱말 I · my · mine · myself.
 */
const SELF_KO = /(?:^|[\s,.?!~…「」"'(])(?:내|내가|나|나는|난|나도|나의|나한테|제|제가|저는|저도|저의|저한테)(?=$|[\s,.?!~…」"')])(?!\s*(?:손님|고객|게스트|팀|직원|부하))/;
const SELF_JA = /(?:私|自分|僕|俺|わたし)(?!の?(?:ゲスト|お客|チーム|スタッフ|部下|従業員))/;
const SELF_EN = /(?:^|[^a-z0-9])(?:i|my|mine|myself)(?![a-z0-9])(?!\s+(?:guest|team|staff|employee|crew))/;
/** 부탁의 머리말(「I want to see …」)의 I 는 본인 것이라는 뜻이 아니다 — 문장 맨 앞에서만 뗀다(「What do I need to check today?」 는 본인 일). */
const ASK_EN = /^\s*i(?:'d like| would like| want| need) to (?:see|review|check|approve|know)(?![a-z])/;
/** 본인 표시가 있어도 본인 일이 아닌 말 — 결재할 것 · 관리자가 봐야 할 신청 · 「나 말고」. 「신청한」 이 있으면 본인이 낸 것이다(「내가 신청한 연차 승인할 때까지」). */
const NOT_OWN = /승인할|결재할|말고|以外|to approve|(?:私|自分|僕|俺|わたし)が承認(?:する|すべき|しな)|(?:봐야|확인할|확인해야|검토할|검토해야|처리할|처리해야)\s*(?:할\s*)?(?:정정|연차|휴가|교통비|근태)|(?:確認|処理|対応)(?:すべき|する|しないといけない)(?:修正申請|休暇申請|有給|交通費|勤怠)/;
const OWN_REQUEST = /신청한|申請した/;
/** `question` 은 `normalize` 를 거친 글. 본인 표시 바로 뒤가 손님이면(「내 손님」 「my guest」) 본인 표시로 치지 않는다. */
export const yuraQuestionRefersToSelf = (question: string) =>
  (OWN_REQUEST.test(question) || !NOT_OWN.test(question)) && (SELF_KO.test(question) || SELF_JA.test(question) || SELF_EN.test(question.replace(ASK_EN, " ")));

function bundleScore(bundle: YuraBundle, question: string, context: YuraMessageContext | null): { score: number; sure: boolean } {
  // 한국어 · 일본어는 띄어쓰기에 기대지 않는다(조사 · 붙여 쓰기). 영어는 낱말의 앞에서만 맞춘다("rate" 가 "separate" 에 맞지 않게).
  const hits = (words: { ko: readonly string[]; ja: readonly string[]; en: readonly string[] }, text = question) =>
    [...words.ko, ...words.ja].filter((word) => text.includes(normalize(word))).length +
    words.en.filter((word) => new RegExp(`(^|[^a-z0-9])${escapeRegExp(normalize(word))}`).test(text)).length;
  // 빼는 낱말이 있으면 낱말로는 고르지 않는다(화면 점수는 남는다). 본인 것만 읽는 묶음은 본인을 가리키는 말이 있으면 빼는 낱말을 보지 않는다.
  const { softExclude } = bundle;
  const softExcluded = () => {
    if (!softExclude || hits(softExclude.words) === 0) return false;
    const rest = [...softExclude.words.ko, ...softExclude.words.ja].reduce((text, word) => text.replaceAll(normalize(word), " "), question);
    return hits(softExclude.unless, rest) === 0;
  };
  const excluded = (bundle.excludeKeywords !== undefined && hits(bundle.excludeKeywords) > 0 && !(bundle.excludeKeywordsYieldToSelf && yuraQuestionRefersToSelf(question))) || softExcluded();
  const whoseWords = yuraQuestionRefersToSelf(question) ? bundle.keywordsWhenSelf : bundle.keywordsWhenNotSelf;
  const whoseHits = whoseWords ? hits(whoseWords) : 0;
  const patternHits = excluded ? 0 : (bundle.keywordPatterns ?? []).filter((pattern) => pattern.test(question)).length;
  let score = excluded ? 0 : hits(bundle.keywords) + patternHits + whoseHits;
  if (context && bundle.screens?.some((screen) => (screen.startsWith("/") ? onScreen(context.path, screen) : context.kind === screen))) score += excluded && bundle.excludeKeywordsWeakenScreen ? WEAK_SCREEN_SCORE : SCREEN_SCORE;
  return { score, sure: patternHits > 0 && bundle.keywordPatternsKeepSlot === true };
}

/** 이 질문에 새로 실을 묶음(최대 2개). 이미 실은 것은 세지 않는다. 점수가 같으면 등록부 순서. 물음의 꼴이 분명한 묶음(`keywordPatternsKeepSlot`)은 밀려도 둘째 자리에 싣는다. */
export function pickYuraBundles(input: { question: string; context: YuraMessageContext | null }, loadable: readonly YuraBundle[], already: ReadonlySet<string> = new Set()): string[] {
  const question = normalize(input.question);
  const ranked = loadable
    .filter((bundle) => !already.has(bundle.key))
    .map((bundle, order) => ({ key: bundle.key, order, ...bundleScore(bundle, question, input.context) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order);
  const sure = ranked.findIndex((item) => item.sure);
  if (sure >= YURA_FIRST_PICK_MAX) ranked.splice(YURA_FIRST_PICK_MAX - 1, 0, ranked[sure]!);
  return ranked.slice(0, YURA_FIRST_PICK_MAX).map((item) => item.key);
}

/**
 * 이번 질문을 시작할 때 실려 있는 묶음: 이 대화의 지난 질문들이 고른 것(같은 규칙으로 다시 계산 — 더하기만) + 이번 질문이 고른 것.
 * 저장하는 상태가 없으므로, 같은 대화 · 같은 권한이면 앞부분이 늘 같다.
 */
export function initialYuraBundles(
  input: { history: ReadonlyArray<{ role: "user" | "assistant"; content: string; context: YuraMessageContext | null }>; question: string; context: YuraMessageContext | null },
  loadable: readonly YuraBundle[],
): Set<string> {
  const loaded = new Set<string>();
  const turns = [...input.history.filter((message) => message.role === "user"), { content: input.question, context: input.context }];
  for (const turn of turns) for (const key of pickYuraBundles({ context: turn.context, question: turn.content }, loadable, loaded)) loaded.add(key);
  return loaded;
}

/** 모델에 실을 도구: 핵심 → 실은 묶음(등록부 순서). 회사 스위치 값이 허락하는 위험까지만 — 핵심 도구는 자기가 따르는 묶음의 값도 본다(등록부에 없는 묶음이면 막지 않는다). */
export function yuraLoadedTools(loaded: ReadonlySet<string>, levels: ReadonlyMap<string, YuraBundleLevel>, bundles: readonly YuraBundle[] = YURA_BUNDLES): YuraTool[] {
  return bundles
    .filter((bundle) => bundle.key === YURA_CORE_BUNDLE_KEY || loaded.has(bundle.key))
    .flatMap((bundle) =>
      bundle.tools.filter(
        (tool) => yuraLevelAllows(levels.get(bundle.key) ?? "off", tool.risk) && (!tool.followsBundle || yuraLevelAllows(levels.get(tool.followsBundle) ?? "read", tool.risk)),
      ),
    );
}

/** 「묶음 더 싣기」 도구 — 실을 수 있는 묶음이 하나라도 있을 때만 모델에 보낸다. 이름 목록(enum)을 넣지 않아 사람마다 같은 글이다. */
export const YURA_LOAD_BUNDLE_DEFINITION: YuraToolDefinition = {
  description:
    "Add one more tool bundle from the <bundles> list when the tools you already have cannot answer the question. Give the bundle key exactly as listed. Its tools become available right away, then use them to answer.",
  input_schema: {
    additionalProperties: false,
    properties: { key: { description: "Bundle key from the <bundles> list.", type: "string" } },
    required: ["key"],
    type: "object",
  },
  name: YURA_LOAD_BUNDLE_TOOL,
};

/** 지시문의 바뀌는 부분에 넣는 「쓸 수 있는 묶음」 줄들. 실을 수 있는 묶음이 없으면 빈 목록(아무것도 더하지 않는다). */
export function yuraBundleListLines(loadable: readonly YuraBundle[]): string[] {
  if (loadable.length === 0) return [];
  return [
    `More tools exist in bundles. The block below lists every bundle this person may use, one per line as "key: what it covers". When the tools you have cannot answer, call ${YURA_LOAD_BUNDLE_TOOL} with one key before saying you cannot check. Never mention bundles or keys in your answer.`,
    "<bundles>",
    ...loadable.map((bundle) => `- ${bundle.key}: ${bundle.summary}`),
    "</bundles>",
  ];
}
