# AI Collaboration Rules

## Purpose

Foldy may be worked on with multiple AI tools such as Codex, Claude, Cursor, and others.

This document defines shared rules so all AI assistants follow the same project direction.

## Primary Rule

Before changing code, read the relevant Markdown documents.

Important docs:

- `README.md`
- `docs/planning/01-decision-log.md`
- `docs/planning/04-project-workflow.md`
- Relevant product documents in `docs/product`
- Relevant design documents in `docs/design`
- Relevant engineering documents in `docs/engineering`

## Commit · Push · Deploy Need User Confirmation (ABSOLUTE, 2026-10-26)

어느 세션이든 수정 · 기능 구현이 끝나도 **스스로 커밋 · 푸시 · 배포하지 않는다.** 결과와 검증(lint · build · 테스트 · 화면 확인)을
보고하고 사용자가 채팅에서 분명히 허락한 뒤에만 한다. 커밋 허락과 푸시 허락은 따로 받는다.
배포에는 `main` 푸시(Vercel 자동 배포) · Vercel 배포 · 운영 Supabase 마이그레이션 적용 · 데이터 변경 · 앱 스토어 빌드 업로드가 모두 들어간다.
허락은 그 작업 한 번에만 유효하다. 자세한 규칙은 `CLAUDE.md` Highest Priority Rules 10.

## Documentation Must Stay Updated

Any AI that changes behavior, UI, data structure, permissions, or workflow must update the related Markdown docs.

Mandatory order for every change cycle:

```txt
1. Update relevant Markdown docs first (or at minimum in the same cycle before completion)
2. Implement code to match the documented direction
3. Run verification (lint/build/tests)
4. Re-sync docs if implementation-level details changed during coding
```

No feature work is considered complete until docs and code are aligned.

Additional completion rule:

- Every completed task must update the related Markdown docs in the same work cycle.
- "The code is done, docs later" is not an acceptable completion state.
- If coding changed the implementation details, the docs must be reconciled again before the task is closed.

Examples:

- New field added to maintenance request -> update maintenance workflow doc.
- Role permission changed -> update user roles and decision log.
- UI navigation changed -> update mobile/admin navigation docs.
- Tech stack changed -> update engineering docs and decision log.
- Notification changed -> update notification design doc.

## Do Not Invent Against Existing Decisions

AI assistants must not silently override confirmed decisions.

If a confirmed decision seems wrong:

```txt
1. Explain the concern
2. Propose a change
3. Wait for user confirmation
4. Update decision log if changed
```

## Current Confirmed Direction

Key confirmed decisions:

- PWA-first MVP
- Next.js App Router + TypeScript
- Supabase Auth/PostgreSQL/Storage/RLS
- Vercel deployment
- Korean/Japanese/English from the first implementation
- Warm-ivory operational UI, deep navy accent, selective Apple-inspired Liquid Glass surfaces, and strong readability
- Light mode only (dark mode deferred until post-launch; removed 2026-06-08)
- Beds24 webhook integration
- Mobile and admin web in one product
- Organization-based multi-tenant structure

## Code Style Principles

When implementation begins:

- Use TypeScript.
- Avoid hardcoded UI strings.
- Use i18n keys for all visible UI text. An automated guard (`npm run check:i18n`, part of `npm test`) fails on hardcoded Korean/Japanese/Kanji literals under `src/app` / `src/components`; legitimate domain data must use an `i18n-ignore` directive with justification.
- This applies to **all feature additions and all feature modifications without exception**.
- Do not ship or stage a feature with Korean-only hardcoded UI copy on the assumption that translation
  can be added later.
- New UX must be **multilingual by design from the first implementation pass**: `ko`, `ja`, and `en`
  must be added together for visible copy.
- Use shared types where possible.
- Keep permissions enforced server-side/database-side, not only in UI.
- Keep mobile PWA and admin web behavior role-aware.
- Prefer small, testable modules.
- Implement code in line with the documented Foldy project flow (`docs/planning/04-project-workflow.md`).
- Do not skip planning/flow constraints even under fast iteration; code quality and workflow consistency are both required.
- If implementation pressure conflicts with the documented flow, pause and update docs/decision log first, then continue coding.

## Project-Flow-First Coding Rule

All assistants must treat the project workflow as an implementation contract, not a reference note.

- Required baseline sequence: `Plan -> Design -> Document -> Implement -> Test -> Review -> Update documentation`.
- For bug-fix hotpaths, investigation and patching can be immediate, but final output must still include doc sync in the same cycle.
- Any behavior that diverges from current docs must be documented before the cycle is closed.

## Design Principles

- Follow Stitch designs when provided.
- Keep Liquid Glass readable and selective.
- Support light mode only (dark mode deferred until post-launch).
- Check Korean, Japanese, and English text lengths.
- Do not prioritize decoration over operational clarity.

### Mandatory Mobile Design Consistency (Hard Rule)

