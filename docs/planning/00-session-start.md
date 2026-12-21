# 세션 시작 요약 (자동으로 컨텍스트에 들어감)

> 이 파일은 세션이 시작될 때 훅(`~/.claude/hooks/foldy-hook.sh start`)이 자동으로 넣는다. **짧게 유지한다(2KB 안팎).**
> 진행 상황 · 열린 일은 여기 적지 않는다(낡는다) — 아래 「지금 상태」 두 문서가 기준이다.

Codex는 AGENTS.md의 도구·모델 대응 규칙을 따른다. 공통 기준은 CLAUDE.md와 21번 상세판이다.

## 지금 상태 (필요할 때 열어 읽기)
- `docs/planning/06-current-status.md` — **맨 위 「▶ 다음에 할 일」 부분만** 읽는다(파일이 960KB 넘음 — 통째로 읽지 않는다).
- `docs/planning/19-open-tasks.md` — 결정 대기 · 사용자 할 일. 개발 순서는 `22-pms-productization-workflow.md`.

## 작업 종류별로 먼저 읽을 문서
| 작업 | 먼저 읽기 |
| --- | --- |
| 무엇이든 | `CLAUDE.md` 「Read These First」 · `docs/planning/05-ai-collaboration-rules.md` |
| 규칙의 자세한 내용 | `docs/planning/21-claude-rules-detail.md` (CLAUDE.md 는 짧은 판 — 해당 영역 섹션만 열기) |
| 모바일 화면 | `docs/product/16-mobile-navigation.md` (폰 · 폴드 · 태블릿 3폭 필수) |
| 관리자(PC) 화면 | `docs/product/05-admin-web-ia.md` + `src/components/admin/shared` 재사용 |
| 급여 · 근태 | `docs/product/39-*` · `40-*` · `21-*` · `24-*` (계산 방식은 건드리지 않음) |
| 재류카드 · 직원 서류 | `docs/product/41-*` |
| DB · 권한 | `docs/engineering/04-data-model.md` · `05-rls-permissions.md` |
| 문서 찾기 | `docs/INDEX.md` |

## 어기기 쉬운 규칙 (전문은 CLAUDE.md)
0. **Foldy 는 판매하는 제품(SaaS)이다 — 우리 회사는 고객 1번.** 모든 기획 · 설계 · 구현 · 수정은 「다른 회사가 오늘 가입해도 동작하나?」 기준. 우리 회사 것(건물 · 직원 · 계정 · 지시문 · 도쿄 · 엔화)을 코드에 박지 않고 회사 설정 · 데이터로 — CLAUDE.md 규칙 11.
1. 답은 **한국어**. 한국어 화면 · 답변에는 한자어 쓰지 않기(갑/을/병 등).
2. **코드를 바꾸기 전에 시작해도 되는지 먼저 묻는다.** 사용자가 분명히 시작하라고 한 뒤에만 구현 파일을 건드린다.
3. **커밋 · 푸시 · 배포(운영 DB 적용 포함)는 사용자가 채팅에서 직접 허락한 뒤에만.** 보고에 「커밋 안 함 — 컨펌 대기」 또는 해시 · 푸시 여부를 적는다.
4. 새 화면 문구는 `src/lib/i18n.ts`에 **ko · ja · en 함께**. 건물 이름은 데이터라 그대로 찍지 않는다.
5. 모든 `/mobile` 화면은 폰 · 폴드(≥600) · 태블릿(≥1000) 모두 맞게.
6. 날짜 범위는 도쿄 기준(`tokyoDayStart()` 등). 관리자 날짜 선택은 공용 피커 3종만, 내보내기는 Excel + PDF 같이.
7. 구현이 끝나면 `npm run lint` · `npm run build`, 같은 작업 안에서 **관련 MD 문서도 갱신**.
8. 구현 · 수정마다 맞는 **설치된 스킬을 `Skill` 도구로 실제 호출**하고, 보고에 쓴 스킬(없으면 없다고)을 적는다.
9. 다른 세션이 같은 저장소에서 일한다 — 내 파일만 스테이징(`git add -A` 금지).
10. **모든 작업은 에이전트 흐름으로**: ⓪ 계획 · 시작 컨펌 → ① 구현 에이전트(문서 · 새 테스트 · 자체 lint 포함) → ② 독립 검사(리뷰 · 감사 · 화면/DB 실제로 돌려 보기, diff 만) → ③ 같은 에이전트가 고치기 → ④ 리드가 전체 test · lint · build · 보고 · 허락 뒤 직접 커밋. 소 · 중 · 대로 줄이기 — `05` 「에이전트 작업 흐름」.
11. **에이전트는 모두 Fable(최신판)** — 2026-12-21 사용자 지시. `model: "fable"` 별칭만 쓴다(버전 고정 안 함 — 새 Fable 이 나오면 따라감, 5.3 은 Claude Code 가 아직 인식 못 해 지금은 5.2). Haiku 금지(훅이 막음). 기본값도 Fable(`.claude/settings.json` env) — `05` 「모델 고르기」.
