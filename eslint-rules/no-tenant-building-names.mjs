// 0-D ② 가드 — 고객 1번(우리 회사) 건물 이름 · 키를 `src/` 코드에 글자로 박지 않는다(CLAUDE.md 규칙 11).
// 건물은 회사 데이터(`buildings` 표 → `src/lib/buildings/catalog.ts`)에서 읽는다. 문서: docs/engineering/17-appendix/17c-0D.md §②.
//
// 문자열 · 템플릿 · JSX 글자에서 아래 이름이 보이면 오류. 주석은 보지 않는다.
// 예외(eslint.config.mjs 의 ignores): 테스트 · 옛 표기 맞추기(`src/lib/room-label-normalization.ts`, 결정 5 — 회사 매처는 다음 단계) ·
// 사전(`src/lib/i18n.ts` — 예시 문구는 중립 이름으로 바꿨고, 남은 건 아래 ALLOWED_FILES 목록에 이유와 함께).

const PATTERNS = [
  // 한국어 · 일본어 표기
  /아라키초|가부키초|다카다노바바|오쿠보[ABC]?|(?<![가-힣])사노(?![가-힣])/,
  /荒木町|歌舞伎町|高田馬場|大久保|佐野/,
  // 영어 표기 · 건물 키
  /\b(?:arakicho(?:[ _]?[ab])?|kabukicho|takadanobaba|okubo(?:[ _]?[abc])?|stay[ _]?ari)\b/i,
];

function hit(text) {
  return typeof text === "string" && PATTERNS.some((re) => re.test(text));
}

export const tenantBuildingNamesRule = {
  meta: {
    type: "problem",
    docs: { description: "고객 회사 건물 이름 · 키를 코드에 박지 않는다 — 건물 카탈로그(회사 데이터)에서 읽는다." },
    messages: {
      literal: "회사 건물 이름 · 키가 코드에 있습니다 — 건물 카탈로그(src/lib/buildings/catalog.ts)에서 읽으세요(0-D, CLAUDE.md 규칙 11).",
    },
    schema: [],
  },
  create(context) {
    const check = (node, text) => {
      if (hit(text)) context.report({ node, messageId: "literal" });
    };
    return {
      Literal(node) {
        if (typeof node.value === "string") check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value?.cooked ?? node.value?.raw);
      },
      JSXText(node) {
        check(node, node.value);
      },
    };
  },
};