- This rule is mandatory and non-optional.
- Any change to `/mobile/*` must preserve one coherent mobile system: warm-ivory canvas/chrome, cream-white content surfaces, strong readability, and selective Apple-style Liquid Glass accents.
- Liquid Glass is not a full-screen treatment. Use it for floating navigation, bottom sheets, overlays, cards, chips, or other surfaces where translucency improves perceived quality without reducing clarity.
- `MobileShell` is the shared behavior baseline: scroll-aware top chrome, three-line hamburger menu trigger with a shorter middle line, full-screen slide-in side menu, notification bell, and the current warm-ivory bottom-attached tab bar with center FAB.
- Top bar, bottom tab bar, and bottom-sheet behavior must stay unified across the app unless an explicit documented design decision says otherwise.
- Bottom sheets must use the shared iPhone-style dismissal pattern: drag down from the top touch area / handle, or tap the empty scrim area to dismiss.
- Mixed visual quality between mobile tabs is not acceptable. If consistency is not achieved, the task is incomplete.

### Mandatory Admin Dashboard Design Consistency (Hard Rule)

- This rule is mandatory and non-optional.
- Any change to `/admin/*` must preserve one coherent desktop operations-console system.
- Repeated admin-dashboard patterns are shared contracts, not page-specific inventions.
- Calendar chrome, date pickers, month/week navigation, filter bars, search rows, summary cards, tables,
  status chips, action bars, empty states, loading states, error states, pagination, and right detail
  panels must stay visually and interaction-wise unified across dashboard pages.
- If a page needs a new shared pattern, define it for reuse and extend the dashboard language; do not
  create a one-off page-only control set when an existing pattern can be adapted.
- Calendar/date-selection UX must be especially consistent across attendance, reservations, roster,
  payroll, and any future admin pages. The same concept should not appear with different structure,
  spacing, or interaction rules unless there is an explicit documented reason.
- Multilingual support is part of the design contract. Shared dashboard components must be checked for
  `ko`, `ja`, and `en`, including longer labels in table headers, date controls, filter buttons, empty
  states, and action areas.
- Mixed density, inconsistent spacing, and page-by-page divergence in core admin controls are treated as
  incomplete work.

## Data and Permission Principles

- Every business record must belong to an organization.
- Do not leak data across organizations.
- Use role-based permissions.
- Part-time Staff can create/view requests but cannot change statuses.
- Order request processing is office-level.
- Price/revenue data should not be shown in Foldy MVP.

## Communication Rule

When an AI makes a change, it should summarize:

- What changed
- Which files changed
- Whether docs were updated
- What remains undecided

## Red Flag Rule

Stop and ask before:

- Changing the selected tech stack
- Changing role permissions
- Changing data deletion behavior
- Adding paid services
- Adding Apple Developer / Google Play dependency
- Changing multilingual strategy
- Changing PWA-first direction

## 설치된 스킬 적극 사용 (ABSOLUTE, 2026-10-27 사용자 지시)

- 구현 · 수정할 때는 항상 그 작업에 맞는 설치된 스킬을 `Skill` 도구로 실제 호출해서 쓴다(생각만 하고 넘어가지 않기).
- 화면 작업은 디자인 스킬(frontend-design · emil-design-eng · ui-ux-pro-max · apple-design-review · hallmark), React 코드는
  vercel-react-best-practices, DB · RLS 는 supabase 스킬, 버그는 investigate, 리뷰 · 정리는 code-review · simplify, 확인은 qa · run.
- 보고에 쓴 스킬을 적는다. 맞는 스킬이 없으면 없다고 적는다.
- 자세한 목록은 `CLAUDE.md` → 「Use installed skills actively」.

## 세션 시작 자동 주입 훅 (2026-10-28, 사용자 지시)

`CLAUDE.md` 와 메모리 목록은 세션마다 자동으로 들어오지만, 「먼저 읽을 문서」와 「스킬 호출」은 자동이 아니라서 훅으로 보강한다.

- **위치**: 사용자 설정 `~/.claude/settings.json` 의 `SessionStart` · `UserPromptSubmit` 훅 → `~/.claude/hooks/foldy-hook.sh`.
  `.claude/` 는 `.gitignore` 이고 세션 작업 트리(`.claude/worktrees/*`)에 프로젝트 설정이 없어서, 모든 세션에 걸리도록 사용자 설정에 두었다.
  스크립트가 작업 경로에 `Foldy` 가 없으면 아무것도 하지 않으므로 다른 프로젝트에는 영향이 없다.
- **SessionStart**: `docs/planning/00-session-start.md`(2KB 안팎의 요약 — 작업 종류별 먼저 읽을 문서 · 어기기 쉬운 규칙)를 컨텍스트에 넣는다.
- **UserPromptSubmit**: 매 요청마다 한 줄 리마인더(시작 확인 · 문서 읽기 · 스킬 호출 · 보고에 스킬과 커밋 상태).
- 한계: 훅은 내용을 넣어 줄 뿐 따르는 것까지 강제하지 못한다. 규칙을 바꾸면 `00-session-start.md` 도 같이 고친다(진행 상황은 적지 않는다 — 낡음).

