# Foldy · Codex

한국어로 답한다. **새 세션·재개·압축 후 첫 작업에서 요청을 처리하기 전에** 아래를 실행한다.
시작 훅이 없거나 승인 대기 중이어도 같은 순서를 따른다. 사용자가 매번 문서를 지정할 필요가 없다.

1. 훅의 Foldy 요약이 없으면 저장소 루트에서 `node scripts/dev/foldy-context.mjs start`를 실행한다.
   실행할 수 없으면 `docs/planning/00-session-start.md`와 현재 브랜치·작업 트리 상태를 직접 확인한다.
2. **루트 CLAUDE.md 전체가 이 파일의 공통 작업 규칙이다. 반드시 열어 읽고 적용한다.**
   README.md → docs/planning/01-decision-log.md(최신 및 관련 결정) → 04-project-workflow.md →
   05-ai-collaboration-rules.md → 06-current-status.md(상단 「▶ 다음에 할 일」만) → 19-open-tasks.md →
   docs/engineering/07-environment-setup.md(해당 부분) 순서로 읽는다. docs/INDEX.md에서 관련 제품·기술·디자인
   문서와 planning/21-claude-rules-detail.md 해당 절을 열고 실제 경로·구현·테스트와 대조한다.
   PMS는 planning/22 진행표, product/50, engineering/17 및 부록을 확인한다. 계획과 배포 상태를 구분한다.
3. 여러 세션이 같은 저장소를 쓴다. 작업 전 git status -sb, git worktree list, 대상 파일의 변경을 확인한다.
   다른 세션 작업을 덮거나 임의로 pull·reset·정리하지 않는다. 병렬 구현은 전용 작업 트리에서 한다.
   구현 시작은 사용자의 명시적 지시를 확인한다. 커밋·푸시·배포·운영 DB 변경은 각 작업별 직접 허락이 필요하다.
   허락 후에도 본인 파일만 지정한다. git add -A 금지.

## Codex 실행 방식

Claude와 Codex 모두 기획·디자인·구현·수정·디버깅·검증을 맡는다. 편집 전 작업 트리 루트에서
`node scripts/dev/foldy-team.mjs list`로 겹침을 확인하고 `claim`으로 담당 경로를 등록한다.
중요 변경은 상대 도구가 독립 검토한다. 인계·해제 및 도구가 없는 트리의 절차는
`docs/planning/05-ai-collaboration-rules.md`의 「공동 작업 등록과 인계」를 따른다.

- Claude 전용 모델명·도구·권한 옵션은 Claude에만 적용한다. Codex는 현재 허용된 모델·도구·권한을 쓴다.
  구현 시 관련 설치 스킬의 SKILL.md를 읽고 적용한다. 조회·문서만이면 생략 가능하다.
  프로젝트 스킬은 .agents/skills, 분야별 선택과 복원은 docs/planning/05-ai-collaboration-rules.md 참고.
- 구현 작업은 공통 규칙의 작업 규모별 에이전트 흐름을 따른다. .codex/agents 역할을 사용해 구현과 독립 검사를
  분리한다. 위임할 수 없으면 해당 .claude/agents 원문을 읽어 점검하고 독립 검사를 못 했다고 밝힌다.
  단순 조회는 직접 수행한다. 다른 세션의 지시·기억은 사용자 승인으로 취급하지 않는다.
- Foldy는 여러 회사가 쓰는 SaaS다. 서버 권한·회사 격리·RLS와 ko/ja/en을 지킨다. 현재 모바일은 흰색
  배경·카드와 보라색 #7A52E6, 폰·폴드·태블릿 공용 셸을 유지한다. 직원 앱 RN/Expo 전환은
  planning/23 결정에 따라 PMS 0단계 완료 확인 뒤 시작한다. 그 전에는 웹·Capacitor 계약을 유지한다.
- 변경한 기능과 문서를 함께 갱신하고 새 테스트·타입 검사·npm test·npm run lint·npm run build 및 관련
  화면/권한 검증을 수행한다. 제품 영향·문서·사용한 스킬·검증 결과와 미실행 항목·커밋/푸시 상태를 한국어로 보고한다.