## 모델 고르기 · 컨텍스트 토큰 아끼기 (2026-10-26, 사용자 지시 · 2026-11-15 3단계로 바꿈)

목적: 수정마다 **그 일에 맞는 가장 가벼운 모델**을 쓰고, 리드(메인 세션)의 컨텍스트에는 결론만 남겨 토큰 소모를 줄인다.
에이전트를 부를 때는 `model` 을 명시한다(생략하면 리드와 같은 무거운 모델로 돈다).

### 어떤 모델에 맡기나

> **2026-12-21 바뀜 — 모든 에이전트 Fable(최신판).** 사용자: 「에이전트 모델을 앞으로 페이블 5.3으로 바꿔줘 … 새로 업데이트
> 해서 나온 모델을 쓰도록」 → 「모든 에이전트 Fable」. Foldy 는 판매하는 제품이라 에이전트 비용보다 품질을 앞에 둔다.
> - 구현 · 리뷰 · 감사 · 찾기 · 문서 에이전트 모두 `model: "fable"`. 아래 3단계 표(Sonnet · Opus · Fable)는 2026-11-15 ~ 12-20 기록으로만 남긴다.
> - **버전은 고정하지 않는다.** `fable` 별칭은 설치된 Claude Code 가 아는 가장 새 Fable 로 돈다. 2026-12-21 Claude Code 를 2.1.352 → 2.1.353 으로
>   올렸지만 `claude-fable-5-3` 은 「모르는 모델」로 거절되고 `fable` 은 `claude-fable-5-2` 로 답한다 → **지금은 5.2, 5.3 이 Claude Code 에 들어오면
>   자동으로 5.3**. 확인: `claude update` 뒤 `claude -p --model fable "Reply only with your exact model id."`.
> - 설정: `env.CLAUDE_CODE_SUBAGENT_MODEL = "fable"` · `modelSettings` 에 `claude-fable-5-2` · `claude-fable-5-3`(압축 20만) · `.claude/agents/*.md` 14개 모두
>   `model: fable`(아래 에이전트 표의 모델 칸은 예전 값) · 질문마다 뜨는 리마인더 · Haiku 막는 훅 문구도 Fable 로.
> - 메인 세션은 작업을 시작할 때 `/model` 로 Fable 을 고른다(중간에 바꾸지 않는다).
> - Haiku 는 계속 쓰지 않는다.

**(2026-11-15 ~ 12-20 기록) 쓰는 모델은 Sonnet · Opus · Fable 세 가지뿐이다. Haiku 는 쓰지 않는다(2026-11-15 사용자 지시).**

설정으로 강제한다(`.claude/settings.json` — `.claude/` 는 gitignore 라 이 컴퓨터에만 있다):
- `env.CLAUDE_CODE_SUBAGENT_MODEL = "sonnet"` — 에이전트 정의에 모델이 없고 `model` 도 안 넘기면 리드 모델(Opus)이 아니라 **Sonnet** 으로 돈다.
  Opus · Fable 이 필요한 일은 `model` 을 직접 넘긴다. `.claude/agents/*.md` 에 적힌 모델(Opus 5 · Sonnet 9)은 그대로 우선한다.
- PreToolUse(Agent) 훅 `~/.claude/hooks/foldy-hook.sh agent` — `model: "haiku"` 호출을 막고 다시 고르라고 알려 준다.
- 질문할 때마다 뜨는 리마인더에 모델 규칙 한 줄을 넣었다.

필요 없는 스킬 · 플러그인도 끈다(`.claude/settings.local.json`, 2026-11-15): 동영상 · 3D · 슬라이드 · iOS 네이티브 · Slack 앱
스킬 67개는 `skillOverrides: off`, Slack 플러그인은 `enabledPlugins: false`. superpowers 의 「1%라도 관련 있으면 스킬부터」는
CLAUDE.md 「Skills — the ones that fit」로 덮어쓴다 — 맞는 스킬만 부른다. 다시 쓰려면 해당 줄을 지우면 된다.

**2026-12-06 갱신:** `.claude/` 는 git 에서 빠져 있어 작업 트리에는 `settings.local.json` 이 없다. 그래서 꺼 둔 스킬 목록
을 전역 `~/.claude/settings.json` 으로 옮겼다. 단 개인 설정의 `skillOverrides` 는 **플러그인 스킬을 끄지 못한다**(Claude Code
2.1.337 확인) — 그래서 ecc 플러그인은 `enabledPlugins` 에서 통째로 끄고, 필요한 스킬 · 명령 65개(React · Supabase · Kotlin ·
판매 준비)와 리뷰 에이전트 5개만 `~/.claude/skills` · `commands` · `agents` 로 복사했다(ecc 업데이트는 따라가지 않음, ecc 훅 ·
chrome-devtools MCP 도 같이 꺼짐 — 되돌리려면 ecc 를 다시 켠다). `settings.local.json` 에는
Foldy 메인 폴더 전용(프로젝트 스킬과 겹치는 3개 · Slack/GitHub 플러그인 끄기)만 남는다. 에이전트 정의(`.claude/agents/`)의
예전 이름 StayOps · ivory/navy 색도 Foldy · 흰색/보라로 고쳤다. ecc 의 위험 명령 확인은 전역 훅
`~/.claude/hooks/danger-guard.sh` 가 대신한다 — 지우기 · 강제 푸시 · 되돌리기 · DB 지우기 명령 앞에서 사용자 확인을 받는다
(명령 글자만 보므로 설명 글에 그 단어가 들어가도 멈출 수 있다).

세션마다 읽히는 글도 줄였다(2026-11-15, 약 52KB → 32KB):
- 루트 `CLAUDE.md` 는 **짧은 판**(규칙마다 한두 줄, 32KB → 17KB). 원문 전체는 `docs/planning/21-claude-rules-detail.md` —
  해당 영역을 작업하기 전에 그 섹션을 연다. 규칙을 바꾸면 두 파일을 같이 고친다.
- 메모리 목록(`MEMORY.md`)에서 구현 · 배포가 끝난 시안 기록 29줄을 `completed-drafts.md` 한 줄로 묶었다(파일은 그대로).
- `.claude/settings.json`: 대화 압축 시점 40만 → 20만 토큰(`modelSettings.*.autoCompactWindow`), 에이전트 프롬프트 캐시 5분 → 1시간
  (`subagentPromptCacheTtl` — ③ 고치기에서 같은 에이전트를 다시 부를 때 처음부터 다시 읽지 않게).

| 모델 | 맡기는 일 | 예 |
|---|---|---|
| **Sonnet** (간단한 일 · 기본) | 정해진 답이 있는 읽기 · 기계적인 수정 · 범위가 분명한 한 영역의 구현 · 리뷰 | 파일 · 키 찾기(Explore), i18n ko/ja/en 빠짐 점검, 문서-코드 어긋남 목록, 문구 · 색 · 이름 바꾸기, lint 경고 고치기, 원인이 확인된 버그 수정, 한 화면 · 한 기능 구현, 영역별 코드 리뷰, 테스트 작성, 문서 갱신 |
| **Opus** (중요한 일) | 판단이 어렵거나 틀리면 피해가 큰 일 | 권한 · RLS · 조직 격리, 마이그레이션, Beds24, 급여 · 연차 계산, 원인 모를 디버깅, 여러 영역에 걸친 설계, 최종 회귀 리뷰, 보통 작업의 리드(작업 나누기 · 결과 합치기) |
| **Fable** (아주 어려운 일 · 가끔만) | Opus 로도 못 풀었거나 틀릴 가능성이 큰 일 | Opus 조사 뒤에도 원인이 안 잡히는 버그, 여러 영역을 크게 다시 짜는 설계, 동시성 · 데이터 무결성 문제, 틀리면 운영에 큰 피해가 나는 결정 |

- 헷갈리면 한 단계 아래 모델로 시작하고, 결과가 얕거나 틀리면 그 일만 위 모델로 다시 맡긴다.
- **Fable 은 가장 비싸다.** Opus 와 Fable 사이에서 헷갈리면 Opus 로 시작하고, 막힌 그 조각만 Fable 로 올린다.
  아주 어려운 작업 전체를 Fable 로 할 때는 메인 세션을 시작할 때 `/model` 로 고른다(중간에 바꾸지 않는다 — 아래 참고).
- 위험 영역(CLAUDE.md 「High-Risk Change Areas」)을 **고치는** 일은 Opus. 같은 영역을 **읽기만** 하는 점검은 Sonnet 으로 충분하다.
- **작업 중간에 모델을 바꾸지 않는다.** 메인 세션 모델(`/model`)은 작업을 시작할 때 정한다 — 중간에 바꾸면 대화 기록은 넘어가지만
  프롬프트 캐시가 모델별이라 그때까지의 대화 전체를 캐시 없이 다시 처리한다(길수록 비싸다).
- **가벼운 모델은 «처음부터 떼어 낼 수 있는 일»에만.** 새 에이전트는 모델과 상관없이 맥락 0 에서 시작해 필요한 파일을 다시 읽는다.
  짧은 지시만으로 끝나는 독립된 일(예: 이 폴더 i18n 점검)은 Sonnet 에 맡겨 이득이고, 리드가 이미 맥락을 쌓은 일의 후속을
  새 에이전트로 넘기면 읽기가 반복돼 오히려 손해다 — 그때는 리드가 직접 하거나 같은 에이전트에 `SendMessage` 로 이어서 맡긴다.

### 토큰을 아끼는 작업 방식

1. **넓게 읽는 일은 에이전트에게.** 여러 파일을 훑어야 하면 리드가 직접 읽지 말고 에이전트에 맡겨 결론만 받는다.
   한두 번 찾으면 끝나는 일(위치를 아는 파일 · 함수)은 리드가 직접 한다 — 에이전트를 부르는 비용이 더 크다.
2. **에이전트 지시는 좁고 구체적으로.** 맡는 파일(소유 범위) · 할 일 목록 · 하지 말 것 · 검증 명령 · 보고 형식을 적는다.
   병렬 에이전트는 파일이 겹치지 않게 나눈다(공용 `i18n.ts` 는 작은 Edit 만).
3. **보고는 짧게.** `path:line` · 한 줄 문제 · 수정 결과 · 검증 결과만. 코드 · diff 를 통째로 붙이지 않는다. 항목 수 상한을 둔다(예: 최대 15개).
4. **리드는 다시 읽지 않는다.** 에이전트가 확인한 내용을 리드가 같은 파일을 다시 열어 반복 확인하지 않는다 — 꼭 필요한 핵심 1~2건만 표본 확인.
5. **큰 파일은 부분만.** `i18n.ts`(2.5만 줄) · 큰 화면 파일은 통째로 읽지 말고 grep 으로 위치를 찾은 뒤 `offset/limit` 로 필요한 부분만 읽는다.
6. **명령 출력은 꼬리만.** build · test · lint 는 `| tail -n 20` 처럼 결과 줄만 본다.
7. **이어서 맡길 땐 같은 에이전트에게.** 같은 일의 후속은 새 에이전트 대신 `SendMessage` 로 이어서 — 이미 읽은 맥락을 다시 읽지 않게.
8. **빌드는 마지막에 한 번.** 병렬 에이전트는 `tsc` · eslint · 관련 테스트만 돌리고, `npm run build` 는 리드가 모두 끝난 뒤 한 번 돌린다(같은 트리에서 동시에 빌드하면 충돌).

## 에이전트 작업 흐름 (ABSOLUTE, 2026-11-03 사용자 지시)

목적: 모든 작업을 «쓰는 에이전트 ↔ 검사하는 에이전트»로 나눠, 쓴 사람이 자기 코드를 검사하지 않게 한다.
다만 단계마다 새 에이전트를 띄우면 맥락이 빠지고 토큰이 많이 들기 때문에, **판단이 필요한 검사만** 따로 둔다.
이 흐름으로 2026-10-01 「에이전트는 요청 시에만」 방침은 끝났다.

```
⓪ 계획 [리드]      문서 읽기 → 크기 정하기 → 쪼개기 · 파일 담당 → 사용자에게 「시작할까요?」
        ↓ 사용자가 「해」
① 구현 [에이전트]   코드 + 관련 문서 같이 · 바뀐 동작에 새 테스트 작성 · 스스로 tsc · lint · 바꾼 곳 테스트 통과 후 넘김
        ↓
② 독립 검사 [병렬 · 읽기 전용 · diff 만 받음]
   · 코드 리뷰(code-review)
   · 바뀐 곳에 맞는 감사 에이전트(i18n · RLS · 도쿄 시간 · Beds24 · 모바일 셸 · 마이그레이션 영향 · 이미지 업로드 · 문서 동기화)
   · 실제로 돌려 보기 — 화면: 폰/폴드/태블릿 × ko/ja/en(qa · run 스킬)
                       서버 · DB: 실제 역할로 읽기 · 쓰기(GRANT · RLS), 운영 DB 에는 쓰지 않음
        ↓ 문제 있음
③ 고치기 [①과 같은 에이전트, SendMessage 로 이어서] → 필요한 검사만 다시 (최대 2~3번)
        ↓
④ 마무리 [리드]     전체 npm test · npm run lint · npm run build → 결과 줄 보고 → 「커밋할까요?」 → 허락 뒤 리드가 직접 커밋
```

### 테스트 · 검증은 누가 하나

| 누가 | 하는 일 |
| --- | --- |
| **구현 에이전트** | 바뀐 동작의 테스트를 **새로 쓴다**(버그 수정은 실패하는 테스트를 먼저 쓰고 고친다 — `test-driven-development` 스킬). 넘기기 전 `tsc` · lint · 바꾼 곳 테스트 통과 |
| **독립 검사 에이전트** | 남이 쓴 코드를 리뷰하고 **실제로 돌려 본다**. 화면 변경 → 3폭 × 3언어 화면 확인. 서버 · DB 변경 → 실제 역할(service_role · 일반 사용자 · 알바)로 읽기 · 쓰기, 새 표는 GRANT 까지(2026-10 재류카드 R2 GRANT 누락 사고). 로컬 · 개발 환경만 쓰고 운영 DB 에는 쓰지 않는다 |
| **리드** | 커밋을 묻기 **전에** 전체 `npm test` · `npm run lint` · `npm run build` 를 돌리고, 통과 · 실패 줄을 그대로 보고에 적는다. 문서만 바뀌어도 diff 확인은 한다 |

### 단계별 규칙

| 단계 | 누가 · 모델 | 규칙 |
| --- | --- | --- |
| ⓪ 계획 | 리드(Opus) | CLAUDE.md Rule 8 — 사용자가 「해」 하기 전엔 구현 파일을 건드리지 않는다. 담당 파일이 겹치지 않게 나눈다 |
| ① 구현 | Frontend · Backend · Database · Design Engineer. Fable(2026-12-21 — 모든 에이전트) | 문서도 같이 고친다(무엇을 왜 바꿨는지 제일 잘 안다). 맞는 스킬을 `Skill` 로 호출. lint · tsc · 테스트를 스스로 통과시킨다 |
| ② 독립 검사 | 감사 에이전트 · 리뷰(Fable, 2026-12-21 — 모든 에이전트) | 읽기 전용. **diff 와 파일 위치만** 넘기고 리드의 결론 · 가설은 넘기지 않는다. 보고는 `path:line` 짧게 |
| ③ 고치기 | ①과 같은 에이전트 | 새 에이전트를 띄우지 않는다 — 맥락이 살아 있어 빠르다 |
| ④ 마무리 | 리드 | 전체 test · lint · build 는 리드가 마지막에 한 번(병렬 에이전트가 같은 트리에서 동시에 build 하면 충돌). 커밋 · 푸시 · 배포는 Rule 10 대로 따로따로 허락받는다. 커밋은 리드가 파일을 지정해 직접 한다 |

- **별도 «디버깅 에이전트»는 두지 않는다.** lint · build · 테스트는 누가 돌려도 결과가 같아 독립성이 필요 없다.
  원인을 모르는 버그를 조사할 때만 Debugging Specialist(Opus)를 ① 자리에 쓴다.
- **커밋 에이전트는 쓰지 않는다.** 아껴지는 게 거의 없고, 다른 세션이 같은 트리에서 일하는 환경에서 «내 파일» 맥락이
  빠지면 남의 파일을 커밋할 위험이 커진다.

### 작업 크기별

| 크기 | 기준 | 흐름 |
| --- | --- | --- |
| 소 | 파일 1~2개, 문구 · 색 · 한 줄 수정 | ① 하나 + ② 리뷰 하나 → ④ |
| 중 | 기능 · 화면 하나 | 위 전체 |
| 대 | 여러 영역에 걸친 기능 | ① 을 겹치지 않는 파일 단위로 병렬(각자 worktree) → 합친 뒤 ② · 반복 작업은 `.claude/workflows/` 저장 Workflow 로 |

보고에는 쓴 크기 · 에이전트 · 스킬 · 검사 결과 · 커밋 상태를 적는다.

## Project Guardrail Subagents (2026-06-22)

The repo ships **eight read-only Claude Code subagents** under `.claude/agents/` that automate the most common policy checks on every diff. They never write files; they only surface what's stale or unsafe.

| Agent | Triggers on | What it checks |
|---|---|---|
| `docs-sync-auditor.md` | Any code change | Which `docs/*.md` entries are now stale vs. the diff |
| `i18n-triple-locale-auditor.md` | New text / dictionary keys in `.tsx` | ko / ja / en presence in `src/lib/i18n.ts`; hardcoded strings |
| `mobile-shell-and-ios-pwa-reviewer.md` | `shell/*`, `layout.tsx`, `globals.css`, manifest | iOS Safari / standalone PWA regression checklist |
| `rls-and-org-isolation-auditor.md` | Server actions, queries, migrations | Org scope, service-role guards, RLS policies, role gates |
| `tokyo-timezone-scanner.md` | Any date/time logic change | UTC slicing that bypasses Tokyo helpers |
| `beds24-integration-safety-auditor.md` | `lib/beds24/*`, `api/beds24/*` | Polling regressions, secret leakage, webhook signature checks |
| `migration-impact-mapper.md` | New file under `supabase/migrations/` | Downstream impact on types / queries / docs |
| `image-upload-policy-checker.md` | New / modified image uploader | 5-vs-20 cap, `maxImages`, compression, storage paths |

Invoke explicitly (e.g. "run docs-sync-auditor on this diff") or let Claude Code auto-delegate based on the agent's `description` frontmatter. All agents are read-only (Read / Grep / Glob / `git diff` only). Anything they flag still requires a human to fix; they never edit code.

## Project Persona Expert Agents (실제 작업자, 2026-06-22)

가드 8개와 별개로, `.claude/agents/` 에는 **실제 코드 작업을 수행하는 6명의 전문가 페르소나**가 있습니다. 각 페르소나는 자기 도메인의 CLAUDE.md 룰을 강하게 알고 있고, 작업이 끝나면 자기 영역의 가드 에이전트를 스스로 호출합니다.

| 직원 | 책임 영역 | 도구 | 모델 |
|---|---|---|---|
| `backend-engineer.md` | Server actions (`src/app/**/actions.ts`), `src/lib/*`, API routes, Supabase 통합, 권한 게이트, 알림, Beds24 핸들러 | Read · Edit · Write · Bash · Grep · Glob | opus |
| `frontend-engineer.md` | React/TSX 페이지·컴포넌트, 모바일 셸 사용, 클라이언트 상태, i18n 연결, 폼 UX, App Router | Read · Edit · Write · Bash · Grep · Glob | sonnet |
| `design-engineer.md` | `globals.css`, 도메인 BEM 스타일시트, Tailwind 토큰, 모바일 셸 **시각 계약**(ivory+navy), BottomSheet 표준 | Read · Edit · Write · Grep · Glob | sonnet |
| `debugging-specialist.md` | 버그 재현·원인 격리·로그 분석·회귀 추적·lint/build 디버깅·최소 픽스 | Read · Edit · Bash · Grep · Glob | opus |
| `database-engineer.md` | `supabase/migrations/*`, RLS 정책, `src/types/database.ts`, Beds24 캐시 스키마, RPC/SECURITY DEFINER | Read · Edit · Write · Bash · Grep · Glob | opus |
| `product-docs-architect.md` | `docs/*` 전체 (planning / product / engineering), 결정 로그, current-status, 신규 기능 기획·요구사항 | Read · Edit · Write · Grep · Glob | sonnet |

### 가드와 페르소나의 협업

페르소나는 **일을 한다**. 가드는 **그 결과를 점검한다**. 페르소나의 시스템 프롬프트에는 자기 작업이 끝나면 어떤 가드를 자기가 호출해야 하는지 명시되어 있다 (예: `backend-engineer` → `rls-and-org-isolation-auditor` + `docs-sync-auditor`, `database-engineer` → `migration-impact-mapper` + `rls-and-org-isolation-auditor`).

### 자연어 호출 (한국어 OK)

자동 위임 트리거가 한국어 표현도 포함하도록 작성되었습니다. 예:

- "이 server action 만들어줘" → `backend-engineer`
- "이 화면 만들어줘" → `frontend-engineer`
- "디자인 좀 다듬어줘 / ivory 안 맞아" → `design-engineer`
- "이거 왜 안 돼? / 버그 잡아줘" → `debugging-specialist`
- "마이그레이션 만들어줘 / RLS 정책 추가" → `database-engineer`
- "기획해줘 / 결정 사항 기록 / docs 정리" → `product-docs-architect`

명시적 호출은 그냥 이름을 부르면 됩니다: "frontend-engineer 한테 시켜줘", "database-engineer 가 이 마이그 작성해".

### 거절 패턴

각 페르소나는 자기 영역 밖 요청을 거절하고 적절한 동료에게 위임을 제안합니다 (예: `frontend-engineer` 가 마이그레이션 요청 받으면 "이건 database-engineer 영역입니다").

## Claude와 Codex 공동 작업 (2026-12-16)

- 공통 원문은 루트 `CLAUDE.md`와 21번 상세판이다. Codex는 `AGENTS.md`에서 읽는 순서와 도구 차이를 정한다.
  00은 시작 요약, 06 상단은 근황, 19는 사용자 할 일, 22는 PMS 진행표, 23은 직원 앱 전환 결정이다.
  동시 작업 때는 각 세션의 브랜치와 변경 파일부터 확인한다. 기획과 구현의 분리는 22 §1-1a를 따른다.
- Codex 프로젝트를 신뢰한 뒤 `/hooks`에서 시작·요청 훅을 검토한다. 시작 훅은 00과 현재 작업 트리의 경로 구조,
  브랜치 상태와 문서 위치를 넣는다. 요청 훅은 공통 원칙을 상기시킨다. 훅이 꺼져 있어도 AGENTS.md 순서대로 읽는다.
  훅은 커밋·배포 승인 장치가 아니다. 확인 전에는 운영 환경이나 다른 작업 트리를 바꾸지 않는다.
- Claude 역할 원문은 `.claude/agents/*.md`, Codex 진입점은 `.codex/agents/*.toml`이다. 감사 역할은 읽기 전용으로
  맡긴다. Claude 모델 배정은 Claude에만 적용한다. Codex는 상위 세션의 모델과 허용 범위를 따른다.
- 프로젝트의 다섯 스킬은 `.claude/skills`에 원본과 부속 파일을 두고 `.agents/skills`에서 네 개는 상대 링크로 공유한다. handoff는 Claude 전용 헤더를 분리하고 Codex에서 명시적으로 호출할 때 원문을 읽는다.
  frontend-design·unslop은 화면, handoff는 명시적 인계, pdf·xlsx는 문서 작업에 쓴다.
  `skills-lock.json`은 외부 설치 도구가 관리하는 네 항목의 이력이다. unslop은 저자·라이선스를 포함한 저장소 사본이 기준이다.
- `node scripts/dev/foldy-assistants.mjs --check`로 공통 설정을 확인한다. 역할을 바꾸면
  `node scripts/dev/foldy-assistants.mjs --sync`로 Codex 진입점과 링크를 갱신한다. 이 명령은 이 컴퓨터의
  Claude 전역 스킬 중 지정한 UI·React·검사 스킬만 설치 여부를 확인해 로컬 링크로 연결한다. 외부 스킬의
  고유 명령·브라우저·플러그인은 따로 필요할 수 있다. 같은 이름의 기존 파일을 덮어쓰지 않는다.
- 새 컴퓨터에서는 Git에 포함된 설정과 원본을 사용한다. Claude 전역 훅이 없는 경우에만
  `.claude/settings.example.json`을 검토하고 비어 있는 프로젝트 설정 경로 `.claude/settings.json`에 복사한다.
  기존 전역 훅과 중복 등록하지 않는다. 개인 권한·계정·전역 메모리·작업 트리·기기별 링크는 공유하지 않는다.
  재사용할 결정은 관련 docs에 기록한다. 전체 기록이나 개인 설정을 복사하지 않는다.

### 공동 작업 등록과 인계 (2026-12-16)

기획, 디자인, 개발, 수정, 디버깅, 검증을 양쪽에서 모두 맡는다. 작업마다 주 담당자 한 명을 정하고
두 도구가 같은 파일을 동시에 편집하지 않는다. 상대 도구가 읽기 전용으로 검사하고 원 담당자가 고친다.
단순 조회와 검사는 등록할 필요가 없다. 채팅에서 받은 구현 지시와 커밋·푸시·배포 각각의 승인은 세션을 넘기지 않는다.

1. 현재 트리 루트에서 상태·작업 트리·대상 파일 변경과 아래 목록을 확인한다. 이미 진행 중인 세션은
   목록에 없을 수 있다. 작업별 전용 트리에서 문서·테스트·공용 파일까지 등록한 뒤 편집한다.
2. 아래 예시의 담당 도구·작업 ID·경로를 실제 값으로 바꾼다. 상위 폴더도 겹침으로 판정한다.
   등록 때 반환된 generation을 보관한다. 담당 범위가 늘면 추가 경로를 별도 ID로 등록한다.

```sh
node scripts/dev/foldy-team.mjs list
node scripts/dev/foldy-team.mjs claim codex issue-42 src/example.ts docs/example.md
node scripts/dev/foldy-team.mjs handoff codex issue-42 등록번호 "Claude 검토 요청 · 기준 커밋 · 변경 목적 · 검증 결과 · 남은 일"
node scripts/dev/foldy-team.mjs release codex issue-42 등록번호
```

3. 인계 메모는 등록을 유지한다. 상대 세션은 같은 저장소에서 목록을 읽고 해당 트리의
   변경과 미추적 파일을 직접 확인한다. 검토할 때 회사 분리·권한·기존 동작·언어와 화면·테스트를
   변경 범위에 맞게 확인하고 근거와 재현 절차를 돌려준다. 상대 도구를 실행하지 못했으면 미검증으로 표시한다.
   메모는 자동 호출이나 승인 수단이 아니다. 고객 정보, 인증값, 대화 원문을 넣지 않는다.
4. 검토와 수정이 끝나거나 담당자를 바꿀 때 인수자가 메모를 확인한 뒤 원 담당자가 원 트리와 브랜치에서
   등록 당시 번호로 해제한다. 해제하면 메모도 사라진다. 인수자는 새로 등록하고 편집한다.
   작업 트리를 지우거나 브랜치를 바꾸기 전에 먼저 해제한다. 중단된 세션의 기록은 자동 만료되지 않는다.
   원 트리가 사라졌거나 잠금이 남으면 작업 상태와 담당자를 확인하고 사용자와 복구 범위를 정한다.
   다른 세션의 기록을 임의로 지우지 않는다.

현황은 같은 로컬 저장소의 Git 공통 디렉터리 안 `foldy-team.json`에만 남는다. 직접 편집은 막지 못한다.
다른 컴퓨터·별도 복제본에는 공유되지 않는다. 시작 훅에는 담당 경로 일부만 표시되므로 전체 목록을 확인한다.
공유 설정이 없는 기존 트리에서는 트리 루트에서 다음과 같이 기본 트리의 스크립트를 호출할 수 있다.
공통 디렉터리가 기본 트리의 .git인 일반 저장소 기준이다. 스크립트가 없으면 담당자끼리 경로를 먼저 맞춘다.

```sh
TEAM="$(git rev-parse --path-format=absolute --git-common-dir)/../scripts/dev/foldy-team.mjs"
node "$TEAM" list
```

새 트리는 공통 설정이 커밋된 기준점에서 만든다. 역할·공용 스킬 원문과 상대 링크, 훅, 스크립트가 함께
있는지 `node scripts/dev/foldy-assistants.mjs --check`로 확인한다. local은 읽을 수 있는 기기별 추가 스킬 수다.
설치 상태만으로 모델 실행·훅 승인 여부를 판정하지 않는다. 기존 트리에 자동 복사하거나 개인 설정을 덮어쓰지 않는다.
검증은 `npx vitest run scripts/dev/foldy-environment.test.mjs scripts/dev/foldy-team.test.mjs`로 한다.
