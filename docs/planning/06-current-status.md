# Current Status

## ▶ 다음에 할 일 (최신이 위)
- 2026-12-15 · **모바일 청소 현황판 줄 높이 맞춤 — 구현 끝(DB 변경 없음)** — 담당 없는 방의 작은 글에서 손님 이름을 빼고(담당 넣기 시트에서 봄) 「12/16 체크인 · 4명」처럼 짧게, 날짜가 「12/」 뒤에서 꺾이던 것 고침. 문서 07 · 01.
- 2026-12-15 · **모바일 청소 현황판 목록 하나로 — 구현 끝(DB 변경 없음)** — 위 「먼저 챙길 방」과 아래 건물별 목록에 같은 방이 두 번 나오던 것을 건물별 목록 하나로, 「늦음」 · 늦은 시간 표시 없앰. 담당 없는 방은 건물 안 맨 위 + 「넣기」. 시안 ED2uSz91…. 문서 07 · 16 · 37 · 45 · 01.
- 2026-12-15 · **모바일 담당 넣기 「N명 더 보기」를 PC 배정 「미신청」과 같은 사람만으로 — 구현 끝(DB 변경 없음)** — 사무실 사람 · 방 없이 일정이 취소된 사람이 나오던 것 고침(`orderAssignCandidates`). 문서 07 · 37.
- 2026-12-15 · **AI 손님 메시지 묶음 D ① 화면 연결 — 운영 반영 끝(225934d8 main 푸시 · 운영 마이그레이션 202612290101 적용)** · 판정 확정: 대화 AI 끄기 = 자동 답장 · 자동 초안만 멈춤(직원 「초안 만들기」 그대로) · KB 빈 회사도 「초안 만들기」 유지(51a §11-6) · — 메시지함 PC · 모바일: 말풍선 아래 회색 출처 글(자동 안내 · AI 자동 + 근거 칩 · 이름 · 「AI 초안 고쳐 보냄」) · 근거 칩 → PC 오른쪽 칸 / 모바일 `BottomSheet` 근거 글(쓰인 문장 옅은 보라) · 「● AI 켜짐 ▾」(PC 이름 옆 팝오버 · 모바일 이름 아래 줄 + 시트, 손님 답장 권한이 있는 사람만 바꿈 · 지원 보기는 못 바꿈) · 답장 칸 위 상태 한 줄(꺼짐 + 다시 켜기 · 직원 답장 중 · 근거 없어 넘김 + 넘긴 일로 · 빈 KB). 읽기 액션 `getConversationAiView` · `getEvidenceText`. 못 한 것(서버 계약 없음): 초안 줄 칩 · 이 주제 자동 끄기 · 틀렸어요 표시 · KB 채우기 버튼 · 켠 사람/시각 — 51 §6-2a · 51a §11-6.
- 2026-12-15 · **모바일 청소 현황판 방 목록을 PC 청소 현황과 같은 기준으로 — 구현 끝(DB 변경 없음)** — 그날 체크아웃 + 그날 기록 있는 방만(`isBoardRoom`). 지난 날에서 밀려 온 방이 오늘 방처럼 보이던 것 고침. PC 배정 하루 보기는 그대로. 문서 07 · 45.
- 2026-12-15 · **알림 Slack 보내기 — 구현 끝 · 리뷰 반영(커밋 안 함 · 작업 트리 notif-slack · DB 변경 있음: `202612310101_notif_slack_org_queue.sql` 로컬만 적용, 운영 미적용)** — 회사 단위 대기열 표 `notification_slack_queue`(service_role 만) + 집기 · 끝내기 함수 + 틱이 Slack 할 일도 봄. `slack-sender.ts`(사건 → 자리 표 · 넣기 · 다시 채우기 · `runSlackQueue`) · 크론 라우트 Slack 단계(푸시 다음, 같은 예산) · `ai-handoffs/server.ts` 열림에서 앱 안 알림 결과와 상관없이 넣기 · 맡김/닫힘은 skipped. 첫 사건 AI 넘긴 일 → 설정 › 연결 › Slack 「운영 알림」. 역할 시험 `scripts/dev/notif-slack-queue-role-sim.sql`. 다음: 운영 마이그레이션(사용자) → 사용자가 대시보드에서 연결 · 시험(14 「Slack 보내기」).
- 2026-12-15 · **AI 손님 메시지 1단계 묶음 D 서버 쪽(KB 검색 · 판정 · 근거/출처 계약 · 대화 하나 AI 끄기/켜기) — 구현 · 커밋 끝(로컬 DB 만 · 운영 미적용 · 작업 트리 ai-msg-d)** — 마이그레이션 `202612290101`(ai_runs 판정 · 이유 · 근거 스냅샷 칸 · `ai_kb_search` service_role 전용 · 회사 시간대 기간) · `src/lib/ai/{decide,decide-server,kb-search,provenance-server}.ts` · `src/config/ai-guest-policy.ts` · 액션 `src/actions/guest-conversation-ai.ts`(매니저 · 어드민 끄기 · 켜기 모두 O — 2026-12-15 판정, `guest_messages.reply` 한 곳). 넘김이면 `openOrMergeHandoff`, 자동 발송 없음(G). 시험: decide 300 · server 28 · 역할 시험 40/0 · 독립 검사 1~9 반영(금지 주제 = 넓은 핵심 단어 + 제외 목록 · 판정용 예약 상태 = 판매 캘린더와 같은 `opsReservationKind` · 예약 없음은 문의(2026-12-15 사용자 결정) · 주제 모름 넘김 · 넘김 먼저 열고 기록). 화면은 ① 시안 뒤 — 51a §11.
- 2026-12-15 · **AI 손님 메시지 시안 ① 메시지함 확정 — 문서만(작업 트리 yura-docs)** — 근거 칩 · 출처 글자 · 「AI 켜짐 ▾」 · 상태 3개 · 빈 회사 · 「틀렸어요」(51 §6-2a). 묶음 D 화면은 서버 끝난 뒤 같은 작업 트리 ai-msg-d 에서.
- 2026-12-15 · **유라 대화 기록 · 기억 · 매니저 대화 AI 다시 켜기 — 문서만(작업 트리 yura-docs)** — 매니저도 대화 AI 다시 켜기(51a §6 시험 6). 유라 채팅 = Claude 처럼: 대화는 지우기 전까지 남음 · 지우기 · 보관 · 즐겨찾기 · 지우지 않은 대화는 기억(지우면 기억도 지움) · 사람마다 따로 · 지금 권한으로만 답함(51 §6-3). 함께 진행 중: 묶음 D 서버(작업 트리 ai-msg-d) · 시안 ① 메시지함.
- 2026-12-15 · **AI 비서 유라 「유라에게 묻기」 채팅 시안 확정 — 문서만(커밋 안 함 · 작업 트리 kb-docs)** — 유라 = Foldy 전체 AI 비서, 이번엔 채팅 틀 + 1단계(읽기 · 답). 실행은 단계별(읽기 · 답 → 초안 · 후보 → 확인 카드 「실행」), 손님에게 보내기는 항상 사람, 기존 서버 액션을 그 사람 권한으로 · 로그 「유라 · 누른 사람」, 대화 90일 · 자기 대화만, 회사 한도 포함, 스태프도 자기 권한 안에서. 다음 기획: 가격 조정 · 외부 연동 · 정기 보고 · 「유라 전체 기획」 문서. 문서 51 §6-3 · 01 · 22.
- 2026-12-15 · **AI 손님 메시지 시안 ③ 지식베이스 결정 1~32 확정 — 문서만(커밋 안 함 · 작업 트리 kb-docs)** — 51a §10 새로: 세 층 가져오기(Beds24 자동 · 브라우저 확장 · 파일 · 링크 · 붙여 넣기, 모두 승인 대기) · 참고 자료(승인된 답 먼저 · 자료만은 초안 · 매일 06:00 다시 읽기 · 7일 실패 시 출처 빠짐 · 한도) · 방별 손님용 비밀번호 칸 · 권한(가져오기 · 자료 · 확장 = 어드민, 매니저 보기만) · 데이터 초안(제안) · 시험 12개 · 묶음 E 를 E1 Beds24(중) → E2 참고 자료(중~대) → E3 확장(대)로 나눔. 2026-12-14 「링크 한 번 읽기」 번복(01). 방별 비밀번호는 방 정보 칸(54 `access_codes` 는 암호화 방식 검토만). 열린 질문(시안 ③ 과 별개): 매니저가 꺼진 AI 를 다시 켜는가. 다음: E0 · E1 구현 계획(Rule 8) · 에어비앤비 리스팅 읽기 시험 호출은 사용자 허락 뒤. 문서 51a · 51 F18 · 01 · 22.
- 2026-12-15 · **떠 있는 유라 「유라 다시 보이기」 보강 · 크기 키우기 — 구현 끝(커밋 안 함 · 작업 트리 ai-msg-c)** — 다시 보이기 = 토스트 「되돌리기」와 같은 `showYuraAgain()` 하나로 모음, 보임 조건 `yuraRestoreVisible()`(볼 자격 + 오늘 숨김, 자정에 줄도 사라짐), 모바일 서랍 + 태블릿 사이드바(서랍 없음) + 대시보드 사이드바(접힌 레일 aria-label), ko 문구 「유라 다시 보이기」. 크기 폰 64 → 72 · 넓은 화면 68 → 88(`yuraFloatSize()` — 모바일은 폭 · 높이 모두 600 이상일 때 88, 가로 폰 72), 폰 탭 바 편집 버튼 원도 장애물, 표적 원 `yuraHideZoneR(size)` 비례 · 폰 홈 빠른 실행 빈 칸 44 → 50. 시험 `yura-restore-row.test.tsx` 새로 · `yura-float-model.test.ts` 보강. 문서 51a §8 · 16 · 05.
- 2026-12-14 · **AI 손님 메시지 1단계 묶음 C 「넘긴 일」 — 운영 반영 끝(2e69b016 main 푸시 · Vercel READY · 마이그레이션 202612280101 사용자 대시보드 적용)**
- 2026-12-14 · **AI 손님 메시지 1단계 묶음 C 「넘긴 일」 서버 · DB — 권한 결정 3개 반영(커밋 안 함 · 로컬 DB 만 · 운영 미적용)** — 마이그레이션 `202612280101`(칸 · 회사 기한 설정 · `ai_handoff_open_or_merge` invoker · 읽기 정책에 지원 접근 갈래 · `log_platform_access_view` 종류 `handoffs`) · 액션 `src/actions/ai-handoffs.ts`. 결정: ① 지원 접근은 읽기만(쓰기 6개 서버 forbidden) ② 남이 맡은 일은 닫기 · 보내고 닫기 · 메시지함 자동 닫기 안 됨 ③ 되돌리기는 닫은 사람만. 메뉴 숫자는 손님 메시지 일만, 보내고 닫기 사진 입력(`photos`). 시험 `ai-handoffs.test.ts` · `ai-handoffs-actions.test.ts` · 역할 시험 27/0. 문서 51a §9-2a · 04 · 05.
- 2026-12-14 · **AI 손님 메시지 1단계 묶음 C 「넘긴 일」 화면 — 구현 끝(커밋 안 함 · 작업 트리 ai-msg-c)** — PC `/admin/handoffs`(사이드바 맨 위 독립 줄 · 세 칸 · 띠 · 보내고 닫기 · 예약 패널 재사용) · 모바일 `/mobile/handoffs` 목록(태블릿 `SplitList`) · `/mobile/handoffs/[id]`(아래 고정 버튼 줄 · 시트 닫기/가져오기/업무). 메뉴 숫자 = 안 맡은 일. 메시지함 답장이 넘긴 일을 닫으면 되돌리기 토스트(PC · 모바일). 메시지함 대화 머리 「넘긴 일」 표시(답할 권한 있을 때만 · 같은 쪽 넘긴 일 화면으로) 끝. 검사 뒤 고침: 되돌리기 토스트를 답장 칸 「보냈어요」가 덮지 않게(`toastShown`) · 태블릿 2분할 왼쪽 목록 바로 다시 읽기 · 지원 보기는 읽기만(버튼 · 답장 칸 없음, 다시 읽기 멈춤) · 거절(forbidden)은 3개 언어 안내 · 사진 보내고 닫기도 한 액션 · 기한 지남 「기한 지남 · N분」 빨강 · en 「1 time / N times」. 문서 16 · 05 · 51a. 3차 수정(2026-12-14): 칸 안 쓰기는 `notifyPaneMutated()` 로 직접 알리고 `SplitList` 가 250ms 안 신호를 합침 · 보내고 닫기 N건 닫힘 토스트 · 되돌리기 전부 · 새 말 점은 안 맡은 일도 끄고 `cleared` 일 때만 · 실패 5초 뒤 한 번 더 · ja 「 · 」 통일.
- 2026-12-14 · **떠 있는 유라 자유롭게 놓기 — 구현 끝 · 커밋 · 푸시 끝(`f25cdb1b`)** — 작업 트리 `yura-drag`(feat/yura-free-drag @ 40fa0204). 놓은 자리에 그대로(옆 붙기 · 던지기 없음, 칸 밖이면 0.2초 안으로) · 자리는 저장하지 않음(새로 들어오면 늘 오른쪽 아래, 문서 메모리에만 · 뒤로 갔다 돌아와도 그대로 — 사용자 확인) · 예전 저장 자리 지움 · 말풍선 · PC 판 자리 `placeNearYura`(위/아래 · 넓은 쪽 · 화면 안 · 꼬리) · 판 「처음 자리로」(ko/ja/en, 「자리 왼쪽/오른쪽」 없앰). 문서 16 「떠 있는 유라」 · 51a §8. PC 판도 같은 규칙(`placeYuraPanel`) · 마우스로 끈 뒤 첫 클릭이 먹히던 것 고침. 2차(독립 검사 고침): 자리 로그인 세션 단위(`yura-home.ts`, 로그인 화면에서 비움) · 화살표 키 16/64px + 판 「왼쪽 아래로」(WCAG 2.5.7) · 숨기기 자석은 표적 원 안만 · 놓은 자리에선 비켜 앉기 없음 · 첫 손가락만 · 태블릿 사이드바 접기/펼치기 다시 재기 · 낮은 창 말풍선 옆으로. 시험 `yura-float-model.test.ts` 52개 + `yura-home.test.ts` 3개.
- 2026-12-14 · **PMS 0-G G5 운영자 콘솔 · 회사 쪽 Foldy 지원 접근 승인 — 구현 · 독립 검사 끝(커밋 안 함 · 로컬 DB 만 적용 · 운영 미적용)** — 작업 트리 `pms-g5`(feat/pms-g5 @ f66bfcfb). 마이그레이션 `202612270101_g5_ops_console.sql`(기간 1~24h · 거절 메모 · `decide_platform_access(grant, approve, note)` · `ops_list_my_access_grants` · `org_support_access_grants` · `ops_set_organization_feature/locale` · `ops_delete_empty_organization`(빈 회사만 한 거래로 지움) · 요청 한도 거래 잠금 · `beds24_sync_locks` 정책 · 권한 회수). `/ops` 7화면(회사 · 기능 · 상태 · 버그 · 시간대 · 비상 접근 · 안내) · PC 설정 「Foldy 지원 접근」 탭 · 모바일 설정 › 연결 › Foldy 지원 접근 · 홈 승인 대기 띠 · 지원 보기 띠(남은 시간) · 안내 띠 자리 고정. 회사 만들기 · 지우기는 `/ops` 로 이동. 로컬 역할 시험 67/0. **운영 순서: 마이그레이션 먼저 → 앱 배포**(인자 둘 요청은 기본 4시간).
- 2026-12-14 · **「개발자」 표시(J-D7) — 근태 · 연차 · 급여 · 청소 배정 · 할 일 공유까지(운영 반영 끝 — `29c3ca4d` 배포 READY)** — 작업 트리 `service-pause`. 활성 플랫폼 운영자는 출근 현황 · 수정 요청 · 급여 · 시급 · 직원 상세 · 연차 결재/잔여/서류/대장 · 연차 엑셀/PDF · 청소 배정 판/설정/근무표 · 할 일 공유 고르기에서 「개발자」(글자만 · 계산/판정 그대로). 함께 고친 버그: 할 일 공유 고르기가 역할 코드를 그대로 찍음 · 관리자 출근 현황 역할 칸이 늘 「—」. 문서 17f J-D7.
- 2026-12-14 · **AI 손님 메시지 1단계 묶음 A · B — 운영 반영 끝** — 커밋 `e464d60b`. 운영 대시보드에서 `202612260101` → `0102` → `0103` → `scripts/ops/ai-msg-b-after-apply.sql` 네 문장 → origin 채우기(운영 `postgres` 는 `session_replication_role` 권한이 없어 「대안」 · 1만 줄은 시간 초과라 2천 줄씩) 차례로 적용 뒤 main 푸시. 읽기 전용 확인: 표 13 RLS · 제약 4개 validated · 색인 valid · 채울 줄 0 · 옛 줄 updated_at 그대로 · 트리거 5개 켜짐. 다음: 시안 ② 대기함 → 묶음 C. 문서 07 · 51a.
- 2026-12-14 · **운영자 관리 `/ops/operators` · 「개발자」 표시(J-D7) — 운영 반영 끝(`5892818a` 배포 READY · 마이그레이션 `202612240201` 운영 적용 · 확인 끝)** — 작업 트리 `service-pause`. 마이그레이션 `202612240201_platform_operators.sql`(기록 표 `platform_admin_events` + 트리거 · RPC 4개 `ops_*` · 마지막 운영자 잠금 판정). 화면: 목록 · 이메일로 추가 · 해제 확인 · 기록, `/ops` 홈 링크. J-D7: 직원 목록 · 상세 · 계정 메뉴 · 회사 바꾸기 줄 · 활동 로그에서 활성 운영자 = 「개발자」(표시만). 다음: 독립 검사 → 커밋 허락 → 운영 적용 허락. 문서 01 · 17e · 17f · 04 · 05 · 07 · 05-admin-web-ia · 58.
- 2026-12-14 · **서비스 점검 모드 — 운영 반영 끝(`cc967540` 배포 READY · 마이그레이션 `202612240101` 운영 적용 · 확인 끝 · 띠/오른쪽 패널 겹침 고침 `e42fc58a` · 지금 켜진 점검은 실제 유지보수용)** — 작업 트리 `service-pause`. 마이그레이션 `202612240101_service_pause.sql`(표 `platform_service_pause` 한 줄 + 감사 기록 표 · realtime) · middleware 점검 판정(화면 = 점검 화면 200 · API/서버 액션 = 503 JSON · 운영자 · 웹훅 · 크론 · `/auth` 통과 · 1.5초 넘으면 열어 둠) · 열린 화면 실시간 덮개 · 운영자 띠 · `/ops/service-pause` 켜고 끄기(추천 문구 5개). **운영 반영 순서: 마이그레이션 먼저 → 배포**(코드가 먼저여도 「꺼짐」으로 동작). 한계 · 비상 끄기는 58 §7 · 07.
- 2026-12-14 · **AI 비서 유라 화면 층 — 구현 끝(커밋 안 함 · 작업 트리 ai-yura)** — 모바일 · 대시보드 셸에 떠 있는 유라(폰 64 · 넓은 화면 68, 매니저 · 어드민 + 회사 AI 켜짐만, 서버 판정 `readYuraSnapshot`), 패널은 「답을 기다리는 손님 N」 줄 · 유라 설정 · 오늘은 숨기기, AI 도움 줄 별 → 유라 얼굴. 2차(독립 검사 18건 고침): 끌기 rAF · 숨어 있을 땐 말 미루기 · 그림 층 동적 불러오기 · GET `/api/yura/snapshot` · 자정에 숨김 끝 · 「유라 다시 보기」(모바일 왼쪽 메뉴 · 대시보드 사이드바). 넘긴 대화 · 초안 · 사용량 줄은 묶음 D · C · H 뒤. 문서 16 · 05 · 51a §8 · 49 §10 · 01.
- 2026-12-14 · **AI 손님 메시지 1단계 묶음 A · B — 구현 끝(커밋 안 함 · 로컬 DB 만 적용 · 운영 미적용)** — A: 가리기 한 곳 `src/lib/ai/mask.ts`(손님 글 전부 · 회사 글은 비밀값만, `MaskedText` 만 통과) · 어댑터 `src/lib/ai/providers/{embeddings,text-model}.ts`(옮기기만 · 프롬프트 스냅숏 그대로) · 0-F 두 회사 시험. B: 마이그레이션 `202612260101` ~ `0103`(출처 칸 · 표 13 · RLS · 끄기 RPC · 후보 복사), `src/types/database.ts`, AI 초안으로 보낸 답 `origin='ai_draft'`. 시험 `scripts/dev/ai-msg-b-role-sim.sql`. **독립 검사 고치기 1(같은 날)**: 가리기를 NFKC 사본으로(전각 · 일본식 구분자 · 괄호 전화 · 전각 카드 · 한자 숫자 · 영문 주소, 날짜 · 범위 · 금액은 남김) · 그 대화 예약 번호 연결 · outbox `ai` 읽기 · 같은 초안 두 번 보내기 · 큰 표 잠금(기존 고유 인덱스 · not valid · 옛 줄 채우기는 운영 절차 `scripts/ops/ai-msg-b-origin-backfill.sql`) · 시험 세트 · 연결 할 일 회사 확인. **고치기 2**: 날짜 뒤 숫자 · 같은 값 경계 · NFKC, outbox `ai` 읽기는 묶음 D 로 미룸(타입 · 체크만), validate · 색인은 적용 뒤 따로(`scripts/ops/ai-msg-b-after-apply.sql`), 채우기 대안. 다음: 묶음 C. 문서 51a · 04 · 05 · 07 · 22 · 47 · 49.
- 2026-12-14 · **PMS 0-J 2차(J5 · J5 ⑦ · J6 a·b) — 커밋 · 푸시 · 운영 반영 끝** — 코드 `ae17a70b`(main 푸시 · Vercel READY · 1시간 런타임 오류 0) → 운영 대시보드에서 `202612220101` → `0102` → `0103` → `0104` 차례로 적용. 읽기 전용 확인: 0101 새 함수 8개 있음 · 0102 teams anon 읽기 없음 · authenticated 읽기만 · 0103 전 살아 있는 초대 코드 0 · 0103 뒤 `invite_codes` 새 칸 3 · `invite_codes_tier_guard` · `set_invite_code_active` 있음 · 0104 전 열린 고용 형태 줄 겹침 0 · 0104 뒤 `has_capability` anon 실행 false · `organizations` authenticated UPDATE false · `employment_type_history_one_open_idx` 1. rebase 때 N2.5 와 합침: 예약 패널은 「불만 접수」(대시보드 불만 접수 패널)만 남고 수리 · 분실물 버튼은 뺌. 다음: J6c 계획(사용자 확인 뒤) · G5 · 일찍 출근 막기 기획 · 0-J 뒤 후보(19).
- 2026-12-11 · **PMS 0-J J5 ①② 사람 목록 · 칸 · 모바일 상세 — 구현 끝(커밋 안 함)** — PC 역할 열 · 거르기 · 고르기 빼고 단계 · 고용 형태 · 팀 열 · 거르기, 칸 단계 · 팀 · 고용 형태 보여 주기(바꾸기 링크 어드민만), 모바일 목록 · 상세 같은 방향, 공용 `SegmentedControl`(usw · muw 상태 두 곳만), `resolveTeamName`, 이력 `member.tier` 줄. 다음: ③ 단계 바꾸기 확인 · 충돌 화면. 문서 05 · 16 · 01.
- 2026-12-11 · **PMS 0-J J5 0단계 DB — 구현 · 독립 검사 고침 끝(커밋 안 함 · 로컬만 적용 · 운영 미적용)** — `202612220101_j5_tier_teams_targets.sql`: 단계 바꾸기 RPC `change_member_tier`(J-D3 · 행위자 FOR SHARE + id 순서 잠금 · `member.tier` 기록) · `apply_membership_change` 도 J-D3(`forbidden`) · 고용 형태 트리거(넣기 · 고치기 · 지우기) + 한 거래 RPC `apply_employment_type_change`(앱 `setEmploymentType` · 개발 seed 가 씀) · 기본 팀 `default_kind` · 받는 사람 수 · 공지 팀 스냅샷 · R-J21 · 내부 함수 authenticated 실행 회수. 결정 1~11 은 01. 시험 role-sim `103/103` · 경합 `4/4` · 되돌리기 거래 안 확인. 다음: J5 화면 단계. **운영: 07 「0-J J5」 읽기 전용 확인 3개 → 앱 먼저 배포 → 마이그레이션(반대면 예전 앱의 고용 형태 바꾸기가 겹치는 줄을 남김).** (17f §5 · 05 · 07)
- 2026-12-11 · **AI 손님 메시지 상품 설계 보강 — 문서만(커밋 전)** — 사용자 결정 19개를 문서 51 §12(지식베이스 키우기 · 채널 매니저 대비 자리 · AI 티 안 나는 자동 답장 · 켜고 끄기 · 알림 · 모자란 점 G1~G9 · 정책 정리표) · 기능 F18~F27 로, 50 Q12 닫음, 22 1단계 항목 · 01 결정 기록. 다음: 우리 회사 정책 정리표 엑셀(운영 DB 읽기만) → 운영팀 기입, 기준 숫자 재기. 코드는 0단계 끝 뒤.
- 2026-12-11 · **PMS 0-J J4 살아 있는 RLS 가 역할을 보지 않게 · 공지 대상 = 단계 · 고용 형태 · 팀 — 구현 끝(커밋 전 · 로컬만 적용 · 운영은 사용자 확인 뒤)** — 마이그레이션 `202612170101_j4_rls_capabilities.sql`: 역할 보는 정책 9 → 0(공지 6 → `is_announcement_target` · request-images 2 → `request_image_folder_open` · `organizations` 직접 수정 정책 지움 — 01 결정). 공지 새 칸 `target_tiers` · `target_employment_types` · `target_team_ids`(지난 공지 백필 · 받는 사람 차이 있으면 멈춤 · `target_roles` 는 J6) · 호환 트리거. 앱: 받는 사람 수 · 읽음 · 중요 공지 알림 · 모바일 공지 · 공지 사진 읽기 모두 `isAnnouncementTarget` 하나(작성 창 모양 그대로). 새 키 없음. 확인 `scripts/dev/0j-j4-apply-check.sql` · `0j-j4-guard-sim.sql` · `0j-j4-rollback.sql`. 운영: 07 「0-J J4」. 17f §5 「J4 결과」
- 2026-12-11 · **핫픽스 판매 캘린더 보기 키 `ops_calendar.view` — 구현 끝(커밋 전 · 로컬만 적용 · 운영은 사용자 확인 뒤, J4 보다 먼저)** — J3 뒤 매니저 단계가 판매 캘린더를 못 보던 것 되돌림. 새 키 = 어드민 · 매니저(매니저 32개), PC · 모바일 판매 캘린더 문 · 메뉴 · 읽기 라우트 · 보기 액션 · 검색 · OTA 바로가기 · 「판매 캘린더에서 열기」 링크가 `canViewOpsCalendar`. 가동률 · 매출 · 전표 · 자동화 · Beds24 크레딧 · 대시보드 홈 운영 숫자 · 로그 금액 · 판매 캘린더 안 「매출 요약」(액션 forbidden + 화면 `canSeeSales`)은 `ops_admin.access`(어드민만) 그대로. RLS: 기록 표 3개에 읽기 정책 더함(`202612161101`). 운영 순서 07 「핫픽스 판매 캘린더 보기」.
- 2026-12-10 · **PMS 0-J J3e 처음 출근 시각 → 근무 조건 — 구현 끝(커밋 전 · 로컬만 적용 · 운영은 사용자 확인 뒤 · 사용자 방향 바꿈 반영)** — 새 표 `work_conditions`(마이그레이션 `202612160101` · 회사 × 지점 null = 회사 기본 × 팀 종류 · 같은 회사 지점만 · RLS 읽기 멤버 / 쓰기 `work_conditions.manage`) + 사람 소속 지점 `memberships.home_site_id`(같은 회사 지점 · 지점 지우면 빈 칸 · 로그인 사용자는 `work_conditions.manage` 없으면 트리거가 막음). `LATE_START_ROLES` 지움 → 사람별 값 → 소속 지점 × 팀 종류 → 회사 × 팀 종류 → 09:00(`src/lib/work-conditions.ts`, 출처 함께). 설정 › 사람별 탭 「근무 조건」 표 · 「소속 지점」 · 「회사 값 따르기」 · 설정 기록. **미리 채우기 없음** — 배포 직후 모두 9:00(로컬 2명 9:45 → 9:00), Haru 어드민이 넣음(19 C11). 이른 출근 막기는 다음 기획. 확인 `0j-j3e-apply-check.sql`(before/after) · 시뮬레이션 `0j-j3e-guard-sim.sql` · 되돌리기 `0j-j3e-rollback.sql`. 17f §5 「J3e 결과」
- 2026-12-10 · **PMS 0-J J3d 시급 판정 → 고용 형태 — 구현 끝(커밋 전 · DB 변경 없음)** — `isHourlyRole` · `hourlyRoles` 지움. 「시급이냐」 = `employment_type_history` 의 그날 줄(순수 `src/lib/employment-type.ts` · 줄 없으면 결정 6 기본값 한 곳 · 회사당 한 번 읽기 `employment-type-server.ts`). 연차 신청 · 대리 신청 · 승인 = 휴가 시작일, 기준 잔여 · 잔여 목록 = 오늘, 청소 비교표 「직원」 제외 = 그달 일한 날 모두 시급인가. 전 → 후: 이력 줄 없는 아르바이트 리더가 시급 아님(연차 대상 · 비교표 제외). ★ 남김: 청소 처음 출근 시각 기본값(근무 조건 표 전까지) · 교육 담당 기본값(현장 관리자). 17f §5 「J3d 결과」 · 22.

- 2026-12-10 · **알림 일괄 구현 계획 확정(문서만 · 구현 전)** — 사용자 「가장 추천안으로」. 새 문서 `docs/planning/24-notification-batch-plan.md`: 알림 서비스 안 쓰고 직접 만든 엔진(활동 로그 → 받는 사람 계산 → `notifications` → 보내기 대기열 → 웹 푸시 · Expo 푸시 · 메일 · Slack) · 근무 중 먼저 · 따라가기 · 급한 알림 확인 → 다음 사람 · 아침 요약 · 규칙 조립 화면 · Capacitor 임시 푸시 안 함. 단계 N0(지금 기획 · 시안) → N1~N5(0-J 끝난 뒤 0-I 와 한 묶음, 약 8~9주) → N6(RN R3). 결정 대기 24 §9. 연결: 14 상태표 머리 · 19 B-5 · 22 「알림 일괄 갈래」 · INDEX
- 2026-12-10 · **PMS 0-J J3c 역할 비교 → 키 · 단계 · 대표 역할 없음(맨 위 = 어드민 단계) — 구현 · 독립 검사 끝 · 커밋 · 푸시 · 운영 반영 끝(2026-12-10 — `dfbdda16` Vercel READY · 마이그레이션 `202612150101` 적용 · 뒤 apply-check 통과: 실제 어드민 없는 회사 0 · 예전 4인자 함수 지움 · 새 함수 service_role 만 · `approval_kind` 제약 있음 · R-J14 한 회사 「미신청」 16 → 13 · 바뀐 도장 0)** — 순서 판정 `actorRankInOrg`(어드민 · 매니저 · 스태프) 하나(역할 바꾸기 · 보호 대상 · 사용자 패널 · 초대 코드, R-J16 해소) · 예전 「대표만」 판정(급여 결재자 · 결재 요청자 예외 · 본인 계좌 · 로그 IP · 로그 가리기 · 권한 표 · 탈퇴)은 `isOrgAdminTier`(지원 보기는 늘 false, R-J23 해소) · 마지막 어드민 = 활성 · 운영자 아닌 어드민 단계(마이그레이션 `202612150101` — 트리거 · 비상 접근 승인자 · 가리기 함수 + 앱 `removesLastOwner`) · 청소 「미신청」 = 현장 팀, 서버 `isNotApplied` 한 곳(R-J14 해소) · 휴가계 「承認」 도장 = 실제 승인자 이름 첫 글자(없으면 「印」, `approved_role` 은 null 로 씀) · 역할 이름 비교 고정 목록 지킴이(정확한 수). 적용 전 apply-check `orgs_without_real_admin` = 0 필수. 17f §5 「J3c 결과」 · 07 「0-J J3c」. · **어드민 혼자인 회사의 연차 본인 승인**(신청자 말고 `leave.approve` 가진 활성 · 운영자 아닌 멤버 0 명이면 제출 때 본인 승인 — DB 함수 `approve_annual_leave_request_sole_admin` 이 잠그고 세기 · 표시 칸 `approval_kind` · 서류 「本人承認」 · 다른 승인 규칙에 걸리면 대기 · 로컬 결과표 · 두 세션 동시성 확인, 26 · 17f) · **독립 검사 수정 1차** — 활성 운영자 빼기(`is_organization_owner` · 가리기 함수 · 앱 `isOrgAdminTier` = 어드민 단계 && 운영자 아님, 순서 ≠ 권한) · 본인 승인은 본인이 낸 본인 신청만(대리 신청은 대기, DB `p_actor_user_id` → `not_self`) · 조직 줄 잠금 FOR UPDATE 유지(NO KEY 는 INSERT 못 막음 — 시험 확인) · 정지 계정은 빼지 않음(멤버십 상태 하나) · 역할 비교 지킴이 패턴 확장 · J4 목록(organizations 수정 정책 · 발주 트리거 `has_org_role`)
- 2026-12-10 · **PMS 0-J J3 권한 판정을 단계로 — 운영 반영 끝 2026-12-10 · 코드 `40986e18`**(main 푸시 · Vercel 성공 · 마이그레이션 `202612140101` 대시보드 적용) — 첫 실행은 끝 확인이 anon 실행 권한까지 요구해 멈추고 전부 되돌려짐(운영 변경 없음) → authenticated 만 확인하게 고쳐 다시 실행(저장소 확인 고침도 커밋 · 푸시 끝). 읽기 전용 확인: schema_migrations `202612140101` 있음 · `tier` not null · 빈 tier 0 · 보관 표 359행 · 개인 부여 표 481행 그대로 · `has_capability` 가 `has_tier_capability` 로 넘김 · ACL postgres / authenticated / service_role(anon 없음) · `apply_membership_change` 6인자 · anon|authenticated 실행 = false|false · 숙소 · 방 개인 부여 정책 2개 없음 · 활성 2,072칸 `has_capability` = `has_tier_capability` 불일치 0. 다음: J3c · J3d · J3e → J4. 문서 07 「0-J J3」 · 17f §5 · 22.
- 2026-12-10 · iOS 앱 첫 TestFlight — 회사 Apple 개발자 계정(Haru Corp.)으로 번들 ID `com.harutokyo.foldy` 등록 · App Store Connect 앱 생성 · Mac Xcode Archive 로 1.0 (2) 업로드 · 내부 테스터 실기기 설치 · 외부 그룹 「직원」 베타 심사 제출(심사 계정 Foldy Demo `foldy.qa.field`). 남은 것: 심사 통과 뒤 공개 링크로 직원 초대 · 앱 안 Google 로그인 확인. 순서 · 주의는 17 B1-3 · C4 · C8.
- 2026-12-09 · **PMS 0-G G4 Foldy 안내 · 공지 정리 — 운영 반영 끝 2026-12-10 · 코드 `4f24df65`**(main 푸시 · Vercel 성공 · 마이그레이션 `202612110101` 대시보드 적용 · 읽기 전용 확인 기대값) — 표 `platform_notices`(마이그레이션 `202612110101` · 언어 세 칸씩 · 회사 칸 없음 · 쓰기 운영자만) · `/admin` · `/mobile` 홈 맨 위 읽기 전용 띠(닫기 = 브라우저 저장) · 버그 신고 안내(제출 단추 아래 한 줄 · 역할 이름 없음) · `/ops` 쓰기 액션 3개(G5 가 화면). 회사 공지 「모든 회사」 갈래는 DB · 코드 모두 이미 없음(17e G4 DB). 확인 `scripts/dev/0g-g4-apply-check.sql`(정확한 문자열 비교) · `0g-g4-role-sim.sql` 31단계. 독립 검사 1차 반영(2026-12-09: 지킴이 테스트 문장 단위 · 칸 단위 UPDATE · updated_* · 빈 글 규칙 · 닫기 키 + updated_at · 버그 신고 안내 위치 · 접근성 · 색 토큰). 남은 것: 재검사 · 운영 적용(허락 뒤).
- 2026-12-09 · **PMS 0-G G3 비상 접근 운영 반영 끝**(코드 `99e3ce09` main 푸시 · Vercel 성공(foldy · foldy-checkin) · 운영 마이그레이션 `202612100101` ~ `0107` 사용자 대시보드 적용 · 읽기 전용 확인 모두 기대값 · 적용 뒤 앱 오류 없음) — 표 `platform_access_grants`(요청 → 회사 owner 승인(전무 아님) → 24시간 읽기만) · SELECT 정책에만 initplan 비상 갈래(81개 = `0102` 28 + `0103` 53 — public 79 · 표 67 + storage · realtime, 비밀 칸 3표 제외) · 요청 24시간 5번 · 화면 기록 10분 중복 막기 · `0107` beds24 · 가격 표 권한 회수 · DB 기록에 한국어 없음(`metadata.actor_kind`) · REPLACE 정책 정리 · `ops_*` 4 · 화면 기록 RPC `log_platform_access_view` · `current_platform_access`. 남은 운영자 갈래 KEEP 6. 문서 17e · 04 · 05 · 07 · 22 · 57. 확인 `scripts/dev/0g-g3-apply-check.sql`.
- 2026-12-09 · **필요 없는 문서 11개 삭제**(작업 트리 `docs-audit` 브랜치 `docs-cleanup` · 문서만 · **커밋 `f8d99966` · docs-cleanup 브랜치(main 미푸시)**) — 사용자 결정. 지움: `product/13-inventory-future-module`(02 §6 과 같은 내용) · `design/00-design-direction`(아이보리 · 남색 방향은 `design/05` 로 바뀜 — 아직 유효한 「한글 · 일본어 글꼴 규칙」 절은 `design/05` §1-1 로 옮김) · 보관 폴더의 끝난 기록 9개(`archive/00` · `03` · `06` · `07` · `13` · `14` · `15-feature-batch-plan` · `15-room-mapping-parity` · `16`, git 기록에는 남음). 링크 고침: INDEX · README · 02 · 04 · 17 · 23-project. 01 · 06 의 지난 기록 속 언급은 기록이라 그대로 둠. 기준: 문서 = 기획 = 기준(코드가 문서를 따름).
- 2026-12-09 · **PMS 0-G G2 DB 차단 운영 반영 끝**(코드 `e112f114` main 푸시 · Vercel 성공(foldy · foldy-checkin) · 운영 마이그레이션 `202612090101` ~ `0108` 사용자 대시보드 적용 · 읽기 전용 확인 「after」 · 적용 뒤 앱 오류 없음) — `has_capability` 운영자 통과는 「그 회사 활성 멤버」일 때만(G-D1) · `platform_bypass` false · 도우미 · 트리거 · `read_profile` · `selected_organization_ids` · 정책 111개의 운영자 갈래 삭제(남은 14개 = KEEP 6 + G3 REPLACE 8) · 독립 검사 고침 `0108`(read_profile 본인만 · 개인 지정 읽기 `permission.manage` · 회사 UPDATE 운영자 갈래 삭제). 확인 `scripts/dev/0g-g2-apply-check.sql` · `g2-parity-check.sql`(256칸 0 어긋남). 문서 05 · 04 · 17e · 22.
- 2026-12-09 · **PMS 0-G G1 · 0-J 1차 운영 반영 끝** — 코드 `814e4998`(G1) · `1ea50d9e`(0-J) main 푸시 · Vercel 성공(foldy · foldy-checkin). 운영(Haru, 사용자 대시보드): 마이그레이션 `202612080401` → SQL ① 운영자 7명 개인 부여 287줄 → Haru 확인 → SQL ② 운영자 7명 끔(활동 로그 7줄, 남은 운영자 1명). 다음: G2 DB 차단(17e).
- 2026-12-09 · **대시보드는 웹 유지 · 다운로드 사이트 · 데스크톱 앱은 모바일(RN) 완료 뒤**(작업 트리 `desktop-dist` · 문서만) — 사이트 다운로드 화면(스토어 링크 + 「브라우저에 설치」) 먼저, 설치 파일이 필요해지면 Electron(Tauri 안 씀). Store 게시자 중립 계정은 5단계와 함께. 문서 planning/23 §12 · 01 · 05 · 17 W7~W9 · 22.
- 2026-12-08 · **직원 모바일 앱 React Native(Expo) 결정**(작업 트리 `rn-decision` · 문서만 · **46625f62 main 푸시 · Vercel 성공**) — 2026-10-06 Capacitor 결정 뒤집기. 시작은 PMS 「0단계 끝 확인」 직후(R1 시험판 → R2 바닥 · API 층 → R3 첫 앱 → R4 이식 → R5 `/mobile` 웹 은퇴), 그때까지 0단계 · 지금 규칙 그대로. 문서 planning/23 · 01 · 22 「모바일 네이티브 갈래」 · 50 §9 · 17 · 19 · 02.
- 2026-12-09 · **0-J 첫 조각 — 역할 표시 이름만 바꿈**(작업 트리 `pms-0g1` · **커밋 `1ea50d9e` main 푸시** · DB · 권한 · 코드 값 그대로) — 「대표 이런 건 이제 없어. 어드민, 관리자 이런 느낌으로만」(사용자). `owner` · `senior_managing_director` 는 화면에서 둘 다 「어드민 / アドミン / Admin」, 나머지 역할 이름은 그대로. `src/lib/i18n.ts` · `announcement-i18n.ts` · `payroll-settings-i18n.ts` 의 역할 뜻 문구 정리, 테스트 `role-display-names.test.ts`. 급여 결재 자리(전무 · 사장)와 일본 서류 도장 칸(専務)은 결정 대기로 그대로.
- 2026-12-08 · **PMS 0-G G1 회사 권한 · 세션 정리**(작업 트리 `pms-0g1` 브랜치 `pms-0g1` · **커밋 `814e4998` main 푸시 · 마이그레이션 `202612080401` 운영 적용 끝(2026-12-09)**) — 개발자 역할 이름은 더 이상 회사 권한을 주지 않음(운영자 = 세션 `platformOperator` · `evaluateCapability` 통과만) · 새 키 `board.edit_any` · `complaint.edit_any` · `task.manage_any` · `suggestion.manage_any` + 대표 · 전무 기본(`property_room_manage` · `cleaning.assign_swap` · `automation.manage`) · 세션 역할 = 멤버십 역할 · 가짜 회사 「platform」 없앰 → 멤버십 없는 운영자는 `/ops` 빈 자리 · 직원 목록 세션 회사로 · `assignDeveloper` · 첫 운영자 가져가기 없앰 · 직원 서류 자기 승인 없앰(41 R-G8) · 목록에서 개발자 빼기 없앰 · 활동 로그 IP 대표만 · 운영자 옮기기 SQL 2개(`scripts/dev/0g-move-operators-*.sql`, 로컬 3명 전후 비교 차이 0). 문서 04 · 05 · 07 · 41 · 57. 남은 것: `user.manage` 위임 자격(기획 결정 대기) · G2 DB 차단.
- 2026-12-08 · **PMS 0-F 안 C 선택한 회사 RLS 덧대기**(작업 트리 `pms-0b` 브랜치 `pms-0f4` · **커밋 `1186f8ba` main 푸시 · 마이그레이션 `202612080201` · `202612080202` 운영 적용 끝(2026-12-08)**) — 도우미 `selected_organization_ids()`(머리말 `x-foldy-org`) + 1차 15표(예약 · 손님 메시지 · 고객 불만 · 분실물 · 근태 등) RESTRICTIVE 정책 · 서버 사용자 클라이언트 `getSessionSupabaseClient(session)` 23개 파일 · 가드 `selected-org-rls.test.ts` · 두 회사 로컬 시험(psql · PostgREST) 통과. 머리말 없는 길(브라우저 · 실시간 · 저장소)은 지금처럼 소속 전부. 문서 05 · 17 §3-4 · 22.
- 2026-12-08 · **PMS 0-F 저장소 정리**(작업 트리 `pms-0b` 브랜치 `pms-0f4` · **1186f8ba main 푸시 · Vercel 성공 · 운영 마이그레이션 `202612080201` · `0202` · `0301` 적용 끝(2026-12-08, 사용자 대시보드) — 정책 15 · 함수 3 · 버킷 비공개 · 예전 공개 주소 400 확인**) — 공지 사진 버킷 비공개 + 읽기 라우트 `/api/announcement-images`(로그인 · 세션의 선택 회사만 · 5분 서명) · 화면은 `requestImageSrc()` 가 예전 저장 주소도 라우트로 바꿈(모바일 상세 · 팝업 · PC 목록 · 사진 보기 · 작성기 · 앱 다리) · `/api/request-images` 도 세션 회사만(다른 소속 회사 403) · `getPublicUrl` 5곳 → `storagePublicObjectUrl()`(supabase-js 와 같은 문자열, 테스트 고정). 공지 사진 주소는 앱 밖으로 안 나감. 문서 05 · 11 · 50 · 22 · 07 · 04 · 01.
- 2026-12-08 · **Beds24 실시간 받기 설정을 URL + カスタムヘッダー 한 줄로**(작업 트리 `integrations-logo` · **커밋 `bfabc16d` main 푸시** · 마이그레이션 없음) — 안 A(`a578782d`, 배포됨)는 「헤더 칸에 무엇이든 있으면 배달이 멈춘다」고 보고 연결 주소가 `?secret=` 도 받게 하고 설정을 비밀이 든 주소 한 줄로 바꿨으나, 실패 원인은 줄에 `:` 이 빠진 것이었다(운영 시험 05:35 UTC: `x-beds24-webhook-secret: <값>` 한 줄로 연결 주소 배달 · `last_webhook_at` 적힘, 옛 주소 줄도 같이 배달). 이번: 설정 「실시간 받기」 ②는 복사 줄 둘(Booking Webhook URL = 비밀 없는 주소 · 「カスタムヘッダー 칸에 넣을 한 줄」) + 「`:` 까지 그대로 · 그 칸엔 이 한 줄만」, ③ 「자세히」는 주소 그대로 + 복사, 액션 응답 `headerLine`(날것 `secret` · `webhookUrlWithSecret` 없음). 서버 동작 그대로 — `?secret=` 받기는 헤더를 못 넣는 다른 PMS 용으로 남김. 문구 `whFieldHeader` · `whHeaderNote` 새로(ko · ja · en), `whHeaderEmpty` 지움. 문서 17b · 56 · 07 · 01 · 22 · 결정 기록.
- 2026-12-08 · 활동 로그 속도(작업 트리 `activity-log` · 운영 마이그레이션 `202612080101` 적용 끝 2026-12-08) — 찾기용 trigram GIN 색인 `audit_logs_search_trgm_idx`(대상 · 이름 · 행동 키, 쿼리 그대로 · 로컬 5만 줄 드문 글 43.6ms → 0.04ms) · 표 줄 `ActivityRow` memo(↑↓ 한 번에 다시 그리는 줄 246 → 2). 문서 57 · 04.
- 2026-12-08 · **설정 › 연결 로고 1안 구현**(작업 트리 `integrations-logo` · 마이그레이션 없음) — 줄 맨 앞 28px 흰 공식 로고 칸(Slack · Beds24, PriceLabs 는 글자 「P」) · 「알림 보내기」 제목 옆 Slack 로고 + 이름 한 번 · Slack 세 줄 설명의 「Slack · 」 앞말 빼기 · 상세 머리 44px(폴드 52px) 로고 + 「● 상태 · 자세히」 줄 · 구분선 시작 54px. 로고 파일 `public/brand/integrations/` (서비스마다 하나). Beds24 머리 자세히는 연결한 날(계정 이름 저장 안 함). 문서 56 §6 · §14 · 22 「0-I」 · 19 A15.
- 2026-12-08 · **연결 넓히기 기획 확정(문서만 · 구현 전)** — 연결 = 서비스 + 받는 곳 만들기 · 자동화 = 고르기만(새 회사 막힘 고치기 · 운영 알림 하나 · `daily_report` 이름 나누기) · 공급자 중립 받는 곳 · 서비스마다 최대 범위 원칙 + 권한 표 · AI 묶음 A안 · AI 두 방향(② 원격 MCP 서버 먼저 → ① AI 분석) · 순서 Telegram/LINE WORKS/Teams → LINE/WhatsApp → 카카오톡. 로고 1안 확정 · 판매 운영 규칙 4가지(해지 정리 · 상태 점검 · 요금제 한도 · 연동 로그, 56 §15) · 추가 후보 전부 보류. 문서 56 §9~ · 56a · 36 · 51 · 22 「0-I」 · 19 · 01
- 2026-12-08 · 활동 로그 자세히 패널 「보낸 답장」(작업 트리 `activity-log` · 마이그레이션 없음) — 손님 답장 줄(`guest_message.reply`)을 열면 로그의 `metadata.outbox_id` 로 메시지함 발송 큐를 볼 때 읽어 보여 줌(글은 로그에 복사하지 않음). `guest_messages.view` 만 · 회사 + 대화 id 둘 다 맞아야 · 글 4000자 상한 · 4줄 접기 「더 보기」 · 번역이면 「원문 보기」 · 사진 수 · 상태 4가지(보냄 · 보내는 중 · 보내기 실패 · 확인 필요) · 「대화 열기」. 다 보낸 답장만 캐시. 패널 전체 디자인 다듬기. 문서 57 §9 · 47 5-21.
- 2026-12-08 · 활동 로그 자세히 패널 더 자세하게(작업 트리 `activity-log` · **커밋 `4a09a9b8` main 푸시** · 마이그레이션 없음) — 초까지 시각 · 직원 지금 역할 · 예약 묶음(채널 번호 복사 · 지금 상태 · 손님/인원 = `ops_admin.access` 또는 `guest_messages.view` · 금액 = `ops_admin.access`, 서버에서 뺌) · 「기록」 칸(보낸 곳 · 보관 기한 `expires_at`) · 묶인 기록 N줄 · 「판매 캘린더에서 열기」. 서버 액션 `loadActivityDetailExtrasAction`(`src/lib/activity-log-detail.ts`). 문서 57 §9.
- 2026-12-08 · 설정 › 연결 「알림 보내기」 세 줄 동시 선택 버그 수정(작업 트리 `beds24-webhook-ui` main 푸시 · 마이그레이션 없음) — 세 줄이 모두 item `slack` 이라 하나만 눌러도 셋 다 칠해지던 것을 줄 key(`?focus=daily|automation|ops`)로 판정(`isIntegrationRowSelected`), 상세는 그 알림 채널 줄로 스크롤 + 옅은 강조 · 문서 56.
- 2026-12-07 · 활동 로그 예전 기록 불러오기 + 예약 줄 「관리 화면 열기」(작업 트리 `activity-log` · **커밋 `2f5304e6` main 푸시 · 마이그레이션 `202612070701_activity_log_backfill` 로컬만 적용 · 확인 — 운영 적용 필요(0601 뒤, 앱과 같이)**) — 함수 `backfill_activity_log(회사)`(service_role 만, 마이그레이션 끝에서 모든 회사 한 번) 이 근태 · 연차 · 교통비 · 급여 회차 · 청소 배정 · 자동화 설정 · 수리 · 발주 · 분실물 · 불만 · 공지 · 게시글 · 제안 · 가격 기록의 사람 · 시각으로 지금과 같은 행동 키 줄을 원래 시각에 넣음(`metadata.backfilled` · `backfill_ref` 로 다시 돌려도 0줄, 실제 기록과 ±5분 겹침 건너뜀, 기한 지난 일 제외) · 화면은 흐린 「예전 기록에서 불러옴」 표시 · 예약 줄 「관리 화면 열기」는 판매 캘린더 권한이 있으면 판매 캘린더 `?resv=<예약 id>` 패널로(`activityRowHref`, 권한은 서버 `canAccessOpsAdmin`). 로컬: Demo 3줄 · 시험 데이터 28줄 → 다시 0줄. 문서 57 §9 · §10 · 04 · 01.
- 2026-12-07 · 활동 로그 손님 이름 보호(작업 트리 `activity-log` · **커밋 `2f5304e6` main 푸시 · 마이그레이션 `202612070601_activity_log_guest_privacy` 로컬만 적용 · 확인 — 운영 적용 필요(앱보다 먼저 또는 같이)**) — ① 손님 메시지 로그 줄은 `guest_messages.view` 도 필요(정책 표 · 레지스트리 · 쌓인 줄 채움) ② 개인정보 삭제 요청 때 로그 속 손님 이름 가리기 함수 `redact_activity_log_subject`(service_role 만 · 고칠 수 없음 트리거에 설정 + 글자 칸 넷만 예외 · 가린 일 한 줄) + 서버 액션 `redactActivityLogSubjectAction`(회사 대표만, 화면은 시안 승인 뒤) · `[redacted]` 는 사전 말로 그림(ko · ja · en). 문서 57 §8-1 · 04 · 05 · 01.
- 2026-12-07 · **PMS 0-D ④ 설정 › 숙소 정보**(작업 트리 `building-data-0d` · 커밋 `c2bc51c2` main 푸시 · 새 마이그레이션 없음 — ①의 `202612080001` 운영 적용 · 시드가 먼저) — 설정에 「숙소 정보」 탭(`/admin/settings/properties`): 건물 목록 · 순서(캘린더 순서) · 이름 3언어 · 종류 · 좌표 · 주소 · Beds24 숙소 연결 · 보관/복원, 고치기는 `property_info.edit`. 안쪽 「방 링크」 탭 = 옛 `/admin/ops/room-links`(`room_links.access` 있을 때만, 옛 주소는 보내기만 · 사이드바 「룸 링크」 줄 뺌). 문서 05 · 35 · 32 · 33 · 17c 「I. ④ 기록」.
- 2026-12-07 · **PMS 0-D ② 건물 상수 → 카탈로그 읽기**(작업 트리 `building-data-0d` · 커밋 `c2bc51c2` main 푸시 · 새 마이그레이션 없음 — ①의 `202612080001` 운영 적용 · 시드가 먼저) — 캘린더 순서 · 건물 키 · 사전 건물 이름 · 지도 좌표 · 코드 기본 주소/출입 번호(`PROPERTY_MAP_META` · `property-locations.ts`)를 지우고 회사 `buildings` 에서 읽음. 보관 건물은 캘린더 · 목록 · 지도 · 체크인에서 빠짐, 신주쿠 밖 건물이 있으면 지도 숨김, 빈 회사는 빈 값. ESLint 가드 `foldy-tenant/no-tenant-building-names`. **배포 전: 운영 `property_operation_infos` 에 건물마다 출입 번호 줄 확인.** 남김: `apps/checkin` · 첫 고객 옛 형식 3파일 · 사노 「운영 제외」 칸 결정. 부록 17c 「J. ② 기록」.
- 2026-12-07 · **Beds24 웹훅 설정 화면 「실시간 받기」**(작업 트리 `beds24-webhook-ui` · main 푸시 · **마이그레이션 `202612070401_organization_integrations_last_webhook_at` 운영 적용 · 확인 끝 2026-12-07(앱보다 먼저)** · 다음: Beds24 주소 · 헤더 바꾸기 → 신호 확인) — 설정 「연결」 Beds24 상세에 설정 안 함 · 한 번만 보여 주기(주소 · 헤더 이름 · 비밀값 복사) · 켜짐(마지막 신호 · 자세히 · 다시 만들기 확인 창) 세 상태, 상태 응답에 비밀값 없음 · 주소는 `NEXT_PUBLIC_APP_URL` 기준. 문서 56 · 17b · 04 · 01 · 22.
- 2026-12-07 · Vercel 에러 로그 조사 · 수정(작업 트리 `fix-logout-gin` · 커밋 `fdc691a0` main 푸시 · Vercel 두 프로젝트 성공 · **마이그레이션 `202612070301_guest_messages_trgm_fastupdate_off` 운영 적용 · 확인 끝 2026-12-07**) — ① 로그아웃 버튼이 모든 기기를 끊던 것 → 이 기기만(`scope: "local"`, 테스트 추가) ② 손님 메시지 넣기 8초 시간 초과(하루 몇 번, 메시지는 다시 들어와 잃은 것 없음) → 내용 검색 색인 `fastupdate = off` ③ `PLATFORM_HOME_ORGANIZATION_ID 없음` 경고는 Vercel env 이름 바꾸기만 — **✅ 2026-12-07 끝**: 운영에 새 이름 `PLATFORM_HOME_ORGANIZATION_ID` 가 실제로는 없었다(예전 「2026-12-05 완료」 기록이 틀림) → 사용자가 새 이름에 기본 회사 id 를 넣고 재배포 → 새 배포 로그에 경고 없음 확인 → 옛 `AUTOMATION_ENV_CHANNELS_ORG_ID` 모든 환경에서 삭제. `Refresh Token Not Found` 로그 자체는 끊긴 세션의 정상 처리(로그인 화면으로).
- 2026-12-07 · 12-07 감사 두 건(작업 트리 `pms-0b` 브랜치 `pms-0f4` · 마이그레이션 없음 · 커밋 `84856f6b` main 푸시) — Beds24 옛 주소 가격 웹훅의 방 찾기를 기본 회사(`getPlatformHomeOrganizationId`)로 고정 · 모르면 건너뜀(허용 목록 천장 188 → 187, 옛 주소는 0-C 마지막 정리에서 지움) · 번역 월 한도는 회사 한도를 늘 적용(공용 45만 자는 바닥선, 막힌 한도 `limit` 로 알림, 경고는 알림 일괄 때)
- 2026-12-07 · PMS 0-F 4단계 upsert 키 · 실시간(작업 트리 `pms-0b` 브랜치 `pms-0f4` · 커밋 `84856f6b` main 푸시 · **마이그레이션 `202612070201_org_conflict_keys` 로컬만 적용 — 운영 적용 필요, 적용 전 확인 SQL(머리말) 0 확인 → 마이그레이션 → 앱 순서**) — Beds24 건물 번호 키 2표 (회사, 번호) 유니크 + onConflict 바꿈 · 부모 uuid 키 8표 복합 외래키(다른 회사 부모 id upsert = 23503) · `clearDeferredRefresh` 회사 조건(천장 169) · 알림 실시간 신호를 브라우저가 세션 회사로 거름(`notificationLiveSources(userId, orgId)`) · 가드 테스트 2개(문서 17 §3)
- 2026-12-07 · PMS 0-F 3단계(작업 트리 `pms-0b` 브랜치 `pms-0f` · 마이그레이션 없음 · 커밋 `99cde9e2` main 푸시) — 「고침」 146줄 영역별로 고치고 남은 줄 다시 판정: 고침 0 · 조건 없음 170(연결 단위 58 · 부모로 확인 79 · 플랫폼 18 · 사람 단위 15) · 천장 310 → 170 · 17d 다시 만듦. 동작 변화: 공지 관리 · 초대 목록은 지금 고른 회사만 · 초대 코드 만들기 · 켜기/끄기 · 삭제는 세션 회사에만(서버 · 조직 없는 개발자 세션은 「회사를 고른 뒤 관리」 안내만) · 다른 회사 리뷰를 불만으로 바꾸기는 `not_found` · 다른 회사 이력이 있는 직원 삭제는 멤버십만 · 출퇴근 기기 기억은 회사별. 다음 4단계(ESLint 오류) · 두 회사 시험 · 합류 막이 해제.
- 2026-12-07 · PMS 0-F 1 · 2단계(작업 트리 `pms-0b` 브랜치 `pms-0f` · 마이그레이션 없음 · 커밋 `6ad79b82` main 푸시 · 호출부 동작 변화 없음) — 조직 소유 표 생성(136 · 자식 7) · 정적 검사기로 `.from(<조직 표>)` 1,572개 판정(독립 리뷰 뒤 엄격하게 — 조건 없음 310 → 목록 17d, 고침 146 · `.in/.or` 은 약한 조건) · `OrganizationId` 브랜드 · `orgScoped()` · `forEachOrganization()` · 허용 목록(천장 310, 줄기만) + 가드 테스트 `org-scoped-queries.test.ts`(새 조건 없는 쿼리 · 낡은 줄 · 캐시 키 · 신뢰 생성자 · 면제 주석 고정 · `.from(변수)` 16 · `as OrganizationId` 캐스트) · `orgScoped` upsert onConflict · update 조직 고정 · `forEachOrganization` 1000곳씩 · ESLint 경고 `foldy/org-scoped-service-query`(194건, 오류 0). 다음: 3단계 영역별 고치기. 문서 17 §3 · 17d · 22.
- 2026-12-07 · PMS 0-F 임시 막이 **해제**(작업 트리 `pms-0b` · 브랜치 `pms-0f4` · 마이그레이션 없음 · 커밋 `84856f6b` main 푸시) — 4단계 마무리로 `isBlockedCrossOrgJoin` · 오류 키 `other_org_membership` · env `ALLOW_CROSS_ORG_JOIN` 을 모두 지움. 초대 코드 합류는 다시 0-B 방식(회사 A 소속이 B 코드로 가입하면 회사 바꾸기와 같은 감사 한 줄 · `orgChanged`).
- 2026-12-07 · **메뉴 합치기 4/4 — PC 공지 · 게시판 + PC 메시지 | 피드백 + 「문의 · 버그 신고」(0-H, 커밋 `87c5b97a` main 푸시)** — PC 사이드바 「공지 · 게시판」 한 줄 · 공지 | 게시판 신고 탭(신고 탭은 `board.moderate`, 탭 하나면 탭 줄 숨김) · 「손님 메시지」 줄에 메시지 | 피드백 탭, 「게스트 피드백」 줄 뺌 · 메시지 권한 없으면 그 줄이 「게스트 피드백」으로 `/admin/complaints` 를 열고 `/admin/messages` 직접 접근은 피드백으로 보냄 · 메뉴 3개(게시판 신고 · 게스트 피드백 · 리넨 반품) 빠짐 · 버그 신고 → 「문의 · 버그 신고」(ko · ja · en, 서랍 · 계정 · 지원 안내 문구, id · 주소 그대로) · 서랍 아래 줄은 좁으면 두 줄로. 주소 · 권한 키 · DB 그대로. 문서 05 · 11 · 23 · 25 · 47 · 16 · 22.
- 2026-12-07 · **메뉴 합치기 3/4 — 모바일 요청 · 리넨 + PC 비품 · 리넨(0-H)** — 모바일 「린넨 반품」 줄을 빼고 요청 화면 탭 줄 끝에 「리넨」 탭(리넨 화면들도 「요청」 강조 · 같은 머리) · 예전 하단 탭 `linen-return` 은 읽을 때 `requests` 로(DB 그대로) · 「요청」 숫자는 처리할 요청만(리넨 기록 수는 합치지 않음) · 넘치는 탭 줄 오른쪽 끝 흐림 · 서랍 검색 별칭(린넨 · 반품) · ko 표기 「리넨」 통일. PC 「주문/비품」→「비품 · 리넨」 한 줄 + 「주문 | 리넨 반품」 탭(공용 `AdminSectionTabs`) · 리넨 반품 줄 뺌 · 주문 내보내기 제목 「주문」 · 주소 · 권한 그대로. 문서 16 · 05 · 19 · 10 · 22.
- 2026-12-07 · **메뉴 합치기 2/4 — 모바일 손님 메시지 · 피드백(0-H)** — 「손님 메시지」 줄 하나에 「메시지 | 피드백」 탭 · 탭 하나라도 보이면 줄 표시 · 메시지 권한(`guest_messages.view`) 없으면 「게스트 피드백」 줄로 보이고 탭 줄 숨김 · 예전 하단 탭 `complaints` 는 읽을 때 `messages` 로(DB 그대로) · 보이는 탭 숫자만 합산 · 서랍 검색은 보이는 탭 이름만 · 메시지 큰 제목 34px 로 맞춤 · 주소 그대로. 문서 16 · 47 · 25 · 22.
- 2026-12-07 · **메뉴 합치기 1/4 — 모바일 공지 · 게시판(0-H)** — 메뉴 「공지 · 게시판」 한 줄 · 두 화면 위 공용 탭(`SectionTabs`) · 예전 하단 탭 `board` 는 읽을 때 `announcements` 로(DB 그대로) · 서랍 숫자 합산 · 주소 그대로. 남은 것: 손님 메시지 · 피드백, 요청 · 리넨, PC 화면 · 사이드바, 문의 · 버그 신고 이름. 문서 16 · 11 · 23 · 22.
- 2026-12-07 · **회사별 기능 스위치 구현(D11 · 0-H, 커밋 83854ea7 · 05437738 · 운영 적용 끝)** — `organization_features`(`202612070006`, 운영 적용 · 확인 끝 2026-12-07: Foldy Demo · Haru 4줄 모두 켬) · 채용 · 할 일 · 업무일지 · 제안함을 메뉴 · 페이지 · 서버 액션 · cron · 알림 · 홈 카드에서 막음, 지금 회사는 모두 켬 · 새 회사 꺼짐 · 데이터는 그대로. 설계 17 §2-7.
- 2026-12-07 · 기능 정리 D11 결정(문서만) — 경비 영수증 기획(29) 지움 · 채용 · 할 일(프로젝트 · PC 투두 포함) · 업무일지 · 제안함은 새 회사 기본 꺼짐(회사별 기능 스위치) · 게시판 → 공지 · 게스트 피드백 → 손님 메시지 · 리넨 반품 → 주문 비품 · 방 링크 → 숙소 정보 설정 합치기(메뉴만) · 버그 신고 → 문의 · 버그 신고. 진행 22 「0-H」, 결정 50 D11 · 01
- 2026-12-07 · 활동 로그 3단계 기능별 기록(작업 트리 `activity-log` · 커밋 2개 → main 배포 · **운영 `202612070101` + `202612070501` 적용 · 확인 끝 2026-12-07**) — 남은 기능 전부에 기록을 붙임(판매 캘린더 차단 · 수기 예약 · 방 연결 · 가격 작업 실패 / 손님 메시지 메모 · 후보 · 저장 답장 · 자동 규칙 / 근태 · 휴가 · 교통비 · 급여 · 직원 서류 / 계정 로그인 · 로그아웃 · 비밀번호 · 가입 / 할 일 · 프로젝트 · 업무일지 예약 / 청소 · 배정 · 체크인 · 리넨 / 불만 · 분실물 · 정비 · 발주 / 공지 · 게시판 · 제안 · 버그 · 채용 · 설정 · Slack · Beds24 연결) — 새 기능 15개(26개), 행동 약 265개 세 언어. 정책 표는 새 마이그레이션 `202612070301`(0101 은 1단계 그대로) — 정책 없는 기능은 넣기 거절(모르면 막기) · action 접두사 checkin/recruit/staff_document 이중 확인. 상태 이름은 기능별 사전(`activityLog.statusValues`) · 중요도 사전 · 교통비 금액 회사 통화. 예약 기록은 금액이 있어 **7년 보관**으로(웹훅 줄 포함), 웹훅 예약 대상은 「건물 방」, PC 리넨 기록은 메모 본문 대신 `has_note`. 남은 것: 손님 사전 등록(서버 없음) · 0-G 회사 만들기/지우기 · 체크인 숙소 이름 하드코딩(제품 문제). 문서 57 §4 · §5 · §7
- 2026-12-07 · 활동 로그 2단계 화면(작업 트리 `activity-log` · **커밋 `74c656b4` main 푸시**) — PC `/admin/activity-log`(설정 위, 공용 기간 피커 · 드롭다운 · Excel+PDF · 엑셀처럼 촘촘한 6열 표 · 열 너비 끌기/두 번 눌러 맞추기 사람마다 저장 · 1분 묶음 펼치기 · ↑↓/Enter/Esc/Space · 오른쪽 패널 · 키셋 「더 보기」 · 첫날/거르기/오류 빈 상태) + 모바일 `/mobile/activity-log`(폰 목록 + 거르기 시트 + 자세히 시트 · 폴드 표 · 태블릿 목록|자세히 칸), 메뉴 = PC 설정 위 · 폰 메뉴 계정 설정 · 버그 신고 위 고정 줄(**자리 사용자 확인 대기**). 회사 시간대를 못 읽으면 도쿄로 대신하지 않고 오류 상태. 다음: 독립 검사 → 3단계 기능별 기록. 문서 57 §9
- 2026-12-07 · 활동 로그(「로그」) 1단계 바닥(작업 트리 `activity-log` · 마이그레이션 `202612070101_activity_log_foundation` 로컬 적용 · 확인 · **커밋 `74c656b4` main 푸시 · 운영 적용 끝(2026-12-07)**, 캔버스 VXwffdA4…) — `audit_logs` 확장(누가 · 기능 · 대상 · 바뀐 값 · 결과 · 민감 키 · 보관 · IP/기기 · 묶음 키) · 권한 `activity_log.view`(대표 · 전무 · 개발자 기본) · 민감 줄은 기능 권한(서버 + RLS) · 고칠 수 없음(트리거 + 권한 회수) · 보관 7/2/1년 매일 정리(pg_cron) · 기록 함수 `src/lib/activity-log.ts` · 조회/내보내기 `activity-log-query.ts`(회사 시간대) · 기록 붙인 곳: 판매 캘린더 가격 · 최소 숙박 · 손님 답장 · 자동 안내 · Beds24 웹훅 예약. 검사 13건 고침(옛 플랫폼 관리자 읽기 정책 지움 · CHECK 대신 넣기 트리거 · `.or()` 한 식 · 엄격한 커서 · 행동으로도 민감 판정 · 웹훅 응답에서 손님 정보 뺌 · 바뀐 것 있을 때만 예약 변경/취소 · 방 이름 구조 저장 후 번역 · 행동/칸 이름 세 언어 · 응답 뒤 기록 · isIP). **운영 적용 전 `audit_logs` 줄 수 확인(표 전체 갱신 · 일반 인덱스라 적용 동안 쓰기 멈춤, 많으면 새벽에)**. 다음: 2단계 화면 → 3단계 기능별 기록. 문서 57
- 2026-12-07 · 판매 캘린더 점검 8번 수정(작업 트리 `sales-edit-readback` · 마이그레이션 없음 · 커밋 `6ce65c0a` main 푸시) — 예약 수정(`submitReservationEdit`)의 Beds24 보내기가 던지면(시간 초과 · 연결 끊김) 바로 실패하지 않고 옮기기와 같은 도우미 `readBackAfterWriteThrow` 로 다시 읽어 보낸 모든 칸으로 판정(`judgeBookingReadbackAfterThrow`) — 다 반영 = 성공 · 일부 = `not_applied` · 하나도 안 바뀜 = `beds24_failed` · 글 칸 확인 불가나 못 읽음 = `unconfirmed`(화면 `rsErrUnconfirmed` 재사용), 다시 읽은 값으로 늘 우리 표 맞춤, 429 = `cooldown` · 다시 읽기 429 = 쿨다운. 33 「예약 수정」 · 01 한 줄. 테스트 `ops-manual-booking-concurrency.test.ts` · `ops-booking-edit.test.ts`.
- 2026-12-07 · PMS 0-B 회사 바꾸기 화면(작업 트리 `pms-0b` · 마이그레이션 없음 · main 푸시, 시안 N6fEat82…) — 소속 active 회사 2곳 이상일 때만: PC 오른쪽 위 아바타 → 내 메뉴 팝오버(내 정보 · 다른 회사로 이동 · 로그아웃, 같은 카드 안 「회사 고르기」 목록) · 모바일 메뉴 서랍 「다른 회사로 이동」 줄 → 공용 BottomSheet. 목록은 서버 `listSwitchableOrganizations` → `session.switchableOrganizations`, 고르면 진행 표시 → 성공 햅틱 → 흰 화면 120ms → `finishOrgSwitch`, 실패 빨간 한 줄. 사이드바 `.orgsw` 는 회사 설정 링크로 남기고 화살표 뺌. 문구 `dictionary.orgSwitch`(ko · ja · en). 문서 16 · 05 · 17a 「0-B」 · 22. 화면 캡처 확인은 아직.
- 2026-12-07 · PMS 0-B 서버 쪽 구현(작업 트리 `pms-0b` · 마이그레이션 없음 · 커밋) — 「지금 회사」 결정 함수 `resolveActiveMembership`(`src/lib/active-organization.ts`, 마지막 회사 → 가장 오래된 active 소속 → 플랫폼 · 되돌리기 `ORG_SWITCH_ENABLED`)을 세션 · 온보딩이 함께 씀(도착 역할 · 데이터 회사 어긋남 해소) · 공용 액션 `switchOrganization`(`src/actions/organization-switch.ts` — uuid · ready · active 소속 · 회사 active, `audit_logs` `organization.switch`, `revalidatePath("/", "layout")`, 도착 `/admin`·`/mobile`) · 저장 키 `src/lib/org-storage.ts`(`foldy:org:<id>:…`, 옛 키 한 번 옮김 · 바꿀 때 정리 — 업무 초안 · 기타 청소 마지막 건물 · 매출 요약 뺀 건물) · `purgeNavCaches`(`src/lib/nav-cache.ts`). 스위처 화면은 **시안 먼저**(사용자 결정) · 대리 보기 0-G · 회사 조회 가드 테스트 0-F. 문서 17a 「0-B」 상태 줄 · 17 · 05 · 01 · 22. 같은 날 사용자 결정 2개 반영: 정지 · 보관 회사는 「가장 오래된 소속」에서도 건너뜀(전부 그렇다면 온보딩 「팀 참여」) · 초대 코드로 다른 회사 가입 = 바꾸기(공용 `commitActiveOrganization` 감사 한 줄 + `orgChanged` → 화면 `finishOrgSwitch()`, `src/lib/org-switch-client.ts`). · **같은 날 방향 결정**: 스위처 화면은 작게(소속 active 회사 2곳 이상일 때만 프로필 메뉴 안 「다른 회사로 이동」 한 줄), 회사 안 그룹은 안 만듦(필요하면 직원별 담당 숙소), 0-B 화면은 0-F · 0-G 뒤.
- 2026-12-07 · 보안 점검(2026-11-26) 「낮음」 5개 수정(작업 트리 `security-low` · 커밋 · **운영 마이그레이션 `202612070003` · `202612070004` · `202612070005` 적용 · 확인 완료(2026-12-07)**, 순서 0005 → 0003 · 0004 → 앱) — 지운 게시글 첨부 저장소 읽기 막음 · Beds24 수신 기록 원문 30일 · 줄 180일 매일 정리 · `/api/client-errors` 16KB 를 읽기 전에 413 · 번역 한도 빈 칸 = 새 회사 몫 100,000자(기존 회사 450,000 유지) · `/admin` 홈 회사 없는 세션에서 운영 요약 · 실시간 구독 안 염. 숫자 두 개(100,000자 · 30/180일) 사용자 확정(2026-12-07, 번역 도구는 상품화 때 교체 · 유료 전환 예정). 자세히: `docs/engineering/05-rls-permissions.md` 「보안 점검 「낮음」 5개 수정(2026-12-07)」.
- 2026-12-07 · 회사별 건물 · 방 규칙(작업 트리 `org-building-rules` · 커밋 `34593bc6` · **운영 마이그레이션 `202612070002_org_building_rules` 적용 · 우리 회사 시드(사노 · 오쿠보B · STAY ARI 큰방 5개) 확인 완료(2026-12-07)**) — 임박 빈방 제외 · 매출 합계 제외 · 큰방을 `properties.exclude_from_urgent_vacant` · `exclude_from_sales_total` · `rooms.is_large` 로(코드 상수 지움, 새 회사 = 규칙 없음), 설정 › 판매 캘린더 탭(`ops_calendar.write`). **적용 순서: 마이그레이션 → 우리 회사 시드 SQL(사노 둘 · 오쿠보B 매출 · STAY ARI 101 · 102 · 201 · 202 · 302) → 앱 배포.** 문서 33 「회사별 건물 · 방 규칙」.
- 2026-12-07 · 판매 캘린더 점검 수정(작업 트리 `sales-audit-fix` · 마이그레이션 없음 · 커밋 `e0fb9080` main 푸시) — 요금 · 차단 읽기 실패 경고(PC · 모바일) · 알림 건물 이름 번역 · 서버 액션이 던져도 「반영 중」에 안 멈춤(`settleOpsAction`) · 노쇼 취소 서버 거절(사용자 결정) · 가격 작업 이전 값 못 읽으면 안 보냄(5번째 `before_read_failed`) + 회사마다 따로 · 예약 입력 상한 · 없는 날짜 거절 · 입력칸 `maxLength`. 1번(건물 이름 코드 고정 → 회사 설정)은 따로 — 문서 33 「점검 수정(2026-12-07)」 · 01.
- 2026-12-07 · PMS 0-E 구현(작업 트리 `pms-0e`, **`25886df0` · `64bcf7de` main 푸시 · 배포 · 로컬 Supabase 실제 역할 확인 통과 · 운영 마이그레이션 `202612070001_org_locale_columns` 적용 · 확인 끝**) — `organizations` 네 칸(not null · DB 기본값 없음, 기존 회사 Asia/Tokyo · JPY · JP · ko) + 시간대 검사 · 바꾸기 잠금 트리거(대표 → `org_locale_locked`, 플랫폼 운영자 · 서비스 역할만), 나라 프리셋 `src/config/country-presets.ts`(JP 만 출시) · `getOrgLocale`(`src/lib/org-locale.ts`, 기본값 없음) · `src/lib/zoned-date.ts`(새 코드용), 회사 만들기 2곳이 프리셋으로 네 칸 채움, 가드 `no-new-tokyo-literal.test.ts`(지금 파일 얼림). 독립 검사 고침 반영. 적용 순서 · 되돌리기 · 확인 SQL = 07 「회사 시간대 · 통화 · 나라 · 기본 언어」. 다음: 커밋 · 푸시 · 운영 적용(각각 허락)
- 2026-12-07 · PMS 0-E 설계 고침(문서만, 작업 트리 `pms-0e`) — 사용자 「추후 다른 나라도 출시」: `organizations` 나라 · 시간대 · 통화 · 기본 언어는 **DB 기본값 없음**(기존 2곳만 도쿄 · JPY · JP · ko), 나라 프리셋 표 + 「출시됨」 스위치(지금 일본만 가입), 시간대 · 통화 · 나라 바꾸기 잠금(플랫폼 운영자만). 마이그레이션 이름 `202612070001_org_locale_columns.sql`. 구현은 foldy-f7 지시 대기. 문서 17a 「0-E」 · 17 · 22 · 01.
- 2026-12-05 · PMS 0-A-2 · 0-C 운영 반영 끝 — `df8e8711` · `2d32237a` main 푸시 · 배포, 운영 마이그레이션 6개 적용, Beds24 adopt-env 한 번 실행(기본 회사 연결 생성 · 동기화 확인), Slack 「Foldy」 앱 회사 연결 · 채널 고르기 · 시험 메시지 확인(2026-12-05). Slack 연결 실패 원인 = 미들웨어가 `/api/*` 의 `?code=` 를 Supabase 콜백으로 가로챔 → `/api/*` 제외(`2d32237a`, 07 「Slack 앱 설정」). 비공개 채널은 그 채널에서 `/invite @Foldy` 뒤에 목록에 나온다. 옛 env `BEDS24_DEFAULT_ORGANIZATION_ID` · `AUTOMATION_ENV_CHANNELS_ORG_ID` Vercel Production 에서 삭제 · 재배포(2026-12-05) — 이제 `PLATFORM_HOME_ORGANIZATION_ID` 하나만. 재배포 뒤 오류 · 경고 0 · pg_cron 실패 0 · Beds24 웹훅 수신 정상. 남은 확인: 다음 예약 변경 뒤 Beds24 커서가 앞으로 가는지.
- 2026-12-03 · PMS `pms-0c2` main 위로 rebase + 기본 회사 env 하나로 합침(작업 트리 `pms-0c2`, **→ 커밋 `df8e8711` · main 푸시 · 2026-12-05 운영 반영 끝**) — env 하나로 합침(`PLATFORM_HOME_ORGANIZATION_ID`). 옛 이름 `AUTOMATION_ENV_CHANNELS_ORG_ID` 는 비었을 때만 대신 씀(경고 한 번). 두 값이 다르면 닫힘(경고 한 번). 판정은 `src/lib/platform-home.ts` `getPlatformHomeOrganizationId()` 하나 — 자동화(`channels` · `runner` · `console-data` · `data`)는 옛 이름을 직접 읽지 않는다. Beds24 env 토큰 마지막 문(`credit-ledger.ts` `envTokenRefusal`)도 같은 함수 · 값이 UUID 모양이 아니면 닫힘(경고 한 번). **배포 전에 운영 Vercel 에 어느 값이 있는지 확인하고, PLATFORM 으로 옮긴 뒤 옛 값을 지움.** rebase 에서 main 의 손님 메시지 규칙(매핑이 정확히 한 회사일 때만, 기본 회사로 안 떨어짐)이 이김 — 연결 주소 웹훅은 그 연결 회사 고정 규칙만 남음 · 기본 회사 운영 경보 자리가 없으면 건너뜀 줄 안 남김(main 그대로). 시험 `platform-home.test.ts`(다섯 조합 · 경고 한 번) · `automation-env-channels-org.test.ts` 새로. 문서 07 · 05 · 17a · 17b · 17 · 36 · 19 · `.env.example`.
- 2026-12-03 · 손님 메시지 점검 수정(main 푸시 · 마이그레이션 `202612030501_guest_messages_hardening.sql` **운영 적용 · 확인 완료 2026-12-03** — 두 표 authenticated UPDATE 권한 · 정책 0줄, 배포 뒤 1시간 메시지 24줄 정상 수신) — 메시지는 Beds24 매핑이 정확히 한 회사일 때만 넣음(서버 기본 회사로 안 떨어짐, 매핑 못 읽으면 다음 보정 조회가 다시) · 401 만 토큰 비우고 한 번 재시도(같은 토큰이면 안 함 · 20초 창 안) · 403 은 거절 · 보내기 전 실패는 시도 횟수 대신 만든 지 6시간 한도 · 발송/자동 안내 크론 회사 순서 5분마다 돌림 + 계획 45초 마감 · 켜 둔 규칙 회사 끝까지 읽기 · 되돌아온 메시지 짝짓기(만든 순서 · 이미 짝지은 줄 제외) · 저장 실패 때 나갔을 수 있는 줄만 「모름」, 나머지는 원래 결과 다시 적기 · 자동 안내 실행 기록 맞춤 · 번역 미리보기 회사별 10분 캐시 · 보정 조회 인가 먼저 · 페이지 상한은 오류로 안 보임 · 과거 가져오기 엄격 읽기 · 규칙 회사 목록 읽기 실패는 던짐 · 여러 회사 보정 조회 크레딧 선은 플랫폼 기본(한 회사 값이 남의 조회를 멈추지 않게) · 두 표 브라우저 UPDATE 권한 · 정책 회수 · 예약 패널 출입 코드 가림(모르는 건물은 숫자 전부) · 답장/메모/미리보기/다시 보내기 실패해도 화면 안 깨지고 글 남김 · PC 필터 바꾸면 선택 다시 정함 · 사진 버림 안내 · 영어 라벨 먼저 문구. 운영 확인(읽기): 최근 60일 대화 2,649개 모두 건물 연결 · Beds24 건물 9곳 한 회사 — 기본 회사 제거로 빠지는 메시지 없음. 문서 47 「2026-12-03 점검 수정」 · §5-20 · eng 04 · 05 · 19 C15 · 22 K2.
- 2026-12-03 · OTA 바로가기 Booking.com 관리 화면 보강(main 푸시 · 마이그레이션 없음) — 관리 화면 주소가 비어도 숙소 ID(`listing_id`)로 「관리 화면 열기」(`resolveBookingHostUrl`) · 손님 페이지만 있으면 묶음 안 「관리 화면 연결」(같은 붙여 넣기 UI, 공용 액션 `connectBookingHostLink` — 숙소 ID 있는 관리 화면 주소만, 손님 주소 · 메모 유지, `expectedUpdatedAt` 그대로). PC 팝오버 · 모바일 시트 같음, Airbnb 그대로. 시험 `ops-ota-links-model.test.ts`. 문서 35 · 05 · 16 · eng 05.
- 2026-12-03 · 자동화 관제실 점검 수정(커밋 `1c23875c` main 푸시 · 마이그레이션 `202612030401_automation_hardening.sql` 운영 적용 완료 2026-12-03 · Vercel `AUTOMATION_ENV_CHANNELS_ORG_ID` 설정 완료) — 환경변수 Slack 채널 · 운영 경보 채널은 지정한 회사만(없으면 아무도) · 건물 목록/순서/방 코드는 회사 활성 객실 카탈로그 · 활성 회사만 틱 · 6표 anon/authenticated 권한(SELECT 포함) 회수 · 재시도 대기 존중 · 실패 줄 키 풀기 · 「결과 모름」 경보 · 조건부 저장 · 이벤트 자리 보존 · 지금 보내기 30초 키 · 점검 10분 락 · 모바일 공용 확인 창 · 타이머 정리 — 36번 「점검 수정(2026-12-03)」
- 2026-12-03 · 판매 캘린더 「OTA 바로가기」(커밋 `6678f0cb` main 푸시 · 마이그레이션 없음, 시안 K2d3tnEp…) — 권한 A(`ops_admin.access` + `room_links.access`, 페이지 값 · 공용 액션 `src/actions/ops-ota-links.ts` · 저장 본체 `room-links-write.ts` 세 겹) · PC 객실 이름 → 320px 팝오버 · 모바일 객실 하나 고르면 도구줄 「OTA 바로가기」 → 시트(폴드 · 태블릿 같음) · 비었으면 복사한 주소 붙여 넣어 연결(비어 있을 때만) · 예약 패널/시트에 「…에서 이 예약 열기」. 시험 `ops-ota-links-model.test.ts`. 문서 35 「판매 캘린더 OTA 바로가기」 · 05 · 16 · eng 05 · 19. 실제 브라우저 확인 · 채널 예약 주소 형식 운영 확인 아직.
- 2026-12-03 · 룸 링크 점검 수정(커밋 `2809bb0c` main 푸시 · 마이그레이션 `202612030201_room_links_hardening.sql` 운영 적용 완료) — 우리 회사 건물 상수 · 기본 주소 제거(그 회사 Beds24 목록 기준) · 저장 충돌 보호(`expectedUpdatedAt`) · 줄 복사 대상 PC/모바일 하나(`pickRowCopyUnit`, 쉬는 유닛 제외) · 링크 https · 도메인 · 2048자 검사 · 모바일 복사 실패 알림 · 검색 · 선택 키 · DB 쓰기/TRUNCATE 권한 회수 · 이름 대소문자 무시 유일. `docs/product/35` 「점검 수정(2026-12-03)」
- 2026-12-03 · 재류카드 · 직원 서류 점검 수정(마이그레이션 `202612030102_staff_documents_hardening.sql` **운영 적용 완료(2026-12-03)**) — 세 표 anon/authenticated 권한 회수 · 정책 개발자 갈래 뺌(결정 B) · 인쇄 화면 열람 기록 · 자동 읽기 한도 DB 함수 · 확인 겹침(stale) · 23505 재시도 · 마이넘버 만료 묶음 제외 · 영주자 카드 유효기간 · PC 대신 올리기 연도 단추 · 버킷 4MB/jpeg · 권한 묶음 access(결정 A). 문서 41 「점검 수정(2026-12-03)」 · 04 · 05 · 01.
- 2026-12-03 · 채용 점검 수정(main 푸시 · 마이그레이션 `202612030101_recruit_hardening.sql` **운영 적용 · 확인 완료 2026-12-03** · 운영자 SQL = Haru 1곳 받기 켬 · 확인 완료) — 회사 묶기(사이트 주소 · Firebase 프로젝트를 `organization_settings` 새 칸으로, 코드 기본값 · env 대체 없음, 연결 안 한 회사는 「채용 사이트 연결 안 됨」) · 상태 변경 · 메모 저장 동시성(실제 바뀐 줄 수, `stale` 토스트 + 새로 불러오기) · 일괄은 목록에 있는 선택만 · 목록 못 읽으면 `AdminLoadError` · 숫자 1,000줄 안 잘림 · 단계 탭 숫자가 필터를 따름 · 전화번호 숫자만 비교 · 실시간 다시 붙으면 새로 받기 · 이력서 누를 때 다시 서명 · 삭제는 이력서 폴더 통째로 · 표 권한 회수(TRUNCATE 포함) + 실시간 신호 칸(id · organization_id · status · updated_at)만 select. 독립 검사 뒤 2차: 메모 저장 DB 함수 `recruit_save_review_note`(service_role 만, 긴 메모 414 방지) · 저장값 · 비교값 같은 다듬기 · 화면 저장 줄 세우기 · 일괄 일부 성공 시 못 바뀐 줄만 선택에 남김 · 원문 크기를 DB 와 같은 방식으로 재기 · 회사 설정 제약 not valid · 이력서 경로 폴더 확인 · 실시간은 다시 붙을 때만 새로 받기. **배포 순서: 사전 확인 → 마이그레이션 → 운영자 SQL(회사마다) → 사전 확인 0건 · validate → 앱.** 문서 30 「2026-12-03 채용 점검 수정」 · 04 · 05 · 07 · 19.
- 2026-12-03 · 오픈소스 라이선스 안내 페이지 `/legal/licenses`(main 푸시 · 마이그레이션 없음) — 로그인 없이 열리는 공개 페이지(ko/ja/en, `?lang=`), `LegalPageShell` 탭에 「오픈소스 라이선스」 추가 · 계정 화면 법률 링크에 추가(로그인 화면은 약관 · 방침 오버레이와 도움말 링크뿐이라 그대로). 맨 위에 LGPL-3.0(heic-to · libheif: 수정하지 않고 HEIC 고를 때만 별도 모듈로 불러옴 · 원본 소스 · 전문 주소), 아래에 운영 의존성 전체(접힌 라이선스 전문). 목록은 `npm run licenses:generate`(`scripts/generate-open-source-licenses.mjs`) → `src/lib/legal/open-source-licenses.json`, 시험 `open-source-licenses.test.ts` 가 package.json 과 어긋나면 실패.
- 2026-12-03 · PMS 0-C-2b-2 세 번째 수정(작업 트리 `pms-0c2`, **→ 커밋 `989b3d60` · main 푸시 · 2026-12-05 운영 반영 끝**, `202612030402` 머리말만 보탬) — 7일 넘은 가격 작업은 보내는 순간(`claimNextJob`) 집지 않고 `stale:max_age` 로 끝냄 · 예약 연결 다시 연결 직전 그 회사 묵은 작업 `stale:reconnected` · refresh 가 대상 몫을 앎(잠금 기다림 · 토큰 요청 signal · `time_budget`, 크론 대상 · 웹훅 40초) · adopt 확인 기억 세대 번호 + adopt-env 성공 때 지움 · 마지막 문 통과는 어댑터의 숨긴 심볼만(hint 글자로는 403) · `missing_env` · `home_not_configured` 는 기다림으로 두고 이유 기록. 자세히: 17b 「0-C-2b-2 세 번째 수정」.
- 2026-12-03 · PMS 0-C-2b-2 마지막 수정(작업 트리 `pms-0c2`, **→ 커밋 `989b3d60` · main 푸시 · 운영 `202612030402` 적용 끝(2026-12-05 확인)**) — env 토큰은 env 범위 안에서만 · 기본 회사가 adopt 되면 env 토큰 거절(60초 기억, 확인 실패 닫힘) · 개발 백필 라우트도 회사 범위 · pg_cron 틱 판단을 앱과 같게(돌 수 있는 회사 작업만 · 연결별 쿨다운 · 미룬 재조회는 통과, PGlite 옛 · 새 비교) · 7일 넘게 기다린 가격 작업 `stale` 실패 · tick 계획 DB 오류 503 · 옛 웹훅 서비스 설정 오류 202 · 백필 `partial-time-budget` + 이어진 횟수 경고 · refresh 잠금 기다림 12초 · 다시 연결 표시가 바뀌면 물러서기 지움 · 이모지 되살리기 회사 범위 · `after()` 범위 시험 · 「확인 못 함」 숙소를 방 매핑으로 찾고 못 찾으면 `unknownProperty`. 적용 순서 · 되돌리기 · 판단: 17b 「0-C-2b-2 마지막 수정」 · 07.
- 2026-12-03 · PMS 0-C-2b-2 Beds24 연결마다 안정적으로(작업 트리 `pms-0c2`, **→ 커밋 `989b3d60` · main 푸시 · 2026-12-05 운영 반영 끝**) — 토큰 갱신 한 번만 · 그 연결만 물러서기 · Beds24 호출 시간 제한 30초 · 다시 연결 잠금 + 비밀 먼저 쓰기(고아 토큰 없음) · Slack 설치 중간 실패면 「다시 연결 필요」 · 연결별 429 쉬기 · 6시간마다 숙소 다시 보기(`missing_property_ids`) · 60초 라우트 대상별 시간 몫 · 순서 돌리기 · 건너뜀 기록 · 남은 진입점(tick · 가격 15분 · 가격 작업 · 후기 · 손님 과거 가져오기 · 웹훅 두 주소 · 판매 캘린더 쓰기 · 크레딧 화면 · 자동화 관문) 모두 회사 연결 범위 + `beds24Fetch` 마지막 문(범위 밖 다른 회사 403) · adopt-env 스위치 켬 · `'main'` 은퇴(env 경로는 유지). 운영 순서: 배포 → `202612030301` 적용 → `PLATFORM_HOME_ORGANIZATION_ID` 확인 → adopt 한 번(17b 「0-C-2b-2 구현」 · 07). **검토 뒤 수정(같은 날)**: tick 은 돌 수 있는 회사 작업만 세고 연결 없는 회사 작업은 `failed`(`no_connection`) · 가격 작업이 안 돌면 같은 tick 에 미룬 다시 읽기 · 마지막 문 엄격(기본 회사 값 비었음 · 회사 모름도 403, 범위 없으면 `fn` 안 부름) · 웹훅 옛 주소 범위 없음 202 미룸 · DB 오류 503 · 60초 몫 마감을 백필 · 숙소 다시 보기 · 손님 메시지 보정까지(뒤에서 자름 · 크론 종류로 순서 섞기) · refresh 프로세스 사이 잠금 `beds24_refresh:<연결>` · 다시 연결 잠금 260초 · 쉬는 중 429 는 기록 안 함 · 「확인 못 함」 다시 읽기는 보이는 숙소만 · 되돌릴 때 회전이 일어났으면 env 토큰은 다시 발급해야 함(17b 「0-C-2b-2 수정」).
- 2026-12-03 · PMS 0-C-2b-1 Beds24 연결별 동기화(작업 트리 `pms-0c2`, **→ 커밋 `d4c27eb7` · main 푸시 · 운영 `202612030301` 적용 끝(2026-12-05 확인)**) — 연결 범위(`withBeds24Credential`) 안에서 그 연결의 토큰 · 커서(`beds24_integration_sync_state`) · 잠금 · 쿨다운 · 계정 크레딧 · 장부 이름. 예약 정합 · 손님 메시지 보정 · 보내기가 대상마다(하나 실패해도 다음은 돈다). 연결 줄 없는 기본 회사(Haru)는 지금 그대로 env. `BEDS24_DEFAULT_ORGANIZATION_ID` 은퇴. env 토큰 → 연결 줄 1회 단계 `POST /api/beds24/adopt-env` 는 **0-C-2b-2 배포 뒤에만**. 순서 · 되돌리기: 마이그레이션 머리말 · 07 · 17b 「0-C-2b-1 구현」. 감사 수정(같은 날): env 대상은 기본 회사로 회사 범위 · 기본 회사 미설정이면 env 안 돎 · 건너뜀 있으면 보정 207 · 발송 대상 읽기 실패는 pre_send · 다시 연결 · 끊기가 env 토큰을 지우지 않음 · 기본 회사 초대 코드 연결 `use_env_adopt` · adopt-env 코드 스위치 꺼 둠(`not_ready`) · 대체 스위치는 처음 옮길 때만.
- 2026-12-03 · PMS 0-C-2a Beds24 연결 주소 웹훅(K2) + 끊기 때 웹훅 비밀 지움(작업 트리 `pms-0c2`, **→ 커밋 `7c1ef967` · main 푸시 · 2026-12-05 운영 반영 끝**) — 새 주소 `/api/beds24/webhook/<연결 id>` + 헤더 `x-beds24-webhook-secret`(= 그 회사 Vault `beds24.webhook_secret`, 실패 모두 같은 401), 회사는 연결 줄에서만 · 같은 회사 매핑이거나 연결이 본 숙소 번호(`metadata.property_ids`)일 때만 받음(낯선 숙소 번호 자동 생성으로 다른 회사 번호 선점 막기). 처리는 공용 `src/lib/beds24/webhook-handler.ts`. 옛 주소는 기본 회사 전용 — `PLATFORM_HOME_ORGANIZATION_ID` 만 보고 비면 503(`platform-home.ts` 의 `BEDS24_DEFAULT_ORGANIZATION_ID` 대체 뺌). 서버 액션 `issueBeds24WebhookSecretAction`(`integrations.manage`, 화면은 다음). 마지막 산 연결을 끊으면 웹훅 비밀도 지움. **운영 배포 전에 Vercel `PLATFORM_HOME_ORGANIZATION_ID` 먼저(필수)** — 없으면 옛 웹훅 503. 문서 17b 「0-C-2a 구현」 · 07 · 22 · 56.
- 2026-12-02 · PMS 0-A-2 Slack 회사별 연결 — 서버 · DB 만(작업 트리 `pms-0a2-slack`, **→ 커밋 `94bb8a3b` · 화면 `900637e3` · main 푸시 · 운영 0009~0011 적용 · 2026-12-05 운영 연결 · 시험 메시지 확인**). 받는 곳 = 봇 채널(OAuth) → 회사 웹훅(Vault) → 기본 회사만 env(`PLATFORM_HOME_ORGANIZATION_ID`) → 안 보냄. 자동화 · 업무일지 · 운영 경보 호출부를 회사별로 바꿈(Haru 는 env 그대로). 0011 = 한 Slack 워크스페이스는 한 회사에만. **운영 적용 · 배포 전에 Vercel env `PLATFORM_HOME_ORGANIZATION_ID`(Haru 조직 id) 먼저 넣기(필수)** — `BEDS24_DEFAULT_ORGANIZATION_ID` 대체는 임시, 넣은 뒤 지움. 검토 반영(동시 설치 · 끊기 실패 · 옛 토큰 · 캐시 · timeout · OAuth 돌아갈 곳 `/admin/ops/automation`). 설계 `docs/engineering/17-appendix/17a-0ABE.md` 「(나) (b)」 · 환경 `07` 「Slack 연결(회사별)」.
- 2026-12-03 · PMS 0-C-3 연결 화면 1차(작업 트리 `pms-0c3-ui`, **→ 커밋 `900637e3` · main 푸시 · 운영 0009~0012 적용 끝(2026-12-05 확인)**) — 설정 「연결」 PC `/admin/settings/integrations` · 모바일 `/mobile/settings/integrations`(+`/slack` · `/beds24`): Slack 상세(채널 · 시험 · 웹훅 · 끊기) · Beds24 코드 넣기 → 확인 → 끝 · 다시 연결 · 끊기 · 연결 더하기 · 기본 연결로 받기, `integrations.read`/`manage`. 숙소 짝짓기 · 50박 · 가져오기 · 웹훅 단계 · 사용량은 2차. `docs/product/56-integrations-settings.md`. 독립 검토 1차 수정(같은 날): 끊기 · 다시 연결 경합 굳힘 · 모바일 문 = 메뉴 조건(관리자 웹 포함) · PC 문 = `integrations.read` + 조직 세션 · 한쪽만 못 읽으면 그 줄 「불러오지 못함」 · 손님 메시지 먼저 끊기 안내 창 · 액션 실패 토스트 · 폴드 배치 · en/ja 줄바꿈 · 폰 토스트 탭 바 위 — 56 · 17b-0C · 16 · 05-rls. 2차 수정(같은 날): 끊기 = 비밀 지우기 → 표시(지우기 실패면 줄 그대로 · 다시 시도) · 같은 용도 새 산 연결의 비밀은 끊기 · 다시 연결 정리 어느 쪽도 안 지움 · 같은 토큰 한 번 폐기 · 태블릿 목록 칸 폰 여백.
- 2026-12-02 · PMS 0-C-1 Beds24 회사별 연결 서버 · DB(**→ 커밋 `94bb8a3b` · main 푸시 · 운영 0012 적용 끝(2026-12-05 확인)**) — 마이그레이션 `202612020012_beds24_integration.sql`(다른 회사 계정 가드 트리거 · 크레딧 열쇠 check · `beds24_sync_locks.integration_id` · `beds24_integration_sync_state`) · 초대 코드 연결 액션 `src/actions/beds24-connection.ts`(`integrations.manage`) · 갱신 어댑터 · 서버 「다시 연결」(같은 줄 · 같은 계정만, `integrations.manage`) · 손님 메시지 대체 스위치(`integrations.manage`) · env `BEDS24_GUEST_MESSAGES_CONNECT_ENABLED`(임시). 검토 수정(같은 날): 저장소 회사 id 거르기 · 고장 줄 refresh 0번 호출 · 갱신 400 문구 규칙 · 비밀 이중 실패 `secret_write_failed` · 숙소 쪽 상한 `truncated` · 0012 check 한 번에 걸기 + 적용 전 확인 SQL. 지금 env 동기화 · 웹훅 · 크론은 그대로. 화면은 0-C-3, 연결별 동기화는 0-C-2. 기준 `docs/engineering/17-appendix/17b-0C.md` 「0-C-1 구현(202612020012)」.
- 2026-12-02 · PMS 0-A-1 회사별 설정 · 두 겹 한도 · env 스위치 3개 · AI 사업 설명 (main `98c569f0` 푸시 · **운영 0007 · 0008 적용 · 확인 완료 2026-12-02** — 새 함수 4개 · authenticated/anon 실행 불가 · 회사 2곳 백필 확인, 운영 env 기준 지금 동작 그대로) — 마이그레이션 `202612020007_organization_settings.sql`(칸 7개 · service_role 만 · 이미 있는 회사 백필 = 지금 동작 그대로 · 새 회사 줄 없음 = 닫힌 기본값) · `202612020008_org_usage_caps.sql`(회사 한도 ≤ 플랫폼 한도, 전체 잠금 하나, v2 없으면 v1 대체). 발송 · 원문 기록 = env AND 회사 칸, MRZ = env OR 회사 칸. AI 지시문 첫 줄은 회사 설명 이름표 + 따옴표(문서 47 §5-19). 채용 받기 = `recruit_ingest_enabled` 회사 하나(env 와 다르면 경고). 번역 「이번 달」 = 도쿄 달. **운영 적용 순서: 0007 → 0008 → 코드 배포**(되돌리기는 코드 → 0008 → 0007). **운영 env 3개 값 확인 필요**: `GUEST_MESSAGES_SEND_ENABLED` · `BEDS24_WEBHOOK_CAPTURE_MESSAGES` · `CHECKIN_KIOSK_REQUIRE_MRZ`(env 가 비상 스위치라 지금 값이 그대로 결과를 정함). 문서 17 §9-2 · 17a 「0-A ③」 · 04 · 05 · 07 · 47 · 01.
- 2026-12-02 · 손님 답장 사진 형식 · 입력 넓힘(main 푸시 · 마이그레이션 없음 · heic-to LGPL-3.0 — 고지 /legal/licenses(2026-12-03)) — 작은 PNG(3MB · 긴 변 1600px 이하)는 PNG 그대로(투명 유지), 큰 PNG 는 예전처럼 JPEG. HEIC/HEIF 는 브라우저가 못 열 때만 `heic-to`(LGPL-3.0, 약 3MB, 동적 import)로 JPEG 로 바꿈 — 실패면 「이 사진은 열 수 없어요」. 모바일에서도 클립보드 사진 붙여넣기, 태블릿 폭(`useIsTablet`)에서도 끌어 놓기(폰 · 폴드 없음, 뒤로 밀기와 안 겹침). 서버 · DB 는 이미 PNG 를 받아 바꾸지 않음. 새 문구 없음. 시험 `reply-photo-formats.test.ts`. 문서 47 §4-1 「사진 답장」 · §5-18, 05, 16. 실제 브라우저(HEIC · 태블릿 끌기) 확인 아직.
- 2026-12-02 · 알바 급여 점검 수정(커밋 dccd2c46 main 푸시 · 배포 · **운영 202612020101 적용 · 확인 완료 2026-12-03** · 작업 트리 `attendance-audit-a` · 마이그레이션 `202612020101_payroll_hardening.sql`) — 결재자 지정은 대표(owner)만, 계좌 변경은 누가 바꿔도 확인 대기 · 바꾼 사람 본인 확인 불가(대표만 예외) · 다섯 칸 모두 같을 때만 확인 · 지급은 확인된 계좌만, 「내 결재 취소」(PC · 모바일), 결재 · 지급 화면 30초 폴링(급여 표는 SELECT 정책이 없어 실시간 불가), 손 입력 · 지급 체크 · 되돌리기를 DB 함수 + 회차 줄 잠금으로, 급여 표 8개 · 근태 표 11개 권한 회수, 모든 급여 액션 호출 실패 처리, 체크 단추 잠금 · 끌 때도 되돌리기, 확정 안내 문구 · 파일 정렬 언어 · 근태 마감 풀기 잠김 안내. 검사 1차 수정: 결재 요청을 DB 함수 한 거래로(손 입력 지문이 바뀌면 `stale`), 요청자 사장 칸 금지에 대표 예외 · 막히면 안내 한 줄, 예전 확인 대기 줄 `pending_changed_by` 백필, 계좌 저장 · 확인 + 기록 한 거래(`payroll_bank_save` · `payroll_bank_confirm`, 확인은 바꾼 사람까지 같아야). 계산 방식은 그대로. 문서 40 · 04 · 05 · 19(C).
- 2026-12-02 · 제안함 점검 수정 14건(커밋 e39cd04a main 푸시 · 배포 · 마이그레이션 `202612020006_staff_suggestions_lock_and_revoke.sql` **운영 적용 완료 2026-12-02 · 함수 13인자 · anon 권한 없음 · authenticated SELECT 만 확인**) — 수정 · 삭제 잠금(DB 가 작성자 + 접수 상태를 다시 봄 → `locked`), 삭제 실패 화면 표시, 댓글 수정 · 삭제 참여자 재확인, 글자 수 상한(`too_long`), 건물 · 객실 회사 확인, 사진 형식 · 크기 오류 · 압축 중 보내기 잠금, 상세 사진 공용 사진 보기, 같은 상태 다시 누름 무시, 네 표 anon 전부 · authenticated 쓰기 권한 회수. 버그 신고 상세도 삭제 실패 한 줄 · 공용 확인 창 · 사진 보기. 문서 22 · 12 · 04 · 05 · 25 · 19(A10~A12).
- 2026-12-02 · PC 손님 메시지 답장 칸에 사진 끌어 놓기(main 푸시 · 마이그레이션 없음) — 바탕화면 사진을 답장 칸으로 끌어 놓으면 「사진 넣기」 · ⌘V 와 같은 `addPhotos` 로 들어간다(한도 5장 · 채널 형식 · GIF · 알림 그대로). 파일 끌기만 반응(`dragCarriesFiles`), 막힌 곳(내부 메모 · 취소 · 보내는 중 · 번역 확인 중)은 겉그림 없이 안 받음. 문구 `guestMessages.photoDropHere`(ko · ja · en). `docs/product/47` §5-18 · `05`. 시험 `reply-photos-model.test.ts`.
- 2026-12-02 · Booking.com 손님 사진 답장 고침(커밋 223686cc · main 푸시 · 마이그레이션 없음) — 사진만 보낸 줄이 「message could not be sent」로 거절 → Booking.com 만 글 + 첫 사진 한 줄, 나머지 사진 · 사진만 답장은 「(n/N)」 글, 줄 단위 거절은 `provider_rejected`(다시 보내기 됨, `booking_not_sendable` 은 보내기 전 취소 확인만), 되돌아옴 이어 붙이기(중복 없음). Airbnb 그대로. 고친 뒤 실제 Booking.com 발송은 아직 못 봄. 문서 47 §3 · §4-1, 결정 01.
- 2026-12-02 · PMS 0-A ② 크론 주소를 설정으로 (커밋 c30b1abd main 푸시 · 운영 202612020002 적용 2026-12-02 — 틱 4개 11:19 성공 · 응답 200 확인) — GitHub Actions 5개 워크플로가 저장소 변수 `APP_BASE_URL`(없으면 `https://stay-ops-two.vercel.app`, 끝 `/` 뗌)로 주소를 만든다 + 가드 테스트 `workflow-base-url.test.ts`. 마이그레이션 `202612020002_cron_base_url_vault.sql`(운영 적용): 1분 틱 함수 4개가 Vault `app_cron_base_url`(있으면) + 경로 → 없으면 작업별 옛 `*_tick_url` 그대로 → 둘 다 없으면 `not_configured` 순으로 주소를 고른다(적용만으로는 변화 0) — pg_cron 작업 4개(`beds24-tick` · `automation-tick` · `ops-stats-tick` · `task-report-tick`)는 그대로. PGlite 검사 `cron-base-url-sql.test.ts`. 문서 07 「크론이 부르는 앱 주소」 · 04 · 03 · 17 C1 · 18 · 36. 사용자 할 일(배포 때): 대시보드 적용 → 도메인 옮길 때 Vault `app_cron_base_url` 하나.
- 2026-12-02 · Beds24 예약 보정에 pg_cron 주 트리거 추가(커밋 fafe9530 main 푸시 · 배포) — GitHub 스케줄이 2026-12-01 세 번 연속 건너뛰어 16시간 경보. 마이그레이션 `202612020001_beds24_reconcile_cron.sql`(**운영 적용 완료** 2026-12-02 — 첫 실행 09:43 JST 성공 · 맞추기 HTTP 200): 잡 `beds24-reconcile` `43 */6 * * *`, 최근 5시간 안에 성공한 **전체** 보정(`organization_id` 없음, 207 포함)이 있으면 `recent` 로 건너뜀(관제실 경보도 다른 조직만 보정한 기록은 안 보게 맞춤), Vault 토큰 `beds24_reconcile_cron_token` · 주소는 `guest_messages_cron_base_url` 공용. 라우트는 `CRON_SECRET` 또는 Vault 토큰(공용 `src/lib/cron-token-auth.ts` — 손님 메시지 인가도 이걸로 옮김). GitHub · Vercel 크론은 보조로 그대로. 문서 07 「Beds24 예약 보정 정기 실행」 · 36 · 04 · 05.
- 2026-12-02 · 로그인 계정 잠금 · 보안 문자 · 공개 입구 IP 제한(커밋 1694fd20 main 푸시 · 배포 · Turnstile 키 Vercel Production 입력 · Custom Access Token 훅 켬 2026-12-02 — 구글 로그인 정상 · 3번 틀리면 보안 문자 실제 확인) — 마이그레이션 `202612020005_auth_attempts_lockout.sql`(운영 적용 2026-12-02 — 표 · 함수 · RLS · 크론 2개 · 훅 권한 확인). 3번 틀리면 Turnstile · 10번이면 잠금(재설정 메일 자동 · 관리자 「잠금 풀기」) · 가입/재설정/초대/채용/오류 수집 한도. 👤 배포 전: Vercel 에 `NEXT_PUBLIC_TURNSTILE_SITE_KEY` · `TURNSTILE_SECRET_KEY`, Cloudflare 위젯 허용 도메인, 앱(WebView) 확인. `05-rls-permissions.md` · `04` · `07` · `17` · `05-admin-web-ia`. 검사 뒤 1차 수정 12건(안내 메일 하루 한 번 · 재설정 메일 서비스 클라이언트 + `flow=recovery` · 다리 강화 · 성공 직후 잠김 재확인 · 메일 세션만 풀기 · 관리자 풀기 조건 · 채용 시크릿 먼저 · 잠금 정리 크론 · 잠김 조회 50개씩) — 남은 점(anon 키 직접 호출 · 열린 세션 · Auth Hook 결정 대기)은 05 「알려진 남은 점」. 2차 수정 4건(로그아웃은 이 기기만 · 새 비밀번호 뒤 로그아웃 + 다시 로그인 · 1시간 안 메일 링크만 잠금 풀기 · 채용 시크릿 32바이트↑ 문서). 👤 운영 `RECRUIT_WEBHOOK_SECRET` 길이 확인(값은 보지 않기). 3차: Access Token 훅(`auth_lock_access_token_hook`)으로 Supabase 직접 호출 · Google 로그인 · 열린 세션(다음 갱신 때)까지 잠금 적용, 잠금 줄 `user_id` 채움 · 풀기도 `user_id` 로 — 👤 마이그레이션 적용 뒤 대시보드 Authentication → Hooks 에서 켜기(07), anon 키 직접 맞혀 보기 · 내장 CAPTCHA 는 05 「알려진 남은 점」.
- 2026-12-01 · 모바일 디자인 2건 — ① 시프트 「신청하기」 개수 줄이 en 에서 갈라지던 것: 「Days applied in December: N」 한 덩어리 + 「누르면 바로 저장돼요」 아래 회색 줄(`applyModeAutosave`) ② 공용 날짜 시트 연도 바로 고르기(달 이름 단추 → 4열 연도 칸, `min` · `max`) + 생년월일 네이티브 date 입력 4곳(재류카드 확인 · `/account` · 내 계정 시트 · 온보딩 대체 폼) → `DateSheetField`(max = 도쿄 오늘) — 시안 https://claude.ai/artifact/5E5WhXq61H4QejiP9twx7E, `docs/product/16` · `41` · `17` · `37` · `04`. 커밋 `5ee4c3fd` main 푸시.
- 2026-12-01 · 공용 디자인 규칙 위반 8묶음 한 번에 고침 — ① 날짜 고르기 공용화(재류카드 만료일 공용 시트 · PC 할 일 팝업 `.adp` · 연차 팀 캘린더 `shiftMonthKey`) ② 시트 안 뒤로 단추 없앰 ③ 구분선 0.5px · 점선 카드 · 왼쪽 막대 정리 ④ 대문자 · 넓은 자간 이름표 보통 글자 ⑤ 따로 만든 토스트 5곳 → 공용 `TaskToast`(`low` · `under` · `raised`) ⑥ 작은 것(내보내기 이름표 서버로 · 날짜 검사 `isCalendarYmd`) ⑦ 굵기 700↑ → 600(큰 제목 · 금액만 둠) ⑧ 누를 때 작아짐 → 공용 누름 반응 하나(범위에 `[role=dialog]` · `[data-native-back-overlay]` · `[data-press-scope]` · `.idc`, 손짓 영역은 brightness, PC `/admin` 은 그대로) — 시안 https://claude.ai/artifact/GEeFBsutdTDJHeE6DrA5kq, `docs/product/16` · `28`. 커밋 `ceb373fb` main 푸시.
- 2026-12-01 · 직원 서류 상세 · 대신 올리기 · 근태 정정 요청 unslop 구현(확인함이면 초록 줄 + 다시 요청 · 새 카드, 만료 사진 다시 불러오기, 600px↑ 2열, 빈 칸 한 줄 · 만료일 공용 날짜 시트, 사유 격자 · 내 정정 요청 폰 · 폴드에도) — 시안 https://claude.ai/artifact/VPYYG15XGCf3afgrdhV2HV, `docs/product/41` · `24` · `05`. 커밋 `a303cce5` main 푸시.
- 2026-12-01 · 출퇴근 QR 찍기 화면 unslop 구현(QR 링크 흰 화면 한 장 · 스캔 대비 · 범위 밖 문구 해요체 + km) — `docs/product/24` · `16`. 커밋 `e21f340b` main 푸시.
- 2026-12-01 · 수리 · 분실물 · 주문 요청 등록 폼 unslop 구현(자리 표시 글 통일 · 종류 알약 · 긴급도 세그먼트 · 보내는 사람 한 줄 · 폴드 600 · 태블릿 두 칸) — 시안 https://claude.ai/artifact/6Zu1WapgxDVznJPz22sASm, `docs/product/08` · `09` · `10` · `16`. 커밋 `349d1777` main 푸시.
- 2026-12-01 · 연차 신청 완료 · 취소 완료 화면을 확정 시안대로 다시 만듦(3단계 진행 · 도쿄 접수 시각 · 인라인 단추 · 취소 문구 「그대로」) — `docs/product/26-annual-leave-workflow.md`. 커밋 `04e2ee90` main 푸시.

> 2026-11-17: 손님 메시지 목록 순서를 손님 말 · 우리 답장 기준으로(리뷰 알림 system 줄 · 직원 메모는 올리지 않음) — `ingest-plan.ts` + 마이그레이션 `202611170001`(2026-11-17 운영 적용 · 어긋남 0). 커밋 · main 푸시.
> 2026-10-25: 남은 일 전체(결정 대기 · 개발 순서 · 사용자 할 일 · 출시 일정)는 `docs/planning/19-open-tasks.md` 한곳에 모았다. 운영 마이그레이션은 `202610230008` 까지 전부 적용 확인.

**2026-12-01 사람별 시프트 unslop 구현(커밋 `1bbcb540` main 푸시)** — 모바일 `/mobile/users/[id]/shift` + PC 청소 배정 사람 패널: 신청 빈 원 옅게 · 다가오는 일정 구획 제목 · 범례 점 4개 한 줄(`PersonShiftLegend`) · 폰 시트 단추 2열 · 머리 굵기 600. 문서 37 「4-6」, 시안 https://claude.ai/artifact/L5GFEpHD7M32ppKo9qMFjG.

**2026-12-01 Beds24 최소숙박 덮어쓰기 4곳 고침(0-A ①, 커밋 `de57ada1` main 푸시)** — 최소숙박 · 상태의 주인은 캘린더 하나. ⓐ 캘린더 실패 시 `/properties` 기본값은 비어 있는 방만 채움(`inventory-sync.ts`) ⓑ 방 마스터 · 웹훅 새 방은 비움 · active 로 넣고 그 건물 캘린더 동기화 1회, 라벨 upsert 는 최소숙박 · 상태 안 씀(`room-sync.ts` · `room-identity.ts`) ⓒ 활성/비활성 수는 저장값으로(겹침 없이 · 100개씩 읽기) ⓓ 방 마스터 백필은 회사 지정 필수(`properties-room-master-sync.ts` · dev 라우트 400 · 스크립트) ⓔ 새 방 뒤 캘린더 동기화는 웹훅과 같은 건물별 10분 락 아래에서, 결과를 `calendarFollowUp`(synced · default_only · skipped · failed)로 응답에 남김 — 웹훅으로 생긴 새 방은 다음 10분 간격 동기화가 채움. 마이그레이션 없음. 테스트 4파일. 문서 engineering 01 「2026-12-01 최소숙박 덮어쓰기 4곳」.

**2026-12-01 판매 캘린더 unslop 구현(PC · 모바일, 커밋 `7f93180c` main 푸시)** — 1박만 초록 칩(3박+ 글자색 · 섞임 회색) · 오늘 숫자 동그라미 · PC 실시간 상태를 도구 줄 오른쪽으로 · 모바일 달 이름 짧게(12월 / 12月 / Dec) + 3칸 안 겹침 숨김(`src/lib/ops-month-labels.ts` + 테스트) · 숫자 줄 오른쪽 마스크. 문서 15.

**2026-12-01 초대코드 화면 unslop 구현(PC · 모바일, 커밋 `6fcb5415` main 푸시)** — 쓰는 중 / 「끝난 코드 n」 묶음 · 「N일 남음」 · 조직 하나면 조직 칸 숨김 · 코드 굵기 500 · 모바일 코드 이름 줄 · 끝난 줄 복사 단추 숨김. `src/lib/invite-list.ts` + 테스트. 문서 05 · 17.

**2026-12-01 PC 청소 월 비교표 · 배정 설정 unslop 구현** (37 4-4 · 4-5) — 비교표 그래프 다시 그림(축 눈금 · 격자 · 축 제목 · 평균선 · 범례 · 이름표 겹침 피하기 `compare-chart.ts`) · 기준 고르기를 도구 줄로 · 「벗어난 사람」 · 표 끝 칸 「평균과 차이」(내보내기는 아직 「신호」) · 배정 설정 ↑↓ 단추는 올렸을 때만 · 빈 건물은 1순위 칸 + 안내 한 줄. 계산 · 권한 · 데이터 그대로.

**2026-11-30 모바일 근태 하위 화면 unslop 구현 (작업 트리 `att-sub-unslop` · 커밋 대기)** (24 「모바일 근태 하위 화면 다듬기 — unslop」) — 근무 기록 오른쪽 「진행 중」 중복 제거 · 시각 본문 글꼴 + 자릿수 맞춤 · 연차 홈 「신청 내역」 링크 삭제 · 경조 안내를 사용 일수 밑으로 · 비상 연락처 예시 090 통일 · 보라 번짐 그림자 제거 · 예외/입사일 화면 큰 제목 + 왼쪽 맞춤 + 아이콘 제거. 문구 · 동작 · 권한 그대로.

**2026-11-30 권한 없음 화면(/admin/no-access) 다듬기 구현 (main 푸시)** (05 「권한 없음 화면」) — 캔버스 `ArCWXzws…` 대로 `page.tsx` 클래스만: 흰 바탕 · 네모 자물쇠 · 제목 24 줄 균형 · 로그아웃 모서리 12 · 휴대폰 안내 대비 5.4:1 · 살짝 위로. 문구 · 동작 그대로.

**2026-11-30 손님 메시지 설정 · 자동 안내 · 정해 둔 문구 3탭 unslop 구현 (커밋 `03cf91b1` · main 푸시 · Vercel 배포 성공)** (47 §5-2 · §5-3) — 설정 탭 두 열(연결 = 왼쪽 현황 · 오른쪽 옅은 판에 크레딧 · 남길 양 · 저장 / 가져오기 = 왼쪽 설명 · 시작 단추 · 오른쪽 비용 재기 · 상태, 묶음 사이 64px, 창 < 1160px 이면 한 열), 가로선 없는 현황 줄, 칸 이름표를 테두리 노치에서 칸 위로(`gm-notch` 공용 — 자동 안내 · 정해 둔 문구 · 건물 정보). 자동 안내 「보낼 예정」 필터는 제목 바로 옆, 안내 규칙 2개 이상일 때만(`upcomingFilterState`). 문구 · 동작 · 권한 변화 없음.

**2026-11-30 손님 답장 사진 GIF — Airbnb 는 그대로, Booking.com 은 멈춘 사진 (main 푸시, 마이그레이션 `202611300002` 운영 적용 2026-11-30)** (47 §3-2 · §4-1 「사진 답장」 · §5-18 · 04 · 결정 로그 2026-11-30) — 채널 형식 규칙 하나(`replyPhotoMimesFor`). Airbnb 대화의 GIF 는 3MB 까지 원본 그대로, 넘으면 「GIF가 너무 커요 — 멈춘 사진으로 보낼까요?」로 고르게(말없이 안 바꿈). Booking.com 은 첫 장면 JPEG + 「움직이지 않는 사진으로 보내요」. 서버가 올림 자리 · 넣기 · 발송 · DB 함수에서 채널 형식 + GIF 앞 바이트를 다시 본다. Airbnb GIF 실제 발송 시험은 아직.

**2026-11-30 출퇴근 QR 인쇄 화면 다듬기 구현 (커밋 `b1997dd4` · main 푸시)** (24 「QR 인쇄」) — 캔버스 `Kayij26R…` 대로 화면을 A4 종이 미리보기로: 한 줄 2장 · 왼쪽 위부터 · 남은 칸 점선(화면만), 단색 단추 44, 흰 안내 카드 + 주황 점. `print.css` + `page.tsx`(빈 칸 수). 인쇄물 크기 · 문구 · 권한 그대로.

**2026-11-30 룸 링크 unslop 시안 구현 (커밋 `cdb05c3a` · main 푸시)** (35 가운데 표 · 모바일) — 캔버스 `6MYePC17…` 대로 `room-links-white.css` · `mobile-room-links.css` 제자리 수정: 줄 「복사」 · 「링크 넣기」 알약 → 글자 단추, 호스트 ↗ 회색, 「판매 중」 회색 + 초록 점, 객실 번호 600, 상세 단추 44px. CSS 만, 문구 · 동작 변화 없음.

**2026-11-30 룸 링크 「게스트 링크 없음」 숫자 PC · 모바일 맞추기 (커밋 9abd4a3c main 푸시)** (35 「요약 숫자」 · 모바일 목록) — PC 3 · 모바일 1로 달랐던 숫자를 **링크가 빠진 유닛 전부**로 통일(공용 `countUnitsMissingGuestLink()`, `room-links-model.ts`). 판매 중 링크는 있는데 다른 유닛이 빈 줄엔 빨간 「링크 없는 유닛 N」(`otherUnitsMissingGuestLink()`, ko · ja · en). 건물 목록 · 모바일 건물 탭 숫자를 유닛 수 → **객실 수**로(독채 7 vs 「객실 1」 어긋남), 건물 머리 「리스팅 N」은 링크가 있는 것만(`countBuildingListings()`, 맨 위 합계와 같은 함수). 테스트 4개 추가.

**2026-11-30 손님 답장 사진 보내기 — 화면 절반 (main 푸시)** (47 §5-18 · 05 · 16) — PC 「사진 넣기」 · ⌘V 붙이기 · 폰 아이콘 칩, 답장 칸 위 넣은 사진 줄(실제 진행 고리 · 다시 올리기 · ✕), 사진만 보내기, 내부 메모 · 취소 예약 막음(사진은 남김), 대화의 보낸 사진 묶음 말풍선 + 못 보낸 사진만 다시 보내기. 목록 줄 얼굴 동그라미 빼고 구분선 PC 12px · 모바일 8px, 채널 뒤 「·」 양쪽 같은 간격(시안 08). 시험 `reply-photos-model.test.ts`.

**2026-11-30 손님 답장 사진 보내기 — 서버 · DB 절반 (main 푸시, 마이그레이션 `202611300001` 운영 적용 완료)** (47 §3-2 · §4 · §4-1 「사진 답장」 · §5-4 · §5-8 · Q10 · 04 · 05-rls · 결정 로그 2026-11-30) — `prepareGuestReplyPhotoUpload`(서명된 올림 자리) · `sendGuestReply({ photos })` · 발송 큐 사진 칸 + 넣기 함수 `p_photos` · 사진마다 POST 하나 · 「could not be sent」= `booking_not_sendable` · 사진만 온 되돌아옴 잇기 · 대화에 `outgoing` 사진 보기 · i18n 오류 문구 7개. 답장 칸 화면(사진 고르기 · 올리기 · 대기 말풍선)은 다음 작업. 배포 순서: 마이그레이션 먼저. 리뷰 1차 수정(같은 날): 되돌아옴 시각 `claimed_at` · 한 바퀴 사진 5장 · 25초 · POST 30초 제한 · 묶음마다 저장 · 만든 시각 순서 · 저장소 잠깐 실패 다시 시도 · `attachment_invalid` · 넣을 때 앞 바이트 확인 · 3MB · DB 조직 확인 · 키 부딪침 23505 · 예약 패널 「사진」(`rmPhoto`). 리뷰 2차 수정(같은 날): 잡기를 DB 함수 `guest_message_claim_outbox` 로 — 같은 대화에 먼저 만든 끝나지 않은 답장 줄(sending · 미뤄진 queued)이 있으면 안 잡음(동시 두 바퀴 · 미룬 줄 뒤 순서 뒤집힘 막음) · 마감을 라우트 함수 시작부터 20초(60 − POST 20 − 내려받기 8 − 저장 12, 조직마다 다시 세지 않음) · 사진 내려받기 8초 제한 · 사진만 온 되돌아옴 후보 sent → uncertain, sending 제외 · 던지면 보내던 묶음만 uncertain 나머지 queued · 다시 보내기 시도 횟수 0. 1차의 25초 · POST 30초는 이 값으로 바뀜. **앱보다 마이그레이션 먼저**(앱 먼저면 받기 웹훅 · 발송 깨짐).

**2026-11-30 손님 메시지 화면 unslop 구현 (커밋 `b38d2b61` · main 푸시 · 배포)** (47 §5 화면 설명) — 시안(`prop.css`)대로 `guest-messages.css` 제자리 수정: 글자 필터(PC · 모바일) · 이니셜 동그라미 렌더 제거 · 머리 「처리 끝」만 보라 · 현지 시각 짧은 칩(`GuestLocalTime compact`) · 메모 말풍선 회색 · 말풍선 등장 · 답장 칸 회색 한 덩어리 · 보내기 회색 비활성 · 업무 종류 한 줄 · 정해 둔 문구 빠진 언어만(`missingLangsLabel`, i18n `replyLangsMissing`) · 설정 구분선 → 간격 · 폰 답장 입력 안 보내기 · 자동 안내 빈 상태 위 정렬 · 후보 탭 0 흐리게. 설정 2열은 다음.

**2026-11-30 세계 시각 팝오버 7 → 12줄 (커밋 `bc8a51d4` · main 푸시 · 배포 READY)** (05 「상단 줄 — 세계 시각」 · 결정 로그 2026-11-30) — 실제 체크인 손님 나라 집계 기준으로 오클랜드 · 방콕(태국 · 인도네시아) · 인도 · 이스라엘 · 하와이 추가(`WORLD_CLOCK_ZONES` 12줄, 파리 → 런던 순), 팝오버 max-height + 목록만 스크롤, ko · ja · en 문구, 테스트 확장. DB 변경 없음.

**2026-11-29 세계 시각 · 손님 현지 시각 구현 (커밋 `0ab30085` · main 푸시)** (05 「상단 줄 — 세계 시각」 · 33 「예약 상세」 · 47 §5-17 · 결정 로그 2026-11-29) — PC 상단 줄 「도쿄 · 서울」 칩 + 7곳 팝오버, 예약 상세(PC 패널 · 모바일 시트) · 손님 메시지 대화 머리(PC · 모바일) 「현지 시각 · 낮/밤」, 밤이면 답장 칸 위 조용한 안내. 나라 판정: `country2` = ISO 코드로 믿음(`UK`→GB), `country` 만 있으면 언어 코드로 보고 전화번호 먼저 → 못 찾으면 KO · JA · HE · VI · DA · CS · EL 만 나라로(언어 칸 UK 는 우크라이나어라 제외), `ZH` · `SW` · `PT` 등은 모름. 순수 로직 `src/lib/world-clock.ts`. DB 변경 없음.

**2026-11-29 PC 근태 남은 10화면 unslop 구현 (커밋 `70bc7d6c` · main 푸시)** (24 「PC 근태 콘솔 남은 화면 다듬기」 · 05 · 21 · 40) — 명단 · 교통비 목록/패널/영수증 · 직원 상세 · 연차 팀 캘린더/잔여/고치기/문서/이력을 시안(`prop.css`)대로 `admin-console.css` 제자리 수정. 버그 a~f 수정(처리한 사람 이름 · 출근 없음 표시 · 모르는 역할 「—」 · 반차 꼬리표 사전 · `--violet` 제거 · 이력 탭 숫자 기간 기준). 장부 · 목록 전체가 0건일 때만 내보내기 숨김. 계산 · 권한 그대로. 리뷰 수정: 공용 클래스 변경은 `.att-rest` 범위로만(다른 /admin 10화면 origin/main 과 픽셀 같음 확인) · 문서 목록 호버 · 반차 꼬리표 대비 · 버그 g(교통비 처리자 이름 다시 읽기) · h(날짜 패널 출근 없음 문구).

**2026-11-27 모바일 요청함 · 직원 목록 다듬기 구현 (커밋 · main 푸시)** (16 「요청함 · 직원 목록 unslop」 · 17 · 10 · 08) — 요청함 「전체」 · 수리 탭 날짜 묶음 → 「진행 중 · 끝남」, 줄 오른쪽 상태(빈 고리 · 채운 점 · 회색) + 아래 「M/D」, 긴급 글자 하나, 바로가기 아이콘 옆 글자, 「전체 | 내 요청」 글자 탭. 줄 휴지통은 모바일 상세에 삭제가 없어 유지. 직원 목록 얼굴 회색(나만 보라) · 역할은 이름 옆 짧은 회색 글자(역할 코드 기준) · 둘째 줄 번호만 · 태블릿 고른 줄 회색 · 프로필 「가입」만. i18n `mobile.requestGroupOpen/Done`(ko 진행 중/끝남 · ja 未完了/終了 · en Active/Done — 상태 글자와 겹치지 않게, 판정은 `src/lib/request-status-groups.ts` 톤 함수 한 곳) · `directory.roleTagFieldManager/PartLeader` 추가, `groupToday/Yesterday/Earlier` · `wReqOn` · `directory.labelPhone/labelRole` 삭제.

**2026-11-27 보안 4번 — `request-images` 버킷 비공개 + 사진 권한 확인 경로 (운영 적용 완료 2026-11-29 — `202611270002` → 코드 배포 → `202611270001`, 버킷 비공개 · 예전 공개 주소 400 확인)** (05-rls 「2026-11-27 request-images 비공개 버킷」 · 04 · 07 「request-images 비공개 전환」 · 결정 로그 2026-11-27) — 공개 버킷이라 주소만 알면 근태 정정 · 연차 증빙 · 할 일 사진이 누구에게나 열리던 것. 사진은 `/api/request-images/<경로>` 가 세션 · 활성 멤버십 · 권한을 보고 5분 서명 주소로 넘김(`RequestImage` · `requestImageSrc()`, 앱은 `?as=json` + 앱 안 브라우저). 근태 정정 · 연차 = 올린 본인(`storage.objects.owner_id`, SECURITY DEFINER `request_image_owners`) 또는 근태 관리 · 연차 승인 권한, 할 일 · 메모 · 제안 = 그 글이 사용자 RLS 로 보일 때 또는 올린 본인, 버그 = 신고자 · `bug.review` · 개발자, 나머지 폴더 = 조직 멤버. 제한 폴더 `no-store`. 저장 때 새로 붙이는 사진은 본인이 올린 것만(근태 정정 · 할 일 · 메모 · 제안 · 댓글). 남은 결정: `bug_reports` 읽기 RLS(owner · office_admin)와 앱 `bug.review`(전무 포함) 차이.

**2026-11-26 PC 투두 반복 다듬기 구현 (커밋 · main 푸시)** (28 「2026-11-26 반복 다듬기」 · 18 · 05) — 캔버스 B8CV3vHy… 승인안 그대로. 줄 밀림 「N회 밀림」(ja 「N回 未完了」 · en 「N missed」, 모바일 카드도) 회색 + 7회 넘으면 「밀린 회차 정리」, 상세 일정은 연 회차 날짜 + 「↻ 매일 · 11/6부터」, 상태 3칸 → 알약 하나(글자 = 지금 상태, 대기 ↔ 진행 중, 완료는 고리, 완료 = 옅은 보라), 건너뛴 날 접힌 한 줄 「지난 N · 앞으로 N」, 휴지통 회색(올리면 빨강) · 시스템 줄 들여쓰기 없앰 · 빈 화면 아이콘 바탕 없앰, 캘린더 칸 「↻ 반복 N」 한 줄 + 나머지 2개. 판정은 `src/lib/tasks-console-view.ts`(테스트 `tasks-recurring-unslop-2026-11-26.test.ts`). 완료·기록 숫자는 이미 반복 완료를 센다(같은 날 여러 회차 몰아 끝내면 1 — 서버 변경이라 보류).

**2026-11-27 손님 메시지 이모지 「?」 되살리기 (커밋 `1ee15218` main 푸시 · 운영 되살리기 실행 전)** (47 §4-0-3 · §4-1) — 2026-11-13 부터 Beds24 웹훅 본문이 이모지(BMP 밖 글자)를 글자마다 「?」로 실어(🙏🏻 → 「??」) 메시지 본문이 망가졌고, 넣기가 `ignoreDuplicates` 라 API 로 다시 읽어도 안 고쳐지던 것. 판정 하나 `emojiMaskMatches`(API 본문의 BMP 밖 글자를 「?」로 바꾸면 저장본과 정확히 같을 때만 · 손님이 쓴 「??」는 절대 안 바꿈) → `ingestConversationMessages` 가 API 본문이면 그 자리에서 고치고 손님 말 번역 캐시 · 옛 칸을 지움. 새 메시지: **웹훅 직후 그 예약만 1번 다시 읽기(이벤트 기반, 폴링 아님 — 2026-11-27 사용자 승인)** — 「?」가 든 새 줄이 들어간 예약만 응답 뒤 `after()` 로(같은 예약 한 번 · 연달아 온 배달은 `settings.emojiHeal.recent` 로 건너뜀 · 조직마다 하루 300 요청 · 15초 예산 · `bookingId` 필터 무시되면 그날 멈춤). 15분 보정 조회는 이모지 때문에 더 부르지 않는다. 옛 줄: `/api/beds24/messages-reconcile?mode=repair&organizationId=…&since=2026-11-13&limit=20` 을 `nextCursor` 가 null 일 때까지 — **운영에서 아직 안 돌림(사용자 허락 뒤)**. 마이그레이션 없음. 시험 `guest-messages-emoji-heal.test.ts` · `guest-messages-emoji-repair.test.ts`. Beds24 감사 반영: 실패 · 0번 읽기는 「읽음」 표시를 지워 다음 배달이 다시 읽고, 하루 상한 첫 도달 경고 1번, 마감 2초 안 새 요청 없음, 되살리기 모드 예산 멈춤만 200 · 나머지 207(반복 멈춤), 커서 만든 시각 + id(`sinceId`), 고치기 쓰기 본문 조건.

**2026-11-26 손님 메시지 목록 — 열린 대화 먼저 · 처리 끝 무한 스크롤 (커밋 · main 푸시)** (47 §5-1 · §5-16 · §6-1 · 결정 로그 2026-11-26) — 처리 끝을 최근 200개만 읽어 오래된 대화가 목록에 안 나오던 것. 순서 = 열린 대화 먼저 → 처리 끝(묶음 안 최신 순 · id, 비교 함수 하나). 처리 끝은 첫 200 + 목록 끝에서 200개씩 더(`listMoreGuestConversations`, 키셋 커서 · 건물 · 채널 SQL 필터 · 시각 없는 줄도 닿음), PC `.gm-scroll` · 모바일 3폭 같은 `InboxMore`(불러오는 줄 · 더 보기 단추 · 다시 불러오기 · 끝 줄, ko · ja · en). 실시간 줄 다시 읽기는 화면이 받은 범위로 창 판정, 따라잡기는 펼친 범위까지(최대 1000). 마이그레이션 없음. 시험 `guest-messages-inbox-paging.test.ts`.

**2026-11-26 보안 점검 중간 3개 — 로그인 · 메일 횟수 제한 · Beds24 웹훅 보강 · 셀프 체크인 보관 기간 삭제 (마이그레이션 `202611260005` · `202611260007` 운영 적용 완료 2026-11-26 · 크론 · Vault 확인, 커밋 `24c9ae8e` · `0da77f45` · `788bf57d` main 푸시)** (05-rls · 04 · 07 · 01 Beds24 · 47 · 16 · 43 · 44 · 01 결정 로그) — ① 로그인 15분 이메일 10 / IP 30, 가입 · 확인 메일 다시 보내기 · 비밀번호 재설정 1시간 이메일 3 / IP 10(`auth_attempts` + `take_auth_attempt`, 해시만 저장, 1일 뒤 정리 크론, 오류면 막지 않음). ② Beds24 웹훅: 낡은 배달 건너뜀, 상태 · 날짜 · 방이 바뀌면 Beds24 를 번호로 다시 읽어 확인(모든 상태 · 엄격한 「없음」, 문의를 빼고 다시 읽었을 때는 「못 읽음」), 못 읽으면 본문 적용 + `raw_payload._foldy_unverified_at` 표시(자동 안내 계획 · 발송을 막음, 매일 정합에서 최대 20건 돌아가며 다시 읽어 풂, 라우트 시간 예산 안에서), Beds24 에 정말 없으면 저장된 행을 취소, 429 · 크레딧 바닥이면 그 배달은 더 안 읽음, 배달당 10건 · 20초 상한. ③ 셀프 체크인: 보관 기한 지난 체류를 매일 04:00(도쿄) 파일 → 기록 → 행 순으로 삭제(`/api/jobs/retention` + pg_cron `checkin-retention`, Vault `checkin_retention_url`). 운영: 남은 것은 실제 저장소로 AC-09 시험.

**2026-11-26 모바일 근태 다듬기 3차 구현** (24 「모바일 근태 다듬기 3차 — unslop」) — 캔버스 https://claude.ai/artifact/UozrriqvvKerwpCQCvjo4W 그대로. 홈 출근 장소 · 시각 테두리 없앰, 급여 범례 색 점, 교통비 0건이면 「+ 교통비 추가」 주 단추, 명단 전화 단추 바탕 없앰, 근태 · 연차 · 교통비 CSS 굵기 600 · 누름 0.97. i18n 키 변화 없음.

**2026-11-26 모바일 버그 신고 다듬기 구현 (커밋 · main 푸시)** (25 「다듬기 — 버그 신고」) — 캔버스 https://claude.ai/artifact/9HDMSYifPnhUfYFa8TgY1J 그대로. 목록 「진행 중 · 끝남」 묶음 · BR 번호 흐리게 · 「+ 신고」 첫 줄 맞춤, 새 신고 「내 신고」 링크 없앰 · 칸 이름 칸 위 · 못 누르는 보내기 회색 · 태블릿 두 칸, 상세 검토자 회색 판 + 흰 알약 고르기 · 머리 줄 상태 하나로, 신고자 4단계 진행 줄. i18n `bugs.white.groupOpen` · `groupDone` · `progressLabel` 추가, `myReports` · `myReportsNoCount` 삭제. 태블릿 상세 바로 열기 → 목록 옆은 따로 남긴 제안.

**2026-11-26 분실물 자동 삭제가 사진도 지움 (마이그레이션 `202611260004` 운영 적용 완료 · 커밋 `3d606d80` 푸시 · 배포 READY)** (09 · 04 · 05-rls · 07) — pg_cron `lostfound_auto_purge()` 가 행만 지우고 사진을 남기던 것. Vercel Cron `/api/lost-found/purge`(매일 UTC 15:15, `src/lib/lost-found-purge.ts`)가 폐기 후 도쿄 90일 지난 행을 사진 먼저 → 행 나중으로 지움(사진 실패면 행 남김, 한 번에 200개). 경로 고르기는 수동 삭제와 같은 `src/lib/request-photos.ts`. 마이그레이션은 잡 해제 + 함수 제거만. **운영 순서: 코드 배포 뒤 마이그레이션 적용**(먼저 적용해도 자동 삭제가 하루 비는 것뿐). 테스트 `lost-found-purge.test.ts`.

**2026-11-26 서버 코드 보안 점검 묶음** (05-rls 「2026-11-26 서버 코드 보안 점검 묶음」 · 39 · 41) — 본인 급여 계좌 확정은 대표 계열만 · 재류카드 확인 문을 view + 사용자 관리로 통일 · `/api/tasks/reminders` `?secret=` 제거 · `canHandleMaintenance` lib 로 이동 · 게시판 태그 10개/30자 · ops 내보내기 줄/칸 상한 · 손님 메시지 propertyName 200자 · 채용 동기화 스로틀 선점 · 초대 코드 시도 제한(메모리, 최선 노력) + 최소 6자. 새 문구 `onboarding.errors.invite_rate_limited`(ko/ja/en).

**2026-11-26 보안 점검 1 · 13 — 청소 기록 시각 · 기록 칸 서버 고정 + organization_id 잠금 7개 표 (마이그레이션 `202611260003`, 운영 적용 완료 2026-11-26)** (05-rls 「청소 시각 서버 고정 · organization_id 잠금」 · 04 · 07) — 작업자(authenticated) 쓰기의 `started_at` · `completed_at` · `duration_seconds` 는 트리거가 서버 시각으로 계산하고, 주인 · 날짜 · 방 · 종류 변경은 42501. service_role(관리자 경로)은 그대로. `forbid_organization_id_change` 를 announcements · cleaning_sessions · tasks · guest_conversations · guest_message_channel_state · property_operation_infos · reservation_internal_notes 에. 테스트 `cleaning-timing-org-guard.test.ts`.

**2026-11-26 로그인 · 오류 · 막힌 화면 다듬기 구현 (main 푸시 완료)** — 캔버스 https://claude.ai/artifact/1EhsSW33yrgy54xehSvj6v. 오류 · 404 · 사용할 수 없음을 `FallbackScreen` 하나로, 문구는 `dictionary.appShell` 과 같게(테스트), 404 언어 선택을 `<html lang>` 과 같은 `resolveRequestLocale()` 로 모음, 로그인 막힌 계정 단추 세로 · 역할 글자 앞 세로선 제거. 문서 16 · 05 갱신.

**2026-11-26 판매 캘린더 「예약 표시」 상태 필터 + 예약 패널 「손님 메시지」 칸 (커밋 c7d76190 main 푸시 · 마이그레이션 `202611260002` 운영 적용 완료 2026-11-26)** (33 「예약 표시 — 상태 필터」 · 「예약 패널 — 손님 메시지」 · 47 §5-15 · 04 · 05) — Airbnb 문의가 확정 막대로 방을 막던 것: 확정 · 문의 · 예약 요청 · 취소 필터(기본 확정만, URL `show=` → `profiles.ops_calendar_status_filter` → 기본), 문의 · 요청은 빗금 + 접두어 · 빈 방 판정 · 패널은 닫기만 + 안내. 예약 패널 · 시트에 최근 메시지 2개 · 안 읽음 · 대화 열기 · 답장(첫 메시지면 대화 생성, 발송 꺼짐이면 보내기 대기).

**2026-11-25 게시판 · 신고 · 버그 신고 점검 (A~G)** · **운영 마이그레이션 적용 완료(2026-11-26) · main 푸시 `dc137aab` · `c5124177`** (23 §4 · §8 · §12-C · 25 「Server Write Rules」 · 05-rls 「게시판」 · 「bug_reports」 · 04) — A 게시판 네 표 · `bug_reports` 에서 로그인 사용자의 직접 쓰기 회수 · 쓰기 정책 13개 버림(`202611250004`, 앱은 이미 서버 키로만 씀) · B 처리 대기 신고는 글 · 댓글을 못 읽으면 「지워짐」 정리를 하지 않고 「불러오지 못함」, 정리는 대기 · 같은 조직 줄에만 · C 신고 다시 열기 · 취소 · 처리 삭제에 상태 · 조직 조건 · D 버그 신고 수정 · 삭제에 `submitted` 조건 · E 안 읽은 글 수 1,000줄 넘어도 끝까지 · F 글 고정 · 수정 · 삭제에 조직 · 안 지워진 글 조건 · G 피드 · 신고 처리(모바일 · PC) · 버그 신고 목록의 읽기 실패를 「비어 있음」과 구분(ko · ja · en). 시험 `board-bug-write-revoke` · `board-bug-write-guards` · `board-bug-load-failed`. **고정 권한 2026-11-25 결정: 관리자만** — 고정 버튼 · 글쓰기 · 수정이 `canPinBoardPosts` 하나, 「⋯」 시트의 고정은 관리자에게만(시험 `board-bug-write-guards`).

**2026-11-26 main 폴더 정리 · 셀프 체크인 5분 크론 옮김 (커밋 `30502d1d` main 푸시 · 운영 `202611260001` 적용 · 5분 동기화 200 확인)** — main 폴더(104커밋 뒤처짐)에 남아 있던 커밋 안 된 변경 중 가격 · 판매 캘린더 파일 11개는 이미 main 에 더 새 판으로 들어가 있어 버리고(예전 이름 `loadUnitFullReadAt` 등, 백업 patch 보관), 남은 고유 작업만 옮겼다: `supabase/migrations/202611260001_checkin_sync_stays_cron.sql`(만들 때 번호 `202611100003` 이 게스트 피드백 `complaints_hardening` 과 겹쳐 새 번호로 바꿈 · pg_cron `checkin-sync-stays` 5분마다 `checkin.sync_stays_tick()` → 체크인 앱 `/api/jobs/sync-stays`, Vault `checkin_sync_url` · `checkin_sync_token`, 토큰 없으면 `not_configured` 로 아무것도 안 함) · 문서 16 「부르는 쪽」 한 줄. 운영 적용(사용자가 SQL Editor) 뒤 Vault `checkin_sync_token` 을 넣었고, 02:40 UTC 첫 실행이 200(예약 948 · 새로 695 · 방 배정 698 · 충돌 0) — 이후 5분마다 200. **주의(설정 자리):** 이 토큰은 **`foldy-checkin`** 프로젝트의 `CRON_SECRET` 과 같아야 한다. 처음에 본 앱 `foldy` 의 `CRON_SECRET` 을 바꿔 401 이 났고, 그 바람에 본 앱 · GitHub Actions(Beds24 보정 · 리뷰 수집) 값도 어긋나 **세 곳(`foldy` · `foldy-checkin` Vercel `CRON_SECRET` · GitHub 저장소 비밀값 `CRON_SECRET`) + Vault `checkin_sync_token` 을 같은 새 값으로 맞춤**. 앞으로 키를 바꿀 때도 이 네 곳을 함께 바꾸고, Vercel 은 바꾼 뒤 다시 배포해야 적용된다.

**2026-11-26 남은 점검 4가지 — 모두 고칠 것 없음 (코드 변경 없음, 운영 DB 는 읽기만)** — ① 셀프 체크인 마이그레이션 `202611020001` · `0002` · `202611060001` 이 다시 적용하면 오류 나는 문장(`create table` 등)을 갖고 있지만, 운영에 세 개 모두 적용돼 있고(`checkin.staff_calls` · `notify_staff()` · `stays.party_size` 확인) 폴더 전체를 다시 돌리는 경로가 없어 영향 없음 · 적용된 파일이라 손대지 않음. ② 관리자 화면의 브라우저 기본 날짜 입력: `/admin` 안에는 0곳. `/account` · 서류 「대신 올리기」(`staff-id-upload-form`)는 PC 에서 이미 공용 피커, 기본 입력은 모바일 쪽만. `IdCardFlow` 의 날짜 칸은 셸 없는 직원 본인 재류카드 촬영 화면(`/account/id-card`)이라 §4a 대상 아님 — 관리자 패널은 글자 표시 함수만 가져다 씀. ③ 할 일에 붙은 예약 조회(`src/lib/tasks.ts` `hydrate`)는 받은 할 일 id 만큼만 `.in()` 으로 읽어 따로 상한이 필요 없음(운영 할 일 159개 중 예약 연결 0개). ④ 손님 메시지 보정 조회 pg_cron `guest-messages-reconcile`(15분): 24시간 96번 실행 실패 0, 앱 응답 전부 200 · 시간 초과 0, 한 번에 약 277줄 읽고 Beds24 크레딧 197 남음 — 정상. 남은 일은 미뤄 둔 2가지(급여 시급 · 고용 형태 동시 저장, 분실물 자동 삭제 뒤 사진 남음 — 지금 사진 0장)와 main 폴더 정리.

**2026-11-25 CI 에 PGlite 설치 단계 + 마이그레이션 번호 겹침 5쌍 점검** (`.github/workflows/ci.yml` · 03 배포 전략) — (a) Test 앞에 `@electric-sql/pglite@0.3.14` 를 `${{ runner.temp }}/pglite` 에 깔고 Test 에 `FOLDY_PGLITE_DIR` 지정: 진짜 DB 검사 3개(`transport-receipts-private-bucket` · `task-project-read-hardening` · `guest-message-search-sql`)가 CI 에서 건너뛰어지던 것이 이제 돈다(로컬 62 통과 확인, `package.json` · lock 안 건드림). (b) 같은 번호 마이그레이션 5쌍 점검 결과: 운영 DB 기록은 14자리 시각 번호(193줄, 대시보드 · MCP 로 적용)라 파일 번호와 원래 맞지 않고, `supabase/config.toml` 이 없어 폴더 전체를 처음부터 다시 돌리는 경로가 없다 → **지금은 영향 없음**. 이미 적용된 파일이라 **이름 바꾸지 않음**. 새 환경을 처음부터 만들 때만 주의. 커밋 `eaa516ff` main 푸시 · CI(DB 검사 포함) · 배포 성공.

**2026-11-25 전체 점검 정리 묶음 (③)** (23 · 30 · 33 · 40 · 18 · 04 · 05-rls · 05-admin · 16 · 25 · 27 · 13) — 오류 · 경합: 급여 결재 요청은 지난 지급 체크를 **상태를 넘기기 전에** 지우고 실패면 그대로 준비 중(문서 40), 할 일 공유(모바일 · PC)는 공유 표시 쓰기가 실패하면 방금 넣은 참여자를 되돌리고 `save_failed`, 휴게 종료 0행이면 `no_open_break`, 게시판 신고 취소는 본인 · 대기/문제없음 상태 · 조직 조건으로만(다시 열기는 `withdrawn` 만), 연차 · 채용 검색은 `escapeIlikeFragment`(`.or()` 깨짐 막음). 판매 캘린더 수기 예약은 요금 읽기 실패를 `beds24_failed` 로(전엔 「판매 중 유닛 없음」). `capability_policies` 타입 추가. `mobile/shift` · `mobile/users/[id]` loading 추가, 숨은 파일 입력 6곳 `aria-hidden` · `tabIndex=-1`. 안 쓰는 라이브러리 3개(lottie-react · @lottiefiles/dotlottie-react · class-variance-authority) · 컴포넌트 8개 · 에셋 4개 · `tmp-mobile-calendar.html` 삭제. **확인만(안 바꿈)**: 리컨사일 두 경로는 의도(07 「Why two triggers」) · 가격 큐 유령 재확인 불필요 · 판매 캘린더 RLS 이미 한 번 계산형. **남은 일**: ~~같은 번호 마이그레이션 5쌍~~(점검 끝, 위 새 항목 — 이름 안 바꿈), ~~CI 에 `FOLDY_PGLITE_DIR` 설치 단계~~(처리), 체크인 마이그레이션 3개 재실행 불가, 분실물 자동 삭제 사진 남음, 급여 · 고용 형태 동시 저장(2번, 보류). 새 시험 `payroll-request-cleanup-2026-11-25` · `task-share-rollback-2026-11-25` · `search-or-escape-2026-11-25` · `silent-success-2026-11-25`. 커밋 `0dc4a8e0` main 푸시 · 배포 완료.

**2026-11-25 판매 캘린더 — 유령 판정 기준을 못 읽으면 쓰기 멈춤** (문서 33 「기준 시각을 못 읽으면」) — `loadUnitFullReadAt` 가 읽기 실패 때 빈 맵을 돌려 유령 판정이 꺼지던 것. 쓰기 · 예약 대상을 고르는 곳(가격 / 최소숙박 큐 · 수기 예약 · 옮기기 · 가용 확인 · 옮길 곳 · 조정 기준가)은 새 `loadUnitFullReadAtOrNull` 로 읽고 실패면 기존 오류로 멈춤, 화면은 예전대로 빈 맵. 가격 수정은 기준가 읽기 실패를 「가격 없는 칸」이 아니라 `enqueue_failed` 로. 새 문구 · 마이그레이션 없음. 테스트 `beds24-unit-full-read-strict`. 요청 삭제 때 사진 정리(08 · 09)와 함께 커밋 `520dbf69`(푸시 안 함).

**2026-11-25 모바일 다듬기 3차(알림함 · 직원 목록 · 시프트 · 급여)** — 겉모습만(시안 캔버스 8sQ9Vrk7…). 알림함 안 읽음 줄 아이콘 칸 회색 통일(굵은 제목 + 보라 점만, PC 종 팝오버 함께) · 직원 목록 전화 단추 바탕 뺌(누름 44×44 유지) · 시프트 「다음 달 신청」을 제목 줄 오른쪽으로 + 오늘 이중 원 한 겹(오늘인 배정일은 원 안 흰 점) · 급여 모든 줄 첫 안내가 같을 때만 합계 아래 한 줄로 모음(폰 목록 · 폴드 표만, 태블릿은 줄마다 그대로; 판정 `shared-issue.ts` + 테스트 `payroll-shared-issue`; 새 키 `allSameIssue` ko·ja·en). 계산 · 권한 · 데이터 변경 없음. 상태: 커밋 `1e456006` main 푸시 완료(2026-11-25, 운영 배포 확인). PC 종 팝오버는 2026-11-26 로컬 시험 스택에서 1440 · 1280 화면 확인(아이콘 칸 회색 · 안 읽은 줄만 굵은 제목 + 보라 점 · 가로 넘침 없음, 한국어 화면 기준).

**2026-11-25 판매 캘린더 — Beds24 에서 사라진 유닛의 낡은 값 빼기** (문서 33 「Beds24 가 더는 돌려주지 않는 유닛은 칸에서 뺀다」) — 오쿠보C 2027-05~10 칸마다 최소숙박 「1·2」가 뜨던 문제. Beds24 가 10/1 부터 안 돌려주는 496532 의 낡은 `1` 이 운영 중으로 잡혔다. 그 건물의 마지막 전체 읽기(`last_full_read_at`)에서 Beds24 가 돌려주지 않은 유닛 — 판정 창(읽기 창에서 양 끝 하루씩 줄임) 안 날짜인데 `synced_at` 이 그 읽기보다 1시간 5분(최근 쓰기 가드 1시간 + 5분) 넘게 이른 행 — 은 병합 · blackout · 겹침 · 쓰기 대상에서 뺀다(`isGhostUnit`, 로더 `loadUnitFullReadAt`). `rooms.status` 도, 같은 칸 유닛끼리 견주기도 기준이 못 된다(앱 쓰기는 쓴 유닛만 새로 찍음). 전체 읽기 기록 · `synced_at` 이 없거나 창 밖 날짜면 그대로. 마이그레이션 없음. 테스트: `ops-rate-merge` · `ops-calendar-write-integrity`. 커밋 · main 푸시.

**2026-11-25 교통비 영수증 점검 — 서버 · DB · 화면** · 마이그레이션 `202611250002` 운영 적용 · 확인 완료(2026-11-25) · 커밋 `15e797f0` main 푸시 · 옮길 사진 0장(옮기기 불필요) (기술 11 「교통비 영수증 저장소(2026-11-25)」 · 04 · 05 · 24) — 영수증을 공개 `request-images` → 비공개 `transport-receipts` 로(10분 서명 주소 · 다시 받기 액션), 두 버킷 올리기 정책을 본인 · 고칠 수 있는 정산서로 좁힘, DB 트리거로 5장 상한 · 순서 · 제출 뒤 사진 · 항목 삭제 잠금, 사진 등록 전 파일 확인, 삭제는 행 먼저, 읽기 오류를 「없음」과 구분(관리자 패널 · 영수증 페이지 · 직원 상세 · 개인 급여 내보내기), 자동 → 직접 입력 바꾸기. **독립 검사 뒤(같은 날)**: 예전 버킷 교통비 지우기 정책 버림(제출된 정산서 파일을 브라우저에서 지울 수 있었음) · 사진 `(item_id, storage_path)` 유일 색인(겹친 행 먼저 정리) · 사진 지우기 트리거도 항목 → 정산서 순 잠금 · 파일 확인 「없음(400/404)」과 「확인 못 함」 구분 · 옮기기 미리 보기에 행 없는 예전 파일 · 받지 않는 형식 수. 옮기기 스크립트 `scripts/dev/move-transport-receipts.mjs`(돌리지 않음). 시험 `transport-receipts-hardening` · `transport-receipts-private-bucket`. **화면(같은 날)**: 모바일 명세서 — 실제 사진 · 크게 보기 · 불러오지 못함 + 다시 받기 · 올린 사진 지우기 · 고른 파일 미리보기와 빼기 · 5장 차면 추가 숨김 · 입력 방식 자동→직접만 · 건물 이름 현지화 · 영어 단수 · 오류 코드별 문구. PC — 「누락」은 0장일 때만, 불러오지 못함 + 다시 받기(패널 · 모아보기), 모아보기 겹침 대화상자 접근성, 빈 상태 3종, 직원 상세 읽기 실패 표시, 패널 `invalid_month`. 판정 `src/lib/transport-receipt-ui.ts` + 시험(24 「2026-11-25 영수증 화면」). 새 키 ko·ja·en 같이. · 직접 입력 항목의 건물 이름은 서버가 출근지에서 정규(한국어) 이름으로 정함(화면 값 안 믿음, 수정 액션은 건물 이름을 안 받음) · 자동 연결 항목도 서버가 연결된 근태 근무지 · 청소 건물에서 정함(화면은 이름을 안 보냄) · **2026-11-25 추가**: 연결 항목의 요약 · 건물 id 도 후보 목록과 같은 조립 함수로 서버가 정함(요약은 화면 값 버림 · 고치기에서도 안 바뀜 · 화면 「방」 칸 잠금, 건물 id 는 연결 기록에 건물이 있을 때만 — 금액 기억 키 그대로) · 후보 = 저장할 수 있는 기록 한 조건(무효 근태 · 취소/못 했어요 청소 제외) · 후보 목록 읽기 오류는 던짐 (24 · 11) · **2026-11-25 추가**: 고치기 시트에서 직접 → 자동으로 되돌리면 「방」 글이 원래 요약으로 돌아가고, 저장 뒤 화면은 서버가 돌려준 요약을 보여 줌 · 문서 24 「고르지 않으면 저장되지 않는다」를 코드에 맞춤(건물만으로는 자동 연결 저장 안 됨) · 출근지 키(금액 기억 키)는 서버가 다시 만듦(확인된 건물 id 또는 사무실 · 기타 상수만, 기타 메모 필수도 그 키로)
**2026-11-25 할 일 점검 묶음 2 (7건)** · 커밋 `67a396bc` main 푸시 · 마이그레이션 `202611250001` 운영 적용 · 확인 완료 (18 「2026-11-25 할 일 점검 2」 · 28 §16 코어 편집 · 09 · 23 변경 이력 · 결정 로그 2026-11-25) — ① PC `updateConsoleTaskCore` 는 바꾼 칸만(우선순위 · 연결 · 사진 추가 · 코어 편집이 낡은 일정 · 제목을 다시 보내 남의 수정을 되돌리던 것, 사진은 변화분) ② 완료 · 진행 중 일회성을 반복으로 바꾸면 행을 열림으로(`recurringRowStatusPatch`, 목록에서 사라지던 것) ③ 회차 건너뛰기 · 반복 완료는 «없으면 넣기» 쓰기 한 번으로 판정(사이에 들어온 완료를 덮지 않음 · 동시 완료 기록 한 번) ④ 일회성 완료 실행 취소는 완료 전 상태(진행 중)로 ⑤ `getTaskCompletions` 1,000행 넘어도 끝까지 ⑥ 프로젝트 섹션 이름 바꾸기 → 공용 `BottomSheet`(Esc) ⑦ PC 일정 팝오버 시각 → 공용 `AdminTimePicker`. 스키마 변경 없음. 테스트 `task-audit-batch2-2026-11-25.test.ts`. 커밋 `67a396bc` main 푸시.
**2026-11-25 할 일 점검 6건 (A~F)** (18 「2026-11-25 할 일 점검」 · 05-rls 「2026-11-25 할 일 점검」 · 23 권한표 · 결정 로그 2026-11-25) — A 사진 주소는 표준 모양만 받고 지울 때는 저장소 경로로 참조 비교(꼬리 붙인 주소로 동료 파일 지우기 막음, 할 일 · 메모 사진) · B `setTaskSortOrders` 결과를 돌려줘 모바일 · PC 순서 저장 실패가 실패로 · C 모바일 지난 미완료 옮기기 · 지우기 · 회차 건너뛰기 · 일괄 되돌리기가 `{ ok }` 를 돌려주고 화면이 토스트 · 시트를 거두고 알림 · D 오늘로 · 내일로는 작성자 · 프로젝트 주인 · 개발자만(서버 거절 + 모바일 카드 밀기 · PC 행 메뉴 항목을 참여자에게 숨김, 모바일 쓰기에 조직 조건) · E 프로젝트를 나간 작성자는 그 프로젝트 할 일을 지우기 · 되살리기 못 함(`canDeleteOrRestoreTask` 하나로) · F 할 일 사진 라이트박스 겹 화면 약속 · 주소 key. 검사 뒤 보강: 사진 참조 읽기에 id 순서 · 빈 쪽까지 읽기, 표준 주소를 `getPublicUrl` 과 같은 `encodeURI` 로(`svg+xml` 이름 통과), 모바일 일괄 삭제 읽기 · 쓰기 실패를 `failed` 로 알림, 상세 회차 건너뛰기 실패는 토스트. DB 변경 없음. 시험 `task-audit-2026-11-25` · `task-images-tail-guard`. 커밋 안 함.
**2026-11-12 공지사항 점검 — 서버 · DB · 모바일 · PC** (문서 11 「공지 점검 반영 (2026-11-12)」 · 05-rls · 04 · 결정 로그 2026-11-12) — 로그인 사용자의 공지 직접 쓰기 회수(남의 이름 · 검증 우회 막음) · 초안 · 보관 공지와 그 댓글은 관리자 · 작성자만 읽기 · 읽음 기록 신원 칸 고정(`202611120003`, **2026-11-24 운영 적용 · 읽기 확인 완료**), 지우기 · 게시 중 공지를 내리면(보관 · 초안) 그 공지 알림도 삭제, 수정 화면에서 다시 게시하면 게시 시각을 지금으로, 동시 수정 충돌 안내(ko/ja/en), 저장 실패 시 방금 올린 사진 정리, 팝업을 홈에도(읽은 것 · 이번 세션에 닫은 것 제외 · 「자세히 보기」도 7일 숨김 저장 · 사람별 기록), 옛 관리자 상세는 콘솔 패널(`?id=`)로 돌림(초안 읽음 기록 · 읽음 명단 노출 없앰), 사진 보기 접근성 · 읽음 명단 오류 처리, 댓글 · 읽음 명단 시각 도쿄 고정. 커밋 안 함.

**2026-11-25 관리자 청소 대리 완료 취소 (PC) — 커밋 `d38f6952` main 푸시 · 마이그레이션 `202611250003` 운영 적용 완료(2026-11-25)** (07 「대리 완료 취소」 · 04 · 05 · 01) — 오늘 관리자가 강제 완료한 기록만 상세 패널 「완료 취소」 한 번 누름 + 「실행 취소」 토스트(6초 · 마우스 올리면 멈춤). 진행 중이던 기록은 진행 중으로 복원, 관리자가 만든 기록은 삭제. 강제 완료 직전 값 `cleaning_sessions.admin_complete_snapshot`, 판정 하나 `src/lib/cleaning-force-complete-undo.ts`. 공용 `useAdminToast().showActionToast` 추가 · 급여 설정 토스트도 옮김. **앱 코드는 이 칸이 있어야 강제 완료가 된다 — 운영 적용이 배포보다 먼저.** 2차 점검 9가지 반영: 화면이 본 `updated_at` 으로 거절 · 메모 비교 · 쓰기 하나씩 · 실패 안내 5초 + 새로 읽기 · 패널 안내/단추 한 판정(`cleaningPanelFoot`) · 활성 구성원만 · 트리거 허용 목록 · 토스트 멈춤 id 별 · 초점 되돌리기.

**2026-11-24 모바일 이용 불가 화면 화이트 리디자인 맞춤(모양만, 동작 · 문구 그대로)** (`src/app/mobile/unavailable/page.tsx`) — 로고(본문 글꼴 · 600 · 20px) · 카드(테두리 · 그림자 없음 · 반경 24px) · 눈썹글(대문자 · 자간 풀고 500 · 회색) · 글 굵기(제목 600 · 본문 400) · 단추(그림자 없음 · 반경 14px · 600) · 로고를 카드 안쪽 여백(24px)과 같은 시작점으로 · 제목 `text-balance`.

**2026-11-25 시안에서 뺀 화면 나머지 4곳 화이트 리디자인 맞춤(모양만, 동작 · 권한 그대로)** (시안 캔버스 「R · 시안에서 뺀 화면」) — ① 청소 완료 · 취소 패널(`cleaning-completion-panel.tsx`): 제목 600 · 20px, 요약 상자 한 겹, 시각 · 경과 시간은 본문 글꼴 고정 숫자, 입력 칸 옅은 바탕, 단추 그림자 없음 · 반경 14px. 요약의 작업 종류는 언어별 이름으로(`src/app/mobile/cleaning/page.tsx`) ② 셋팅 대상 시트(`setting-targets-sheet.tsx`): 눈썹글 대문자 · 자간 풂, 「셋팅 시작」 옅은 보라 바탕 · 높이 40, 빈 상태 옅은 바탕 ③ 요청 필터 시트(`requests-filter-view.tsx`): 분할 단추 옅은 바탕 + 흰 선택 칸(굵기 600 + 체크), 묶음 이름 · 「직접 선택」 · 건물 칩 · 「초기화」 테두리 없앰, 글자 15px 고정 ④ PC 연차 상세 패널(`admin-console.css` `.adm .panel …` · `leave-queue-client.tsx`): 아바타 원(제목 36px · 겹침 줄 28px), 날짜 · 일수 본문 글꼴 고정 숫자, 사유 상자 옅은 바탕, 아래 단추 테두리 없음. 「길게 눌러 승인」(0.6초)은 그대로. `.adm .panel .avatar` · `.adm .panel .mono` 는 공용 규칙이라 다른 오른쪽 패널에도 같이 적용된다. 화면 확인: 모바일 폰 · 폴드 · 태블릿, PC 1440 · 1280 × ko/ja/en. 시험 추가 없음(모양만).

**2026-11-24 문구 버그 2건 + CLAUDE.md 색 표기** — ① ko 연차 문서 빈 상태 · 뷰어 줄의 일본어 서류 이름 「休暇届」 → 「휴가 신청서」(`admin.leaveConsole.docsEmptyBody` · `docsViewerMeta`) · en 도 같이(「leave application form」) ② 모바일 홈 「진행 중 작업」 · 오늘 기록의 모르는 영문 종류 키(`cleaning`)가 그대로 보이던 것 → `cleaning.taskUnknown`(ko/ja/en)을 fallback 으로 `resolveCleaningTaskLabel` 공용 사용 ③ `CLAUDE.md` 의 ivory · navy 표기를 실제(흰 바탕 · 보라 #7A52E6)에 맞춤. 테스트 `leave-docs-copy` · `dashboard-format`.

**2026-11-24 모바일 내비 문서(16) 색 표기를 지금 코드에 맞춤(문서만)** — ivory · navy 로 남은 줄(홈 계약 · 기본 바탕 · 상단 바 · 시작 화면 · 서랍 위쪽 · 하단 바 · 가운데 단추 · theme-color · manifest · html 바탕 · 칸 모드 선택 테두리 · 근무 중 확인 시트 · 토스트)을 흰 바탕 `#ffffff` · 보라 `#7a52e6` 로 고치고, 날짜 붙은 과거 기록은 「→ 화이트 리디자인 뒤 지금은 …」 로 덧붙임. 코드 변경 없음.

**2026-11-24 손님 메시지 예약 패널 「출입 번호」 (PC + 모바일)** (문서 47 §5-14 · §6-3 · 05) — 볼 수 있는 사람(`view` + `manage` 또는 `property_info.edit`, Q9)에게만 묶음을 그리고, 처음엔 가림 글자만 · 「번호 보기」를 누를 때 공용 서버 액션 `getConversationAccessCodes`(`src/actions/guest-messages-access-codes.ts`)로 받아 라벨 · 번호 · 복사 단추. 다시 누르면 숨김, 대화를 바꾸면 처음부터. 방 맞추기 규칙은 `src/lib/guest-messages/access-codes.ts` 한 곳(답장 칸 넣기 · 자동 안내 변수도 같이 씀). 시험 `guest-messages-access-codes*.test.ts`. DB 변경 없음.

**2026-11-24 화이트 리디자인에서 빠졌던 화면 4묶음 모양 맞춤(모양만, 동작 · 문구 · 권한 그대로)** (design 05 「4. 구현 진행」 끝) — 일본어 로그인 글꼴(`.authw` ja 일 때 Geist → Noto JP → Noto KR) · 공용 기간 달력(남색 값 → 주색 토큰 · 그림자 없음 · 입력 칸 옅은 바탕 · 굵기 600/500) · 청소 중 수리 · 분실물 등록 폼(유리 카드 풂 · 공용 구분선 · 52px 주색 저장 단추) · PC 근태 직원별 월 상세 머리(`.uhead` 테두리 · 카드 · 세로선 없앰). 시험 추가 없음(모양만).

**2026-11-24 request-images 읽기 정책 + 아르바이트 할 일 사진 — 마이그레이션 `202611240001` **운영 적용 완료(2026-11-24, 앱 코드 `e43feda6` 배포 뒤 대시보드로)**** (05 「2026-11-24 request-images 읽기 정책 · 할 일 사진 아르바이트 허용」 · 04 · 01 · 18) — 읽기(SELECT)는 「내가 올린 것 + 1시간 안」만 → 브라우저 `remove()` 가 방금 올린 저장 안 한 내 사진만 실제로 지운다(남의 사진 지우기는 브라우저에서 계속 0행 · 서버 정리) · `task-images` · `task-update-images` 아르바이트 제외 없앰(사용자 승인). 발주 · 청소 수리 신고 시트의 저장 중 닫기 막기 수정이 운영에 나간 뒤 적용. 로컬 버리는 DB 에서 역할 표 확인. 시험 `request-image-folders-policy.test.ts`.

**2026-11-24 공용 바닥 시트 닫기 막기 `dismissDisabled`** (16 「Bottom Sheet — Canonical Visual Standard」) — 켜진 동안 스크림 · Esc · 끌어내리기 · 안쪽 close 모두 먹지 않고(끌기는 제자리로), 나가는 도중 켜지면 다시 올라오고 `onClose` 를 안 부른다. `onClose` 안에서 무시하던 곳(안 보인 시트가 화면을 덮던 것) 6곳을 바꿈 — 주문 · 수리 확인(`key` 다시 그리기 방편 지움) · `ConfirmFormSheet` · 분실물 확인 · 리넨 회수 삭제 · 요청 삭제. 시험 `sheet-dismiss-gate.test.ts`.

**2026-11-22 손님 메시지 답장 칸 — 번역 처음 값 = 번역 안 함 · PC Enter 전송** (문서 47 §9 「보낼 언어 고르기」) — 번역 처음 값이 손님 언어 → 항상 번역 안 함(`initialReplyTarget()`, 직원이 고르면 번역). PC 답장 칸 Enter = 보내기 · Shift+Enter = 줄바꿈 · 글자 조합 중 Enter 제외, 폰은 그대로 줄바꿈(`replyKeyAction()`). 시험 `guest-messages-inbox.test.ts`.

**2026-11-20 손님 메시지 이름 검색 — 성만 · 이름만도 늘 찾게 · 마이그레이션 `202611200002` 운영 적용 완료(2026-11-20)** (문서 47 §5-10 「이름은 DB 에서 정확히」 · 04 · 05 · 19 C9) — DB 가 앱 `matchesGuestName` 과 같은 정리 · 같은 순서 규칙으로 이름을 먼저 찾는다. 이름 히트가 먼저 · 80칸이 이름으로 차면 메시지 내용은 안 찾음 · 남는 칸만 예약번호 · 건물 · 전화 · 이메일 · 내용. 검색은 상태 탭과 무관(앱은 상태를 받지도 않음), 건물 · 채널 필터는 그대로. 2차(독립 검사 반영): 열쇠를 표현식 색인 대신 **저장 칸 `guest_name_key` + trigram 색인**(짧은 검색어 420~470ms → 4~45ms) · 열쇠 크기 상한(단어 5개 · 붙인 글자 40자) · 앞 200글자만 · 그리스 끝 시그마 · 도우미 함수 4개 service_role 만 · 끝에 analyze · 상태 탭을 바꿔도 같은 검색을 다시 보내지 않음(검색 자리 `InboxSearchProvider` 를 상태 탭 key 바깥에 둠 — 탭 바꾸기 직전 refresh 답도 이어짐) · DB 시험이 조용히 건너뛰지 않게. 사례표 35건(`guest-name-cases.ts`), DB 시험 PGlite(`guest-message-search-sql.test.ts`). **배포 순서: 운영 DB 에 `202611200002` 먼저(표 잠금 약 0.5초), 그다음 앱 배포.** 함수 · 열쇠를 바꾸면 저장 칸 다시 계산 필수(04). 3차(실제로 돌려 보기 반영): **직원의 「처리 끝」 · 「나중에」가 `permission denied` 로 실패하던 것 고침**(BEFORE UPDATE 트리거가 저장 칸을 직원 권한으로 다시 계산 — 정리 · 열쇠 함수를 authenticated 에 실행 허용, 운영과 같은 트리거로 시험) · DB 이름 판정을 앱과 **똑같게**(흩어진 단어 빠짐) · 예약 이름 글자 거름(202611200001 대비 같거나 빠름) · `lock_timeout 3s` · 다시 계산 절차(칸 지우고 다시 만들기) · 되돌리기 순서 경고 · 검색어 글자 수 코드 포인트. 4차: 「나중에 풀기」 · 다른 대화 「실행 취소」도 줄 접힘 판정(`row-leave`)을 탐 — 풀린 뒤 상태는 서버가 정하므로(`unsnoozed`) 나중에 탭에서만 접고, 성공하면 검색도 다시 찾음(PC · 태블릿 칸 · 폰).

**2026-11-20 request-images 사진 폴더 되살리기 — 마이그레이션 `202611200005` 운영 적용 완료(2026-11-20, 대시보드)** (05 「2026-11-20 request-images 폴더 되살리기」 · 04 · 01) — 2026-07-16(`202607160001`)부터 올리기 · 지우기 정책 폴더 목록에서 `task-images` · `task-update-images` · `suggestion-images` · `attendance-corrections` · `board-posts` · `board-comments` 가 빠져 브라우저 사진 올리기가 막혀 있었다. 폴더 목록을 함수 `request_image_folder_allows` 하나로 모으고 정책은 그 함수만 부르게 · 코드 기준 `src/lib/request-image-folders.ts` · 회귀 시험 `request-image-folders-policy.test.ts`. 로컬 DB 에서 실제 역할로 확인. 남은 별개 문제: SELECT 정책이 없어 브라우저 `remove()` 는 아무것도 못 지움(미결정).
**2026-11-20 게시판 unslop 구현 — 커밋 대기** (문서 23 「12-E」 · 01) — 굵기 600 · 날짜 「2026.11.19 14:05」 하나(PC 신고 콘솔 포함) · 누름 44/40 · 줄 등장 모션 뺌 · 입력칸 테두리 · 댓글 지우기 바로 지우고 4초 되돌리기(`deleted_at` 그대로, 60초 안 `restoreBoardComment` 추가 — 지운 사람만 · 신고 처리 삭제는 못 되돌림, 새 칸 `deleted_by_user_id`) · **마이그레이션 202611200004 운영 적용 대기 — 적용 전에는 푸시하지 않는다(코드가 새 칸에 쓴다)** · 신고 처리 줄 접힘 · 글쓰기/수정 저장 중 잠금 · 칸 아래 오류 · 실패 때 올린 파일 지우기 · 확인 창 Esc · Tab 가두기 · 신고 사유 화살표 키 · 오류 문구 부드럽게 · 더 불러오기 실패 문구 · 상세 알림은 댓글 입력 칸 위 · 확인 창 닫으면 「⋯」 로 초점. 시험 `board-unslop.test.ts` · `board-reports-panel-render.test.tsx`.
**2026-11-20 공지 unslop 구현 — 커밋 대기** (문서 11 「공지 unslop」 · 05 · 01) — 날짜 「2026.11.18」 한 모양(`announcement-display.ts`) · 쓴 사람은 읽음 집계 밖 · 새 공지 조직 = 지금 조직(없으면 고르기 필수) · `/admin/announcements/[id]` → `?id=` 패널 · 초안 알림 · 칸 아래 오류 · 누름 40px · 줄 등장 모션 뺌 · 태블릿 2분할 사진 수화 경고 고침 · 쓰이지 않던 댓글 화면 지움 · **2차**: 받는 사람 수도 쓴 사람 뺌 · 패널이 주소 `?id` 따라감(뒤로 · 앞으로) · 도쿄 날짜 함수 한 곳 · 패널 탭 누름 40px · 게시 중 공지 수정 알림 「저장되었습니다」 · 안 쓰는 번역 키 지움 · 사진 수화 테스트를 실제 렌더로

**2026-11-20 예약 원본 · 알림 만들기 권한 좁히기 — 마이그레이션 `202611200003` 운영 적용 완료(2026-11-20) · 커밋 `aded134e` main 푸시** (문서 05 → reservations · notifications, 04 → reservations) — 일반 사용자는 예약 13칸만 읽고 `raw_payload` · `last_known_amount` 는 서버 키만, 알림은 서버 키로만 만든다(사용자 INSERT 정책 · 권한 삭제). 원본을 고르거나 거르는 예약 조회 7파일은 서버 키 + 조직 조건으로 옮겼고, 발주 처리 · 배송일 알림(`src/actions/orders.ts`)도 서버 키로 바꿨다. **배포 순서: 코드 먼저 → 마이그레이션**(코드는 적용 전 · 후 둘 다 동작). 시험 `reservations-notifications-privileges.test.ts`.

**2026-11-20 설정 unslop 구현 — 커밋 대기** (문서 05 「설정 — unslop 다듬기」 · 17) — 굵기 600 · 누르는 크기 40/36/44 · 색 토큰 · 날짜 「2026.11.20」 · 설정 문구 · 기기 「해제」 먹색 · 확인 창 「…하는 중」 · 급여 칸마다 「저장됨」 · 칸 아래 오류 · 조직 설정 처음 선택은 지금 조직 · 내 계정 굵기 · 생년월일. 시험 `settings-display.test.ts`.

**2026-11-20 손님 메시지 버튼 한 번 요청 줄이기** (문서 47 §5-9 「내 쓰기 뒤」 · 「구독은 대화를 바꿔도 그대로」) — 화면 결과는 그대로. ① 답장 · 메모 · 처리 끝 · 나중에 · 풀기 · 다시 보내기의 `revalidatePath` 를 뺌(쓰기마다 RSC 28kB + 라우터 캐시 비움 → 요청 50개) — PC 는 `applyIds` · 대화 다시 읽기, 2차(리뷰 반영): 쓰기는 `guestWrites` 를 거쳐 성공 표시를 남기고, 캐시에서 되살아난 목록 · 대화는 나타날 때마다 판정(`write-freshness` — 처음 본 뒤 쓰기가 있었으면 목록은 통째로 · 대화는 그 대화를 다시 읽기, 실패해도 다음에 또, 쓰기 없으면 요청 0), 메뉴 숫자는 목록 · 줄 · 대화 읽기가 메뉴와 같은 정확한 수(`countAwaitingOrNull`)를 실어 고침 — 모바일 대화 화면 처리 끝 · 나중에 · 답장 뒤에도, 순서는 읽기 시작 때 기준(`nav-badge-overrides`), 서버 숫자 없는 화면엔 그리지 않음. ② PC 대화 고를 때 `getGuestConversation` 두 번 → 한 번(구독 키를 토픽 이름만으로, `liveSubscriptionKey`). ③ 모바일 첫 대화 열기 0.9s 는 원인 확정 못 함(서버를 띄우지 않음 — 셸 전환은 280ms CSS 라 원인 아님). 시험 `guest-messages-request-flood.test.ts` · inbox · live-actions 시험 추가. 새 마이그레이션 없음. 실측(로컬 · 전 → 후): PC 보내기 확정 · 메모 저장 · 처리 끝 요청 50개 / 61kB → 3개 / 2.4kB · PC 대화 열기 대화 읽기 2번 → 1번 · 폰 첫 목록 복귀 787ms / 26개 → 40ms / 1개. 남은 한계(문서 47 「알고 둔 한계」 ⑥ ⑦): 태블릿 칸은 공용 `SplitList` 가 칸 액션마다 바깥 창을 새로 고쳐 미리 받기가 그대로 · 칸 답장 뒤 30초 안에 같은 대화를 다시 열면 서비스 워커 저장본(답장 전)이 보일 수 있음 — 둘 다 공용 셸이라 손대지 않음.

**2026-11-20 손님 메시지 검색 빠르게 — 마이그레이션 `202611200001`(2026-11-20 운영 적용 — 사용자가 대시보드에서 실행)** (문서 47 §5-10 「검색 속도 다듬기」) — 결과 · 순서 · 맞은 말은 그대로(로컬 운영 규모 데이터에서 옛 함수와 588가지 줄 단위 비교 어긋남 0). DB 함수: 최근 대화 400개 먼저 → 못 채우면 전체(대화 id 만) → 고른 80개에만 열 만들기. 로컬 3글자 이름 95 → 3ms(임시 파일 없어짐) · 2글자 + 90일 33 → 2ms · 코드 가림 켬 141 → 4ms, 드문 말 · 예약번호는 12 → 15ms 로 비슷. 서버: 건물 정보 한 번 · 뒤 읽기 동시. 화면: 한 번에 하나 묻기 · 지난 답 버리기 · 주소는 입력 멈춘 뒤 · 실시간 다시 찾기 5초 간격. 시험 `guest-messages-search-perf.test.ts`.

**2026-11-19 손님 메시지 답장 칸 쓰던 글 보관** (문서 47 §5-1 「쓰던 글 보관」) — 뒤로 가기 · 대화 바꾸기 · 새로고침에 사라지던 글을 대화마다 탭 세션(`sessionStorage`)에 보관(글만 · 최근 30개 · 4000자 · 보내기 성공/비움 때 지움 · 서버 없음). 시험 `composer-draft.test.ts`.
**2026-11-19 손님 메시지 서버 성능 — 읽기 묶음 4가지 · 마이그레이션 `202611190001` 운영 적용(2026-11-19, 사용자가 대시보드에서 실행)** (문서 47 §5-13 · 04 「손님 메시지 성능」) — 화면 · 숫자는 그대로. ① 실시간 줄 다시 읽기가 창 전체(열린 500 전체 칸 + 처리 끝 200)를 다시 읽던 것 → 신호 온 줄 + 열린 대화 좁은 칸 + 처리 끝 경계 한 줄 ② 미리 보기 한 줄 RPC 한 번 · 발송 줄 묶음 동시 ③ 인덱스 `(organization_id, status, last_message_at desc nulls last, id)` + 목록 순서에 `id` 동점 규칙 ④ 웹훅 seed 예약 · 건물 · 객실 찾기 동시 · `external_id` 100개씩 나눠 동시 · 조직 찾기 동시 · `raw_payload->>id|bookId|masterId` 식 인덱스 · 마지막 한 줄 함수 LATERAL. 로컬 DB 실측 처리 끝 창 2.65 → 0.015ms · raw id 3.2 → 0.01ms · 마지막 한 줄 6.1 → 0.69ms. 시험 `guest-messages-perf.test.ts`.

**2026-11-19 손님 메시지 대화 열기 빠르게** (문서 47 §5-13 「대화 하나 열기」) — 화면 · 결과는 그대로. `loadInboxThread` 차례로 기다리는 단계 7 → 3(대화 줄 · 메시지 · 발송 줄 · 링크 함께, 예약 · 자동 안내 · 이름 · 번역 묶음 · 사진 · 코드 함께), 예약 원본은 쓰는 키만 JSON 경로로(로컬 평균 1,017B → 76B), 발송 줄은 최근 300 + 잘리면 경고 상태 · 보이는 메시지의 줄만 더. 새 마이그레이션 없음. 시험 `guest-messages-thread-perf.test.ts`(바꾸기 전 스냅샷과 같음).

**2026-11-19 직원 목록(사용자 관리) unslop 2차 3순위 (PC + 모바일 + `/account/id-card`) — 구현 · 커밋 · main 푸시** (문서 17 「직원 목록 unslop 다듬기」 · 41 · 05 · 16 · 01, 시안 캔버스 7B3iDUgJ…) — 탭 「멤버 · 초대 · 서류」(새 키 없이 기존 값을 짧게) · 초대 제목 「사용자」 · 탭 2px 밀림(PC) · 모바일 en 부제 한 줄 · 켠 탭 숫자 회색(공용 `.lviews`) · 상태 점 + 잉크 글자 · 굵기 600 상한 · PC 40 / 모바일 44 · 전화 하이픈 · 국적 이름 · 재류자격 번역 + 원문 · 초대 칸 회색 채움 · 휴지통 → 맨 아래 「멤버에서 빼기」. 버그: 초대 처음 조직 = 지금 조직(`inviteFormDefaults` PC · 모바일 공용) · 날짜 한 모양 「2026.11.19」(초대 만료 · 변경 기록 · 권한 만료 · 제출/확인일, 초대는 늘 연도) · 재류카드 제출/확인일 UTC → 도쿄 날짜 · 재류자격 사전에 기능실습 · 고도전문직 · 번역과 원문 사이 띄움. 시험 `users-display.test.ts`(새) · `member-history.test.ts`. 독립 검사 뒤 고침 반영(누르는 크기 · 초대 역할 칸 136 · PC 상세 이름 칸 줄바꿈).

**2026-11-19 모바일 자동화 설정 — 저장 실패 안내가 저장 줄 좁은 칸에서 넘치던 것 (모바일) — 커밋 · main 푸시** (문서 36 「모바일 실패 안내 자리」) — 안내를 단추 위 전체 폭 블록으로 올리고(긴 `conflict` 도 폰에서 2~3줄) 같은 문구 토스트(「…」로 잘림)는 뺌. 안내가 있으면 저장 줄 유지(이때 「되돌리기」로 닫기 가능, 칸을 고치면 사라짐). 실패 때 저장 줄이 탭바 뒤로 내려가던 것(className 다시 그리기가 손으로 붙인 `is-lifted` 를 지움)은 `data-lifted` 속성으로 고침.

**2026-11-19 자동화 설정 저장 — 내가 바꾼 칸만 저장 (PC + 모바일) — 커밋 · main 푸시** (문서 36 「서버 합치기」 · 01) — `saveAutomationJob` 이 초안 전체를 덮어써 다른 사람이 방금 바꾼 칸을 되돌리던 것(6/6 재현)을 고침. 화면이 초안 + 기준을 보내고 서버가 저장 때 DB 값과 칸마다 3방향 합치기(`src/lib/automation/save-merge.ts`, 같은 칸은 나중 저장이 이김). 화면 초안 맞추기와 같은 칸 규칙 하나(`mergeFields`), 시각 순서는 합친 결과로만 검사 — 합쳐서 틀리면 새 오류 `conflict`(ko/ja/en) + 화면 한 번 새로 읽기, 예전 탭(기준 없음)은 예전처럼 전체 저장, 성공하면 합친 값을 돌려줘 초안이 바로 맞춰짐. 마이그레이션 없음 · 남는 한계: 같은 순간 두 저장의 읽기-쓰기 틈.

**2026-11-19 온보딩 버그 2개 수정 — 폰 전화번호 단계 화면 13px 밀림(`min-w-0`) · PC 일본어 제목 단어 중간 줄바꿈(`.obd:lang()` 규칙) — 커밋 · main 푸시** (문서 04 「온보딩 unslop 다듬기」, 테스트 `onboarding-css-scope.test.ts`)
**2026-11-19 과거 답장 후보 화면(PC `/admin/messages?tab=replies&cand=…` · 모바일 `/mobile/messages/candidates`) 구현 — 시안대로, 화면 확인 PC 1440/1280 · 폰 · 폴드 · 태블릿 × ko/en · 커밋 `5e67d1bd` main 푸시** (문서 49 §9-7 · 47 §5-12 · 05 · 16)
  - 점검 고치기(같은 날): 다시 찾기 진행 다시 읽기(5초 · 숨으면 쉼) · 15분 넘은 실행은 멈춤으로 보고 다시 누를 수 있음 · 실패 · 한도 · 멈춤 한 줄 /
    서버 성공 뒤에만 다음 후보 · 고친 글 비움 / 두 번 누름 잠금 · 결정 · 되돌리기 한 줄 / 되돌리면 그 후보 다시 고름 / 다 넣기 긴 칸 빼기 · 토스트 하나(일부 실패 포함) /
    PC 실패 토스트가 되돌리기 토스트를 지우지 않음 / 건물 칸만 고치는 사람의 PC 입구(대화 첫 화면 위 줄 · `?tab=replies&cand=info` 열림) /
    폰 아래 버튼 줄은 가운데 버튼 위로 · 줄 높이 따라 여백 · 줄바꿈 · 글 쓸 땐 숨김 / 폰 상세 바로 열기 뒤로 = 목록 / 영어 라벨 먼저 문구 · ja パスワード / `markGuestInfoCandidatesSaved` 미연결 이유 기록.
    시험: view 시험 36개(새로 낡은 실행 · 지난 실행 한 줄 · 끝남 알아채기 · 결정 줄 · 서버 확인 뒤 넘기기 · 다 넣기).
    화면 확인(로컬, 실제로 한 것만): 폰 390 · 폴드 720 · 태블릿 1180 · PC 1440(문구 · 건물) × ko · ja, 폰 en 상세 ·
    폰 아래 줄 위치(버튼 아래 741 < 가운데 버튼 위 754) · 긴 라벨 줄바꿈 때 `--gm-mbar-h` 92→154px 따라감 · 상세 주소 바로 열기 → 뒤로 = 목록.
    하지 않은 것: 실제 기기 글자 1.35× · 실제 키보드 · 다시 찾기 실제 실행(키 없음) · 동시 결정 실제 네트워크 지연.
  - 3차 고치기(같은 날): 비밀 낱말 다음 조각 판정이 빈 줄 · 마침표 뒤 줄바꿈을 건넘(「Door code:\n\n12 34」 · 「Door code.\n12 34」 — 후보 걸러내기 · AI 초안 가림 둘 다, 실패 시험 먼저) /
    PC 오류 토스트는 되돌리기 토스트 위로(겹침 없음) / 폰 마지막 후보 끝낼 때 `history.back()` 으로 목록([목록, 목록] 안 남김) · 되돌리기로 다시 열 땐 상세를 쌓음 /
    결정을 기다리는 사이 뒤로 · 다른 후보로 옮기면 확인 뒤에도 자리 그대로(`createNavStamp`) / 다 넣기 이미 채워진 칸은 「건너뜀」으로 따로(「다시 시도」는 진짜 실패만, ko · ja · en) /
    목록 이름 `text-wrap: pretty` · 폴드 · 태블릿 상세 버튼 줄 sticky / 문서 49 「되돌리기는 마지막 결정 하나만」.
    확인(로컬): 폰 390 ko 마지막 빼기 → 기록 [/admin, 목록] · 빼기 직후 뒤로 → 목록 그대로 · 마지막 빼기 → 되돌리기 → [목록, 상세], 폴드 720×900 ja 버튼 줄 화면 안(아래 끝 860),
    PC 1440 오류 토스트(775~816) · 되돌리기(826~868) 안 겹침. 다 넣기 충돌 토스트는 시험으로만.

**2026-11-18 과거 답장에서 찾은 후보 — 커밋 · main 푸시 · 운영 마이그레이션 202611180005 적용(2026-11-19)** (문서 49 §9 · 47 §5-12 · 04 · 05) — 정해 둔 문구 후보(질문 묶음 10번 이상) · 건물 안내 후보 6칸(값이 섞이면 최신 순 2개 · 근거 날짜). 승인해야만 저장, 빼기 영영 + 되돌리기, 비밀번호 · 와이파이 · 문 코드는 지시문 + 서버 걸러내기 둘 다로 막음(시험). 「다시 찾기」 버튼 · 조직마다 하나 · 한 달 한도. 새 마이그레이션 `202611180005_guest_reply_candidates.sql`(표 2개 · 함수, service_role 만) — **운영 미적용**. 테스트 `guest-messages-reply-candidates-*`.

**2026-11-19 온보딩 unslop 다듬기 (모바일 마법사 + PC 폼) — 커밋 · main 푸시** (문서 04 「온보딩 unslop 다듬기 (2026-11-19)」 · 01, 시안 캔버스 NtYc9M9Z…) — 굵기 600 상한 · 보조 글 500 · 숫자 tabular · 오류는 칸 아래 빨간 한 줄(틀린 코드 메시지 하나) · 완료 「가입을 마쳤어요」(머리글 · 인사 없음, 이름은 본문, 모션 유지) · 소개 언어 항목 · 검토 언어 줄 삭제 · 전화 `formatPhoneDisplay` · 나가기 「로그아웃」 44/40px · 폴드 · 태블릿 560px 가운데 + 버튼 내용 아래 · PC 보조 버튼 · 팝오버 테두리 없음 · 「확인됨」 중복 삭제. 버그: 모바일 완료 CSS 가 PC `.obd__*` 와 이름이 겹쳐 조직 이름에 회색 상자가 새던 것 → `onboarding-wizard.css`(`obm`/`obw`), `onboarding-done.css` 삭제. 새 테스트 `onboarding-css-scope` · `onboarding-copy`.

**2026-11-19 Beds24 문의 · 예약 요청을 운영 화면에서 빼기 — 커밋 · main 푸시** (문서 15 · 07 · 47 · 43 · 엔지니어링 16 · 04 · 01) — Beds24 채널 설정을 바꿔 문의(`inquiry` · 5) · 요청(`request` · 3)이 들어오고 우리 표엔 `confirmed` 로 적힌다. 판정 한 곳 `src/lib/beds24/reservation-status.ts`(`isPendingBeds24InquiryStatus` · `isPendingBeds24Inquiry` · `excludePendingInquiries`, DB 에서 `NOT (raw_payload @> …)`)으로 청소 대상 · 청소 배정 · PC/모바일 캘린더(딥링크 새 안내 `deepLinkInquiry`) · 홈 · 건물 지도 · 피드백/할 일 예약 고르기 · 자동화 명단 경고 · 셀프 체크인 sync-stays(`apps/checkin/src/lib/pending-inquiry.ts`)에서 뺀다. 메시지함은 그대로. 마이그레이션 없음. 테스트 `beds24-pending-inquiry` · `pending-inquiry-consumers` · `apps/checkin sync-plan`.

**2026-11-18 Beds24 크레딧 「최근 호출」 목록 개선 (PC + 모바일) — 구현, 커밋 `d8d6e959` main 푸시** (문서 36 「Beds24 크레딧」 · 엔지니어링 01 · 결정 기록 01) — 30개 고정 → 고른 기간 · 50개씩 「더 보기」(커서 `called_at` + `id`), 연달아 난 같은 호출 한 줄 묶기(60초 사슬 · 실패 제외 · 펼침), 누가/어디에 줄 눌러 거르기(서버), 자동 갱신은 위에 합침(아래 줄 · 펼침 · 거르기 · 스크롤 유지). 공용 액션 `loadBeds24CreditCalls` · 훅 `beds24-credit-calls.tsx`. 새 색인 · 마이그레이션 없음. 화면 실제 확인은 아직.

**2026-11-18 자동화 관제실 전체 실시간 (PC + 모바일) — 구현, 커밋 `d8d6e959` main 푸시** (문서 36 「관제실 실시간 (2026-11-18)」 · 01) — 크레딧 칸만 실시간이던 관제실 전체(상태 줄 · 오늘 줄 · 목록 켜짐/마지막/다음 · 실행 기록 · 설정 이력)를 탭이 보일 때 15초마다 · 복귀 즉시 공용 액션 `loadAutomationLive()`(우리 DB 만, 크레딧 · Beds24 안 읽음)로 갱신. 나중 응답이 이기고 저장 뒤 서버 그림이 옛 응답을 이긴다. 설정 칸은 발송 시각이 바뀌어도 다시 만들지 않고 손대던 초안은 덮지 않음(`src/lib/automation/live-view.ts`). 테스트 `automation-live-view` · `automation-live-action`.

**2026-11-18 손님 메시지 AI 답장 도우미 (PC + 모바일) — 커밋 · main 푸시 · 운영 DB 적용 · 백필 끝(2026-11-19)** (문서 49 · 47 §5-11 · 04 · 05 · 07 · 16, 시안 캔버스 XTqsdM8s…) — 손님 메시지 아래 도우미 줄: 정해 둔 문구 추천(자동) · 「초안 만들기」(버튼, Claude Sonnet 5.5, 직원 언어 → 기존 번역으로 손님 언어) · 「확인 필요」 · 「사람 판단 필요」 · 비슷한 과거 대화 · 「틀렸어요」. 비밀번호 · 와이파이는 자리 표시로 두고 권한자에게만 서버가 채움, 남아 있으면 화면 · 서버 둘 다 보내기 막음. 가릴 값(출입 코드 + 와이파이)은 저장 · 모델 입력 · 출력 · 내보내기 모두 가림. 한 달 비용 상한(미리 잡기 → 정산). 새 마이그레이션 `202611180002_guest_reply_assist.sql`(pgvector · 표 3개 · 함수 3개, service_role 만) — **운영 적용됨**(2026-11-19 확인 — 표 · 함수 있음, 운영에서 초안 생성 기록 있음). 백필 `scripts/dev/guest-reply-pairs-backfill.ts` 운영 실행 끝(2026-11-19, 21,620줄 · 모두 벡터, 저장 시간 초과는 d7792012 로 고침). 운영에 `ANTHROPIC_API_KEY` · `VOYAGE_API_KEY` 필요(키 없으면 도우미 줄 숨김). 로컬 실제 pgvector · 5폭 × 3언어 화면 확인. 테스트 `guest-messages-ai-assist-*` · `ai-assist-redo` · `ai-assist-leave`.

**2026-11-18 Beds24 크레딧 사용 기록 + 게이지 (PC + 모바일) — 구현 · 독립 검사(로컬 DB 판정표 · 동시 호출 · 권한, 화면 폰/폴드/태블릿 × ko/ja/en) 끝 · 운영 DB 적용 2026-11-18** (문서 엔지니어링 01 「크레딧 사용 기록」 · 04 · 05 · 제품 36 「Beds24 크레딧」 · 05 · 33, 시안 캔버스 VD3ByTqm…) — Beds24 호출마다 응답 헤더(`x-request-cost` · `x-five-min-limit-remaining` · `x-five-min-limit-resets-in`)를 새 표 `beds24_credit_usage` 에 한 줄씩 남긴다(누가 · 어느 기능 · 토큰 구분 `credential_key`, 지금은 `main` 하나). 모든 Beds24 fetch 는 `beds24Fetch` / `createBeds24LedgerFetch`(`src/lib/beds24/credit-ledger.ts`, 기록은 던지지 않음)를 지난다. 화면은 **우리 DB 만** 읽는다(Beds24 를 새로 부르지 않음): PC 상단 줄 게이지(넉넉함 · 50 미만 주의 · 10 미만 또는 쉬는 중) → 요약 창 → 자동화 관제실 크레딧 칸(5분 · 1시간 · 오늘 · 7일, 5분 창 막대 12개, 누가 · 어디에 · 최근 호출), 모바일 판매 캘린더는 주의 · 쉬는 중일 때만 한 줄 → 시트, 모바일 자동화에도 칸. 볼 수 있는 사람 = `ops_admin.access`. 한도 200 은 헤더로 오지 않아 고정값, 「Foldy 밖」은 남은 값 차이로 추정(0이면 숨김), 기록은 배포 뒤부터 · 30일 보관(pg_cron). 마이그레이션 `202611180003_beds24_credit_usage.sql` — **코드보다 먼저 운영 적용 필요**(대시보드 SQL Editor). **점검 수정(2026-11-18):** 갱신이 이어서 3번 실패하면 게이지 · 요약 창 · 모바일이 「확인 못 함」으로 내려감(낡은 값을 「가득 참」으로 짐작하지 않음) · 자동화 관제실 크레딧 칸과 모바일 자동화 칸이 새로고침 없이 10초마다 조용히 갱신(7일은 60초, 우리 DB 만 읽음 · 나중에 보낸 요청만 반영) · 창 집계를 1,000줄씩 끝까지 읽기(상한 5만 줄, 갈라진 창 키 합치기) · 빈 헤더는 「없음」 · 요약 창은 Tab 으로 벗어나면 닫힘. 마이그레이션 `202611180004_beds24_credit_usage_fixes.sql`(읽기 정책에 `admin_web.access` 추가 · 남은 크레딧 판정을 「같은 5분 창인가」 한 곳으로 · 창 집계 전체 순서) — **운영 적용 2026-11-18**(읽기 전용 조회로 정책 · 함수 · 권한 확인). 로컬 DB 상황표 88개 + 독립 재검사 3회 통과. 남는 한계는 엔지니어링 01 「남는 한계」.

**2026-11-18 예약 캘린더 unslop 다듬기 · 버그 4개 (PC + 인쇄 + 모바일) — 커밋 · main 푸시** (문서 15 「unslop 다듬기 · 버그 4개 (2026-11-18)」 · 05 · 01, 시안 캔버스 Dy3mRoHd…) — 굵기 600 상한 · 숫자 tabular · 한 문장 문구 마침표 정리 · 달 이름 → `AdminMonthPicker` · 「패널 닫기」 버튼 삭제 · 인쇄는 Excel+PDF 예외. 버그: 예약번호 채널 번호 먼저(`getCalendarReservationNumbers`, Beds24 번호는 회색 보조) · 모바일 막대 글자가 가로 스크롤로 잘리던 것(스크롤 시 rAF 로 `padding-left`, 24px 미만은 `data-squeezed`) · 폰 맨 아래 안내 줄바꿈(`text-wrap: balance` · `keep-all`) · 1동 1실 건물 이름 두 번 표시(`calendar-row-labels.ts`). 테스트 `calendar-unslop.test.ts` 11개.

**2026-11-18 판매 캘린더 차단 · 해제 구간 상한 안내 (PC + 모바일) — 구현, 커밋 `86722d62` main 푸시** (문서 33) — 한 번에 60구간을 넘으면 서버가 `no_cells`(「고른 칸이 없습니다」)를 돌려주던 것을 새 오류 `too_many_ranges` 로 바꿔 「한 번에 {max}구간까지」로 알린다. 상한 60 은 그대로, `src/lib/ops-block-limits.ts` 한 곳에서 정의(서버 · PC 패널 · 모바일 시트 · 되돌리기 쪼개기 공용). 화면은 누르기 전에 안내하고 차단 버튼을 막는다(해제는 막혀 있는 칸의 구간 수 기준). 안내는 맨 위(PC 탭 아래 · 모바일 머리 아래)에 제목 + 본문 + 「구간」 설명 한 줄로, 몇 구간을 빼야 하는지(`{over}`)와 버튼 위 한 줄 이유를 포함. 문구 `bkLimitTitle` · `bkLimitBody` · `bkLimitHint` · `bkLimitFoot` · `bkReleaseLimitTitle` · `bkReleaseLimitBody` · `errBkTooManyRanges`(ko · ja · en). 테스트 `ops-block-limits.test.ts`.

**2026-11-18 손님 메시지 검색 — 2글자 검색어는 메시지 내용을 최근 90일만 (PC + 모바일) — 구현, 커밋 `e8c47c05` main 푸시** (문서 47 §5-10, 마이그레이션 변경 없음) — 운영 측정: 3글자 이상 0.1~1초, 2글자(「ab」 · 「鍵」)는 trigram 색인을 못 써 메시지 12만 줄을 다 읽어 약 2초(처음 12초), 90일로 자르면 0.8초. 그래서 공백 뺀 글자가 2글자일 때만 DB 함수 `p_body_since` = `searchInbox` 의 now − 90일(`bodySinceFor` · `SHORT_QUERY_BODY_DAYS`, `inbox-search.ts`), 이름 · 예약번호 · 건물 · 전화 · 이메일은 전체 기간 그대로. 결과 `bodyRecentOnly` → 상태 줄에 「2글자는 최근 90일 메시지에서 찾아요 · 더 길게 치면 전체 기간」(ko · ja · en, 자기 줄 · 줄바꿈). 테스트 `guest-message-search.test.ts`.

**2026-11-17 손님 메시지 검색 — 대화 전체에서 이름 · 예약번호 · 건물 · 전화 · 이메일 · 메시지 내용 (PC + 모바일) — 커밋 e371161d main · 운영 DB 적용 완료(2026-11-18, 색인 concurrently)** (문서 47 §5-10 · 04 · 05) — 목록 위 검색 칸(모바일 필터 줄 위 · 폰 · 폴드 · 태블릿 칸, PC 목록 위). 서버가 그 조직 대화 전체(목록 창 500 · 200 밖 포함)에서 찾아 최신순 50개, 줄마다 「맞은 곳」 · 내용으로 맞으면 그 메시지 앞뒤. 전화 · 이메일은 값 없이 맞았다는 것만. 코드를 볼 수 없는 사람은 메시지(손님 말 · 우리 답장)를 코드 가린 글로 맞춰 코드 숫자로 찾을 수 없다(미리보기도 가림). 함수 실행은 service_role 만. 2글자부터 · 300ms · 늦은 답 버림 · 주소 `?q=` · 실시간은 같은 검색어로 다시 찾기. 새 마이그레이션 `202611180001_guest_message_search.sql`(pg_trgm · 메시지 내용 GIN trigram 부분 색인 · security invoker 함수 `guest_conversation_search`, 실행 service_role 만) — 운영 적용 2026-11-18(색인은 `create index concurrently` 로 먼저). 로컬 12만 줄에서 3글자 이상 7~10ms · 2글자 약 50ms · 흔한 말 약 100ms. 테스트 `guest-message-search.test.ts`.

**2026-11-17 손님 메시지 응답 목표 시간 없앰 → 「손님이 기다린 시간」만 (PC + 모바일) — 구현 · 검사 중, 커밋 `c5623c93` main 푸시** (문서 47 §6-1 · D5) — 설정 탭 응답 목표 칸 · 「밤에는 세지 않기」 · 「목표 N」 문구 · 「목표 넘음 N」 머리 숫자 · 굵게 단계 삭제, 목록 · 대화 머리는 `N분째 대기` · `1시간 20분째 대기` · `N일 넘게 대기`(1시간부터 빨강 `#c4364b` 하나). `response-target.ts` → `waiting.ts`. DB · 마이그레이션 · `guest_message_save_settings` 는 그대로(앱이 안 부름, 설정 저장은 두 칸 upsert)

**2026-11-18 게스트 피드백 목록 · 상세 · 외부 리뷰 unslop 다듬기 (PC + 모바일) — 구현, 커밋 `13b1fe9b` main 푸시** (문서 25 「목록 · 상세 · 외부 리뷰 unslop 다듬기」, 시안 캔버스 KYMVMYtG…) — 굵기 600 상한 · 상태 글자 먹색 + 6px 점 · 보라 값 `--primary-ink` · `--primary-tint` · `--primary-ring` · `--primary-hover` 토큰(globals.css) · 삭제 확인 문구 회색(삭제 버튼만 빨강) · PC 빈 상태 보라 타일 뺌 · 모바일 줄 차례 등장 → 한 번 200ms · 짧은 한 문장 끝 마침표 정리(두 문장 이어 붙이는 삭제 안내는 유지). 리뷰 목록 줄에 채널 예약번호(`reviewReservationNo()` — 채널 번호만, 내부 번호 · Beds24 번호 안 보임, 폰 600px 미만 숨김). 버그: 폰 필터 「전체 플랫폼」 잘림 → 짧은 라벨 `wDdAllPlatformsShort`. 쓰지 않던 예전 CSS 규칙 약 500개 삭제(complaints.css 3111→682줄 · complaints-console.css 1116→544줄, 독립 검사로 쓰이는 규칙 없음 확인). Excel/PDF 가 관리 권한일 때만 보이는 것은 의도(손님 이름 · 예약번호 포함) — 그대로. 새 테스트 `complaints-unslop`.

**2026-11-17 자동화 관제실 unslop 다듬기 (PC + 모바일) — 구현, 커밋 `25a2dbe2` main 푸시** (문서 36 「9순위 unslop 다듬기」, 시안 캔버스 4RJPBgzf…) — 굵기 600 상한 · 상태 6px 점 + 글자 · 켜짐 회색 · 「지금」 깜빡임 멈춤 · PC 누름 영역 40px · 짧은 문구 마침표 정리 · 「구글 시트 · Notion 예정」 안내 삭제. PC 기본 `confirm()` 2곳 → 앱 확인창 `AtwConfirm`(켜기 확인도 합침 — 초점 진입 · 복귀 · aria-labelledby). 받는 곳 판정 한 곳(`src/lib/automation/enable-guard.ts` — 연결된 채널 + 언어 1개 이상): 0곳이면 켜기 막기(화면 + 서버), 켜진 자동화를 0곳으로 저장도 막기, 「곧 나감」 경고 · 「N곳」 문구 · 지금 보내기도 같은 수. 버그: 당일예약 미리보기 내부 번호 → 채널 예약번호(`resolveReservationNumber()` 하나로 — 캘린더 · 자동화 · 청소 명단 「데이터 문제」 줄), 연결 안 된 채널 받는 곳이 보이고 지울 수 있음, 문서 36 `kind` 칸 설명 정정. 새 테스트 `automation-unslop` · `automation-enable-actions`.

**2026-11-17 셀프 체크인 관리(PC) unslop 다듬기 + 공용 날짜 달력 방향 — 구현 · main 푸시** (문서 44 · 46 · 05 · 엔지니어링 16, 시안 캔버스 GZXyYNyd…) — 굵기 600 상한 · 상태 6px 점 + 글자(빨간 숫자는 요약 「확인 필요」만) · 누름 영역 44/40 · 저장 줄 흰 바탕 + 0.5px 구분선 · 뼈대 shimmer 멈춤 · 짧은 문구 마침표 정리(체크인 문구 111곳). 직원 호출 점 맥박 멈춤(모바일 알림도), 「직원 통화」 설정 따로 묶음 + 「바로 저장돼요」, 한 번도 연결 안 된 기기 회색 「아직 연결 안 됨」(목록 마지막 접속 「—」 · 요약에 수), 오늘 목록 시각/경로 두 줄 · 명부 한 줄. 버그: 성별 원래 값 「male」 → 번역, 설정 「저장하는 중」, 저장 실패 시 첫 오류 칸으로 스크롤 · 포커스(본문 아래 여백), 확인 필요 손님이 2번째 이상이면 그 탭 먼저 + 빨간 점(확인 끝나면 사라짐). 공용: 관리자 날짜 · 월 달력이 자리를 재서 펼칠 방향을 정함(`popover-align.ts`) — 체크인 날짜 달력이 사이드바를 덮던 문제. 새 테스트 `checkin-unslop` · `popover-align`.

**2026-11-17 채용 지원서(PC) unslop 다듬기 — 구현, 커밋 대기** (문서 30 「2026-11-17 unslop 다듬기」, 시안 캔버스 HZt6kNR5…) — 굵기 600 상한 · 상태와 「새 지원」 6px 점 + 글자 · 「실시간」 맥박 멈춤 · 탭 숫자 회색 · 빈 목록 부제 지움 · 패널 아이콘 버튼 44px · 구분선 0.5px. 버그: 검색어를 주소 `?q=` 에 남김(`replaceState(null, …)` — 새로고침 · 실시간 갱신 뒤에도 유지, `recruitSearchWithQuery`), 패널 닫기 · 삭제 뒤 주소는 지금 주소에서 `application` 만 뺌(`recruitCloseHref` · `RecruitCloseLink`), 「필터 전체 해제」가 검색어도 비움, 「다음 단계」 버튼은 터치 기기 · 키보드 포커스에서 항상 보임, 빈 목록 내보내기 버튼 간격. 위쪽 공용 검색 자리표시자는 예약 검색이라 맞음(오탐). 쓰지 않던 예전 `.rc*` CSS 약 520줄 삭제. 남은 일: en 날짜 피커 「All periods」 고정폭 글꼴은 공용 `admin-console.css` `.datepick .v` 탓 — 손대지 않음.

**2026-11-17 손님 메시지 실시간 문서 바로잡기** — `202611160001`(private 신호) 은 운영에 이미 적용돼 있었다(트리거 `guest_*_live_*` · `realtime.messages` 받기 정책 `guest_messages_live_viewers_receive` 있음, 네 표는 publication 에서 빠짐 — 2026-11-17 운영 DB 조회). 47 · 04 · 05 · 01 · 19 의 「아직 적용 전 · 배포 대기」를 고침. 실시간 = 대화 목록 · 열린 대화 · 보내기 상태, 탭 숫자 · 자동 안내 · 정해 둔 문구 · 설정 탭은 실시간 아님(47 §5-9).

**2026-11-17 손님 메시지함 정렬 = 마지막 메시지 최신 순 · 처음 화면 = 전체 (PC + 모바일) — 커밋 c7a56762 · 푸시 · 배포 READY** (문서 47 §6-1) — `compareInboxRows` 를 `lastMessageAt` 내림차순(없으면 맨 아래 · 같으면 id)으로, 열린 대화 창 쿼리도 `last_message_at` 내림차순. 실시간 합치기도 같은 비교라 새 메시지 오면 맨 위로. 기본 상태 필터 awaiting → all(주소 `status` 생략 = 전체). 시험 `guest-messages-inbox` · `-live`.

**2026-11-16 청소 배정 · 현황판 · 청소 기록 unslop 다듬기 (PC + 모바일) — 구현, 커밋 대기** (문서 07 · 16 · 37 · 45, 시안 캔버스 HAJx6BYJ…) — 굵기 600 상한 · 상태 6px 점 + 글자 · 누름 영역 44px. 배정(PC): 줄 「제안 X 넣기」 · 「받아 주기 · 돌려보내기」 글자 버튼, 태그 회색 점(경고만 색), 요약 24/600 · 미배정만 빨강, 방 줄 부제 한 줄 말줄임. 현황판(모바일): 손이 필요한 방 투명 + 점 · 「넣기」 옅은 보라 · 필터 한 줄 가로 스크롤 · 늦음 「시작 예정 N시간 M분 지남」(`src/lib/cleaning-board-late.ts`, 시간 덩어리 안 꺾임). 기록: 소요 형식 하나(`src/lib/cleaning-record-duration.ts` — ko 「1시간 10분」 · ja 「1時間10分」 · en 「1h 10m」), 취소 · 처리 끝은 「–」 · 합계 제외(PC · 모바일 · 내보내기 같은 함수), PC 기본 기간 이번 달 1일 – 오늘(`src/lib/cleaning-history-range.ts`), 상세 패널 점 + 글자 · 소요 상자 뺌(오늘 현황 패널도 같이 바뀜), 모바일 기록 한 열 · 둘째 줄 「종류 · 직원」. 새 테스트 3개.

**2026-11-16 수리 · 분실물 · 리넨 반품 unslop 다듬기 (PC + 모바일) — 구현, 커밋 대기** (문서 08 · 09 · 19 · 16 · 05, 시안 캔버스 RJKNQ1Bd…) — 굵기 600 상한 · 보조 정보 400~500 · 상태 6px 점 + 글자 · 누름 영역 44px. 수리: PC 목록 「번호」 열 · 이니셜 원 뺌, 연동 예약 판정 한 곳(`linkedOf`), 모바일 상세 사진 96px 가로 줄(`maintenance-photo-strip.tsx`), PC 안내 「처리는 보통 현장에서 · 예외만 여기서」. 분실물: 자동 폐기 「D-14 · 11월 30일」(`lostDueLine`), 모바일 상세 연장 사유 줄. 리넨: 「품목별 수량」 · 「모든 등록자」 · 모바일 목록 「첫 품목 외 N종」(`src/lib/linen-summary.ts`). 공용: 위치 줄 판정 `src/lib/place-label.ts`(방 = 건물이면 한 번만, 「-」 · 빈칸이면 「건물 전체」), 모바일 요청 목록 필터 「내 요청」 통일(`filterScopeMine` 삭제), 「전체」 목록 행 키 `종류:id`, PC 날짜 범위 피커 라벨 굵기 500(모든 화면). 수리 상세 제목 22/600 은 `.mdw:not(.odw)` 로 좁혀 발주 상세는 그대로. 모바일 목록 휴지통은 상세에 삭제가 없어 유지. 리넨 영어 사진 장수 단수형(「1 photo」, `linenPhotoCount`) · 태블릿 칸 모드 고른 줄 보라 테두리 → 옅은 바탕(원래부터 있던 2가지). 새 테스트 `place-label` · `lost-found-due-line` · `linen-summary`.

**2026-11-16 주문 · 비품 unslop 다듬기 (PC + 모바일) — 구현, 커밋 대기** (문서 10 「unslop 다듬기」) — 굵기 600 상한 · 처리 중 둘째 줄 「품목 n개 · …」(`queueItemLine`) · 나이 「n일 전」 통일 · 캘린더 칩 품목만 · 전체 기록 상태 점 · 모바일 처리 중 상태 점 · 사진 없는 품목 빈 칸 없앰. 줄 휴지통은 상세에 삭제가 없어 유지.

**2026-11-16 할 일 unslop 다듬기 (모바일 + PC) — 구현, 커밋 대기** (문서 18 · 28 · 09) — 굵기 600 상한 · 상단 탭 띠 끝 흐림 + 고른 탭 보이게 + 태블릿 폭 · 드래그 손잡이 · 섹션 아이콘 연하게(누름 영역 44px) · 새 할 일 버튼 그림자 중립 · 영어 호실 「201」 · 프로젝트 요약에서 사진 문구 뺌 · 마감 칩 「11월 21일」 · 프로젝트 맨 아래 탭바에 안 가리게 · 「업데이트」 · PC 업데이트 시각 모바일과 동일 · 「공유하기」 통일 · 진행 고리 기준 모바일 = PC(공용 함수 + 테스트) · 목록 비었을 때 문구 마침표 제거.

**2026-11-16 손님 메시지 실시간 신호 보안 — private broadcast (사용자 선택 B)** (문서 47 §5-9 · 05 · 04 · 16 · 01) — 예전 `postgres_changes` 신호에 행 전체(본문 · 사진 · 손님 이름 · 채워진 출입 코드)가 실려 Q10 가리기를 비켜 갔다. 이제 네 표를 publication 에서 빼고, 트리거가 **id 칸만** 든 신호를 조직 private 토픽 `guest-messages:<조직 id>` 로 보낸다(받기 = 그 조직 `guest_messages.view` 만, 보내기 정책 없음). 브라우저는 신호의 칸으로 예전 필터와 같게 거른다. 마이그레이션 `202611160001_guest_messages_realtime_private.sql` · `src/lib/live-sources.ts` · `src/lib/live-private-topic.ts` · `src/components/shared/live-refresh.tsx`, 시험 `guest-messages-live-private.test.ts`. 확인은 **로컬 임시 Postgres 만**(실제 Realtime 서버 없음). **다음 순서**: ① 운영에 `202611160001` 을 Dashboard SQL editor 로 적용(사용자 허락 뒤) → ② **바로** 앱 배포(앱을 먼저 내면 구독이 거절됨, 마이그레이션만 먼저면 옛 화면 실시간만 멈춤) → ③ PC · 폰 같은 대화로 실제 신호 받기 확인. 남은 것: REST select GRANT 줄이기(따로 결정) · Realtime 「Allow public access」 끌지(사용자 결정). 커밋 `94f9b3aa` main 푸시.

**2026-11-16 손님 메시지 운영 점검 결과 (읽기만 확인)** (문서 47 §5-8 · §5-9 · §10) — ① 실시간 배포 `06117a40` 은 운영에서 READY(Vercel `dpl_4P9224tksGC27VxBTnwPVNmHJaiH`). ② 사진 사본 따라잡기 끝: 대기 0 · 완료 442 · 실패 13,641. 실패 13,640건은 손님이 올린 사진(`/im/pictures-signed/`)이고 Airbnb 서명 주소가 1시간(`X-Amz-Expires=3600`, 81건은 86400)이면 죽는다. 따라잡기를 돌린 11-13 에 13,624건은 이미 죽어 있어 되살릴 수 없다(서명 죽은 완료 263건은 서명 없이 열렸음). 11-14 부터 새 손님 사진 116건은 웹훅 직후 바로 받아 100% 성공. 알려 둔 작은 점: 죽은 서명 사진도 5번 재시도 뒤 실패 처리됐다(지금은 영향 없음). Vercel 런타임 로그는 1시간만 남아 사진별 이유 코드는 못 봤고, 원인은 DB 의 만료 시각으로 가렸다. ③ 한 번만 돌리던 pg_cron 잡 `guest-messages-media-backfill-once` · `guest-messages-backfill-once` 는 사용자가 2026-11-16 에 `cron.unschedule` 로 지웠다. 남은 잡: `guest-messages-auto` · `guest-messages-outbox` · `guest-messages-reconcile`. ④ `26bbf50e`(CRON_SECRET 분리) 뒤에도 손님 메시지 정기 실행은 CRON_SECRET 또는 DB 토큰(`guest_messages_cron_token_ok`)으로 인증하며 이 커밋이 건드리지 않았다 — 최근 48시간 pg_net 응답 전부 200. ⑤ 수신 정상: 11-14 407 · 11-15 448 · 11-16 307건(진행 중) 저장, 최근 메시지는 보낸 뒤 약 17초에 저장. **남은 것(나중)**: 실시간을 PC · 폰 같은 대화로 실기기 확인(사용자), 실시간 신호 내용 보안 후속(2026-11-16 **구현 끝 · 운영 적용 · 배포 대기** — 아래 줄, 남은 것 = REST select GRANT 줄이기), 실제 OTA 예약으로 발송 시험, 보관 기준 2027-02-12, 손님 카드 결정, Beds24 웹훅 비밀값 운영 설정 확인, 배지 실시간. 문서만 바꿈, 커밋 안 함.

**2026-11-16 게스트 피드백 등록 화면 unslop 다듬기 (모바일 + PC)** (문서 25 「등록 화면 unslop 다듬기」) — 제목 필수 별표 · 제목 오류는 칸 아래(aria-invalid · describedby · 160ms 페이드) · 「등록 중…」 · 검색칸 터치 자동 포커스 끔 · 뒤로 단추 이름 · 사진 빼기 누름 영역 44 · 투숙 중 알약 보라 · 아바타 단색 · PC 「기타」 번역 · 별점 읽기 이름 · 굵기 600 · 끝 마침표 정리. 새 색 · 글꼴 없음. 커밋 `7471f711` main 푸시.

**2026-11-16 모바일 제안함 unslop 다듬기 — 시안 승인, 구현** (문서 22 「unslop 다듬기」) — 쓰기 · 수정을 화이트 `.sgw` 로 · 오류는 칸 아래(aria-describedby · 첫 오류 칸 포커스) · 「보내는 중…」 · 받는 사람 시트를 공용 `BottomSheet` 로 · 굵기 600 · 댓글 버튼 44 · 짧은 문구 마침표 제거. 테스트 `suggestion-compose-errors`. 커밋 안 함.

**2026-11-13 PC 근태 콘솔 다듬기 — 시안 승인, 구현** (문서 24 「PC 근태 콘솔 다듬기」 · 05) — 「검토 큐」→「검토 목록」 · 급여 검토 탭 숫자 뺌 · 검토 사유 공용 `reviewReason` · 인증 방식 · 역할 이름 · 날짜 통일 · 연차 아바타 · 급여 문장 검토/정정 대기 분리 · 「시급만 보기」 평평한 스위치 · 마침표 정리 · 미사용 CSS 61묶음 삭제. 커밋 안 함.

**2026-11-13 손님 메시지 완전 실시간** (문서 47 §5-9 · 16 「실시간 갱신 — 공용」 · 05, 사용자: 「새로고침으로 화면이 바뀌면 안 돼」) — PC 대화 · 자동 안내 탭 · 모바일 목록 · 대화 · 태블릿 칸이 `router.refresh()` 없이 그 자리에서 바뀐다. 공용 `useLiveChanges`(신호의 id 만 → 그 항목만 서버 액션으로 다시 읽어 합치기), 「새 메시지」 알약(위로 올려 읽는 중일 때). 마이그레이션 `202611130008_guest_messages_realtime.sql` — **운영 적용 완료(2026-11-14, 네 표 publication 확인)**. 로컬 실시간 흉내 서버로 계정 3개 e2e 14개 통과(새 메시지 ~1초 · 알바 0건 · 다시 불러오기 0번).

**2026-11-13 손님 메시지 대화의 답장 「고치기」 · 「보내기 취소」 없앰** (문서 47 §5-2 · §5-6 · §10, 사용자: 헷갈림) — PC · 모바일 공용 대화 줄에서 두 단추와 안내 글 삭제, 「다시 보내기」(모름 확인 창 · 거절 안내)만 남김. 서버 액션 `editGuestOutbox` · `cancelGuestOutbox` 삭제, 사전 키 7개 · CSS 정리. DB 바뀜 없음. 커밋 `d863ada3` main 푸시.

**2026-11-13 모바일 가동률 · 매출 다듬기 — 시안 승인, 구현** (문서 34 「모바일 가동률 · 매출 다듬기」) — 가동률 정수 · 채널 합 100%(`wholeShares`) · 「전년 기록 없음」 · ADR/RevPAR 풀이 · 「직접 · 수기」 · 600 굵기 · 건물 이름 한 줄 · 「신규」 회색 · 「60% 아래 N실」 판정도 `isLowOccupancy` 로 통일.

**2026-11-13 API 비밀값 점검 (보안)** (07 「API 라우트별 비밀값」 · 01) — Beds24 웹훅이 `BEDS24_WEBHOOK_SECRET` 미설정 시 통과하던 것(fail-open)을 503 으로 닫음(헤더 · Bearer · `?secret=` 호환 유지). 크론 · 작업 라우트(tick · reconcile · reviews-sync + health + relink · rates-sync · price-jobs/worker · recruit full)는 웹훅 비밀값을 더 받지 않고 `CRON_SECRET` Bearer · Vault 토큰만, GitHub Actions 5개 워크플로도 `CRON_SECRET` Bearer 로(비면 실패). dev 라우트 비교 상수 시간. **배포 전 GitHub 저장소 시크릿 `CRON_SECRET` 추가 필요, 배포 직후 워크플로 5개 수동 실행.** 커밋 `26bbf50e` main 푸시.

**2026-11-13 PC 가동률 · 매출 · 매출 비교 다듬기 — 시안 승인, 구현** (문서 34 · 05 · 디자인 05) — 빨강 = 60% 미만 하나 · 가동률 정수 · KPI 위계 · 채널 합 100%(`wholeShares`) · 비교 B 기록 없음 표기. 커밋 안 함.

**2026-11-13 손님 메시지 손님 사진(서명 주소) 사본 고침** (문서 47 §5-8) — 손님이 올린 Airbnb 사진 `/im/pictures-signed/`(6,880줄)은 서명 없이 403 이라 지금까지 사본이 전부 실패 → 10분~24시간 재시도로 따라잡기 잡을 낭비했다. 이제 본문 href 의 서명 쿼리를 그대로 두고 `im_w` 만 바꿔 서명이 살아 있는 동안(1시간) 받는다. 서명 href 가 안 되거나 서명이 이미 죽었으면 서명 없는 `정본?im_w=1200` 으로 한 번 더(운영 실측: 죽은 서명 사진도 이미지 서버에 남은 것은 열림 — 11/9~11/13 33건), 서명이 죽은 뒤(또는 죽는 때를 모를 때) 그것도 403 이면 바로 `failed` — 살아 있는 동안의 403 · 모르는 쿼리 키(`not_allowed_query`, 키 이름만 로그)는 다시 해 본다. 화면: 서명이 살아 있으면 서명 주소, 죽었고 사본이 없으면 「사진은 Airbnb 에서 볼 수 있어요」(ko · ja · en). 과거 손님 사진은 일부(이미지 서버에 남은 것)만 가져오고 나머지는 안내 문구. DB 바뀜 없음. 커밋 `7c8e4bc9` main 푸시.

**2026-11-13 손님 메시지 사진 · 링크 보이기 + Foldy 사본** (문서 47 §5-8 · 04 · 05 · 07) — Airbnb 사진 앵커(서명 주소)를 말풍선 사진으로(사본 → Airbnb `?im_w=1200` → 「불러올 수 없어요」), Booking 링크는 링크로, 꺾쇠 글(`<Baby Friendly House>`)은 그대로. 목록 · 고른 말은 「사진」, 번역은 글 조각만. 사본: 비공개 버킷 `guest-message-media` · `guest_messages.media_*` · 트리거(마이그레이션 `202611130007` **운영 적용 2026-11-13**), 웹훅 · 보정 조회 · 가져오기 뒤 조금씩 + 따라잡기 라우트 `/api/guest-messages/media-backfill`(임시 pg_cron SQL 은 07, 아직 안 돌림). Airbnb 는 정해진 `im_w` 폭만 연다(1600 · 720 거절 확인). 커밋 · 푸시 2026-11-13.

**2026-11-13 모바일 근태 다듬기 — 시안 승인** (문서 24 「모바일 근태 다듬기」 · 16 · 디자인 05) — 첫 화면 제목 600 · 날짜만 · 출근 전 링 한 줄 · GPS+QR 줄 제거 · 바로가기 문구 · 연차 첫 설정 보라 달력 타일 · 입력 상자 제거 · 교통비 「추가」 알약 · 합계 600 · 빈 제출 회색. 커밋 안 함.
**2026-11-13 모바일 근태 다듬기 2차** (문서 24) — 하위 화면 제목 600 · en 문장형 17개 · 「GPS + QR」→「위치 확인 + QR」 · ko/ja 짧은 문구 마침표 제거(표시만). 커밋 안 함.

**2026-11-13 PC 대시보드 홈 다듬기 — 시안 승인 13가지** (문서 05 · 디자인 05) — 제목 오늘 날짜 · 숫자 줄 문구 · 매출 눈금 `niceMax` · 최근 6개월 막대 하나 · 「지금 처리할 일」 · 오늘 할 일 왼쪽 · 요청 날짜 · 진행 중 청소 유형 번역 버그 · 모션 정리(CSS). 테스트 `chart-scale` · `dashboard-format`. 커밋 안 함.

**2026-11-13 모바일 홈 다듬기 — 시안 승인** (문서 16 「홈 다듬기」 · 디자인 05) — 큰 제목 오늘 날짜(인사말 제거) · GPS+QR 제거 · 굵기 600 · 체크인/체크아웃 문구 · 진행 중 빈 상태 한 줄 · 빠른 실행 홈 전용 라벨 + Package 아이콘 · 오늘 기록 두 줄 + 아이콘 · 비품 주문 장소 꼬리 「-」 버그 · 공지 「·」 · 태블릿 2칸. 테스트 `home-mobile`. 커밋 안 함.

**2026-11-13 PC 번역 언어 선택을 공용 `AdmDropdown` 으로 + 드롭다운 키보드 · Esc 보강** (문서 05 · 47) — 시스템 팝업 `<select>` → `AdmDropdown`(위로 열림), 폰은 네이티브 유지. `AdmDropdown` 에 `placement`, ↑↓ Home End Enter · Tab · Esc(바깥 패널 Esc 와 겹치지 않음) · 닫은 뒤 버튼 초점 복귀 · 키보드로 열면 애니메이션 없음. 커밋 안 함.

**2026-11-13 손님 메시지 운영 마이그레이션 `202611130001`~`0005` 적용** (사용자 SQL Editor, 하나씩 적용 뒤 표 · 함수 · RLS 11개 확인. 배포 뒤 `202611130006` 정기 실행도 적용 — 잡 3개 · Vault 2개 확인, 첫 보정 조회 319건 읽음 · 웹훅으로 대화 127 · 메시지 570 들어옴. 처음 묶음이 「안 읽은 손님 메시지」만이라 OTA 에서 한 우리 답장이 빠져 「답장 기다림」 94개 → 과거 메시지 전체 가져오기. 운영 CRON_SECRET 은 Sensitive 라 가져오기 라우트도 pg_cron Vault 토큰을 받게 함) 

**2026-11-13 손님 메시지 2~6단계 구현 — 커밋 fd7c9eae(푸시 전) · 결정 확정 · 정기 실행 준비** (문서 47 §5-4~§5-7 · §10 · §12 · 04 · 05 · 07 · 16 · 28 · 결정 로그 2026-11-13) — PC `/admin/messages` · 모바일 `/mobile/messages`(폰 · 폴드 · 태블릿) 메시지함 · 답장 · 내부 메모 · 처리 끝 · 나중에(2단계), 과거 메시지 999일 이어 받기, 번역 · 정해 둔 문구 · 건물 손님용 정보(3 · 4단계), 자동 안내 규칙 · 보낼 예정 목록(5단계), 메시지 → 수리 · 분실물 · 할 일 · 게스트 피드백 한 번에 + 대화 링크 + 「해결됐어요」 초안(보내지 않음, 6단계). 열린 결정 Q1 · Q2 · Q4 · Q5 · Q7 · Q9~Q12 는 사용자가 추천안대로 확정(2026-11-12). PC 할 일 링크는 `/admin/tasks?task=<id>`(새 딥 링크). 정기 실행은 Supabase pg_cron 마이그레이션 `202611130006`(보정 조회 15분 · 발송 5분 · 자동 안내 5분 — Vercel 요금제 미확인이라 vercel.json 아님). **남은 것(모두 사용자 허락 뒤)**: 푸시, 운영 마이그레이션 `202611130001` → `0005`(코드보다 먼저) → 배포 → `0006`, 과거 가져오기(재기 모드 먼저 · 실제는 밤에), 실제 OTA 예약 시험 뒤 발송 켜기(`GUEST_MESSAGES_SEND_ENABLED` 기본 꺼짐), 보관 기준 2027-02-12 까지. 로컬 Postgres 로 RLS · 트리거 · 함수 · pg_cron 마이그레이션(흉내 스키마)과 화면(PC 1280/1440 · 폰/폴드/태블릿 × ko/ja/en)을 확인했다.

**2026-11-12 예약 캘린더 점검 — 서버 · DB · 모바일 · PC** (문서 15 「예약 캘린더 점검 수정」 · 05-rls · 04 · 결정 로그 2026-11-12) — 내부 메모는 바뀐 칸만 · 내가 본 버전(`updated_at`)일 때만 저장(충돌이면 최신 값 + 「내 내용 다시 넣기」, 닫을 때 저장, 실패는 「저장 안 됨」), 메모 쓰기 = `admin_web.access`(마이그레이션 `202611120001`, **운영 미적용**), 건물 정보도 버전 확인 저장 · 지운 코드 유지 · 표 없을 때만 기본값, 차단 읽기 실패 경고, 차단 방 해석기 · 빈 방 정의 · 예약 번호 표시 하나로, PC 월간 겹치는 예약 레인, PC 패널 포커스 가두기, 모바일 딥링크 달 · 건물 다시 보내기 · 못 여는 이유 알림, 복사 실패 알림, 도쿄 자정 넘김. 커밋 안 함.

**2026-11-12 설정 화면 다듬기 — PC** (문서 05 「설정 — 다듬기」) — 세 탭 제목 「설정」 · 탭 「조직 설정 · 개발자」 한 줄, 패널 저장은 오른쪽 보통 너비. 급여: 「매월 [10] 일」 + 저장 확인 「✓ 저장됨」, 「결재 순서」 1 · 전무 → 2 · 사장, 오른쪽 다음 지급일 크게 + 「N일 뒤」(도쿄 오늘 기준, 지난달분이 아직 안 나갔으면 그것부터) + 그다음 11줄(옮긴 날은 회색 이유), 결재 칸이 연차 서류 A4 종이로 그려지던 `.jp` 충돌 고침(`.stwp-jp`). 출퇴근 현장: 「현장 N곳 · QR 없음 N」, 프린터 아이콘, 인쇄 이름은 다를 때만, QR 없으면 회색 한 줄 + 「QR 만들기」, 좌표 한 줄 접기 + 「좌표 고치기」, 반경 「50 · 100 · 150 · 200 · 직접」. 조직: 네모 아바타 · 「지금 보고 있는 조직」 · 휴지통 아이콘 · 주소 이름 복사 · 「사용자 관리로」. 서버 액션 · 권한 그대로. 남김: ja/en 화면 · 조직 탭(개발자 전용) 직접 확인 못 함.

**2026-11-11 사용자 관리 점검 — 서버 · DB · 모바일 · PC** (결정 로그 2026-11-11 · 문서 05 · 04 · 01 · 04-organization-invitations · 17 · 27) — 동료의 민감한 프로필 칸(생일 · 성별 · 국적) 직접 읽기 막음(`id · name · phone_number` 만, 나머지는 `read_profile()`), 본인 프로필 직접 수정은 화면 설정 칸만(입사일로 연차 늘리기 막음), 초대 코드 브라우저 직접 쓰기 막음(사무 관리자 오너 코드 · 사용 횟수 · 만료를 가입 함수가 DB 에서 확인), 마지막 오너 삭제 · 정지 · 강등 막음(트리거), 멤버 변경 · 삭제를 DB 함수 한 트랜잭션으로(`apply_membership_change` · `delete_membership_atomic`), 화면 게이트를 지금 조직 기준으로, 읽기 실패 시 권한 없음으로, 언어 저장 · 초대 만들기 실패 시 되돌림, 역할 바꾸는 사이 다른 사람이 먼저 바꿨으면 알림, 초대 만료는 도쿄 23:59:59. 마이그레이션 `202611110003_user_management_hardening.sql` — **운영 적용은 코드 배포 바로 뒤에**(새 코드가 새 함수를 씀). 테스트 2633 · lint · build 통과. 남김: 오너 넘기기 기능 없음, ja/en 화면 직접 확인 못 함.

**2026-11-11 워드마크 글꼴 저장소 파일로** (문서 design/00) — f7a75a20 배포가 Vercel 빌드에서 두 번 실패(`Can't resolve '@vercel/turbopack-next/internal/font/google/font'`, Noto Serif 만, Vercel CLI 65.14). `Noto_Serif`(next/font/google) → `next/font/local` + `src/app/fonts/noto-serif-latin(-italic).woff2`(가변 600–700, OFL). 모양 · 변수 이름(`--font-wordmark`)은 그대로.

**2026-11-11 근태 · 연차 · 교통비 점검 — 서버 · DB · 모바일 · PC** (문서 21 · 24 · 26 · 39 · 11 · 04 · 05 · 05-admin-web-ia · 16) — 마감된 달 정정 요청이 급여에서 빠지던 문제, 교통비 연결 항목 트리거가 항상 실패하던 문제, 연차 FIFO 가 만료분에 사용을 넣던 문제, 승인된 연차 전 칸 노출 정책을 고쳤다. 사람 · 달 단위 잠금(`attendance_sessions_month_guard`) · 확인 함수 RPC · 연차 원자 승인 · 기준 잔여 「확인 전」 · 원래 쉬는 날 빼기(`excluded_dates`) · 본인 승인 금지 · 잔여 초과 사유 · QR 정확도 100m · 교통비 받는 달 공용 함수(`transport-month.ts`). 마이그레이션 `202611110001`(근태) · `202611110002`(연차 · 교통비) — 운영 적용 순서: 0001 → 코드 배포 → 0002. 남김: ja/en 화면 직접 확인 못 함, 리마인더 cron 은 알림 일괄 때, QR 위치 속임은 설계 한계.
**2026-11-12 손님 메시지(Beds24 CS) 기획** (문서 47 · 결정 로그 2026-11-12) — Beds24 공식 문서(위키 · apiV2.yaml)로 크레딧(기본 5분 100, 계정 단위) · 메시지 API(POST 는 OTA 예약만) · 웹훅(메시지는 예약 웹훅에 실려 옴, 평균 1분 지연)을 정리하고 웹훅 중심 + 채널 어댑터 구조로 기획. 넣는 것: 메시지함 · 자동 안내 · 응답 목표 시간 · 사용량 표시 · 건물별 정보 카드 · 메시지 → 업무. 뺀 것: 「답장 쓰는 중」 표시, 나중: AI 답장 초안 · 푸시. 시안 캔버스 EPUHqKjN…. **1단계(받기 바탕, 화면 없음) 구현** — 표 4개 + DB 함수(마이그레이션 `202611120002`), 권한 3개(임시 기본값), 웹훅에서 메시지 꺼내기(크레딧 0 · 중복 · 조직 격리 · 되돌아온 답장 합치기 · 첫 웹훅 옛 이력은 기다림 안 만듦), 발송 큐(직원 답장 우선 · 남겨 둘 선 · 429 대기 · 보낸 뒤 실패는 다시 안 보냄 · OTA 허용 목록), 보정 조회 라우트(자동 일정 없음), V1 원문 임시 기록 스위치 `BEDS24_WEBHOOK_CAPTURE_MESSAGES`(기본 꺼짐). 마이그레이션 운영 적용 2026-11-12(코드는 푸시 전). 다음: V1 확인 → 2단계 PC · 모바일 메시지함.

**2026-11-11 차단 — Beds24 에서 지워진 유닛 건너뛰기** (문서 33 「모든 유닛에 건다」) — 오쿠보C 의 496532 가 Beds24 에서 지워져 `invalid roomid` 로 거절돼 차단이 매번 실패하던 문제. 거절이 전부 `invalid roomid` 이고 받아들여진 유닛이 있으면 그 유닛만 빼고 계속(걸기 · 풀기 · 되돌리기 공통). 다른 거절이 섞이면 예전대로 실패. 테스트: `ops-calendar-write-integrity` · `beds24-block-write-payload`.

**2026-11-10 셀프 체크인 마이그레이션 운영 적용** (문서 46 §4 · 16 · 04 · 05) — `202611020001` · `202611020002` · `202611040001` · `202611060001` 4개를 운영(StayOps)에 넣었다(사용자 허락, 4번은 사용자가 SQL Editor 로). 넣기 전 로컬 리허설(4개 뺀 전체 → 4개 순서대로)로 확인했다. 4번의 알림 만들기 정책이 `202606030001` 옛 모양(`auth.uid()` · `has_active_membership` 행마다 계산)으로 되돌릴 뻔한 것을 운영 모양(`202610160003`, 쿼리당 한 번)에 종류 제한만 더하도록 고쳐 넣었다. 확인 쿼리: 7개 모두 있음 · 로그인 사용자 알림 UPDATE 전체 권한 없음(`read_at` 만). 알림 표 TRUNCATE 권한은 원래 상태 그대로. 푸시 완료(e76b76f9). `checkin` 스키마는 API 노출 스키마에 넣었다 — 체크인 서버가 service_role 로 PostgREST 를 거쳐 읽기 때문에 필요하고, anon · authenticated 는 스키마 USAGE 가 없어 막힌다(REST 로 42501 확인). `foldy-checkin` Vercel 프로젝트를 만들었으나 첫 배포는 빌드 성공 뒤 Vercel 이 결과물을 저장소 맨 위 `.next` 에서 찾다가 `routes-manifest-deterministic.json` ENOENT 로 실패했다— 원인은 `next.config.ts` 의 루트 고정과 Vercel 어댑터 모드의 경로 기준 차이(로컬 `vercel build` 로 재현). Vercel 에서는 고정을 끄고 webpack 으로 빌드하도록 고침(`apps/checkin/vercel.json`, 16 §7). 리전 `hnd1` 고정(`0b17bf49`) · `/api/health` 200 · DB 읽기 확인. 5분 예약 옮겨 적기는 Supabase pg_cron 으로(`202611100003`, 로컬 시험 9개 통과, **운영 미적용** — 사용자 SQL Editor 대기).

**2026-11-10 게스트 피드백 점검 — 서버 · DB · Beds24 · PC** (문서 25 끝 「2026-11-10 점검 보강」 · 04 · 05 · 16) — 권한 판정 한 곳 `complaintRights`(해결 · 다시 열기 = `complaint.manage` 만, 수정 · 삭제 = 작성자 + `complaint.write` 또는 manage), 상태 변경 조건부 갱신(`stale`), 등록 · 댓글 `submission_id` 중복 막기, 연결 id 조직 확인 · 평점 범위, `external_reviews` 의 `private_feedback` · `raw_payload` 칸 권한 회수(상세는 서버가 읽음), 번역 사용량 = 원문 글자 수 전부 · 원문 바뀐 번역 숨김, 수집 때 저장된 객실 · 예약 연결 유지 · 척도 밖 점수 처리 · 한 줄씩 다시 넣기, 「지금 가져오기」 위치를 서버가 들고 정기 수집과 잠금 공유, 수집 주소 비밀값 헤더만 · 점검은 조직마다, PC 삭제 · 전환 · 번역 실패 안내 + 잠금, 패널 접근성, 날짜 주소 검사, 방 이름 현지화. 리뷰 뒤 보강: 리뷰 전환 경합(다시 읽고 지우기 · 반쪽 상태 잇기), 「도는 중」 잠금 시간 늘리기 · 잠금 오류는 207, 댓글 중복 id 는 컴플레인까지 맞춤, 목록 읽기 실패는 오류(화면은 「목록을 다 못 읽었어요」 안내), 비공개 피드백 번역도 일반 사용자 읽기에서 뺌, 모바일 리뷰 전환이 이미 등록된 경우 안내 · light 햅틱, 번역 한도 한 번 읽어 나눠 쓰기, 등록 폼 중복 id 는 보낼 값이 바뀌면 새로. 마이그레이션 `202611100003_complaints_hardening.sql`(운영 미적용 — **코드 먼저 배포, 그 뒤 적용**: 마이그레이션을 먼저 넣으면 옛 코드의 리뷰 상세가 깨진다). 커밋 안 함.

**2026-11-10 린넨 반품 점검 — 서버 · DB · PC** (문서 19 끝 「2026-11-10 점검 보강」 · 04 · 05) — 사진 저장소 정책에 빠졌던 `linen-returns` 폴더 되돌림(사진이 안 올라가던 원인), 등록 시각 · 등록자 DB 보호, 같은 날 합치기를 DB 함수 하나로(잠금 · 제출 id 멱등 · 수량 원자 더하기), 수정도 한 트랜잭션 + `stale`(동시 수정), 퇴사자 수정 · 삭제 막음, 사진 주소 규칙 한 함수, PC 내보내기는 서버가 다시 읽어 만듦 · 조회 366일 상한 · 수정 창 포커스. 마이그레이션 `202611100002` **운영 미적용** — 코드가 새 함수를 부르므로 배포 전에 먼저 넣어야 한다. 커밋 `b67b0280` main 푸시.

**2026-11-10 요청(수리 · 분실물 · 주문) 점검 — 서버 · 권한 · 콘솔** (문서 08 · 09 · 10 · 05) — 콘솔 처리 권한을 모바일과 같은 키로(분실물 `lost_found.handle` · 수리 `maintenance_status_change`, 없으면 단추 숨김) · 옛 수리 상세 `/admin/maintenance/[id]` 는 콘솔 `?report=` 로 넘기고 `updateMaintenanceStatus` 삭제 · `request.delete_any` 에서 현장 관리자 뺌 · 등록(INSERT)과 신고자 본인 수정(UPDATE)을 막는 처리 칸 보호 트리거(수리 · 분실물 · 주문 등록) · 분실물 현장은 「폐기 예정 → 폐기 완료」만(보관 중 → 폐기 예정 금지, 사용자 결정) · 종결 상태 같은 상태 저장 금지 · 정정 시 보관 기한 새로 · 복원 · 내용 수정 읽은 상태 조건(`stale`) · 수량 0 초과 9999 이하 숫자 · 품목 40개(모바일 · PC 공용 규칙) · 내용 수정은 창을 연 때 updated_at 조건 · 처리 중 보기 내보내기는 종결 안 된 주문 전부 · 실패 토스트 셋(권한 · 그 사이 바뀜 · 저장 못 함) · 연동 청소 · 예약 진짜 링크 · 주문 배송일 · 달 이동을 공용 피커로 · 같은 id 다시 보내기 성공 처리 · 삭제 공용 판정 · 수리 등록 건물 · 방 카탈로그 대조 · 완료 사진 경합 막기. 마이그레이션 `202611100001`(운영 미적용 — 사용자 컨펌 필요). 트리거는 SQL 정적 검사 + 로컬 PGlite 21가지 통과. 분실물 콘솔에서 예약 없이 손님 이름만 있는 건 상세 크래시도 고침.

**2026-11-09 Beds24 오쿠보A · B 이름 맞바꿈 대응** (결정 로그 2026-11-09) — 열쇠함 비밀번호 · 주소 · 지도 좌표는 실제 집을 따라 맞바꿈, 매출 합계 기본 제외는 `오쿠보B · 사노`, 청소 명단 제목은 동 표시 없이 `오쿠보A/B/C`, 이름 분류는 okubo 뒤 글자만 본다. 코드 · 문서 반영 완료(커밋 `e4bf5631` main 푸시). 남은 일: Beds24 새 원본 이름 확인 · 운영 DB 지난 기록 맞바꿈 SQL(사용자 확인 뒤).

**2026-11-06 셀프 체크인 직원 통화** (문서 46 · 44 FR-K14 · F7 · 14 · 04 · 05) — 태블릿 「직원 호출」 → 앱 · 웹을 연 직원에게 울림 → 먼저 받은 사람과 LiveKit 통화(손님 영상 + 음성, 직원은 음성만). 안 받거나 실패하면 연락처로 넘기고 체크인은 계속. 건물별 켜기 · 끄기(기본 꺼짐), 권한 `checkin.call`. 마이그레이션 `202611060001` 운영 미적용, LiveKit 계정 · 직원 앱 재빌드 · 푸시 키 대기. 실제 통화는 로컬 LiveKit + 에뮬레이터로만 확인(2026-11-09 추가 확인: 방 2개 예약 요약 폰 · 폴드 · 태블릿 · PC × ko · ja · en, 태블릿 연락처 채운 E3 ja · en, 가로 화면 E1 · E2 · E3, 직원 브라우저가 갑자기 닫힐 때 감지 약 20초 + 15초 뒤 끝남; LiveKit Cloud 로도 브라우저 · 에뮬레이터 통화 끝에서 끝까지 통과). **결함 수정(00eb65f2, 푸시 안 함)**: 예약 요약의 방 줄을 `roomsText` 로 그려 ja · en 에 한국어 원문이 남지 않게 함(관리자 오늘 도착 목록도 `K202` → `202` 로 함께 접힘, 합치는 기준은 `_N` 만 뗀 내부 키라 `A301` · `301` 은 구분해 보여 주고, `(unknown)` 은 「방 미확인」 문구로 표시), `notifications` UPDATE 를 칸 권한으로 `read_at` 만 허용(같은 마이그레이션).

**2026-11-04 셀프 체크인 집 주소 전원 기입 — 서버 · 웹** (문서 43 §8-6 · 44 FR-K06 · FR-W02 · Q13 · 16 §3 · §6) — 손님 전원의 집 주소 전체를 명부에 받는다. 대표자가 한 칸에 쓰고(나라 포함) 「모두 같은 주소?」 한 번이면 전원 저장, 다르면 다른 분만 따로. 외국인은 영문만(8자 이상) · 일본 거주자는 일본어도 가능(5자 이상) · 200자까지 — 운영 선택이지 법 해석 아님. 새 `POST /api/kiosk/address`(태블릿) · `PUT /api/guest/[token]/address`(웹)가 같은 분배 로직을 쓰고, 동행자의 주소 자동 이어받기는 없앴다. 웹 사람별 화면에서 주소 칸을 빼고 모든 분을 넣은 뒤 `/r/[token]/address` 한 화면을 지난다(ko · ja · en · zh). 테스트 새로 씀(글자 규칙 · 분배 · 이어받기 삭제 · 주소 없으면 체크인 못 끝냄). 화면은 아직 눈으로 안 봄(빌드만). 태블릿 화면은 다른 세션이 구현함. **2026-11-06 독립 리뷰 반영**: ① `kioskStayOf` 가 사람마다 `address` 를 줘서(증명된 세션에서만) 미리 등록한 동행자 주소가 대표자 글로 덮이지 않음 ② 검사표를 `ª º`(서수) · 베트남어 · 분해된 악센트까지 넓히고 NBSP · 곡선 따옴표 정리, 서버 · 웹 · 태블릿 공용 사례표 `address-cases.json`, 계약에 `addressRules` ③ 일본 거주 여부가 바뀌면 옛 주소를 비움 ④ 끝 쉼표 · 줄바꿈이 길이에 안 세짐 + 라우트 관문 테스트. **화면 실행 뒤 수정(웹 주소 화면)**: 빨간 칸에 맞는 글을 치면 그 칸 오류와 아래 안내가 바로 사라짐, 힌트와 「영어로 적어 주세요」를 두 줄로 나눔(일본어에서 끊겨 보이던 점), 한국어 인원은 「세 분」처럼 고유어(스무 분까지). 커밋 안 함.

**2026-11-04 셀프 체크인 직원 PC 화면 P0** (문서 44 FR-S01 · S02 · S07 · S08 · S09 · 16 §4-1 · 05-admin-web-ia · 04 · 05 · 14) — `/admin/checkin`(오늘 도착 · 오른쪽 패널 · 「확인함」 · 체크인 코드 보기), `/admin/checkin/devices`(목록 · 이름 변경 · 해지 · 등록 코드), `/admin/checkin/settings`, 권한 키 `checkin.view` · `documents` · `manage`. 직원 화면과 서버 액션은 service_role + `checkinGate` 하나로 판정하고, authenticated 는 `checkin` 스키마에 전혀 접근할 수 없다(코드 · 여권 번호 원문이 직접 읽히는 문제를 운영 적용 전에 막음). 코드 보기는 여권으로 확인할 수 없는 손님을 위한 길: 전화로 본인 확인 → 코드 보기(기록 남음) → 손님이 태블릿에서 스스로 끝냄. 등록 코드는 한 사람이 여러 개 가질 수 있고, 창을 닫아도 10분 안에는 쓴다. 로컬 Postgres(PGlite)로 역할별 왕복, 가짜 데이터 복사본으로 ko · ja · en 화면 확인. 실제 Supabase · 서명 URL · 운영 흐름은 아직. 운영 적용 전 할 일: 마이그레이션 `202611020001` · `0002` · `202611040001` + API 노출 설정에 `checkin` 추가(사용자 컨펌 필요). 남은 직원 화면: 지난 미체크인 탭 · 대신 입력 · 내보내기 · `/mobile/checkin`(P1).

**2026-11-04 셀프 체크인 회사 확인 정리** (문서 44 Q3 · Q4) — 사전 등록 링크는 일단 OTA 자동 메시지에 넣어 보고 문제가 생기면 그때 바꾼다(Q4 닫음, 메시지 출처는 미리 확인하지 않음). Hotelsmart 이미지 일괄 내려받기 · 해지 시점은 사용자가 나중에 직접 확인(Q3 유지). **집 주소는 전원 상세 기입으로 결정**(Q13 · 43 §8-6, 2026-11-03 「도시만」을 뒤집음) — 시안만 올렸고 코드는 아직 옛 방식, 컨펌 대기. 문서만 바뀜.

**2026-11-04 셀프 체크인 사용자 결정 3개** (문서 44 Q1 · 16 §9) — 신주쿠 기준 영상으로 알고 있음(1인당 5초 얼굴 영상 유지, 서류 실물 확인만 남음) · 어린이 얼굴 영상도 똑같이 찍고 3년 보관 · 성별 X 여권은 남/여 중 고르게 둠. 건물별 비밀번호는 사용자가 정리해서 준다(운영 통합 테스트 전에 묻기). 다음 작업: Foldy 직원 화면.

**2026-11-04 셀프 체크인 이름 찾기는 여권 먼저 · 사노 제외** (문서 16 §4 · §5-4 · 44 FR-K02 · K04 · K16) — 이름으로 찾으면 서버가 예약 내용을 주지 않고(`proof_needed`) 잠금도 잡지 않는다. 새 `POST /api/kiosk/prove` 로 여권 띠를 서버가 직접 판독해 예약 이름과 맞을 때만 확인을 걸고, 쓰기 라우트 6개는 확인 전이면 모두 거절한다. 틀린 이름 5번이면 1분 잠금. 태블릿은 이름 찾기 뒤 여권 확인 화면을 먼저 띄우고(코드로 찾기 · 여권 없음 → 직원 호출), 찍은 여권은 대표자 사진으로 이어 쓴다. 사노는 운영 대행이라 동기화에서 뺐다. 확인 화면은 에뮬레이터 + 가짜 서버로 봄. 실제 여권 스캔 · 실제 DB 는 아직. 여권으로 확인할 수 없는 손님(코드 없음)은 Foldy 직원 화면이 생길 때까지 태블릿에서 끝낼 수 없다.

**2026-11-04 셀프 체크인 완료 단계** (문서 16 §4 · §5-4 · 44 FR-K04 · K11 · K13 · K14 · K16) — 서버 `POST /api/kiosk/complete`: 동의 · 명부(필수 칸 포함)를 확인해 `checked_in` 으로 바꾸고 방 번호 · 비밀번호를 돌려준다(다시 불러도 같은 값, 감사 기록). 얼굴 · 여권 사진이 없는 손님은 막지 않고 직원 확인 수만 센다. 이름으로만 찾았으면 여권 확인이 있어야 비밀번호를 준다(사용자 결정). 창고 · 린넨실 번호는 손님에게 안 나가고, 키박스는 `GUEST_KEYBOX_BUILDINGS` 에 넣은 건물만 나간다 — STAY ARI · 오쿠보 A/B/C · 다카다노바바(사용자 확정 2026-11-04). 사노는 운영 대행이라 태블릿을 두지 않는다. 태블릿: 완료 화면(G4) · 여러 방 · 공용 비밀번호 · 오류 안내, 직원 호출 화면, 업로드가 네트워크로 막히면 마지막 화면에서 다시 시도. 지난 커밋(12043e27)에서 언어를 고르면 앱이 꺼지던 문제와 기기 등록 뒤 로딩에서 멈추던 문제도 고침. 시안의 「메시지로 보내 드렸어요」 · 와이파이 · 가는 길은 데이터가 없어 뺐다. 확인: 에뮬레이터 + 가짜 서버로 화면만 봄. 실제 DB 연결 · 실제 여권 흐름 · 실기기는 아직. 남은 것: 오프라인 큐 · Foldy 직원 화면 · 운영 마이그레이션 적용 뒤 통합 테스트. 열린 문제: 예약 이름이 여권 표기와 다른 손님(최근 예약의 약 12% 가 한자 · 한글 등)은 이름으로 찾으면 직원 호출로 감 · 성별 X 여권은 지금 남/여 중 고르게 함.

**2026-11-09 청소 배정 점검 D** (문서 45 A11~A17 · C14 · C15 · 37 · 36 · 07) — 제안은 현장 멤버만 · 제안 넣기는 보이는 건물만(서버가 거름) · 월 미리 보기는 그 달에서만 · 되돌리기는 동작한 날짜로 · 거둔 취소 요청은 수락 안 됨 · 자동화 화면 방 추가/빼기가 배정과 같은 판단(`extra-room.ts`) + 신호 · 그날 출근 시각도 멤버 확인 · 유령 배정(그날 목록에 없는 배정)을 모든 셈에서 빼는 함수 하나(`isGhostAssignment` · `liveAssignments`) · 사람 달력 「일한 날」은 청소한 기록만. 리뷰 반영: 한 날 「살아 있는 배정」은 서버 공용 `loadLiveAssignmentsOfDay` 하나(관리자 월 칸 포함) · 기록 있는 배정은 유령 아님 · 수락은 조건부 쓰기로 경쟁 막음 · 시각 지우기는 멤버 확인 없이 · 미룬 수기 방 빼기 막음/체크아웃 겸 방 허용 · 월 미리 보기 달 바뀌면 비움. 재리뷰: 하루 보기 근무 일수는 필요할 때만 읽기(`needsMonthWorkDays`) · 하루 몫은 `personDayWork` 하나 · 수락은 멤버 확인 없이. 마이그레이션 없음. 커밋 안 함.

**2026-11-04 청소 상황표(문서 45) 구현 — 방 상태 · 배정 · 하루 몫** (문서 45 · 37 · 07) — 판단을 `src/lib/cleaning-assign/room-rules.ts` + `suggest.ts` 로 모으고 하루 보기 · 월 보기 · 제안 · 시작 막기 · 모바일 현황판이 이것만 쓴다. 표 ID 이름 그대로 테스트 `cleaning-rules-table.test.ts`. 마이그레이션 없음.
**2026-11-03 셀프 체크인 빠른 체크인 흐름 구현** (문서 16 §4 · §5-4 · 44 FR-K02 · K05 · K10) — 시안 F1~F7 · 재수정 2 대로 태블릿 흐름을 다시 짬: 대표자 여권으로 예약 찾기(`find` mode passport — 도착 오늘/어제 · 가운데 이름 허용 · 하나일 때만) → 여권 N개 꺼내기 → 여권 → 얼굴 5초(새 `POST /api/kiosk/face`, 4MB · mp4 확인) 이어 찍기 → 한 번에 확인(나라 자동 + 도시 · 연락처) → 행선지 + 약관 한 칸 → 사진 · 영상이 서버에 다 들어간 뒤 완료. 사진 · 영상은 뒤에서 차례로 올림(세 번 재시도), 단계별 걸린 시간 기록. 남은 것: 완료 화면 · `complete` · 오프라인 큐 · 얼굴 실패 직원 처리. 실기기 확인은 태블릿 도착 뒤. 커밋 안 함.
**2026-11-03 셀프 체크인 태블릿 약관 동의 · 확인 동영상 시안** (문서 16 §4 · §5-3 · §9 · 44 FR-K09) — 태블릿 G3b 동의 화면(두 체크 칸 · 약관 전문) + `POST /api/kiosk/consent`. 확인 동영상은 시안이 없어서 먼저 그림(캔버스 T5a · T5 · T5d + 영어) — 컨펌 뒤 구현. 완료 화면 · 오프라인 큐는 그다음. **이어서 빠른 체크인 시안 F1~F7**(4명 3분 목표 — 여권으로 찾기 · 여권+얼굴 연속 · 한 화면 확인 · 행선지+동의 한 화면, 주소는 나라 + 도시만) — 컨펌 대기, 승인되면 태블릿 흐름을 다시 짠다. **법 원문 재확인(43 §2-1)** — 생년월일 → 나이, 연락처는 하나, 카나 · 직업 · 개인정보 체크 칸 없앰(시안 「재수정 2」 F6b · F7b). **코드 반영**: 미적용 마이그레이션 칸 정리(contact · age) · 웹 명부 화면 · 동의 한 칸 · 태블릿 나이 · 연락처 · 동의 한 칸, 일본 거주자도 성별 · 나이 · 숙박지 받음. 검증: 웹 tsc · 테스트 74 · lint · build, 태블릿 빌드 · 테스트 · lint 통과. 커밋 안 함.
**2026-11-02 셀프 체크인 여권 찍기 · MRZ · 확인 · 행선지(3단계 세 번째 묶음)** (문서 16 §4 · §5-2 · §6 · 44 FR-K06 · K07 · K08 · K16) — 태블릿 `apps/checkin-kiosk`: CameraX 전면 카메라 + ML Kit 글자 읽기로 여권 아래 두 줄(MRZ)을 저절로 찍고 읽기(같은 번호 0.8초 · 8초 뒤 직접 찍기) · 확인 화면(고칠 수 있는 칸, 대표자만 주소) · 못 읽음 · 여권 없음(어린이 · 일본 거주 · 보여 줄 수 없음 · 카메라 불가) · 전 숙박지 · 다음 행선지 두 질문(T3s). 서버 `apps/checkin`: `POST /api/kiosk/guests` · `/passport` · `/route`. 웹: 행선지 화면 W3s(`/r/[token]/route`). 저장 값은 짧은 일본어(当日入国 · 出国 · 東京 …) 공용. 태블릿 빌드 · JUnit 24 · lint, 웹 lint · tsc · 테스트 71 · 빌드 통과. **실기기 카메라 · 실제 여권 · 실제 저장(운영 DB 미적용)은 아직** — 마지막 통합 테스트.
**2026-11-02 청소 점검 수정 B(오늘 내 방)** (문서 37 「4-3」) — ① 예약이 취소 · 변경돼 오늘 청소 목록에서 빠진 배정 방, 관리자가 미룬 방 · 처리 끝 방은 흐린 「오늘 청소 안 하는 방」 줄 · 시작 막기(화면 · 서버가 같은 규칙 `todaySkipReason`, 서버 `room_changed` · `room_held` · `not_assigned` · `day_changed`) ② 시작할 때 청소 종류를 예약으로(체크아웃 · 장기 투숙 · 간단 청소, 밀려 온 방도 손님이 묵으면 장기 투숙) ③ 리뷰 4회 반영 — 같은 운영일로 중복 확인 · 기록, 이름표 없는 새 건물 방의 청소 기록 짝짓기(하루 목록 · 밀려 온 방), 처리 끝 방은 따로 `room_resolved`, 예약 · 하루 목록을 못 읽어도 시작은 됨(배정 확인은 필수), 이름표 없는 건물 방 찾기, 전부 청소 안 하는 날 안내, 흐린 줄 명암비, 방 키 모양 회귀 테스트. 화면 확인: 1차(바뀐 방 · 시작) · 2차(미룬 방) 데모 조직 폰 · 폴드 · 태블릿, 테스트 기록 삭제. ④ 전체 리뷰 반영(A+B) — 지난 날 기록은 「청소했어요(완료 · 시각은 관리자가 채움) / 못 했어요(취소)」, 처리 끝 기록은 오늘 내 방에서 청소로 안 봄, 미룬 방은 청소 화면에서도 시작 안 됨, 되돌리기가 취소된 사람을 다시 넣지 않음, 월 보기 취소 칸 표시, 현황판 일부 저장 안내. ⑤ 마지막 리뷰 + 데모 e2e 반영 — 「끝낸 시각 모름」 판별을 `isUnmeasuredSession`(완료 · 0초 · 끝 = 시작) 하나로(1초 안에 끝낸 정상 기록 보호), PC 상세 · 모바일 기록 · 사람별 달력에 「끝난 시각 모름」, 강제 완료 창은 그 기록 · 지난 날에 끝 시각 비움 + 「지금」 숨김(「지금」 기본값으로 9시간짜리 기록이 저장되던 것), PC 상세 날짜가 보는 날로, 밀려 온 방 + 오늘 체크아웃 방의 미룸 · 처리 끝이 오늘 줄에 보이고 시작 막힘(데모 발견), 미룸 확인 날짜 범위(데모 발견) · 새 건물 이름 대체, 되돌리기는 지우기 전에 다시 넣을 사람 확인, 지난 날 닫기 읽기 오류 구분, 현황판 되돌리기 일부 저장 안내, 월 보기 범례. 데모 조직 e2e(관리자 미루기 · 처리 끝 · 되돌리기 · 강제 완료, 알바 지난 날 「청소했어요」 · 시작, 미룬 방 시작 막힘, 폰 · 폴드 · 태블릿) 후 시험 데이터 모두 삭제(0건 확인). 마이그레이션 없음. 다음: C(2인 방 각자 기록 + DB 유니크 인덱스 · 하루 몫 상한).
**2026-11-02 청소 점검 C1(2인 방 각자 기록 · DB 막기)** (문서 07 「2인 방 — 각자 기록」, 37 「4-2-e」 · 「4-2-d」, 04 `cleaning_sessions`) — 한 방에 둘이 배정되면 둘 다 오늘 내 방에서 각자 시작 · 끝냄(배정된 사람은 자기 자리 · 배정 안 된 사람은 아무도 안 한 방만 · 처리 끝 방은 아무도), 「같이」 칸에 같이 하는 사람 상태, 방 상태는 한 사람이라도 청소 중이면 「청소 중」, PC 청소 현황 담당 「A · B」 + 「같이 한 사람 완료 처리」, 강제 완료 사람 단위. 새 마이그레이션 `202611020010_cleaning_shared_rooms.sql` — `cleaning_sessions.room_key` · 한 사람 한 방 하루 유니크 · 방 트리거(같은 순간 두 번 시작 막기, 앱 `canRecordInRoom` 과 같은 규칙) · 취소한 날 배정 막기 트리거. 리뷰 뒤 보강(2026-11-03): 판정 함수 하나로 모음(서버 `roomRecordDecision` · 화면 `shouldOfferStart` · 방 상태 `roomShareState`), 2인 방 일부만 끝내면 PC 하루 보기 · 모바일 현황판 · PC 청소 현황에 「1/2 끝남」(사용자 결정, 청소 중으로 셈), 청소 화면 목록도 오늘 내 방과 같은 규칙, 카탈로그 읽기 오류면 시작 막음, 처리 끝 방 안내 `room_resolved`, 모르는 DB 오류를 「이미 처리됨」으로 감추지 않음. **운영 DB 적용 전 — 코드보다 먼저, 청소 없는 밤에 적용 · 배포(새 열을 넣는다, 문서 04 「배포 순서」).**
**2026-11-02 청소 점검 수정 A(상태 꼬임 4건)** (문서 07 「강제완료」 · 「오늘 내 방」, 37 「4-2-d」) — ① 강제 완료가 진행 중 기록만 끝내고 끝난 · 취소된 기록은 덮어쓰지 않음(`processed`) ② 세션 id 없는 강제 완료가 같은 날 같은 실제 방 기록을 보고 중복으로 넣지 않음 ③ 오늘 내 방에 지난 날 끝내지 못한 내 청소 카드 + 「이 기록 닫기」(취소로 닫음 — 오늘 방 시작 막힘 풀림) ④ 관리자가 취소한 날은 방 넣기 · 옮기기 · 출근 시각으로 되살아나지 않음(「다시 넣기」만), 모바일 현황판에 「일정 취소됨」 잠금, 오늘 내 방 빈 화면이 취소한 날은 「관리자가 오늘 일정을 취소했어요」. 리뷰 반영(남의 진행 중 기록 가로채기 막기 · 월 칸 토글로 취소 풀림 막기 등). 데모 조직에서 폰 · 폴드 · 태블릿 화면 · 닫기 동작 · DB 결과 확인 후 테스트 기록 삭제. 마이그레이션 없음. 다음: B(바뀐 예약 방 · 청소 종류 자동) → C(2인 방 각자 기록 · 하루 몫 상한).
**2026-11-02 셀프 체크인 시안 점검(Impeccable) 뒤 고침** (문서 16 §5-1 · §6) — 점수 27/40. P1 3개 고침: 손님 웹 글자 13→15px(W2 · W3 · W3b · W5 · `apps/checkin` 화면 4개), 태블릿 명부 「여권 찍기」 · 「끝」 · 인원 ± 44~52→60dp(T2 · 앱), 태블릿 동의 시안(G3b)에 체크 안 된 처음 상태 + 꺼진 버튼. 다음 후보(P2): T1 계열 빈 화면 · 막힘 사유 4화면 · en/ja/zh 대지.
**2026-11-02 셀프 체크인 태블릿 앱 — 예약 찾기 · 명부(3단계 두 번째 묶음)** (문서 16 §4 · §5-1 · §9 · 44 FR-K02~K05 · K17 · 20 M3) — 서버 `apps/checkin`: `POST /api/kiosk/find`(이름 + 날짜 또는 6자리 코드 · 도착일 0시 ~ 체크아웃 12시 · 기기마다 5번 틀리면 1분 잠금 · 찾으면 세션 5분 잡음 · 다른 기기면 「진행 중」) · `POST /api/kiosk/party`(인원 ±). 앱: 찾기 · 못 찾음 · 막힘 · 이미 체크인 · 명부 화면(4개 언어, 예약 언어로 자동 전환). 테스트 서버 58 · 앱 JUnit 16, 에뮬레이터 확인. **운영 DB 미적용 마이그레이션 202611020001 · 0002 그대로.** 다음: 카메라 · MRZ.
**2026-11-02 셀프 체크인 태블릿 앱 뼈대(3단계 첫 묶음)** (문서 16 §4 · §5-1 · §9 · 44 FR-D 구현 메모 · 20 M3) — 서버 `apps/checkin`: 기기 등록(8자리 코드) · 5분 신호 · 계약 받기 라우트, 계약에 약관 · 무조작 초 · 연락처 · 직원 PIN(해시) 추가. 앱 `apps/checkin-kiosk`(Kotlin · Compose): 기기 등록 · 계약 사본(암호화) · 잠금(Device Owner 일 때) · 언어 고르기(G1) · 메뉴(G2) · 직원 PIN · 직원 메뉴 · 무조작 240초 복귀 · 오프라인 표시. 에뮬레이터 + 가짜 서버로 흐름 확인, 실기기 잠금 · 실제 DB 왕복은 아직. 개발 서버는 `adb reverse`(Android 17 이 10.0.2.2 를 막음). 점검 뒤 고침: PIN 5번 틀리면 잠금(1분→최대 15분) · 직원 화면도 무조작이면 닫힘 · 잠금 버튼 글자 바로잡기 · 가로 · 큰 글자 대응(스크롤 · 2열 · 최소 높이 · 한국어 띄어쓰기 줄바꿈) · 다시 등록 확인.
**2026-11-02 셀프 체크인 사전 등록 웹(2단계)** (문서 16 §4 · §9 · 44 FR-W 구현 메모 · 20 게이트 2) — `apps/checkin`: 건물 링크 `/p/<건물>` 에서 이름 + 날짜 + 예약 번호(또는 전화 뒤 4자리)로 찾기 · 5회 틀리면 10분 잠금 → 개인 링크 `/r/<토큰>` 명부 · 사람별 입력 · 여권 사진 · 동의 · 완료(코드) · 체크인 뒤 읽기 전용, 4개 언어. 새 마이그레이션 `202611020002_checkin_guest_web.sql`(찾기 시도 기록 · 링크 토큰 여러 개 · 실제 인원, **운영 미적용**). 다시 찾아도 앞 링크 유지 · 「이 사람은 안 와요」 · 인원 차이 한 줄 · 생년월일 세 칸 · 새 환경 변수 `CHECKIN_HASH_SECRET`. 실제 DB 왕복 테스트 · 운영 연결 · 리마인드는 남음.
**2026-11-02 판매 캘린더 PC 「아래로 내리면 뜨는 바」** (문서 33 「아래로 내리면 뜨는 바」) — 도구 줄이 화면 위로 사라지면 격자 아래 가운데에 맨 위로 · 지금 보는 건물 + 기간 · 수기 예약 · 가격 수정. 누르거나 `E` 키면 보던 자리 그대로 편집 모드. 목록 끝의 방을 가리지 않음. 마이그레이션 없음.
**2026-11-02 셀프 체크인 sync-stays** (문서 16 §3 「sync-stays 동작」) — 예약(`public.reservations`)을 읽어 체크인 건(stay) · 방 · 6자리 코드를 만들고 취소 · 날짜 · 인원 변경을 따라감. `GET|POST /api/jobs/sync-stays`(크론 비밀값). Beds24 호출 없음. 테스트 21개 통과, 운영 연결 전(마이그레이션 · 환경 변수 · 크론 등록 남음). 1단계 코드 끝 — 실제 DB 왕복 테스트는 남음(20 게이트 1).
**2026-11-02 셀프 체크인 코드 시작 — DB 초안 · `apps/checkin` 뼈대** (문서 16 §2 · §3 · §9) — 시안 전부 승인 뒤 1단계 착수.
`supabase/migrations/202611020001_checkin_schema.sql`(checkin 스키마 11개 표 · 직원 읽기 RLS · 비공개 버킷, **운영 미적용**), `apps/checkin`(독립 Next.js 16, 시작 화면 · 상태 확인 API · 4개 언어 사전 · 계약 zod) — lint · 테스트 · 빌드 통과.
루트 tsconfig · eslint · vitest 는 `apps/**` 제외(vitest 는 `.claude/**` 도). 남은 1단계: `sync-stays`. 권한 키 등록은 4단계.
**2026-10-31 스와이프 진단 표시 운영에서 끔** (문서 16 「실기기 진단 표시」) — 갤럭시 폴드에서 세 손가락이 닿아 화면 위에 영어 진단 글씨가 켜진 채 저장돼 계속 떴다. 운영 빌드에서는 켤 수 없고 예전에 저장된 값도 지운다(`NEXT_PUBLIC_SWIPE_DEBUG=1` 일 때만 예외).
**2026-10-29 셀프 체크인 기획 초안** (문서 43 · 19 A8 · A9) — 회사 의뢰: 건물 태블릿에서 손님이 스스로 체크인(지금은 Hotelsmart). 전 건물 여관업법 ·
신주쿠 보건소 기준, 인력 체계는 범위 밖. 법 요건 조사 · Beds24 예약 데이터 활용 범위(이름 · 인원 · 날짜는 충분, 주소 · 여권은 손님 입력) 정리.
본인 확인 방식 · 명부 입력 위치는 회사 확인 뒤로 미룸. 코드 미착수.
**2026-10-30 셀프 체크인 기획 결정 23개 · 기술 설계** (문서 43 §7~8 · 16 · 01 · 19) — Hotelsmart 관리자 화면 직접 읽어 현행 방식 확인(확인 동영상 촬영), 만드는 자리 C(apps/checkin · checkin 스키마 · 별도 배포, 기존 Foldy 무영향), 태블릿 = Kotlin · Compose 네이티브(B), 사전 등록 + 태블릿, 전원 명부, 3년 보관 예외, 권한 대표 · 전무 · 개발자. 코드 미착수.

**2026-10-29 판매 캘린더 「빈 구간 목록」** (문서 33 「빈 구간 목록」) — 보고 있는 기간의 팔 수 있는 빈 밤(오늘 이후 · 예약 · 차단 없음 · 요금 칸 있음)을 방마다 구간으로 한 줄씩. PC 도구 줄 「빈 구간 N」 → 오른쪽 패널, 모바일 칩 → 시트. 길이 탭 · 정렬 하나 · 오늘/내일 밤부터만 빨간 글자. 줄을 고르면 그 칸을 골라 가격 수정 + 「‹ 빈 구간」으로 복귀. 「오늘 빈방」은 그대로. 커밋 `94afb2be` main 푸시.
**2026-10-29 대시보드 홈 쓰지 않는 근태 조회 지움** (문서 05 「Dashboard Home」) — `getAdminDashboard` 가 근태 검토 근무 8개를 읽었지만 어느 화면에서도 쓰지 않았다(`ops.attendanceReview` · `attendance`). 조회와 필드를 지움 — 홈 화면은 그대로. 커밋 · 배포 아래 커밋.
**2026-10-29 청소 시작 때 출근 기록 없으면 안내** (문서 07 「오늘 내 방」) — 오늘 내 방 · 예전 청소 목록에서 오늘 출근 기록 없이 청소를 시작하면 「출근 기록이 아직 없어요 · 출근하기」(시작은 막지 않음, ko · ja · en). 같은 날 결정: 프로젝트에서 빠진 사람 읽기 막기(RLS)는 **보류 유지**(05-rls). 결정 대기 정리: A3 · A6 닫음 · A5 인사팀 답 대기 · A7 화면 확인으로(19).
**2026-10-29 근태 검토 큐 「정정 대기」 탭 합침** (문서 24 「검토 큐 탭 합치기」 · 01 · 05-white) — 탭은 검토 필요 · 정정 요청 · 전체 세션, 옛 `?filter=pending` 은 정정 요청으로. 상태 이름 「정정 요청 중」, 근무 패널 「들어온 정정 요청」 ↔ 정정 패널 「연결된 세션」. 커밋 · 배포 `948ffc3c`.

**2026-10-29 실시간 갱신 확대** (문서 16 「실시간 갱신 — 공용」 · 05 · 01 · 04 · 05-rls · 08 · 09 · 10 · 28 · 09-todo) — 할 일 · 주문/수리/분실물 · 알림(종 · 배지) · 근태 대기열이 PC 대시보드 · 모바일에서 새로고침 없이 바뀐다. 공용 `LiveRefresh` · `src/lib/live-sources.ts`. 마이그레이션 `202610290001` 운영 적용 완료(2026-10-29, publication 11개 · 트리거 2개 조회 확인). 데모 조직 브라우저 테스트 28개 통과(폰 · 폴드 · 태블릿 · 권한 밖 신호 없음 포함).

**2026-10-29 프로젝트 삭제 때 메모 사진 정리 · 「앞으로 건너뛸 날」** (문서 09 · 18 · 28) — 프로젝트를 지우면 할 일 사진에 더해 메모(진행 기록) 사진도 저장소에서 지움(모바일 · PC 공용 `collectProjectImageUrls` · `cleanupRemovedTaskUpdateImages`). 반복 할 일 상세 「건너뛴 날」 위에 미리 건너뛴 앞날 묶음 + 되살리기(모바일 · PC). 커밋 · 배포 `6d71a333`.

**2026-10-29 할 일 없는 날짜 · 시각 문구** (문서 18) — 모바일 새 할 일 · 수정의 잘못된 날짜 · 시각이 「저장 실패」 대신 `invalid_date` 문구(ko · ja · en). 커밋 · 배포 `6d71a333`.

**2026-10-29 업무일지 「보내는 중」 갇힘 풀기** (문서 18 「업무일지 예약 보내기」) — 지금 보내기가 `claimed_at` 을 적고, 예약 · 지금 보내기가 10분 넘은 '보내는 중'을 먼저 실패(stuck)로 풂. 마이그레이션 없음. 커밋 · 배포 `0c924524`.

**2026-10-29 할 일 상세 · 새 할 일 · 수정 폴드 · 태블릿 폭** (문서 16 · 18) — 화면으로 열면 가운데 540px 한 줄(버그 · 제안함과 같은 폭), 태블릿 칸 안은 그대로. 커밋 · 배포 `02ce709b`.

**2026-10-28 보안 점검 · 수정** (문서 05 「보안 점검 후속」) — office_admin 의 owner 자기 승격(memberships 직접 쓰기 회수) · 정지된 사람 개인 권한 · 출퇴근 기기 토큰 바꾸기 · 글의 조직 옮기기 · 로그인 후 주소 외부 이동 · 동료 연차 잔여 조회 · 초대 가입 함수 공개 · 로그아웃 뒤 PWA 화면 저장본. 마이그레이션 `202610280002` **운영 적용함 2026-10-29**(사용자가 대시보드에서 실행, 확인 완료). 남은 것: Beds24 웹훅 비밀값 운영 확인.

**2026-10-28 할 일 결정 3가지 구현** (문서 01 · 05 · 09 · 18 · 28) — 모바일 「관리함으로 옮기기」 + 되돌리기, 프로젝트 나가기 · 빼기 뒤 안 보이게 · 주인이 남은 할 일 관리 · 「프로젝트에서 나감」 표시 · 확인 시트(PC 는 가운데 창), 반복 할 일 「건너뛴 날」 되살리기(모바일 · 태블릿 · PC). 커밋 · 배포 `7b3193ca`.

**2026-10-28 할 일(Todoist) 점검 · 전부 수정** (문서 09 · 18 · 28 · 05 · 01, 커밋 · 배포 `7b3193ca`) — 직접 쓰기 권한 회수 마이그레이션 `202610280001`(**운영 적용함 2026-10-29**, 확인 완료), 반복 계산(월말 · 윤년 · 주중 · 내일 체크가 오늘 지우던 것), 반복 알림, 완료 두 번 · 진행 중 전환 기록, 복구 범위, 날짜 검사, 지금 보내기 순서, 한국어 · 일본어 조합 중 Enter, 실패 안내 · 토스트 겹침 · 지운 할 일 패널 등. 커밋 · 배포 `7b3193ca`.

**2026-10-28 청소 — 알바는 「오늘 내 방」, 배정 담당은 청소 현황판** (문서 07 「2026-10-28 모바일 청소 현황판」 · 37 §4-3) — 「오늘 내 방」에서 바로 시작 · 타이머 · 끝내기 · 되돌리기(2분), 「목록에 없는 방 · 셋팅 청소」 링크. 메뉴 「청소」는 `cleaning.assign` 만 → 청소 현황판(N개 중 M개 끝남 · 막대 · 상태 거르기 · 먼저 챙길 방 · 건물별 · 시작 전 방 담당 넣기 시트/태블릿 칸 + 되돌리기). 배정 넣기 · 빼기 서버 액션은 `src/actions/cleaning-assign-room.ts` 로 옮겨 PC 와 공용. PC 청소 화면 · 강제 완료도 `cleaning_assign` 신호로 바로 연결.

**2026-10-28 사용자 화면에서 소속 뺌** (문서 17) — PC · 모바일 사용자 관리와 직원 목록에서 소속(현장 · 사무실) 거르기 · 열 · 표시 · 바꾸기를 모두 뺌(역할로 이미 정해짐). 거르기는 「역할 · 상태」. DB 값은 그대로.

**2026-10-28 판매 캘린더 「최근 예약」에 가격 개입 건도 표시** (문서 33 「최근 예약」) — 예전엔 가격 개입 성공에 잡힌 예약을 최근 예약에서 뺐다 → 이제 빼지 않고 「가격 개입」 표시 + 이전 → 이후 가격 · 몇 시간 만에, 머리 「손대지 않음 N · 가격 개입 N」, 격자 막대 앞 내림 화살표(PC · 모바일).

**2026-10-28 모바일 예약 캘린더 날짜 고르기 · 누르는 자리** (문서 15 「날짜 고르기 · 누르는 자리」) — 날짜 칸을 누르면 그날 고름 · 달 이름 → 공용 날짜 고르기 시트 · 격자 아래 고른 날 요약(체크인 · 체크아웃 · 빈 방 → 리스트) · 리스트가 고른 날 기준 · 하루 칸 34 → 44 · 막대 누르는 자리 줄 높이까지. 볼 수 있는 기간(이번 달 + 다음 달)은 그대로.

**2026-10-28 게스트 피드백 Excel · PDF 내보내기** (문서 25 「Excel · PDF 내보내기」) — PC `/admin/complaints` 보기바 오른쪽 공용 Excel · PDF. 지금 보기 하나(외부 리뷰 · 수동 컴플레인 · 건물 · 객실별) · 지금 고르기 그대로 서버가 전부 다시 읽음 · 번역은 저장된 것만 · 비공개 피드백 뺌 · 처리 기록 개수 + 마지막 한 줄 · `complaint.manage` 만. 모바일엔 없음.

**2026-10-27 재류카드 「읽는 중」 스캔 줄 수정** (문서 41 §10) — 동작 줄이기가 켜진 iPhone 에서 빛줄이 가운데에 멈춰 보이던 문제: 줄은 제자리에 두고 밝기만 천천히 오르내리게 함(`id-card.css`). 일반 기기는 그대로 위아래 왕복.

**2026-10-25 알바 급여 P1 구현** (문서 39 「P1 구현」) — PC 근태 › 시급: 「급여 설정」 열 · 「확인 필요 n」 거르기 · 사람 패널 급여 설정 구역(지급 방식 · 甲乙丙 · 부양(甲만) ·
가타카나 · 입사일 · 雇用保険, 바로 저장 + 되돌리기). 설정 › 「급여」 탭(会社名 · 지급일 · 결재자 · 雇用保険 요율 연도별 + 12달 지급일). 모바일 멤버 상세 같은 구역(폰 · 폴드 · 태블릿).
지급일은 토 · 일 · 일본 공휴일이면 앞 평일 고정(공휴일은 `src/lib/japan-holidays.ts` 계산). 입사일 「고치기」 → 연차 › 잔여 그 사람(`?view=balance&user=`).
새 표 `payroll_member_settings` · `org_payroll_settings`(마이그레이션 `202610250001` **운영 적용함 2026-10-25**, GRANT service_role — service_role 쓰기 · 읽기 확인).

**2026-10-25 알바 급여 P2 계산 엔진** (문서 39 「P2 구현」, 화면 연결 없음) — 국세청 세금표 令和8 · 9年分(`src/lib/withholding-tax/`, 생성기 `scripts/dev/generate-withholding-tax-tables.py`) ·
한 사람 한 달 계산 `calculatePayrollMonth()`(`src/lib/payroll-month-calc.ts` — 구간별 ROUND · 雇用保険 50전 끝처리 · 원천세 · 실수령 10엔 올림). 원천세 규칙 `PayrollTaxRules` 기본값 = 최신 국세청 표 기준(乙 하한 없음 · 사회보험 뺀 금액 조회 · 甲 부양 인원 · 丙 日額表, 인사팀 2026-10-26), 옛 엑셀 방식은 `EXCEL_LEGACY_TAX_RULES`(9월분 대조용). 시급제 연차는 지금 급여에서 뺌(2027년 3월 전후부터 생김 — 기준 · 계산은 그 전에 인사팀이 알려 줌).
설정 › 급여 雇用保険 연도 표기 「2026년도」(율은 年度 단위). 다음: P3 급여 준비 화면 · 9월분 숫자로 골든 테스트.

**2026-10-25 알바 급여 P3 급여 준비** (문서 39 「P3 구현」) — PC 근태 › 「급여」 탭이 10월분부터 단계(근태 마감 → 급여 준비 → 결재 → 지급)로 바뀜:
8열 표(확인할 사람 맨 위 + 그 줄에서 바로 고치기) · 한 사람 패널(수당 · 지난달 조정 · 더 넣기, 칸마다 바로 저장 + 되돌리기) · 아래 합계 줄 · 엑셀 · PDF.
모바일 새 화면 `/mobile/payroll`(폰 목록 + 하단 시트 · 폴드 4열 표 · 태블릿 목록 + 칸). 손 입력 표 `payroll_month_inputs`(마이그레이션 `202610250002` — **운영 적용함 2026-10-25**, GRANT service_role 확인).
한국어 화면 한자 없앰(갑 · 을 · 병 · 고용보험 · 전무 · 사장 — P1 설정 문구 포함). 결재 요청은 P5 전까지 꺼짐. 다음: P4 출력 · P5 결재.
화면 확인(2026-10-25): PC 1280 · 1440 · 폰 · 폴드 · 태블릿 × ko · ja · en 확인 — 모바일 시트 조정 종류 고르기 한 줄 · 목록 구분 「 · 」 · en / ja 긴 문구 줄임(문서 39 「P3 구현」).

**2026-10-26 알바 급여 P4 출력** (문서 39 「P4 구현」) — 급여 준비 값으로 급여 엑셀 `新アルバイト給与管理YYYYMMDD.xlsx`(원본 시트 9장 · 같은 수식 · 사람 수만큼 행 · 원천세 W 는 세금표 시트 INDEX/MATCH) ·
세무사용 `アルバイト給与一覧YYYYMMDD(税理士用).xlsx` · 인쇄 PDF(사장 확인표 · 지급 확인 · 명세서 2명씩 / 세무사용). 시트 모델 하나를 엑셀 · HTML 이 같이 그림(`src/lib/payroll-export/`).
PC 급여 준비 툴바 두 쌍(급여 파일 · 세무사용 × Excel · PDF, P3 요약 표 내보내기 대체) · 모바일 「파일」 구역, 서버 액션 `src/actions/payroll-exports.ts`.
**같은 날 원본 10장 전부로**: 숨김 시트 勤務表チェック用(본인이 찍은 원래 기록 ↔ 급여 입력 시간 · 일수, 차이 빨강 · 이유 자동) 추가 · 근태 칸 欠勤日数(배정 있고 출근 없음) ·
残業時間(하루 8시간 넘는 분) · 週末出勤日数 · 時間(토 · 일, 공휴일 제외) 자동 채움 · 有給日数는 2027-03 까지 빈칸(`src/lib/payroll-kintai.ts`, 문서 39 「근태 칸 · 勤務表チェック用」).
다음: P5 결재 · 지급 확인 · 스냅샷(결재 도장 · 체크를 파일에).

**2026-10-26 알바 급여 P5 결재 · 지급 확인** (문서 39 「P5 구현」 · 40 §4-3 ~ §6) — 「결재 요청」이 켜짐: 그 순간 급여 준비 값을 스냅샷으로 굳히고 입력 · 근태 마감 풀기를 잠금 →
専務 → 社長 결재(한 번 누르기 + 되돌리기, 돌려보내기는 사유) → 지급 확인(현금 봉투 · 본인 확인 / 이체 완료 · 모두 이체 완료) → 지급 완료 → 세무사 「보냄」.
PC 급여 탭 「결재」 · 「지급」 단계, 모바일 `/mobile/payroll`(맨 위 「결재할 급여」 카드 · 폰 · 폴드 · 태블릿). 새 권한 키 `payroll.approve`(대표 · 전무).
마이그레이션 `202610260001_payroll_approvals.sql`(**운영 적용함 2026-10-26** — 표 3개 · RLS · GRANT service_role · 권한 키 `payroll.approve`(대표 · 전무) 확인). 출력에 결재 도장(이름 · 날짜) · 「済」. 다음: P6 병행 운영 1~2달.

**2026-10-27 재류카드 남은 틈 메움** (문서 41 「R4 구현」) — 지금 카드 바꾸기(이전 내리기 + 새로 올리기)를 DB 함수 `promote_staff_id_document` 하나로(사람 단위 잠금, 본인 제출 · 관리자 대신 올리기 공용,
마이그레이션 `202610270001`) · 창을 그냥 닫아 남은 행 없는 사진 폴더를 매일 크론이 지움(24시간 지난 것만, `cleanupOrphanIdUploads`).

**2026-10-27 명세서 사람별 뽑기** (문서 39 §6-3) — PC 근태 › 급여: 사람 패널 「명세서 · 이 사람 것만」 Excel · PDF + 표 체크 칸(전체 고르기) → 아래 어두운 막대 「n명 · 명세서 · Excel · PDF · 고르기 해제」.
모바일 `/mobile/payroll`: 파일 구역 「명세서만 뽑기 ›」 → 사람 고르기 시트(이체 · 현금 · 이름 / 가타카나 찾기 · 전체 고르기, 태블릿 가운데 카드) + 사람 칸 「명세서」 카드.
파일은 급여 엑셀 명세서와 같은 양식 · 값(수식 없이), `給与明細_YYYY年M月分_가타카나.xlsx` / `_n名.xlsx`. 서버 `exportPayslipsWorkbook` · `exportPayslipsReport`(그 달 급여 준비에 있는 사람만). 계산 그대로.
화면 확인: 데모 조직이 비어 있어 실제 화면 확인은 마지막 통합 테스트 때.

**2026-10-27 알바 급여 1엔 단위 지급** (문서 39 「1엔 단위 지급」) — 10엔 올림 폐지: 시급 × 분 금액 · 자동 수당은 1엔 미만 반올림(같은 날 올림 → 반올림, 실무 관행 · 원본 엑셀 ROUND 와 같게), 실수령 = 총지급 − 공제.
10월분부터(그 전 달은 10엔 올림 그대로 보임). 급여 엑셀 F · I = ROUNDUP, AB = Q − Z. 내 급여 · 급여 검토 안내 문구도 달마다.

**2026-10-26 알바 급여 지급 방식 · 지난달 값 · 급여 계좌** (문서 39 「지급 방식 · 지난달 값 · 급여 계좌 구현」, 시안 `6PcLUew4…`) — 급여 준비 한 사람 패널 · 시트에
「이번 달 지급」(그 달만 현금 / 이체), 맨 위 「지난달 값 가져오기」(빈 칸만 · 되돌리기), 급여 계좌(내 계정 › 급여 › 급여 계좌 본인 수정 → 확인 전엔 이전 계좌로 ·
PC 시급 패널 · 모바일 사용자 상세 · 급여 준비에서 관리자 수정 · 「확인함」 · 바뀐 기록 · 지급 단계 이체 목록에 계좌 + 번호 복사 · 이체인데 계좌 없음은 결재 요청 막음).
마이그레이션 `202610260003_payroll_bank_accounts.sql`(**운영 적용함 2026-10-26** — 표 2개 RLS 켜짐 · 정책 0 · service_role 만, anon · authenticated 읽기 막힘, `payment_method_override` 열 확인).

**2026-10-26 재류카드 R4 직원 서류 · 대신 올리기** (문서 41 「R4 구현」, 시안 `M8bU3z…`) — 사용자 아래 세 번째 탭 「직원 서류」(PC `/admin/users/documents` · 모바일 `/mobile/users/documents` 폰 「서류」 · 폴드 · 태블릿 분할):
할 일 순 목록(확인 대기 → 만료 → 30 · 90일 → 미등록 → 확인함) · 숫자 거르기 · 확인 칸 · **관리자 대신 올리기**(스캔본 앞 · 뒤 + 직접 입력, 바로 「확인함」 · 「관리자가 올림」).
마이그레이션 `202610260002_staff_id_documents_uploaded_by.sql`(**운영 적용함 2026-10-26**). 커밋 `5aeb28f3` main 푸시 — 실제 파일 올리기는 마지막 통합 테스트 때.

**지금 상태**: 모든 작업이 main 에 커밋 · 푸시됨(마지막 `8c642394`, Vercel READY). 열린 작업 트리에 커밋 안 된 변경 없음.
새 노트북: `git pull` → `npm install` → `npx vercel env pull .env.local`(비밀 값은 문서 · 채팅에 붙이지 않는다).

**이번에 끝난 것 (재류카드 · 근태 연동, 전부 운영 배포)**
- 재류카드 R1 이름 · 국적 → R2 촬영 · 자동 읽기 · 관리자 확인 → R3 A4 인쇄 · 인쇄 기록(문서 41).
- R4 일부: 사용자 목록 확인 대기 칩 · 퇴사 3년 뒤 자동 삭제 · 만료 칩(배정 · 근태) · 본인 근태 홈 안내 · 만료 알림(90 · 30일 · 만료).
- 주 28시간 경고(자격외활동, 어느 날부터 세든 7일 창): 근태 출근자 · 급여 · 직원 상세 · 모바일 명단 칩 + 본인 안내.

**결정 대기 (사용자)**
1. 「28시간」 칩을 누가 보나 — 지금 `staff_documents.view`(대표 · 전무)만. 추천: 「재류카드 만료」 칩처럼 근태 관리(`attendance.manage`) 권한자도(시프트 짜는 사람이 봐야 막을 수 있음).
2. 종이 복사본(2026-10-27 — 파쇄 안 함 · 퇴사 뒤 3년 보존) · 「주 28시간」 칩 근태 관리도 봄(2026-10-27 구현) · 급여 워크플로 날짜 · 결재(문서 40) · 세무사 · 인사팀 답 받음(2026-10-26 — 국세청 방식 10월분부터 · 연말정산은 세무사, 환급 · 추징은 1/10 지급분 · 週末 라벨 · 비거주자 없음 · 부양 0명). 남은 것: 시급제 유급휴가 기준(2027년 3월 전, 인사팀 · 전무).

**다음 작업 순서**
1. **알바 급여 P1** (문서 39 §3-A · §3-C · §10) — 사람별 급여 설정(지급 방식 현금/이체 · 원천세 甲乙丙 · 부양 0~7 · 가타카나 이름 · 雇用保険 가입/가입일) ·
   회사 설정(会社名 · 지급일 매월 10일 · 휴일이면 앞당김 · 雇用保険 부담률 연도별) · 일본 공휴일 지급일 계산. **시안 캔버스 먼저 → 확인 → 구현**.
   새 표 `payroll_member_settings` · `org_payroll_settings` — **GRANT 꼭 넣기**(새 표엔 기본 권한이 없다, 2026-10-23 42501 사고).
2. ✅ 급여 P2 계산 엔진(2026-10-25, 9월분 골든 테스트는 하지 않음 — 파일 못 받음, P6 병행 운영에서 비교) → ✅ P3 급여 준비 화면(2026-10-25) → ✅ P4 출력(2026-10-26) → ✅ P5 결재 · 지급 확인(2026-10-26) → P6 병행 운영.
3. ✅ 재류카드 R4 「직원 서류」 목록 · 관리자 대신 올리기(2026-10-26, 문서 41 「R4 구현」).
4. 사용자가 할 일: 앱 빌드 후 실기기 확인(iOS `npm install` → `npx cap sync ios` → Xcode Resolve Packages / Android `npm run cap:android:win`) —
   문서 스캐너 · 설정 열기 · 화면 가리기 · 카메라 권한 · 인쇄 PDF 「크게」 한 장 · 배율 100%. 스토어 개인정보 신고(문서 17 H15)는 콘솔에서 직접.
5. 개인정보처리방침(재류카드 조항, 시행 2026-10-23) 출시 전 법무 검토.
6. 알림 일괄 구현(막바지) — 재류카드 확인 · 다시 요청 알림 포함. 앱 푸시는 아직 없음.
7. NFC IC 칩 진위 확인(문서 42) — 뒤 단계.

**주의 · 위험**
- 스캐너 플러그인 바이너리에 VisionKit 비공개 클래스 이름 문자열 — App Store 심사 위험(문서 17).
- 장기 방학(1일 8시간) 예외는 28시간 경고가 판정하지 않음 · 갱신 신청 중(특례기간)인 사람도 「만료」로 보임 — 문구는 「확인해 주세요」.

## 2026-10-28 — PC 대시보드 「오늘 체크인 · 체크아웃」 한 화면에

- 방 하나 한 줄(「객실 · 체크아웃 · 체크인」, `pairByRoom`) · 채널 색 점 · 건물 묶음 여러 단(1440 3단 · 1280 2단) · 구역 전체 폭, 오늘 할 일은 큐 아래로. 시안 https://claude.ai/artifact/18tu6HCknfViQM3piKm7mZ.
- 문구 `resvRoom` · `resvTurnover` · `resvDirect` 새로, `sectTodayTitle` → 「오늘 체크인 · 체크아웃」(ko/ja/en). 테스트 `home-reservation-groups.test.ts`. 문서 05 「예약 현황」. 모바일 홈은 다음 순서.
- 이어서(사용자 지적): 오늘 할 일을 대시보드에서 바로 체크(콘솔과 같은 저장 · 실행 취소 토스트, `dashboard-todos.tsx`), 방 하나뿐인 건물(오쿠보C)의 빈 객실 칸에 건물 이름. **커밋 `96ab3dc7` main 푸시.**

## 2026-10-28 — 가격 개입 전환: 문의 · 차단 거르기 · 읽기 실패 표시

- `getOpsPriceConversions`(`src/lib/ops-calendar.ts`) 가 Beds24 원본 상태를 같이 읽어 `isSalesCountedReservation` 으로 문의 · 요청 · 차단을 거른다(운영에 원본 inquiry 인데 우리 status confirmed 인 줄 4건 확인).
- 방 · 가격 이력 · 예약 읽기 실패를 삼키지 않고 던진다 → 툴바 「!」, 가격 개입 · 최근 예약 패널 「목록을 불러오지 못했어요 · 다시 시도」(PC · 모바일). 예전엔 「0」이 진짜처럼 보이거나 「…」에 멈췄다.
- 문구 `listLoadFailed` · `listRetry` ko/ja/en. 회귀 테스트 `ops-sales-summary.test.ts`. 문서 33 「가격 개입 전환 — 구현」. **커밋 `4be2c606` main 푸시.**

## 2026-10-28 — 출근 QR 실패 시트가 스캔 화면 뒤에 깔리던 것

위치가 안 맞는 건물 QR 을 찍으면 화면이 검은 상태로 멈추던 문제. 서버는 실패를 돌려줬지만 결과 시트(z-index 80)가 스캔 화면(z-index 90) 뒤에 깔려 안 보였다(10-16 출근 QR 리디자인 때부터). 실패 시트에 `z-[100]`(`attendance-capture.tsx`, 문서 24 「화이트 리디자인 — 출근 QR」). **커밋 `ea18c420` main 푸시.**

## 2026-10-28 — 출퇴근 QR 인쇄 미리보기 빈 종이 고침

설정 › 출퇴근 QR 인쇄에서 인쇄 미리보기에 QR 이 하나도 안 나오던 문제. 관리자 공용 인쇄 규칙(`body * { visibility: hidden }`, 休暇届 전용)이 QR 시트까지 숨겼다. `print/print.css` 에서 `.qrsheet` 를 다시 보이게 함(문서 24 「QR 인쇄」). **커밋 `325997e4` main 푸시.**

## 2026-10-27 — 급여 엑셀 글자 잘림 고침

- 社長確認用 「出勤日数 / 메모」 · 支給確認一覧 · 입력 시트 備考가 두 줄로 접히면 위아래가 잘렸다(사용자 지적). 시트를 다 만든 뒤
  `fitWrappedRows()` 가 줄바꿈 칸의 줄 수만큼 행을 높인다(엑셀 · PDF 공용, 세무사용 엑셀 포함). 印刷方法 8번 「10円単位切上げ」 → 1엔 단위로.
  테스트 `payroll-export.test.ts`, LibreOffice 로 그려 확인. 문서 39.
- **세무사용 엑셀 열 바꿈(2026-10-27 사용자 지시)**: 氏名 · 課税対象額 · 交通費 · 総支給額(=B+C 수식) · 源泉所得税 · 差引支給額 · 出勤日数, 칸마다 테두리.
  9월분 실제 세무사 파일 값으로 다시 만들어 38명 전부 일치 · 원천세 38명 국세청 표와 같음. 원본의 잘못(한 사람 総支給額에 8월 값 · 8월분 甲 8명 교통비 포함 원천세)은 문서 39 §6.
- **데모 근태 · 급여 = 실제 급여 엑셀 `新アルバイト給与管理20261009`(9월분 · 10/9 지급) 38명만(2026-10-27 사용자 지시, 다른 데이터 전부 지움, 나중에 전부 지움)**:
  「Foldy Demo」 조직에 출퇴근 567건 · 교통비 34건. 급여 준비 계산이 課税計 · 교통비 · 일수 · 원천세 모두 엑셀과 같다(원천세 103,361엔,
  課税 1엔 차이 4명 — 반올림으로 바꾼 뒤, 모두 딱 .5엔이라 엑셀 부동소수 끝 쪽이 틀림). 실수령은 엑셀 10엔 올림 ↔ 1엔 단위. 실제 이름은 git 제외 파일에만(문서 07 「근태 · 급여 데모」).
  개발 서버 전용 `FOLDY_DEV_PAYROLL_PREP_FROM=2026-08` 이면 급여 준비가 8월분부터 열린다(운영 · Vercel 무시, 문서 07).

## 2026-10-27 — 급여 준비 사람 패널, 바깥 누르면 닫힘

- PC 급여 준비 오른쪽 패널이 패널 바깥을 누르면 닫힌다(사용자 요청). 다른 사람 줄 · 모달 · 달 고르기 · 토스트는 예외, 닫기 전 입력 칸 blur 로 저장 먼저.
  `payroll-prep-panel.tsx`, 문서 39.

## 2026-10-27 — 개발 서버 전용 「안 끝난 달 마감」 테스트 스위치

- 데모에서 9월은 급여 준비 단계 전(시작 2026-10)이고 10월은 아직 안 끝나 마감이 안 돼 흐름을 끝까지 볼 수 없었다(사용자 지적).
  `FOLDY_DEV_ALLOW_OPEN_MONTH_CLOSE=1`(개발 서버 `.env.local`)이면 `canCloseMonth` 가 이번 달도 마감 허락 — 운영 · Vercel 에선 무시.
  문서 24 · 07, 테스트 `attendance-clock.test.ts`.
- 김민수 원천세 0엔 확인: 갑 · 부양 0명 · 과세 약 10만 2천엔 — 국세청 令和8年 월액표 갑은 이 구간이 0엔(11만엔 380엔, 을이면 3,135엔). 버그 아님.

## 2026-10-27 — 급여 준비 고르기 버튼 안쪽 여백

- `.ppr-pick` 버튼(급여 조정 · 교통비 조정 · 갑/을/병 등)에 좌우 12px 여백 · 줄바꿈 금지 — 글자가 칸 끝에 붙어 답답했다(사용자 지적). ko · ja · en 확인.

## 2026-10-27 — 급여 검토 「시급제만」 토글이 표도 거름

- 전에는 토글이 Excel · PDF 에만 적용돼 켜도 표에 월급제 · 근무 없는 사람이 보였다(데모 테스트 중 사용자 지적). 이제 표도 같이 거르고 기본은 켬.
  고용 형태 없이 근무한 사람은 계속 보임. 마감 뒤 「다음 사람」도 보이는 줄 기준. 문서 24.

## 2026-10-27 — 패널 하단 결정 줄 리디자인

- 교통비 · 정정 요청 · 검토 큐 패널 아래 버튼을 같은 크기 · 모양으로만 무게 구분(반려 글자 · 보완 요청 옅은 칸 · 승인 보라 칸)으로 통일, 교통비 「영수증 검토」는 항목 줄 링크로 이동.
  공용 `.panel__foot--decide`. 문서 24 「패널 하단 결정 줄」.

## 2026-10-27 — 헷갈리는 관리자 버튼 정리

- 근태 관리자 패널에서 눌러도 결과가 같거나 늘 막혀 있던 버튼을 뺌(사용자 지시 「헷갈리거나 불필요한 버튼 최소화」): 정정 요청 · 교통비 「검토 시작」,
  검토 큐의 회색 「검토 불필요」 · 「메시지」, 처리 끝난 정정 요청의 「처리 이력 · 재오픈」. `setCorrectionInReview` 서버 액션과 안 쓰는 문구 키 삭제.
  상태 · 데이터 · 권한 변화 없음. 문서 24 「헷갈리는 버튼 정리」.

## 2026-10-27 — 수동 정정이 정정 요청도 같이 처리

- 관리자 수동 정정 · 수기 입력으로 기록을 고치면 그 근무의 대기 중 정정 요청도 같이 닫음(바란 시각과 같으면 승인, 다르면 반려 · 정정 사유가 직원에게 보임 · 알림).
  전에는 요청이 「정정 대기」로 남아 근태 마감을 막아 「정정 요청」 탭에서 한 번 더 처리해야 했다(데모 테스트 중 사용자 지적). 문서 24 「수동 정정과 정정 요청」.

## 2026-10-27 — 「Foldy Demo」 조직 비움

- 사용자 지시로 데모 조직의 기록 전부 삭제(출퇴근 567 · 교통비 · 급여 설정/입력 · 공지 · 게시글 · 할 일 · 건물 · 방 · 통계 등) — 조직과 데모 로그인 계정 7개의
  소속만 남김. 실제 급여 엑셀 38명은 계정까지 삭제, 로컬 실제 데이터 파일도 삭제. 데모는 **출시 전에 한 번에 다시** 넣는다(문서 07 「근태 · 급여 데모」).

## 2026-10-27 — 근태 · 급여 데모 데이터 (「Foldy Demo」 조직)

- 사용자가 근태 · 급여 전 기능을 직접 테스트하도록 `scripts/dev/seed-attendance-demo.js` 를 만들어 **운영 DB 의 「Foldy Demo」 조직에만** 넣음(사용자 승인 2026-10-27).
  Haru 는 그대로(출퇴근 0건 확인). 넣은 양: 출퇴근 207 · 휴식 205 · 정정 3 · 추가수당 38 · 교통비 4건, 시급 6명 · 월급 1명 · 로그인 계정 3개.
- 확인: 앱의 급여 준비 계산(`loadPrepRows`)으로 10월분을 읽어 시급 6명 · 시급 구간(사토 하나 2구간 · 응우옌 안 3구간) · 김민수 확인 필요 4가지가 나오는 것 확인.
  화면 로그인 확인은 하지 않음(운영 주소 로그인은 사용자가). 사용법 · 계정 파일: 문서 07 「Sample data — 근태 · 급여 데모」.
- 심사용 데모 조직이라 심사관 계정(App Reviewer)에도 근태 · 급여 화면에 이 데이터가 보인다(모두 가상 인물).

## 2026-10-27 — STAY ARI Apartment Hotel 주소 · 구글맵 링크 표기 수정

- 건물 정보 기본값(`src/lib/property-map-links.ts`)의 주소를 구글 표기 `1 Chome-9-26 Okubo, Shinjuku City, Tokyo 169-0072`
  (ko · ja · en 동일)로, 구글맵 링크의 검색어도 같은 문자열로 바꿨다(옛 표기 `1-chōme-9-26 Ōkubo` · `1-9-26`). 오쿠보A · C 와 같은 형식.
- 구글맵 링크는 항상 코드 값이라 바로 반영된다. 주소 글자는 조직 공용 `property_operation_infos` 에 이 건물 행이 저장돼 있으면
  그 값이 우선하므로, 화면에 옛 주소가 보이면 룸 링크 · 건물 정보 화면에서 한 번 다시 저장한다.
- 위치 좌표(`property-locations.ts`)는 국토지리원 주소 검색 기준이라 그대로 둔다. (`15`)

## 2026-10-26 — 모바일 전체 코드 리뷰 · 버그 수정 (작업 트리 `mobile-bugfix`)

모바일 전체를 7개 영역으로 읽기 리뷰 → 6개 영역 병렬 수정 → 회귀 리뷰 3개로 다시 디버깅. lint · tsc · vitest 1468 · build 통과.
- **보안 · 데이터:** 연차 본인 잔여 설정 1회만(`already_set`) · 시급직 유급/특별휴가 신청 서버 거절 · 게시판 첨부 · 사진 경로 서버 검사(다른 조직 파일 서명 URL 차단) ·
  할 일 · 교통비 · 주문 · 건의 · 버그 · 컴플레인 · 근태 정정 사진 주소를 우리 저장소 조직 폴더만 받음(공용 `src/lib/storage-url-guard.ts`) · 남의 사진 삭제 경로 차단 ·
  교통비 · 린넨 · 주문 · 버그 사진 5장 서버 상한 · 리뷰 번역 원문을 서버가 읽음 · 할 일 순서 저장 범위 검사.
- **버그:** 버그 신고 스크린샷이 안 붙던 것 · 수리 · 분실물 처리 사진 덮어쓰기 · 분실물 반환 방식 저장 · 수리 완료 기록 덮어쓰기 · 모바일 캘린더 차단이 다른 건물 같은 번호 방에
  그려지던 것 · 남이 시작한 방 중복 청소 시작(서비스 키 조회 — 동시 클릭은 유니크 인덱스 필요, 문서 07) · 반복 할 일 「진행 중」 · 할 일 폼 잠김 · 삭제 실행 취소 URL ·
  출퇴근 전송 멈춤 · 출근 전 퇴근 미기록 배너 · 교통비 달 밖 날짜 · 홈 청소 카드 내부 키 · 탭 저장 실패 · 요청 목록 건물 필터(ja/en) · 서버 오류 시 화면 전체 오류.
- **셸:** 스와이프 밑그림 로그아웃 · 사용자 바뀜 때 비움(개인정보) · 토스트 움직임 콜백 ref · 첫 화면 등장 판정 서버 · 하이드레이션 정합(첫 로딩 등장 움직임 없음) ·
  당겨서 새로고침 중 스와이프 금지 · Android 뒤로(홈에서만 앱 밖 기록 막음) · 사진 뷰어 접근성.
- **보류(사용자 결정):** ~~게시글 고정 권한~~(2026-11-25 결정: 관리자만) · 역할/상태 되돌리기가 개인 권한을 못 되돌림 · 프로젝트 하드 삭제 ·
  할 일 한 건 삭제 확인 창(규칙은 즉시+실행 취소) · 요청 목록 기본 기간 · **연차 차감 규칙**(본인 첫 설정 숫자가 «남은 일수»인지 «부여 일수»인지 — 관리자 화면은
  «잔여+사용»을 저장하고 승인 휴가 전부 차감, 문서 26) · 분실물 송장번호 필수 여부 · 리뷰 번역 권한 키 · 청소 동시 시작 유니크 인덱스(운영 마이그레이션).
- **남은 작은 것:** 기준 행은 있고 입사일만 없는 직원은 본인 설정이 막힘 · 초대 화면 역할 목록은 아직 세션 역할 기준(서버는 대상 조직 기준) ·
  게시판 댓글 실패 후 재전송 시 사진 재업로드(고아 파일) · `rescheduleOverdueTo` 잘못된 날짜는 조용히 끝남.

## 2026-10-26 — 모바일 버그 수정 묶음 (판매 운영 · 시프트 · 사용자)

- 판매 캘린더(문서 33): 차단 시트 내부 행 키 노출 → 건물 이름 현지화 · 차단 일부 실패 시 반영 안 된 구간 표시 + 반영된 칸 선택 해제 · 가격 시트는 반영 중인 칸이
  섞이면 % 조정 막음 · 끌기 시작 햅틱 medium · 성공 진동 두 번 → 한 번 · 채널 「Direct」 사전 문구. **예약 수정**도 새 밤이 있으면 같은 방 잠금 + Beds24 가용 재확인(`room_busy`).
- 자동화 담당 배정: 날짜를 빨리 넘길 때 늦게 온 응답이 지금 날짜를 덮던 것 막음.
- 시프트(문서 37): 「어젯밤 바뀜」 · 같이 일하는 사람 방 건물 현지화(`AssignPlace`) · 내 시프트 임시 신청 표시가 배정된 날에 남던 것 · 햅틱 light ·
  사람별 시프트 액션 `src/actions/cleaning-assign-shift.ts` 로 이동(모바일이 admin 액션을 가져오던 것).
- 사용자(문서 17): 완전 삭제는 auth 먼저 · 비활성은 로그인 차단 먼저(실패 시 되돌림) · 초대코드 역할 판정은 그 조직 멤버십 역할로 · 초대코드 삭제 줄 접힘 ·
  직원 목록 전화번호 하이픈 · 손으로 만든 누름 반응 제거. 급여 `WITHHOLDING_LABEL`(언어 무관 한자 상수, 미사용) 삭제.

## 2026-10-23 — 개발자는 전부 가능 (「주인만」 게이트 예외)

- 플랫폼 개발자 계정이 작성자 · 제보자 · 받는 사람 · 소유자 · 담당자 · 다른 검토자 전용 동작을 모두 할 수 있게 — 게시판 고정 · 글 수정,
  컴플레인 · 버그 수정/삭제, 투두 · 프로젝트, 근태 정정 잠금 넘겨받기, 건의 전체 보기 · 상태 변경, 청소 취소, 사용자 관리 자기 줄 팀.
  서버 · UI 둘 다. 잠금 방지 가드(자기 역할 · 상태 · 권한 · 개발자 플래그 · 계정 삭제, 마지막 대표)는 유지. 헬퍼 `isPlatformDeveloper` ·
  `isOwnerOrPlatformDeveloper`(`src/config/roles.ts`). 목록: 05 「개발자 예외(2026-10-23)」.

## 2026-10-23 — 판매 캘린더 편집: 「수정 끝내기」 오른쪽 열로 · 「이 화면의 1박 갭」

- 편집 모드를 나가는 버튼을 위 도구 줄(스크롤에 밀려 사라짐)에서 오른쪽 열 탭 줄 끝으로. 라벨 「완료」 → 「수정 끝내기」,
  반영 안 한 칸이 있으면 한 번 더 누르게(「버리고 끝내기」).
- 오른쪽 열에 지금 화면의 1박 갭 수 + 「모두 고르기」 — 최소숙박 패널 머리 숫자가 「고른 칸 중」에서 「이 화면」 기준으로,
  가격 · 차단 탭엔 얇은 줄. 패널을 켠 채 건물을 넘겨도 고칠 갭이 보인다. ko/ja/en. 문서 33 「조작 패널은 격자 오른쪽이다」.

## 2026-10-23 — 근태 무결성 마이그레이션 파일 저장소 복원

- `20260811012820_attendance_integrity_hardening.sql` 는 2026-08-11 운영에 적용됐는데 파일이 `codex/attendance-integrity-hardening` 브랜치에만 있어 `main` 에서 빠져 있었다 → 파일만 `main` 으로 가져옴(DB 변경 없음).
- 브랜치 자체는 합치지 않음: 2026-08-07 기준이라 `main` 과 25개 파일이 충돌하고, 그동안 바뀐 근태 코드를 되돌릴 위험이 크다. 앱이 위 RPC 를 쓰게 하는 작업은 필요해지면 지금 코드에 맞춰 따로.
- 문서 04 · 05 · 01.

## 2026-10-23 — 「주 28시간」 경고 (재류카드 × 근태)

- 재류카드 자격외활동이 「주 28시간」인 사람의 근무를 어느 날부터 세든 7일 창으로 판정해 「28시간 초과」(빨강) · 「28시간 근접」(24시간 이상, 노랑) 칩을
  관리자 근태 출근자 · 급여(표 + 패널) · 직원 상세, 모바일 출근자 명단에 표시(`staff_documents.view` 있을 때만). 본인 근태 홈엔 최근 7일 안내 한 장.
  학교 장기 방학 규칙은 판정 안 함 · 알림 없음 · DB 변경 없음. 문서 41 「주 28시간 경고 구현」 · 24.

## 2026-10-23 — 재류카드 만료 표시 · 만료 알림

- 배정(PC 하루 · 월 · 모바일 사람별 시프트) · 근태 관리(개요 · 명단 · 직원 상세)에 「재류카드 만료」 칩, 본인 근태 홈에 만료 · 30일 안 안내 카드, 매일 크론의 만료 알림
  `id_document_expiring`(90 · 30일 · 만료, 본인 + `staff_documents.view`). 막지 않고 경고만. 마이그레이션 `202610230008`(**운영 적용함 2026-10-23**). docs/product/41 「만료 표시 · 만료 알림」.

## 2026-10-23 — 영어 · 일본어 레이아웃 전수 점검(모바일 · 대시보드) · 저장된 한국어 문구

- 방법: 로컬 개발 서버에서 모든 `/admin`(1440 · 1280px) · `/mobile`(폰 390 · 폴드 · 태블릿) 화면을 ko · ja · en 으로 찍어
  **ko 에는 없고 ja/en 에만 생기는** 줄바꿈 · 잘림 · 넘침을 골라 고쳤다. 한국어 모양은 원칙적으로 그대로(바뀐 곳은 아래에 따로 적음).
- 대시보드:
  - 가동률 · 매출 도구 줄 — 영어에서 비교 글자가 사라지고 PDF 버튼이 화면 밖으로 밀림 → 덩어리 최소 폭 보장 · 모자라면 다음 줄로(`ops-occupancy-white.css`).
  - 가동률 등급 칸 64 → 84px(「Excellent」), 위 요약 보조 글 두 줄까지.
  - Excel · PDF 버튼은 한 덩어리(`axb-pair`) — 줄이 모자랄 때 PDF 만 떨어지지 않게(공용 `AdminExportButtons`).
  - 위 검색칸 자리표시 en 「Guest, booking no. or phone」 · ja 「顧客名・予約番号・電話番号」(잘림). 예약 인원 en 「Adults 2 · Children 1」(「1 children」).
  - 판매 캘린더 독채 객실 이름(「Okubo A」) 두 줄까지.
- 서버가 저장한 한국어(그릴 때 번역, 저장값은 그대로): 분실물 자동 폐기 메모(`lostfound_auto_dispose()` 의 「보관기간 만료 자동 폐기」) ·
  채용 지원서 고정 선택지(성별 · 주 근무일 · 기간 · 통근 · 고용형태 · 요일 · 시작일 「즉시 가능」) — `src/lib/recruit/choice-labels.ts`.
- 모바일 홈 · 근무 · 청소 · 알림: 알림 제목과 「Mark all read」 겹침, 연차 날짜 · 제목 쪼개짐, 청소 카드 인원이 잘려 사라짐(ko 도 이름이 길면 사라졌다 — 이제 이름만 말줄임),
  폰 청소 날짜 숫자 달, 일본어 인사말 끝 글자 떨어짐, 폴드 바로가기 칸 폭. 탭 바 · 레일의 영어 짧은 이름(`navigation.ts` — 「My Rooms」 · 「Notices」 · 「Staff」).
- 모바일 요청 · 피드백 · 사용자: 게스트 피드백 제목 · 기간 줄 · 필터 버튼(모바일 짧은 이름), 초대 코드 · 사용자 상세 이름표 칸
  (en/ja 108px, **ko 56 → 76px** — ko 도 「한국어 / 이름」으로 끊겼다), 요청 위 타일 · 종류 탭, 분류 칩은 띄어쓰기에서만 줄바꿈.
  **ko 모양이 바뀐 곳:** 피드백 기간 줄(날짜 중간 대신 「 · 」에서 줄바꿈), 요청 위 타일(가운데 두 줄 정렬), 사용자 상세 이름표 칸, 가동률 건물 이름 칸(104px).
- 남긴 것: 요청 상세(`[id]`)는 데이터가 없어 못 찍음. (폴드 · 태블릿 청소 목록 칸 → 아래 「후속」에서 고침)

## 2026-10-23 — 다국어 점검 후속(사용자 결정 반영)

- 로그인 전 언어: 지원하지 않는 언어(중국어 · 베트남어 등)는 **en**(헤더가 아예 없으면 ko). 순서는 `resolvePreSessionLocale()`(`src/lib/i18n.ts`) 한 곳 —
  `?lang=` → `stayops_locale` 쿠키 → Accept-Language, 틀린 값은 다음 단계로(로그인 · 온보딩이 틀린 `?lang=` 에서 쿠키를 건너뛰던 것). 로그인 · 온보딩 ·
  법적 고지 · `<html lang>` · 두 404 가 같이 쓴다. 모바일 404 는 로그아웃이면 ko 고정이던 것을 쿠키 → Accept-Language 로. 테스트 `pre-session-locale.test.ts`.
- 관리자 매니페스트 `lang` ko → en(이름 · 설명이 영어).
- Supabase 인증 메일(가입 확인 · 비밀번호 재설정)은 **영어 한 벌로 통일** — 원본 `supabase/templates/*.html`(제목은 파일 머리). 대시보드에 붙여 넣는 것은 사람(👤, 접근 토큰 없음).
- 폴드 · 태블릿 청소 목록: 폴드 3 : 2, 태블릿 2 : 1 : 1(셋팅 목록 없는 날은 2 : 1 — 빈 셋째 칸 없음), 둘째 줄(턴오버 · 손님 · 인원)은 넓은 화면에서 두 줄까지.
  폰은 그대로. 공용 빈 화면(`FoldyEmpty`) 글은 낱말 중간에서 끊지 않는다(`keep-all`).

## 2026-10-23 — 모바일 · 대시보드 밖 화면 다국어 점검

- 점검: 로그인 · 가입 · 비밀번호(`/auth/**`) · 온보딩 · 내 정보 · 재류카드 · 법적 고지 · 고객지원 · 예약 바로가기 · 오류 · 오프라인 · 루트 레이아웃 · 매니페스트.
  사전을 안 거친 화면 문구 · aria-label · 날짜 포맷 문제는 없었다(언어 고르기의 고유 언어명 · 오프라인 3개 국어 표는 의도).
- 고침: **루트 `not-found.tsx` 가 없어** `/mobile` 밖의 없는 주소와 대시보드 상세의 `notFound()` 가 Next 기본 영어 화면(「404 | This page could not be found.」)이었다 →
  `src/app/not-found.tsx` 추가(문구 `fallback-copy.ts` 재사용, 언어 = 세션 → `stayops_locale` 쿠키 → Accept-Language, 「홈으로」는 `/`). 새 문구 없음.
- 고침: `/offline` 탭 제목이 한국어 고정(「오프라인 · Foldy」) → 기기 언어로(스크립트가 못 돌면 「Foldy」).
- 보고만(정책): 로그인 전 언어는 `?lang=` → 쿠키 → Accept-Language → **지원 안 하는 언어(중국어 · 베트남어 등)는 ko**. Supabase 인증 메일(가입 확인 · 비밀번호 재설정)은
  언어 정보를 넘기지 않아 대시보드 템플릿 한 벌 그대로. `manifest-admin.webmanifest` 는 `lang: "ko"` 인데 이름 · 설명은 영어.

## 2026-10-23 — 모바일 판매 운영 화면(`/mobile/ops/*`) 영어 · 일본어 폭 맞춤

- 판매 캘린더: 영어에서 「30 days | Monthly」 옆 기간 칩이 「10/2…」로 잘림 → 기간 묶음이 글자 폭보다 줄지 않고, 안 들어가면 묶음째 다음 줄로(`mobile-ops-calendar-white.css`). 한국어 · 일본어는 한 줄 그대로.
- 가동률 · 매출 머리: 부제(「Total · excluding Okubo A · Sano」)가 두 줄로 접혀 달 고르기와 부딪힘 → 안 들어가면 달 고르기를 다음 줄 오른쪽으로(flex-wrap).
- 가동률: 고리 안 「vs last year +1.7pp」 넘침 → 고리 안쪽 폭 108px 에서 두 줄. 「1 rooms」 → 단수 키 `underUnitOne`. 일본어 「10月の予約済み」 → 「10月予約済み」.
  앞으로 3달 달 이름은 두 줄 허용 + subgrid 로 숫자 줄 맞춤. 건물 이름 칸 96 → 104px · 두 줄까지(「Takadanobaba」 · 「STAY ARI Apartment Hotel」).
- 시트: 예약 시트 버튼 셋(수정 · 객실 옮기기 · 취소)은 폰 폭(< 600)에서 짧은 이름(`mrEditShort` · `mrCancelShort` — en 「Edit」·「Cancel」, ja 「編集」·「キャンセル」, ko 그대로).
  가격 시트 직접 % 칸은 자리표시 길이만큼 넓힘(「Custc」 잘림). 최소 숙박 직접 입력 자리표시 en 「Custom nights」 → 「Other」(칸 넘침).
  블록 사유 ja 「オーナー利用」 → 「オーナー」(두 줄). 「1 cells」 → 단수 키 `mSelCountOne` · `mwGapHeroOne`.

## 2026-10-23 — 재류카드 앱 촬영(OS 문서 스캐너) · 화면 가리기

- 앱(iOS · Android)에서 카드 촬영은 **OS 문서 스캐너**(iOS VisionKit · Android ML Kit)부터 — 모서리를 찾아 저절로 찍고 기울기를 편다. 닫거나 못 쓰면
  지금의 웹 카메라(자동 촬영 · 셔터 · 앨범)로, 「자동 스캔」 버튼으로 다시 열기(마이넘버 카드는 「뒷면 금지」 경고를 먼저 보이려고 버튼으로만). 브라우저 · PWA · 옛 앱 설치본은 그대로 웹 카메라. 플러그인 `@capgo/capacitor-document-scanner`.
- 카메라 권한이 꺼져 있으면 앱에서 「설정 열기」(iOS `app-settings:` · Android 앱 안 플러그인 `AppSettingsPlugin`).
- 재류카드 화면 · 관리자 「신분 서류」 칸이 떠 있는 동안 **화면 가리기**(Android 스크린샷 · 녹화 · 최근 앱 막기, iOS 앱 전환기 가림) — `@capgo/capacitor-privacy-screen`.
- iOS 카메라 · 사진 보관함 권한 문구에 신분 서류 촬영 추가(ko/ja/en). 새 문구 5개(ko/ja/en). 문서 41 §10 · 17 H15.
- **새 앱 빌드 필요**(Mac 에서 SPM 갱신 · Android Gradle 동기화) — 실기기 미확인.
- 승인할 서류가 보이게: 사용자 목록(PC · 모바일) 줄에 「확인 대기 · 만료됨 · 만료 임박 · 재제출 대기」 칩 + 「확인 대기 N」 거르기, 「사용자」 메뉴(관리자 사이드바 · 모바일 메뉴)에 같은 숫자 — `staff_documents.view` 가 있는 사람만. 새 문구 6개(ko/ja/en). 문서 41 §10 · 17.
- **재류카드 A4 인쇄(R3)**: 사람 상세 「신분 서류」 칸 「인쇄」(PC · 모바일 브라우저, 앱은 숨김) · PC 사용자 목록 「재류카드 인쇄」로 여러 명 고르기 → `/account/id-card/print` — 일본어 고정 양식 A4 한 사람당 한 장 · 카드 실제 크기 85.6 × 54mm(「크게」 2배) · 마이넘버는 앞면만 · 확인 전은 「未確認」 · 브라우저 인쇄 / PDF 저장. 인쇄할 때마다 기록(새 표 `staff_document_print_logs`, 퇴사 3년 정리에 포함). 마이그레이션 `202610230006` **운영 적용함 2026-10-23**. 새 문구 18개(ko/ja/en). 문서 41 §10 「R3 구현」 · 17 · 04 · 05.

## 2026-10-23 — 어드민(PC) 다국어 점검 (전 화면)

- 사용자 지시: 대시보드도 전부 점검 · 수정. 어드민 화면에서 닿는 소스 516개의 글자 리터럴(TS 구문 분석)은 깨끗했고(CSV 내부용 · 로그 · 저장값 대조표뿐),
  모바일과 같이 **한국어 정규 명칭으로 저장된 건물 · 독채 이름을 그대로 그린 곳**을 고쳤다.
- 고친 곳: 대시보드 홈(건물별 가동률 · 체크인/아웃 객실 · 청소 중 카드 · 처리 큐 위치) · 판매 캘린더(건물 고르기 · 묶음 머리 · 객실 줄 · 객실 메뉴 · 칸 이력 카드 ·
  객실 옮기기 확인 · 범위 요약 · 예약 상세 · 수기 예약 · 가격 · 최소숙박 · 차단 · 수정 이력) · 가동률 · 매출 · 매출 비교(표 · 히트맵 · 제외 고르기 · 인사이트 · 엑셀/PDF 이름) ·
  객실 링크(직접 추가한 건물은 그대로) · 예약 캘린더 · 인쇄(독채 객실) · 청소(독채 객실 · 강제 완료 · 기록 · 엑셀) · 수리 상세 · 게스트 피드백 · Todoist 연결 칩 ·
  교통비(저장된 장소 글자, 엑셀 포함).
- 버그: `request-location.ts` 가 자기만의 건물 표를 써서 **사노 · 스테이아리가 빠져** 수리 · 분실물 · 주문 위치(모바일 포함)에 한국어로 남았다 → 공용 함수로.
- 새 공용: `useRoomPlaceLabel` · 어드민 레이아웃 `BuildingNamesProvider` · `localizeStoredPlaceText`. 테스트 `admin-building-name-localize.test.ts`. 새 문구 없음. 스키마 변경 없음.
- 그대로 둔 것: 근무지 설정 화면의 근무지 이름(사람이 고치는 값), 자동화 Slack 메시지(언어별 표가 따로 있음).

## 2026-10-23 — 계정 화면 밀어서 뒤로가기

- [x] 계정 화면(`/account?mode=mobile`)에서 가운데부터 밀어도 뒤로 가게(`canStartSwipeBack`) — 전엔 주소가 `/mobile` 밖이라 가장자리
  OS 제스처만 됐다. 브라우저에서 가운데 밀기 → `/mobile` 복귀 확인. 16 「뒤로가기 — 화면 스와이프」.

## 2026-10-23 — 모바일 · 대시보드 코드 경계

- [x] 양쪽이 함께 부르는 서버 액션 11개 → `src/actions/`(01 2026-10-23 · CLAUDE.md Important Directories). 동작 그대로.
- [x] 판매 캘린더 · 예약 검색 · 자동화 액션의 권한 검사 `requireAdminSession` → `getAdminSessionForApi` — 모바일에서 권한이 빠지면
  대시보드 화면으로 튀던 것을 「권한 없음」 응답으로.
- [ ] **남은 것(보류):** 모바일 판매 캘린더 · 가동률 · 매출 · 자동화가 `src/components/admin/ops/*` 패널 약 15개(대시보드 CSS 포함)와
  `admin-month-key` · `cleaning-assign/format` · `users/member-history` 를 가져다 씀 — 공용 폴더로 옮기는 건 판매 캘린더 작업이 잠잠할 때.

## 2026-10-23 — 재류카드 자동 촬영 · 등록 실패 고침

- 개인정보처리방침(`/legal/privacy`, ko · ja · en)에 신분 확인 서류 · 글자 자동 읽기 조항 4-1 · 수집 항목 · 이용 목적 · 외부 처리자(Anthropic) · 보관(퇴사 후 3년) 추가, 시행일 2026-10-23(사용자 승인).
- 관리자 「카드 번호 유효 확인」 바로가기를 새 주소 `https://lapse-immi.moj.go.jp/html/top.html` 로(2026-01-05 출입국재류관리청 주소 변경 — 옛 주소는 「不正なリクエスト」).
- 「이대로 등록」이 「등록하지 못했어요」로 실패하던 것: 새 표 `staff_id_documents` 에 서버 권한(GRANT)이 빠져 DB 42501 — `202610230002` 운영 적용.
- 촬영 화면 자동 촬영: 카드가 틀에 맞고 선명하고 멈추면 셔터 둘레 원이 0.7초 차오르고 저절로 찍힘(틀 모서리 보라 · 「카드를 찾았어요」). 셔터는 그대로.
- 가입 · 내 정보에서 **영문 이름 칸을 뺐다** — 재류카드 등록 때 카드의 로마자 이름으로 채움(비어 있을 때만). 앱 이름은 한국어 → 일본어 → 영문 → 가타카나.
  내 정보 이름 시트 저장 버튼이 글자 폭으로 줄고 회색으로 잠기던 것 고침.
- 등록 안 한 사람(국적 · 이름 · 신분 서류) 안내 시트가 하루 한 번 → **앱을 켤 때마다**(「나중에」는 켜 둔 동안만).
- 문구(ko/ja/en): 화면 글에서 AI 언급 빼기 · 동의 체크 글 줄이기, 내 정보 나라 목록 펼칠 때 키보드가 뜨며 화면이 밀리던 것 고침. 문서 41 §10 · 04.
- 조사 · 문서만(코드 안 고침): 스토어 개인정보 신고 추가분(App Store 「실제 주소」 추가 · Play 「주소」 · 목적 「사기 방지 · 보안 · 규정 준수」, Anthropic = 서비스 제공자라 「공유」 아님) +
  개인정보처리방침 추가 문안(APPI 28조 미국 이전 정보, 승인 대기) → 17 「스토어 개인정보 신고 — 재류카드」. 발견: `inference_geo` 미지정 · 계정 삭제가 신분 서류를 안 지움 ·
  동의 「최대 30일」 예외 누락. IC 칩 NFC 진위 확인 설계(1 · 2세대 · 특정 재류카드 사양, 커스텀 Capacitor 플러그인, 약 3~4주) → 42.

## 2026-10-23 — 재류카드 · 마이넘버 카드 등록 + AI 글자 읽기 + 관리자 확인 (재류카드 R2)

- 새 화면 `/account/id-card`: 안내 · 동의(기본 꺼짐) → 카드 촬영(앞 · 뒤, 일본 국적은 마이넘버 앞면만) → Claude API 로 글자 읽기 → 확인 · 고치기 → 완료.
  동의하지 않으면 사진만 찍고 직접 입력. 읽기가 실패해도 등록은 된다. 마이넘버 사진에 개인번호가 보이면 사진을 지우고 다시 찍게 함.
- 들어오는 곳: 가입 완료 「Foldy 시작하기」 → 등록 화면(「나중에」 가능) · `/mobile` 하루 한 번 「카드를 등록해 주세요」 · 내 정보 「재류카드」 줄(상태).
- 관리자 사용자 패널(PC · 모바일)에 「신분 서류」 칸: 사진 · 칸 · 만료 남은 날 · 확인함 / 다시 요청(사유) · 카드 번호 유효 확인 바로가기. 새 권한 키 `staff_documents.view`(대표 · 전무).
- DB `staff_id_documents` · 비공개 버킷 `staff-documents`(마이그레이션 `202610230001`, 운영 적용). SDK `@anthropic-ai/sdk`, 키 `ANTHROPIC_API_KEY`(사용자가 Vercel 에 넣음).
- 문구 ko/ja/en(`dictionary.idCard`). 테스트 `staff-document-fields.test.ts`. 문서 41 §10 · 04 · 05 · 07 · 16 · 27 · 01. 실제 폰 촬영 확인은 아직.
- 동의 기록 · 읽기 횟수 제한 · 보관 기한 정리(2026-10-23): 새 표 `staff_id_ocr_reads`(보내기 직전 누가 · 언제 · 문구 판 · 언어, 사람 10 · 조직 200/일 제한) ·
  `memberships.left_at`(트리거) · 매일 크론에 퇴사 3년 뒤 서류 · 사진 하드 삭제. 마이그레이션 `202610230003` · `202610230004`(**운영 적용함 2026-10-23**).
  문구 `idCard.readRateLimited`(ko/ja/en). 테스트 `staff-document-policy.test.ts`. 문서 41 §10 · 04 · 05.

## 2026-10-22 — 모바일 다국어 점검 (전 화면)

- 사용자 지시: 모바일 모든 화면의 한국어 고정 찾기 · 수정(가동률 · 매출에서 발견). 점검 방법: 모바일 72개 화면에서 닿는 소스 588개의 글자 리터럴
  (TS 구문 분석) · JSX 글자 · ja/en 사전 값(한국어 · 번역 누락) · 하드코딩 `ko-KR` · CSS `content` · 서버 액션 오류 문구. 리터럴과 사전은 깨끗했고
  (언어 이름 · 브랜드명 · 업무일지 언어별 표만), **문제는 한국어 정규 명칭으로 저장된 건물 · 독채 이름을 그대로 그린 곳**이었다.
- 고친 곳: 가동률 · 매출(건물별 · 합계 제외 문구) · 판매 캘린더(건물 칩 · 묶음 머리 · 독채 줄 · 막기 정보 · 선택 요약 · 가격 · 최소숙박 · 수기 예약 ·
  예약 · 객실 옮기기 시트 · 매출 요약 · 가격 반영 · 최근 예약) · 객실 링크 · 예약 캘린더(스테이아리 · 사노 누락, 독채 객실) · 주문 배송 달력(사전을
  이름으로 찾던 버그) · 수리 · 분실물 예약 미리 채움 · 제안 작성 태그 · 업무일지 · 완료 기록 현장 활동 · 출근 카드 · 출근자 명단 근무지 · 주문 알림 위치 ·
  버그 신고 상태 알림(영어 코드 → 상태 이름). 규칙은 01 결정 로그 2026-10-22.
- 새 공용: `localizeBuildingName` · `localizeRoomPlaceLabel`(`room-label-normalization.ts`) · `useBuildingName`/`BuildingNamesProvider`. 테스트 추가. 새 문구 없음. 스키마 변경 없음.

## 2026-10-22 — 가입 첫 화면에 국적 + 한국어 · 영문 · 가타카나 이름 (재류카드 R1)

- 가입 1단계가 「국적 + 이름 세 가지」 한 화면으로 바뀜(모바일 마법사 · PC 한 화면 둘 다). 국적이 KR 이면 한국어 이름, JP 면 일본어 이름(한자)이
  필수, 영문(대문자) · 가타카나(히라가나 → 가타카나 자동)는 모두 필수. 앱에 보이는 이름은 한국어 → 일본어 → 영문 순으로 서버가 만든다.
- 내 정보: 모바일 「이름」 줄 → 국적 · 이름 세 가지 시트(나라 목록은 시트 안에 펼침), PC 계정 폼도 같은 칸. 다른 칸만 고칠 땐 이름을 건드리지 않음.
- 이미 가입한 사람(빈 사람)에게 `/mobile` 에서 하루 한 번 「이름 정보를 채워 주세요」 시트 → 내 정보 이름 시트로 바로.
- 관리자 사용자 패널(PC · 모바일)에 국적 · 한국어(또는 일본어) · 영문 · 가타카나 이름 줄(읽기).
- DB: `profiles.nationality · name_ko · name_ja · name_en · name_katakana`(마이그레이션 `202610220006`, 운영 적용). 규칙 `src/lib/identity-names.ts`
  (테스트 `identity-names.test.ts` · `identity-names-fields-render.test.tsx`). 기획 `docs/product/41` §2 · R1.

## 2026-10-22 — 홈 체크인 · 체크아웃 건물별 묶음

- 어드민 대시보드 홈 「예약 · 체크인 / 체크아웃」과 모바일 홈 체크인 · 체크아웃 시트를 **건물별로 묶음** — 건물 머리줄(이름 · 건수) 아래 객실 · 손님 · 채널.
  순서는 판매 캘린더 운영 순서, 건물 안은 객실 번호순. 공용 `groupByBuilding`(`src/lib/home-reservation-groups.ts`) · 테스트. 새 문구 없음(기존 ko/ja/en). 스키마 변경 없음.
- 문서: 05(어드민 IA) · 16(모바일 홈 5번).

## 2026-10-23 — 사용자 소속(현장/사무실) 기본값

- 사용자 화면 소속 필터에서 「현장」을 누르면 아무도 안 나오던 것: 07-14 뒤 가입자는 소속이 비어 있었다(13명 중 12명). 마이그레이션 `202610230007` 운영 적용 —
  빈 소속을 역할로 채움(현장 매니저 · 아르바이트 리더 · 아르바이트 → 현장, 나머지 → 사무실), 새 멤버십은 트리거가 같은 규칙으로 넣는다. 문서 01 · 04.

## 2026-10-23 — 청소 배정 기능 구현 완료

- 사용자 확정: 청소 배정(시프트 신청 · 하루/월 보기 · 배정 설정 · 월 비교표 · 내 시프트 · 오늘 내 방 · 사람별 시프트 달력)은 **기능 구현 완료**. 전체 디버깅 통과(문서 37 「9. 기록」 2026-10-23).
- 이날 더한 것: 사람별 시프트 달력 · 신청자 줄 요청 칩 · 하루 보기 넣기 · 빼기(이름표 × · 되돌리기 · 「+ 사람」 · 체크 원) · 보통 인원 초과 확인 창 · 방 추가 창 드롭다운 다듬기.
- **배포는 나중에 한 번에**(사용자 지시). 아직 운영에 안 나간 커밋: 방 추가 창 드롭다운 · 인원 초과 확인 창 · 디버깅 수정.

## 2026-10-22 — 청소 배정 · 시프트 신청 실시간 · 빠른 신청

- 모바일 신청 ↔ PC 배정 화면이 새로고침 없이 바로 바뀐다 — 저장 뒤 조직 private 채널에 `cleaning_assign` 신호(Beds24 실시간 채널 공유), 받는 화면 `/admin/cleaning-assign` · `/mobile/shift` · `/mobile/shift/today`. 실측 약 2초.
- 시프트 신청 달력: 저장 중에도 잠그지 않고 연달아 누르기 · 누른 순서대로 저장 · 깜빡임 없음.
- 시프트 신청 「신청하기」 토글(시안 V9NDwf… 컨펌): 켰을 때만 날짜 눌러 신청 · 취소, 원 그리기 · 숫자 넘김 · 끄면 저장 토스트. 문구 ko/ja/en.
- 사람별 시프트 달력(관리자, 2026-10-23 · 시안 72AoNd… 컨펌): PC 월 보기 이름 → 오른쪽 패널(↑↓ 로 다음 사람), 모바일 사용자 상세 「시프트」 줄 → `/mobile/users/[id]/shift`. 알바 달력과 같은 모양 + 일한 날 · 「기록 없음」 · 취소 요청. 권한 `cleaning.assign`. 문서 37 「4-6」.
- 문서: 37 · 33 · 06.

## 2026-10-22 — 청소 배정 설정은 담당마다

- 사용자 지시: 배정 설정 화면의 모든 것(제안 규칙 · 건물별 고정 인력 · 사람별 · 큰 방 · 비교표 기준 · 메인 건물)은 **아이디별로 따로**. 누가 어디에 배정됐는지는 그대로 공용.
- 마이그레이션 `202610220005_cleaning_assign_settings_per_owner.sql`(네 표에 `owner_id`) — 운영 적용. 알바 화면은 그 방을 넣은 담당의 설정(출근 시각 · 견습 · 큰 방).
- 문서: 37 「설정은 사람마다」 · 04 · 06.

## 2026-10-22 — 청소 배정 담당 바꾸기

- 배정된 사람끼리 방 · 건물을 서로 바꾸기 · 방 없는 신청자에게 넘기기(시안 캔버스 XbUXft… 컨펌 후 구현). 입구 = 사람 고른 막대 「다른 사람과 바꾸기」 · 방 ⋯ 「담당 바꾸기…」.
  교체 창(건물 · 방 체크 + 「바꾸면」 미리보기) → 한 트랜잭션 저장(`cleaning_reassign_rooms`, `202610220004` 운영 적용) → 5초 되돌리기.
  **새 권한 `cleaning.assign_swap` — 역할 기본값 없음, 사용자 관리에서 사람마다 켬.** ko/ja/en. 상세 `docs/product/37-cleaning-shift-assignment.md` 맨 아래.
## 2026-10-22 — 내 시프트 · 오늘 내 방 HIG 다듬기

- 시안(캔버스 3dCCKr2…) 컨펌 후 구현. 달력 = 배정 채운 원 + 「N방」 · 신청 빈 원 · 배정 없음 「없음」(범례 없음), 위에 「다음 근무」 한 줄.
  오늘 내 방 = 「어젯밤 바뀜」 맨 위 · 진행 막대 · 지금 할 방 크게 · 남은/끝난 방 줄 · 폰은 「청소 시작」 탭 바 위 sticky. 앱 글꼴 · 셸 · 공용 시트 그대로. ko/ja/en.
  상세 `docs/product/37-cleaning-shift-assignment.md` 맨 아래.
## Purpose

This document tracks what has been completed, what is in progress, and what remains for the Foldy MVP.

Current-state rule: dated entries below are an implementation history. When an older entry says a later
step was deferred, design-only, pending, or not implemented, the newest dated entry and the current code
win. The concise current baseline is: Phase 13 rollout QA remains active, while the Phase 14 feature batch
and the major mobile/admin operations modules are implemented and being hardened.

## 2026-10-21 — 시프트 신청 · 청소 배정 구현 (Hotelsmart 청소 배정 대체)

- DB 8표 + 권한 키 `cleaning.assign`(대표 · 전무 · 현장 매니저 + 개인 부여 · 차단) — `202610200007`, 운영 적용.
- PC `/admin/cleaning-assign`: 하루 보기(미배정 방 · 신청자 상태 · 방 ↔ 사람 강조 · 넣기/빼기 방 한 건씩 · 고정 인력 먼저 · 방 추가 · 미루기/처리 끝 ·
  대신 넣기 · 그날 취소 · 취소 요청 처리) · 월 보기(자동 제안 → 미배정 방만 반영, 지난 날은 경고 안 함) · `/settings`(제안 규칙 · 건물별 고정 인력 · 사람별 · 큰 방) ·
  `/compare` 월 비교표(급여 열람 권한도 필요, **Excel · PDF** — 화면과 같은 계산 `computeCompare`).
- 모바일 `/mobile/shift` 내 시프트(날짜 눌러 신청 · 취소, 배정된 날 취소 요청, 관리자가 취소한 날은 다시 신청 못 함) · `/mobile/shift/today` 오늘 내 방
  (어젯밤 바뀜 · 같이 일하는 사람 — 내가 배정된 날 오늘 · 내일만 서버가 내려 줌). 폰 · 폴드 · 태블릿 세 폭.
- Slack 청소 명단 담당자 = 배정 이름 우선(수기 입력은 배정 없는 방만). ko/ja/en. 테스트 `cleaning-assign-suggest` · `cleaning-assign-compare`.
- 남은 것: 실제 알바 데이터로 끌기 · 제안 반영 동작 확인(운영 DB 쓰기라 이번엔 안 눌러 봄), 알림(막바지 일괄), 처음 2주 한 건물 병행 운영.
  상세 `docs/product/37-cleaning-shift-assignment.md` 「10. 구현」.

## 2026-10-22 — 채용 지원서에 채용 사이트 바로가기

- `/admin/recruit` 보기바 Excel/PDF 앞에 「채용 사이트」 링크(새 탭 `stayari.web.app`). ko/ja/en. 상세 `docs/product/30-recruit-workflow.md` 맨 아래.

## 2026-10-22 — 알바 급여 자동화 기획(39)

- 엑셀 양식 전부를 Foldy 로 옮기는 기획 `docs/product/39-part-time-payroll-automation-plan.md` — 한 달 흐름 · 엑셀 열 A~AO 와 시트 10개의 Foldy 출처 ·
  새 데이터(사람별 지급 방식 · 甲乙丙 · 부양 · 일본 이름 · 달별 손 입력 · 회사 설정 · 세금표) · 계산 규칙(엑셀과 1엔 일치) · 화면 · 출력 · 권한 · 단계 P1~P6 ·
  결정 필요 15개. 구현 전 결정 대기.
- 인사팀 답변 반영(§1-A): 지급 방식 = 본인 희망 · 워홀 甲 · 2개월 이내 丙 · 세무사용 甲欄/丙欄 명세 출력 · 수당 칸을 残業手当 · 週末手当 · 特別手当 ·
  前月調整額(몇 월분 필수)으로 나눔 · 사회보험은 雇用保険만(내년부터) · 住民税 안 뗌.
- 워크플로우 `docs/product/40-part-time-payroll-workflow.md` — 급여 회차 상태(근태 마감 → 급여 준비 → 専務 · 社長 결재 → 지급 중 → 지급 완료 → 세무사 송부) ·
  사람별 할 일 · 한 달 일정(10일 지급) · 확인 필요 조건 · 결재 뒤 변경 시 결재 풀림 · 지급 뒤 오류는 다음 달 前月調整 · 예외 표.
- 재류카드 · 가타카나 이름 기획 `docs/product/41-residence-card-workflow.md` — 가입(온보딩) 때 가타카나 이름 · 국적 · 재류카드 앞뒤 사진 · 카드 정보 받기,
  관리자 확인, **A4 한 장 인쇄(실제 카드 크기, 여러 명 한 번에)**, 만료 표시, 새 권한 키 `staff_documents.view`, 비공개 버킷, 퇴사 3년 뒤 삭제. 급여(39 · 40)보다 먼저. 구현 전.

## 2026-10-22 — 알바 급여 엑셀 전체 점검 · 설계서

- 지금 쓰는 급여 엑셀(시트 10개 · 수식 약 1.2만 칸)을 전부 점검해 `docs/product/38-part-time-payslip-excel-spec.md` 로 정리 — 현금 / 이체 입력 · 명세서,
  추가 지급 칸, 원천세, 명세서 28행 칸 배치, 사장 확인표 · 支給確認一覧. 엑셀 자체 문제 9개(현금 5번째 명세서 `#REF!` 등) 사용자에게 알림. 구현은 보류.

## 2026-10-22 — 권한 없음 화면 Apple 스타일로

- PC 관리자 화면 권한 없음 · 메뉴 권한 없음을 카드 없는 가운데 정렬(아이콘 · 제목 · 설명), 로그아웃은 회색 캡슐, 로고는 왼쪽 위 작게. ko/ja/en.
  상세 `docs/product/05-admin-web-ia.md` 「권한 없음 화면」.

## 2026-10-22 — 운영 데이터 정리(계정 · 초대 코드)

- 조직 없는 계정 정리: 직원 1명을 Haru 오피스 관리자(월급제)로 넣고, 테스트 계정 1개 삭제. Haru 활성 13명, 심사용 「Foldy Demo」는 그대로.
- 초대 코드 초기화: 기존 4개 삭제 → 역할별 1개씩(아르바이트 · 아르바이트 리더 · 현장 관리자 · 오피스 관리자, 30일 · 10회). CS 관리자 · 대표 · 전무는 설계상 초대 코드 없음.

## 2026-10-22 — 게스트 피드백 = CS 관리자 · 권한 없음 안내 문구 · 로고

- 게스트 피드백 작성 · 관리 · 댓글의 역할 기본을 대표 · 전무 · CS 관리자로(오피스 · 현장 관리자 빠짐, 보기는 누구나) — `202610220002` 운영 적용.
- 권한 없음 안내 「대표나 전무에게」 → 「개발자에게」 요청(ko/ja/en). PC 권한 없음 화면 로고를 실제 로고(앱 아이콘 마크 + 굵은 sans)로.
- 권한 줄 물음표 설명(키마다 자세한 설명, ko/ja/en), 묶음은 처음에 전부 접힘.

## 2026-10-22 — 사용자 화면 권한 토글 묶음

- 권한 36줄을 기능별 8묶음으로 접고 펴기(켜진 수 / 전체 · 켜진 것만 보기), PC · 모바일 같이. 쓰는 화면이 없는 「건물 · 객실 관리」 토글은 숨김.
  ko/ja/en. 상세 `docs/product/27-permission-override-workflow.md` 맨 아래.

## 2026-10-22 — 아르바이트 요청 사진 업로드 버그

- 수리 · 분실물 · 주문 요청 사진 업로드가 DB 저장소 규칙에서 아르바이트만 막혀 있던 것 — 활성 멤버 누구나 올리고, 지우기는 내가 올린 것 또는 남의 요청 삭제 권한.
  공지 사진은 공지 작성 권한으로. `202610220001` 운영 적용. 상세 `docs/engineering/05-rls-permissions.md` 맨 아래.

## 2026-10-22 — 관리자 근태 액션 검토 · 수정 7건

- 급여 내보내기 교통비 0 원(권한 분리 회귀) · 퇴사자 마지막 달 마감 · 추가수당 불가 · 마감된 달 교통비 승인/다시 열기 · 정정 승인으로 운영일 밖 출근 시각 ·
  수동 정정으로 출근 시각 삭제 · 무효 복구의 자정 넘김 · 변경 기록 「퇴근 미기록」 글자. 상세 `docs/product/21-attendance-payroll-workflow.md` 맨 아래.

## 2026-10-21 — DB 규칙도 권한 키로 · 근태 설정 키

- 공지 · 게시판 · 버그 · 청소 · 린넨 · 요청 · 건물 운영 정보의 DB 보안 규칙을 역할 목록에서 권한 키로(`202610210007` 운영 적용) — 사람별 설정이 DB 에서도 적용.
  계정 · 조직 · 초대 코드 · 권한 표 · 예약 내부 메모는 그대로. 연차 기준일수 DB 함수도 리더 제외.
- 새 키 `attendance.settings`(출근 장소 · QR · 등록 기기, 기본 대표 · 전무). ko/ja/en.

## 2026-10-21 — PC 권한 없음 화면

- 관리자 웹 권한이 없으면 PC 에서 모바일 화면 대신 `/admin/no-access`(안내 + 로그아웃). 대시보드 안 메뉴 권한 없음은 공용 `AdminNoAccess` 카드
  (근태 처리 · 급여 · 시급 · 교통비 · 직원 상세 · 연차). ko/ja/en. 로컬 빌드 + 데모 계정으로 확인(리더 PC → 안내, 폰 → /mobile, 대표 → /admin).
  상세 `docs/product/05-admin-web-ia.md` 「권한 없음 화면」.

## 2026-10-21 — 권한: 리더 = 알바 기본 · 청소 배정은 사무실도

- 리더(`staff`) 역할 기본 = 아르바이트와 같음(청소 작업만) — 관리자 웹 · 공지 작성 · 업무일지 · 수리 상태 · 분실물 · 컴플레인 댓글은 사람마다.
- 청소 배정 기본에 오피스 관리자 추가(CS 제외). DB `202610210006` 운영 적용. 리더 3명은 기본으로 관리자 웹이 꺼짐 — 사무실 리더는 사람마다 켜야 함.

## 2026-10-21 — 권한: 역할 = 기본 틀, 대표 · 전무 · 개발자가 사람마다 켜고 끈다

- 새 권한 키 8개: 관리자 웹 · 근태 관리 · 급여 보기 · 급여 마감 · 시급/고용형태 · 교통비 · 연차 결재 · 분실물 (ko/ja/en). **근태와 급여 분리** —
  근태를 넘겨받은 리더에게 금액은 안 보인다(직원 상세 금액 칸 · 근태 탭 메뉴도 키대로).
- 급여 담당 · 연차 결재자 · 일일 보고서 표시 토글 제거(키 줄로 대신). 대표 · 전무도 키 정책과 무관하게 전부 켜고 끈다.
- 역할만 보던 게이트 27곳을 사람별 판정으로(토글이 실제로 먹게).
- DB 마이그레이션 `202610210005` 운영 적용(RLS 헬퍼 · 금액/교통비/분실물 정책 · 표시 → 부여 이전). 운영 DB 흉내 로그인 + 로컬 빌드 데모 계정으로 검증.
- 남은 것: 컴플레인 · 청소 · 게시판 등 일부 DB 규칙은 아직 역할 기준, 근태 QR 설정은 대표 전용. 상세 `docs/product/27-permission-override-workflow.md`.

## 2026-10-21 — 개발자는 역할 기본 기능도 사람마다 켜고 끈다

- 사용자 패널에서 개발자에게는 「역할로 받음 · 끌 수 없음」 줄과 개인 부여가 막힌 키도 토글이 열린다. 대표 · 전무는 키 정책대로.
- 판정(앱 `evaluateCapability` · DB `has_capability`)이 활성 부여 · 차단 행을 키 정책과 무관하게 따른다 — 마이그레이션 `202610210004` 운영 적용.
- 유지: 대표 · 전무 · 개발자는 차단 불가, 권한 관리 키(`systemOnly`)는 개발자도 못 건다, 자기 자신 지정 금지.
- 상세 `docs/product/27-permission-override-workflow.md` · `docs/engineering/05-rls-permissions.md` 맨 아래.

## 2026-10-21 — 역할을 바꾸면 역할 기본 권한만 남는다

- 아르바이트 리더로 바꾼 사람에게 연차 결재자 · 급여 담당이 남아 있었고, 시급제라 결재자 끄기도 막혀 있었다.
- 역할 변경 = 개인 부여 · 차단 회수 + 급여 담당 · 연차 결재자 끔(`setMemberRole`). 시급제는 결재자 켜기만 막음. 토스트 ko/ja/en.
- 운영 데이터: 대표 · 전무 · 활성 개발자 외 전원을 역할 기본으로 되돌림. 상세 `docs/product/27-permission-override-workflow.md` 맨 아래.

## 2026-10-21 — 역할 표시 이름 정리 · 시급제 = 아르바이트 · 아르바이트 리더

- 표시 이름만 변경(내부 이름 · 권한 그대로, ko/ja/en): `cs_staff` CS 관리자 · `field_manager` 현장 관리자(월급제) ·
  `staff` 아르바이트 리더(시급제) · `part_time_staff` 아르바이트(시급제). 초대 코드 분류 · 공지 대상 · 관련 안내 문구(「파트타임」 → 「아르바이트」)도 맞춤.
- 직원 목록 묶음: 현장 = `field_manager`, 아르바이트 = `staff` · `part_time_staff`.
- 시급제 판정 하나로(`isHourlyRole`, `part_time_staff` · `staff`): 연차 제외 · 청소 배정(기본 출근 9:45 · 월 비교표 포함 · 「알바 리더」 글자). 리더는 정직원이 아니라 시급제 알바(사용자).
- 운영 데이터(Haru): 박선철 · 지유진 `staff` → `field_manager`, 김은성 · 윤승해 · 정지훈 `office_admin` → `staff`.
  고용형태 이력 10/1 부터 — 위 3명 시급제, 나머지 월급제(김현준 테스트 시급 · 시급제 이력 삭제). **3명의 시급 금액은 아직 미등록.**
- 상세 `docs/product/01-user-roles.md` 「화면 표시 이름 · 급여 구분」.

## 2026-10-21 — 실제 테스트 전 운영 DB 정리 (테스트 데이터 삭제)

- 사용자 지시: Beds24 데이터를 뺀 업무 기록은 모두 테스트 데이터 → 깨끗한 상태에서 실제 테스트 시작.
- **Haru 조직의 업무 기록만** 삭제(한 트랜잭션): 근태(근무 · 휴게 · 정정 · 마감 · 추가수당 · 시도/변경 기록), 할 일 · 진행 기록,
  게시판, 공지, 연차 신청, 청소 기록 · 배정표, 린넨 반납, 분실물, 수리 보고, 발주, 교통비, 알림, 감사 로그, 버그 신고, 예약 내부 메모.
  첨부 사진 64개(`request-images` · `announcement-images` · `board-attachments` 의 Haru 경로)도 삭제.
- **남김:** 계정 · 역할 · 권한 · 초대 코드, 설정(QR 장소 · QR 코드 · 등록 기기 · 린넨 품목 · 청소 방 설정 · 자동화 규칙 · 팀 ·
  업무일지 보낼 시각 · 시급/고용형태 이력 · 연차 기준일수), Beds24 데이터, 리뷰, 채용 지원서 · 이력서, 요금 변경 · 자동화 실행 기록,
  방 막기 기록, 수기 예약 장부(`ops_manual_booking_requests` — Beds24 실제 예약과 연결, 중복 생성 방지). 심사용 「Foldy Demo」 조직은 손대지 않음.
- 실제 테스트 전 할 일: Haru 13명 중 11명이 시급 · 고용형태 미등록 → 출근할 사람은 첫 출근일 이전 날짜로 등록해야 급여 마감이 된다.

## 2026-10-21 — 요금 안전망: 건물을 나눠 돌고, 웹훅이 놓친 변경을 알린다

- 15분 요금 안전망(`/api/beds24/rates-sync`)이 10-19 · 10-21 에 504 로 실패(GitHub 메일) — 9건물 × 12개월을 한 번에 읽다
  Beds24 연결 지연(10초)이 겹쳐 60초 상한 초과. 이제 **가장 오래 안 읽힌 건물부터 3곳만** 읽는다(웹훅이 방금 읽은 건물은 뒤로).
- 안전망이 읽었는데 Beds24 가격이 우리 표와 달랐으면 = **웹훅이 놓친 것** → 워크플로 실패로 GitHub 메일. 실시간(웹훅)이 끊긴 순간을 잡는다.
- 새 표 `beds24_property_rates_state`(마이그레이션 `202610210001`). 상세 `docs/product/33-calendar-write-features.md` →
  「안전망은 건물을 나눠 돈다 · 웹훅이 놓친 변경 감지」.

## 2026-10-22 — 출시 점검: 오프라인 · 화면 모서리

- [x] **N6 오프라인 화면에 갇힘 — 진짜 원인** — 서비스 워커가 오프라인 화면을 원래 주소에 내보내 React 가 살아나지 못했고 자동 다시 불러오기가
  한 번도 안 돌았다(로컬 재현: 복귀 6초 뒤에도 그대로, 누를 것 없음). React 없는 맨 스크립트로 교체 — 기기 언어 하나 · 「다시 시도」 · 연결되면 복귀.
  SW 정적 캐시 v5(저장본 새로 받기). 로컬 확인: 복귀 뒤 원래 가려던 화면으로. 아이폰 재확인 남음.
- [x] **D2 앱 안 오프라인 표시** — 끊기면 셸 위 알약(ko/ja/en), 지금 화면은 그대로. 로컬 확인.
- [x] **스와이프 판 모서리 아이폰 기종별** — 화면 크기 · 배율 표(`iphoneScreenCorner`, 테스트 4개).
- [x] **폴드 · 태블릿 레일 · 사이드바 화면 전환 측정** — 레일 · 사이드바는 제자리, 본문만 바뀜. 진짜 화면의 「나타남」이 가끔 빠지던 것
  고침(그리다 버려진 셸이 판정을 써 버림 → `commitScreenEntrance`, 테스트 1개 추가). 700 · 1200 폭에서 매번 확인.
- [x] **사진 부드럽게 나타나기 공용** — 모바일 셸 · 시트 안 사진은 받아질 때까지 숨겼다 0.22초에 나타남(`ImageFadeIn`). 스크립트가 안 돌면
  평소대로 보이는 안전장치. 데모 데이터에 사진이 없어 넣은 사진으로 확인(느린 · 깨진 · 이미 받은 사진).
- [x] **햅틱 공용 규칙** — success · error · warning · light · medium 쓰임을 `haptics.ts` 머리 주석에 정하고, 저장하면서 진동이 없던 모바일 화면에
  맞춰 넣음(결과를 받는 곳 전부, redirect 폼은 화면 이동이 피드백). 실기기(앱 · Android)에서 느낌 확인 남음 — iOS PWA 는 진동 API 가 없다.
- H10 Android 서명은 설정이 이미 끝나 있다 — 남은 건 사용자의 키 만들기 · 백업(03 「Android 릴리스 서명」).
- [x] **앱으로 돌아오면 새로 고침** — 5분 넘게 나가 있다 돌아오면 서버 내용을 새로(`ResumeRefresh`), 그사이 새 배포면 통째로 다시 불러옴(입력 ·
  시트 중이면 안 함). 앱 · PWA · 브라우저 공통. 로컬 확인(1분 그대로 · 6분 새로 고침).
- [x] **접근성 점검** — axe 를 모바일 화면 54곳 × 3너비 + 화면 밖 요소 · 작은 글자 · 작은 누르는 자리 측정. 이름 없는 버튼 0곳. 고친 것: 닫힌 메뉴가
  화면 읽기에 그대로 읽힘(`inert`) · 숨긴 파일 입력칸 8곳 · 탭바 이름(「주요 탭」, ko/ja/en) · 일요일 빨강 등 글자 대비 4.5:1 · 시프트 달 이동
  화살표 44px. 남은 판단: 앱 글자 크기 0.85~1.15 배 제한(N14) — Apple 권장은 200%. 규칙은 16 「접근성 — 공용 규칙」.
- [x] **앱 아이콘 꾹 누르기 메뉴** — 출퇴근 · 할 일 추가 · 오늘 내 방(iOS `UIApplicationShortcutItems` · Android `shortcuts.xml`, ko/ja/en). 웹은
  정해 둔 3개만 연다(`nativeShortcutToWebPath`, 테스트 2개). Android 디버그 빌드 통과. 새 앱 빌드부터 보임.
- [x] **앱 오프라인 판정** — 앱에서는 OS 연결 상태(`@capacitor/network`)로 알약을 띄운다(iOS WebView 의 `navigator.onLine` 은 늦거나 틀림).
  옛 앱 빌드 · 브라우저는 그대로. 새 앱 빌드부터.
- [x] **에뮬레이터 확인(Android 디버그 빌드)** — 아이콘 메뉴 3개 등록 · 실행 중/꺼진 앱 모두 바로가기 화면으로 이동 · 모르는 id 는 무시.
- [x] **첫 실행 속도** — 4G · 느린 폰 조건(CPU 4배 느리게)으로 모바일 화면 6곳 + 로그인 측정. 글꼴을 모든 화면에서 5벌 미리 받던 것(154KB) →
  Geist 만(48KB, 고정폭 · 세리프는 쓰는 화면에서만) · 번역 사전을 3개 언어 다 합치던 것 → 쓰는 언어만 처음 쓸 때(앱 켤 때마다 약 60ms).
  첫 그림 0.9~1.1초 → 약 0.7초. **남은 큰 것**: 번역 사전 전체(3개 언어 · 관리자 문구 포함, 압축 287KB)가 모든 화면 스크립트의 절반 — 언어별로
  나누는 건 **출시 직전, 화면 개발이 끝난 뒤로 보류**(2026-10-23 사용자 결정 · 17 N20).
- [x] **큰 글씨 1.35 배** — 앱 글자 크기 상한 1.15 → 1.35(iOS 일반 최대). 42곳 × 3너비 점검, 탭바 · 판매 캘린더 표 · 연차 나눔 버튼은 원래 크기로
  고정(`data-text-fixed`), 가동률 · 매출 이름 줄바꿈, 연차 날짜 칸 여백. 두 플랫폼 모두 CSS 로 키움(Android 자체 확대는 끔). 새 앱 빌드 아니어도
  웹 배포로 바로 적용(TextZoom 플러그인은 이미 있음).
- [x] **새 작업 폼 「더보기」 줄 글자가 세로로 깨짐** — 에뮬레이터 확인 중 발견. 머리 줄 44px 아이콘 버튼과 클래스 이름(`tkw-more`)이 겹쳐 폭이
  44px 로 줄었다 → 폼 줄은 `tkw-moretog` 로 분리.

## 2026-10-21 — 네이티브급 움직임 점검 (앱 출시 전)

점검으로 찾은 5개(순서: 5 → 1~3 → 4). PWA 노치 띠는 그대로 둔다(일체형은 앱이 맡음).
- [x] **5. 시트를 내용에서 끌어 닫기** — iOS 처럼 내용이 맨 위일 때 아래로 끌면 시트가 따라 내려가 닫힌다(입력 중 · 가로 손짓 · 자기 제스처 요소 제외).
  `useSheetDragDismiss` `sheetRef`. 상세 `docs/product/16-mobile-navigation.md` 「Bottom Sheets — iOS-style Drag-to-Dismiss」.
- [x] **1. 스크롤 위치** — 점검 정정: 뒤로 오면 복원은 원래 되고 있었다(`SCROLL_POSITIONS`, 실측 129px → 129px). 대신 **앞으로 새로 연 화면도
  지난 위치로 내려가 있던 것**을 고쳐 맨 위에서 시작(복원은 뒤로 · 스와이프 · 탭 전환만).
- [x] **2 · 3 · 4. 탭바 고정 · 로딩 중 탭바 유지 · 상세로 누르자마자 이동** — 셸을 레이아웃으로 올리는 대신(67화면 · 스와이프 엔진이 걸린 큰
  구조 변경) 같은 효과를 작게: 전환을 **본문 칸에만**(탭바 · 위 줄은 같은 자리에 다시 그려져 고정돼 보임), 탭바 · 메뉴 이동은 밀지 않고 짧게
  나타남, 로딩은 **셸 자리 로딩**(탭바 그대로 · 본문에 로더), 하위 화면이 있는 폴더마다 `loading.tsx` 로 목록 → 상세도 누르자마자 밀려 들어옴.
  `template.tsx` 삭제. 로컬 빌드 + 데모 계정으로 실측(탭 전환 · 공지 상세 들어가기 · 뒤로). 실기기 손맛 확인은 남음.
  상세 `docs/product/16-mobile-navigation.md` 「Route transitions — 화면 전환」 · 「로딩 자리 셸」.
- [x] **스와이프 뒤로가기 120Hz 점검 (A안)** — 아이폰 홈 화면 PWA 에서 「60Hz 보는 느낌」. 원인은 iOS 가 JS 움직임을 60Hz 로 돌리는 것(웹에서 못 끔).
  놓은 뒤 움직임을 시스템 합성기로(`translate` → `transform`) · 미는 동안 다시 복제 안 함 · 앱 `Info.plist` 120Hz 키. 손가락 따라가는 동안은
  여전히 60Hz — 실기기 확인 후 거슬리면 B안(가로 스크롤로 미는 시험판). 상세 16번 「120Hz 점검」.
- [x] **누름 반응 공용 규칙** — 모바일 셸 · 시트 안 링크 · 버튼이 누르는 동안 옅어짐(50ms 지연 · 가장 안쪽만 · 밀거나 끄는 동안 끔), `globals.css` 한 곳.
  로컬 빌드로 공지 · 요청 · 할 일 화면에서 확인(10ms 엔 그대로, 150ms 에 옅어짐, 제스처 중엔 없음). 실기기 손맛 확인은 남음. 상세 16번 「누름 반응 — 공용 규칙」.
- [x] **토스트 공용 움직임** — 점검 정정(등장은 셋 다 있었음). 모양은 화면마다 두고 **사라질 때 살짝 내려가며 흐려짐 · 옆/아래로 밀어 치우기**를
  `useToastMotion` 하나로, 모바일 토스트 6곳(할 일 · 판매 캘린더 · 자동화 · 사용자 관리 · 게시판 상세 · 신고). 로컬 빌드로 게시판 알림 사라짐(180ms)
  · 할 일 되돌리기 토스트 끌기 · 제자리 · 되돌리기 동작 확인(데모 데이터 그대로). 실기기 손맛 확인은 남음. 상세 16번 「토스트 — 공용 움직임」.
- [x] **메뉴 끌어 닫기** — 열린 왼쪽 메뉴를 왼쪽으로 밀면 따라 밀리고 30% · 빠른 튕김이면 닫힘(`useDrawerDragClose`). 로컬 빌드로 폰 · 폴드 폭 확인.
- [x] **즉시 반영 · 줄 접힘** — 조사해 보니 할 일 · 알림 · 게시판 반응 · 근무 신청은 이미 됨. 남은 곳: 연차 임시저장 삭제(바로 접힘, 공용
  `.row-collapse`) · 불만 해결/다시 열기(`useOptimistic`). 데모 계정에 불만 · 임시저장이 없어 이 둘은 브라우저 확인 못 함(빌드 · 타입만).
- 네이티브 점검 목록 끝. 남은 건 실기기 손맛 확인(시트 끌어 닫기 · 전환 · 스와이프 120Hz · 누름 · 토스트 · 메뉴), 필요하면 스와이프 B안.

## 2026-10-21 — 근태 디버깅 2: 시급 · 고용형태가 빈 근무가 0원으로 마감되던 것

- 시급 · 고용형태 등록이 첫 출근보다 늦으면 그 사이 근무가 0원인 채 마감까지 통과됐다. 이제 그런 근무가 있으면 **마감을 막고**
  급여 패널에 건수 + 시급 설정 링크를 띄운다. 풀 방법으로 **앞쪽 빈 날 채우기**를 허용(지난달 1일부터, 값이 없는 날만, 마감된 달 제외 —
  기존 금액은 안 바뀜). 상세 `docs/product/21-attendance-payroll-workflow.md` → 「시급 · 고용형태가 빈 근무」.

## 2026-10-21 — 근태 디버깅: 퇴근 미기록이 며칠짜리 근무로 저장되던 것

- 실데이터에서 9/10 → 10/16 **866시간** 등 6건 발견 — 퇴근을 잊은 다음 날 홈이 어제 근무를 「근무 중」으로 띄우고 퇴근 버튼만 보여 줬다.
  기준을 **자정**으로 확정(근무는 자정을 넘기지 않음): 지난 운영일 `open` 근무는 홈에서 근무 중이 아니고, 퇴근은 거절 → `abandoned` →
  정정 요청으로 안내. 휴게 · 18:30 리마인더는 오늘 근무에만. 퇴근 · 출근 두 번 누름 처리, 앱 홈 인사말 상태도 고침.
- 이미 생긴 6건과 지금 열린 1건(10/15)은 관리자 근태 화면에서 정리할 대상(데이터는 건드리지 않음).
  상세 `docs/product/21-attendance-payroll-workflow.md` → 「퇴근 쪽 구멍 — 866시간 근무」.

## 2026-10-20 — 화면 스와이프 뒤로가기 다듬기 (앱 출시 전 점검)

- 점검 측정 후 전부 고침: 놓은 뒤 손가락 속도 이어받기(전엔 첫 프레임 77px 튐) · 미는 동안 둥근 판(인스타그램) · 검색칸 입력이 스와이프를
  끄지 않음 · 새로고침 뒤에도 아래에 이전 화면(sessionStorage) · 알림 · 링크로 바로 들어온 화면은 위 화면으로(Android 뒤로가기 버튼도) ·
  태블릿 넘어가는 거리 상한 220px · 이동 조금 일찍 · 손가락에 붙기. 실기기 손맛 확인은 남음. 상세 `docs/product/16-mobile-navigation.md`.
- Android 앱: 시스템 가장자리 제스처를 **예측 뒤로가기**로 받아 같은 엔진으로(`PredictiveBackPlugin`) — 가장자리에서 밀어도 손가락을 따라 밀림,
  홈에서는 OS 「홈으로 나가기」 미리보기. 새 앱 빌드(디버그 APK 컴파일 확인)부터 적용.

## 2026-10-20 — 청소 「기타」 다시 그림 (HIG 2차)

- `/mobile/cleaning` 아래 「기타」 — 화이트 리디자인 때 빠져 옛 유리 드롭다운 · 파랑 버튼이 남아 있던 곳. 화면엔 「다른 객실 고르기 ›」 한 줄,
  고르기는 공용 아래 시트: 건물 글자 탭(마지막 건물 기억) · 객실 번호 버튼(층 묶음 없음) · 작업 나눔 3칸 · 「{객실} 청소 시작」.
  이미 청소 목록에 잡힌 방 · 오늘 시작한 방은 흐리게 · 못 누름. 새 문구 ko/ja/en. HIG 캔버스 A2CleanMan3-*. 상세 `docs/product/07-cleaning-workflow.md`.

## 2026-10-20 — 시프트 신청 · 청소 배정 기획 시작

- Hotelsmart 의 청소 배정(시프트 신청자 → 체크아웃 객실)을 Foldy 로 옮기기로 하고 기획 초안 작성 — `docs/product/37-cleaning-shift-assignment.md`.
  체크인(여관업법 · 태블릿)은 Hotelsmart 유지. 「월말 = 사람 정하기, 매일 = 방 자동 나누기」로 분리. 코드 미착수, 「정할 것」 답을 받는 중(2026-10-20 Q1 · Q2 · Q3 · Q4 · Q7 · Q9 · Q8 · Q11 · Q13~Q16 반영 — 배정 = 확정, 매일 추가 배정이 본업, 셋팅 제외, 동시 수정은 방 단위 저장 + 중복 금지, 한 방 여러 명 · 견습, 메인 건물, 방 수 ↔ 급여 비교(나눠 세기), 동료 보기는 내 배정일 중 오늘 · 내일, 신청자 목록 상태 표시, 안 된 방은 다음 날 계속 · 미루기 · 강제완료, 견습 확인).

## 2026-10-20 — HIG 다듬기 2차 · 모바일 판매 캘린더 2(시트)

- 가격 · 최소숙박 · 차단 · 수기 예약 · 예약 상세 · 객실 옮기기 · 범위로 고르기 · 차단 정보 시트 크기 다듬기 — 제목 17/600 · 설명 15 · 작은 글자 13 ·
  고르는 버튼 15 · 목록 줄 44/15(선은 줄 사이에만) · 확인 줄 44/15 · 나눔 36(누르는 자리 44) · 요일 44 · 바닥 버튼 50/17 · 흐린 글자 진하게.
  HIG 캔버스 A2Sheet-*. 상세 `docs/product/33-calendar-write-features.md` 「HIG 다듬기 2차」 → 「시트」.

## 2026-10-20 — HIG 다듬기 2차 · 모바일 판매 캘린더 1(본 화면)

- `/mobile/ops/calendar` 본 화면 크기 다듬기 — 건물 탭 · 기간 · 도구 줄 15 · 범례 13 · 요일 · 빈 방 · 평균가 11 · 최소숙박 11 진하게 · 칸 세로선 없앰 ·
  막대 11 · 묶음 머리 15/600 · 선택 도구줄 15 · 버튼 50 · 반영 알림 44/15. 가격 11 · 칸 폭 46 그대로. 시트는 다음 차례. HIG 캔버스 A2Sales-*.
  상세 `docs/product/33-calendar-write-features.md` 「모바일 판매 캘린더」 → 「HIG 다듬기 2차」.

## 2026-10-20 — 채용 지원서 보기

- `/admin/recruit` 상세 패널 위 인쇄 왼쪽에 「지원서 보기」 — 인쇄용 A4 지원서를 가운데 큰 창에 그대로 띄운다(창 안에서 인쇄도). 프린터가 없으면
  종이 모양 지원서를 볼 방법이 없었다. 인쇄 시트와 한 컴포넌트 · 한 CSS. ko/ja/en `wView` · `wPrintShort`. 시안 없이 진행(사용자 지시).
  상세 `docs/product/30-recruit-workflow.md` 「지원서 보기」.

## 2026-10-20 — 아라키초A 601호 연동

- Beds24 새 객실 `601`(745422, 파는 쪽 2박) · `601_2`(745475, 99박 = 끔, 가격은 601 을 따름)을 `rooms` 에 넣고 최소 숙박 · 상태 · 요금 12개월을 맞췄다.
  방 마스터 백필은 꺼 둔 방을 뒤집어서 쓰지 않았다. 도어 비밀번호는 나중에. 순서 `docs/engineering/01-beds24-integration.md` 「기존 건물에 새 객실 넣기」.

## 2026-10-20 — HIG 다듬기 2차 · 모바일 룸 링크

- `/mobile/room-links` 크기 다듬기 — 아래 줄 15 · 건물 탭 15 · 건물 이름 22 · 주소 15 · 링크 글자 15 · 객실 아래 줄 13 · 복사 15 · 상세 객실 28/34 ·
  유닛 17/600 · 작은 글자 13 · 큰 복사 50 · 메모 15. 기능 · 배치 그대로. HIG 캔버스 A2Links-*. 상세 `docs/product/35-room-links.md` 「모바일」 → 「HIG 다듬기 2차」.

## 2026-10-20 — HIG 다듬기 2차 · 모바일 자동화

- `/mobile/ops/automation` 크기 다듬기 — 상태 줄 15 · 오늘 발송 17/600 높이 44 · 타임라인 15 · 「Slack」 묶음 13 진한 회색 · 줄 선은 줄 사이에만 · 켜짐 15 ·
  상세 제목 28/34 · 스위치 51×31 · 탭 15 밑 선 없음 · 언어 나눔 36 · 버튼 50 · 실행 기록 16/13/15 · 설정 · 담당자 작은 글자 13. HIG 캔버스 A2Auto-*.
  상세 `docs/product/36-automation-control.md` 「모바일 자동화」 → 「HIG 다듬기 2차」.

## 2026-10-20 — HIG 다듬기 2차 · 모바일 매출

- `/mobile/ops/revenue` 크기를 가동률과 맞춤 — 아래 줄 15 · 달 이동 누르는 자리 44 · 총매출 이름 · 아래 줄 15 · 숫자 넷 13/20/13 · 묶음 제목 17/600 높이 44 ·
  범례 · 달 13 · 가동률 % 11 · 채널 줄 16 · 건물 줄 16/13 · 선은 줄 사이에만 · 건물 막대 회색 바탕 뺌(1등 기준 상대 길이) · 시트 17/16. HIG 캔버스 A2Rev-*.
  상세 `docs/product/34-metrics-and-automation.md` 「모바일 매출」 → 「HIG 다듬기 2차」.

## 2026-10-20 — HIG 다듬기 2차 · 모바일 가동률

- `/mobile/ops/occupancy` 크기 다듬기 — 아래 줄 15 · 달 이동 누르는 자리 44 · 고리 132 → 152(영어 전년 표시가 고리에 안 닿게, 가운데 32) · 이름표 13 ·
  묶음 제목 17/600 높이 44 · 건물 줄 44/15 · 작은 글자 13 · 추이 11 · 달 시트 17/16. 기능 · 배치 그대로. HIG 캔버스 A2Occ-* (https://claude.ai/artifact/7Ccw2CDN1gaVY9eoxTAhUY).
  상세 `docs/product/34-metrics-and-automation.md` 「모바일 가동률」 → 「HIG 다듬기 2차」.

## 2026-10-20 — 업무일지 예약 보내기

- 투두 업무일지 시트에 「보낼 시각」(지금 바로 · 18/19/20시 · 직접) — 고른 시각에 서버가 Slack 으로 보낸다(앱이 꺼져 있어도). 예약됨 줄 · 예약 취소 ·
  바뀐 내용으로 예약 · 「완료 · 기록」 날짜 줄의 「19:00 예약 / 보냄 / 보내지 못함」. 버튼 순서: 복사 왼쪽 회색 · 보내기 오른쪽 보라.
- 표 `task_report_schedules` + pg_cron 매 분 틱(`/api/tasks/report-tick`, Vault 토큰) — 마이그레이션 `202610200005`(운영 DB 적용). 앱 알림은 「막바지 일괄」 규칙으로 보류.
  시안 https://claude.ai/artifact/SL1oygg2h9bs8CLpCJzjtC. 상세 `docs/product/18-todo-task-workflow.md` 「업무일지 예약 보내기」.
- PC 대시보드(`/admin/tasks`) 업무일지 창도 같은 예약 — 아래 한 줄(보낼 시각 칩 · 전체 복사 · 보내기, 닫기 글자 버튼 뺌) + 칩 위 작은 창(← → · Space · Esc),
  예약됨 줄 · 날짜 줄 표시. 시안 https://claude.ai/artifact/N2XxQQtMQZA3NQqgBsHVBD.
- 수정: 예약이 저장되지 않던 문제 — 표에 service_role 권한이 없었다(`permission denied for table task_report_schedules`). 마이그레이션 `202610200006`(운영 DB 적용).
- 2차: 보낼 시각 **1분 단위 직접 입력** — 「오늘 [시]:[분]」 칸(키보드 숫자 · ↑↓ · Enter / 마우스 ▲▼ 꾹 · 휠), 빠른 선택에 30분 뒤 · 1시간 뒤, 지난 시각은 칸 아래 이유, 예약됨 줄에 남은 시간 + 시각 바꾸기 · 예약 취소(확인 없이 + 되돌리기). PC · 모바일 공용 `report-time-field.tsx`. 시안 HBVDqUS4(PC) · R1dhvKv7(모바일).
- 3차(2차가 불편해서 교체): 모바일은 「보낼 시각」 한 줄 + 시각 시트(빠른 선택 · 시/분 휠 `report-time-wheel.tsx`, 키패드 없음, 지난 시각은 멈추면 가장 이른 시각으로), PC 는 칸 하나 + 15분 목록(`report-time-combo.tsx`, 「1837」 「6시 반」 「30분 뒤」 다 알아들음). `report-time-field.tsx` 삭제. 공용 BottomSheet 는 겹쳤을 때 Esc 가 맨 위 시트만 닫는다. 시안 JnZtYSQ8(모바일) · 7SR7V8Ja(PC).

## 2026-10-20 — 채널 예약도 날짜 변경 · 객실 이동 때 날짜 변경

- 예약 수정(PC · 모바일)과 객실 옮기기(PC 패널 · 꾹 끌기 · 모바일)에서 Airbnb · Booking.com 예약도 날짜를 바꾼다. 날짜 칸 위에 「Beds24 · 캘린더만 바뀌고 {채널} 예약 내용은 그대로(조기 퇴실로 남은 밤 열기)」 안내, 끌기 확인 상자도 같은 안내. Airbnb 가 다시 덮는지 실측 필요. 서버 잠금(`channel_locked`) 제거 · 테스트 갱신.
- 같은 날 먼저 만든 「가격 수정 범위(기간 · 요일 · 객실)」는 요청을 잘못 이해한 것이라 되돌렸다(`95f103c9`).

## 2026-10-20 — 권한 정리 ⑤: 판매 캘린더 「바꾸기」 분리 · 건물 단위 권한은 설계만

- `ops_calendar.write`(기본 대표 · 전무 = 지금과 같음) — 없으면 판매 캘린더 보기 전용(PC · 모바일), 쓰기 서버 액션 `forbidden`. 마이그레이션 `202610200004`.
  처음엔 하지 않기로 했다가 같은 날 사용자가 「미래를 위해 안전」하게 하기로 바꿈. 상세 `docs/product/32-ops-admin-area.md` 「진입점」.
- 건물 단위 권한 설계는 `14-permission-architecture.md` §10-1.

## 2026-10-20 — 권한 정리 ④: 변경 기록 · 비활성 때 개인 지정 회수

- 사용자 관리의 모든 변경(역할 · 상태 · 소속 · 플래그 · 개발자 지정 · 개인 부여/차단/회수 · 삭제)과 초대코드 변경을 `audit_logs` 에 남김(`src/lib/user-audit.ts`).
  멤버 상세(PC 패널 · 모바일) 맨 아래 「최근 변경」 10개.
- 비활성 · 삭제 때 그 사람의 이 조직 개인 부여 · 차단 전부 회수(`revokeAllMemberOverrides`) — 재활성해도 안 살아남. 확인 창 문구 ko/ja/en. DB 구조 변경 없음.
## 2026-10-20 — 이름 Foldy 로 · 푸시 검사(CI) · 비밀값 검사 · AI 스킬

- 깃허브 저장소 `Stay-Ops` → `Foldy`, Vercel 프로젝트 `stay-ops` → `foldy`. 앱 주소 `stay-ops-two.vercel.app` 은 새 도메인 살 때 한 번에 옮김.
- 새 워크플로 `ci.yml`(lint · 타입 · 테스트 · build, 푸시 · PR 마다) · `secret-scan.yml`(gitleaks) + `.gitleaksignore`(오탐 3건).
  상세: `docs/engineering/03-deployment-strategy.md` → 「저장소 · 프로젝트 이름과 푸시 검사」.
- AI 작업용 스킬을 사용자 전역(`~/.claude/skills`)에 설치: Supabase 공식 `supabase` · `supabase-postgres-best-practices`,
  Vercel `vercel-react-best-practices` — 마이그레이션 · RLS · 성능 작업 때 참고.

## 2026-10-20 — 권한 정리 ③: 흩어진 역할 목록을 권한 키로

- 기능 파일 15곳 남짓의 역할 목록 → 레지스트리 키 13개(`announcement.*` · `cleaning.*` · `linen.manage` · `property_info.edit` · `complaint.*` ·
  `request.delete_any` · `bug.review` · `board.manage`) + `roleCan` / `rolesWithCapability`. 동작 그대로(역할로만, 개인 부여 · 차단 닫힘),
  `role-matrix.test.ts` 가 옮기기 전 표를 못박음. 바뀐 건 개발자가 넷(공지 전체 관리 · 린넨 · 버그 검토 · 게시판 관리)에 새로 들어간 것뿐.
  사용자 화면 권한 목록에 「역할로 받음 · 끌 수 없음」으로 보인다. DB 사본 마이그레이션 `202610200003`. 상세 `docs/engineering/14-permission-architecture.md` §3-1-1.

## 2026-10-20 — 권한 정리 ②: 대표 · 전무는 사용자 관리에 기본으로

- `user.manage` 를 대표 · 전무에게 역할로(레지스트리 + `capability_roles` 마이그레이션 `202610200002`). 입장 판정이 그 조직 멤버십 역할로 레지스트리를 본다.
  위임(개인 부여)은 개발자만 그대로. 메뉴 「사용자」(PC · 모바일)도 대표 · 전무에게 보인다.

## 2026-10-20 — 권한 정리 ①: 전무 누락 · 주문 처리 불일치

- 전무가 빠져 있던 앱 역할 목록에 전무 추가: 공지 작성 · 청소(모바일 · 남의 기록) · 컴플레인 작성/관리 · 린넨 관리 · 버그 검토/알림 · 게시판 삭제 ·
  요청 「남의 것 삭제」 버튼. 회귀 테스트 `senior-director-parity.test.ts`.
- 주문 처리 권한 키에서 현장 관리자 제거(레지스트리 + `capability_roles` 마이그레이션 `202610200001`) — 문서 · 앱 · DB 트리거와 맞춤. 개인 부여는 그대로.

## 2026-10-20 — 모바일 사용자 관리

- `/mobile/users`(멤버 목록 · 검색 · 거르기 시트) · `/mobile/users/{id}`(연락처 · 역할 시트 · 소속 · 상태 · 권한 스위치 · 기한 줄(무기한 포함) · 삭제)
  · `/mobile/users/invites`(초대코드 만들기 · 복사 · 끄기 · 삭제). 폰 · 폴드 · 태블릿(목록 \| 상세 칸). 메뉴 「사용자」는 `user.manage` 만.
- 서버는 대시보드와 같다 — 데이터 `src/lib/user-management-data.ts`, 초대코드 본체 `src/lib/invite-codes-server.ts` 로 빼서 둘이 같이 쓴다.
  시안 https://claude.ai/artifact/UsmRsgn8tB5DGr4tDwaX7E. 상세: `docs/product/17-user-profile-directory.md` 「모바일 사용자 관리」.

## 2026-10-20 — 개인 권한을 무기한으로 줄 수 있다

- 사용자 콘솔 권한 줄의 기한 고르기 맨 앞에 「무기한」(켜기 · 끄기 둘 다). 예외성 권한 4개(주문 처리 · 수리 상태 변경 · 건물 · 객실 관리 ·
  일일 리포트 생성)도 기한 없이 줄 수 있다. 서버 `expiry_required` 거부 삭제, 레지스트리 `requiresExpiry` → `asksExpiry`. 기본 칩은 1개월 그대로.
  상세: `docs/product/27-permission-override-workflow.md` 머리말 · `17-user-profile-directory.md`.
- 모바일 사용자 관리 시안(새 캔버스) https://claude.ai/artifact/UsmRsgn8tB5DGr4tDwaX7E — 컨펌 대기, 기한 줄에 같은 「무기한」 반영.

## 2026-10-19 — 모바일 예약 옮기기: 날짜도 옮기기 · 되돌리기

- 판매 캘린더 모바일 「객실 옮기기」 시트에 날짜 줄 → 같은 시트 안 달력(체크인만 누르면 박수만큼 띠 · 빈 객실 없는 날 흐리게 · 다른 달로 넘김).
  직접 · 수기 예약만, 채널 예약은 「날짜 고정」. 날짜를 정하면 객실 목록을 그 날짜로 다시 확인. 폰 · 폴드 · 태블릿(가운데 카드) 같은 흐름.
- 완료 알림에 「되돌리기」(6초, 알약 아래 줄어드는 줄). 서버: `loadReservationMoveMonth`(달마다 막힌 체크인 날). 시안 https://claude.ai/artifact/2xEDVTLf9KbjQEDkPqKCCm.
  상세: `docs/product/33-calendar-write-features.md` → 「예약 옮기기」.

## 2026-10-19 — 빠른 진입에도 로고가 보이게 (모바일 · PC)

- 같은 날 두 번째부터의 진입(흰 바탕 0.3초)이 흰 화면 위라 안 보였다(아이폰 홈 화면 앱에서 사용자 지적). 이제 이미 모인 로고를 가운데 약 0.4초 →
  모바일은 다가오며 흐려지고, PC 는 사이드바 로고 자리로 날아가 앉는다(`.spl--quick` · `.aden--quick`). 하루 첫 실행 · 로그인 직후의 긴 모션은 그대로.
- 아이폰 시작 이미지를 흰 바탕 · 로고 110pt 정가운데로 다시 만듦 — 웹 진입 로고와 같은 자리 · 크기(헤드리스 크롬으로 위치 일치 확인). 설치된 기기는 다시 추가해야 바뀔 수 있다.

## 2026-10-19 — 배포 뒤 첫 실행에 진입 모션이 두 번 뜨던 것 (서비스 워커)

- 증상: Edge 에 설치한 「Foldy Admin」을 켜면 진입 모션이 연달아 두 번. 원인: SW 가 저장해 둔 **옛 배포의 화면**을 먼저 그림 →
  `sw-nav-fresh` 의 `router.refresh()` 에서 Next 가 빌드 차이로 페이지를 통째로 다시 불러옴 → 진입 스크립트가 다시 돎. 옛 화면 안의 진입 코드도
  저장 당시 버전이라 「진입 모션 줄이기」(3020f064) 이전 사본이면 첫 번째는 늘 긴 로고 모션이었다.
- 수정: 배포마다 이름표(`VERCEL_DEPLOYMENT_ID` → 커밋 → `dev`)를 문서 헤더 `x-foldy-build` 와 정적 `/api/build` 로 낸다(`next.config.ts`).
  SW 는 저장본을 그리기 전에 `/api/build` 를 묻고(1.5초 한도), 다르면 저장본 대신 새 문서를 기다린다. 못 물으면(오프라인 · 느림) 예전처럼 저장본.
- 확인: 프로덕션 빌드 2개(이름표 다름)로 헤드리스 크롬 — 같은 배포면 저장본 1회, 배포가 바뀐 뒤 첫 실행은 새 문서 1회(다시 불러오기 없음).
- 이 수정이 올라가는 배포 자체는 `sw.js` 가 바뀌어 새 SW 설치 → 한 번 새로고침될 수 있다(그다음부터 해당 없음).

## 2026-10-20 — HIG 다듬기 2차: 예약 캘린더 (시안 A2Cal-* · 지금 A2CalNow-*)

- 건물 이름 큰 제목 34 · 달 이동은 위 줄 오른쪽 · 나눔 버튼 36/15 · 격자 날짜 15 · 막대 13 · 리스트 고르기 44/15(밑 선 없음) · 줄 16/13 ·
  상세 28/20/17/16 · 지도 링크 15(44) · 건물 고르기 16/13 · 지도|목록 36/15. 상세 15번 「HIG 다듬기 2차」. 모바일 2차 다듬기 마지막 화면.

## 2026-10-20 — HIG 다듬기 2차: 린넨 반품 (시안 A2Linen-* · 지금 A2LinenNow-*)

- 건물 이름 큰 제목 34 · 위 줄 · 장부 보기 15 · 기록 줄 16/13 · 상세 · 등록 16 · 작은 안내 13 · 장부 버튼 15. 상세 19번 「HIG 다듬기 2차」.

## 2026-10-20 — HIG 다듬기 2차: 버그 신고 (시안 A2Bug-* · 지금 A2BugNow-*)

- 「+ 신고」 꽉 찬 버튼 → 제목 아래쪽 보라 글자 버튼 · 위 줄 15 · 줄 사이에만 선 · 줄 16/13 · 상세 본문 16 · 상태 · 지우기 15 · 확인 버튼 50 · 사진 ✕ 44. 상세 25-bug 「HIG 다듬기 2차」.

## 2026-10-20 — HIG 다듬기 2차: 제안함 (시안 A2Sugg-* · 지금 A2SuggNow-*)

- 위 줄 · 고르기 15 · 줄 사이에만 선 · 줄 13/16 · 상세 본문 16 · 수정 · 삭제 44 · 댓글 제목 17 · 댓글 15/13 · 「⋯」 44. 상세 22번 「HIG 다듬기 2차」.

## 2026-10-20 — HIG 다듬기 2차: 게스트 피드백 (시안 A2FB-* · 지금 A2FBNow-*)

- 기간 줄 · 지금 가져오기 44 · 나눔 버튼 · 고르기 15 · 줄 사이 선 글자 시작점부터(리뷰 56 · 수동 19) · 리뷰 줄 13/16/15 · 묶음 제목 17 · 수동 줄 16/13. 상세 25-complaint 「HIG 다듬기 2차」.

## 2026-10-20 — HIG 다듬기 2차: 급여 (시안 A2Pay-* · 지금 A2PayNow-*)

- 큰 제목 34/700 · 금액 위아래 15 · 가리기 44 · 묶음 제목 17 · 줄 사이에만 선 · 줄 16/13 · 차트 글자 바닥 11 · 막대 굵기 정수(6 / 10) + 칸 폭 정수 내림(JS). 상세 24번 「HIG 다듬기 2차 — 급여」.

## 2026-10-20 — HIG 다듬기 2차: 근무 기록 · 정정 요청 (시안 A2AttHist-* · A2AttCorr-*)

- 큰 제목 34/700(정정 요청 상태 포함) · 달 넘기기 44(급여 화면 공용) · 날짜 묶음 제목 17 · 줄 사이에만 선 · 줄 16/13 · 정정 입력 글자 16 · 칸 50 · 사유 칩 44 · 옅은 보라 선택. 상세 24번.

## 2026-10-20 — HIG 다듬기 2차: 교통비 정산 (시안 A2Trn-* · 지금 A2TrnNow-*)

- 큰 제목 34/700 · 「+ 추가」 44 · 줄 사이 선 줄 사이에만 · 줄 16/13 · 합계 · 안내 15 · 태블릿 추가 버튼 50 · 오른쪽 제목 17/600. 상세 24번 「HIG 다듬기 2차 — 교통비 정산」.

## 2026-10-20 — HIG 다듬기 2차: 출근자 명단 (시안 A2Roster-* · 지금 A2RosterNow-*)

- 큰 제목 34/700 · 아래 줄 15 · 날짜 화살표 · 오늘 · 전화 44 · 줄 사이 선 글자 시작점 50부터 · 이름 16/500 · 13 · 태블릿 달력 44 · 날짜 16. 상세 24번 「HIG 다듬기 2차 — 출근자 명단」.

## 2026-10-20 — HIG 다듬기 2차: 연차 신청서 · 신청 내역 · 캘린더 (시안 A2LeaveForm-* · A2LeaveHist-* · A2LeaveCal-*)

- 연차 홈 규칙을 연차 화면 공용으로 올림. 신청서 입력 글자 16(iOS 확대 방지) · 칸 50 · 종류 · 단위 칩 → 나눔 버튼 · 작은 글자 13, 내역 탭 44 · 탭 아래 선 없음, 캘린더 달 넘기기 44 · 날짜 16.
- 요청 목록 종류 탭 아래 선도 함께 뺌(같은 탭 모양 맞춤). 상세 24번 · 08번.

## 2026-10-20 — HIG 다듬기 2차: 연차 홈 (시안 A2Leave-* · 지금 A2LeaveNow-*)

- 줄 사이 선 줄 사이에만 · 묶음 제목 17 · 줄 16/13 · 큰 숫자 주변 15 · 링크 · 「전체」 누르는 자리 44. 연차 홈만(`.lvw--home`) — 캘린더 · 내역 · 신청서는 다음 시안. 상세 24번 「HIG 다듬기 2차 — 연차 홈」.

## 2026-10-20 — HIG 다듬기 2차: 직원 목록 (시안 A2Dir-* · 지금 A2DirNow-*)

- 줄 사이 선 글자 시작점 52부터(태블릿 62) · 묶음 제목 17 · 이름 16/500 · 「나」 상자 없는 보라 글자 13 · 검색 지우기 44 · 위 줄 · 빈 화면 · 폴드 번호 15 · 프로필 버튼 50 · 정보 줄 15/16. 상세 17번 「Mobile directory」.

## 2026-10-20 — HIG 다듬기 2차: 공지 · 게시판 (시안 A2Notice-* · A2Board-* · 지금 *Now-*)

- 공지: 줄 사이 선 글자 시작점 20부터 · 날짜 묶음 제목 17 · 줄 16/13 · 위 줄 15 · 사진 표시 18 · 팝업 체크 15. 상세 11번 「HIG 다듬기 2차」.
- 게시판: 줄 선 그대로(글자 시작점 0) · 태그 탭 44/15 · 작성자 15/13 · 제목 17 · 본문 15 · 반응 칩 누르는 자리 44 · 더 보기 50 · 상세 본문 16 · 「⋯」 44. 상세 23번 「HIG 다듬기 2차」.

## 2026-10-19 — HIG 다듬기 2차: 요청 목록 (시안 A2Req-* · 지금 A2ReqNow-*)

- 줄 사이 선 공용 규칙(글자 시작점 44부터, 줄 사이에만) · 날짜 묶음 제목 17 · 줄 16/13 · 탭 · 토글 · 기간 · 휴지통 누르는 자리 44 · 위 글자 15. 상세 08번 「HIG 다듬기 2차」.

## 2026-10-19 — HIG 다듬기 2차: 알림 (시안 A2Notif-* · 지금 A2NotifNow-*)

- 모바일 알림 화면 글자 단계: 줄 16/15/13 · 날짜 묶음 제목 17 · 위 줄 · 탭 15 · 체크 24 · 버튼 50. PC 종 팝오버는 그대로. 상세 14번 「HIG 다듬기 2차」.

## 2026-10-19 — HIG 다듬기 2차: 청소 (시안 A2Clean-Phone · Fold · Tablet)

- 링 200 · 두께 10 · 시간 34(1시간 넘어도 링에 안 닿게), 구역 사이 줄 → 17 제목 + 여백, 목록 16/13 · 줄 60, 시작 버튼 · 날짜 이동 · 내 기록 누르는 자리 44, 셋팅 대상 숫자에 ›. 상세 07번 「HIG 다듬기 2차」.

## 2026-10-19 — HIG 다듬기 2차: 근태 홈 (시안 A2Att-Phone · Fold · Tablet)

- 링 240 · 두께 12 · 가운데 시간 34(숫자가 링에 닿지 않게), 방법 색 알약 → 회색 글자 한 줄, 버튼 50, 바로가기 제목 17 · 줄 16/13 · 오른쪽 › · 구분선 공용 규칙(48부터).
- 태블릿 가로: 제목 아래 두 칸 같은 폭(왼쪽 링 · 버튼 | 오른쪽 바로가기 + 오늘 기록), 폴드 520px. 상세 24번 「HIG 다듬기 2차」.

## 2026-10-19 — 구분선 헤어라인 (모든 화면 공용)

- 가로 구분선을 전부 `0.5px solid var(--separator)`(`#E4E3E9`)로 — CSS 가로선 391곳 · 가상 요소 선 6곳 · Tailwind `border-t/b` · `divide-y` 27곳.
  네 변 테두리(칸 · 입력칸 외곽선)는 그대로. 「1px 은 굵다」 · 「모든 페이지에서 공통으로」(사용자 2026-10-19). HIG 캔버스 시안 25장도 같은 값.

## 2026-10-19 — HIG 다듬기 2차 (구분선 하나 · 큰 제목 · 채운 탭 아이콘)

- 1px 가로선 색을 `--separator` 하나로(CSS 56개 파일 · TSX 포함 215곳 + 지역 변수 11곳). 아이콘 · 고리 앞의 줄은 글자 시작점부터(투두 · 시트 동작 목록 · 알림 · 홈 기록).
- 셸: 위 줄 「Foldy」 제거, 큰 제목이 사라지면 가운데 작은 제목. 목록 첫 화면 제목 34/41(16개 화면 + 홈 인사말).
- 하단 탭 · 레일 · 사이드바 공용 아이콘(`nav-glyphs.tsx`), 고른 항목 채운 아이콘. 사이드바 줄 44px · 15px.
- 투두: 고리 24 · 줄 제목 16 · 설명 13 · 섹션 17 · 탭 15/44. 홈: 타이머 52 · 체크인/아웃 34 · 빠른 실행 58 · 기록 16/13.

## 2026-10-19 — HIG 다듬기 (글자 대비 · 접근성 설정 · 버튼 둥글기 · 누르는 영역)

- 글자용 옅은 회색 → `--text-3` `#6F6C7C` · `--text-done` `#76737F`(CSS 63개 파일 400곳 · TSX 10개). 탭 개수 숫자도 `--text-done`.
- `globals.css`: 「대비 높이기」 · 「투명도 줄이기」 대응. 버튼 둥글기 84개 규칙 정리(작은 10 · 큰 14).
- 투두 지연 머리 「날짜 다시 정하기」 + 「⋯」 시트(일정변경 · 선택 · 지난 미완료 삭제 → 확인), 버튼 누르는 영역 44px. 모바일 홈 상태 · 공지 알약 제거.
- 글자 크기 설정은 기존 `@capacitor/text-zoom`(0.85~1.15) 유지. 시안: 별도 캔버스 「Foldy HIG 다듬기 시안」.

## 2026-10-19 — 판매 캘린더 예약 옮기기

- 같은 예약의 객실(직접 · 수기는 날짜도)을 바꾼다 — Beds24 `POST /bookings` 로 같은 예약 수정(지우고 새로 만들지 않음). 같은 건물만, 채널 예약은 날짜 고정,
  예약 · 차단 있는 자리 금지, 수기 예약과 같은 줄 잠금 + Beds24 가용 재확인 + 다시 읽어 확인. 문서 33 「예약 옮기기」.
- PC: 예약 상세 패널 「객실 옮기기」(방법 1) · 예약바 꾹(0.4초) 눌러 끌기 → 놓은 자리 확인(방법 2) · 옮긴 뒤 되돌리기 알림. 모바일 · 폴드 · 태블릿: 시트에서 객실만.
- 실제 Beds24 시험(시험 예약 하나 옮기기)은 아직 — 결과를 문서 33 에 적을 것.

## 2026-10-19 — PC 업무일지 창이 조작되지 않던 것

- 투두 PC 「완료 · 기록」의 업무일지 창이 열리기는 하지만 체크 · 입력 · 복사 · Slack · 닫기가 전부 안 눌렸다. 창을 감싸는 `.day-wrap` 은
  클릭을 통과시키고 안의 `.pop` 만 받는데, 2026-10-15 화이트 리디자인에서 창을 `.atw-rpt` 로 다시 그리며 `.pop` 이 빠졌다 → 뒤 배경막이 받음.
  `.adm .day-wrap .atw-rpt { pointer-events: auto }`(admin-tasks-white.css). 같은 틀의 다른 창 3개(새 프로젝트 · 확인 · 반복 삭제)는 `.pop` 이 있어 정상.

## 2026-10-19 — 하단 시트 전부 공용으로

- 공용 `BottomSheet` 를 쓰지 않고 따로 짠 시트 3곳(할 일 컨텍스트 연결 · 사진 목록 · 모바일 예약 캘린더 예약 상세)을 공용으로 바꿨다.
  태블릿 가로 가운데 카드 · 끌어 닫기 · 바탕 잠금 · Esc 가 다른 67곳과 같다. 문서 16 「손으로 만든 시트 0곳」.

## 2026-10-19 — 점검 목록 버그 · 보안 수정 (18건 중 17건 + 남은 작업)

- **보안**: 채용 이력서 복사 SSRF 차단(채용 버킷 Firebase 주소만 · 리다이렉트 안 따름 · 20초 · 10MB), 채용 전량 동기화는 크론 비밀값 필요.
  사용자 콘솔 — 대표 · 전무 계정은 그 조직의 대표 · 전무 · 개발자만, 개발자 계정은 개발자만 변경, 마지막 활성 대표 보호,
  삭제는 이 조직 멤버십만(다른 조직 멤버십 없을 때만 계정 삭제), 로그인 차단은 어느 조직에도 활성 멤버십이 없을 때만(`user-management-guard.ts`).
  건물 정보(출입 비밀번호) 저장은 owner · 전무 · office_admin · cs_staff · 플랫폼만(`canEditPropertyOperationInfo`).
- **근태 · 급여**: 무효 처리한 검토 필요 세션이 마감을 막지 않음(`countBlockingSessions`), 같은 직원 근무 시간 겹침 거절(`attendance-overlap.ts`),
  부동소수 합으로 생기던 10엔 과지급 수정(`settleYen`, 마감된 달 영향 없음), 급여 계산을 `calculateMonthlyPay` 하나로 통합. 운영: 막힌 세션 0 · 겹친 세션 0.
- **판매 캘린더**: 1,000칸 넘는 수정의 이력 · 되돌리기 · 최소숙박 전부 처리, 차단 일부 · 여러 구간 해제 시 밤별 재고 복원,
  한 구간 실패 시 Beds24 를 우리 표에 맞춰 되돌림 + 반영 안 된 구간 표시, 수기 예약 방 잠금 · 직전 Beds24 재확인 · 20초 제한 · 결과 모르면 재시도 막음.
- **자동화**: 발송 도중 죽은 「보내는 중」 줄을 진행 중으로 세고 리스 만료 뒤 재시도, 정정본은 받는 곳 × 언어마다 마지막 발송과 비교(A→B→A→B 도 나감).
  웹훅 처리 시간 `duration_ms` 기록 시작.
- **청소 · 캘린더**: 강제 완료가 보고 있던 운영일로 저장(운영 기록 0건이라 잘못된 데이터 없음), 모바일 예약 캘린더는 예약 · 차단 신호만 · 보고 있는 달 + 오늘 걸친 예약만 클라이언트로.
- **할 일**: 콘솔 상세 상태 버튼이 연 회차를 대상으로, 회차 아닌 날 완료의 실행 취소, 프로젝트 → 관리함 이동 뒤 수정해도 기존 사진 유지(`mergeTaskImageUrls`).
- **공통**: 미들웨어가 앱의 `?error=` 를 로그인 콜백으로 오인해 오류 안내를 지우던 것, 현장 저장 · QR 발급 성공이 실패로 뜨던 것(try 안 redirect),
  린넨 관리자 수정 시 품목 소실(추가 → 수정 → 삭제 + 실패 시 되돌림, INSERT 정책 `202610190014` 적용 완료), 게스트 피드백 사진 클라이언트 압축 · PC 리뷰 목록 50건씩 「더 보기」.
- 고치지 않음: 알림 읽음의 `revalidatePath`(빼면 밀어서 읽음 · 태블릿 · 뒤로가기에서 배지가 틀어짐).
- 남은 결정: 투두 목록 체크박스의 반복 회차 기준, 도어 코드 field_manager 허용 여부, 근태 겹침 DB 제약, 프로젝트 삭제 시 사진 정리.

## 2026-10-19 — 주문 처리 권한 바로잡기

- 관리자 주문 콘솔의 거절 · 다시 열기 · 상태 정정 · 요청 수정이 청소 강제완료 게이트를 써서, 현장 관리자는 되고 CS 직원은 막혀 있었다(문서 10 과 반대).
  모바일 처리와 같은 `canProcessOrders`(`src/lib/order-permissions.ts`)로 통일.
- 요청자 · 현장 관리자가 DB 에 직접 PATCH 해 상태 · 배송일 · 관리자 메모를 바꿀 수 있던 것 — 트리거 `order_requests_processing_guard`
  (마이그레이션 `202610190006`, 적용 완료)로 막았다. 롤백 블록으로 요청자 상태 변경 거부 · 제목 수정 허용 · 사무실 허용 확인.

## 2026-10-19 — 성능 2차: 화면 대기 · DB 부하 · 리뷰 집계 버그

- **DB 사양**: Supabase Free(Nano) → Pro + Micro(메모리 0.5 → 1GB). 08:00 · 11:40 몰림 때 DB 가 몇 분씩 멈추던 것 대응. 효과는 다음 몰림 때 재확인.
- **리뷰(버그)**: 목록 `limit(500)`(90일 512건 중 12건 누락)과 집계의 1,000행 상한(365일 1,700건 중 1,000건만 셈)을 고쳐 기간 내 전부 읽는다.
  PC · 모바일 기본 기간은 `defaultReviewRange`(도쿄, 오늘 포함 90일)로 통일. 문서 25.
- **공통 경로**: 세션 · 온보딩 · 관리자 게이트가 같은 사용자 행을 따로 읽던 것(화면당 약 10쿼리)을 `getIdentityRows()` 한 배치(4쿼리)로.
  모바일 56개 화면이 메뉴 배지를 먼저 시작, 게시판 · 공지 안 읽음 수 1단, rooms · 게시판 숨김 요청 캐시, 공지 · 게시판 읽음 기록 `after()`.
  `getUser()`(계정 정지 확인)는 유지.
- **근태 · 급여**: 급여 N+1(직원 11명 ≈ 140쿼리) → 조직 단위 한 번(13쿼리, `computePayrollMonth`). 운영 데이터 70건 1엔 단위 동일 확인.
  근태 개요 약 170 → 27쿼리, 직원 상세 12 → 2단계. 급여 규칙이 `getMonthlyPayView` 와 `computePayrollMonth` 두 곳 — `admin-payroll-batch.test.ts` 가 일치를 지킨다.
- **관리자 홈 · 캘린더 · 청소**: 예약 읽기 9 → 6, 캘린더 · 청소는 `raw_payload` 필요한 키만(`reservation-payload-slim.ts`, 약 2MB → 수십 KB),
  메모 5번 직렬 → 1번, 모바일 청소 9단계 → 1번. 홈 · 청소는 예약 신호만, `/admin/calendar` 는 예약 · 차단 신호만 받는다.
  첫 체크인 RPC 두 개 + 부분 인덱스(마이그레이션 `202610190004`, 적용 완료).
- **Beds24 웹훅**: 최소숙박 동기화를 응답 뒤로 · 건물별 10분에 한 번 · 바뀐 방만 UPDATE(방 활성 판정용 값, 최대 10분 늦게 반영). 신호 · 이벤트 기록도 응답 뒤.
  응답 전 DB 왕복 약 23 → 12, Beds24 호출 0. 방 이름 복구는 방 번호 키만 키셋으로. `duration_ms` 열 추가(`202610190005`, 적용 완료 — 기록 코드는 다음).
- **판매 캘린더**: 읽기 조회 5개(작업 상태 · 전송 기록 · 칸 이력 · 가격 개입 · 최근 예약)를 서버 액션 → `GET /api/ops/calendar/*` 로 옮겨, 폴링이 저장 · 상세 열기를 막지 않는다.
- **화면 쪽**: revalidate 하는 액션 뒤 `router.refresh()` 약 30곳 제거, React Compiler 가 건너뛰던 투두 · 예약 콘솔 등 복구,
  Noto Sans KR/JP 가변 폰트 한 벌(@font-face 744 → 124), 모바일 예약 캘린더 갱신 채널 하나로.
- 남은 것: 요금 동기화 「바뀐 칸만 쓰기」(신선도 표 먼저), 다국어 사전 클라이언트 번들 분리, 진입 모션 단축(디자인 결정), 리뷰 365일 목록 페이지 나누기.

## 2026-10-16 — 플랫폼 개발자는 어디서나 「개발자」

- 모바일 직원 목록 · 게시판 · 버그 신고 · 근태 출근자 명단 · 연차 승인 큐 · 제안함 고르기 · 사용자 삭제 확인에서 개발자 계정이
  「대표」(멤버십 `owner`)로 보이던 것을 「개발자」로(`src/lib/platform-developers.ts`, 표시 전용 — 권한 그대로).
  역할 글자 「개발자 / 최고 관리자」 → 「개발자」. 결정: 01-decision-log 2026-10-16.

## 2026-10-16 — 성능 점검: DB · 로그인 확인 병목 3곳

- **웹훅 예약 찾기**: 같은 날 넣은 `text_pattern_ops` 인덱스는 PostgREST 의 매개변수 계획에서 LIKE 를 못 타 여전히 예약 전체를
  훑었다(같은 조건 재현 5.1초). 생성 열 `reservations.original_reservation_id`(`::room::` 앞부분) + 인덱스를 두고 `=` 한 번으로
  찾는다(`reservation-lookup.ts`). 마이그레이션 `202610160002`.
- **RLS 정책**: `has_active_membership(organization_id)` 가 행마다 돌던 정책을 `organization_id = ANY(내 조직 배열)` 로 —
  `current_user_active_organization_ids()` 를 쿼리당 한 번만 계산. 감싸지 않은 `is_platform_admin()` · `auth.uid()` 도 감쌌다.
  판매가 한 달 조회(관리자 계정) 263ms → 4ms. 권한 결과는 계정 4명 × 표 84개 행 수로 전후 동일 확인. 마이그레이션 `202610160003`.
- **로그인 확인**: 미들웨어 · 세션의 `auth.getUser()`(렌더마다 Auth 서버 왕복, 평균 174ms, 미들웨어와 세션이 한 번씩)를
  `getClaims()`(ES256 서명 로컬 검증)로. 계정 정지 확인이 필요한 `getOnboardingState()` 는 `getUser()` 를 유지하되 `cache()` 로 렌더당 한 번.
- 운영 DB 적용 완료. 남은 것: 어드바이저의 중복 인덱스 1 · 안 쓰는 인덱스 20(정리만).

## 2026-10-16 — 대시보드 홈 「오늘의 건물」 지도 카드

- PC 대시보드 홈의 매출 · 가동률 · 최근 6개월(운영 관리자가 아니면 숫자 줄) 아래, 큐 위에 예약 캘린더와 같은 모형 지도 카드를 더했다. 기존 구역은 그대로.
- 건물마다 오늘 상태 이름표(필터: 오늘 상태 · 청소 · 체크인 · 아웃), 오른쪽 유리 패널(「지금 일어나는 일」 ↔ 건물 상세), 다시 읽을 때 늘어난 건물만 그 자리에서 한 번 움직임.
- 서버 셈 `src/lib/admin-building-map.ts`, 화면 `src/components/admin/dashboard-building-map.tsx`. 문서: `docs/product/05-admin-web-ia.md` → 「오늘의 건물」. 시안: 캔버스 「모션 D② PC 대시보드 홈」.

## 2026-10-16 — 링크 미리보기 이미지(og:image)

- 카카오톡 링크 카드가 옛 회색 문 그림을 보여주던 것 — og 태그가 없어 카카오가 추측한 그림을 캐시. `src/app/opengraph-image.png`
  (1200×630, 현재 로고) + `layout.tsx` `openGraph`. 생성은 `scripts/dev/generate-app-icons.mjs`. 카카오 캐시는 공유 디버거로 비워야 바로 바뀐다.

## 2026-10-16 — 판매 캘린더 순간 장애(DB 타임아웃) 대응

- 10-16 08:04~08:07(도쿄) DB 가 8초 제한을 넘겨 판매 캘린더 · Beds24 웹훅 · 자동화가 같이 실패. 주범은 웹훅의 예약 번호
  앞부분 검색(`LIKE '…::room::%'`)이 매번 예약 전체를 훑던 것 — DB 실행 시간의 절반 이상.
- 인덱스 `reservations_org_source_reservation_id_pattern_idx` 추가(운영 DB 적용 완료, 인덱스 검색 확인).
- 요금 동기화 upsert 1,000 → 300행씩. 연결 가격 로컬 반영은 소수 가격을 반올림(정수 칸 22P02 실패 수정).
- 채용 연동: 리뷰용 데모 조직이 생겨 조직 자동 선택이 안 됨 → Vercel `RECRUIT_ORGANIZATION_ID` 지정 필요(Haru).

## 2026-10-15 — 대시보드 Windows 설치 파일 준비 (Microsoft Store)

- 관리자 매니페스트에 Store 용 항목(`lang` · `categories` · `launch_handler` 등). 남은 것: Partner Center 등록 · 이름 예약 · PWABuilder
  패키징 · 제출(`17-app-release-plan.md` W2~W6). 맥 설치 파일은 나중.

## 2026-10-15 — 「청소 시작」 무반응 수정

- 아라키초 쉬는 계정(`401` 등)으로 들어온 예약 카드의 시작이 늘 `invalid_selection` 으로 거절되던 것 — 시작 검사 · 「이미 처리한 방」 ·
  카드 ↔ 세션 짝짓기를 실제 방 단위로(`physicalRoomKeyOfSessionLabel`). 거절 · 결과 안내가 화면 밖에 떠 무반응처럼 보이던 것 — 뜨면 화면
  안으로 끌어옴(`CleaningNotice`). 상세 `07-cleaning-workflow.md` 2026-10-15 절.

## 2026-10-15 — 청소에 STAY ARI 표시 · 건물 순서 = 예약 캘린더

- 대시보드 청소 오늘 현황에서 STAY ARI 칸이 통째로 빠지던 것 수정(`BUILDING_ORDER` 에 없었음), 기록 필터에도 추가. 모바일 청소는 맨 아래로
  밀리던 것을 예약 캘린더 순서(가부키초 다음)로. 모르는 건물은 「기타」 칸으로 — 조용히 사라지지 않게. 회귀 테스트
  `cleaning-building-order.test.ts`. 상세 `07-cleaning-workflow.md` 2026-10-15 절.

## 2026-10-09 — 앱 안 브라우저 툴바 · iOS TestFlight 워크플로

- N5: 앱 안 브라우저(외부 링크 · Google 로그인) 툴바를 앱 바탕색 아이보리로(`IN_APP_BROWSER_OPTIONS`).
- B1-3: Mac 없이 서명된 iOS 앱을 TestFlight 에 올리는 GitHub Actions `ios-testflight.yml`(수동 실행, App Store Connect API 키 + 클라우드 관리 서명).
  Apple Developer 가입(A2) 뒤 시크릿 4개만 넣으면 된다 — 03 「iOS TestFlight 업로드」.

## 2026-10-09 — 앱 출시 보강 (H1~H13 · N13~N16)

- 출시 전 기술 점검에서 찾은 공백을 모두 수정(17번 「출시 보강 목록」, 03번 「앱 출시 보강」 · 「Android 릴리스 서명」).
- iOS 최소 16.4 · 낡은 브라우저/WebView 안내 · 웹 · 앱 버전 어긋남 대비(`hasNativePlugin` · `MIN_NATIVE_BUILD` 업데이트 화면, 빌드 번호 2) ·
  앱에서 서비스 워커 끔 · 앱은 늘 모바일 화면(`StayOpsApp` UA) · 키보드 막대 숨김 · 네이티브 진동 · 공유 시트 · 글자 크기 0.85~1.15 배 ·
  Android 백업 끔 · iOS 수출 규정 키 · 릴리스 서명 설정 · 화면 오류 수집(`/api/client-errors` → Vercel 로그).
- 오류 화면(`error.tsx` · `global-error.tsx`)을 3개 언어 + 오프라인 자동 복귀로 — 아이폰 비행기 모드 「영어만 나오고 안 눌림」(N6)의 원인으로 보임.
- 개인정보처리방침 「오류 진단 정보」 · iOS `PrivacyInfo` · 스토어 개인정보 답안(18번)에 진단 데이터(계정과 연결 안 됨) 추가.
- 남은 확인: 앱 재설치 후 에뮬레이터(키보드 · 공유 · 글자 크기 · 오프라인) · 아이폰(N6 · N13) · 업로드 키 생성(👤).

## 2026-10-09 — 일반 예약 캘린더: 놓친 변경 따라잡기

- 모바일 예약 캘린더(`/mobile/calendar`)의 Beds24 실시간 구독을 판매 캘린더와 같은 공용 `useBeds24LiveRefresh` 로 — 연결이 끊겼다 다시
  붙거나 · 네트워크 복귀 · 1분 넘게 가려졌던 화면이 다시 보이면 한 번 다시 읽는다(폰을 잠갔다 열면 그 사이 예약이 안 보이던 것). (`15`)

## 2026-10-09 — 사파리 첫 접속 때 시작 화면에서 멈추던 것

- 증상(사용자): 사파리로 처음 들어가면 아이콘 시작 화면이 안 사라짐, 새로고침하면 들어가짐. 원인: 서비스 워커가 빠른 첫 화면을 위해 배포 전
  문서 저장본을 먼저 내주는데, 그 문서가 가리키는 옛 JS 청크가 새 배포에 없어 React 가 붙지 않음 → 시작 화면을 닫는 코드가 안 돎.
  배포할 때마다 재발할 수 있던 문제.
- 수정: ① `<head>` 인라인 `STALE_CHUNK_RECOVERY_SCRIPT`(`src/lib/stale-chunk-recovery.ts`) — `/_next/static` 스크립트 실패를 잡아
  `?__fresh=` 로 한 번 다시 열어 저장본을 건너뜀(그리기 전에 주소에서 지움, 10초 무한 새로고침 방지) ② `globals.css` `splash-failsafe` —
  JS 없이도 2.5초 뒤 시작 화면을 걷어 냄. 테스트 `stale-chunk-recovery.test.ts`. 문서 16 「Launch splash」.

## 2026-10-09 — 앱 이름 StayOps → Foldy

- 사람에게 보이는 이름 전부 교체: 화면 문구(ko/ja/en) · 워드마크 · 페이지 제목 · PWA 매니페스트 · 앱 표시 이름(iOS · Android · Capacitor) ·
  iOS 권한 문구 · 연결 실패 화면 · 법적 문서 · 지원 페이지 · 엑셀/PDF · Slack 알림 문구 · README · CLAUDE.md · AGENTS.md · docs.
- 내부 식별자(쿠키 · 저장소 키 · 앱 ID · 배포 주소 등)는 그대로 — 결정 로그 2026-10-09.
- 사용자 완료: Google OAuth 동의 화면(이름 · 로고 · 링크) · Supabase 인증 메일 2종(3개 언어 Foldy 문구) · Slack 앱 「Foldy Automation」.
- 앱 ID 도 `com.harutokyo.foldy` 로 교체(같은 날). Supabase Redirect URLs 에 `com.harutokyo.foldy://auth/callback` 추가 완료(사용자). 남은 일(👤): 옛 테스트 앱 삭제 후 새로 설치 · 앱 Google 로그인 확인.

## 2026-10-09 — 앱 로고 교체 「접힌 리넨」

- 로고 시안 20종 · 이름 후보를 디자인 캔버스로 만들고(보관: https://claude.ai/artifact/RVnjFAhUmmZ2CYndfL5e1h) 사용자가 13번 「접힌 리넨」을
  골랐다(맨 아래 막대 흰 줄 있는 원본 — 첫 교체 때 빠뜨려 같은 날 다시 넣고 `STATIC_CACHE` v4). 회색 「열린 문」을 대체.
- `scripts/dev/generate-app-icons.mjs` 를 벡터 원본 기준으로 다시 써서 PWA `public/icons/*` · `favicon.ico` · iOS 앱 아이콘 · 시작 화면 ·
  Android `mipmap-*` · 적응형(라벤더 배경 + 막대 전경) · Android 12 시작 화면 아이콘 · 연결 실패 화면 · 스토어 원본을 한 번에 생성,
  `gen-splash.mjs` 로 iOS PWA 시작 이미지도 다시. Android 시작 화면 아이콘 원 색 `#8F8D8D` → `#EFE7FF`(`styles.xml`).
- 앱 안 로고(웹 시작 화면 · 오프라인 · 404 · 오류 · 관리자 사이드바 · 로그인)는 `icon-192.png` 를 읽어 자동으로 바뀜.
  `sw.js` 가 `/icons` 를 cache-first 로 두므로 `STATIC_CACHE` 를 v2 → v3 → v4 로 올려 기존 기기도 새 아이콘을 받게 했다.
  화면 저장본(`NAV_CACHE`, 켤 때 먼저 보여 주는 사본)도 v3 로 올려 이름 교체 전 「Stay Ops」 화면이 남지 않게 했다 — 새 서비스 워커가 깔리기 전 첫 실행 한 번은 옛 화면이 보일 수 있다(새로고침 1~2번이면 해결).
- 앱 이름은 같은 날 「Foldy」로 교체 — 바로 위 항목.
- 남은 확인: 앱 재설치 후 실기기 홈 화면 아이콘 · 시작 화면(네이티브 그림).

## 2026-10-08 — 모바일 화면 스와이프 뒤로가기 (1 · 2단계)

- 화면 어디서든 오른쪽으로 밀면 뒤로 — 지금 화면이 손가락을 따라 밀리고 이전 화면(떠날 때 DOM 복제)이 iOS 처럼 30% 뒤에서 따라 들어온다.
  폴드 · 태블릿은 본문 칸만. 입력을 시작한 폼 · 열린 시트 · 2분할 칸에서는 받지 않는다(메뉴 첫 화면은 2026-10-09 부터 받는다 — 돌아갈 곳이 앱 안에 있을 때). `src/lib/swipe-back/*`.
- 충돌 정리: 밀어서 삭제 줄(알림 · 연차 초안) · 투두 카드는 열렸을 때, 순서 손잡이 · 두 캘린더 격자는 늘 `data-swipe-back="off"`.
- 함께 고침: 뒤로가기가 늘 「앞으로」 전환을 틀던 것, 스크롤 위치 복원이 첫 프레임 뒤에 되던 것(`useLayoutEffect`).
- 병목 점검(CPU 4배 감속 · 노드 1만 2천 개): 드래그 시작 1ms · 밑그림 미리 깔기 11~19ms · 복제 5~35ms(한가할 때). 떠나는 순간 복제는
  200ms(반쯤 바뀐 DOM 강제 배치)라 미리 복제로 바꿨다.
- 검증: 단위 15 · 전체 test(999) · lint · build, 임시 화면 + 헤드리스 Chromium 터치(폰 · 폴드 · 태블릿 폭, 11개 시나리오). **실기기 · 실제 로그인 화면은
  아직** — 17번 N12. 문서 `16` 「뒤로가기 — 화면 스와이프」, 결정 `01`.

## 2026-10-08 — 앱 출시 준비: Android 에뮬레이터 첫 실행 · 로그인 첫 화면 문구

- B1-1: Pixel 8(API 35 · Google Play · x86_64 · Software 그래픽 · Cold boot · RAM 2048MB) 에뮬레이터에서 앱 설치 · 실행 · 로그인 화면 표시 확인.
- 로그인 첫 화면이 폰 · 앱에서도 「관리자 콘솔에 로그인하세요」였다(PC 콘솔 문구 공용). 폰 · 태블릿 · 앱(아이패드는 터치 Mac 쿠키 포함)에서는
  `dictionary.auth.console.entry*Mobile`(ko/ja/en) — 「로그인하고 업무를 시작하세요」. PC 는 그대로. `src/app/auth/login/page.tsx`.
- 출시 체크리스트 · 진행: `17-app-release-plan.md`. 심사 자료: `18-store-review-kit.md`.

## 2026-10-08 — 판매 캘린더 쓰기 로그 점검 · 예약 취소 · 수정 되읽기 대조

- 가격 · 차단 로그는 DB · Beds24 실시간 대조 모두 일치(거짓 성공 0). 예약 취소 · 수정은 POST 성공만 보고 성공으로 처리하던 것을
  다시 읽어 대조하게 바꿈 — 반영 안 됐으면 `not_applied` 오류(ko/ja/en) + 우리 표를 Beds24 값으로 맞춤. 33번 「예약 수정」 · 「예약 취소」.

## 2026-10-08 — 객실 × 월 집계 표(속도 2단계)

- 마이그레이션 `202610080002` 운영 적용(표 2 · 트리거 · 크론 `ops-stats-tick` · `ops-stats-daily` · service_role grant). 매출 · 가동률 · 비교 서버 읽기가
  표를 읽고 dirty 달만 그 자리에서 계산(`src/lib/ops-stats.ts`), 틱 라우트 `/api/ops/stats-tick`. 지금 방식과 대조 불일치 0 · 화면 데이터 0.16~0.64초.
  34번 「객실 × 월 집계 표」 · 04 · 05 · 07.

## 2026-10-08 — 매출 · 가동률 · 비교 화면 속도

- 서버 단계 측정 → 예약 읽기를 6장씩 한꺼번에(4.3 → 약 2.0초, 개발 PC 기준) · 차단 읽기 생략(−0.5초) · 달 조각 계산은 겹치는 예약만(0.43 → 0.04초,
  결과 동일 확인) · 세 화면에 `loading.tsx` 골격(누르자마자 반응). 숫자는 그대로. 34번 「화면 속도」.

## 2026-10-08 — 매출 비교(A vs B) 화면

- `/admin/ops/revenue/compare`(매출 화면 탭 「비교」) — A · B 기간(월 · 연 · 기수 · 주 · 직접, 「전년 같은 기간」 · 「바로 전 기간」), 합계 건물 칩,
  01 총매출(눈금자 · 분해) · 02 증감 다이얼 + 요점 · 지표 넷 · 03 차이 분해 브리지 · 04 건물별 맞대기, 링크 공유, Excel · PDF, 실시간.
  공용 `AdminMonthPicker` `onSelect`. 검증: lint · test(978) · build 통과, **화면은 아직 눈으로 보지 않았다**(로그인 필요). 34번 「매출 비교」.

## 2026-10-08 — 매출 · 가동률 화면 실시간 반영

- 두 화면에 `<Beds24LiveRefresh>` 를 붙였다 — 예약 웹훅 · 정합성 · 수기 예약 신호가 오면 새로고침 없이 다시 읽는다(판매 캘린더와 같은 방식).
  공용 훅에 `kinds` 를 더해 **예약 신호만** 받는다(요금 · 차단 동기화마다 2년 넘는 예약을 다시 읽지 않게). 33번 「화면도 웹훅 기준으로」.

## 2026-10-07 — 가동률 화면 (`/admin/ops/occupancy`)

- 시안 3개(A 보고서형 · B 객실 × 월 히트맵 · C 앞으로 보기, 2026-09 실데이터) → 사용자 「이대로 구현」 → 탭 셋으로 구현. 숫자는 매출 화면과
  같은 칸(`getOpsRevenueData`, 저쪽과 243칸 일치)이고 「앞으로」만 이번 달부터 6달을 더 읽는다(분모 = 객실 × 일수). 등급 · 60% 기준선 ·
  많이 빈 객실은 저쪽 가동률 화면 규칙(`ops-occupancy.ts`). Excel · PDF(건물별 · 객실 × 월 · 앞으로 6달). ko/ja/en `opsOccupancy`.
- 검증: lint · test(966) · build 통과. **화면은 아직 눈으로 보지 않았다**(로그인 필요) — 사용자 확인 대기. 34번 「가동률 화면」.

## 2026-10-07 — 매출 · 가동률 저쪽(STAY ARI)과 숫자 일치 · 예약 데이터 정리

- 저쪽 Firestore(읽기 전용)에 저쪽 화면 식을 그대로 돌린 값과 우리 매출 화면 값을 건물 × 월로 대조 — 2024-07 ~ 2026-09 243칸 **전부 일치**
  (처음엔 28칸 차이 — 식이 아니라 우리 데이터 문제였다). 도구 `scripts/dev/ops-metrics-legacy-compare.ts`. 34번 「저쪽과 숫자 대조」.
- **버그**: Beds24 가 되살린 예약에 남겨 둔 `cancelTime` 때문에 확정 예약 7건이 「취소」로 저장돼 있었다 — 상태 판정을 명시 상태 우선으로
  (`reservation-status.ts`, 테스트 `beds24-reservation-status.test.ts`). 모두 지난 예약이라 지금 운영 화면 영향은 없었다.
- **데이터**: 2024-07 ~ 2027-11 을 고친 백필로 다시 읽음(묶음 예약 누락 · 금액 빈칸 메움, 13,070 → 13,797행) · 유령 행 7개 삭제(옛 출처 이름 6 ·
  방 옮긴 Airbnb 옛 방 1, 연결 기록 0 확인). `01-beds24-integration.md` 2026-10-07.
- 매출 화면: 마이너스 금액 예약 포함(저쪽 매출 화면과 같음) · 다카다노바바 `401_2` 지난 예약을 401호로(매출 요약도).
- 정정: 「예약 정합성 창 3개월이 구멍」(34 · 31)은 2026-09-16 증분 정합성(`modifiedFrom`)으로 이미 닫혀 있었다 — 문서 갱신.

## 2026-10-08 — 취소 · 당일예약 중복 방지: 언어 바꿔도 한 번

- 채널 언어를 바꾼 뒤 같은 예약이 다시 저장되면 새 언어로 한 번 더 나가던 것 — 「예약 × 채널」에 이미 보냈으면 언어 무관 건너뜀. (`36` 「중복 방지」)

## 2026-10-08 — 시스템 경보 (실패 알림 채널로, 문제일 때만)

- 10분마다 점검: Beds24 웹훅 4시간 끊김 · 예약 맞추기 16시간 멈춤 / 실패 · 가격 반영 실패 / 90분 멈춤 · 리뷰 수집 2일 멈춤. 같은 문제는 한 번(12시간마다 다시).
  pg 틱 함수가 10분마다 깨움(`202610080001`, 운영 적용). 받는 곳 = 새 관리자 채널 `SYSTEM_ALERT`(연결 완료). 자동화 실패 문장도 사람 말로,
  관제실 「실패 알림」 설명 · 미리보기 · 상단 띠를 지금 동작대로. (`36` 「시스템 경보」)

## 2026-10-08 — 청소 명단 건물 이름 굵게

- Slack 청소 · 셋팅 명단의 건물 이름 줄을 굵게(`*아라키초A*`). 나머지 형식은 그대로. (`36` 「표시 형식」)

## 2026-10-08 — 취소 · 당일예약 카드: 제목 건물만 · 방은 아래 · 칸은 줄로

- Slack 폰 앱이 2열 칸을 세로로 쌓아 목록처럼 보이던 것 — 항목마다 한 줄, 묶음(방 · 채널 / 숙박 / 금액 · 인원) 사이 빈 줄. 제목은 건물만, 방 코드는 아래 객실 칸. (`36` 「Slack 카드」)

## 2026-10-07 — 취소 · 당일예약 알림 = Slack 카드

- 폰 Slack 앱에서 칸으로 보이게 Block Kit 카드(제목 ❌/🟢 · 숙박 · 금액 · 인원 · 채널 2열 · 회색 줄 · 링크 줄). 잠금화면 알림 한 줄에 방 · 날짜 · 금액.
  카드가 거절되면 글로 바로 다시 보냄. 다른 채널(일일 리포트 · 청소 명단)은 그대로. (`36` 「Slack 카드」)

## 2026-10-07 — 취소 금액 표시 (¥0 대신 원래 금액)

- Beds24 가 취소 시 금액을 0 으로 비우는 문제 — 취소 알림에 「취소 금액」, 일일 리포트에 「취소 금액」 합계 · 건물별 금액. 원래 금액 = DB 가 기억한 마지막 금액
  (`reservations.last_known_amount` 트리거, 운영 적용) → 요금 내역(Booking 날짜 합 / Airbnb Base + Cleaning) → 확인 불가. (`36` 「취소 금액」, `04`)

## 2026-10-07 — 알림 · 일일 리포트 폰 가독성

- 취소 · 당일예약 알림: 첫 줄 「🔔 *취소* · 건물 방」, 요일 날짜 · 박 · 인원 / 게스트 · 플랫폼 / 금액 · 예약번호 / 링크는 글자만. 일일 리포트: 건수 · 매출 두 줄,
  건물은 이름 + 매출 아래 예약 · 취소 줄, 0건 건물은 한 줄로. 일본어 목록은 「、」. 청소 명단은 그대로. (`36` 「폰 가독성」)

## 2026-10-07 — 취소 · 당일예약 알림: 켠 뒤 일만 · 실시간

- 11:30 경 예약 약 12,800건 일괄 재저장으로 켜기 전 취소 8 · 당일예약 1건이 늦게 나간 것 — 켠 시각(`automation_jobs.enabled_at`, 운영 적용) 이후의
  취소 · 예약만 보내고, 바뀐 예약 전부가 아니라 후보(취소 / 오늘 입실)만 DB 에서 골라 일괄 저장이 있어도 실시간으로. (`36`)

## 2026-10-07 — 최근 예약 기본 = 지금부터 48시간

- 판매 캘린더 「최근 예약」 기본 범위를 「도쿄 이틀 전 0시 ~ 지금」(시각에 따라 48 ~ 72시간)에서 **지금부터 정확히 48시간**으로. 칩에 시각까지,
  켜 둔 화면은 10분마다 다시 받음. 직접 지정(날짜 단위)은 그대로. (`33` 「최근 예약」)

## 2026-10-07 — 청소 명단 저쪽 설계 맞춤

- 담당자 탭 「청소 방 추가」(퇴실 없어도 청소할 방 — Hotelsmart 대신, 새 표 `cleaning_list_extra_rooms` 운영 적용). 정정본은 이름만 바뀐 건 제외 ·
  바뀐 명단을 한 확인 간격 모아 한 통 · 하루 8번. 필수 정보가 빠진 오늘 예약은 명단을 막지 않고 끝에 경고 + 실패 알림. (`36`)

## 2026-10-07 — 자동화 디버깅

- 정시 발송 재시도가 실패 줄의 중복 방지 키에 막혀 「완료」로 끝나던 것, 이벤트 알림 실패분이 다시 안 가던 것, 몰아 저장 시 같은 수정 시각 줄이 300개를 넘으면
  알림이 빠지던 것, 「확인 간격」이 무시되던 것을 고침. 변동 재전송 기준에서 당월 누적을 뺌. 발송 시간대 안에서 켜기 · 저장 시 「바로 나감」 경고.
  받는 곳 저장을 upsert + 빠진 것만 삭제로. 남은 것: 실패 알림 받는 곳(사용자). (`36` 「디버깅」)
- 담당자 탭: 청소 / 셋팅 머리줄로 구분 · 셋팅 카드 색 · 빈칸 없이 단으로 채움 · 건물 순서 Slack 과 같게. 공용 단일 날짜 달력 첫 주 줄이 늘어나던 것
  (빈칸 클래스가 `.adm .empty` 와 겹침) 고침 — 관리 콘솔 전체. (`36`, `05`)

## 2026-10-07 — 자동화 Slack 연결 · 저쪽 메시지와 대조 · 예약 바로가기

- Slack 앱 「StayOps Automation」 웹훅 4개(일일 · 청소 · 취소 · 당일예약 채널)를 Vercel 에 등록 — 2026-10-09 「Foldy Automation」 으로 이름 변경(`SLACK_AUTOMATION_*`). 발송은 아직 꺼짐.
- 저쪽 마지막 자동 발송과 같은 날짜로 대조 — 계산 일치. 표시 형식은 사용자 결정대로 맞춤(건물 순서 · 오쿠보/사노 이름 · 스테이아리 방 숫자만 ·
  🔔/↻ · 금액 ¥0 · Booking). 알림 링크는 `/go/reservation/<id>` — 권한 있으면 PC/폰 판매 캘린더에서 예약을 열고, 없으면 「권한이 없어요」.
  (`36` 「Slack 연결」 · 「표시 형식」 · 「예약 바로가기 링크」, `32`, `31`)

## 2026-10-06 — 앱 WebView 보정 · Android 첫 실행 가이드 (앱 출시 준비 B3)

- `NativeShellBridge`: 앱에서 외부 링크 · 다운로드는 앱 안 브라우저, 같은 출처 새 창은 WebView, Android 뒤로가기 버튼은 오버레이 닫기 → 이전 화면 → 최소화.
  SystemBars edge-to-edge 설정. 사용자 환경: Mac 없음(iOS 는 클라우드 빌드 예정), Android Studio 있음. (`03` 「앱 안 WebView 보정」 · 「Android 첫 실행」, `16`, `17`)

## 2026-10-06 — 기간 달력 머리에 연 ▾ · 월 ▾ 드롭다운

- 공용 `AdminDateRangePicker`: 머리가 「2023년 ▾ · 2월 ▾」 드롭다운(연 = 스크롤 목록, 월 = 12칸), 날짜 칸 위 휠 = 이전/다음 달,
  올해가 아닌 기간은 버튼에 연도. 모든 관리 콘솔 기간 달력. 잠깐 넣었던 매출 비교 기간 버튼(1 · 2 · 3년 전)은 뺐다. (`05`, `01`)
- 같은 달력 맨 위에 **시작일 – 종료일 직접 입력**(「2023.2.1」 · 「20230201」 · 「2023년 2월 1일」 등, Enter = 적용). (`05`)

## 2026-10-06 — 매출 화면 (STAY ARI 이식 — 시안 A v2)

- `/admin/ops/revenue` 구현: 기간(기수 · 연 · 월 · 주 · 직접) · 숫자 6개 · 「추이 · 건물별」 · 「건물 × 월」 매트릭스 · Excel · PDF.
  식은 판매 캘린더 「매출 요약」과 같고(2026-09 ¥55.8M · 88.5% 일치), 그 달 판매가 없는 건물은 가동률 분모에서 뺀다.
  모바일 · 가동률 · 전표는 아직. (`34` 「매출 화면」, `31`, `32`, `01`)

## 2026-10-06 — 앱 안 Google 로그인 (앱 출시 준비 B2)

- 앱(Capacitor)에서는 Google 로그인을 시스템 브라우저로 열고 `com.harutokyo.foldy://auth/callback` 으로 앱에 돌아와 기존 `/auth/callback` 에서
  세션을 만든다. 웹 · PWA 는 그대로. Supabase Redirect URLs 에 앱 스킴 추가 필요(사용자). (`03` 「앱 안 Google 로그인」, `07`, `17`)

## 2026-10-06 — 게시판 신고 취소 · 관리 콘솔 「게시판 신고」 (앱 출시 준비 B4-2)

- 계정 → 보안 「신고한 글 · 댓글」에서 신고 취소(`withdrawn`, 다시 보임). 관리 콘솔 `/admin/board-reports`(표 + 상세 패널)에서 삭제 / 문제없음.
  처리 권한을 권한 키 `board.moderate`(owner · office_admin, 개인 부여 · 차단)로 정식화. (`23` §12-C, `05`, `14`)

## 2026-10-06 — Capacitor 채택 · iOS/Android 골격 (앱 출시 준비 B0 · B1)

- 사용자 승인으로 앱 껍데기 = Capacitor 8(웹 · PWA 는 그대로). `capacitor.config.ts`(앱 ID `com.harutokyo.foldy`, 배포된 웹을 띄움) ·
  `android/` · `ios/`(SPM) · 카메라 · 위치 권한. 빌드는 사용자 PC(Android Studio / Mac Xcode). 계정 삭제 후 성별 · 입사일은 고용 기록으로 남김(결정).
  (`03` 「앱 빌드」, `17`, `01`)

## 2026-10-06 — 게시판 신고 · 차단 (앱 출시 준비 B4)

- 남의 글 · 댓글 「⋯」 → 신고(사유 5종 + 메모) · 이 사용자 차단. 신고자에게는 즉시 숨김, owner · office_admin 이 피드 「신고 N건」 →
  `/mobile/board/reports` 에서 삭제 / 문제없음. 차단은 게시판에서만 숨기고 계정 → 보안에서 해제. 새 표 `board_reports` · `user_blocks`. (`23` §12-C, `17`)

## 2026-10-06 — 자동화 관제실 1차 구현 (Slack 5종)

- `/admin/ops/automation` — 왼쪽 자동화 목록 + 상세 탭(미리보기 · 담당자 · 실행 기록 · 설정), 오른쪽 위 **발송 토글**(켤 때만 확인).
  일일 운영 리포트 · 청소/셋팅 명단(+정정본) · 취소 · 당일예약 · 실패 알림. 받는 곳(Slack 채널 = Vercel `SLACK_AUTOMATION_<KEY>_WEBHOOK_URL`)마다
  언어 체크박스 → 언어마다 한 통. 시각 · 요일 · 재시도 마감 · 변동 재전송을 대시보드에서. 실행은 pg_cron 1분 틱(`automation-tick`).
  설정 · 발송 · 담당자 이름은 새 권한 `automation.manage`(개인 부여만). 새 표 5개 + 마이그레이션 운영 적용. 운영 데이터로 미리보기 검증.
  모든 자동화는 꺼짐으로 시작 — Slack 채널 등록 후 켠다. (`36`, `31`, `32`, `04`, `05`, `07`, `14`)


- **사용자 조치(2026-10-06)**: STAY ARI Manager **프로젝트 자체 정지** — Slack · Beds24 API · Hotelsmart 자동 수집 · 구글 시트 · Notion · 전표 스냅샷 전부. 이중 발송 · 두 곳 동시 수정 위험은
  사라졌고, 대신 Slack 리포트 발송 공백 → 자동화 이식을 앞당긴다(청소 명단 · 일일 리포트 먼저). 저쪽 Firestore(전표 스냅샷 포함)는 이 날로 멈춤. (`31`, `34`, `36`)

- 사용자 결정: 이식은 **자동화(Slack)부터**, 매출 · 가동률은 나중 · 실제 발송(연동)도 나중. 저쪽 Slack 자동화 구조를 정독하고
  `/admin/ops/automation` 을 「자동화 관제실」(발송 토글 켜짐/꺼짐 · 미리보기 · 실행 기록 · **발송 시각 대시보드 설정** · **메시지 언어 = 받는 곳마다 ko/ja/en 체크박스, 언어별로 나눠 발송** · 1분 틱)로
  기획. 확정: 청소 담당자 = (처음엔 Hotelsmart 수집 → 약관으로 철회, 아래) · 변동 재전송 살림 · 권한 분리(보기 `ops_admin.access` / 설정 · 발송 `automation.manage` 개인 부여만) ·
  웹훅 = Vercel 환경변수 · 아이디어는 추천(★)대로 전부, ☆ 는 이식 후 · Hotelsmart 는 **이용약관 제10조 10호(봇 · 스크레이퍼 등 자동 접근 금지, 위반 시 예고 없이 정지 — 제26조)** 확인 →
  자동 수집 안 함 → **청소 · 셋팅 명단은 담당자 이름 없이**, 예외로 **관제실 「담당자」 탭에 넣은 이름은 그대로 명단에 붙어 발송**
  (발송 뒤 바뀌면 「정정본 보내기」 버튼). 디자인 시안 = Claude Design 「Foldy 자동화 관제실 — 대시보드 시안」(1a 목록 + 상세 탭 추천). (`36`, `31`, `34`)

## 2026-10-06 — 갤럭시 폴드 점검: 태블릿 구간 1000 으로

- 접은 커버 344 · 펼친 세로 673 · 펼친 가로 841 로 24개 화면을 찍음. 펼친 가로가 태블릿 배치로 짓눌려 `tablet:` 을 840 → 1000 으로 올림(폴드 가로 =
  레일 + 2열). 커버 화면 알림 머리 버튼 줄바꿈 수정. (`16`, `01`, CLAUDE.md)

## 2026-10-06 — App Store 비공개 배포 준비 1단계: 약관 · 개인정보 · 지원 페이지

- 공개 페이지 `/legal/privacy` · `/legal/terms` · `/support` 신설(로그인 불필요, ko/ja/en, `?lang=` 전환). 로그인 화면 하단 링크 ·
  도움말 · 가입 동의 문구 · 계정 → 보안 「약관 및 지원」을 연결(예전엔 `#`). 남은 항목(Apple 로그인 · 데모 계정 · 앱 껍데기 ·
  게시판 신고 등)은 `03-deployment-strategy.md` 「App Store 준비」. 공개 출시 전 법인명 · 법무 검토 필요.

## 2026-10-06 — 아이패드 실측 점검 후 수정

- 24개 화면을 아이패드 가로 · 세로로 찍어(아티팩트 「Foldy 아이패드 화면 점검」) 깨짐 1 · 어색함 4 를 고침: 룸 링크 가로 객실 카드 깨짐,
  홈 한국어 줄바꿈, 예약 캘린더 건물 고르기 열 수, 청소 기록 · 근태 기록 빈 달 반쪽 폭. (`16`, `35`)

## 2026-10-06 — 홈 넓은 화면 수평 정렬(아이패드)

- 칸 제목 같은 높이 · 같은 줄 카드 윗선/아랫선 일치. 태블릿 가로 = 공지 한 줄 → 출근 · 체크인/아웃 · 오늘 기록 → 빠른 실행 · 진행 중 작업,
  출근 카드에 넓은 화면 전용 제목. 폴드 2열도 같은 규칙. (`16`)

## 2026-10-06 — 차단한 날도 수기 예약 가능

- Beds24 처럼 차단(BLOCK)된 날에도 수기 예약 · 예약 수정을 넣는다(사용자 결정). 「찬 밤」 = 살아 있는 예약뿐, 데스크톱 격자 `+` 도 BLOCK 칸에.
  파는 유닛이 없는 밤은 그대로 막는다. 차단은 예약 후에도 남는다. BLOCK 막대는 예약 줄 아래 따로 둔 줄에 — `+` 는 예약 줄 높이만, 차단 줄은 격자선 하나로 구분. 차단 모드에선 예약이 있는 밤도 골라 차단을 풀 수 있다. (`33`)

## 2026-10-06 — 차단 일부 해제 후 수기 예약이 「겹침」으로 막히던 것

- 해제가 `room_blocks` 에서 시작일이 같은 첫 유닛 줄만 지워 일부 해제 · 두 번째 유닛 줄이 남았고, 수기 예약 겹침 검사가 그 줄을 「찬 밤」으로
  셌다(아라키초A 302 10/6). 해제는 유닛 전부에서 푼 밤만 잘라 내고(`trimBlockRows`), 검사는 격자처럼 요금 칸 우선. (`33`)

## 2026-10-05 — 모바일 전 화면 폴드 · 태블릿 대응 (기존 14개 적용)

- 사용자 지시 「모든 화면 폴드 · 태블릿 대응, 지금까지 만든 것도」 — 규칙(CLAUDE.md · 01) + 남은 14개 적용: 예약 캘린더(폭 전부, 목록 · 건물 정보
  여러 열) · 청소(대상 · 기록 카드 2/3열) · 청소 기록 · 근태 기록(기록 | 상세 칸) · 근태 홈 · 급여 · 휴가 달력(두 칸) · 출근자 명단(섹션 나란히)
  · 직원 목록(2/3열) · 알림(알림 → 상세 칸) · 린넨 건물 고르기(2/3/4열) · 린넨 장부(기록 → 칸). 교통비는 문서형 한 칼럼. (`16`)

## 2026-10-05 — 모바일 룸 링크 폴드 · 태블릿 적응형

- 폴드 · 태블릿 세로: 가운데 760px · 객실 두 줄 카드 · 상세는 시트. 태블릿 가로: 대시보드 1b 처럼 건물 목록 · 객실 · 오른쪽 상세 칸
  3열(시트 대신, `useIsTablet`). `MobileShell split`. (`35`, `16`)

## 2026-10-05 — 공용 바텀시트가 미끄러지지 않던 것

- `BottomSheet` 의 전환에 `translate` 를 추가 — Tailwind v4 의 `translate-y-*` 는 `translate` 속성이라 `transform` 만 전환하던
  시트가 툭 나타나고 툭 사라졌다. 이제 아래에서 올라오고(480ms) 아래로 내려가며 닫힌다(380ms). 앱의 모든 공용 시트에 적용. (`16`)

## 2026-10-05 — 모바일 룸 링크(시안 1a)

- `/mobile/ops/room-links` — 건물 칩 + 객실 목록 → 표준 바텀시트(계정별 호스트 열기 · 게스트 링크 복사, 판매 중 계정 먼저). 건물
  카드에 주소 · 지도 · Booking.com(건물 단위). 사이드 메뉴 「운영 관리자」 구역 · 하단 탭 후보. 권한 `room_links.access` 만(관리자
  웹 역할 불필요 — 판매 캘린더와 다름). 고치기는 대시보드. (`35`, `16`, `31`)

## 2026-10-05 — 근태 · 캘린더 점검 후속 수정 (알림 제외)

- 근태: 휴게는 근무 시간 안의 것만 차감 · 닫힌 세션의 열린 휴게는 퇴근까지(`breakSecondsBySession`) · 정정 승인은 요청 확정 →
  세션 반영(0행이면 되돌림) · 월 마감 동시 실행은 DB 유일 인덱스(`202610050001`) · 고용형태 미설정 경고. (`24`, `21`)
- 캘린더: 차단 행 키 서버 재계산 · 지난 밤 차단 금지 · 블록은 Beds24 방 번호로 행 매칭 · 예약 수정 유닛 찾기를 행 안에서 ·
  가격 기준가 서버 읽기 · 수기 예약 멱등 키(`202610050002`). (`33`, `04`, `05`)
- 그대로 둔 것(의도된 설계 · 구조 한계): 471시간 세션은 「검토 필요」로 거름(사용자 결정), 연차 자가 설정, 시급 소급 없음,
  할증 없음, 자정 넘는 세션 검토, 채널 예약 취소, GPS · QR 위조 한계, 사노 제외. 알림 관련(크론 · `?secret=`)은 제외.

## 2026-10-05 — 예약 캘린더 인원: 성인 · 어린이 표기

- 현장 모바일 예약 캘린더 · 관리자 예약 캘린더의 인원을 판매 캘린더처럼 「성인 N · 어린이 N」으로. 공용 `getReservationGuests`.
- 합계가 어린이를 빼고 성인 수만 나오던 것(합계 키 맨 앞이 `numAdult`)을 고침. (`15`)

## 2026-10-02 (18) — 룸 링크: Booking.com 은 건물 단위로

- Booking.com 링크를 객실이 아니라 **건물**에 붙인다(새 표 `building_listing_links`, 마이그레이션 `202610020003` 운영 적용). 패널 맨 위
  「건물 공통」 카드에 Booking 줄 하나. `room_listing_links` 는 Airbnb 만.
- 엑스트라넷은 숙소 ID 로 다시 만들어 저장(로그인 세션 값 `ses=` 버림), 게스트 페이지는 추적 · 세션 값과 `.ko` 언어 꼬리를 떼고 저장.
- 사용자 제공 링크 8개 건물 입력 — 아라키초A 엑스트라넷(숙소 ID 5653523), 나머지 7개는 게스트 페이지. (`35`, `04`, `05`, `31`)

## 2026-10-02 (17) — STAY ARI 건물 주소 · 룸 링크 주소 경고 제거

- STAY ARI Apartment Hotel 주소(사용자 제공)를 건물 정보 기본 목록(`property-map-links.ts`)에 추가 — 룸 링크 · 예약 캘린더 건물 정보에
  표시되고 화면에서 고칠 수 있다(조직 공용 `property_operation_infos`). 출입 정보는 비어 있음.
- 사노는 주소를 두지 않기로(사용자 결정) — 룸 링크의 「건물 주소 미입력」 경고 줄 제거. (`35`, `31`)

## 2026-10-02 (16) — 룸 링크: 판매 중 표시를 모든 방에

- 듀얼 계정이 아닌 방(STAY ARI 등 유닛 하나)도 활성이면 「지금 판매 중」 칩 · 카드 · 알약을 표시. 비활성이면 「쉬는 계정」. (`35`)

## 2026-10-02 (15) — 룸 링크: 「지금 판매 중」 판정을 앞으로 30일 기준으로

- 번갈아 파는 계정의 판매 중 표시를 판매 캘린더 활성(날짜별 최소숙박 1~49) 기준, **오늘부터 30일 중 활성 밤이 가장 많은 계정**으로
  (`pickSellingUnits`). 전환 무렵 두 계정이 겹쳐 열려(10/1~10/4) 둘 다 판매 중으로 보이던 것. 날짜는 표시하지 않음. (`35`, `31`)

## 2026-10-02 (14) — 룸 링크 대시보드(STAY ARI 이식)

- `/admin/ops/room-links` — 건물 → 객실 카드 → 오른쪽 패널(시안 1b). 유닛별 Airbnb / Booking.com 호스트 · 게스트 링크 열기 · 복사 ·
  편집, 리스팅 ID 중복 표시, 번갈아 파는 방은 「지금 판매 중」(오늘 최소숙박). 사이드바 「운영 관리자」 맨 아래.
- 새 권한 키 `room_links.access`(판매 캘린더와 따로, 사용자 상세에서 개인 부여). 새 표 `room_listing_links` + RLS. 저쪽 Firestore
  데이터 이관(Airbnb 90 · 게스트 89). STAY ARI · 사노 주소는 아직 없음(사용자 제공 대기). (`35`, `31`, `04`, `05`, `14`, `05-admin-web-ia`)

## 2026-10-05 — 태블릿 · 펼친 폴드 네이티브 적응형 (공용 셸 · 아이패드 · 홈 · 목록/상세 2분할)

- 결정: 폭 3구간 · 넓으면 왼쪽 레일/사이드바 · 목록/상세 2분할 · 아이패드는 모바일 앱으로 · 시안(6a v1 — 사용자 6c 확정) 먼저. (`01`, `31`)
- 구현 1단계: `fold:`/`tablet:` 변형 · `MobileSideNav`(레일 78 · 사이드바 248, 접기 기억) · 넓으면 탭 바 · 위 머리 숨김 · 미적응 화면은
  가운데 760px · 하단 시트 = 태블릿 가로 가운데 카드 · 아이패드 쿠키(`TouchTabletDetect`) · 홈 2열/3열 · 판매 캘린더 탭 바 없을 때 측정. (`16`)
- 2단계: 목록 → 상세 2분할(`SplitList` + 「칸 모드」 프레임) — 할 일 · 요청 · 컴플레인 · 공지 · 게시판 · 제안함 · 버그 · 린넨 기록.
  서버 액션 감지로 왼쪽 목록 자동 갱신, 상세 밖으로 가면 칸 닫고 이동. (`16`)
- 남은 것: 폴드 폭 목록의 2열 카드(지금은 가운데 760px 한 줄), 실기기 확인.

## 2026-10-05 — 판매 캘린더: 매출 요약 합계 건물 고르기 · 30일/월간 보기 기억

- 매출 요약(대시보드 · 모바일)에 「합계에 넣을 건물」 칩 — 오쿠보A · 사노는 기본으로 합계(총매출 · 가동률 · 채널)에서 빼고
  「따로 보는 건물」에 따로. 고른 상태는 기기에 기억. (`33`, `34`)
- 판매 캘린더 **최근 예약**(대시보드 · 모바일) — 가격 개입 성공의 반대: 정한 시간대(기본 도쿄 이틀 전 0시 ~ 지금, 자정마다 리셋, 직접 지정은 날짜만 · 그날만)에 들어온 예약 중 가격 개입 성공을 뺀 것을 강조 · 목록. (`33`)
- 매출 요약 **전년 동기** — 총매출 밑 「전년 동기 ¥X ▲ n%」, 전년 매출 없던 객실을 눌러 펼침(운영 전 · 첫 손님 / 운영 중 · 매출 없음, 차이 분해 · 기존 객실만 비교). (`33`, `34`)
- 매출 요약 건물 표 머리글 정렬(가동률 · 판매 박 · 빈방 · ADR · 매출 — 높은순/낮은순, 「객실」 = 원래 순서) · 모달 1440px. (`33`)
- 매출 요약 건물 표에 「채널 비중」 칸 — 건물 · 객실마다 Airbnb · Booking.com · 직접 매출 비중 막대(대시보드 · 모바일). (`33`)
- 30일 · 월간 중 마지막으로 본 보기를 사용자마다 기억(대시보드 · 모바일 공용) — 새 열 `profiles.ops_calendar_mode`
  (마이그레이션 `202610050001`, prod 적용). (`33`, `04`)

## 2026-10-05 — 모바일 판매 캘린더: 임박 빈방 테두리 · 한 건물씩 · 도구줄에 가리던 줄

- 격자에 늘 그리던 임박 빈방 주황 테두리를 「임박 빈방」 칩을 켰을 때만(고른 칸 위에) 그린다 — 가독성. (`33`)
- 모바일 건물 선택은 한 건물씩만(다중 선택 동그라미 제거, URL 에 여럿 와도 첫 건물만) — 이전 건물이 남던 문제. (`33`)
- 선택 도구줄이 뜨면 격자가 도구줄 위에서 끝난다 — 맨 아래 객실이 가려지던 문제. (`33`)

## 2026-10-02 (14) — 모바일 예약 상세 · 수정 · 취소 · 수기 예약 시트 v3 구현(시안 확정)

- 모바일 예약 상세가 전용 시트로 — 숙박 · 금액 · 빠른 연락(전화 · 메일 · 번호 복사) · 요청을 위로, 손님/예약 정보는 접기,
  불러오는 동안 자리표시. 수정(인원 −/+ · 채널 예약 날짜 잠김) · 취소(빨간 카드) · 수기 예약(빈방 확인 · 요금으로 채우기 칩).
  결과 알림 · 만든 예약 「열기」(수기 예약 결과에 `reservationId` 추가). 서버 경로는 데스크톱과 같음. (`33`, `31`)

## 2026-10-02 (13) — 모바일 최소숙박 · 차단 시트 v3 구현(시안 확정)

- 모바일 최소숙박 · 차단이 전용 시트(`MobileOpsMinStaySheet` · `MobileOpsBlockSheet`)로 — 서버 경로는 데스크톱과 같음. 최소숙박은
  갭 없을 때 지금 값 · 칸별 현재 → 바뀔 값, 감지 기준 · 저장 안내 문구는 뺌. 차단은 확인 카드 · 사유. 성공하면 시트 닫고 알림 + 되돌리기
  (차단 결과에 시각 `at` 추가 → `revertBlockChange`). (`33`, `31`)

## 2026-10-02 (12) — 모바일 판매 캘린더: 마우스로 끌어 넘기기

- 관리자 「모바일 보기」(iframe) · 데스크톱에서 연 모바일 화면도 마우스로 끌면 격자가 넘어간다. 길게 누르면 고르기 끌기 · 짧게 누르면 탭 — 손가락과 같다. 위쪽 칩 줄 · 범례 줄도 마우스로 끌어 넘긴다(`attachMouseDragScroll`). (`33`)

## 2026-10-02 (11) — 모바일 판매 캘린더: 앱 달력 · 가격 K 표기

- 범위 라벨(날짜 이동)이 기기 날짜 선택 대신 **앱 공용 `DatePickerSheet`**. 공용 시트는 고르면 미끄러져 닫힌다. (`33`)
- 격자 가격을 데스크톱과 같은 `42.7K` 표기로(`formatGridPrice` 공용). (`33`)
- 격자 위 안내 문구(길게 눌러 끌기) 삭제.
- 날짜 머리 다듬기: 요일 → 날짜 동그라미, 오늘 남색 채움 · 열 강조, 주말 차분한 빨강, 지난 날 흐림.
- 객실 열(번호 · 「객실」 · 독채 이름) 가로 · 세로 가운데 정렬.
- 범위 라벨을 칩(달력 아이콘 · 기간)으로 다듬어 ‹ › 사이에 · 예약 검색(돋보기) 제거 · 「오늘」 버튼은 날짜 시트 안으로(폭 360px · 영어에서 기간이 잘리던 것). (`33`)

## 2026-10-02 (10) — 모바일 가격 시트 v3 구현(시안 확정)

- 모바일 가격 수정이 전용 시트 `MobileOpsPriceSheet`(시안 `3a 가격 시트 v3`)로 — 계산 · 서버 경로는 데스크톱과 같음.
  입력 전 같은 확인 버튼 흐리게 · 「지우기」 프리셋 · 확인 요약 카드 · 키보드 동안 접기. 접수되면 시트를 닫고 탭 바 위 알림
  (진행 → 완료 「되돌리기」 / 실패 「이력 보기」). (`33`, `31`)
- 사용자 지적 3건: 채널 문구 가운데 · 시트 높이 고정(퍼센트 누를 때 위 끝 오르내림) · 금액 칸 눌러도 프리셋 유지. (`33`)
- 알림을 한 줄짜리 작은 알약으로 · 문구 짧게. (`33`)

## 2026-10-02 (9) — 가격 패널에서 「1박으로」 버튼 제거

- 가격 수정 패널(데스크톱 · 모바일)에 1박 갭이 섞이면 뜨던 「1박으로 N」을 지웠다 — 최소숙박 패널에만 있어야 한다(사용자 지시). (`33`)

## 2026-10-02 (8) — 모바일 판매 캘린더: 객실 적은 건물 스크롤

- 줄이 다 들어가면 격자를 내용 높이로 줄이고, 바깥(셸 본문) 스크롤은 잠근다 — 빈 공간 · 화면 전체가 위로 끌려 올라가던 것. (`33`)
- 2차: 크롬을 숨겨도 다 들어가 버리는 「애매한」 건물(아라키초B 등)은 크롬을 숨기지 않고 격자 안에서만 넘긴다. (`33`)

## 2026-10-02 (7) — 가로 모드 반응형 2차 · 「1박으로」 확인

- 키 560px 아래: 판매 캘린더 위 컨트롤 두 줄 · 선택 도구줄 한 줄 · 공용 시트 600px/94%. 넓은 모드 셸은 가로에서 노치 옆
  안전 영역만큼 안쪽으로. 가격 시트 「1박으로」는 모바일에도 있음(고른 칸에 1박 갭이 있을 때만). (`33`, `16`)

## 2026-10-02 (6) — 가격 개입 성공 = 보는 창 × 건물만

- 판매 캘린더(데스크톱 · 모바일) 「가격 개입 성공」 숫자 · 목록이 **보고 있는 창 안 숙박 · 고른 건물**만 센다. 예전엔
  최근 90일 전체라 달을 넘겨도 · 전체로 봐도 같은 목록이 남았다. 서버가 창 안 숙박 날짜의 가격 변경만 읽는다. (`33`)

## 2026-10-02 (5) — 모바일 판매 캘린더 사용자 지적 6건(2차)

- **가로 · 폴드**: `MobileShell wide`(판매 캘린더만 화면 폭 전부, 탭 바 560px 가운데) · 키 560px 아래 압축 · 회전 뒤 재측정. (`16`, `33`)
- **공용 BottomSheet**: 바탕 잠금 참조 수 · `close` 고정 함수(렌더마다 잠금이 풀렸다 잠기던 것) · 닫히는 도중 바뀐 시트를
  늦은 onClose 가 닫지 않음 · 입력칸 포커스 시 시트 안으로 끌어옴 — 「가격 수정 뒤 캘린더 스크롤 안 됨」 대응. (`16`)
- 저장 성공하면 시트가 스스로 닫힘(`onFinished`) · 패널 닫기 버튼도 같은 움직임 · 숫자 칸 `enterKeyHint="done"`. (`33`)
- **앱 차단 · 차단 해제 되돌리기**(이력, `revertBlockChange`) · 쓰기 뒤 모바일 경로도 새로 받기. (`33`)

## 2026-10-02 (4) — 모바일 판매 캘린더 사용자 지적 7건

- **공용 BottomSheet 움직임**: 열기 480ms · 닫기 380ms(같은 곡선), 내용이 늦게 와 커지면 위 끝이 미끄러져 올라감
  (`ResizeObserver` + `translate` FLIP). 앱의 모든 하단 시트에 적용. (`16`)
- 하단 탭 편집 후보에 **판매 캘린더** 추가(권한 + 관리자 웹 역할일 때만, 탭 라벨 「판매」). (`16`)
- **임박 빈방 · 1박 갭 다시 누르면 끄기**(데스크톱 임박 빈방 포함). 모바일 매출 요약을 공용 시트로. 바닥 끝 떨림
  (크롬 숨김 ↔ scrollTop 되먹임) 수정 · 튕김 없음. 건물/기간 이동 즉시 흐림 표시. 누름 반응 · 탭 하이라이트 제거. (`33`, `31`)

## 2026-10-02 (3) — 모바일 판매 캘린더 버벅임 수정

- 크롬 숨김/표시 때 격자 높이 애니메이션 제거(transform 만) · 새로고침 시 안 바뀐 행 재사용(`reuseStableRows`,
  데스크톱과 같게) · 격자 `contain: strict` · 줄 `content-visibility: auto`. 실기기 확인 대기. (`33`)

## 2026-10-02 (2) — 모바일 판매 캘린더 예약 바로 열기 링크

- `/mobile/ops/calendar?resv=<예약 id>` 로 들어오면 그 예약 상세 시트가 열린다(`loadOpsReservationPlacement`,
  데스크톱과 같은 방식 · 주소에서 `resv` 는 바로 뗀다). (`33`, `31`)

## 2026-10-02 — 외부 리뷰 「지금 가져오기」

- 게스트 피드백 → 외부 리뷰(대시보드 · 모바일)에 **「지금 가져오기」** — 누른 시점 기준으로 정기 수집과 같은 범위
  (Booking.com 30일 · Airbnb 객실당 50건)를 가져온다. 조각을 화면이 이어 부르며 진행률 표시, 끝나면 목록 갱신.
  컴플레인 작성 권한자만. 동시 실행 1회 · 끝난 뒤 10분 잠금(아침 정기 수집 포함) · Beds24 쿨다운/일시정지 존중.
  상태는 `beds24_sync_locks`(`reviews_sync_run:` · `reviews_sync_done:`) — 마이그레이션 없음. (`25`, `01`)
- 리뷰 수집 문서 · 워크플로 주석의 옛 값 정리(전량 수집 730일/2년 → 180일, 「하루 2회」 → 1회).

## 2026-10-02 — 게스트 피드백 첫 화면 = 외부 리뷰

- `/admin/complaints` · `/mobile/complaints` 에 `?view=` 없이 들어오면 **외부 리뷰**가 먼저 보인다(예전 기본: 대시보드
  문제 객실 · 모바일 수동 컴플레인). 탭은 원래부터 `view` 를 명시한다. (`25`)

## 2026-10-01 (9) — 근태 · 캘린더 점검에서 확인된 버그 3건

- **정정 요청 자정 넘김**: 희망 퇴근이 출근보다 앞서면 다음 날로(야간 근무). 관리자 수동 수정과 같은 함수
  `resolveClockOutAfterClockIn`(`src/lib/attendance-clock.ts`)로 통일 — 전에는 승인 시 `invalid`. (`24`)
- **예약 캘린더 1,000행 잘림**: 관리자 · 모바일 예약 캘린더가 예약 · 블록을 쪽 나눠 끝까지 읽는다
  (`src/lib/supabase/read-all-pages.ts`, 판매 캘린더와 공용). 당시 두 달 창 771건. (`15`, `33`)
- **연차 신청 이름 · 일수**: 직원 신청도 서버가 정한다(세션 프로필 이름 + `normalizeLeaveDays`) — 전에는 화면 값 그대로. (`26`)
- 점검 중 **버그가 아닌 것으로 확인**: 근태 알림 크론 미가동(알림 일괄 구현 방침), 연차 자가 설정(문서 26 결정),
  채널 예약 취소(문서 33 결정 — Beds24 상태를 그대로 따라온다), 시급 소급 불가 · 할증 없음(결정 로그),
  자정 넘긴 퇴근의 `review_required`(퇴근 누락은 관리자가 검토한 뒤에만 급여 — 사용자 확인).
- **이어서 4+1건**: 예외 정정 요청 **근무 날짜 선택**(`target_date`, 마이그레이션 `202610010002` 적용 완료 · supersede 짝도
  날짜로) · 차단 일부 반영 후 실패 시 화면 갱신 + 「앞 N개 구간 반영됨」 안내 · 모바일 판매 캘린더 메뉴가 페이지와 같은
  권한 조건(관리자 웹 역할) · 관리자 근태 큐 1,000행 쪽 읽기 + `.in()` 분할 · 관리자 수정으로 방치 세션 닫을 때
  `abandoned_at` 정리. (`24`, `33`, `16`, `04`)
- **판매 캘린더 BLOCK 이 예약 막대 끝을 덮던 것**: 체크아웃 날부터 건 차단도 아래층으로 내리고 그 행 높이를 늘린다
  (`assignBlockLanes` 겹침 판정을 밤 기준 → 그려지는 자리 기준). 데스크톱 · 모바일 공통. (`33`)
- **BLOCK 표시도 활성 · 비활성 유닛 모두 기준**(사용자 결정): 한 방에 묶인 유닛 중 하나라도 Beds24 blackout 이면
  판매 캘린더에 BLOCK(`isAnyUnitBlackout`) — 수기 예약 겹침 · 매출 요약도 같은 규칙. 예전엔 운영 중 유닛만 셌다. (`33`)
- **차단은 활성 · 비활성 유닛 모두로**(점검): 걸기 · 풀기는 이미 그 방 유닛 전부로 보내고 있었다(실측 확인). **되돌리기**만
  이력에 적힌 유닛 하나로 보내던 것을 그 방 유닛 전부로 고쳤다. (`33`)
- **판매 캘린더 가격 신선도**: 가격은 재고 웹훅으로 들어오므로 「마지막으로 받은 시각」으로 낡음을 재지 않는다 — 기본
  「가격 실시간 반영 중」, 웹훅 반영이 밀린 건물(`beds24_deferred_refreshes`)이 보이면 「가격 반영 대기 중」, 24시간 넘게
  아무것도 못 받았으면 「N시간 전 기준」(둘 다 빨강). `ops-rates-freshness.ts` 데스크톱 · 모바일 공용. 미사용 유닛
  다카다노바바 `401_2`(Beds24 `556719`)는 `inactive` 로 정리(사용자 확인). (`33`)

## 2026-10-01 (9) — 모바일 판매 캘린더: 데스크톱 기능 전부

- 막대 탭 → 예약 상세(수정 · 취소) · BLOCK 탭 → 차단 정보 · 도구줄 「예약」(수기 예약) · 「이력」(칸 이력) · 이력 시트 ·
  매출 요약 · 가격 개입 성공 토글/목록 · 예약 검색 · 날짜 이동(범위 라벨) · 범위 선택(객실×기간×요일) · 날짜 머리/객실 이름
  길게 눌러 끌기 · 반영 중 표시 · 범례. 데스크톱 패널은 시트 안에서 그대로 쓴다. 그 밖: 도구줄 X 제거(밀기 · 빈 곳 탭),
  독채 표시, 크롬 숨김 시 격자 늘어남, 최소숙박 숫자만, 칩 순서. (`33` → 「모바일 판매 캘린더」, `16`, `31`)

## 2026-10-01 (8) — 모바일 판매 캘린더 1단계

- `/mobile/ops/calendar` + 사이드 메뉴 아래쪽 **「운영 관리자」 별도 구역**의 「판매 캘린더」(`ops_admin.access` 보유자만 —
  일반 메뉴 · 하단 탭 후보와 섞지 않음, 데스크톱 사이드바와 같은 구분. 메뉴 권한 필터 `canSeeNavItem` 신설).
  시안 1a v2 「A 보기 · 편집」: 건물 다중 선택 · 30일/월간 · 빠른 칩(임박 빈방 · 1박 갭 · 오늘 빈방 · 큰방 위로 · 취소 보기) ·
  격자(가격 · 최소숙박 · 갭 · 이력 점 · 예약/BLOCK 층) · 탭/길게 눌러 끌기 선택 · 가격/최소숙박/차단을 하단 시트에서(데스크톱 패널 재사용).
- 데스크톱과 공유하도록 뽑음: `scheduleOpsCalendarOpenRefresh` · `opsUrgentVacantCells`(+테스트) · `buildOpsScopeSummary`.
- 남은 것(2단계): 이력 · 매출 요약 · 예약 상세 · 수기 예약 · 검색. (`33` → 「모바일 판매 캘린더」, `16`, `31`)

## 2026-10-01 (7) — Beds24 에서 바뀐 이력도 되돌리기

- 변경 이력의 「Beds24」 줄(같은 시각에 감지된 묶음)에도 「되돌리기」 — 가격 · 최소숙박은 큐, 차단은 걸기/풀기 경로.
  그 뒤 다시 바뀐 칸은 건너뜀. 이전 값은 우리가 마지막으로 알던 값(중간 값 모름). (`33` → 「Beds24 에서 바뀐 것도 되돌린다」)

## 2026-10-01 — 가입 초대코드 안내 「매니저」→「개발자」

- 초대코드 화면 안내(`onboarding.joinFlow.inviteSubtitle` · `onboarding.inviteCodeHint`, ko/ja/en)의 코드 문의처를 로그인 화면과
  같게 「개발자」로. 모바일 마법사 · PC 가입 화면 모두 적용.

## 2026-10-01 — 대시보드 전용 가입 화면(한 화면 폼)

- PC 에서 `/onboarding` 이 모바일 마법사 대신 한 화면 폼을 그린다(기기 표면 `desktop` 만). 생년월일 키보드 입력 ·
  국가번호 검색 드롭다운 · 성별 세그먼트 · 초대코드 확인 카드 · Enter 제출 · 완료 안내. 모바일 마법사는 그대로.
  (`05-admin-web-ia.md` → 「대시보드 전용 가입 화면」, `04-organization-invitations.md`)

## 2026-10-01 (6) — 가격 패널에 「선택한 칸」 목록

- 고른 칸을 건물 → 객실 → 날짜로 나열하고 현재가와 (입력하면) 바뀔 가격을 칸마다 보여 준다. 확인 단계와 같은 미리보기 계산.
  (`33-calendar-write-features.md` → 「가격 패널 「선택한 칸」 목록」)
- 보완: 큰 가격 범위 두 줄 · 같은 퍼센트 다시 누르면 해제 · 여러 건물이면 현재가를 최저~최고로 · 현재/변경 상자와 금액/퍼센트
  입력 디자인 정리 · 임박 빈방에서 사노는 기본 선택 제외.

## 2026-10-01 (5) — 판매 캘린더 새 기능: 임박 빈방 · 수정 되돌리기 · 차단 사유

- **임박 빈방**: 오늘부터 3일 안의 안 팔린 밤을 한 번에 골라 가격 패널을 연다(인상·인하는 사람이 정한다).
- **수정 되돌리기**: 변경 이력의 앱 가격·최소숙박 작업을 이전 값으로 다시 보낸다. 그 뒤 다시 바뀐 칸은 건너뜀.
- **차단 사유**: 수리·청소·오너 사용·기타 + 메모. BLOCK 막대에 표시. 마이그레이션 `202610010001` 적용 완료.
- 셋 다 저쪽에 없는 새 기능(이식 원칙대로 먼저 확인). (`33-calendar-write-features.md` → 「새 기능 세 가지」)

## 2026-10-01 (4) — 수기 예약이 Beds24 에만 생기고 캘린더에 안 보이던 것

- 생성 직후 우리 표 반영이 생성 응답(필드 부족)으로 조용히 건너뛰어졌다. 이제 예약번호로 전체 예약을 다시 읽어
  넣고, 건너뛰면 오류 로그. API 예약은 웹훅이 없어 이 경로가 유일한 즉시 반영이다. 가부키초 502 11/19~22(93993247)
  복구 완료. (`33-calendar-write-features.md` → 「수기 예약은 만든 뒤 예약번호로 다시 읽어 넣는다」)

## 2026-10-01 (3) — STAY ARI Manager 이식 현황 문서 갱신

- `docs/product/31-stay-ari-migration-overview.md` 를 이식 작업의 **시작점**으로 갱신: 진행 상황(판매 캘린더 PC 완료 ·
  운영 사용 중 / 모바일 시안 선택 대기 / 가동률 · 매출 · 전표 · 자동화 착수 전), 캘린더에서 된 것, 다음 순서, 남은
  결정, 「다시 시작할 때」 재개 가이드(저쪽 원본 경로 · 자주 보는 파일 · 우리 쪽 핵심 위치 · 대조 도구). 판매 캘린더
  쓰기가 이미 운영 중이라는 현실을 「병행 운영 원칙」에 반영. `CLAUDE.md` 「Read These First」 8번에 안내 추가.

## 2026-10-01 (2) — 판매 캘린더: 예약과 겹치는 차단은 아래층으로

- 예약이 있는 밤에 건 차단(BLOCK)이 예약 막대를 덮던 것 → 차단을 겹치지 않는 층에 놓고 줄 높이를 늘린다
  (`assignBlockLanes`). 체크아웃 날만 닿는 차단은 예전 자리 그대로. 층 간격 22px 로 통일.
  (`33-calendar-write-features.md` → 「차단이 예약과 겹치면 층을 나눈다」)

## 2026-09-30 (4) — 실시간 신호 놓침 따라잡기 · 연결 상태 점

- `has_capability` 가 로그인 사용자에게 자기 권한만 답한다(남의 권한 조회 차단, 마이그레이션 `202609300008`, 적용·검증 완료). DB 타입에 `has_capability` 추가.
- 차단 패널 「차단 해제」 버튼: 좌우 여백 14px · 한 줄 고정 · 위험색 테두리(`.opsbk__release .opsp__btn`) — 글자 폭만큼 좁아 보이던 것.
- 다른 컴퓨터에서 Beds24 변경이 안 뜨던 것: 끊긴 동안의 브로드캐스트는 사라진다. `useBeds24LiveRefresh` 가
  재구독 · `online` · 60초 넘게 가려졌던 탭 복귀 때 한 번 다시 읽는다. 판매 캘린더에 실시간 연결 점(초록/회색).
  (`33-calendar-write-features.md` → 「실시간 신호를 놓쳐도 따라잡는다」)
- 판매 캘린더 작업·이력 표(`beds24_price_jobs` · `price_change_logs` · `beds24_block_logs`) SELECT RLS 를 조직
  구성원 전원 → `ops_admin.access` 보유자로 좁힘(`has_capability` 재사용 + 헬퍼 `capability_organization_ids`).
  **마이그레이션 `202609300007_ops_logs_capability_read.sql` 적용 필요.** (`05-rls-permissions.md`)
- Beds24 실시간 신호 채널 `beds24-live:<조직>` → **private**. 받기는 `realtime.messages` RLS(그 조직 active
  멤버 · broadcast 만), 보내기는 서버 service role 만(INSERT 정책 없음). 브라우저는 구독 전 `realtime.setAuth()`.
  **마이그레이션 `202609300006_beds24_live_private_channel.sql` 을 클라이언트 배포보다 먼저 적용 필요** — 거꾸로면
  실시간 새로고침만 멈춘다. Realtime 「Allow public access」 설정은 그대로. (`33-calendar-write-features.md` →
  「화면도 웹훅 기준으로」, `05-rls-permissions.md`)

## 2026-09-30 (3) — 판매 캘린더 건물 여러 곳 함께 보기

- 건물 탭에 체크 동그라미(hover/focus) · Ctrl/⌘/Shift + 클릭으로 여러 건물을 골라 위아래로 쌓아 본다(탭 순서).
  그냥 클릭 = 그 건물만, 「전체」 = 선택 해제. 둘 이상이면 「건물 N곳 ×」 요약 칩. i18n `property*` ko/ja/en.
- URL `property` 반복(`?property=A&property=B`), 단일은 예전 그대로. `selectedProperty` → `selectedProperties`,
  요금·이력·신선도·가격 개입·실시간 신호 범위·`after()` 당김(고른 건물 중 id 없는 곳이 있으면 당기지 않음)까지
  목록으로. 「객실 N」은 보이는 객실 수로. 공용 `AdminMonthPicker` 가 반복 쿼리 키를 전부 보존.
- 새 파일: `src/lib/ops-calendar-properties.ts`(+테스트) · `src/components/admin/ops/ops-property-tabs.tsx`.
  `OpsNavLink` 가 `title`/`aria-*`/`onClick` 을 넘기고, `useOpsNavigate()` 가 버튼 이동에도 같은 대기 표시를 쓴다.
- 문서: `33-calendar-write-features.md` 「건물 여러 곳 함께 보기」 · `01-decision-log.md`.
- **전송 로그 — Beds24 한도 대기 표시.** 429·크레딧 부족 쿨다운으로 `queued` 에 되돌린 작업은 워커가
  `error` 에 `cooldown_rate_limit|low_credit@<재전송 시각>` 을 적고(`src/lib/beds24/price-job-wait.ts`, 다시 집을 때
  지움), 전역 쿨다운이 켜져 있으면 사유 없는 대기도 같이 본다(`resolveSendWait`). 이력 패널은 빨간 「안 나감」 대신
  주황 「Beds24 한도 대기」 + 「Beds24 요청 한도 초과 · 14:32 이후 자동 재전송」(지났으면 「곧 자동 재전송」)을 보이고,
  탭 점·「이력」 버튼 알림 숫자에서 뺀다(`isSendStalled` · `countStalledJobs`). 재전송 시각에서 3분이 더 지나도 안
  나가면 다시 「안 나감」. 마이그레이션 없음. i18n `hsStatusCooldown` · `hsWait*` ko/ja/en. 33번 「한도 대기는 이유와
  재전송 시각을 보여 준다」(+ 「가격 웹훅이 다시 읽을 때도…」의 낡은 문장 정정).

## 2026-09-30 (2) — 판매 캘린더 디버깅: 락 원자화 · 요금 upsert 이중 방벽 · 무한 새로고침 · 그 밖의 정확성 수정

- **Beds24 락 원자화.** `acquireBeds24Lock`/`releaseBeds24Lock`(`src/lib/beds24/sync-locks.ts`)이 「읽고 →
  upsert」 대신 새 RPC `beds24_try_lock`/`beds24_release_lock`(마이그레이션
  `202609300001_beds24_lock_rpc.sql`, DB `now()` 기준, `service_role` 전용)으로 한 문장에서 판정한다.
  가격 작업 워커는 살아 있는 동안 `touchWorkerLock` 으로 심장 박동을 치고, 고아 잠금 회수도 같은 RPC로
  해제한다. 가격 웹훅의 건물별 「지금 읽기」 잠금(`claimRunLock`)에 있던 150ms 정착 재확인 코드는 락이
  원자적이라 걷어냈다.
- **요금 동기화가 더 새 값을 못 덮게 두 번째 방벽.** RPC `upsert_room_daily_rates_if_newer`(마이그레이션
  `202609300002_room_daily_rates_upsert_if_newer.sql`)가 `synced_at` 비교로 더 새 값을 건너뛴다.
  `room-rates-sync.ts` 는 Beds24 를 읽기 **전에** `syncedAt` 을 잡고, 워커의 로컬 반영(`patchLocalRates`/
  `refreshLinkedLocalRates`)도 자기 쓰기 시각을 `synced_at` 으로 찍는다. 건너뛴 칸은 「Beds24 가 바꿨다」
  이력에서 빠지고, 최근 쓰기 가드(`recent-write-guard`) 읽기는 끝까지 페이지를 넘기며 실패 시 동기화
  전체를 접는다.
- **판매 캘린더 무한 새로고침 수정.** 원인은 신선도를 조직 전체 `room_daily_rates` 의 가장 오래된 값으로
  쟀던 것 — 화면의 `after()` 당김은 보이는 건물만 고치므로 다른 건물의 옛 값이 영원히 「낡음」으로 남아
  당김·신호·새로고침이 무한 반복됐다. `getOpsCalendarData` 가 신선도를 **이 화면이 그리는, 실제로
  동기화되는 유닛**으로 좁혔다. `signalBeds24Change`/`Beds24LiveRefresh` 에 `scope`
  (`{ propertyNames, from, to }`)가 생겼고, 판매 캘린더가 고른 건물+보이는 날짜로 이를 건다
  (`beds24LiveScopesOverlap`). 다른 화면(예약 캘린더·청소·모바일 홈)은 범위 없이 그대로 전부 받는다.
- **차단 동기화**가 `nextPageExists` 페이지를 끝까지 따라가고, 끝까지 못 읽은 건물은 지우지 않는다(반만
  지우면 뒤쪽 블락이 사라진다).
- **가격 웹훅의 건물 재읽기**도 쿨다운·대기 중인 가격 작업이 있으면 물러난다(요금 동기화·크론과 같은 규칙).
- **전송 실패 사유가 코드로 바뀌었다.** `beds24_price_jobs.results[].error` 가 한국어 문장 대신 코드
  (`verify_mismatch` 등)만 담고, 이력 패널이 `hsFailures`/`hsFailSample`(ko/ja/en)로 번역한다. 2026-09-30
  전 행(한국어 문장)은 그대로 원문 표시.
- **판매 캘린더 격자 자잘한 수정**: 「오늘 빈방만」 0실이어도 도구줄 유지(`vacantEmpty` 카피 신설) ·
  저장 후 실제로 보낸 칸만 선택에서 제거 · Shift 선택 기준점을 `{roomKey, date}` 로 저장 · 1박 갭 배지가
  고를 수 있는 갭만 세고 0이면 버튼 자체를 숨김 · 낙관적 값(pending) 소거 시점을 서버 값 일치/새 새로고침
  기준으로 정확화 · 행별 pending 계산(`sliceRowPending`) · 이력 호버 판정을 `:has()` 대신 `[data-hc]` 로.
- **판매 캘린더 속도(P2·P3).** 격자 데이터를 행 단위 + 내용 해시로 보내 새로고침 때 바뀐 행만 다시 그린다
  (`src/lib/ops-calendar-rows.ts`). 칸 이력은 호버 때 `loadOpsCellHistory`, 가격 개입 전환은 격자 뒤에
  `loadOpsPriceConversions` 로 받는다. rooms 1회 조회 · 요금 묶음 동시 조회. 실측: 서버 500~630ms →
  116~340ms(전체), 격자 데이터 509KB → 151KB. 브라우저 수동 확인은 아직.
- 문서: `33-calendar-write-features.md`(신설 다수 절) · `04-data-model.md`(RPC 2종) ·
  `05-rls-permissions.md`(RPC EXECUTE 권한) · `15-reservation-calendar.md`(신호 범위 참고).

## 2026-10-01 — 증분 정합성이 웹훅 놓친 취소를 못 잡던 버그

- **증상.** Beds24 에서 취소된 타카다노바바 6호실(`93352958`, 10/17~10/20)·7호실(`93427726`, 11/03~11/09)이
  우리 표에 confirmed 로 남아 있었다. 둘 다 API 로 만든 예약(referer `API`)이라 취소 웹훅이 오지 않았다.
- **원인.** 일 1회 정합성의 증분 경로(`modifiedFrom=<커서>`)가 「취소도 수정이라 걸린다」고 가정했는데, Beds24 는
  status 없이 부르면 취소를 빼고 준다(974건 중 0건 vs `&status=cancelled` 319건).
- **수정.** 증분 경로가 `modifiedFrom=<커서>&status=cancelled` 도 페이지 끝까지 가져와 활성분과 Beds24 자기 id 로
  합친다(취소 우선). 한쪽이라도 실패하면 partial → 커서 유지. 테스트 `beds24-incremental-cancelled.test.ts`.
- **prod 반영(배포 `ded671a` 후).** 아래 그룹 예약 `--apply`(창 백필이 `status=cancelled` 도 받음)로 두 행이
  `cancelled` 로 바뀌었고, 배포된 증분 경로 수동 트리거도 `ok · partial=false` 로 커서를 옮겼다.
- 문서: `01-beds24-integration.md`(modifiedFrom 절 정정) · `01-decision-log.md`.

## 2026-10-01 — Beds24 그룹(다객실) 예약이 한 행으로 합쳐지던 버그

- **증상.** Booking.com 다객실 예약 `5277809875`(O309 + O305, 10/29→11/01)가 우리 표에 O309 한 행만 있었다.
  O305(Beds24 `93328948`, `masterId 93328947`)가 매출 요약·가동률·캘린더 바·청소에서 전부 빠졌다.
- **원인.** Beds24 는 그룹 예약을 방마다 따로 된 예약으로 쪼개고(`masterId` 로 묶음) 채널 번호
  (`apiReference`)는 하나다. 우리 키 `<base>::room::<객실>` 의 base 가 `apiReference` 라 그룹의 방들이 같은
  base 를 쓰는데, 네 곳이 「base 가 같다 = 같은 예약」으로 판단했다: ① 후보 추출 dedupe(`booking-payload.ts`)
  ② 백필 활성/취소 병합 ③ 웹훅의 「방 이동 옛 행 삭제」 — 다른 방의 활성 행을 지웠다(마지막 웹훅 방만 남음)
  ④ 취소 경로 — 한 방을 취소하면 그룹 전체를 취소·삭제하고 `raw_payload` 도 덮었다.
- **수정.** 「같은 예약」은 **Beds24 자기 id(`raw_payload` 의 `bookId`/`id`)** 로만 판단한다. 방 이동은 같은
  id 의 방이 바뀐 경우뿐. 그룹의 각 예약은 자기 행 `<base>::room::<자기 객실>` 을 갖고, 같은 방 라벨에 다른
  예약이 겹칠 때만 `::bid::<id>` 를 붙인다. 웹훅·백필·복구(relabel)·취소 경로 모두 적용. 제약
  `unique(organization_id, source, source_reservation_id)` 는 그대로. 테스트 `beds24-group-bookings.test.ts`.
- **감사(드라이런, prod 읽기 전용).** `scripts/dev/beds24-group-bookings-audit.ts` — 2026-07-02~2027-10-01 에서
  그룹 예약 45건(21그룹) 중 **11건이 우리 행 없음(활성 8건)**: O305 `93328948`, O207/O210 `92685448`/`92685449`
  (12/25~1/1, 각 485,594), Ab302 `89328543`(1/1~1/6, 449,550), Ab202 `93620015`, 과거분 O206 `91907926` ·
  302 `92836081` · 302# `91144937`, 취소 3건. 쓰기를 가로챈 시뮬레이션으로 고친 백필이 11건 모두 자기 키로
  넣고 다른 예약 행을 덮지 않음을 확인.
- **복구(prod, 배포 `ded671a` 후 `--apply`).** 3,374건 upsert · skip 0. 누락 11건 → **0건**(활성 8 · 취소 3 각자
  자기 키로 추가). 전후 스냅샷 16,004 → 16,015행: 삭제 0 · 기존 행의 Beds24 id/키 변경 0 · 상태 변경은 위 취소 2건뿐.
- 문서: `01-beds24-integration.md`(「2026-10-01 Group (multi-room) bookings」) · `04-data-model.md` ·
  `01-decision-log.md`.

## 2026-10-01 — 판매 캘린더 Esc 로 전부 끄기

- 툴바 모드(가격 수정 · 최소 숙박일 · 차단) · 가격 개입 성공 · 목록 · 이력 · 매출 요약 · 오늘 빈방만을 Esc 한 번에 끈다.
  고른 칸이 있으면 첫 Esc 는 선택 해제. (`33-calendar-write-features.md`)
- 예약 막대의 브라우저 툴팁(이름 · 기간) 제거 — 눌러서 예약 상세로 본다.

## 2026-09-30 — 권한 예외 사유 선택화

- `/admin/users/[id]` 권한 예외 부여에서 사유가 선택 항목이 됐다(빈 칸이어도 저장). 필수 표시(*) 제거, 안내 문구에 「선택」.

## 2026-09-30 — 어드민 상단 예약 검색

- 상단 검색창(판매 캘린더 권한자)에서 고객명 · 예약번호 · 전화번호로 예약을 찾아 예약 상세 사이드 패널을 연다.
  이름은 띄어쓰기 · 성 순서 무관, 동명이인 등 여럿이면 아래 목록에서 고른다. 오른쪽 끝 ⌘K 장식 → 검색 버튼.
  (`05-admin-web-ia.md` → 「상단 예약 검색」)

## 2026-09-30 — 판매 캘린더 「매출 요약」 모달

- 툴바에 「매출 요약」 버튼(차트 아이콘). **보고 있는 창(30일/월간) × 고른 건물(0 = 전체, 다중)**의 총매출 ·
  수수료 · 수수료 뺀 금액 · 가동률 · ADR · RevPAR · 빈방(객실박, 오늘 이후 팔 수 있는 빈방 포함)을 가운데 큰
  모달(min(1280px, 96vw) × 92vh)로. 채널별(Airbnb · Booking.com · 직접·수기 · 기타) 누적 막대 + 표, 건물별 표 —
  줄을 누르면 그 건물 객실이 펼쳐진다(여럿 동시). 900px 아래에서는 건물 표가 카드로 쌓인다. ko/ja/en.
- 식은 STAY ARI Manager 건물 캘린더 그대로(사용자 결정 1) — `src/lib/ops-sales-summary.ts`(순수, 저쪽 함수 이식
  무작위 대조 테스트 포함). 읽기는 `readOpsSalesInputs`(ops-calendar.ts — 격자와 같은 객실 축·차단 규칙, 조회 넷 동시).
- 속도: 서버 ≈ 140–270ms(예전 방식 = 격자 읽기 전체 재사용 ≈ 184–890ms, WSL→Supabase 실측). 버튼 호버·포커스에서
  미리 부르고, 격자 서버 데이터 단위로 기억(라이브 새로고침 시 자동 폐기).
- 실측(2026-09, 아라키초A): 총매출 ¥8,614,085 · 수수료 ¥1,583,175 · 가동률 90.0%(297/330) · ADR ¥29,004 —
  원본 예약을 따로 합산한 값과 일치.
- 문서: `33-calendar-write-features.md` 「매출 요약」, `34-metrics-and-automation.md` 「매출 요약 모달 — 쓰는 식」.

## 2026-09-30 — 판매 캘린더 차단 막대 검정

- 판매 캘린더 BLOCK 막대를 옅은 회색 빗금 → 완전 검정 + 흰 라벨로. (`33-calendar-write-features.md`)
- 상단 「N시간 전 동기화」 → 「가격 N시간 전 기준」 + 마우스오버 안내(예약·차단은 실시간). 오해 방지.
- 30일 뷰의 달 경계: 1일 칸의 7.5px 글씨 → 날짜 머리 위 **달 줄**(2026년 9월 | 2026년 10월)로. 날짜를 가리지 않는다.

## 2026-09-30 — 모바일 미리보기 프레임 질감

- 어드민 「모바일 보기」 아이폰 프레임을 티타늄 림 + 검은 유리 베젤 두 겹으로, 측면 버튼을 금속으로,
  아일랜드에 카메라 렌즈 추가. 크기(BEZEL 13px)·iframe 구조는 그대로. (`05-admin-web-ia.md` → 모바일 미리보기)

## 2026-09-29 — 로그인 화면 초대코드 안내 문구

- `/auth/login` 하단 안내(`entry.inviteNote`)의 코드 문의처를 「매니저」→「개발자」로 변경
  (ko/ja/en 동시). 온보딩 화면의 초대코드 힌트 문구는 그대로.
- 로그인 화면 언어 선택: 데스크톱 폭(>1080px)에서는 모바일 하단 시트 대신 대시보드식 드롭다운으로
  펼친다. 좁은 폭은 `BottomSheet` 유지. (`05-admin-web-ia.md` → Admin Login)

## 2026-09-28 — 개발 서버 무한 로딩(옛 서비스 워커) 차단

- 증상: `.next` 를 지우고 `npm run dev` 를 다시 띄우면 일반 창은 무한 로딩, 시크릿 창은 정상.
  서버 로그에 브라우저 요청이 아예 찍히지 않았다.
- 원인: 예전 `npm start` 때 `localhost:3000` 에 깔린 프로덕션 SW(`public/sw.js`)가 남아 dev 요청을
  가로채고, 사라진 청크를 가리키는 옛 캐시를 내줬다. SW 등록은 프로덕션 전용이라 dev 에서는 누구도
  그것을 치우지 않았다.
- 조치: dev 에서만 `next.config.ts` 가 `/sw.js` 를 `public/sw-dev-reset.js`(kill switch)로
  rewrite(`beforeFiles`)한다. 브라우저의 SW 업데이트 확인이 이 파일을 받아 캐시 전부 삭제 →
  자기 등록 해제 → 열린 탭 새로고침. 프로덕션 동작은 그대로.

## 2026-08-07 — Documentation consistency synchronization

- Reconciled the live implementation with README, agent contracts, design/mobile-shell docs, Phase 14
  planning/status, feature workflows, data model/RLS, and environment setup.
- Current implementation is the baseline: warm-ivory/deep-navy mobile shell, implemented Phase 14
  modules, live attendance/payroll/annual-leave/permission-override/complaint surfaces, and the current
  environment-variable/scheduler contracts replace older future/deferred wording.
- Historical dated build notes remain for provenance but are explicitly marked as superseded where they
  would otherwise read as current status. Encoding-damaged sections/files were intentionally not repaired
  in this pass.

## 2026-09-11 — 모바일 미리보기 · 채용 마무리 · 성능

**모바일 미리보기 (완료).** 어드민 상단 「모바일 보기」가 전체 화면으로 넘어가는 대신 **아이폰 모양
프레임**을 띄운다. 안에 든 것은 `/mobile` iframe — 진짜 앱이고 세션 쿠키가 통해 로그인 상태 그대로
열린다. 상태바(시각 · 다이내믹 아일랜드 · 신호/와이파이/배터리)와 홈 인디케이터는 화면 안에 있고
앱은 그 사이를 쓴다(A안 — iframe 안에서는 safe-area-inset 이 0 이라 겹치면 앱 헤더·탭바와 부딪힌다).
설계·근거는 `docs/product/05-admin-web-ia.md` → 「모바일 미리보기」.

만들며 배운 것 둘:
- **포털은 `<div className="adm">` 으로 감싼다.** 콘솔 스타일·토큰이 전부 `.adm` 아래로 스코프돼
  있는데 포털은 `document.body` 로 나간다 — 감싸지 않으면 CSS 가 하나도 적용되지 않는다. 저장소에
  이미 같은 처리를 하는 곳(`cleaning-live-card`)이 있었는데 확인하지 않고 새로 만들었다.
- 「새 탭에서 열기」는 **두지 않는다**(사용자 확인 — 미리보기가 더 편하다). 같은 목적지로 가는 길이
  둘이면 하나는 안 쓰이고, 안 쓰이는 쪽이 먼저 낡는다.

**모바일 셸 — 본문 스크롤바를 감췄다.** 측면 메뉴는 원래부터 감추고 있었고 본문만 빠져 있었다.
스크롤 동작은 그대로다.

**성능 — 세션 워터폴 4단 → 2단.** `getCurrentAppSession` 은 모바일·어드민 모든 렌더가 지나는
길인데 `인증 → [4개 병렬] → 조직 → 개인 부여·차단` 이었다. 조직을 멤버십에 임베드하고 부여·차단을
같은 배치로 옮겨 `인증 → [5개 병렬]` 로 접었다. **뒤 한 단은 권한을 세션에 실으면서 새로 생긴
것이다.** 남은 후보: 미들웨어와 페이지가 각각 `auth.getUser()` 를 불러 인증 왕복이 2회다 — 실측
전에는 손대지 않는다(미들웨어는 회귀 위험 구역).

**채용 — 지운 지원서가 되살아나던 문제.** Firestore 원본이 남아 있어 하루 1회 전량 훑기가 다시
읽어 넣었다(이력서 파일까지). `job_application_deletions` 로 막았다 — §「지운 지원서는 되살아나지
않는다」. 그 밖에 엑셀 열 너비 자동 맞춤 · 선택한 지원자만 내보내기 · 체크박스 터치 영역 확대.

**뒤로가기 문서 정정.** 「MobileShell 이 엣지 스와이프를 직접 처리한다」는 서술이 코드에 없었다.
실제로는 OS·브라우저가 제공한다 — 다시 구현하지 않는다(결정 로그 2026-09-11).

## 2026-09-10 — 권한 아키텍처 재구성 (5단계: 채용·사용자관리 전환 완료)

사용자 지시로 **권한 모델 자체를 다시 세운다.** 역할 기반과 개인 지정을 하나의 모델에 담고,
차단(deny)까지 포함한다. 채용 기능 개발은 이 작업 동안 **보류**.

- 설계 문서 신설: `docs/engineering/14-permission-architecture.md`
- 결정 로그: 2026-09-10 (2)
- 핵심: 권한의 단위를 역할 배열 → **권한 키(capability)**. 기능 코드는 역할을 모르고
  `can(session, "job_application.read")` 만 묻는다.
  판정식 `NOT denied AND (granted OR role ∈ cap.roles OR platform bypass)` — **차단이 최우선**.
- 관리 위치: `/admin/users/[id]` 「권한 예외」 카드를 「권한」 카드로 확장(부여·차단·최종 유효 권한).
- 드리프트 방지: 역할표는 `src/config/capabilities.ts` 한 곳, 마이그레이션이 `capability_roles` 를
  거기서 채우고, 일치 테스트가 갈라짐을 잡는다. RLS 는 `has_capability(org, user, key)` 만 부른다.

**지금 하는 이유(실측 2026-09-10):** `membership_permission_overrides` **0행**,
`can_generate_report` **0명**, `attendance_payroll_admin` **0명** — 이전할 데이터가 없다.

**현재 상태 실측.** 정책 145개 중 31개가 `has_org_role` 로 역할 배열을 직접 들고 있고, 개인 예외를
반영하는 정책은 4개. 사이드바는 14개 메뉴를 **모두에게 무조건** 렌더한다
(`NavigationItem.allowedRoles` 는 선언만 되고 배선되지 않은 죽은 필드) — `field_manager`·`staff`
에게 「채용」 메뉴가 보이고 누르면 `/admin` 으로 튕긴다. 데이터 유출은 없다(서버 3중 게이트).

**이행 단계.** ~~1) 설계 문서~~ ~~2) 토대~~ ~~3) 관리 UI~~ ~~4) 사이드바~~ **5) 기능 전환 ← 진행 중**
(사용자 관리·채용 완료, 나머지는 하나씩).

**5단계 첫 전환 — 채용 (2026-09-10, 실제 권한이 바뀐 첫 변경).** 사용자 결정에 따라
`job_application.read/.triage/.delete` 로 옮겼다. 대표·전무는 역할로, 그 외에는 **개인 지정으로만**.
`office_admin` 자동 열람이 사라졌고, 현재 그 역할인 1명은 실제 채용 담당이라 개인 부여로 옮겼다
(열람·심사, 무기한). **삭제는 기본으로 주지 않는다** — 하드 삭제 + 이력서 파일 삭제라 되돌릴 수
없는 개인정보 파기다. RLS 정책도 `has_capability` 로 교체(`202609100002`).
실측: 개발자 전부 가능 / 담당자 열람·심사만 / 파트타임 전부 불가.
**개발자는 모든 권한을 갖는다**는 것을 전 키에 대해 검증하는 테스트를 추가했다(vitest 254건).

**5단계 두 번째 전환 — 사용자 관리 위임 (2026-09-10).** `memberships.manage_users` 불리언을
**제거**하고(`202609100003`) 위임을 `user.manage` 개인 부여로 옮겼다. 불리언은 누가 언제 왜 줬는지가
남지 않았다 — 권한 부여는 부여자·사유·회수를 함께 남긴다. 지우기 전 확인: 보유자 0명 · 참조 정책
0개 · 앱 코드 읽기/쓰기 전부 제거(초대 화면의 조직 선택기 포함).

**권한 아키텍처 — 구조는 여기서 마무리.** 적용 범위(실측): RLS 정책 146개 중 권한 키 사용 1개,
역할 배열 직접 30개, 나머지 115개는 조직 격리 등 권한 판정과 무관. 전환 완료는 채용·사용자 관리
둘이고, 나머지는 **그 기능을 만질 때 하나씩** 옮긴다 — 옮기지 않아도 예전 방식으로 정상 동작한다.
남은 것: 레거시 플래그 3종 흡수(보유자 0명), 기능별 전환, 권한 카드 시각 품질 조정.
2~4단계는 권한 무변경, 5단계만 실제 권한이 움직인다.

**2단계 완료 (2026-09-10).** `capabilities.ts`(레지스트리·판정식) · `capabilities-server.ts`(리졸버) ·
`202609100001_capability_foundation.sql`(원격 적용: `capability_roles` · `effect` 컬럼 ·
`expires_at` NULL 허용 · `has_capability()`) · `AppSession.capabilities` · 테스트 12건.
앱↔SQL 판정 일치를 실제 사용자 3명 + 임시 부여·차단 행으로 대조 확인(확인 후 삭제, 잔여 0행).
`npm run lint` · `npm run build` · vitest 251건 통과.

**3단계 완료 (2026-09-10).** `/admin/users/[id]` 「권한 예외」 카드를 **「권한」 카드**로 확장했다 —
최종 유효 권한 · 역할로 받은 권한(+제외 버튼) · 개인 지정(부여/차단 배지). 부여 드롭다운은
레지스트리가 정한 것만 내고, 기한 필수 여부도 키 정책을 따른다(비우면 무기한). 신규 i18n
ko/ja/en 동시(권한 키 라벨 3종 + UI 문구 11종). 시각 품질은 전체 완료 후 조정(사용자 지시).

**기존 키 4개를 레지스트리에 흡수하며 실측 반영.** `order_processor`·`maintenance_status_change`·
`property_room_manage`·`can_generate_report` 는 RLS·앱 코드가 그 문자열을 그대로 검사하므로 이름을
유지했고, `roles` 는 각 기능의 현재 RLS 정책에서 그대로 옮겼다.

**함정 하나를 잡았다.** DB 헬퍼 `has_org_role` 은 「목록에 owner 가 있으면 전무도 통과」로 동작하는데
초안 `has_capability` 는 그러지 않았다 — 같은 권한이 앱에서는 열리고 RLS 에서는 막히는 상태가 될
뻔했다. 양쪽에 동등 규칙을 넣고 전 키를 검증하는 테스트를 추가했다.
vitest 252건 통과.

**4단계 완료 (2026-09-10).** `NavigationItem.allowedRoles`(죽은 필드)를 `capability` 로 바꾸고
`admin-shell` 이 세션의 유효 권한으로 메뉴를 거른다. admin 페이지 14개의 게이트를 전수 확인해
**대부분은 숨기지 않는다**(추가 게이트가 없으므로 숨기면 오히려 틀린다). 첫 적용은
`/admin/users` — 위임 플래그 보유자 0명이라 실제로는 개발자만 열 수 있는데 메뉴는 전원에게
보이고 있었다. 적용 후 실측: 개발자 겸 owner 보임, 사무직 안 보임. 페이지 게이트
(`actorCanOpenUserManagement`)도 같은 키를 인정하게 해 판정이 두 벌이 되지 않게 했다.

**미결(설계 확정에 필요).** 채용 권한의 `roles` 값 · 현재 `office_admin` 1명 처리 ·
읽기/쓰기 키 분리 여부. (14번 문서 §10)

## 2026-09-09 — 채용(Recruit) 모듈: 수신 · 콘솔 · 실시간 갱신

외부 채용 사이트(haru-recruit / Firebase)의 지원서를 Foldy 로 받아 읽고 분류하는 흐름.
도메인 계약은 `docs/product/30-recruit-workflow.md`.

**구현 완료 (Foldy 쪽).**

- `job_applications` + 비공개 버킷 `recruit-resumes` + RLS(owner / 전무 / office_admin /
  platform_admin 만 읽기) + 수신 웹훅 `POST /api/recruit/applications`
  (마이그레이션 `202609090001` ~ `202609090003`, 전부 원격 적용 완료).
- 기존 지원서 **194건 백필 완료** (이력서 89건 전부 비공개 버킷으로 복사, 실패 0건).
- `/admin/recruit` 콘솔 — 표 + 신호 칩, 상세 패널, 상태 분류(`pending`/`screening`/`interview`),
  연락처 기본 마스킹, 재지원 이력(전화번호 일치), Excel·PDF 내보내기(연락처 제외).
- **실시간 갱신** — `RecruitLiveRefresh`(`recruit-live-refresh.tsx`)가 Supabase Realtime 신호를 받아
  `router.refresh()` 한다. 캘린더와 같은 패턴. **행 데이터는 웹소켓으로 보내지 않는다** — 신호만
  받고 서버 렌더를 다시 받아, 화면 값은 언제나 마스킹·권한 검사를 통과한 서버 결과다. 구독도 select
  RLS 를 통과해야 하므로 권한 없는 세션은 신호조차 못 받는다.
  (마이그레이션 `202609090004_enable_job_applications_realtime.sql`, 원격 적용 완료.)

- **비용 최적화 (2026-09-10).** 조건 조회(`runQuery` + `createdAt > last_success_at`, 10분 겹침)로
  바꿔 Firestore 읽기가 **하루 15,000건(무료 한도의 30%) → 약 300건(0.6%)** 으로 떨어졌다.
  새 지원서가 없으면 0건을 읽는다. 하루 1회 전량 훑기는 `createdAt` 없는 구 문서용으로 유지.
- **자동 연동 — 당겨오기(pull).** `POST /api/recruit/sync` + GitHub Actions
  (`.github/workflows/recruit-sync.yml`, 5분 주기 + 하루 1회 전량 훑기) + 콘솔을 여는 순간 1회.
  마이그레이션 `202609090005_recruit_sync_state.sql`(원격 적용 완료)이 60초 스로틀·마지막 결과를
  들고 있다. **환경변수·시크릿 설정이 필요 없다** — 외부 입력을 받지 않는 경로라 위조가 불가능하다.

**계획이 뒤집힌 이유 — 문서 전제가 틀렸다.** 「채용 사이트에 이미 `onApplicationCreated` Cloud
Function 이 돈다」는 전제로 push 를 설계했으나, 저장소(`KIMHYUNJUN95/haru-job-web`)를 확인하니
**함수가 존재하지 않는다**(`functions/` 없음, `firebase.json` 은 hosting 만). 지원서는 브라우저가
Firestore 에 직접 쓰고(`ApplicationPage.tsx:99`), Slack 알림도 브라우저 fetch 다. 함수를 새로
만들려면 Blaze(카드 등록)가 필요해 「무료」 조건과 충돌하므로 pull 로 뒤집었다.

**아직 열려 있는 것.**

1. **Firestore 가 공개 읽기 상태다.** 지원자 개인정보가 URL 만 알면 열린다(2026-09-09 재확인, 키
   없는 REST 호출이 200). 잠그는 것이 맞지만 **잠그면 당겨오기가 죽는다** — 그때는 서비스 계정 키 +
   Vercel 환경변수가 필요해진다. 잠글 때 pull 경로를 함께 옮겨야 한다.
2. `RECRUIT_WEBHOOK_SECRET` 미설정 — push 경로(`/api/recruit/applications`)는 여전히 503 이다.
   당겨오기가 대신하므로 지금 막히는 것은 없다. Cloud Function 을 붙일 때 설정한다.
3. Slack 웹훅 URL 이 채용 사이트 클라이언트 번들에 들어 있다(`VITE_SLACK_WEBHOOK_URL`).

Vercel Deployment Protection 은 **끄지 않는다.** Standard Protection 은 프리뷰만 막고 프로덕션
도메인은 통과시킨다(웹훅이 401 이 아닌 503 을 돌려주는 것으로 확인). 프로덕션 도메인은
`stay-ops-two.vercel.app` — 문서에 있던 `stayops.vercel.app` 은 낡은 값이라 정정했다.

**곁다리로 발견(미수정).** `mobile-calendar-live-view.tsx` 가 `reservation_internal_notes` 도
구독하는데 그 테이블은 `supabase_realtime` publication 에 없다 — **그 구독은 조용히 죽어 있다.**
내부 메모 변경은 실시간으로 반영되지 않는다.

## 2026-09-08 (2) — 수동 컴플레인 상세 패널 신설

**증상.** 외부 리뷰 상세의 「연결된 컴플레인」을 눌러도 수동 컴플레인 **목록 전체**로만 갔다. 어느
것이 그 컴플레인인지 알 수 없다. 더 근본적으로는 **수동 컴플레인의 본문·사진·평점·게스트를 콘솔에서
볼 방법이 아예 없었다** — 목록 행은 제목·상태·건물·날짜·작성자만 보여 주고 클릭도 되지 않았다.

**새 라우트가 아니라 패널로 구현했다.** 문서는 `/admin/complaints/[id]` 라우트를 가정했지만, 이
콘솔은 상태를 전부 쿼리스트링으로 들고 서버 렌더 한 번으로 끝낸다(`?review=<id>` 와 동일). 라우트를
새로 파면 같은 콘솔 안에 화면 전환 방식이 두 가지가 생겨 「하나의 운영 콘솔」 계약을 깬다
(CLAUDE.md §4). `ReviewDetailPanel` 과 **같은 `.panel` 프리미티브·오버레이**를 그대로 쓴다.

- `?complaint=<id>` → `ComplaintDetailPanel`(서버 컴포넌트). 본문·첨부 사진·평점·건물/객실/예약
  참조·게스트·등록자·등록일·처리일.
- 목록 행 본문이 그 패널로 가는 링크가 됐다. **삭제 버튼은 링크 밖**에 둔다(중첩 인터랙티브 금지).
- 사진은 96px 썸네일 그리드, 원본은 새 탭. 콘솔에 라이트박스 프리미티브가 없어 새로 만들면 모바일과
  두 벌이 되므로 만들지 않았다.
- 신규 i18n 5개(`noDescription` · `photosTitle` · `authorLabel` · `createdAtLabel` ·
  `resolvedAtLabel`) ko/ja/en. 나머지 라벨은 기존 키 재사용.

## 2026-09-04 (2) — 로그인 실패 문구가 삼켜지던 버그 수정

미들웨어가 `/auth/login?...&error=…`(앱 자신의 에러 파라미터)를 Supabase 콜백으로 오인해
`/auth/callback` 으로 가로챘고, 거기엔 `code` 가 없어 다시 로그인으로 튕기면서 **에러 파라미터가
사라졌다.** 그 결과 모든 로그인 에러 문구가 표시되지 않았고, 사용자는 비밀번호가 틀려도 이유를 알
수 없이 초기 화면만 반복해서 봤다.

`/auth/login` 에서는 `code` / `error_description` / `error_code` 로만 콜백을 판정하도록 좁혔다.
다른 경로의 콜백 구제 동작은 그대로다. 프로덕션 빌드로 4개 URL 검증 완료.

**기존 버그다**(`middleware.ts` 최종 수정은 Beds24 커밋 `1a86c44`).

## 2026-09-04 — RLS 성능·노출 정리

- **스모크 테스트:** 프로덕션 빌드 부팅·렌더·미들웨어 정상, 에러 0건. React Compiler 활성화가 기본
  동작을 깨지 않았음을 확인(대화형 플로우는 실기기 확인 필요).
- **`auth_rls_initplan`** — 투두 5개 테이블 9개 정책을 `(select auth.uid())` 로 감쌌다
  (`202609040001`). 정규화 대조로 권한 무변경 확인. DB 전체 111건 중 투두분만 처리 — 나머지는 해당
  기능을 만질 때 같은 레시피로.
- **`has_permission_override` 노출 차단** (`202609040002`). 이 헬퍼만 `target_user_id` 를 인자로
  받아 **비로그인 호출자도 임의 사용자의 권한 오버라이드를 조회**할 수 있었다. ALL 정책에서 쓰이므로
  EXECUTE 회수 대신 함수 가드(로그인 + 조직 멤버십)로 막았다. 타 조직 훑기도 함께 차단.

**남은 대시보드 작업:** 유출 비밀번호 보호(HaveIBeenPwned 대조)가 꺼져 있다 — Supabase Dashboard
토글 하나. 코드로는 못 바꾼다.

## 2026-09-03 (3) — React Compiler 활성화

구조 점검 ②(대형 컴포넌트의 메모이제이션 경계 부재)를 손으로 쪼개려다, **코드가 켜져 있다고 전제한
React Compiler 가 실제로는 꺼져 있었다는 것**을 발견했다(`tasks-workspace.tsx` 의 여러 주석이 그
전제로 쓰여 있다). 수동 분해 대신 컴파일러를 켰다 — 90개 넘는 state 에 결합된 4900줄 컴포넌트를
손으로 분리하는 것보다 훨씬 안전하고 효과가 크다.

`next.config.ts` → `reactCompiler: true`. 검증: 앱 전체 **536/536 컴포넌트 컴파일 성공**, 호환 불가
라이브러리 없음, 프로덕션 빌드 통과. 되돌리려면 그 한 줄을 지우면 된다.

파일 크기 자체는 그대로다. 성능 이유가 사라졌으므로 앞으로 큰 패널은 **가독성 목적으로만, 만질 때
하나씩** 분리한다.

**런타임 수동 QA 미실시** — 컴파일러 활성화는 빌드 파이프라인 변경이라 실기기 확인을 권한다.

## 2026-09-03 (2) — DB 타입 재생성 + 투두 RLS 조직 스코프

- **콘솔 조망 범위 확정:** 관리자 콘솔은 «본인 참여 업무만» 유지(사용자 결정). 코드 변경 없음.
- **투두 RLS 에 조직 스코프 추가** (`202609030002`). SELECT/UPDATE/DELETE + 회차 테이블 2개.
  가시성 변화 없음(활성 사용자 4명 전원 83/0/0/0 동일), 플랫폼 관리자 경로 유지.
- **`src/types/database.ts` 재생성.** 손유지 파일에 `Relationships` 가 없어 supabase-js 의 스키마
  제약을 못 만족하고 쓰기 인자 타입이 `never` 로 무너져 있던 것을 근본 해결. 코드베이스 전체에서
  `as never` 187곳 제거, 우회 헬퍼 `db-write.ts` 삭제. select 상수를 문자열 리터럴로 바꿔 조회 결과도
  타입이 잡힌다. **66개 테이블 전체의 쓰기가 컬럼명·타입 검사를 받는다.**

검증: lint / build / vitest 202건 통과. 65개 파일 변경.

## 2026-09-03 — 미적용 마이그레이션 2건 적용 + 알림 enum 누락 복구

투두 구조 점검에서 타입을 재생성해 보다가 발견한 근태·알림 결함의 원인을 추적한 결과, 코드가 아니라
**마이그레이션 미적용**이었다. 상세는 `docs/planning/01-decision-log.md` → 2026-09-03.

- `202606180003_attendance_session_fixes` (6/18자) 미적용 → `target_month` 컬럼 부재로 **세션 없는
  정정 요청 생성이 실패**하고 월 마감 판정이 그 건수를 항상 0으로 집계했다.
- `202607030003_attendance_finalized_snapshot_unique` (7/03자) 미적용 → 동시 마감 시 확정 스냅샷
  중복 가능.
- `notification_type` enum 에 `bug_report_activity` 누락 → 버그리포트 알림이 조용히 전부 실패했다.
  `202609030001_bug_report_notification_type.sql` 신설·적용.

적용 전 데이터 영향 0건 실측 후 진행. 적용 후 객체 생성 및 enum 12개 확인.

**교훈:** `supabase/migrations` 에 파일이 있는 것과 원격에 적용된 것은 다르다. 두 건 모두 2개월 이상
방치됐고 실패가 조용해서(에러 삼킴/null 결과) 드러나지 않았다. 생성 타입과 주기적으로 대조할 것.

## 2026-08-25 — 투두(Todoist) 회귀 5건 수정

사용자 제보에서 시작한 전수 점검. 성격이 다른 결함 5건을 한 사이클에 고쳤다. 상세 근거는
`docs/planning/01-decision-log.md` → 2026-08-25.

- **[데이터 손실]** 「오늘로/내일로 이동」이 반복 시리즈 앵커(`recurrence_instance_date`)를 다시 써서
  반복 위상을 바꾸고 **쌓인 지연 백로그를 소멸**시켰다. 표준 반복 업무는 이제 네 이동 액션 모두에서
  `recurring_series` 로 거절되고, UI(모바일 스와이프 · 콘솔 행 메뉴)에서도 항목이 사라진다. 앵커를
  바꾸는 유일한 경로는 사용자의 명시적 편집이다 — 2026-07-30 「고정 앵커」 계약의 복원.
- **[중복 생성]** 「오늘로 가져오기」가 오늘 회차와 중복되는 사본을 만들었다. 오늘 회차가 아직 열려
  있으면 사본을 만들지 않는다. 사본은 `due_at` 앵커로 교체 — 기존 `scheduled_date` 방식은 다음 날
  오늘·지연·내일 어디에도 안 떴다.
- **[중복 생성]** 추가 버튼 더블 탭으로 작업이 2건 생성됐다(빠른 추가 · 상세 폼 · 콘솔 인라인 추가
  전부). 세 경로에 동기 ref 잠금 + 전송 중 버튼 비활성화.
- **[오동작]** 반복 업무를 상세에서 완료하면 앵커 회차가 완료되고 목록의 오늘 것은 남았다. 회차
  날짜를 전달하도록 고치고, 회차 컨텍스트 없이 열린 반복 상세는 완료 버튼을 숨긴다.
- **[반응성]** 콘솔 체크박스 완료에 낙관적 갱신을 이식하고(모바일과 동일 모델), `revalidatePath` 와
  중복이던 `router.refresh()` 를 제거해 왕복을 2회 → 1회로 줄였다.

이어서 모바일 **실행 취소 토스트와 반복 지연 카드를 다시 디자인**했다(사용자 승인 2026-08-25).
토스트 네 곳이 각자 `bottom-[92px]` 를 하드코딩해 `env(safe-area-inset-bottom)` 을 무시하고 있어,
홈 인디케이터 기기에서 탭바 중앙 스퀘어클과 겹쳤다 — `--tabbar-h` / `.toast-dock` 으로 높이를 한 곳에서
계산하고, 마크업 4벌을 공용 `TaskToast` 로 통합했다(아이콘 칩 + 메시지 + 36px 실행 취소 알약, 닫기 X
제거, 토스트 표시 중 FAB 후퇴). 지연 카드는 전폭 액션 구조로 교체. 계약은
`docs/product/16-mobile-navigation.md` → "2026-08-25 떠 있는 토스트".

공유 헬퍼 3개를 `src/lib/task-occurrences.ts` 에 신설해 모바일·콘솔의 복붙 쌍둥이를 통합했다
(`hasOpenOccurrenceOn` / `createCarryOverTask` / `occurrenceStatesForTask`).

검증: `npm run lint` · `npm run build` · `npx vitest run src/lib/__tests__/`(175건) 모두 통과.
수동 QA(모바일 실기기 · 콘솔 브라우저)는 미실시.

「오늘로 가져오기」 결과 토스트도 붙였다 — 사본을 만들지 않는 갈래에서는 화면에 새로 생기는
항목이 없어 «눌렀는데 아무 일도 없다»로 보였다. 기존 데이터 백필도 실행했다: 해당 행 5건 중
**열려 있던 1건**만 `due_at` 앵커로 옮겼고(나머지 4건은 완료 상태라 가리는 것이 없다), 상세는
결정 로그 2026-08-25 항목에 남겼다.

**미착수로 남긴 항목:** (a) 콘솔에서 관리자가 남의 반복 백로그를 당기면 사본이 관리자 앞으로 생겨
담당 직원에게 안 보인다(권한 정책 판단 필요) (b) 모바일 `today` 가 서버 렌더 시점 값이라 PWA 를 켠
채 JST 자정을 넘기면 stale.

## 2026-08-11 — "Complaints" renamed to "Guest Feedback"

- The feature is now `게스트 피드백` / `ゲストフィードバック` / `Guest Feedback` on both the admin
  sidebar and the mobile screen title, because the module also carries every Airbnb / Booking.com
  review (good ones included) and the problem-room rollup.
- Mobile navigation uses a shorter label (`피드백` / `ゲストの声` / `Feedback`): bottom-tab labels
  render at 10.5px in a ~72px column, so the full name would wrap and grow the tab bar.
- Display name only. Routes (`/admin/complaints`, `/mobile/complaints`), the `complaints` nav id, the
  `customer_complaints` table, and the `dictionary.complaints` namespace are untouched, so bookmarks
  and saved `profiles.bottom_nav_tabs` values keep working. Complaint-entity copy (수동 컴플레인,
  컴플레인 등록/삭제/전환) is unchanged.
- Verification completed: `npm run check:i18n` (19 tests), `npm test` (182 tests), `npm run lint`
  (0 errors; 11 pre-existing warnings), and `npm run build` all pass.

## 2026-08-07 — Complaint building names localized (admin + mobile)

- The problem-room aggregation (`summarizeReviewsByPlace`) now takes a `locale` and returns a
  localized `label` per building alongside the canonical `name`, using the same path as the calendar
  (`getCanonicalPropertyName` → `localizePropertyName` + `dictionary.cleaning.buildingLabels`).
- The admin problem-room table showed raw Beds24 names (`Okubo_A (B棟)`, `Okubo_C (kr)`); it now
  renders the shared label. The admin external-review rows and the right-side review detail panel
  are localized the same way.
- The mobile problem-room board consumes the aggregation's `label` instead of re-mapping locally, so
  both surfaces cannot drift apart again.
- Verification completed: `npm run check:i18n` (19 tests), `npm test` (175 tests), `npm run lint`
  (0 errors; 11 pre-existing warnings), and `npm run build` all pass.

## 2026-08-07 — Compact mobile task undo toast

- Mobile task completion, deletion, and recurring-occurrence skip undo toasts keep their current
  design and behavior but use reduced padding, gaps, typography, icons, and action controls.
- Mobile undo messages are single-line and omit occurrence/next-occurrence dates for a cleaner bar.
- The admin task-console undo toast is unchanged.
- The mobile task-detail options menu now closes on an outside press or `Escape` without blocking
  the pressed screen control.
- Verification completed: `npm run check:i18n` (19 tests), `npm test` (175 tests), `npm run lint`
  (0 errors; 11 pre-existing warnings), and `npm run build` all pass.

## 2026-08-07 — Mobile recurring-task delete parity

- Completed: mobile Today/Tomorrow/Calendar occurrence cards preserve a server-validated occurrence
  date when opening task detail.
- The mobile detail delete sheet now matches the admin console with “skip this date” and “delete the
  whole series”. Skipping returns to the source task view and keeps the existing six-second undo path.
- Resolved occurrences (`completed`, `skipped`, `moved`) cannot be overwritten by the skip action, and
  recurrence-date validation is shared by the detail route and server action.
- Verification completed: `npm run check:i18n` (19 tests), `npm test` (175 tests), `npm run lint`
  (0 errors; 11 pre-existing warnings), and `npm run build` all pass.

## 2026-08-06 — Admin/Mobile multilingual hardcoding audit and repair

- Dashboard and mobile production surfaces are normalized so visible copy, accessibility labels, counters, dates, units, print headings, and generated history labels resolve through `ko`/`ja`/`en` dictionaries or locale-aware formatters.
- Lost-and-found admin restore history now follows a locale-neutral storage contract and is translated on display.
- The fixed Japanese `休暇届` company form remains the only documented language-specific domain-template exception; it is not application UI copy.
- Verification completed: `npm run check:i18n` (19 tests), `npm test` (170 tests), `npm run lint` (0 errors; 11 pre-existing warnings), and `npm run build` all pass.

Use this together with:

- `docs/planning/04-project-workflow.md`
- `docs/engineering/06-implementation-plan.md`
- `docs/planning/01-decision-log.md`

## Current Build Stage

```txt
Phase 13: QA and Internal Rollout — in progress; Phase 14 feature batch implemented (2026-08-07)
```

- **영수증 정산(활동비·경비) 기획 (2026-08-05). 구현 착수 전.** 월 1회 A4 에 영수증을 붙이고
  형광펜을 긋고 엑셀에 손으로 치고 대조하는 과정을 없애는 것이 목표다. 개인별·월별로 **A4 인쇄물
  + 엑셀 한 쌍**을 뽑고, 번호로 사진과 엑셀 행을 이어 대조를 불필요하게 만든다. OCR(Azure 무료
  구간)이 금액·날짜·가게명을 채우되 **저장 전 사용자 확인은 필수**다. **전자장부 요건은 지지
  않는다** — 원본을 계속 보관하므로 법 요건에서 자유롭고 목표는 그대로 달성된다. 새 모듈이 아니라
  **교통비 정산 모듈 확장**이다. 엑셀 서식 미확정. 기준 문서: Product `29`, decision log.

- **Slack 업무일지 전송 정상화 (2026-08-05).** 모바일에서 안 보내지던 원인은 코드가 아니라 **배포
  환경변수 누락**이었다(`SLACK_DAILY_REPORT_WEBHOOK_URL` 이 로컬 `.env` 에만 있고 Vercel 에 없었다 —
  대시보드에서 됐던 건 로컬 실행이었기 때문). 같이 정리: `CRON_SECRET` 도 없어 크론 2개가 매일
  403 으로 조용히 실패하던 상태였고, `.env.example` 에 "프로덕션 금지" 로 적힌 개발용 시드 로그인
  변수 2개가 Production 에 올라가 있어 삭제했다. **감사 기록은 별개 버그였다** — `target_id` 가
  uuid 컬럼인데 `userId:날짜` 문자열을 넣어 매번 거절됐고 결과를 확인하지 않아 조용히 사라지고
  있었다(성공 기록 0건). 기준 문서: Product `18`.

- **청소 현황 과거·미래 날짜 조회 (콘솔, 2026-08-04).** `/admin/cleaning` 오늘 현황 탭에 날짜
  이동·선택을 붙였다. 대상은 예약에서 파생되므로 날짜만 바꾸면 그대로 계산된다. **과거에서는
  "대상(재계산) vs 세션(사실)"이 겹쳐 빠뜨린 청소가 드러나고**, 완료 건은 담당자·시각·소요시간이
  나온다. 두 방향의 한계(과거=재계산이라 그날 화면과 다를 수 있음, 미래=예약이 덜 차 적게 보임)를
  화면에 명시한다. 미래 날짜에는 대리 완료를 숨긴다. 공용 `AdminDatePicker` 에 `allowFuture`
  옵션을 추가(기본값은 기존 동작이라 근무표 영향 없음). **모바일도 같은 날 추가** — 전용
  `CleaningDaySwitcher`(네이티브 달력, §4a 는 콘솔 한정), 오늘이 아니면 시작 버튼 전부 차단
  (시작 액션이 `cleaning_date` 를 항상 오늘로 기록하므로 엉뚱한 날에 생긴다), 완료 건은 담당자·
  시각 표시. **권한이 없는 사람에게는 "기록 없음"을 그리지 않는다** — RLS 상 part_time_staff 는
  본인 세션만 보여(실측 0/29) 남의 청소가 빠뜨린 것처럼 읽히기 때문. 청소 세션 읽기 권한을
  조직 전체로 넓히는 결정은 **미결**. 기준 문서: Product `07`.

- **근태 퇴근 미기록 `abandoned` 도입 (2026-08-04).** 어제 퇴근을 깜빡한 세션 하나가 오늘 출근을
  막고 있었다(실제 20일 차단). 열린 근무 1인 1개 제약이 날짜를 보지 않아서다. 지난 운영일의
  `open` 은 출근 시점에 `abandoned` 로 옮기고 새 출근을 통과시킨다. **`clock_out_at` 은 비운다** —
  시각을 추정해 채우면 그 값이 그대로 급여가 되기 때문. 급여는 제외(0원), **월 마감은 계속 차단**해
  누군가 반드시 정리하게 한다. 해소는 기존 수단(정정 요청 승인 / 관리자 직접 수정 / 무효 처리)을
  그대로 쓴다. 본인 근태 홈에 경고 배너(ko·ja·en). 마이그레이션 `202608040001` 원격 적용 완료,
  기존 미퇴근 2건 전환. 기준 문서: Product `21`.

- **청소 시작 교착 수정 (2026-08-04).** "셋팅 시작이 안 된다"의 실제 원인. 유니크 인덱스
  `one_active_per_org_user` 가 날짜를 보지 않는데 화면은 **오늘 세션만** 읽어서, 지난 날짜의
  미완료 세션이 남으면 보이지도 않고 새 시작도 막는 영구 교착이 됐다(실제로 6/30 세션이 34일간
  차단). `getMyActiveCleaningSession()` 으로 날짜 무관 조회를 만들어 화면이 항상 그 세션을
  보여주게 하고, 오늘이 아니면 경고 배너로 푸는 방법을 안내한다. 기준 문서: Product `07`.

- **"조용한 실패" 전면 점검 (2026-08-04).** 서버 액션이 `?error=` 로 넘긴 실패 사유가 화면에서
  사라지던 문제. 청소는 사전에 사유 6종이 없었고(→ "셋팅 시작이 안 된다"로 보고), **모바일 주문**과
  **관리자 수리·점검 목록**은 `?error=` 를 읽지도 않고 있었다. 분실물·수리 신고·수리 상세는
  `?? null` 이라 미지 키에 침묵했다. 전부 `?? save_failed` 폴백으로 통일하고, 주문 폼에는 errors
  사전을 새로 만들었다(ko/ja/en). 재발 방지로 `action-error-keys.test.ts` 를 추가해 13개 액션
  파일의 키를 세 로케일 사전과 대조한다(52케이스). 기준 문서: Product `07`.

- **`/mobile/tasks` 프로덕션 장애 수정 (2026-08-04).** 2026-08-03 항목 선택 기능에서
  `dictionary.tasks.reportPickCount` 를 함수로 넣어, `dict.tasks` 를 통째로 클라이언트 컴포넌트에
  넘기는 지점에서 RSC 직렬화가 실패했다("Functions cannot be passed directly to Client
  Components"). 투두 탭 전체가 에러 바운더리로 떨어졌고 약 12시간(8/3 11:40Z ~ 23:53Z, 8건/2명)
  지속됐다. Vercel 런타임 에러 로그로 특정. 자리표시자 문자열 + `.replace()` 로 되돌리고,
  `tsc`·lint 가 못 잡는 종류라 `dictionary-serializable.test.ts` 가드를 추가했다.

- **폴백 화면 다국어화 (2026-08-04).** 모바일 `error.tsx` / `not-found.tsx` 가 ko+ja+en 을 한꺼번에
  쌓아 보여주던 것을 **사용자 언어 하나로** 바꿨다. "세션 로케일을 알 수 없다"는 기존 근거가 틀렸다 —
  루트 레이아웃이 `<html lang>` 에 세션 언어를 쓰고(클라이언트 경계에서 읽힘), `not-found.tsx` 는
  서버 컴포넌트라 세션을 직접 읽는다. 3개 국어 병기가 실제 레이아웃도 깨고 있었다(버튼 라벨이 단어
  중간에서 접히고 "Home" 이 알약 밖으로 나감). 문구는 `src/lib/fallback-copy.ts` 에 두어 사전 모듈과
  분리했다 — 앱이 고장난 상태에서 떠야 하는 화면이 11,000줄 사전 청크에 의존하면 안 된다.
  `/offline` 은 서비스 워커가 네트워크·세션 없이 캐시에서 내보내므로 3개 국어 병기를 유지한다.
  같은 사이클에 **에러·오프라인 화면의 가짜 로고**도 걷어냈다 — 두 화면이 제품 어디에도 없는
  그라데이션 박스 + 이탤릭 "S" 를 직접 그리고 있었다. 실제 PWA 아이콘(`icon-192.png`)으로 통일해
  콜드런치·에러·404·오프라인이 한 브랜드로 읽힌다. 오프라인 화면은 네트워크가 없어 `/_next/image`
  를 못 타므로 `<img>` 를 쓰고, 아이콘을 SW 프리캐시에 추가한 뒤 캐시 이름을 `stayops-static-v2`
  로 올렸다.

- **현장 활동 자동 수집 (2026-08-04).** 청소 완료·유지보수 완료·린넨 반품 등록·주문 요청이 투두
  **완료·기록 탭과 업무일지**에 자동으로 올라온다. `tasks` 행은 만들지 않고 `src/lib/field-activity.ts`
  가 읽을 때만 합친다 — 자동 생성은 오늘/관리함 오염, 되돌리기 계약 충돌, 원본 수정 시 이중 관리
  때문에 기각했다. 시작·신고·접수는 완료가 아니라서 제외하고, 분실물과 근태도 뺐다. 린넨·주문은
  하루 한 줄로 접는다. 줄은 읽기 전용이고 필터가 걸리면 감춘다. 기준 문서: Product `18`/`28`,
  Engineering `09`.

- **Todo 업무일지 — 보낼 항목 선택 (2026-08-03).** 보고서에 자동으로 들어가던 완료 항목을 사용자가
  **골라서 뺄 수 있게** 했다. 서버는 완성 문자열 하나 대신 `{ text, items, template }`(`DailyReportDraft`)
  를 내려주고, 체크된 항목만으로 본문을 다시 조립한다 — **번호와 합계도 선택 기준으로 다시 매겨진다.**
  기본은 전체 체크(빼는 쪽이 예외), 전체 선택/해제 토글, 0건이면 복사·Slack 전송 잠금. 조립 로직은
  `src/lib/daily-report.ts` 한 곳에만 두고 모바일 `ReportSheet` 와 콘솔 보고서 모달이 함께 부르므로
  두 화면의 형식이 갈라질 수 없다. 기준 문서: Product `18`/`28`, Engineering `09`.

- **Todo 업무일지 Slack 단일 채널 전송 구현 (2026-08-03).** 모바일과 `/admin/tasks`의 기존 보고서
  편집 양식에 `Slack으로 보내기`를 추가했다. 사용자 최종 편집 본문을 그대로 서버 전용 Incoming Webhook으로
  전송하며, 기존 보고서 권한을 서버에서 다시 확인한다. 작성자 식별은 보고서 본문의 담당자 줄로 충분하므로
  Slack 계정 매칭은 만들지 않았다. URL은 `SLACK_DAILY_REPORT_WEBHOOK_URL` 환경변수만 읽고 클라이언트/
  코드/문서/감사 로그에 저장하지 않는다. 성공 전송은 `audit_logs.task_daily_report_slack_sent`에 본문 없이
  날짜·문자 수만 기록한다. 웹훅 설정은 배포 환경에 별도로 필요하다. 기준 문서: Product `18`/`28`,
  Engineering `07`/`09`/`04`, decision log.

- **컴플레인 외부 리뷰 — 1차 구현 (2026-08-05): DB · 서버 · 어드민 콘솔.**
  - **DB** `supabase/migrations/202608050001_external_reviews.sql` — `external_reviews`(24컬럼),
    `review_translations`, `customer_complaints.external_review_id` + `external_review_snapshot`.
    인덱스 4개(제공자·기간 / 위험도·점수 / 건물·객실 / 미전환 위험 partial), 리뷰 1건당 컴플레인
    1건을 강제하는 partial unique index. RLS는 **SELECT 전용** — 수집·전환은 service-role 서버 경로만
    쓴다(attendance 테이블과 같은 패턴). `src/types/database.ts` 동기화 완료.
  - **서버** `src/lib/external-reviews.ts` — `calcRiskLevel()`(Airbnb ≤3, Booking ≤7.0, **경계 포함**,
    3값), 목록/상세, 기간 집계 `summarizeReviewsByPlace()`(건물→객실, 플랫폼별 평균·리뷰 수·문제
    건수·문제 비율, `unrated` 제외, 객실 미연결 별도 집계, `property_type = 'standalone'`은 객실 행
    없음), `convertReviewToComplaint()`(역할·조직·중복 전환 재검증 + 리뷰 스냅샷 보존).
    `private_feedback`은 목록/집계 SELECT에서 제외하고 상세에서만 읽는다.
  - **수집** `src/lib/beds24/reviews-sync.ts` — 룸타입/건물 단위 호출, 페이지네이션,
    `X-RequestCost`/`X-FiveMinCreditLimit-Remaining` 확인 후 잔여가 낮으면 중단(다음 주기가 이어받음).
    Airbnb는 날짜 파라미터가 없어 전량 수신 후 서버에서 90일로 자르고, **양방향 리뷰라 게스트 작성분만**
    저장(`reviewer_role` / `submitted` / `hidden`). Booking.com 객실은 `reservation_id` →
    `reservations.source_reservation_id` 역조회로만 얻고 실패 시 null.
  - **Airbnb 예약·게스트 매칭 (2026-08-06)** — 리뷰의 `reservation_confirmation_code`(2,214/2,214건
    보유)를 `reservations.raw_payload->>apiReference`로 조회해 `reservation_id`·`guest_display_name`을
    채운다. 객실은 예약에서 가져오지 않는다(조회한 `roomId`가 확정값). 새 컬럼
    `external_reviews.source_reservation_id`에 제공자 예약 번호를 담고 화면의 «예약 ID»가 이 값이 됐다
    (이전에는 내부 uuid를 노출). 커버리지는 예약 보유 범위가 결정 — 전체 10%, 2026-05-01 이후 95%.
    같은 작업에서 예약 인덱스의 PostgREST 1000행 절단 버그도 수정.
    migration `202608060001_external_reviews_source_reservation.sql`.
  - **번역** `src/lib/review-translate.ts` — DeepL, `(리뷰+본문종류+목표언어)` 캐시,
    `source_text_hash` 불일치 시 재번역, 월 450,000자 안전 한도. 키는 `DEEPL_API_KEY` 서버 전용.
  - **어드민** `/admin/complaints` — `AdminShell` + `opsbar` KPI 5 + `lviews` 3뷰(수동 컴플레인 /
    외부 리뷰 / 문제 객실) + 공용 `DateRangeFormField`(`.calpop`). 사이드바 `운영` 그룹에 항목 추가.
    i18n 60여 키를 ko/ja/en 동시 추가.
  - **어드민 직접 등록 (2026-08-06)** `complaint-create-panel.tsx` + `complaint-create-launcher.tsx`
    + `createManualComplaintAction` — 수동 컴플레인 뷰 헤더의 `+ 컴플레인 등록`이 공용 `.panel`
    슬라이드오버를 연다. 모바일과 **같은 `createComplaint`**를 부른다. 연결 방식 3가지
    (`예약 연결` / `건물 · 객실` / `연결 안 함`) — Beds24를 거치지 않은 예약(전화·워크인·자사
    홈페이지)이 객실 없이 등록되던 구멍을 막는다. 건물·객실은 `listComplaintPickerPlaces()`가 주는
    활성 객실 마스터에서 고른다(자유 텍스트 아님). 사진 최대 5장.
  - **어드민 상세** `review-detail-panel.tsx` + `app/admin/complaints/actions.ts` — 우측 `.panel`
    슬라이드오버를 클라이언트 상태 없이 `?review=<id>&tr=1` 쿼리스트링만으로 다룬다. 제공자별
    `rating_breakdown` 파싱(Airbnb `category_ratings[]` / Booking `scoring{}`), Booking 긍정/부정 분리,
    세부 점수 **항목명은 화면에서만 현지화**(2026-08-06 — `dictionary.complaints.breakdownLabels`
    ko/ja/en, 사전에 없는 키는 영문 폴백; 파싱·라벨은 `lib/external-review-rules.ts`의
    `parseReviewBreakdown()` 하나로 모바일 상세와 공유),
    **비공개 피드백은 점선+warn 톤으로 공개 리뷰와 분리**, OTA 답글 읽기 전용. 번역은 텍스트가 있는
    리뷰에만 노출하고 캐시가 있으면 DeepL을 부르지 않으며, 번역본을 보여줄 때 `자동 번역`을 명시한다.
  - **조각내어 이어받기 (2026-08-07 — 그 전까지 크론이 한 번도 성공한 적 없음)** — 한 주기가 실측
    126초라 Vercel Hobby 60초 상한에 걸려 예정 실행이 매번 `504` 로 죽고 있었다. 라우트가
    `?offset&limit`(기본 12) 로 조각만 처리하고 `nextOffset`/`done` 을 반환, 워크플로가 `done` 까지
    반복 호출한다. 대상 정렬을 `id` 로 고정해 이어받기가 어긋나지 않게 했다. **총 호출 수 = 대상 수
    로 동일해 크레딧은 늘지 않는다.**
    ~~아직 남은 일: 수집 결과 기록 + 장기 미수집 알림.~~
    → **2026-09-08 재확인.** 「장기 미수집 알림」은 **이미 구현·배선돼 있다** —
    `/api/beds24/reviews-sync/health` 가 `max(external_reviews.updated_at)` 로 2일 이상 정체를
    감지해 Slack 으로 알리고, reconcile 워크플로(하루 4회)가 그것을 호출한다. 「수집 결과」도
    워크플로가 조각마다 `upserted`/`requests` 를 누적해 로그에 남기고 실패 시 빨간불을 낸다.
    실측: 리뷰 2,608건, 마지막 갱신 5.4시간 전, 최근 2일간 1,916건 갱신 — 정상 동작 중.
    **남은 것은 「실행 이력 테이블」뿐이고, 새 스키마를 만들 만한 가치가 있는지는 미정이다.**
    실제로 났던 사고(전면 무성공 정체)는 health 가 이미 덮는다. 덮지 못하는 것은 `dormantTargets`
    가 시간에 걸쳐 조용히 줄어드는 경우인데, 그건 관측 개선이지 버그가 아니다.
  - **수집 트리거** `/api/beds24/reviews-sync`(프로덕션) + `/api/dev/beds24/sync-reviews`(로컬).
    인증은 `/api/beds24/reconcile`과 동일 규약(`CRON_SECRET` → `BEDS24_WEBHOOK_SECRET` 폴백,
    미설정 404 / 불일치 403), `BEDS24_SYNC_PAUSED` 시 인증 이전에 202. 조직 단위 격리 실행이라 한
    조직이 실패해도 나머지는 계속되고 부분 실패는 207. 응답에 `creditsRemaining` / `stoppedEarly` 포함.
    Booking 정기 30일 창, `?full=1`이면 730일. Airbnb는 `from`이 없고 **객실당 50건이 하드
    상한**(2026-08-05 실측 — `page` 무시, `nextPageExists` 거짓)이라 받은 전량을 그대로 저장하고
    잘라내지 않으며, 50건이 찬 객실은 `truncatedTargets`로 보고해 과거 이력 누락을 드러낸다.
  - **스케줄은 Vercel Cron이 아니라 GitHub Actions** (`.github/workflows/beds24-reviews-sync.yml`,
    `47 1,13 * * *` UTC). 이유 둘: 무료 Hobby 플랜은 cron 2개·하루 1회가 한계이고 그 두 자리는
    reconcile / task reminders가 이미 쓴다. 그리고 2026-07-22에 Vercel cron이 며칠간 발화하지 않아
    예약 5일치가 누락된 전례가 있다(그래서 reconcile도 이미 Actions로 옮겨져 있다).
  - **모바일** `/mobile/complaints`를 `?view=manual|reviews` 2뷰로 분기하고
    `/mobile/complaints/reviews/[id]` 신설. 외부 리뷰는 읽기 전용이며 전환은 공용 `BottomSheet`로.
    기존 수동 컴플레인 3화면 컴포넌트는 손대지 않아 회귀 없음.
  - **빌드 경계 이슈 1건 수정:** 모바일 클라이언트 컴포넌트가 `server-only`인 `external-reviews.ts`에서
    `REVIEW_SCALE`을 **값으로** 가져가 Supabase/`next/headers` 체인이 브라우저 번들로 끌려오며 빌드가
    깨졌다. 순수 도메인 규칙(척도·위험도 경계·`calcRiskLevel`)을 `src/lib/external-review-rules.ts`로
    분리하고 `external-reviews.ts`가 다시 내보내도록 했다. **타입만 쓰는 곳은 `import type`, 값이
    필요하면 rules 모듈에서** 가져올 것 — tsc는 통과하고 build만 깨지는 유형이라 주의.
  - **아직 안 한 것:** 어드민 컴플레인 단건 상세 라우트(`/admin/complaints/[id]`)가 없어 "연결된
    컴플레인으로 이동"이 목록까지만 간다. 모바일 외부 리뷰의 날짜 범위 필터와 기간 평점 요약
    (`summarizeReviewsByPlace` 연결)은 deferred.
    ~~어드민 컴플레인 단건 상세 라우트(`/admin/complaints/[id]`)가 없어 "연결된 컴플레인으로 이동"이
    목록까지만 간다.~~ → **2026-09-08 해결.** 다만 **라우트가 아니라 `?complaint=<id>` 패널**로
    구현했다(아래 항목 참고).
    ~~마이그레이션은 원격 Supabase에 아직 미적용.~~ → **2026-09-08 확인: 적용 완료**
    (`external_reviews` 30컬럼 · `source_reservation_id` 포함 · 실데이터 2,608건). 이 줄은 작성
    시점의 상태였고 이후 적용됐는데 갱신되지 않았다.
  - 검증: `npx tsc --noEmit` 0, `npm run lint` **0 errors**, `npm run build` 통과
    (`/admin/complaints`, `/mobile/complaints/reviews/[id]`, `/api/beds24/reviews-sync`,
    `/api/dev/beds24/sync-reviews` 생성 확인), `vitest src/lib/__tests__` 166 passed.
    `no-hardcoded-cjk` 1건은 **이번 작업 이전부터 실패하던 것**으로 위반 목록에 컴플레인 파일은 없다.
    브라우저 확인은 미실행.

- **컴플레인 — Beds24 리뷰 API 실측 완료 (2026-08-04).** 2026-07-30 기획의 미검증 가정을
  Beds24 OpenAPI 스펙으로 검증해 수정했다. 두 엔드포인트는 실존하나(`/channels/airbnb/reviews` **Beta**,
  `/channels/booking/reviews` **Alpha**) 계약이 달랐다. Airbnb는 `roomId` 필수 + **날짜 필터 없음**,
  Booking은 `propertyId` + `from` 필수다. 따라서 **수집 단위·주기를 룸타입/건물 단위 하루 1회**로
  재정의했다("채널별 1회"는 성립 불가). 초기 90일 제한은 Booking만 서버 측에서 되고 Airbnb는 전량 수신 후
  Foldy에서 자른다. **위험도는 `미평가/정상/문제` 3값으로 단순화**했다 — Airbnb ≤3, Booking ≤7.0,
  **경계값 포함**, `매우 위험` 폐기. **리뷰는 점수와 무관하게 전량 저장**하고 위험도는 분류로만 쓴다.
  **`문제 객실` 뷰를 v1에 포함** — 건물→객실 2단 집계에 플랫폼별 `평균/리뷰 수/문제 건수/문제 비율`을
  두고 문제 건수에서 해당 객실 문제 리뷰로 드릴다운한다. **스키마 5개 컬럼 추가**(`headline`,
  `source_language_code`, `private_feedback`, `ota_reply_text`, `ota_replied_at`). Airbnb 비공개
  피드백은 수집하되 점수 계산에서 빼고 상세에서만 `비공개` 배지로 분리 표시한다. Airbnb 리뷰는 양방향이라
  게스트 작성분만 저장한다. 필드 가용성은 플랫폼마다 비대칭이며(Airbnb=객실 확정·예약/이름 없음,
  Booking=객실 없음·예약/이름 있음) 없는 값을 추정하지 않는다. 오쿠보 독채 판정은
  `properties.property_type = 'standalone'`을 쓴다. 호출 키는 이미 로컬에 있어(`rooms.external_room_id`,
  `properties.external_property_id`, `reservations.source_reservation_id`) 새 매핑 테이블이 필요 없다.
  기존 모바일 수동 컴플레인은 유지하고, 낮은 평점 리뷰를 자동 컴플레인으로 만들지 않으며 필요한 경우에만
  권한자가 수동 컴플레인으로 전환·연결한다. 객실은 확실한 예약/객실 매핑이 있을 때만 표시한다.
  Beds24 호출은 UI에서 하지 않고 로컬 UPSERT로 크레딧을 아낀다. 외국어 리뷰는 DeepL API Free를
  상세에서 필요할 때만 호출·캐시하는 번역도 1차 범위에 포함했고, 월 450,000자 안전 한도를 둔다.
  플랫폼별 세부 점수는 원본 구조로 보관하며 Booking.com의 긍정/부정 본문과 점수만 있는 리뷰를 모두
  정상 처리한다. 모바일은 기존 컴플레인 사이드 메뉴·핀 가능 탭 진입점 안에서 수동 컴플레인/외부 리뷰를
  분리하는 재설계이며, 공용 모바일 셸은 바꾸지 않는다. 모바일·대시보드는 동일한 조직 데이터 원본과
  리뷰/컴플레인 연결 상태를 공유한다. 선택 기간의 건물별·객실별 평점도 추가했으며, 플랫폼별 원점수로
  분리 집계한다. 오쿠보는 독채이므로 건물 평점 하나만 제공한다. 기간 선택 UI/기본값은 디자인 단계에서
  결정한다. 모바일 내비게이션 계약도 Product `16`에 반영했다.
  기준 문서: `docs/product/25-complaint-workflow.md`,
  `docs/product/05-admin-web-ia.md`, `docs/engineering/01-beds24-integration.md`,
  `docs/engineering/04-data-model.md`, `docs/engineering/05-rls-permissions.md`,
  `docs/planning/01-decision-log.md`.

- **설정 3화면 리디자인 완료 (2026-07-31).** 설정 · 조직 설정 · 출퇴근 QR 만 구형 Tailwind
  `Card`/`Button` 으로 남아 다른 콘솔과 톤이 어긋나 있던 것을 공용 `.adm` 디자인 시스템으로 이식했다.
  Claude Design 초안 3개 중 **마스터·디테일(1b)** 채택.
  **출퇴근 QR** — 좌측 표에 전 현장의 QR 상태(준비됨/조치 필요/미발급), 우측에 선택 현장의 현장 정보 ·
  QR(인쇄 전 판정 배너 포함) · 발급 이력 · 기억된 기기. **조직 설정** — 같은 구조(좌 목록 / 우 편집·삭제
  + 신규 생성). **설정 인덱스** — 카드가 현재 상태(현장 수 / QR 준비됨 / 조치 필요)를 함께 노출.
  신규 `SettingsSubnav`(공용 `.lvsubtab` 재사용) + `settings-console.css`(마스터·디테일 그리드와 결과
  배너만). 새 시각 언어는 만들지 않았다. 함께 고친 것: 조직 설정 카드가 모두에게 보이는데 페이지는
  플랫폼 개발자 전용이라 누르면 튕기던 불일치. `npm run lint` + `npm run build` + `tsc --noEmit` 통과.
  기준 문서: `docs/planning/01-decision-log.md`, `docs/product/05-admin-web-ia.md`.

- **근태 기기 기억 (Trusted Device) 구현 완료 (2026-07-31).** QR 딥링크에서 아이폰이 Safari 로 열리는데
  iOS 는 PWA 와 Safari 의 저장소가 분리돼 로그인이 공유되지 않아 재로그인 요구가 반복되던 문제 해결.
  **한 번 로그인해 실제로 打刻에 성공한 기기**를 기억하고(신규 `attendance_trusted_devices`,
  마이그레이션 `202607310001`, **연결 프로젝트에 적용 완료**), 이후에는 세션 없이도 **출근/퇴근 打刻만**
  가능하다. **권한 경계:** 이 자격증명은 出退勤 두 가지만 허용하고 이력·급여·정정·다른 모듈·어드민은
  전부 정상 세션을 요구한다. `middleware.ts` 보호 경로는 넓히지 않았고, GPS 필수 + 사이트 반경 검증도
  그대로라 현장 밖에서는 무의미하다. 쿠키는 HttpOnly·Secure·SameSite=Lax·`Path=/mobile/attendance`,
  DB 에는 **sha256 해시만** 저장한다. 유효기간 **180일 슬라이딩**. 진입 화면에 "○○○님으로 기록됩니다"
  를 명시한다. 폐기 경로 4가지 — 로그아웃 / 기기 주인 변경 / **관리자 해지**(어드민 → 설정 → 근태
  「기억된 기기」, `audit_logs` 기록) / 만료. iOS 전용이 아니라 안드로이드·PWA 의 세션 만료에도 동일하게
  작동한다. `npm run lint` + `npm run build` + `npm test` 통과. 기준 문서:
  `docs/product/24-attendance-workflow.md` → "Trusted Device", `docs/engineering/05-rls-permissions.md`,
  `docs/engineering/04-data-model.md`, `docs/planning/01-decision-log.md`.

- **근태 QR 카메라 딥링크 구현 완료 (2026-07-31).** QR 인코딩을 토큰 문자열 → 절대 URL
  (`<앱주소>/mobile/attendance/capture?token=…`)로 바꿔, 휴대폰 **기본 카메라로 찍으면 바로 근태
  인증 화면**으로 들어온다(예전에는 아무 반응이 없었다). 토큰 값은 그대로라 **기존 인쇄물도 앱
  스캔에서 계속 동작**하지만(스캐너가 URL/토큰 두 형식 모두 수용), 카메라 기능을 쓰려면 건물별 QR
  재출력·교체가 필요하다. 건물 QR 은 방향 정보가 없으므로 진입 화면에서 **건물명 + GPS 상태를 보여준
  뒤 「출근 인증」/「퇴근 인증」을 고르게** 한다. 로그아웃 상태면 토큰을 `next` 에 실어 로그인 후 복귀.
  **기기 제약:** Android 는 설치된 앱 창으로 열리지만, **iOS 는 Safari 로만 열린다**(홈 화면 PWA 로
  넘기는 표준 방법이 iOS 에 없음, iOS 16.4+ 는 저장소 분리로 재로그인 가능성). 그래서 앱 내 스캔
  동선은 그대로 유지한다. 보안 판정(활성 토큰·활성 사이트·동일 조직·GPS 필수·반경 이내)은
  `submitAttendanceScan` 이 전부 다시 하므로 변경 없음. 신규 `src/lib/attendance-qr.ts` +
  `getSiteNameByActiveQrToken`, 하위호환 테스트 4종. `npm run lint` + `npm run build` 통과.
  기준 문서: `docs/product/24-attendance-workflow.md` → "QR Deep Link", `docs/planning/01-decision-log.md`.

- **어드민 린넨 반품 기록 관리 콘솔 구현 완료 (2026-07-30).** 현장 등록은 기존 모바일
  `/mobile/linen-return/*`를 그대로 유지하고, 사무실용 `/admin/linen-return` 이 라이브다(사이드바
  운영 그룹). Claude Design 핸드오프(`린넨 반품 콘솔 (admin).html`) 이식.
  뷰 2개 — **「기록」**(반품 한 건 = 한 행, 행 안에 전체 품목·수량 노출, 품목 필터 시 전용 수량 열 +
  해당 품목 강조)과 **「품목별 수량」**(같은 조건의 품목별 대조표, 건물을 좁히면 전체 건물 수량을
  나란히 표시, 반품 0인 품목도 남김). 조회 기간은 URL `?from=&to=` → **서버 조직 스코프 쿼리**로
  좁히고(기본 Tokyo 이번 달, 최신 등록순), 건물·품목·등록자 필터는 이미 내려온 같은 조직 데이터에서
  좁힌다. 상세 패널에서 **건물·품목/수량·메모·사진만 수정**하고 `registered_at`/`registered_by_user_id`
  는 잠근다(`.rofield`). 삭제는 확인 모달 + MVP hard delete. 수정·삭제는 기존 `audit_logs` 에
  `linen_return_console_update` / `linen_return_console_delete` 로 변경 전후 스냅샷을 남긴다(새
  마이그레이션 없음). 신규 파일: `src/app/admin/linen-return/{page.tsx,actions.ts}`,
  `src/lib/admin-linen-returns.ts`, `src/components/admin/linen-return/*`. 공용 `AdmDropdown` 에
  `searchable`(메뉴 안 검색) 모드를 추가하고 CSS 는 `admin-console.css` 공용 영역에 두었다.
  핸드오프의 페이지 전역 타이포 스케일 업 블록과 "검토용 역할 전환 바"는 의도적으로 제외했다
  (각각 콘솔 일관성 계약 위반 / 프로토타입 전용).
  **Excel + PDF 내보내기 (같은 날 추가).** 공용 계약 그대로 — 필터 바 오른쪽에 `<AdminExportButtons>`,
  서버는 `buildAdminTableWorkbookBase64` / `buildAdminTableReportHtml`, 로케일은
  `buildAdminExportMeta(session)`. 한 파일에 시트 2개(「린넨 반품 기록」 + 「품목별 수량」)를 담고,
  제목 라벨에 기간 + 적용 필터를 찍는다. 신규 등록·상태·품목 마스터·월별 집계 대시보드는 계속 범위 밖.
  `npm run lint` + `npm run build` 통과. 기준 문서:
  `docs/product/19-linen-defect-workflow.md`, `docs/product/05-admin-web-ia.md`,
  `docs/engineering/08-linen-defect-technical-design.md`, `docs/planning/01-decision-log.md`.

- **어드민 Todoist 콘솔 구현 완료 (2026-07-27).** 대시보드 `/admin/tasks` 에 데스크톱 Todoist 워크스페이스
  라이브(Claude Design 핸드오프 이식). 모바일 코어 패리티(오늘/내일/관리함/공유함/캘린더/완료·기록/프로젝트)
  + 매니저 **업무 지시**를 콘솔 "지시" 탭(받은/보낸 세그)으로 통합. 신규 `src/components/admin/tasks/`
  (`admin-tasks-console.tsx` + `helpers.ts` 클라이언트 안전 Tokyo 헬퍼 + `admin-tasks-console.css`), 콘솔
  액션 `src/app/admin/tasks/actions.ts`(결과 반환형 15종), 로더 `src/lib/admin-tasks.ts`, i18n
  `src/lib/admin-tasks-i18n.ts`(ko/ja/en). DB: `tasks.is_directive` 컬럼 추가(마이그레이션
  `202607270001_task_directive.sql` 프로덕션 적용). 인라인 추가 + 상세 슬라이드오버 + 일정/우선순위/공유
  팝오버 + 우산 레일 + 새 프로젝트/보고서 모달. Tokyo 타임존·RLS/조직격리 감사 통과(회귀 없음, 심층 방어
  org 필터 4곳 보강). 의도적 축소: 인라인 사진·태그 입력 없음, yearly 반복 제외. `npm run lint`(0 errors)·
  `npm run build`(`/admin/tasks` 생성) 통과. 상세 → `docs/product/28-admin-todoist-console.md` §12,
  결정 로그 2026-07-27.
- **출시 전 보안 감사 결과 + 수정 (2026-07-22).** 서버 액션 37개·`lib/*` 헬퍼·API 라우트 10개·인증/미들웨어/
  서비스클라이언트 전수 읽기 전용 감사. **출시 차단급 유출/변조 취약점 없음**(org 스코프+ownership+role 재검증
  패턴이 일관·방어적). **수정 3건:** ① [조직 격리 버그] `deactivateInviteCode`(`admin/settings/actions.ts`)에
  서비스롤 UPDATE의 `.eq("organization_id")` 누락(형제 activate/delete엔 있음) → 타 org 초대코드 비활성화
  가능했음 → 형제와 동일하게 org 필터 추가. ② `lib/supabase/service.ts`·`server.ts`에 `import "server-only"`
  가드 추가(클라이언트 import 컴파일 타임 차단; 빌드로 현재 위반 0 확인). ③ `signInWithGoogle`의 URL
  `console.log` 2줄 제거. **오너 결정 후 반영(2026-07-22):** (a) 주문 상태 처리 권한 → **사무실·관리자(adminWebRoles)만**으로 확정
  (문서 기준). `src/actions/orders.ts`의 `ORDER_PROCESSOR_ROLES`에서 `field_manager` 제거 +
  주문 상세 UI(`orders/[id]/page.tsx`)도 `canProcessOrder`(adminWebRoles)로 처리 바를 게이트해 비처리
  역할엔 처리 버튼 미노출(안 되는 버튼 방지). (b) 웹훅/크론 `?secret=` 쿼리 수용 → **현행 유지**(오너 결정,
  변경 없음). `npm run lint`/`npm run build` 통과.
- **출시 전 위생 배치 + 보안/RLS 감사 착수 (2026-07-22).** 지금 환경에서 완결 가능한 출시-전 항목부터.
  ① **검색엔진 색인 차단**: 비공개 초대제 앱인데 크롤링 차단이 없어, `src/app/robots.ts`(전면 disallow) +
  루트 metadata `robots: { index:false, follow:false }` 추가 → 로그인/앱 페이지가 검색에 안 뜸. ②
  **`.env.example` 보강**: 누락 변수 4개(`BEDS24_API_REFRESH_TOKEN`·`BEDS24_SYNC_PAUSED`·
  `ENABLE_DEV_SEED_LOGIN`·`DEV_SEED_LOGIN_PASSWORD`) 추가로 실제 env와 일치. ③ **보안/RLS/프로덕션 준비
  감사** 착수(읽기 전용): org 격리·service-role 노출·auth 라우팅·입력 검증·dev 라우트 프로덕션 도달·시크릿
  누출을 전수 점검해 심각도별 액션 리스트 산출 중. **지금 환경에서 불가(별도 인프라/결정 필요):** Capacitor
  네이티브 래핑(Mac/Xcode/Apple 계정·스토어 제출), Sentry(계정/DSN), Vercel Pro(비용), 법무(개인정보/약관),
  E2E 실행(브라우저/시드로그인). `loading.tsx`는 셸이 페이지별 렌더라 넣으면 로딩 중 크롬 사라져 제외.
  `npm run lint`/`npm run build` 통과(`/robots.txt` 생성 확인).
- **낙관적 UI — 조사 + 남은 갭 보강 (2026-07-22).** "낙관적 UI를 붙여달라"(디자인 불변). 조사 결과 **큰
  타깃은 이미 낙관적**이었다: 할일 완료 토글(행 즉시 숨김 + undo, `tasks-workspace`), 보드 리액션
  (`useOptimistic`, `board-detail-client`), 알림 스와이프 삭제, 공지 팝업 dismiss(로컬 상태 즉시 닫힘).
  나머지 mutation은 대부분 **내비게이션형 폼 제출**(수리/주문/분실물 생성, 청소 시작/완료 = `redirect`)이라
  낙관적 대상이 아니고 pending 상태가 올바른 패턴. **보강한 것:** 알림 **"모두 읽음"을 `useOptimistic`으로**
  낙관적 처리 — 탭 즉시 모든 안읽음 표시 제거 후 서버 확정(`router.refresh`가 최신으로 re-base). 컴포넌트·
  스타일 불변, 타이밍만 즉시. `npm run lint`/`npm run build` 통과. 더 큰 "즉시감"은 이후 Capacitor 래핑(네이티브
  전환·프리페치) 결정 영역.
- **모바일 네이티브 감 — 즉시 가능한 안전 배치 구현 (2026-07-22).** (다크모드는 추후 별도.) ① **탭 재탭 →
  최상단 스무스 스크롤**(iOS 표준): 이미 활성인 하단 탭을 다시 누르면 내비게이션 대신 콘텐츠를 최상단으로
  스크롤 + 사이드바 닫기(`mobile-shell.tsx` `renderTab` onClick, `prefers-reduced-motion` 존중). ② **햅틱
  유틸 신설**(`src/lib/haptics.ts`): Vibration API 지원 시(Android·향후 네이티브 래퍼) 진동, iOS Safari/
  standalone은 안전한 no-op. 탭 재탭(light)·당겨서 새로고침 발동(medium)에 연결. 향후 Capacitor 래핑 시
  `@capacitor/haptics`로 교체하면 호출부 불변. **광범위·검증불가라 이번에 제외한 것(별도 배치 필요):**
  낙관적 UI(기능별), 리스트 스와이프 액션(기능별), 입력 키보드 힌트 전면화(공용 Input 블랭킷 위험),
  상태바 immersive(외형 변경 위험). 근본 개선(App Store 출시·안정 푸시·iOS 햅틱 실체감)은 **Capacitor
  네이티브 래핑 결정** 이후. ③ **모바일 검색창 → 검색 키보드**: 모바일 검색 input 6곳(반환/폐기 분실물,
  Todo 검색, 컨텍스트/공유 피커, 보드 멘션)에 `type="search"`·`enterKeyHint="search"`·`autoCapitalize=none`·
  `autoCorrect=off` 추가(돋보기 리턴키+클리어 버튼+오토수정 끔). 온보딩·계정 신원 필드(이름·전화·이메일·
  초대코드)와 주문 수량(`inputMode=numeric`)은 이미 시맨틱 적용돼 있어 그대로. `npm run lint`/`npm run build` 통과.

- **모바일 모션 네이티브화 — 공용 모션 토큰 + 커브 일괄 통일 (2026-07-22).** "바텀시트 등 움직이는 것들을
  전부 네이티브처럼 부드럽게" 요청. 감사 결과 심각한 jank(레이아웃 속성 애니메이션·`transition: all`)는
  없었고(이미 transform/opacity 기반), 셸·사이드바·바텀시트·화면전환은 이미 iOS 커브. 남은 "웹 느낌"은
  일반 `ease` 커브가 77곳에 흩어져 제각각인 점. 수정: **`globals.css`에 모션 토큰 신설**
  (`--ease-ios`/`--ease-out`/`--ease-spring` + `--dur-press/fast/base/slow`), 모바일 표면 CSS
  (home-screen·attendance·transport·leave·complaints·suggestions)의 탭 피드백 transform transition을
  `var(--dur-press) var(--ease-out)`(스냅감 있는 ease-out)로 통일, 독립 `ease` 커브를 `var(--ease-out)`로
  일괄 스왑(지속시간 유지, `ease-in/out`은 미변경). 탭이 더 크리스프해지고 앱 전체가 한 모션 언어로 수렴.
  어드민(데스크톱) CSS는 범위 밖. JS 셸/시트는 이미 동일 커브라 유지. `npm run lint`/`npm run build` 통과.

- **어드민 공지 관리 콘솔 재구현 완료 (2026-07-23).** 2026-07-22 재기획 명세대로 `/admin/announcements`
  를 Claude Design 핸드오프("Foldy 공지 관리 (admin)") 기준 1:1 콘솔로 재구현했다. 좌측 고정 생성
  카드를 걷어내고 **KPI 요약 바(게시중/초안/중요/팝업/중요·미읽음) + Published/Drafts/Archived 3 상태
  세그먼트 + 고밀도 목록 표 + 우측 상세 패널**로 재구성했다. 상세 패널은 **작성 zone ↔ 운영 zone** 권한
  분리 UI를 갖고, 새 공지/편집·게시/재게시/보관/초안 복귀/삭제 확인·읽음 현황(대상자 명단, 감사용)·이미지
  뷰어 모달을 포함한다. 신규: `src/lib/admin-announcements.ts`(도달·읽음 파생 지표 배치 로드), 결과 반환형
  서버 액션(`saveAnnouncementConsole`/`setAnnouncementStatusConsole`/`deleteAnnouncementConsole`/
  `getAnnouncementReadStatusConsole`), `announcement-i18n.ts` `console` 네임스페이스(ko/ja/en),
  `src/components/admin/announcements/*`(+`announcements-console.css`). 콘솔 페이지에서 앱-오픈 팝업
  미리보기·고아 이미지 정리 버튼 UI는 제거(서버 로직은 유지). `/admin/announcements/[id]` 상세 + 기존
  redirect 액션은 fallback/레거시로 유지. `npm run lint` 0 errors, `npm run build` 통과. 기준 문서:
  `docs/product/11-announcement-workflow.md`, `docs/product/05-admin-web-ia.md`.

- **iPhone PWA 첫 진입 흰 화면 — Apple 런치 스플래시 커버 구멍 수정 (2026-07-22).** "누르자마자 화면이
  안 뜨고 흰 화면이 길다"는 지적. 원인: iOS는 PWA를 띄우기 전 `apple-touch-startup-image`(기종별 이미지)를
  보여주는데, **커버 목록에 흔한 기종이 빠져** 매칭 실패 시 iOS가 흰 화면을 첫 페인트까지 표시. 빠진 크기:
  `375×812@3x`(X·XS·11 Pro·12/13 mini), `414×896@3x`(XS Max·11 Pro Max), `414×896@2x`(XR·11) — 특히 mini를
  `360×780`으로 잘못 넣어 매칭 안 됨. 수정: `scripts/gen-splash.mjs`에 3개 크기 추가 → 아이보리(#f7f4ee)+로고
  스플래시 재생성(11장), `src/app/layout.tsx`에 `<link rel="apple-touch-startup-image">` 3개 추가. 이제 해당
  기종도 첫 진입에 흰 화면 대신 아이보리+로고가 즉시 떠 네이티브처럼 매끄러움. 스플래시 배경은 이미 아이보리라
  커버되던 기종은 영향 없음. `npm run lint`/`npm run build` 통과.

- **iPhone 설치형 PWA 콜드스타트 느림 — 원인 진단 + 1차 서버 TTFB 최적화 (2026-07-22).** 조사 결과 3개
  원인: ① 서비스워커가 HTML/RSC를 캐시 안 함(network-first)이라 매 콜드런치가 풀 서버 렌더를 대기 ②
  `/mobile` 첫 바이트가 **auth 2회 + Supabase 10~20 왕복(일부 워터폴)** 뒤에 갇힘 — 특히 공용
  `getCurrentAppSession`이 getUser→profiles→platform_admins→memberships→organizations→profiles를
  순차 실행 ③ 가끔 Vercel serverless 콜드스타트. **1차 수정(안전·순수 이득, staleness 없음):**
  `getCurrentAppSession`에서 user.id만 필요한 4개 쿼리(profiles·platform_admins·memberships·nav
  profiles)를 `Promise.all` 병렬화(공용 크리티컬 패스라 모바일·어드민 전 렌더에 이득), 홈의
  `getMobileNotificationBadge()`를 뒤 순차 await → 메인 배치 병렬로 이동. **2차 수정(홈 스트리밍, 안전·
  staleness 없음):** `/mobile` 홈을 셸+인사말(세션만 필요)은 즉시 렌더하고, 데이터 6종(체크인/아웃·오늘
  활동·근태·공지·청소 세션)은 `HomeBody` 컴포넌트로 분리해 **`<Suspense>` 뒤에서 스트리밍**(스켈레톤
  fallback). 첫 페인트가 데이터 전부를 기다리지 않아 "화면 뜨는" 체감이 빨라짐. 데이터는 여전히 매
  로드마다 최신(캐시 아님). **3차 수정(SW 앱 셸 캐시 — 대표님 승인 2026-07-22, stale 트레이드오프 감수):**
  서비스워커가 **콜드런치 문서(전체 HTML)를 stale-while-revalidate**로 캐시 → 열자마자 이전 화면 즉시
  표시 후 백그라운드 재검증. 안전장치: ①성공·동일출처·비리다이렉트 HTML만 캐시(로그아웃→login 리다이렉트는
  stale 사본 **제거**), ②stale 표시 후 SW가 클라이언트에 메시지 → `router.refresh()`로 조용히 최신화(리다이렉트면
  하드 reload). 앱 내부 RSC 이동은 미영향(항상 최신). `getMobileNotificationBadge()`도 병렬로 이동.
  `npm run lint`/`npm run build` 전부 통과. **남은 후보(미착수·후순위·비용):** Vercel 함수 웜 유지. 근거
  `docs/planning/01-decision-log.md` → 2026-07-22 SW 앱 셸 캐시.

- **대시보드 `체크인/아웃` 독립 메뉴 폐기 — 예약 캘린더 통합으로 정리 완료 (2026-07-22).**
  관리자 사이드바에 남아 있던 `/admin/check-in-out`은 실제 기능 없는 플레이스홀더였고, 실운영 기능은
  이미 `/admin` 홈 요약과 `/admin/calendar`의 `Today ops`에 들어가 있었다. 기능 중복 IA를 없애기 위해
  **사이드바 `체크인/아웃` 항목과 플레이스홀더 라우트 `/admin/check-in-out`을 삭제**했다. 문서도 이에
  맞춰 "독립 체크인/아웃 모듈"이 아니라 "예약 캘린더 통합 운영 기능"으로 정렬했다. 관련 파일:
  `src/config/navigation.ts`, `docs/product/05-admin-web-ia.md`, `docs/planning/01-decision-log.md`.

- **Beds24 숙소 매핑 중복(가부키초=176431) 근본 수정 — 완료 (2026-07-22).** 예약 캘린더에서 가부키초가
  "가부키초"+"176431" 두 건물로 쪼개져 보이던 문제. 원인: 예약 property_name을 Beds24 payload 기준으로
  저장하는데 `propName`이 빠진 응답은 raw `propId`("176431")로 폴백 + `room-sync`가 매 동기화마다 마스터
  이름을 payload 값으로 덮어써 마스터 자체가 "176431"로 변질. **코드 3곳 수정**(room-sync는 propName
  없으면 마스터 이름 미변경, backfill·webhook은 external_property_id로 조회한 마스터 이름 우선)으로 어느
  경로든 건물명이 property 마스터 하나로 수렴 → raw-id 건물 재발 방지. **데이터 정정**: 마스터 이름 재확정
  + raw-id 예약을 external_property_id 매칭으로 일괄 병합 → 사무실 org 예약 8개 건물 클린(raw-id 0, 합계
  1904). 배포(`8fa6664`) READY. 상세 `docs/planning/01-decision-log.md` → 2026-07-22 숙소 매핑 중복.

- **Beds24 웹훅 전량 400 유실 — 근본 수정 (코드 완료, 배포/복구 진행 중) (2026-07-22).** "다카다노바바
  7층 예약 고객 누락" 제보에서 출발했으나, 실제로는 **2026-07-17 이후 전 숙소 신규·취소·변경 예약이
  통째로 누락**된 사고였다. Beds24는 웹훅을 계속 보내는데 라우트가 예약 후보를 못 찾으면 **관측 로그도
  없이 HTTP 400으로 조기 드롭**해 5일치가 흔적 없이 사라졌다(2026-06-10 유실 사고의 재발 클래스).
  근본 수정 3종: ① **본문 파싱 견고화**(JSON+form-urlencoded, JSON 담은 폼 필드 언랩) ② **envelope 무관
  추출**(고정 키 대신 모든 중첩 객체 재귀, `booking` 등 어떤 wrapper도 탐지, id로 중복 제거) ③ **무손실
  캡처**(못 뽑은 배치는 원본 본문+Content-Type을 `beds24_webhook_events.raw_payload/content_type`에 저장 후
  2xx ACK — 다시는 조용히 유실되지 않음). 신규 마이그레이션 `202607220001_beds24_webhook_raw_capture.sql`
  (원격 적용 완료). `npm run lint`/`npm run build` 통과. 배포 완료(`4b1f1b2`, 프로덕션 READY).
  **누락분 복구 완료(2026-07-22):** 로컬 dev 백필(org 사무실, 2026-06→2028-01)로 Beds24 재풀 → 사무실
  org 예약 1813→**1904건**(2027-01-26까지), 다카다노바바 7층 7/17 이후 신규 예약 정상 복구.
  **라이브 웹훅 2xx 검증 완료(2026-07-22 01:22):** 실제 Beds24 웹훅이 새 배포에서 `upserted` 200으로
  처리됨(시스템 최초의 성공 webhook 이벤트). **자동 안전망 복원:** Vercel 크론이 안 뜨는 원인은
  스케줄러 미발화(엔드포인트는 수동 호출 시 200 정상)로 확정 → `.github/workflows/beds24-reconcile.yml`
  **6시간 외부 트리거**로 이중화(GitHub repo Secret `BEDS24_WEBHOOK_SECRET` 1회 설정 필요). task
  reminders 미발화는 알림 막바지 일괄구현 방침상 정상. 미사용 org `현장 근무`(멤버 0)는 보류. 상세
  `docs/planning/01-decision-log.md` → 2026-07-22, `docs/engineering/07-environment-setup.md` →
  "Webhook ingestion hardening (2026-07-22)".

- **Beds24 실연동 활성화 + 예약 캘린더 스케일 버그 수정 — 구현 완료 (2026-07-17).** 프로덕션 웹훅을
  활성화(`BEDS24_SYNC_PAUSED=false`, org 기본값, refresh token 경로)하고 8개 숙소 전부 웹훅 URL 확인 →
  실시간 신규·취소 무손실. 운영 윈도우를 **당월+미래 2달(3개월)**로 확대(도착일 기준이라 예약 시점 무관).
  광역 백필(2026-06~2027-12)로 먼 미래 예약 seed(사무실 org 1815건, 미래 확정 498, 2027-01까지). `Arakicho A`
  external_property_id null 수정 + 룸 마스터/인벤토리 재동기화 → 룸 매핑 전부 정상(unknown 0). 예약 캘린더
  버그 3종 수정: **크래시**(`.in()` 510건 URL 초과 → `chunk()` 200개 분할, 어드민+모바일 공통), **월-경계 바
  누락**(다음달 1일 체크아웃이 점으로 찌부러짐 → `endsAfterMonth` `>`→`>=`), **어드민 청소 룸 라벨 raw
  표시**("501_2"→"501", `getDisplayRoomLabel` 적용). 검증: tsc·lint·build 통과. 상세
  `docs/planning/01-decision-log.md` → 2026-07-17, `docs/engineering/07-environment-setup.md` → Beds24.
- **iPhone 설치형 PWA 홈 콜드스타트 경량화 — 구현 완료 (2026-07-17).** 홈 화면 추가로 설치한 iPhone
  standalone 앱에서 첫 진입이 느리게 느껴지던 원인을 줄이기 위해, 실제 초기 경로의 지연 요소를
  저위험 위주로 정리했다. `src/components/pwa/splash-screen.tsx` 의 런치 스플래시는
  **약 850ms hold + 420ms fade → 160ms hold + 180ms fade** 로 대폭 축소됐고, 페이드 중 터치를
  막지 않도록 **항상 `pointer-events: none`** 으로 바꿨다. `middleware.ts` 는 이제 보호 경로와
  로그인 페이지가 아닌 요청에서 `supabase.auth.getUser()` 를 건너뛰어 공개 라우트의 불필요한 auth
  왕복을 피한다. `/mobile` 홈(`src/app/mobile/page.tsx`)은 더 이상 `getOnboardingState()` 를 추가로
  호출하지 않고 `getCurrentAppSession()` 하나만 사용해 미완성 세션을 `/onboarding` 으로 보낸다.
  또한 홈의 중요 공지 카드는 `src/lib/announcements.ts` 신규 헬퍼
  `getHomeImportantAnnouncement()` 으로 **최신 중요 공지 1건만** 읽도록 바꿨고, 초기 shell badge는
  `src/lib/nav-badges.ts` 의 `getMobileNotificationBadge()` 로 **알림 카운트만** 먼저 읽어 전체
  청소/요청/공지/게시판 badge fan-out을 첫 홈 렌더에서 제외했다. 결과적으로 iPhone 홈 화면 설치형
  PWA의 콜드스타트 체감 지연이 줄었다. 세부 계약은 `docs/product/16-mobile-navigation.md` 의
  launch splash / home cold-start query trimming 항목에 반영했다.

- **주문·비품 어드민 운영 콘솔 — 구현 완료 (2026-07-16).** `/admin/orders`가 구형 플랫 목록에서 청소·
  수리·점검·분실물과 같은 **4뷰 운영 콘솔**로 교체됐다: ① 현황 보드(승인대기/주문대기/주문완료 3칼럼) ②
  목록·이력(기간·상태·건물·요청자·긴급도 필터+검색) ③ **배송 예정 캘린더**(어드민에 신설, 건물별 필터)
  ④ 종결(ordered+closed 아카이브). KPI 5칸 + 우측 상세 패널(품목 도메인 배지·클릭 링크·사진, 타임라인,
  능동 처리, 예외 개입) + 8종 액션 모달(approve/reject/process/editdeliv/reopen/correct/edit/delete).
  **신규 마이그레이션 `202607190001_orders_console.sql`**이 `order_requests`에 `admin_memo text`
  (nullable) 컬럼을 추가(RLS 불변, 원격 Supabase 적용 완료) — 기획 단계의 "스키마 변경 없음"에서 정정.
  **신규 서버 액션 4종**(`rejectOrder`/`reopenOrder`/`correctOrderStatus`/`editOrder`,
  `src/app/admin/orders/actions.ts`) — 기획 단계의 "재오픈 1종"에서 확대. VM 레이어
  `src/lib/admin-orders.ts`(`getAdminOrders`)가 DB `received` 상태를 콘솔에서 `ordered`로 매핑(표시는
  4상태만). **긴급도(urgency) 배지+필터+정렬 신설.** 구 상세 라우트 `/admin/orders/[id]`는 패널로 대체된
  고아 라우트여서 **2026-07-17에 삭제**(파일·`[id]` 디렉토리 제거; 공유 헬퍼는 모바일 상세에서 계속 사용).
  마이그레이션 `orders_console`는 원격 `schema_migrations`에 version `20260717005554`로 등록(2026-07-17).
  기존 승인/주문처리/배송일수정/삭제 액션과
  Excel/PDF 내보내기(`OrdersExportBar`)는 그대로 재사용. 알림·입고(`received`활성화)·카탈로그·재고는
  범위 밖. `npm run lint` / `npm run build` 통과. 상세 `docs/product/10-order-request-workflow.md` →
  "주문·비품 어드민 운영 콘솔 (구현 완료 — 2026-07-16)", 근거 `docs/planning/01-decision-log.md` →
  2026-07-16 "Status update".
- **주문·비품 어드민 운영 콘솔 — 기획 확정, 구현 전 (2026-07-16, → 위 항목에서 같은 날 구현 완료됨).**
  `/admin/orders`가 아직 구형 플랫 목록이라 청소·수리·점검·분실물과 같은 운영 콘솔 패턴으로 재구축하기로
  기획 확정. **4뷰**(현황 보드 3칼럼 / 목록·이력 / **배송 예정 캘린더(어드민 신설)** / 종결), 능동 처리
  (승인·거절·주문처리·배송일수정·**재오픈**·삭제), **긴급도 배지+필터+정렬 신설**. 재사용: 데이터 헬퍼·
  능동 처리 서버 액션·Excel/PDF 내보내기 전부 기존 것, DB 스키마 변경 없음(재오픈 서버 액션만 신규) —
  **이 기획 당시 예상은 위 구현 완료 항목에서 정정됨(admin_memo 컬럼 추가, 신규 액션 4종)**. 알림·
  입고(`received`)·카탈로그·재고는 범위 밖. 근거 `docs/planning/01-decision-log.md` → 2026-07-16.
- **대시보드 분실물 관리 콘솔 — 구현 완료 (빌드 그린) (2026-07-16).** `/admin/lost-found`가 목록+필터폼
  에서 **4뷰 운영 콘솔**로 교체됐다: ① 현황 보드(접수/보관중/폐기예정) ② 목록·이력 ③ **완료**(반환+폐기
  아카이브 — 반환 방식·송장·종결시각) ④ **폐기 내역**(폐기됨만, 삭제 예정일 D-day·90일 자동삭제 안내
  배너). 우측 상세 패널 + 능동 처리 모달(반환/폐기/보관 연장) + 예외 개입(상태 정정/**복원**/삭제).
  **복원(2026-07-16)**: 완료(폐기/반환) 건을 보관중으로 되돌린다 — 상태 `stored`, 보관 시계 복원일+14일,
  처리 메모에 복원 사유 append(`restoreLostItem`). 내보내기 없음·무효(void) 없음. 구
  `/admin/lost-found/[id]` 상세 라우트·`lost-found-export-bar.tsx`는 **삭제**됐다.
  **모바일 폐기 내역 목록(2026-07-16)**: 대시보드 폐기 내역과 대칭되게 모바일에도 폐기 전용 목록
  `/mobile/requests/lost-found/disposed`(`DisposedLostFoundList`)를 신설. 반환완료 목록 1:1 미러(슬레이트
  톤), 분실물 탭에 두 번째 진입 pill, 읽기 전용, 처리 라인 자동/수동 구분, 90일 삭제시계 미표시.
  데이터 `getDisposedLostItems`. `npm run lint`/`npm run build` 통과.
  반환 방식은 기획 초안의 `shipped`/`picked_up`이 아니라 **`delivery`(배송)/`pickup`(방문 수령)**으로
  최종 구현. 품목 분류(`category`, 9종) 신설, 모바일 등록 폼에도 반영. 자동 생애주기(등록일+14일 →
  자동 폐기 → 폐기 내역 90일 → 자동 하드 삭제)는 `public.lostfound_auto_dispose()` /
  `public.lostfound_auto_purge()`(SECURITY DEFINER) + pg_cron 매일 1회로 마이그레이션
  `202607180001_lostfound_console.sql`에 구현됐다. **✅ 마이그레이션 원격 Supabase 프로젝트 적용
  완료(2026-07-16, MCP) — pg_cron 확장 활성화 + 배치 잡 2종 등록 확인됨.** `npm run lint` /
  `npm run build` 통과. 상세는
  `docs/product/09-lost-found-workflow.md` → "대시보드 분실물 관리 콘솔", 결정 근거는
  `docs/planning/01-decision-log.md` → 2026-07-16 Status update.
- **대시보드 분실물 관리 콘솔 — 기획 확정 (2026-07-15, 자동 생애주기 2026-07-16 추가, → 위 항목에서
  구현 완료).** 등록된
  분실물을 관리·감시할 어드민 콘솔을 기획했다. 수리·점검 콘솔과 같은 매커니즘(감시 + 이력 + 예외 개입)에
  **분실물 한정 능동 처리 3종(반환 · 폐기 · 보관 기간 연장)**을 더한다 — 배송 반환은 사무실이 직접 하기
  때문. **자동 생애주기(2026-07-16 확정, 이전 "수동 폐기" 대체):** 등록일 + 14일 → **자동 폐기(`disposed`)**
  → **폐기 내역** 이동, 폐기일 + 90일 → **자동 하드 삭제**. 연장(`hold_until`) 건은 자동 폐기 제외. →
  콘솔은 **4뷰**(현황 보드 / 목록·이력 / 반환완료 / **폐기 내역**). 폐기 내역 뷰는 삭제 예정일(폐기+90일)
  D-day·삭제 임박(D-7)을 보여준다. 반환 방식은 배송/직접수령 구조화(+송장번호). 필요 스키마
  (`return_method`, `return_tracking_no`, `hold_until`) + **매일 1회 스케줄 작업(pg_cron/Vercel Cron)**은
  구현 사이클에서 추가한다. 무효(void) 상태 없이 잘못된 등록은 **수동 하드 삭제만**, **내보내기 없음**.
  화면·백엔드는 (2026-07-16 정정) **위 항목대로 구현 완료됐다.** 전체 명세는
  `docs/product/09-lost-found-workflow.md` → "대시보드 분실물 관리 콘솔", 결정 근거는
  `docs/planning/01-decision-log.md` → 2026-07-16 / 2026-07-15 항목.
- **어드민 캘린더 / Excel·PDF 내보내기 전면 통일 — 완료 (2026-07-14).** 콘솔 전체를 두 개의 캐논
  패턴으로 통일했다. **캘린더**: `AdminDateRangePicker`(기간) / `AdminDatePicker`(하루) /
  `AdminMonthPicker`(월) 3개만 사용하고, 팝오버 크롬은 청소 기록 탭의 `.calpop`에 맞춰 정렬. 분실물·
  수리점검·주문 필터바, 연차 신청 모달, 연차 잔여 입사일 편집에서 네이티브 `<input type="date">`를
  전부 제거했다. **내보내기**: 공용 `<AdminExportButtons>`(`chipbtn` + `Download` ×2) +
  `buildAdminTableWorkbookBase64()` / `buildAdminTableReportHtml()` 단일 빌더로 통일. 분실물·수리점검·
  주문의 CSV는 **실제 Excel+PDF로 교체**했고, 연차 이력의 Blob CSV도 교체했으며, 동작하지 않던 스텁
  버튼(근태 수당, 연차 잔여)을 **실제 구현**했다. 연차 이력에는 없던 날짜 범위 필터를 신규 추가.
  구 CSV 경로(`/api/admin/export/[resource]` 라우트, `lib/export/admin-export.ts`, `lib/export/csv.ts`,
  `ExportCsvLink`)는 **전부 삭제** — CSV는 폐기됐다. 이 두 패턴은 이제 **절대 규칙**이며
  (`CLAUDE.md` §4a/§4b), 앞으로 추가되는 모든 어드민 화면에 무조건 적용한다. 결정 근거·적용 표는
  `docs/planning/01-decision-log.md` → 2026-07-14 "어드민 캘린더 / 내보내기 공용 캐논 확정" 참고.
- **청소 / 근태 / 사용자 / 예약 캘린더 — 마무리 확정 (2026-07-14).** 사용자가 이 4개 어드민 화면
  (`/admin/cleaning`, `/admin/attendance/*`, `/admin/users/*`, `/admin/calendar`)을 완전히 마무리
  상태로 선언했다. 실데이터 연동, 라이브 테스트, 사용자 피드백 기반 버그 수정까지 끝났고, 추가
  지시가 없는 한 이 4개 화면에 선제적 변경을 하지 않는다 — 다음 작업은 사용자가 명시적으로 요청할
  때 시작. 결정 근거·범위는 `docs/planning/01-decision-log.md` → 2026-07-14 "청소/근태/사용자/예약
  캘린더 4개 화면 마무리 확정" 참고. 청소의 최종 구현 상태는 아래 항목들과
  `docs/product/07-cleaning-workflow.md`에 남아있다.
- **Organization rename + guarded delete added (2026-07-14).** `/admin/settings/organization`
  (developer-only) now supports **rename (name only)** via `updateOrganization` and **delete** via
  `deleteOrganization`. Delete is **guarded to EMPTY orgs (zero members)** because every org-scoped
  table FKs `organization_id` with `ON DELETE CASCADE` — deleting a populated org would wipe all its
  data. Non-empty orgs show a "empty it first" note instead of a delete button; the server re-checks
  and rejects with `org_not_empty`. Slug stays fixed (referenced by links/caches). Create already
  existed. Page still uses the legacy shadcn styling (design unification pending).
- **Org model direction decided (2026-07-14): single org + field/office view label (Option A).** The
  user clarified that "one team split only for viewing" should NOT become multiple data-isolated orgs
  sharing data (that would require gutting the RLS/isolation model). Instead, an org stays the tenant
  boundary, and a **field/office (site/department) attribute becomes a view/filter dimension WITHIN one
  org** so all data is naturally shared. **Phase 1 implemented (2026-07-14): the label attaches to
  `memberships` via a new `teams` table** (`kind` = field/office, `name` for future sub-teams). New
  migration `supabase/migrations/202607140001_teams.sql` (seeds 현장/사무실 defaults per org + backfills
  existing members by role; RLS = org-member SELECT, service-role writes) — **written but not yet
  applied** to the linked Supabase project. `src/types/database.ts` hand-updated. New server action
  `setMemberTeam` (`src/actions/users.ts`) and helper `getOrgTeams`
  (`src/lib/teams.ts`). `/admin/users/[id]` gained a 소속 (현장/사무실/미지정) dropdown + save; `/admin/users`
  directory gained a 소속 column + filter. i18n added ko/ja/en (`admin.users.console.team*`,
  `filterAllTeams`). tsc 0 / lint 0 errors. **Later phases (not built):** team CRUD (creating sub-teams
  beyond the two defaults) and team filters on 근태/청소/대시보드 screens. See
  `docs/planning/01-decision-log.md` → 2026-07-14, `docs/product/01-user-roles.md`,
  `docs/engineering/04-data-model.md` → `teams`.
- **Admin dropdown unified to a single standard `.dd` (AdmDropdown) (2026-07-13).** 사용자 화면의
  `.dd` 하나로 통일: 근태 큐(출근·연차) 칩 필터 4곳과 초대(invites) 네이티브 `<select>` 2곳을 `.dd`로
  이관, 폐기된 칩형 `ChipDropdown`(`admin-chip-dropdown.tsx`) 삭제. `.dd` CSS는 `admin-console.css`로,
  컴포넌트는 `components/admin/shared/`로 이동(폼용 `DdFormSelect` 추가). 청소 등 신규 대시보드는 이
  표준을 사용. tsc 0 / lint 0 errors. 상세: `docs/planning/01-decision-log.md` → 2026-07-13.
  **후속(2026-07-14):** 두 번째 커스텀 드롭다운 `AdminSelectField`(`.selfield`)도 폐기·삭제(근태 수기
  세션·수당 3곳 → `.dd`, `AdmDropdown`에 `disabled` 추가), 초대 만료일 네이티브 date → `AdminDatePicker`
  (`DateFormField` 래퍼). 어드민 드롭다운/선택 컨트롤은 이제 `.dd` 하나로 완전 통일. tsc 0 / lint 0 errors.
- **Cleaning admin dashboard re-planned (감시·이력·강제완료) (2026-07-13); design implemented
  2026-07-14.** 기존 읽기 전용 `/admin/cleaning`을 Claude Design 핸드오프 기준으로 전면 재설계
  구현했다(오늘 현황 KPI 6-스트립 + 건물별/상태별 객실 카드 + 셋팅 대상 + 직원별 요약, 기록 탭
  필터+테이블, 우측 상세 패널, 강제완료 모달) — 처음엔 **정적 mock 데이터** 단계였으나 아래
  2026-07-14 후속에서 백엔드 전면 연동 완료. 새 파일:
  `src/components/admin/cleaning/*`(`cleaning-console.tsx` 외 5개 + 데이터/CSS), i18n
  `cleaning.console.*`(ko/ja/en). 공용 `.dd`/`AdminDatePicker`/`AdminTimePicker`/`.panel`/`.modal`을
  그대로 재사용. 부수 수정: `admin-console.css`의 `--mono` 토큰에 `--font-noto-kr`/`--font-noto-jp`
  폴백 추가(모노스페이스 요소 안의 한글 깨짐 수정, 전 어드민 화면 영향). 상세 스펙+디자인 프롬프트+
  구현 노트는 `docs/product/07-cleaning-workflow.md` → "2026-07-13 어드민 청소 대시보드 — 재기획".
  tsc 0 / lint 0 errors. 다음 단계: `completed_by_admin` 마이그레이션 + 실제 데이터 연동.
  **후속(2026-07-14): 기록 탭 Excel/PDF export 구현.** 근태 급여 export와 동일한 그린 렛저
  템플릿(`attendance-payroll-workbook.ts`/`attendance-payroll-report.ts`의 색상·테두리 상수 재사용,
  새 템플릿 없음). 컬럼: No·날짜·건물·객실·청소유형·담당자·시작/종료시각·소요시간·구분(정상/대리
  완료)·메모 + 합계 행. 서버 액션(`src/app/admin/cleaning/actions.ts`)이 세션의
  `preferredLanguage`로 문서를 만들어 **로그인 언어 그대로 출력**(근태와 동일 원칙, 클라이언트가
  로케일을 넘기지 않음). 상세: `docs/product/07-cleaning-workflow.md` → "2026-07-14 청소 기록
  내보내기". tsc 0 / lint 0 errors.
  **후속(2026-07-14): 백엔드 전면 연동 완료.** 정적 mock 데이터를 실제 `cleaning_sessions` + 예약
  데이터로 전면 교체 — 오늘 현황/기록/강제완료/export 전부 실데이터. 신규 마이그레이션
  `202607150001`(`cleaning_sessions.completed_by_admin` 컬럼, 원격 프로젝트에 적용 완료). 신규
  `src/lib/admin-cleaning.ts`(실데이터 레이어), `forceCompleteCleaningSession`/
  `fetchAdminCleaningHistory` 서버 액션(`src/app/admin/cleaning/actions.ts`). 룸키 해석 로직을
  `src/lib/room-label-normalization.ts`로 공용화(모바일 청소 페이지와 어드민이 함께 사용, 중복 제거).
  셋팅 대상 정의를 모바일과 동일하게 통일(체크아웃 없는 순수 입실 객실만). 강제완료는 `router.refresh()`
  기반(낙관적 로컬 패치 없음), 오늘 현황은 60초 폴링 + 수동 동기화 칩으로 갱신. 상세:
  `docs/product/07-cleaning-workflow.md` → "2026-07-14 어드민 청소 대시보드 — 백엔드 연동". tsc 0 /
  lint 0 errors.
  **완료 (2026-07-14): 사용자 라이브 테스트 + 문서 감사 후속 수정까지 반영, 기능 구현 종료.**
  실제 로그인 세션에서 사용자가 직접 확인하며 발견한 이슈들을 전부 수정했다: (1) 강제완료 모달
  담당자 드롭다운이 비어 보이던 버그(`getCleaningStaffOptions`가 DB에 없는 플랫폼 전용 역할
  `developer_super_admin`을 `.in("role", ...)`에 그대로 넘겨 쿼리가 enum 캐스팅 에러로 통째로
  거부되던 것 — 쿼리 직전 필터링으로 수정), (2) 직원별 오늘 요약을 "청소 담당 가능 역할 전원"에서
  "오늘 실제로 완료한 직원만"으로 축소, (3) 셋팅 대상 카드 클릭 시 예약 정보 전용 축소 상세 패널
  추가, (4) KPI 데이터 로드 실패 시 `-` 표시 구현, (5) 연동 분실물/유지보수 리포트 타일 클릭 →
  실제 해당 레코드로 이동(과거엔 토스트만 뜨던 placeholder), (6) 문서상 범위 제외 항목이었던 소요
  70분 이상 경고 배지를 삭제(임의 하드코딩 기준값이 실제 최단 청소시간 150분과 맞지 않아 상시
  경고 상태였음), (7) 청소 "지연" 상태·배지·KPI를 완전히 삭제(대기중과 100% 동일 조건이 되어
  기능이 무의미해짐 → 원래의 대기중/진행중/완료 3상태로 정리). 상세는
  `docs/product/07-cleaning-workflow.md` 하단 2026-07-14 후속 항목들 참고. 매 라운드 `npm run lint`
  / `npm run build` 통과. 이 시점 이후 `/admin/cleaning` 기능 구현은 종료된 것으로 본다.
- **Invite-code (team code) management moved from Settings to Users (2026-07-13).**
  `/admin/settings/invite-codes` moved to `/admin/users/invites`; the old path now just redirects.
  `/admin/users` and `/admin/users/invites` share a "멤버 목록"/"멤버 초대" tab switcher. The create/
  deactivate gate now uses the same developer-or-`manage_users` check as `/admin/users`
  (`actorCanManageUsersInOrg`), replacing a hardcoded owner/office_admin/senior_managing_director role
  check that had also been silently blocking 전무 from creating invite codes. The invite-role grant
  ceiling (developer/owner/전무 = any category, others = `officeAdminAssignableRoles` only) is
  unchanged. See `docs/planning/01-decision-log.md` → 2026-07-13.
  **Invite delete added (2026-07-14):** `/admin/users/invites` can now **hard-delete** invite codes
  (`deleteInviteCode`, org-scoped, `.ovconfirm` confirm) for both active and inactive codes, alongside
  the existing deactivate. Members who already joined keep their memberships. Invite limits
  (expiry / max-uses / active flag) unchanged. See `docs/product/04-organization-invitations.md`.
- **Onboarding recovery UX hardened (2026-07-10).** The profile-setup wizard now shows an explicit
  return-to-login action on every step (sign-out + `/auth/login`, language preserved), so a user who
  entered with the wrong email/Google account is no longer trapped in onboarding. Duplicate
  `profiles.phone_number` submit failures now send the user back to the phone-number step with a
  visible explanation: either enter a different number or return to login and use the existing
  account that already owns that number. No schema/permission change.
- **Mobile account profile birth-date field width fix (2026-07-15).** The `/account?mode=mobile`
  date-of-birth input no longer renders wider than the name/phone fields on mobile WebKit. Shared
  input chrome now enforces `block + min-width: 0`, and native `input[type="date"]` is width-clamped
  globally (`max-width: 100%`) so profile forms keep one consistent field width contract. No data or
  validation change.

## Dashboard Rebuild Direction (confirmed 2026-06-29)

The admin dashboard direction was re-confirmed and broadened on 2026-06-29.

- The dashboard is being treated as a **full desktop operations surface**, not a limited back-office view.
- Major mobile product modules are expected to gain admin-dashboard counterparts.
- Mobile app and admin dashboard remain **separate surfaces**: mobile/tablet -> `/mobile`,
  desktop/notebook -> `/admin`.
- The dashboard may include an embedded **interactive mobile-view frame**, but that does not merge the
  two surfaces.
- Only physical-device exceptions stay mobile-only; the confirmed example is **QR scan clock-in/out**.
- Detailed per-feature admin permissions are intentionally deferred to each module's implementation
  cycle; access to the dashboard surface itself is being broadened beyond the old office-only model.

Important implementation note:

- The existing `/admin` code and some older docs still reflect the narrower earlier dashboard scope.
- The new source of truth for dashboard structure is `docs/product/05-admin-web-ia.md`.
- As dashboard modules are rebuilt, their domain docs will be updated from "admin deferred" to the new
  active dashboard direction.
- The active dashboard work queue itself is now tracked in
  `docs/planning/16-admin-dashboard-workflow.md`; this file is the place to record completed dashboard
  slices after they leave the active board.

Dashboard design kickoff scope:

- first design targets are the **admin login screen** and the **dashboard home screen**
- these two screens are being used to lock the dashboard's entry rules, header structure, information
  density, and brand tone before the module-by-module screen design begins

Annual leave planning status:

- A separate annual-leave workflow is now being drafted for salary-based regular employees.
- The source-of-truth planning file is `docs/product/26-annual-leave-workflow.md`.
- The request entry point should be available on both mobile and admin dashboard surfaces.
- The selected leave type must render as an auto-colored option in the generated form.
- Morning and afternoon half-day leave are in scope for the first annual-leave workflow.
- Accrual table and 2-year carryover are now confirmed (2026-07-06); carryover beyond 2 years is
  still pending company confirmation. See `docs/product/26-annual-leave-workflow.md`.
- **Phase 1 backend implemented and applied (2026-07-06, migration `202607060001`, live on the
  linked Supabase project):** `profiles.hire_date` + `annual_leave_baselines` table back the
  self-entered hire date/starting balance; `src/lib/annual-leave-server.ts` +
  `setAnnualLeaveBaselineAction` replace the earlier localStorage bridge.
- **Approval-workflow policy locked (2026-07-06)** against the actual paper form photo: approver =
  member flagged via `memberships.leave_approver_role` (부서장/대표=CEO or 전무), either one approves;
  attachments optional; e-signature is a click-to-stamp (name+timestamp), not drawn. See
  `docs/product/26-annual-leave-workflow.md`.
- **Phase 2, stage 1 implemented and applied (2026-07-06, migration `202607060002`, live):** request
  submission + self-cancel only (`annual_leave_requests` table). `leave-form.tsx`/`leave-home.tsx`/
  `leave-history.tsx`/`leave-done.tsx`/`leave-cancel-done.tsx` all read/write real data now — no more
  mock arrays. The date pickers in the request form were converted from a hardcoded July-2026 mock
  calendar to a real month/year-navigating one in the same pass (submitting fake dates to a real
  backend would otherwise have been wrong).
- **Team calendar wired to real data (2026-07-06, migration `202607060003`, live):** the mobile leave
  calendar (L5) now shows every employee's real approved leave (including the viewer's own) with real
  month/year navigation, replacing the hardcoded July-2026 mock. This was the last remaining mocked
  piece of the mobile employee-facing annual-leave experience.
- **Build order confirmed (2026-07-06): mobile-first.** The approval queue/action and document output
  are admin-dashboard scope (`/admin/attendance/leave`, planned to mirror `/admin/attendance/queue`)
  and start only after mobile is fully done. Rejecting a leave request will NOT require a reason
  (unlike attendance-correction rejection, which does).
- **Draft resume/continue-editing implemented (2026-07-06):** "임시저장" (save draft) previously wrote
  a real row nothing ever showed again — `leave-history.tsx` now surfaces drafts (muted chip) and
  tapping one opens `/mobile/attendance/leave/new?id=<id>` to continue and submit it
  (`updateDraftLeaveRequest`, new). This closes the last gap in the mobile employee-facing
  annual-leave experience — **mobile is now considered feature-complete** for this feature.
- **Swipe-to-delete for drafts (2026-07-06):** draft rows in `leave-history.tsx` can now be
  swipe-deleted (hard delete, self-scoped, only while still `draft`), reusing the exact
  swipe-to-delete interaction/physics already in `notification-list.tsx` rather than a new gesture.
- **Not yet built (dashboard, stage 2/3, deferred until mobile is complete):** the approve/reject
  action, the approver-facing approval queue UI, usage deduction from approved requests into the
  balance calculation, and document output (PDF/print replicating the paper form).
- **Admin approval queue implemented (2026-07-07):** `/admin/attendance/leave` (new "연차" tab in the
  attendance console subnav) is now a working approver-facing review console — org-wide request
  queue + summary cards, status/type filters, search, and a right-side detail panel with
  balance-impact/overlap info and approve ("stamp")/reject (reason optional) actions
  (`src/lib/annual-leave-approvals-server.ts`, `src/components/admin/attendance/leave-queue-client.tsx`).
  No new migration — reuses the approval/reject columns from `202607060002`. **Admin request creation
  added (2026-07-07):** toolbar 대리 신청 (proxy, on behalf of an active employee) + 내 연차 신청
  (self) buttons open `leave-request-modal.tsx` → `createAdminLeaveRequest`
  (`src/lib/annual-leave-admin-server.ts`), reusing `createLeaveRequest` with the mobile day-count
  rules; requests enter the queue as `requested`. Toolbar also gained a real sort dropdown and a
  건/件 count unit; branch/building filter dropped (no user↔building association in schema).
- **Leave sub-tabs backend-wired (2026-07-08):** 팀 캘린더 / 직원 잔여·부여 / 승인자 관리 now run on real
  data (문서 stays a design-only shell for stage 3). Team calendar bar → the review-queue request detail
  drawer, reused read-only for approved requests. 직원 잔여·부여: `listAdminLeaveBalances` deducts approved
  유급/특별 usage from each pool; the drawer editor persists hire-date/grant via `saveEmployeeLeaveBaseline`.
  승인자 관리: toggle writes `memberships.leave_approver_role` (`listAdminApprovers`/`setLeaveApprover`),
  enabling stores `'department_head'` by default (confirmed 2026-07-08), with self-lock + ≥1-approver
  server guards. No new migration.
  - **Correction (2026-07-13, verified against code):** two items previously listed here as "not wired"
    are in fact **implemented** — (1) **approved-usage feedback into the mobile balance summary** is live
    (`getMyAnnualLeaveSummary` → `sumApprovedLeaveUsage` deducts 유급→base / 특별→bonus, used by
    `/mobile/attendance/leave`), and (2) **document output** (休暇届 A4 print/PDF) is built and print-ready
    (`leave-documents-view.tsx` + `@media print` isolating `#docSheet`, real data via `listLeaveDocuments`).
    Genuinely still open: **applicant notifications** and **hourly exclusion by real `employment_type`**
    (leave eligibility is currently gated by org **role** `part_time_staff`, not `employment_type_history`).

Attendance/payroll planning status:

- **Attendance allowances / 근태 추가수당 planned (2026-07-10)** *(superseded — see the "2026-07-10 근태
  추가수당(attendance allowance) 구현" dated entry further below in this file; implementation, migration,
  UI, and export wiring are done, not pending)*: accepted the design for busy-day or short-staffed-day
  extra pay. This is a separate allowance layer, not a base hourly-rate change and not a "bonus" feature.
  MVP types are `daily_fixed` (once per worker/date with valid paid work) and `hourly_extra` (recognized
  paid minutes × extra hourly amount). MVP targets are all hourly workers or a specific worker on a Tokyo
  operating date. Source docs: `docs/product/21-attendance-payroll-workflow.md` and
  `docs/engineering/11-attendance-payroll-technical-design.md`.

- **Permission overrides — schema designed and applied (2026-07-09, migration
  `202607090002_membership_permission_overrides.sql`):** new `membership_permission_overrides` table
  (org/user/`permission_key`/granted_by/reason/`expires_at` not-null/revoked_at) + read-only RLS
  (owner/platform-admin SELECT only, no write policies → grant/revoke via future service-role action)
  + a DB `granted_by_user_id <> user_id` self-grant guard + a reusable `has_permission_override(org,
  user, key)` SECURITY DEFINER helper that is **created but not yet wired into any other table's RLS**.
  `permission_key` has no DB enum (open whitelist, managed in app code later). **Applied to the live
  Supabase project (2026-07-09)** — confirmed via `list_migrations`; `get_advisors` shows no new
  findings beyond the same RPC-exposure warning every existing role-check helper already carries.
  **The feature itself — the `/admin/users/[id]` "권한 예외" card and the grant/revoke server actions —
  is NOT implemented yet; UI/UX design is still pending before implementation resumes.**
  `src/types/database.ts` updated manually (no codegen script in this repo). Design:
  `docs/product/27-permission-override-workflow.md`.

Completed dashboard slices:

- **Reservation calendar dashboard v1** — implemented 2026-07-09.
  - `/admin/calendar` is now a real reservation operations console instead of the earlier simple
    month grid + list view.
  - The page ships 4 views in one screen: month board, today ops, room status, building info.
  - The month board uses a dense room × day timeline with property chips, channel filter, export,
    channel-colored multi-day bars, and a right-side reservation inspector drawer.
  - Follow-up polish on the same day: the month-grid date header now stays visible during inner
    vertical scroll, and `Today ops` / the top ops KPI now show reservation-driven `setting targets`
    instead of the earlier turnover-cleaning placeholder.
  - Property chips in the month board are now centered text-only filters; the room-count badges were
    removed from the chip row.
  - Follow-up integration on the same day: the reservation inspector's linked actions now open
    maintenance / complaint / lost-found mobile create flows with `reservationId` prefilled,
    internal notes persist in the new `reservation_internal_notes` table, and the mobile-view link
    can preserve the current calendar month / property context.
  - The server keeps the current-month + next-month operational fetch window, but still fetches the
    live window even when browsing an out-of-window month so today/room/info boards remain useful.
    The month board itself shows an explicit out-of-window warning in that case.
- `Building info` reads shared metadata from `src/lib/property-map-links.ts`; in-page edits are
  browser-session preview only, not persisted.
  - The refresh chip is intentionally passive (`router.refresh()` only) and does not expose the
    secret-protected `/api/beds24/reconcile` endpoint as a manual admin action.

## 2026-07-09 Reservation calendar follow-up integrations

Follow-up implementation completed on top of the new admin reservation dashboard:

- Added migration `202607090003_reservation_calendar_linking_and_notes.sql`.
  - `maintenance_reports`: optional `reservation_id`, `guest_name`
  - `lost_items`: optional `property_name`, `reservation_id`, `guest_name`
  - new `reservation_internal_notes` table with org-scoped RLS for owner / office_admin /
    cs_staff / field_manager
- Admin reservation inspector note field is now persistent instead of browser-session-only.
- Added follow-up migration `202607100001_reservation_internal_notes_member_read.sql`.
  - `reservation_internal_notes` SELECT scope is now all active organization members
  - create / update / delete stays limited to owner / office_admin / cs_staff / field_manager
- Reservation-note text is now visible in the mobile calendar reservation detail sheet, and
  reservation bars with note text show a small indicator.
- Linked actions now deep-link to:
  - `/mobile/maintenance/new?reservationId=...`
  - `/mobile/complaints/new?reservationId=...`
  - `/mobile/lost-found/new?reservationId=...`
- Mobile maintenance / lost-found / complaint create flows now load the reservation context,
  prefill building / room / guest data, and persist the linked reservation metadata when the
  server-side validation passes.
- The generic admin-shell "모바일 보기" button now accepts a page-specific `mobileHref`, so the
  reservation dashboard can jump into `/mobile/calendar` with the current `month` / `property`
  preserved instead of always opening the mobile home.
- **Dashboard home (desktop operations console)** — implemented 2026-06-29.
  - Console shell rebuilt with a grouped IA sidebar (Home / Operations / Work·Comms / Management),
    organization context, mobile-view entry, and a console header (breadcrumb · global search · notifications
    · account): `src/components/shell/admin-shell.tsx`.
  - `/admin` home rebuilt as an ops console: ops summary bar + top-priority section cards
    (진행 중 청소 · 즉시 처리 큐 · 이상 근태/정정 · 중요 공지 · 오늘 할 일 · 예약 체크인/아웃),
    all wired to real data through `src/lib/admin-dashboard.ts` (`getAdminDashboard`) and linking into each
    module. Files: `src/components/admin/dashboard-home.tsx`, `src/components/admin/admin-console.css`,
    `src/app/admin/page.tsx`. i18n (`admin.console`) added for ko/ja/en. lint + build green.
  - Follow-up slices: auto-refresh wiring, right-side detail panel, notification/org-switcher popovers.
  - Console shell visuals were aligned to the design handoff on 2026-06-30 (dark warm-espresso
    navigation rail with a gold active accent + ivory content), replacing the earlier ivory sidebar.
- **Todoist naming unified across mobile/admin (2026-07-22).**
  - Mobile side-menu/bottom-bar candidate `tasks` is now user-facing `Todoist`; the mobile screen title also uses `Todoist`.
  - Admin sidebar `recurring-work` is now user-facing `Todoist`; the route moved to **`/admin/tasks`** on 2026-07-27 (legacy `/admin/recurring-work` now `redirect()`s there).
  - Product docs were updated so the older separate `Recurring Work Scheduler` concept is no longer treated as the active end-user module.
- **Admin login screen (desktop console entry)** — implemented 2026-06-30.
  - Split layout (warm clay/espresso brand panel + auth form) applied to every auth state via a new
    `AuthFrame` shell and scoped `auth-console.css` (`.authx`). The auth forms (`email-login`,
    `email-signup`, `email-reset`, `email-new-password`, `google-button`) were restyled to the design's
    `.field/.inp/.submit/.banner` system, and the language pill now uses the design `.langpill`.
  - The real authentication flow is unchanged: Google / email sign-in, signup, password reset, new
    password, sign-out, `next` handling, onboarding redirect, and blocked/suspended/removed/disabled
    gating all behave exactly as before. i18n `auth.console` added for ko/ja/en. lint + build green.
  - The earlier design-preview `?view=error` frame set was retired (real errors surface via the inline
    error banner in each form).
- **Attendance admin console hardening** — completed 2026-07-02.
  - `/admin/attendance` overview now aggregates review, correction, payroll, and transport KPI values
    from the same server helpers used by the detail pages, and the open-correction card renders recent
    correction rows instead of an empty placeholder.
  - Correction approval applies clock-in and clock-out site changes independently and validates final
    site IDs server-side against the organization. Wage-management optimistic history now mirrors the
    server rule that replaces still-future open rate rows instead of displaying deleted rows as closed.
  - The attendance console month context is unified into the top subnav month picker. Overview, queue,
    payroll, transport, wages, and staff detail share the same `?ym=YYYY-MM` state instead of showing
    separate page-level month controls.
  - Payroll monthly export is now labeled `엑셀 내보내기` and shaped as a tax/accounting hand-off workbook:
    name, work days, total recognized hours, hourly rate, approved transport reimbursement from the
    transport-review module, payroll excluding transport, and total payout including transport.
  - Per-user payroll export now produces individual Excel/PDF monthly detail from the payroll side panel:
    date, clock-in/out, daily work time, daily pay, approved date-level transport, completed cleaning
    rooms, and total payout. Cleaning rooms are pulled from completed cleaning sessions and summarized
    with the current AA/AB/KK/T2/Okubo/Sky room-label rules. Monthly/per-user Excel/PDF now share the
    same green ledger-style template with black bold money columns and right-aligned totals. The
    personal totals row now also shows work days beside the total label, and the personal Excel/PDF
    includes a cleaning memo column sourced from completed cleaning-session notes. The staff monthly
    detail ledger no longer shows a separate CSV button; hand-off exports live in the payroll panel's
    Excel/PDF actions. The monthly payroll toolbar now has a `시급제만` switch that scopes both PDF and
    Excel exports to hourly/mixed rows with a non-empty hourly rate, excluding salaried/staff rows.
    Payroll consistency was hardened so finalized user-months display/export the locked snapshot gross
    and paid minutes, and personal Excel/PDF daily-pay rows reconcile to the official monthly total.
  - Transport reimbursement monthly export (`/admin/attendance/transport` toolbar, previously a
    disabled stub) produces an itemized Excel/PDF ledger — one row per reimbursement item across all
    staff with entered items for the month (any status). Same **plain green accounting-ledger** template
    as the payroll Excel/PDF exports (shared `WORKBOOK_*` palette constants, 50-row-minimum padding,
    manual print button), all cells center-aligned, columns No/staff/date/building/status/amount
    (the usage/context column was dropped 2026-07-03 — for transport only the commute building matters).
    **The exported files are plain ledgers — no receipt images or links** (final decision 2026-07-03:
    a cell-sized thumbnail is unreadable and one link per item = 20 clicks for a 20-day month).
  - **Receipt review moved to a dedicated desktop web page** — `/admin/attendance/transport/receipt`
    (`?ym=&user=`), a **contact-sheet grid**: the month's receipts as captioned thumbnails
    (date/amount/building); click a thumbnail to open a focus overlay (large image, click-to-zoom, ←/→
    across all photos, Esc/backdrop close, open-original). Items with no photo show a dashed "증빙 없음"
    card. Entered via an unobtrusive "영수증 원본 검토" button added to the existing transport panel
    (rest of that panel's UI/UX unchanged). Privileged + org-scoped via
    `getAdminTransportReceiptsForUser`; images are 10-min signed URLs. Desktop-first (mouse/keyboard),
    fills the screen so a whole month is scannable at once — replaced an earlier one-photo master-detail
    layout that left too much whitespace.
  - **Transport review flow completed** (2026-07-03): the previously-disabled "보완 요청"(request fix)
    and "재오픈"(reopen) panel buttons are now real. **보완 요청** adds a new report status
    `changes_requested` (migration `202607030001`) — a softer middle path than reject that sends the
    report back to the worker to fix & resubmit (worker-editable like draft/rejected); reason required.
    **재오픈** un-decides an approved/rejected report (→ submitted), so a mistaken approval can be
    corrected — reopening an approved report also drops it out of the payroll total until re-approved.
    Both use the shared centered `AdminReasonModal`. Mobile transport statement shows the new status
    label and allows editing in `changes_requested`. Desktop admin review treats `changes_requested` as
    a worker-owned correction state: approve/reject/request-fix buttons are hidden until resubmission,
    and staff detail now labels it as `보완 요청` instead of `미제출`.
  - **Attendance/payroll integrity hardening completed** (2026-07-03): manual attendance edits and
    correction approval now reject invalid clock order, correctly resolve overnight manual clock-out to
    the next Tokyo day, create a real session for session-less approved exceptions, block pay-affecting
    edits after user-month finalization, and guard correction/transport review status transitions against
    two-admin races. Payroll/transport admin views now include inactive staff when they have month
    sessions, finalized snapshots, or transport reports, preventing resigned workers from disappearing
    from accounting views. Migration `202607030003_attendance_finalized_snapshot_unique.sql` enforces one
    finalized attendance snapshot per org/user/month.
  - **Attendance subnav badge performance hardening completed** (2026-07-03): queue/payroll/transport/
    wages/roster/staff-detail pages now use a lightweight badge-stats helper instead of loading full
    overview aggregation just to render tab badges. Full overview aggregation stays on `/admin/attendance`
    only. Correction request site labels are batch-loaded once per list, removing the per-request site
    lookup N+1.
  - **Attendance queue/KPI state consistency completed** (2026-07-03): overview review/correction links
    now carry the selected `ym` into the queue, correction approval/rejection removes the resolved request
    from the open queue, and transport submitted-total KPI excludes draft/rejected/changes-requested
    reports while recalculating from the current client rows after review actions.
  - **Attendance side-panel accessibility hardening completed** (2026-07-03): session, correction,
    payroll, transport, wage, and staff-day side panels now share a common behavior hook for `Esc` close,
    body scroll lock, focus-on-open, and focus restore on close. This is a behavior-only change; panel
    layout, colors, and action placement are unchanged.
  - **Attendance follow-up UX/i18n hardening completed** (2026-07-03): overview transport missing-receipt
    KPI now uses real reimbursement item evidence counts instead of a hardcoded `0`; overview payroll/
    transport links, staff-day → queue, and wage → staff-detail links preserve the selected `ym`; bulk
    queue actions run in parallel and sticky partial-failure feedback lists failed staff/date targets;
    payroll finalization/reopen both use the shared admin modal with correct finalization/reopen copy;
    attendance admin close/prev/next aria labels and urgency chips are dictionary-backed in ko/ja/en,
    with Japanese `payExportNo`/transport ledger labels corrected.
  - **Admin dashboard shared UI primitives extracted** (2026-07-03): month/date/time pickers, chip
    filters, reason modal, and side-panel accessibility hook moved from the attendance feature folder to
    `src/components/admin/shared`. Attendance imports were updated without changing rendered class names
    or visual layout. New/touched admin dashboard pages should reuse this shared location before adding
    feature-local equivalents.
  - **Attendance admin page auth guard centralized** (2026-07-03): `/admin/attendance/*` page components
    now call `requireAdminPageSession({ nextPath })` from `src/lib/admin-page-auth.ts` instead of
    duplicating `getOnboardingState` / `getCurrentAppSession` / `canAccessAdminWeb` blocks. The shared
    helper also enforces organization context consistently before attendance admin data loads.
  - **Admin shared format utilities extracted** (2026-07-03): repeated admin workbook download, yen
    formatting, optional yen formatting, and transport status-pill mapping now live in
    `src/components/admin/shared/admin-format.ts`. Attendance payroll/transport/staff-detail/overview/
    wages/receipt components import those shared utilities without changing visual output.
  - Related docs updated: Product `05`, Product `24`, and Engineering `04` + `11`.

All core MVP implementation phases (6–12) are substantially complete. Phase 13 (QA and internal rollout) is now the active phase. Controlled internal rollout may begin once the required pre-rollout steps in `docs/planning/13-qa-checklist.md` section 12 are completed. Phase 13 remains open until browser E2E verification is finished and the first staff batch is successfully onboarded.

See `docs/planning/13-qa-checklist.md` for the full system QA checklist and release-readiness summary.  
See `docs/planning/14-rollout-guide.md` for the internal rollout guide.

## Approved Post-MVP Feature Batch (confirmed 2026-06-09)

A five-feature batch was approved on 2026-06-09 as the next build scope after the Phase 6–13 MVP. Two slices have since shipped first cuts (Linen Defect Registration, Personal Todo / Shared Task); the rest are documented and queued. Source of truth: `docs/planning/15-feature-batch-plan.md` and `docs/planning/01-decision-log.md` (2026-06-09 entries).

Additional planning draft outside that batch:

- **Announcements redesign reset (2026-06-26)** — product direction is being simplified back to a
  **notice-only channel**. Important announcements should surface as a **shared BottomSheet popup** on
  mobile, not a feature-specific centered modal pattern. Announcement images must support **mobile
  pinch-to-zoom** via a dedicated zoomable viewer. Existing announcement comments are now considered
  **legacy implementation** and should be removed from the target flow in a later refactor. Source of
  truth: Product `11`, decision log `2026-06-26`.
- **Transportation Reimbursement (attendance/payroll-adjacent)** — planning draft added on
  **2026-06-25** inside Product `21` + Tech-design `11`. Direction confirmed: **per-user monthly
  ledger**, list UI (not cards), **mandatory receipt/screenshot photo evidence on every item**, linked
  + manual entry both required, monthly total shown, later admin user-detail + org-total dashboard, and
  clean Excel export. `linked` means **generate candidate rows from the selected month's existing
  attendance/cleaning records later**, not "same-day only." Worker entry point is planned under
  **Attendance Home → 바로가기**, as a new row placed **directly below `시급 급여`**. Important accounting
  rule: reimbursement remains **separate from hourly gross wages** even though it sits in the same
  operating/payroll domain.
  - **DB 1차 구현 (2026-06-26): 스키마·RLS·타입.** 마이그레이션 `202606260001_transport_reimbursement.sql`
    추가 — 3개 테이블 `transport_reimbursement_reports`(user-month 원장, `status`
    draft/submitted/reviewing/approved/rejected, `total_amount_cached`, 유니크
    `(org,user,target_month)`) / `transport_reimbursement_items`(`usage_date`·`amount_yen`>0·
    `entry_mode` linked/manual·optional `attendance_session_id`/`property_id`/`room_id`·
    `work_context jsonb`) / `transport_reimbursement_item_images`(증빙 이미지, `storage_path`).
    **급여(`attendance_month_snapshots`)와 완전 별개.** RLS: 쓰기 정책 없음(서비스롤 전용), SELECT는
    본인 또는 `can_manage_attendance_payroll`(owner/`attendance_payroll_admin`/platform admin) —
    attendance와 동일 헬퍼 재사용, `set_updated_at()` 트리거 공유. 스토리지: `request-images` 버킷에
    교통비용 **5단계 경로** 정책(`{org}/transport-reimbursements/{report_id}/{item_id}/{file}`) 추가
    (기존 4단계 정책과 OR 공존). `src/types/database.ts`에 3개 테이블 타입 추가. 관련 문서: data-model `04` + RLS `05` + Tech-design `11`(스키마 정의). 🚨
    **이 마이그레이션은 아직 Supabase에 적용되지 않았습니다** — Dashboard SQL editor 또는
    `supabase db push`로 적용 필요.
  - **교통비 제출 백엔드 구현 완료 (2026-06-26).** DB schema (3개 테이블), query layer, server actions, storage policy 전부 완료. 급여(`attendance_month_snapshots`)와 완전 별개로 분리된 모듈. **Query layer** `src/lib/transport-reimbursement.ts`: `getOrCreateTransportReport`(UPSERT) · `getTransportItems`(items + images) · `getLinkedTransportCandidates`(선택 월 attendance/cleaning 기반 후보 생성, DB 미저장) · `syncReportTotalAmount` · admin 전용 2개 함수. **Server actions** `src/app/mobile/attendance/transport/actions.ts`: `createTransportItemAction`(report 자동 생성, draft/rejected 상태에서만 허용) · `updateTransportItemAction` · `deleteTransportItemAction`(storage 파일 정리 후 cascade) · `addTransportItemImageAction` · `deleteTransportItemImageAction` · `submitTransportReportAction`(증빙 누락 항목 있으면 `missing_evidence` 오류로 제출 차단). **프론트엔드 연결 pending:** transport/page.tsx + transport-statement.tsx mock 제거 및 실데이터 주입은 같은 작업 사이클에서 완료 예정. 상세: Tech-design `11` "As-built — Transport Reimbursement Backend (2026-06-26)".
- **Bug Report / Problem Report** — **1차 구현 중 (2026-06-25): DB·서버 액션·UI wire-up·알림.** Foldy 앱/시스템 버그 신고 모듈. 라우트 `/mobile/bugs` (목록·작성·상세 3개 화면). 리뷰어: `owner`, `office_admin`. 알림 타입 `bug_report_activity` (`created` → 리뷰어, `status_changed` → 작성자). 스토리지: `request-images` 버킷 재사용. **i18n 배선 완료 (2026-06-25):** 1차 UI가 하드코딩 한국어로 나가던 것을 전부 `getDictionary(locale).bugs` 소비로 교체(서버 페이지 → `copy` prop → 클라이언트, board/tasks 패턴 동일). 상태 라벨은 `bugStatusLabel(copy, status)` 단일 출처, `BugStatusBadge`는 `label` 필수. aria/alt 키 5개 보강(ko/ja/en). 1차 deferred: admin web, 수정 페이지, `cs_staff` 리뷰어 확장. 관련 문서: Product `25` + Tech-design `13` + data-model `04` + RLS `05` (갱신 완료 2026-06-25).

Build order and readiness:

1. **Linen Defect Registration** — **First slice implemented (2026-06-10).** Mobile linen return ledger is live under `/mobile/linen-return/*` (side-menu entry `linen-return`). All five screens shipped: building picker, building-scoped list, create, detail (permission-gated edit/delete), and ledger (record + item-summary, registrant/item filters, month navigation). Tables `linen_items`, `linen_return_records`, `linen_return_record_items` (migration `202606100002_linen_returns.sql`); photos reuse the `request-images` bucket (`linen-returns/` subfolder). Building = canonical property name (text). **2026-06-15 hardening:** repeated saves by the same user for the same building on the same Tokyo operating day now auto-merge into one header record (same item = quantity sum, new item = appended line). Deferred: building-specific item master UI, admin web. The migration must be applied to the linked Supabase project (Dashboard SQL editor or `supabase db push`). See Product `19` + Tech-design `08` "As-Built".
2. **Personal Todo / Shared Task Inbox** — **First slice implemented (2026-06-10), hardened through 2026-06-15.** Mobile Todo/Shared Task is live under `/mobile/tasks/*` (side-menu entry `tasks`): six views (Today / Tomorrow / Inbox(관리함) / Sent(공유함) / Completed(완료/기록) / Calendar), quick add + detailed create/edit, task detail with unified update log (text + photos), participant management, and context linking to **building-only / building · room / reservation / guest**. Tables `tasks`, `task_participants`, `task_updates` (migration `202606100003_todo_tasks.sql`); photos reuse the `request-images` bucket (`task-images` / `task-update-images`). Hardening shipped fail-safe create/share behavior, author-editable task photos, update-log photo upload, client-side title+author/date filtering, month-based task calendar navigation, custom date/time pickers, and body-portaled sheets over the mobile shell. **2026-06-12 IA adjustment:** the extra intermediate tab was removed from the mobile UI; manual complete / reopen controls were temporarily removed in the same pass but **re-introduced on 2026-06-13** — see the Completion bullet below. **2026-06-15 recurrence hardening:** repeat rules now generate real task-instance rows (`recurrence_series_id`, `recurrence_instance_date`) instead of a label-only reminder. Current workspace: `Today / Tomorrow / Inbox(관리함) / Sent(공유함) / Completed(완료/기록) / Calendar` (six views). `status` / `completed_*` columns are now active (used by completeTask / reopenTask). Notification expansion added `task_due_soon` + `task_overdue` via the daily CRON-secret task reminders endpoint; shared + update-log notifications remain active. **Activation status:** `202606110001_task_reminder_notifications.sql` is applied on the linked Supabase project; the remaining manual step is still setting `CRON_SECRET` in the Vercel project env so `/api/tasks/reminders` is authorized.

Task Context Link — design + partial data layer (2026-06-12): four-screen context-linking UI allowing a task to be optionally attached to **building-only / building · room / reservation / guest**. **Full data layer (2026-06-12):** `fetchRoomReservations` server action (`src/actions/task-context.ts`) queries the `reservations` table for the selected `room_label` across the current month + next month (Tokyo timezone, 2-month window) — `check_in_date < first day of month after next`, `check_out_date >= first day of current month`, status excludes `cancelled`/`no_show`. Results are sorted by `check_in_date` ascending, `isLive` is computed server-side (Tokyo today). The section label "이 객실의 예약" shows the period (e.g. "6/1 – 7/31") inline. Spinner shown while loading; empty state if no reservations found. Typing work-around: a `ReservationSelectRow` type alias + `as` cast bypasses a supabase-js v2 enum-narrowing bug where chained filter methods collapse the inferred row type to `never`. **Screen 4 — task detail context block + list chip (2026-06-12)**: `LinkedTaskContext` type added to `src/lib/tasks.ts`; `TaskRecord` now carries `resolvedContext: LinkedTaskContext | null`. The `hydrate()` function does batch parallel joins (reservations → property_name + room_label + source + dates; properties and rooms for building-only and room-only links) so list queries incur at most 3 extra DB round-trips only when context-linked tasks exist. New `LinkedContextBlock` component (`src/components/tasks/linked-context-block.tsx`) implements the spec `lctx` card: Building icon with primary-tinted border, property · room name (15px/800), channel badge + guest + date range, and "예약 상세로 이동" ArrowUpRight link when a building-backed calendar jump exists. Building-only links now show a dedicated summary state in the detail block, and room-only links keep their no-reservation summary. Shown in `task-detail-view.tsx` between the header card and participants section when `task.resolvedContext !== null`. `task-card.tsx` meta row shows a `bg-primary/[0.09] text-primary` MapPin chip (building, building · room, or guestName) when the task has linked context. New i18n: `contextLinkedSection / contextGoToReservation` (ko/ja/en). **Context link real data — buildings + rooms (2026-06-12)**: `fetchPickerBuildings()`, `fetchPickerRooms(propertyId)`, and `fetchRoomReservations(propertyId, displayRoomLabel)` server actions in `context-actions.ts` now mirror the **reservation calendar's active-room catalog** instead of querying `rooms`/`properties` raw. The picker shows only genuinely active rooms and merges sub-units (201 / 201_2 → one "201" cell), exactly like the calendar room axis. `context-picker-sheet.tsx` stub data removed — buildings load on mount, rooms load when a building is tapped (loading spinners + empty states). `PickerBuilding.id` is the canonical property name; `PickerRoom.label` is the display label. **2026-06-24 follow-up:** the room step now exposes a **building-only** alt action in the shared picker, so tasks and suggestions can save building-level context without forcing a room selection. **Shared resolver extracted (2026-06-12)**: `getRawPayloadString`, `buildGlobalExternalRoomToCanonical`, and `resolveReservationCanonicalRoomLabel` moved into `src/lib/rooms.ts` as the single source of truth for reservation→active-room resolution (priority: raw_payload room/unit id → unit name → reservation room_label, exact then normalized; authoritative vs provisional mode). The picker consumes it; the calendar page still holds an inline equivalent (behaviorally identical) that can be unified onto the lib helper in a later pass. Active-room rules honored: `status='active'`, Beds24 `external_minimum_stay >= 50` excluded, Sano property + Takadanobaba 401_2 excluded. **Deactivation safety**: the picker offers only active rooms, but `hydrate()`'s context joins are NOT status-filtered, so a task linked to a room/reservation that later goes inactive keeps showing its context. `buildLinkedContext()` (tasks.ts) normalizes the saved reservation's raw `property_name`/`room_label` to canonical property + merged display label so chips/detail read consistently (e.g. "荒木町A" / "201_2" → "아라키초A" / "201"). Provisional fallback (`getActiveRoomCatalog` undefined): legacy `properties`/`rooms` listing + exact room_label reservation match. **Context link write path (2026-06-12)**: Full save pipeline wired. `ContextPickerSheet.onSelect` → `setLinkedCtx(ctx)` in `TaskCreateForm`. `handleSubmit` appends the context fields to formData; `createTask`/`updateTaskCore` parse and persist them (empty string → null = clear). Edit page (`[id]/edit/page.tsx`) passes `initialCtx` from `task.resolvedContext` so an existing link round-trips. **Context link UUIDs + deep-link complete (2026-06-12)** — closes the two remaining gaps:
- **`property_id` / `room_id` now persisted.** `getActiveRoomCatalog` (and `ActiveRoomCatalogItem`) gained `roomId` + `propertyId` (the `rooms.id` / `rooms.property_id` UUIDs; the SELECT now includes them). The picker carries them: `PickerBuilding.propertyId` and `PickerRoom.{roomId,propertyId}` (for a merged display label like 201 = {201, 201_2}, the **base sub-unit** — canonical key === display label — is the representative row). `LinkedContext` / `LinkedTaskContext` / `TaskInitialCtx` gained `propertyId` + `roomId`; the form sends `ctxPropertyId` / `ctxRoomId`; both server actions write `property_id` / `room_id`. So a **building-only link** persists `property_id` with `room_id = null`, and a **room-only link (no reservation)** persists both ids; both resolve their building name in the chip/detail, with the room number appearing when a room exists. `buildLinkedContext()` normalizes the joined raw property/room labels to canonical property + merged display label when a room is present. UUIDs also round-trip through edit via `resolvedContext` → `initialCtx`. The calendar page's inline `roomCatalog` type was replaced with the imported `ActiveRoomCatalogItem` (no behavior change).
- **"예약 상세로 이동" routing wired.** `LinkedContextBlock` now deep-links to `/mobile/calendar?property={canonicalName}&month={check-in YYYY-MM}` (building-only and room-only links omit the month → current month). Guest-only links (no property) render the card non-interactive (go-link + chevron hidden), since there is nothing to navigate to.
- **Deep-link now auto-opens the reservation sheet (2026-06-12).** The deep-link also carries `&reservationId={id}`, and `MobileCalendarView` auto-opens that reservation's detail sheet on arrival so the guest info shows immediately (no extra tap, no manual refresh). Both `reservationId` and `property` are read client-side from the **live URL via `useSearchParams()`** (server prop as fallback) because a soft `router.push` to `/mobile/calendar` can serve a prefetched/cached RSC payload with stale params — that stale-prop path was why the modal previously needed a refresh. The auto-open is scheduled in `requestAnimationFrame` with the "already-opened" guard set inside the callback, so React StrictMode's double-invoke can't cancel it. (Reservation list/maps are param-independent, so URL-derived params render correctly without a refetch.)
- **Today-view drag-reorder (2026-06-12).** The Today tab supports manual drag-and-drop ordering, via a **dedicated grip handle** on each card (no conflict with tap/long-press menu/swipe; the handle sets `touch-action:none` and stops propagation). Scope at first ship: **Today tab** (Overdue + Today sections, each independently reorderable); extended to the Tomorrow tab the same day (next bullet). New column `tasks.sort_order` (nullable int, migration `202606120001_task_sort_order.sql`, **applied to the linked Supabase project**); NULL = unranked → falls back to priority order, so behaviour is unchanged until first drag. New server action `reorderTasks(orderedIds)` (`[id]/actions.ts`) sets each id's `sort_order` to its index (0..n), org-scoped, revalidates. `sort_order` is **global to the task, not per-user** (MVP limitation). New component `src/components/tasks/reorderable-task-list.tsx` (pointer-based, variable-height aware, optimistic + persisted). Reorder is disabled (plain list) while a search/date filter is active or in multi-select mode. New i18n `reorderHandle` (ko/ja/en). `tasks-workspace.tsx` Today sections now sort with `orderSort` (sort_order → priority fallback).
- **Tomorrow (내일) tab + day-tab swipe (2026-06-12).** Added a second day tab next to Today: **Tomorrow** (`view=tomorrow`, added to the page's VIEWS allow-list and the workspace chip tabs, `Sunrise` icon). It mirrors Today's full behaviour — same card layout/chips and drag-reorder — filtered to tasks anchored to tomorrow (Tokyo, `ymdShift(today, 1)`). **Swipe semantics**: the card-body left-swipe reveals one move action per view — Today → "내일로" (`moveTaskToTomorrow`, `scheduled_date`=tomorrow), Tomorrow → "오늘로" (`moveTaskToToday`), Inbox → "오늘로"; Sent/Calendar keep swipe disabled. `TaskCard`'s `showMoveToday` prop was replaced with `swipeAction: "today" | "tomorrow"` + `swipeReturnView`; both move actions now redirect back to the originating tab (`/mobile/tasks?view=…`) instead of always Today. New i18n `viewTomorrow / secTomorrow / tomorrowEmptyTitle / tomorrowEmptySub / swipeTomorrow` (ko/ja/en). Drag-reorder applies to the Tomorrow list too (same `sort_order` / `reorderTasks`). The quick-add (FAB) sheet also gained an **"Add to Tomorrow"** one-tap button beside "Add to Today" (`quickCreateTomorrowTask`, `scheduled_date`=tomorrow → Tomorrow tab); new i18n `quickAddTomorrow` (ko/ja/en).
- **Completion + 완료/기록 tab + daily report (2026-06-13).** Task completion was re-introduced (status-circle tap completes/reopens with an undo toast; detail view has 완료/다시 열기). `completeTask` / `reopenTask` (`[id]/actions.ts`) stamp/clear `status` + `completed_at` + `completed_by_user_id`, write a `completed`/`reopened` update-log row, and (on complete) fan out a now-active `task_completed` notification. A new **Completed (완료/기록)** top tab groups completed tasks by Tokyo completion day (`tokyoDateOf(completed_at)`, newest first; count badge = today's completions). Each day group has a **보고서** button → **daily report (업무일지)**: `generateDailyReport(date)` (`report-actions.ts`) collects the caller's own completed tasks for that Tokyo date and returns a date-headed bullet list — **free, template-based, no LLM / no API key / no cost**, with a deterministic local `tidy()` pass (whitespace, bullet glyphs, punctuation spacing) for light auto-correction; shown in an editable + copyable bottom sheet. (An LLM-backed `claude-haiku-4-5` variant was prototyped then dropped — the consumer Claude subscription can't auth the API and pay-as-you-go was not wanted; `@anthropic-ai/sdk` removed.) **Staff-only**: `canGenerateDailyReport(role, can_generate_report)` (`src/config/roles.ts`) = `role != 'part_time_staff' OR profiles.can_generate_report` — server-enforced, "권한 없음" popup otherwise. New column `profiles.can_generate_report boolean not null default false` (migration `202606130001_profile_report_access.sql`, **applied to the linked Supabase project**), toggled per-user by owner/office_admin in admin user management (`updateMemberReportAccess`). No env var required. See decision log (2026-06-13).
- **Projects tab + sections (2026-06-15, first slice).** A seventh **프로젝트** tab (between 관리함 and 공유함) groups tasks under optional sections. New tables `projects`, `project_participants`, `project_sections` and two `tasks` columns (`project_id`, `section_id`) — migration `202606150002_projects.sql` (**applied to the linked Supabase project on 2026-06-15**). A project task is a `tasks` row with `project_id` set; it appears **only** in the Projects tab (excluded from Today/Tomorrow/Inbox/Sent/Calendar), while the Completed tab gained a 전체/일반/프로젝트 filter that can surface project completions. Implemented: project create/delete, section add/rename/delete (deleting a section also deletes its tasks), an Unsectioned area, project-task create + complete/reopen (reusing `completeTask`/`reopenTask`), member invite/remove and leave, RLS via a new `is_project_participant()` helper + an extended `tasks` SELECT policy, and a `project_shared` notification. Server actions in `src/app/mobile/tasks/projects/actions.ts`; queries in `src/lib/projects.ts`; UI in `projects-board.tsx` + `project-detail-view.tsx` + the `/mobile/tasks/projects/[projectId]` route. New i18n `tasks.projects.*` + `mobile.notifications.project*` (ko/ja/en). `npm run lint` + `npm run build` pass. **2차 추가 (2026-06-15):** project tasks now link a building·room·reservation·guest context (the `작업 추가` button opens the full create form pre-bound via `/mobile/tasks/new?project=…&section=…`; `createTask` validates membership + writes `project_id`/`section_id`, no schema change), and sections are **drag-reorderable** by the owner (`reorderProjectSections` + `reorderable-section-list.tsx`); the create sheet's invite UI was reconciled to the source design (inline search + chips). Deferred: per-task drag-reorder, project stats/archive, project↔regular task move, admin web view. See Product `23` + Tech-design `09` "Projects (as-built)".
- **Bottom sheets — iOS drag-to-dismiss + X removal (2026-06-15).** All mobile bottom sheets now share one drag-to-dismiss primitive, `useSheetDragDismiss` (`src/components/shell/use-sheet-drag-dismiss.ts`): drag the grab handle / header down to dismiss (release past `max(80px, 25% height)` or a ≥0.5 px/ms flick; otherwise snap back), with the scrim dimming on drag. Covered sheets: the bottom-bar editor (`mobile-shell`), Tasks quick-add / Calendar day sheet / long-press menu (`tasks-workspace`), share picker, context picker, report sheet, project create (`projects-board`), project members (`project-detail-view`, promoted to a slide-in/out sheet), photo gallery (`photo-gallery`), and the calendar reservation detail (`mobile-calendar-view`); the order action sheet's draggable variant (`order-action-bar`, `isOrdered`). Because the slide dismisses, the **top-right close (X) buttons were removed** from these sheets (scrim tap + Esc remain); X icons with other roles are kept. A touch-propagation fix on the handle stops the shell's pull-to-refresh / swipe-nav from dragging the background with the sheet. Excluded: center-aligned confirm/delete/rename dialogs, the cleaning confirmation card, fixed action bars, the side menu, and the photo lightbox. Docs: Product `16` (canonical contract), `18`, `15`, `23`, Tech-design `09`. `npm run lint` + `npm run build` pass.
- **Recurrence reworked to Todoist-style (2026-06-16).** The 2026-06-15 pre-materialization model (one `tasks` row per date across a ~2-month window) was replaced: a recurring task is now a **single live row** that **rolls forward to its next occurrence on completion** (`completeTask`) and **back on undo** (`reopenTask`), preserving the scheduled/due offset + time. The **calendar shows future occurrences as virtual previews** computed from the rule (`recurringOccurrencesInRange` in the new client-safe `src/lib/tasks-recurrence.ts`) — no extra rows. This fixed the bug where 관리함/공유함 filled with duplicate-looking entries (a daily task had generated ~50 rows). `materializeRecurringTasks` is deprecated and no longer called. One-time cleanup migration `202606160002_collapse_recurring_instances.sql` (**applied to the linked Supabase project**) collapsed existing instances to one row per series (98 rows removed). Docs: Product `18` → Recurring Tasks (As-built 2026-06-16), decision log 2026-06-16. `npm run lint` + `npm run build` pass.
- **Overdue prompt on the Today tab (2026-06-16).** When the viewer has their own overdue tasks, a banner offers **오늘로 가져오기** (`rescheduleOverdueToToday`) and **지난 미완료 삭제** (`dismissOverdueTasks`, two-step confirm). One-off overdue tasks are moved/deleted; recurring tasks keep their series — move re-anchors the single row to today, delete advances it to the next future occurrence (so a daily task's missed run clears but tomorrow's stays). Both actions are author-scoped server-side. New i18n `tasks.overduePrompt*` (ko/ja/en). `npm run lint` + `npm run build` pass.
3. **Staff Suggestions / Feedback Box** — **Debug pass 3 (2026-06-16):** the author edit is now **atomic** — title/body/context/photos + reference re-sync run in one Postgres transaction via `update_staff_suggestion` (migration `202606160005`), fixing a data-integrity bug where a failed reference re-insert could wipe all references while still reporting success (RPC error → `?error=save_failed`, no silent partial success); and changing the recipient while `submitted` now **notifies the new recipient** (reuses the `created` event; unchanged recipient and self suppressed; the RPC returns the previous reference set so only newly-added references are notified). **Debug pass 2 (2026-06-16):** added author edit/delete (submitted-only — `updateStaffSuggestion`/`deleteStaffSuggestion` + `[id]/edit` reusing compose + detail affordances) and fixed the list card to show the author on Received/Referenced (recipient on Sent). **First slice complete & internally shippable 2026-06-16 (Steps 1–8)**: UI + DB schema + create + list + detail + comments + status + notifications + full ko/ja/en i18n & QA hardening. Product `22`, tech-design `12`, notifications `14`. **Step 8 (i18n/QA):** all suggestions UI strings moved into one localized `dict.mobile.suggestions` group (ko/ja/en) threaded as a `copy` prop through every component/page (tabs, filters, form labels, buttons, validation/empty/error states, status labels, hold/completion prompts, comment UI, titles); empty/error/permission edge cases verified; dead `suggestions-detail-referenced.tsx` removed. **2026-06-24 follow-up:** `/mobile/notifications` now renders the live bell feed, and the shared `ContextPickerSheet` now allows **building-only** context links for suggestion records. Four migrations **pending apply** to the linked Supabase project: `202606160001_staff_suggestions.sql` + `202606160003_suggestion_notifications.sql` + `202606160004_suggestion_image_storage.sql` (debug-pass storage-RLS fix for suggestion photo uploads) + `202606160005_update_staff_suggestion_fn.sql` (atomic author-edit function — Debug pass 3). **Step 7 (notifications):** one `suggestion_activity` notification type discriminated by `payload.event` (created / referenced / status / comment); `notifySuggestionParticipants` fan-out (actor-skipped, participant-scoped, deep-links to `/mobile/suggestions/{id}`); wired into create (recipient + referenced), status (author + referenced), comment (other participants); `getNotificationDisplay` branch + ko/ja/en copy (`mobile.notifications.suggestion*`). **Step 6 (status):** `updateStaffSuggestionStatus` server action (`src/app/mobile/suggestions/actions.ts`, service-role, **recipient-only**, target validated, `on_hold`→hold_reason / `completed`→completion_note required, freely reversible); the recipient's status bar + status/hold/completion sheets now submit real changes (controlled note textareas, server-enforced), and the detail + list status chips reflect them. Author/referenced users cannot change status. **Step 5 (comments):** create/update/delete comment server actions in `src/app/mobile/suggestions/actions.ts` (service-role; participant-only create, comment-author-only edit/delete, not-fully-empty + ≤5 photos, **independent of suggestion status**); composer (`suggestion-comment-composer.tsx`, text + photos via shared upload) shown to **all participants** and stacked above the recipient's status bar; each comment (`suggestion-comment-item.tsx`) has inline edit/delete on the viewer's own comments. List comment counts (Step 3) now reflect real activity. **Step 4 (detail):** `getSuggestionDetail` (`src/lib/suggestions-queries.ts`) loads one suggestion participant-only (RLS-backed + derived `viewerRole`; null → redirect to list, no leak) with author/recipient/referenced people, status + hold_reason/completion_note, category/property·room, photos, timestamps, and the comment thread; one **role-aware** `SuggestionsDetail` renders recipient (status bar) / referenced (composer) / author treatments — all now functional (comments wired in Step 5, status in Step 6); the old `/mobile/suggestions/referenced` route now redirects to the list. **Step 3 (list):** `getSuggestionListData` (`src/lib/suggestions-queries.ts`) loads real Sent (author) / Received (recipient) / Referenced (via `staff_suggestion_references`) data, org+user scoped (RLS-backed); the list screen now shows real cards (status/title/excerpt/recipient/ref+comment counts/relative time), a working status filter (active = submitted+reviewing, all, or single), real segment counts, and an empty state (`mobile.suggestions.empty`, ko/ja/en). **Step 2 (create):** `createStaffSuggestion` server action (`src/app/mobile/suggestions/actions.ts`, service-role insert + validation: recipient active-same-org-≠author, references deduped/excluding author+recipient, title/body required, ≤5 photos, status `submitted`); compose screen wired (controlled fields, data-driven recipient single-select / references multi-select picker, `ContextPickerSheet` for building·room with **building-only allowed**, `uploadRequestImages` + exported `compressImageFile` for photos → `suggestion-images/` path), redirect to `/mobile/suggestions`. New i18n under `mobile.suggestions.*` (ko/ja/en). First slice is a participant-scoped feedback thread: one required recipient, optional referenced users, `Sent / Received / Referenced` lists, recipient-only status changes, participant comments, and author main-body edit/delete only while `submitted`. **Schema (Step 1):** migration `202606160001_staff_suggestions.sql` adds `staff_suggestions` + `staff_suggestion_references` + `staff_suggestion_comments` with CHECK constraints (status enum-by-check, recipient≠author, max-5 photos on suggestion + comment, hold-reason/completion-note required), indexes (Sent/Received/status/context/referenced/thread), a `can_view_staff_suggestion()` SECURITY DEFINER visibility helper, and **read-only participant RLS (writes via service role, added later)**. TS types in `src/types/database.ts`; shared constants in `src/lib/suggestions.ts`. **Not applied to the linked Supabase project yet** (needs `supabase db push` / Dashboard SQL). At Step 1 there were no server actions / queries / notifications yet — all added in Steps 2–7 above.
4. **Board (자유 게시판)** — **✅ 출시 완료 (Page 1–3, 2026-06-25).** 댓글 + @멘션 백엔드 구현 중 (2026-06-25) — `board_comments`에 `mentioned_user_ids UUID[]` + `mention_all BOOLEAN` 추가, `board_comment_mentioned`/`board_mention_all` 알림, 멘션 피커 바텀시트 UI(디자인 옵션 E) 동시 진행. i18n 키(`mentionSearchPlaceholder`, `mentionAll`, `mentionDone` 등) `i18n.ts` board 섹션에 추가 완료. 핵심 기능(글쓰기·피드·상세·반응·댓글·고정·삭제·읽음·공유·알림)이 모두 구현되어 내부 사용 가능 상태. 남은 항목은 선택적 후속(글 수정 폼 = Page 4, `board_comment_replied` 알림, @멘션 구현 중, 북마크·편집 이력 등). **Page 3 (상세):** `/mobile/board/[id]`를 백엔드에 연결. `getBoardPost`(`src/lib/board-queries.ts`) → `BoardPostDetail`(전체 글 + 작성자 + 댓글 등록순 + 반응 5종 집계·isMine + 반응자 얼굴 최대 3 + allowComments; 없음/소프트삭제/타 조직 → `notFound()`). 읽음은 `ensureBoardPostRead`(서비스롤 upsert)를 렌더 중 호출(`ensureAnnouncementRead` 패턴) → 안읽음 뱃지 다음 요청에 감소. 서버 액션(`src/app/mobile/board/[id]/actions.ts`, 모두 게시글 row로 org·권한 검증 후 서비스롤 쓰기 + `revalidatePath`): `markBoardPostRead`, `addBoardComment`(본문 필수·사진 ≤3·작성자 알림), `deleteBoardComment`(소프트삭제·본인/owner·office_admin), `toggleBoardReaction`(허용 이모지 👍❤️😂😮😢 외 서버 거부), `pinBoardPost`/`unpinBoardPost`/`deleteBoardPost`(작성자 또는 owner·office_admin), `updateBoardPost`(작성자 전용; **편집 폼 UI는 Page 4로 분리**, 액션 시트 "글 수정"용 자리표시 라우트 `/mobile/board/[id]/edit` 추가). 공유=`navigator.share()`→클립보드 폴백+토스트, 삭제=중앙 확인 모달(BottomSheet 예외). 새 알림 타입 `board_activity`(마이그레이션 `202606250002_board_notification_type.sql` **적용 완료**) — 댓글 시 글 작성자 1건(본인 제외), `notifyBoardPostAuthor` + types/display/i18n(`boardKind`/`boardCommentTitle`/`boardCommentBody` ko·ja·en). **임시 `src/lib/board-i18n.ts` 삭제** → 전 board 문자열을 `i18n.ts` `board` 섹션(ko·ja·en)으로 통합(함수형 → `{count}` 플레이스홀더). 댓글 본문 필수 결정: `board_comments.content` CHECK가 빈 본문을 거부하므로 사진은 보조 첨부로 처리. 라이브 DB로 정렬·집계·안읽음 검증 후 시드 정리. `npm run lint` + `npm run build` 통과. **다음 단계 (Page 4 — 글 수정 폼):** 승인 대기. **Page 1 (Composer) + Page 2 (Feed) 구현 완료 (2026-06-25).** **Page 2 (피드 목록):** `/mobile/board` 를 백엔드에 연결. 서버 전용 쿼리 모듈 `src/lib/board-queries.ts` (브라우저 클라이언트를 쓰는 `board.ts`와 분리 — `suggestions.ts`↔`suggestions-queries.ts` 패턴): `getBoardFeed` (고정 글 `pinned_at` DESC 우선 → 일반 글 `created_at` DESC, `deleted_at` 제외, 작성자명·역할·댓글 수·반응·안읽음 하이드레이션, **커서 기반 페이지네이션**), `getBoardTags` (태그 distinct 필터 칩), `getBoardUnreadCount` (본인 외 미읽음 글 수). 카테고리 필터는 스키마에 category 컬럼이 없어 `tags @> [값]`으로 매핑(행 뱃지=첫 태그), 필터 전환은 `router.replace(?category=)` 서버 리페치 + `key` remount. "더 보기" 버튼 → 서버 액션 `loadMoreBoardPosts` (`src/app/mobile/board/actions.ts`, 페이지 15). 상대 시간은 `Intl.RelativeTimeFormat` + `useSyncExternalStore` 하이드레이션 가드. 하단 탭/사이드 뱃지(`board`)를 `getMobileNavBadges`에 연결. `BoardListRow` unread aria i18n prop화. 피드 i18n 키는 `board-i18n.ts` ko/ja/en에 추가(loadMore/loadingMore/emptyFiltered*/unreadAria). RLS SELECT(`has_active_membership`) + 명시적 org 스코프로 교차 조직 격리 보장(라이브 DB 정책 13개 확인). `npm run lint` + `npm run build` 통과. **다음 단계 (Page 3 — 상세/반응/댓글):** 승인 대기. **Page 1 (Composer) 구현 완료 (2026-06-25).** 기획 확정(2026-06-25) 후 즉시 Page 1 구현. **마이그레이션 `202606250001_board.sql` 적용 완료**: `board_posts` / `board_post_reads` / `board_comments` / `board_reactions` 4개 테이블, 인덱스, RLS 정책, `board-attachments` 버킷 (private), `request-images` 정책에 `board-posts` / `board-comments` 추가 (part_time_staff 포함). **구현 완료**: `src/lib/board.ts` (uploadBoardImage / uploadBoardAttachment / validateBoardImageList / validateBoardFileList), `src/app/mobile/board/compose/actions.ts` (createBoardPost — 권한 기반 pin 처리, org-scoping, 서비스롤 삽입), `board-compose-client.tsx` (실제 파일 입력, 이미지 압축, 업로드 → 게시 → router.replace). `BoardPinToggle` / `BoardFileAddButton` / `board-pin-toggle.tsx` / `board-file-card.tsx` i18n props 추가. `board` i18n 섹션 (ko/ja/en 22개 키). `request-image-upload.ts` `RequestImageType`에 `board-posts` / `board-comments` 추가. `src/types/database.ts` 4개 테이블 타입 추가. `npm run lint` + `npm run build` 통과. **다음 단계 (Page 2 — Feed):** 승인 대기. 전체 기획: `docs/product/23-board-workflow.md`. DB 타입: `docs/engineering/04-data-model.md`. RLS: `docs/engineering/05-rls-permissions.md`.
5. **Attendance / Clock-In-Out + Payroll** — **Step 14 (notifications + 18:30 reminder) implemented 2026-06-18, expanded 2026-06-24 — final app-scope step**: attendance uses the **shared** notification system (new `attendance_activity` type, migration `202606180001`). Admin alerts (owner/`attendance_payroll_admin` only): **correction_created** (on request submit) + **abnormal_session** (midnight clock-out + stale prior-day open sessions via cron). **2026-06-24 expansion:** workers now also receive **correction_approved** / **correction_rejected** results when an attendance admin reviews their request. Worker **18:30 open-session reminder**: once-per-Tokyo-day **home prompt** (shared drag-dismiss; "근무 중이에요"→`still_working` suppresses, "이미 퇴근했어요"→`left_work` routes to correction, **no auto clock-out**) backed by `attendance_open_session_reminders` (migration `202606180002`) + the self-only `respondOpenSessionReminder` action; scheduled scan `GET /api/attendance/reminders` (CRON_SECRET, mirrors tasks/reminders). i18n ko/ja/en for notification copy. In-app only (Web Push deferred); **no admin dashboard**. **Pending migrations:** `202606180001` + `202606180002` + `202606180003` (bug-fix: `target_month` on correction requests, org-scoped reminder unique constraint, partial index for session-less corrections, finalization order fix). **Step 13 (finalized-only payroll export) 2026-06-18**: `runPayrollExport` + `exportMonthlyPayroll` / `exportUserPayroll` (`src/lib/attendance-export.ts`, `src/app/admin/attendance/actions.ts`, owner/`attendance_payroll_admin` server-gated) — monthly bulk + per-person, **finalized snapshots only** (draft/reopened/superseded never included), each writing an `attendance_export_logs` audit row. Operator Excel **template still pending** → interim structured **CSV (UTF-8 BOM)** mapped to documented snapshot fields. **No export UI** (deferred web dashboard); dev route `/api/dev/attendance/export` (dev+privilege gated) streams CSV for testing. **Step 12 (privileged payroll-totals data layer) 2026-06-18**: `getPayrollTotals(org, ym)` (`src/lib/attendance-payroll-totals.ts`) — finalized labor total (finalized snapshots), expected labor total (Σ relevant hourly workers' current expected pay via `getMonthlyPayView`), unfinalized worker count, site-based totals (by **clock-in site**, first-slice rule). Expected vs finalized kept explicitly separate. **Query-only, no dashboard UI** (totals dashboard is part of the deferred web dashboard); caller-agnostic, gated by `isAttendancePayrollAdmin` (owner/`attendance_payroll_admin`); regular/hourly users never reach org-wide totals. **Step 11 (per-person monthly finalization/reopen/snapshot) 2026-06-18**: privileged backend `finalizeAttendanceMonth` / `reopenAttendanceMonth` (`src/app/admin/attendance/actions.ts`, owner/`attendance_payroll_admin` server-gated). Finalize is **blocked** while unresolved items remain (`getFinalizationEligibility`: review-required / pending corrections / open sessions / already finalized) and only for hourly months; it inserts an `attendance_month_snapshots` row (`finalized`: paid minutes, rate breakdown, 10-yen gross, finalizer, time, supersedes link) computed from the same expected-pay helpers, marking prior rows `superseded` (**history preserved**). **Reopen requires a reason**, flips `finalized`→`reopened` (expected pay resumes), never destroys history. Both audited in `audit_logs`. The worker self pay screen (`/mobile/attendance/pay`) shows the **finalized number + 확정 badge** when finalized, reverting to expected after reopen. **No admin dashboard** (deferred web dashboard). **Step 10 (hourly expected-pay + self pay view) 2026-06-18**: hourly **expected** gross-pay calc (`src/lib/attendance-pay.ts`, self-scoped) + new self monthly pay screen `/mobile/attendance/pay` (new UI in the `.att` language — no 급여 frame existed; user asked for an arbitrary screen to refine later). Effective-date rate resolution (whole-day rate, never retroactive); usable sessions only (completed + resolved; open/review-required/pending-correction/invalid excluded); 1-min paid units, breaks excluded, no premiums; monthly gross rounded to 10 yen; salaried days never pay; excluded-count + rate-segment + daily-breakdown (detail sheet) supported. Recomputes live from current attendance/corrections/rate history (no finalization). **No admin dashboard** (deferred). **Step 9 (employment/rate management) still pending** — a dev route `/api/dev/attendance/seed-pay` seeds rates for testing; pay is ¥0/empty until a rate exists. **Step 8 (manual admin management backend) 2026-06-17**: privileged manual attendance is live in `src/app/admin/attendance/actions.ts` — `createManualAttendanceSession` / `updateAttendanceSessionAdmin` / `invalidateAttendanceSession` (owner/`attendance_payroll_admin` server-gated, **mandatory reason + `attendance_session_audits` audit**). Create marks `manual_created` (+by/reason, methods `manual`), validates active-member target + org sites, guards the one-open-session collision; update edits times/sites/review_state with status coherence; invalidate sets `status='invalid'` (+invalidated_at/by/reason) and **never hard-deletes**. **No admin PC/web dashboard built** (explicit scope rule — deferred until the app is complete); these are the backend it will call, and manual/invalid sessions already reflect in the review-queue layer (수동/무효 markers) + worker self-history without UI changes. Payroll-compatible (manual completed sessions carry clock-in/out). **2026-07-02 update:** the admin web dashboard's queue page (`/admin/attendance/queue`, `attendance-queue-client.tsx`) now wires up the session detail panel's admin actions that were previously disabled stub buttons — "수동 정정" opens an inline clock-in/clock-out time + reason editor calling `updateAttendanceSessionAdmin`; "검토 완료 처리" calls `updateAttendanceSessionAdmin({reviewState:"normal"})`, but relabels to "복구 및 완료 처리" and calls the new `restoreAttendanceSession` action (see decision log) when the session's `status` is already `invalid`; "세션 무효" calls `invalidateAttendanceSession`. All three now use a shared centered `AdminReasonModal` component instead of `window.prompt()`. The queue toolbar's site/issue-type filter chips (previously disabled) are also functional client-side filters over the loaded queue items now. The session detail panel also gained a read-only **"변경 내역" (change history)** section that loads the `attendance_session_audits` trail on demand via the new `loadSessionAuditTrail` server action (owner/`attendance_payroll_admin` gated, localized ko/ja/en server-side) — each entry shows the action (수동 정정/무효/복구/정정 승인 등), actor, timestamp, a human-readable before→after diff, and the reason. This is the first UI to surface the audit rows that were previously written but never viewable. The "전체 세션" (all sessions) tab now **groups rows per employee** into collapsible headers (session count + a compact status breakdown badge: 완료/검토/정정 대기/진행 중/무효), collapsed by default — clicking a header expands that worker's sessions — so one worker's many sessions no longer stretch the page. The review/pending/correction tabs stay flat (short, action-first). The multi-select **bulk action bar** now has two working actions — **무효 처리** (bulk invalidate) and **검토 완료 처리** (bulk mark-reviewed) — each opening a shared `AdminReasonModal` for one reason applied to all selected non-invalid sessions (runs the per-session server action across the selection, reports partial failures). The **메시지** (messaging feature not built) and **일괄 정정** (per-session times can't be bulk-applied — open a session to correct individually) buttons stay intentionally disabled with explanatory tooltips. Header "select all" only selects sessions inside **expanded** groups. The toolbar also has a **name search box** (client-side, case-insensitive) that filters the queue table (and the correction list on the corr tab) by employee name. **Payroll page (`/admin/attendance/payroll`) month navigation** was upgraded from prev/next-only links to a reusable **`AdminMonthPicker`** — center month label opens a popover with year steppers + a 12-month grid (+ "이번 달" jump to the current Tokyo month), so distant months are one click away instead of many; it navigates via `?ym=YYYY-MM` (`AttendanceSubnav` unaffected). The same `AdminMonthPicker` now also replaces the prev/next-only pagers on the **transport** (`/admin/attendance/transport`) and **staff detail** (`/admin/attendance/staff/[userId]`) pages — all three month-navigated admin attendance pages share one picker component. **Month now persists across the attendance subnav (2026-07-02):** the 개요(overview) page gained the same `AdminMonthPicker` + `?ym=` (its review-queue scope + payroll/transport KPI cards reflect the selected month via `getAdminAttendanceOverview(session, localeTag, ym)`), and `AttendanceSubnav` carries the current `ym` as `?ym=` on every tab link — switching between 개요/검토큐/급여/교통비/시급 keeps the chosen month instead of snapping back to the current month. Every attendance page reads `?ym=` and threads it into the subnav (queue/wages aren't month-scoped in their own data but still pass the month through so onward navigation preserves it). **Staff detail day ledger** (`/admin/attendance/staff/[userId]`) is now collapsible (first 6 session rows + a bottom gradient fade, "전체 N건 보기" toggle expands all) and its session query was fixed — it had selected a non-existent `break_total_sec` column on `attendance_sessions` (breaks live in `attendance_breaks`), which errored the query so the ledger showed empty despite recognized hours; breaks are now summed from `attendance_breaks`. The staff transport card's **"장부"** link now deep-links to `/admin/attendance/transport?ym=&user=<userId>`, and the transport page opens that user's detail panel on load (`initialUserId`) instead of just showing the full list. The transport detail panel was also restructured for readability with many items: the separate "증빙·영수증" photo grid was removed and each settlement item now carries its own **inline receipt thumbnail(s)** (click → the shared `ImageLightbox` used across the admin dashboard, i.e. pinch/zoom + left/right carousel across all of the report's receipts; missing-evidence items show a dashed placeholder), and the item list is **collapsible** (first 6 + bottom gradient fade + "전체 N건 보기" toggle) so a 20+-item month no longer produces an endlessly long panel. Approve/reject in this panel also moved from `window.prompt()` to the shared `AdminReasonModal`. **Payroll "이번 달 내보내기" now produces a clean, localized Excel workbook (2026-07-02):** `exportMonthlyPayrollWorkbook(ym)` (`src/app/admin/attendance/actions.ts`) builds a styled, Excel/LibreOffice-openable workbook via `src/lib/attendance-payroll-workbook.ts` (No / 성명 / 고용형태 / 시급 / 인정 시간 / 출근일수 / 예상·확정 세전 급여 / 제외 / 상태 columns + a totals row, navy header, zebra rows). It reflects the LIVE monthly payroll view (all active members, not finalized-only) and is fully localized to the caller's UI language (ko/ja/en headers + new `payExport*` keys). It is a true native **`.xlsx`** built with **`exceljs`** (`^4.4.0`, added 2026-07-02): frozen header row, auto-filter, `¥#,##0` currency + number cell formats, and a SUM totals row (real formulas); the server action returns it as base64 and the client decodes it to a blob for download. `AdminPayrollRow` gained a `workDays` field (Tokyo operating days with paid minutes) for the export; the finalized-only CSV (`runPayrollExport`) stays for the audited per-person/finalized path. **A print-quality PDF export was added alongside the Excel one (2026-07-02):** a second toolbar button "PDF 내보내기" calls `exportMonthlyPayrollReport(ym)` which returns a self-contained, localized print-styled HTML document (`src/lib/attendance-payroll-report.ts`: A4-landscape `@page`, title band + 3 summary cards + navy-header table with zebra/totals, viewer-independent) that the client opens in a new tab and auto-triggers the browser print dialog for "Save as PDF" — the fixed, tax/accounting hand-off format. Excel (editable) and PDF (fixed report) are now both offered. **Step 7 (admin review backend) 2026-06-17**: org-wide correction-review **backend** is live — `src/lib/attendance-review.ts` (review-queue query with filters all/review_required/correction_requested/incomplete/manual/not_finalized + name/date/site, priority-ordered; `isAttendancePayrollAdmin` gate = owner/`attendance_payroll_admin`/platform admin) + `src/app/admin/attendance/actions.ts` (`setCorrectionInReview` / `approveCorrectionRequest` / `rejectCorrectionRequest`, all server-privilege-gated). **Approve authoritatively applies** admin-confirmed final values (default = requester's proposals) to the linked session (review_state→`approved_correction`, open→completed when both ends present) + writes an `attendance_session_audits` (`correction_apply`, before/after) row; **reject requires a comment** and leaves the session unchanged (auditable on the request row). **2026-06-24 follow-up:** approval/rejection now notify the worker in the shared bell feed. Site-master stays owner-only (not broadened). **The review-queue UI is built in the WEB DASHBOARD later** (like site/QR); worker self-view (history chip + session changes + request status) reflects outcomes automatically on next load. **Step 6 (correction/exception requests) 2026-06-17**: the existing `/mobile/attendance/correction` form + `…/status` screens are now functional. `createAttendanceCorrectionRequest` (`src/app/mobile/attendance/actions.ts`, service-role) is **self-only + current/previous Tokyo month only**, supports reason + desired in/out times + desired site + memo + photos (≤5, via the new `attendance-corrections/` storage folder — migration `202606170003`), and **never mutates the session** (admin confirms in Step 7; no auto-apply). Session-linked and session-less **exception** requests both supported (capture failure sheets reach the form). The status screen is data-driven (`getCorrectionRequestView`, self-scoped, all four states ready for Step 7); self-history surfaces the latest per-session correction status as a chip + offers "이 세션 정정 요청". **Pending migration:** `202606170003_attendance_correction_storage.sql`. **Step 5 (self-view history) 2026-06-17**: own attendance **history** screen at `/mobile/attendance/history` — today summary + the user's own session list with a per-session detail bottom sheet (clock-in/out, sites, methods, break rows, review/abnormal markers). Query layer `src/lib/attendance-history.ts` (`getAttendanceHistory`/`getAttendanceTodaySummary`) is **strictly self-scoped** server-side (no client-supplied target user). The 이력 screen is **new UI in the existing `.att` design language** (the handoff had no 이력 frame; user-confirmed); minimal token-based CSS added; 이력 + 급여 shortcut entry rows now appear in **all three home states** (idle / open / break), placed below the primary action buttons (2026-06-23). Same for salaried + hourly; no pay calc. **Step 4 (break tracking) 2026-06-17**: break start/end is live on the home (`startBreak`/`endBreak`, `src/app/mobile/attendance/actions.ts`, service-role) — open session required, one open break at a time, multiple breaks per session (each kept as its own `attendance_breaks` row), and **clock-out blocked while a break is open** (`open_break_blocks_clock_out`; never auto-closed). The home renders 출근 전 / 근무 중 / 휴게 중 from real data with live timers (휴게 중 shows current-break mm:ss, worked = elapsed − total break, running 휴게 합계/횟수); same for salaried + hourly. Break rows are payroll-ready (sum closed durations later) and not logged to `attendance_attempt_logs`. **Step 3 (GPS + QR clock-in/out) 2026-06-17**: the worker UI is now functional. `submitAttendanceScan` (`src/app/mobile/attendance/actions.ts`, service-role) validates the QR token + resolves the site, checks GPS against the site radius (haversine), enforces one-open-session-per-user, creates an `open` session on clock-in / completes it on clock-out (clock-out may be a different site; midnight-crossing → `review_required`), and logs **every attempt** (success + each failure) to `attendance_attempt_logs`. The capture screen does in-app camera QR scan (added the `jsqr` dependency) + Geolocation, mapping results to the existing success / 반경밖 / 위치권한 / QR / 이미근무중 / 근무없음 sheets (reusing the shared drag-dismiss sheet); the home renders the real open session with a live elapsed timer and launches clock-out (`?mode=out`). Full attendance i18n pass completed 2026-06-18 — ~112 new ko/ja/en keys across all 8 screens (capture, home, pay, history, correction form, correction status) with function keys for locale-sensitive sentence order. Final cleanup (2026-06-18): name suffix (`userNameDisplay`), preview fallback site (`previewSite`), and static break-preview ordinal fixed. `GPS + QR`, `GPS+Wi-Fi`, and `Wi-Fi` attendance method labels are intentionally retained as universal technical standards across chips and history/detail surfaces (not locale-specific copy). Breaks, corrections, payroll, dashboards, exports, notifications, and the full midnight sweep remain later steps. **Step 2 (site/QR backend) 2026-06-17**: site master + QR lifecycle **backend** ready — `src/lib/attendance-sites.ts` (create/update/activate site, issue/reissue/revoke QR, list/get/active-QR/history reads) + atomic `issue_attendance_qr` function (migration `202606170002_issue_attendance_qr_fn.sql`, one-active-token-per-site + reissue audit chain). **Build-surface decision (user-confirmed 2026-06-17): the owner-only site/QR admin UI is built in the WEB DASHBOARD later — the app is finished first.** Helpers are caller-agnostic; owner-only enforcement is deferred to those future web-dashboard server actions. For app testing meanwhile, a **dev-only `GET /api/dev/attendance/temp-qr`** (local-dev gated, like seed-login) provisions a temp site + active QR and renders a **scannable QR** (added the `qrcode` dependency). Wi-Fi stays modeled but inactive (`준비중`). **Pending migrations:** `202606170001` + `202606170002`. **Step 1 (schema + permission foundation) 2026-06-17** — migration `202606170001_attendance_payroll.sql` adds all **11 session-first tables** (`attendance_sites`, `attendance_qr_tokens`, `attendance_sessions`, `attendance_breaks`, `attendance_attempt_logs`, `attendance_correction_requests`, `attendance_session_audits`, `employment_type_history`, `hourly_rate_history`, `attendance_month_snapshots`, `attendance_export_logs`) plus the `memberships.attendance_payroll_admin` flag and the `can_manage_attendance_payroll(org)` helper. DB guarantees now enforced: one `open` session per user, one active QR token per site, correction photos ≤ 5, status/method/reason CHECKs, default site radius 100m, Wi-Fi SSIDs modeled (PWA-inactive). **Read-only RLS only** — all writes go through service-role server actions in later steps. TS types (`src/types/database.ts`) + shared `src/lib/attendance.ts` (row aliases, status/method/reason unions, constants) added. The earlier `attendance_events`/`employment_profiles` draft is superseded (data-model `04` updated). The attendance **UI design slice** (Home + Capture + Correction) already exists from 2026-06-17 and is unchanged. **Pending migration to apply:** `202606170001_attendance_payroll.sql`. Remaining: Step 2+ clock-in/out + break + correction actions, history/review queries, then payroll/finalization/dashboard/export/notifications. Earlier planning/design refined on **2026-06-17**: attendance is a **session-based** system with site-bound GPS proof, fixed on-site QR for the first PWA release, correction / exception requests, audit history, per-person monthly finalization, and hourly-worker **gross-pay** calculation only. `GPS + Wi-Fi` remains in the long-term design but is **inactive in current PWA UI** and should appear as `준비중`; current active method is **GPS + QR**. Salaried staff use the module for attendance records only. Hourly pay rules are now defined enough for implementation: 1-minute units, recorded breaks only, no automatic break deduction, no OT/holiday/night premiums, final monthly gross rounded to nearest 10 yen, Tokyo month = `1st` through `last day`. Taxes / deductions and salaried payroll remain outside Foldy. Remaining open delivery items are the final Excel export template and any future non-PWA Wi-Fi activation path. Product `21`, tech-design `11`.

**Cleaning Log (청소 기록표) — implemented 2026-06-15.** A date-grouped cleaning record sheet at `/mobile/cleaning/records` (entered from a "내 청소 기록" link on the cleaning home). Horizontal text rows grouped by date (no horizontal scroll): status dot · start–end time · building·room · cleaning-type chip · duration, with a month header (count + total duration), status filter chips, and month navigation. Reuses `getOrgCleaningSessionsFiltered` + the active-room catalog — **no schema/RLS/migration change** (`cleaning_sessions` RLS already scopes own-vs-manager). Permissions: `staff`/`part_time_staff` see own only; `field_manager`/`cs_staff`/`office_admin`/`owner` (`canViewOthersCleaning`) can view others via a staff filter in the app; admin web `/admin/cleaning` already lists all + CSV/Excel export. Files: `src/app/mobile/cleaning/records/page.tsx`, `src/components/cleaning/cleaning-records-view.tsx`, `canViewOthersCleaning` in `src/config/roles.ts`; i18n `cleaning.records.*` (ko/ja/en). See Product `07` "2026-06-15 Cleaning Log".

**Mobile home redesign (Haru Ops home) — implemented 2026-06-17; attendance hero wired to real state 2026-06-22.** The `/mobile` home screen was fully re-skinned to the "Haru Ops · 홈 (빠른 출근)" / v2 design while preserving **all** existing functionality (greeting, last-updated clock, important announcement, today check-in/out counts, active cleaning task, quick actions, today's activity timeline). New top-of-home elements: a **greeting header** (Tokyo date + name + avatar initial) and a quick attendance hero with GPS+QR / Wi-Fi 준비중 chips that opens `/mobile/attendance`. **As of 2026-06-22, the hero is no longer static**: it reads the current open attendance session and reflects **출근 전 / 근무 중 / 휴게 중** in real time, including the live elapsed timer and the current clock-in site/time summary. The quick-action grid keeps the existing four actions (청소 / 정비 / 분실물 / 주문) — **clock-in is intentionally not duplicated there** since it lives in the hero. **2026-06-17 follow-up:** the 오늘 현황 check-in / check-out count cards are now **tappable** and open a drag-to-dismiss bottom sheet listing that day's reservations (guest · localized building·room · channel) — `getHomeCheckInOutReservations` (`src/lib/home.ts`) + `src/components/mobile/home-checkinout.tsx`; new i18n `mobile.homeCheckInEmpty` / `homeCheckOutEmpty` / `homeGuestUnknown` (ko/ja/en). No schema change (reservations read only). The design's top **3D hero image** (wireframe orb) is **not used** for now but the asset is preserved at `src/assets/home-hero-3d.svg` (not deleted) for future reuse; the previous Lottie hero (`HomeHeroAnimation`) is no longer rendered but kept in the repo. Files: `src/app/mobile/page.tsx` (re-skinned, same server data fetching), scoped styles `src/components/mobile/home-screen.css` (`.hm`-prefixed), new i18n `mobile.homeGreeting` + `mobile.homeClock*` (ko/ja/en). No schema/RLS/migration change. `npm run lint` + `npm run build` pass. See Product `16` → Home (Haru Ops home redesign, 2026-06-17).

**Attendance capture bottom-sheet drag fix — implemented 2026-06-22.** The clock-in/out result sheet in `src/components/attendance/attendance-capture.tsx` now uses the shared `BottomSheet` instead of a hand-rolled drag layer. This aligns it with the canonical mobile sheet contract (body scroll lock + isolated handle drag), fixing the real-device bug where dragging down from the sheet header could scroll the underlying screen instead of moving only the result sheet. No change to attendance business logic or result states; dismissal behavior only. `npm run lint` + `npm run build` pass.

**BottomSheet mobile scroll-lock hardening — implemented 2026-06-22.** The shared `BottomSheet` now applies a stronger real-device scroll lock while open: `body` is fixed in place (preserving the previous scroll position), `html/body` overflow is hidden, document overscroll is disabled, and the drag handle touch events call `preventDefault()` in addition to `stopPropagation()`. This fixes the remaining iPhone/real-device issue where dragging a sheet handle could still move the background page even though the sheet itself was draggable. Shared component only; no product-flow change. `npm run lint` + `npm run build` pass.

**Mobile shell iOS/PWA seam hardening — implemented 2026-06-23.** The full-screen side menu now keeps the shared top and bottom chrome locked hidden until the close transition completes, preventing the header/tab bar from flashing under the sliding panel for a few frames. The sidebar transition was shortened to 360ms, the top background blend now uses `calc(env(safe-area-inset-top) + 64px)` instead of a fixed 96px guess, and the old visually-hidden sidebar scrim layer was removed to avoid extra iOS compositing / status-bar sampling. Shared bottom-sheet drag distance updates are now `requestAnimationFrame`-coalesced so heavy sheets do not re-render at raw pointer-event frequency. Docs reconciled in Product `16`, Workflow `04`, and the mobile-shell iOS reviewer checklist.

**Bottom sheet unification — implemented 2026-06-17.** Introduced one canonical **`BottomSheet`** component (`src/components/shell/bottom-sheet.tsx`) encapsulating the whole sheet shell (portal to `<body>`, slate `bg-slate-950/45` scrim that fades transparent on drag, `bg-surface` `rounded-t-[24px]` `max-w-[460px]` surface, 38px `bg-slate-200` handle, drag-to-dismiss via `useSheetDragDismiss` + scrim-tap + Esc, body-scroll lock, no X). Mount-driven with a render-prop (`{ close, dragHandleProps }`) / `useBottomSheetClose` for programmatic close and `useBottomSheetDragHandle` for extra drag zones. Migrated onto it: home check-in/out, report sheet, share picker, cleaning record detail + filter picker, project create, project members. The remaining bottom sheets were **normalized to the canonical values** (slate scrim + 24px radius + slate-200 handle): the 6 suggestions sheets (via `suggestions.css`), context picker, bottom-bar editor (`mobile-shell`), Tasks day/long-press sheets, projects-board create, project members, cleaning record detail, and the calendar reservation sheet — several previously used a warm `rgba(20,16,10,0.5)` / `rgba(13,24,23,0.46)` scrim. Intentional exceptions: the Liquid-Glass order "처리" sheet (`order-action-bar`), the photo lightbox, fixed action bars, and small dropdown menus. Standard is now mandated in CLAUDE.md (mobile shell contract) + Product `16` ("Bottom Sheet — Canonical Visual Standard"). **Full sweep (2026-06-17):** the former center-aligned confirm / delete / action / picker dialogs were ALL converted to bottom sheets too (so every bottom-anchored popup slides up + dims-on-drag like the home sheet) — maintenance/lost-found/order confirms, generic + task + project + filter delete confirms, announcement popup/delete/read-status, linen success + detail-delete, cleaning completion/cancel/targets/linked-confirm, the date-range + order-delivery calendars, and the requests filter sheet. A final grep verified zero bottom overlays lack the drag effect. `npm run lint` + `npm run build` pass.

**Reservation data-loss logic fixes — implemented 2026-06-18.** Compared our reservation→room mapping against the in-house reference system (which never loses data) and fixed the code paths that could silently drop bookings from the calendar / home check-in-out sheet. (1) **null minStay rooms stay visible**: `classifyBeds24Room(null)` now → **active** (was inactive) and `getActiveRoomCatalog` includes null-minStay beds24 rooms + counts any room row as classified — webhook-synced rooms (which never carry minimumStay) are no longer hidden until a separate inventory sync runs; only an explicit `>= 50` excludes. (2) **No-drop + fallback**: the calendar (`src/app/mobile/calendar/page.tsx`) and home sheet (`src/lib/home.ts`) no longer discard reservations whose room is not in the active catalog — they fall back to the normalized room label, and the calendar **adds orphan rooms to the room axis** so the bar renders. (3) **Fetch completeness verified (no change)**: reconcile/backfill + all surface queries filter by **stay dates** (`arrivalTo`/`departureFrom`, check-in/out overlap), so a booking made any time ago that checks in this/next month is captured; only the 2-month display window constrains stay dates, never the booking date. Files: `room-sync.ts`, `rooms.ts`, `home.ts`, `calendar/page.tsx`; docs `15-reservation-calendar` (2026-06-18 sections), `01-beds24-integration`, `06-property-room-model`. `npm run lint` (0 errors) + `npm run build` pass. **Infra still pending (separate task): live Beds24 webhook delivery — `beds24_webhook_events` shows 0 webhook events; reconcile last ran 2026-06-10, so data is currently frozen regardless of these logic fixes.**

**출근자 명단(Attendance Roster) — 구현 완료 (2026-06-24).** 관리자 전용 실시간 출근자 현황 화면 `/mobile/attendance/roster` 이 추가되었다. 접근 권한: `cleaningRecordViewerRoles` (owner, office_admin, cs_staff, field_manager); 권한 없는 역할은 `/mobile/attendance`로 리다이렉트. 진입 경로: `attendance-home.tsx` 홈 바로가기 목록 하단(시급 급여 아래) 권한 보유 역할에게만 표시. 화면 구성: 주간 스트립(출근 기록 있는 날 하단 점, 미래 비활성), 날짜 메타 + "오늘" 태그, 캘린더 BottomSheet, 요약 카운트(근무 중/퇴근 완료/검토 필요/무효), 직원 카드 리스트(출근 시각 순), 빈 상태. URL: `/mobile/attendance/roster?date=YYYY-MM-DD` (date 없으면 Tokyo 오늘; 미래 + 90일 이전 clamp). 데이터 소스: `attendance_sessions` JOIN `profiles` JOIN `memberships` JOIN `attendance_sites` JOIN `attendance_breaks` (서버 컴포넌트 실시간 로드). 상태 정의: `working` (green) / `on_break` (amber) / `done` (slate) / `needs_review` (orange) / `void` (red). **전화 버튼 신규 추가:** `working` 또는 `on_break` 상태이며 `profiles.phone_number` 가 존재하는 직원 카드에만 `<a href="tel:">` 버튼 표시 — 퇴근 완료/무효/검토 필요 상태에서는 숨김. Docs: Product `24` (출근자 명단 + 전화 기능 섹션).

**관리자 출근자 명단 — 구현 완료 (2026-07-02).** `/admin/attendance/roster`가 추가되어 관리자 콘솔에서도
모바일 출근자 명단과 같은 `getAttendanceRoster` 서버 헬퍼를 사용한다. 첨부 desktop handoff의 날짜
툴바, 캘린더 팝오버, 요약 카운트, 상태별 그룹 테이블, 빈 상태를 콘솔 디자인 토큰으로 포팅했으며,
오늘 조회 중에는 10초 간격 조용한 재조회로 모바일 출퇴근/휴게 변화가 자동 반영된다. URL은
`?date=YYYY-MM-DD`, Tokyo 오늘 기준 미래/90일 이전 clamp는 모바일과 동일하다. 근태 subnav에는
`출근자 명단` 탭이 추가되었고, 월 단위 탭들은 공통 월 선택기를 유지하는 반면 명단은 근태 subnav
우측의 상단 일자 선택기 하나로 조회한다. 명단 본문 내부의 중복 캘린더는 두지 않는다.
상단 갱신 시각 표시는 데이터 재조회 주기와 분리되어 1초 단위로 움직이며, 숫자는 tabular width로
고정해 초가 바뀌어도 칩 외곽선이 흔들리지 않게 한다. 상태칩의 점은 모바일 출근자 명단처럼 작은
pulse 점으로 표시한다.
열린 휴게가 있는 행은 휴게 컬럼에 상태명 대신 `휴게 N분` 경과 시간을 표시하고, 오른쪽 상태 컬럼의
`휴게 중` 칩으로 현재 상태를 따로 보여준다.
PC 관리자 명단에서는 전화 컬럼과 `tel:` 버튼을 제거했고, 전화 연결은 모바일 출근자 명단에서만
제공한다.
직원 월별 상세의 `급여 검토로 돌아가기` 링크는 상단 subnav와 붙지 않도록 전용 상단 여백을 두어,
사용자 헤더 카드와 같은 상세 콘텐츠 흐름으로 읽히게 조정했다.
근태 subnav 바는 풀폭 하단선 띠 대신 둥근 toolbar surface로 조정했다. 연한 hairline border,
얕은 shadow, pill형 활성 탭을 사용해 급여/출근자 명단 같은 하위 탭 전환이 더 정돈된 콘솔
컨트롤로 보이게 한다.
검토 큐의 내보내기 버튼은 제거했다. 검토 큐는 미확정 작업함이므로 export 목적이 불명확하고,
내보내기는 급여/교통비처럼 정산·확정 자료가 필요한 화면에만 유지한다.
시급 관리의 상단 `시급 대장 내보내기` 버튼도 제거했다. 시급 관리는 설정/이력 확인 화면으로 두고,
실제 정산 export는 급여 검토와 교통비 검토 화면에만 둔다.

**Cleaning start-time timezone fix — implemented 2026-06-25.** The cleaning mobile main page (`/mobile/cleaning`) and admin cleaning list (`/admin/cleaning`) now format `started_at` explicitly in **Asia/Tokyo**. This fixes the QA issue where the cleaning start time could look shifted on environments that defaulted to UTC even though the stored `cleaning_sessions.started_at` instant itself was correct. No schema/RLS change. Files: `src/app/mobile/cleaning/page.tsx`, `src/app/admin/cleaning/page.tsx`, Product `07`. Verification pending below.

**Attendance pay-amount privacy toggle — default hidden + localStorage persistence (2026-06-23).** The eye-icon toggle on the attendance home's 시급 급여 shortcut row and on the `/mobile/attendance/pay` pay card now **defaults to hidden (가려진 상태)** and **persists the user's last choice** via `localStorage` key `stayops:attendance:pay-amount-visible` (`"1"` = shown, `"0"` = hidden). Both screens share the same key so toggling on one screen is reflected when entering the other. SSR safe: first render is always hidden (server and first-client paint match); a `useEffect` reads the stored value and updates state client-side only, avoiding hydration mismatches. Cross-tab sync via `window` `storage` event. `localStorage` access is wrapped in `try/catch` for Safari private-mode safety. New shared hook: `src/lib/use-persistent-toggle.ts`. No i18n change, no visual design change. `npm run lint` + `npm run build` pass. Docs: Product `24` (Amount privacy toggle section).

Doc reconciliation status (2026-06-10): linen feature planning now reflects the refined mobile-first return-ledger direction across product/planning/engineering docs, including `02-feature-map`, `19-linen-defect-workflow`, `08-linen-defect-technical-design`, `04-data-model`, `05-rls-permissions`, `06-implementation-plan`, and `16-mobile-navigation`. Next recommended step is design, not coding.

## Completed

### Planning and Documentation

- Project brief exists.
- Decision log exists.
- Project workflow exists.
- MVP priority document exists.
- Product module documents exist.
- Engineering architecture and implementation plan exist.
- AI collaboration rules exist.

### Design Foundation

- v1 design direction is effectively complete.
- Core Stitch screen list and handoff documents exist.
- Liquid Glass readability direction is confirmed.
- Brand wordmark renders as `Foldy` in a serif italic typeface (Noto Serif, weight 600) via the shared `.wordmark` class, applied consistently across the mobile shell header/side menu, admin shell, dev entry, and login/onboarding headers. The mobile top chrome is flat/borderless (no capsule outline, ring, glass, or shadow): a `justify-between` row with a 20px `#1c2b2a` wordmark centered between two 38px `#eef1f2` circular buttons (icon `#3a4a49`) — 3-line menu SVG (shorter middle line) left, person SVG right (2026-06-08).
- Mobile bottom navigation switched to a **center-action ("추가") FAB** design (`.tabbar` in `src/app/globals.css`): four tabs (Home, Calendar / Requests, Announcements) split 2 / 2 around a raised teal `#0e7c72` 50px FAB. **Cleaning moved out of the bottom bar into the side menu (hamburger).** The four side tabs are **per-user customizable** (all 4 slots): the FAB ("편집", pencil icon) opens a bottom-bar editor sheet (`createOpen` state) — a 2-column colour-category tile grid of the selectable feature pool (`customizableBottomNavItems`) where the user toggles up to 4 tabs (counter `n/4`, "full" hint, ≥1 required, unified `oklch` palette, hidden-scrollbar scroll on overflow). Selection persists to `profiles.bottom_nav_tabs` via the `updateBottomNavTabs` server action when the sheet closes; the bar renders `resolveBottomNavItems(session.user.bottomNavTabs)`. Requires migration `supabase/migrations/202606080001_profile_bottom_nav.sql` (2026-06-08).
- Mobile Requests list (`requests-filter-view.tsx`) redesigned: filter row is now `[필터 버튼] · [내 요청 토글] · [총 N건 카운트]`. The "내 요청" scope is a dedicated `role="switch"` toggle (removed from the filter sheet); the top count ("총 N건") tallies only active/open-status records for the current tab + scope (drops as work is completed); and visible records are grouped into Today / Yesterday / Earlier by Tokyo operating date. New i18n: `mobile.groupToday/groupYesterday/groupEarlier/requestOpenCount` (2026-06-08).
- **Order delivery calendar — implemented (2026-06-15).** A delivery calendar for 비품주문 (order requests) is live in the mobile Requests area, opened from a **calendar icon shown only on the 비품주문 (order) tab** (next to the scope toggle; **not** on 수리요청/분실물 tabs), as a **large popup month calendar** (`src/components/requests/order-delivery-calendar.tsx`) derived from `order_requests.delivery_date` (auto-shown when an admin sets it, auto-updated on edit; respects 전체/내 요청 scope; **no schema change**). The scope toggle label is tab-dependent (분실물 "내 등록" / 수리·비품주문 "내 요청", `filterScopeMineRequest`). Delivery date is editable from the order detail by office roles via a new "배송일 수정" action (`updateOrderDeliveryDate` server action; status stays `ordered`), which **notifies the requester** of the change (`createOrderDeliveryUpdatedNotification` — reuses the `order_processed` notification type with a `kind: "delivery_updated"` payload, **no enum migration**; self-suppressed when editor = requester). Deliberately **not** added to the reservation calendar (room-axis mismatch). **Admin web** delivery calendar is **deferred until the mobile app is complete** (the web edit path already works via the shared action bar). New i18n `mobile.deliveryCalendar.*`, `mobile.notifications.orderDeliveryUpdated*`, + order-detail edit labels (ko/ja/en). `npm run lint` + `npm run build` pass. Spec: Product `10` → "Delivery Calendar (Implemented — 2026-06-15)", `14`, `16`, `15`.

### App Foundation

- Next.js App Router project is scaffolded.
- TypeScript is configured.
- Tailwind CSS v4 is configured.
- Base UI components exist:
  - `Button`
  - `Card`
  - `Badge`
  - `Input`
  - `Separator`
- PWA manifest exists.
  - **Admin console is a separate installable PWA (2026-07-03).** `/admin/*` advertises
    `public/manifest-admin.webmanifest` (id/scope/start_url `/admin`, unlocked orientation) via
    `src/app/admin/layout.tsx`; mobile keeps the root `public/manifest.webmanifest`. Icons reuse
    the existing `/icons/*` set for now. See `docs/product/05-admin-web-ia.md` → "Installable
    Admin PWA" and the 2026-07-03 decision-log entry.
- Admin shell exists.
- Mobile shell exists.
- Development entry page exists.

### i18n Foundation

- Supported languages are confirmed:
  - Korean: `ko`
  - Japanese: `ja`
  - English: `en`
- `src/lib/i18n.ts` contains the initial localization dictionary.
- Korean is the default fallback locale.
- Authenticated UI reads `profiles.preferred_language`.
- Current visible shell/login/onboarding/navigation/role strings are dictionary-backed.

### Supabase Foundation

- Supabase project exists:
  - Project name: Foldy
  - Region: Tokyo
  - Project ref: `sspdgzkytkpmquqsfaup`
- `.env.local` exists locally.
- Supabase anon and service role keys are configured locally.
- Supabase client helpers exist:
  - `src/lib/supabase/browser.ts`
  - `src/lib/supabase/server.ts`
  - `src/lib/supabase/service.ts`
- Initial database migration has been applied remotely.
- API grant migration has been applied remotely.
- Announcement migration has been applied remotely.
- Core foundation tables exist:
  - `organizations`
  - `profiles`
  - `memberships`
  - `invite_codes`
- `platform_admins`
- `audit_logs`
- Announcement table exists:
  - `announcements`

### Auth and Onboarding

- **Email magic-link (`signInWithEmail`) removed from `src/app/auth/actions.ts` (2026-06-18 backend pass).** Replaced by `signInWithEmailPassword` (email+password login), `signUpWithEmail` (signup with verification), `requestPasswordReset` (reset email), and `updatePassword` (new password after reset link). Password policy enforced server-side: min 8 chars, letter + number required. Duplicate-account detection: if `signUp` returns an empty `identities` array (email already registered), the user is redirected to login instead of creating a duplicate account. Error codes are normalized (`invalid_credentials`, `email_already_exists`, `weak_password`, `email_not_confirmed`, `password_mismatch`, `same_password`, etc.) and mapped to localized strings in i18n.
- **Language cookie persistence added (2026-06-18).** `setLocaleCookie(locale)` server action sets `stayops_locale` cookie (90-day, path `/`, not HttpOnly so future client reads are possible). `LanguageSheet` calls this before navigating to `?lang=…` so the selection survives redirects through the full auth/onboarding flow. `LoginPage` reads the cookie as fallback when no `?lang=` param is present.
- **`EmailLoginForm` wired to `signInWithEmailPassword` (2026-06-18).** The form now submits to the real server action (hidden `next`/`lang` inputs, `useFormStatus` spinner on submit). The old `onSubmit preventDefault` stub is removed.
- **`/auth/login` entry-screen redesign — design pass started 2026-06-18 (from the "Auth Entry & Sign-in" handoff).** The login page now renders the new mobile **auth entry** screen: empty brand logo slot (a real logo is dropped in later — this is a deliberate reserved space), serif-italic `Foldy` wordmark, product subtitle, a `직원 전용 · 보안 로그인` trust chip, then **two equal CTAs** — `Google로 계속하기` (wired to `signInWithGoogle`) and `이메일로 계속하기` — over an `또는` divider, an `이메일로 가입` link, the team-invite-code note, and `이용약관 · 개인정보 · 도움말` legal links. Colors reuse the existing ivory/navy design tokens (the handoff was built on them, so it matches 1:1). **2026-06-23 rollout cleanup:** the dev/test-login block was removed; QA now uses real Google/email accounts plus invite-code onboarding only. New i18n group `auth.entry.*` (ko/ja/en) + `auth.productSubtitle` (en) updated.
- **Language-select bottom sheet — implemented 2026-06-18 (2nd design page).** The right-aligned language **pill** now opens a real **language picker bottom sheet** (`src/app/auth/login/language-sheet.tsx`, a client component) built on the **canonical `BottomSheet`** (`src/components/shell/bottom-sheet.tsx`) — drag-to-dismiss, scrim tap, Esc, body-scroll-lock, portal to `<body>`. It lists 한국어 / 日本語 / English (native name + romanization + flag glyph), highlights the active locale (primary-soft row + check), and selecting one navigates to `/auth/login?lang=…` (preserving `next` + `view`). **User-requested modification honored:** the scrim darkens the **whole screen including the top bar / language pill** — satisfied for free because the canonical sheet's scrim is a full-viewport `fixed inset-0 bg-slate-950/45` (the handoff mockup only dimmed the body area). The bilingual sheet title `언어 선택 · Language` and the native language names are intentional language-agnostic constants. `npm run lint` + `npm run build` pass.
- **Google in-place loading state — implemented 2026-06-18 (3rd design page, "Google 진행 중").** The Google CTA is now a client submit button (`src/app/auth/login/google-button.tsx`) inside the `signInWithGoogle` form. On submit the page does **not** navigate: `useFormStatus().pending` flips, the label goes `text-transparent` + `pointer-events-none`, and a navy (`border-primary`) `animate-spin` ring spins in place while the colored Google glyph stays — exactly the handoff busy frame. The email CTA is unaffected (it's a `Link`). `npm run lint` + `npm run build` pass.
- **Navigation pattern decision (2026-06-18): no back buttons — swipe-back everywhere.** The product adopts **edge-swipe / OS back** as the single shared back-navigation pattern; individual screens do **not** render their own back-chevron or `돌아가기` link. (Applied first to the email auth screen below; to be honored on every new screen.)
- **Email login screen — implemented 2026-06-18 (4th design page, "이메일 로그인").** `/auth/login?view=email` now renders the email login frame: **no back buttons** (per the swipe-back decision above — returns to entry via OS/edge-swipe back), `다시 오신 것을 환영합니다` title + subtitle, a `로그인 / 가입` segmented control (login active; 가입 → `?view=email&mode=signup`, the next page), the email + password fields, and an `또는` divider over a compact Google CTA. The fields live in a client component (`src/app/auth/login/email-login-form.tsx`) with the **password show/hide eye toggle** + focus rings; the `잊으셨나요?` link points at the reset frame (`?mode=reset`, later). `GoogleSubmitButton` gained a `compact` (52px) variant. New i18n group `auth.email.*` (ko/ja/en). **Backend wired (2026-06-18):** `EmailLoginForm` now submits to `signInWithEmailPassword`; `next`/`lang` are passed as hidden fields; spinner shown on submit. `npm run lint` + `npm run build` pass.
- **Email signup screen — implemented 2026-06-18 (5th design page, "이메일 가입").** `/auth/login?view=email&mode=signup` now renders the email signup frame: same header (no back button), two-line `업무 계정\n만들기` title + subtitle, the `로그인 / 가입` segmented control (가입 active; 로그인 → `?view=email`), and a client form (`src/app/auth/login/email-signup-form.tsx`) submitting to `signUpWithEmail`. The form has **real-time email validation** (idle / good = green border + check icon / bad = red border), a **4-segment password strength meter** (amber → green by length + letter/number mix), the password show/hide eye toggle, the `passwordPolicy` hint, a `계속하기` CTA that stays dimmed (opacity 42%, no shadow) until a valid email + a password are entered, and the terms/privacy consent line. New i18n keys `auth.email.signupTitle/termsConMid/termsConPost` + reworded `signupSubtitle/signupCta` (ko/ja/en). `npm run lint` passes; `npm run build` is currently blocked by an **unrelated** type error in the concurrently-developed `src/lib/auth-invite.ts` (the `invite_codes` table isn't in the generated `database.ts` types yet — backend invite work, not this design pass).
- **Email login/signup title line-break fix + CJK body font (2026-06-18).** Per design feedback the email `welcomeTitle` (and `signupTitle`) now break into two lines via `\n` + `whitespace-pre-line`, matching the handoff. Root-caused a Korean weight mismatch: Geist (Latin-only) was loaded for the body, so Hangul/Kana fell back to a system font with no true 900/black weight. **Fix:** added `Noto_Sans_KR` and `Noto_Sans_JP` (weights 400/500/700/800/900, `preload:false`) via `next/font` in `src/app/layout.tsx`, and extended the `body` font stack in `globals.css` to `Geist → Noto Sans KR → Noto Sans JP`, with a `:lang(ja)` override preferring Noto JP so kanji use JP (not KR) glyph variants. **App-wide change** (user-approved): all Korean/Japanese text now renders in Noto Sans with the design's intended weight.
- **Password reset screen — implemented 2026-06-18 (6th design page, "비밀번호 재설정").** `/auth/login?view=email&mode=reset` (the email login screen's `잊으셨나요?` link target) now renders the reset frame: same header (no back button), two-line `비밀번호\n재설정` title + `가입한 이메일로 재설정 링크를 보내드립니다.` subtitle, then a single email field with a privacy-safe hint (`이 주소로 가입된 계정이 있으면 메일을 보냅니다.` — deliberately does **not** confirm whether the account exists) and the `재설정 링크 보내기` CTA. Fields live in a client component (`src/app/auth/login/email-reset-form.tsx`) submitting to `requestPasswordReset` with hidden `next`/`lang` + a `useFormStatus` spinner. New i18n keys `auth.email.resetHint` + two-line `resetTitle` + reworded `resetSubtitle` (ko/ja/en). **Note:** `requestPasswordReset` currently redirects to `?view=reset` on error/sent, whereas the design link uses `?view=email&mode=reset`; align these when wiring the backend (and when the "재설정 메일 전송됨" sent-confirmation screen, the next design page, is built). `npm run lint` passes; `npm run build` remains blocked only by the unrelated `src/lib/auth-invite.ts` type error noted above.
- **Password-reset sent-confirmation screen — implemented 2026-06-18 (7th design page, "재설정 메일 전송됨").** Reached at `/auth/login?view=email&mode=reset&sent=…` (the reset form's `requestPasswordReset` redirects here on success; for the design pass any `sent` value renders it). Centered confirmation card: 72px primary-soft rounded mail icon, `재설정 안내` eyebrow, `메일을 확인하세요` title, the reset-sent body, and — when a `?email=` param is present — a muted email chip echoing the address (omitted otherwise since the design pass has no real value yet; the backend can append `&email=` later). Bottom: a navy `로그인으로 돌아가기` CTA (→ `?view=email`) and a `메일이 오지 않나요? 다시 보내기 · 도움말` footer (resend → the reset form, help → placeholder). `MailIcon` in `src/app/auth/login/page.tsx` gained `large`(34px)/`small`(15px) size variants. New i18n keys `auth.email.resetSentEyebrow/resetSentBackToLogin/resetSentNoMail/resetSentResend/resetSentHelp` + handoff-aligned `resetSentTitle`/`resetSentBody` (ko/ja/en). `npm run lint` passes; `npm run build` remains blocked only by the unrelated `src/lib/auth-invite.ts` type error.
- **Post-auth gating — "온보딩 계속하기" screen — implemented 2026-06-18 (Band 3, 8th design page, "continueOnboarding").** **Design-first preview** rendered at `/auth/login?view=onboarding` (user-approved placement: built as a `/auth/login` design preview for now rather than touching the live `/onboarding` page; to be moved onto the real post-auth gating flow when the backend is wired). In production an authenticated-but-not-ready user is already redirected to `/onboarding` before reaching this branch, so it only renders in the design pass. Layout: 72px primary-soft user icon, `한 단계 남았어요` eyebrow, two-line `프로필을 완성하면\n시작할 수 있어요` title, subtitle, then a **3-step progress card** — (1) `계정 인증` done (green check circle + trailing check; sub = `?email=` if present, else `인증 완료`), (2) `기본 정보` current (navy "2" circle + chevron, `이름 · 생년월일 · 전화 · 언어`), (3) `팀 초대코드` upcoming (muted "3" circle, faint title) — an `이어서 진행하기` CTA, and a `나중에 할게요 · 로그아웃` footer. New i18n group `auth.gating.*` (ko/ja/en). Added `UserIcon`/`CheckIcon`/`ChevronRightIcon` to `src/app/auth/login/page.tsx`. Also fixed a duplicate `auth.email.resetSentTitle` key in the `ja` dictionary (left over from the reset-sent edit). `npm run lint`, `npx tsc --noEmit`, and `npm run build` all pass (the earlier `auth-invite.ts` build blocker is resolved now that the backend filled in the `invite_codes` types in `database.ts`).
- **Post-auth gating — "조직·역할 미리보기" screen — implemented 2026-06-18 (Band 3, 9th design page, "invitePreview").** **Design-first preview** at `/auth/login?view=invite` (same approved placement rationale as the onboarding gate). Layout: `팀 참여` title + subtitle, a read-only **confirmed invite-code field** (green border + check, mono font), an **org/role card** — navy gradient header with org logo badge, org name + meta, a `확인됨` verified chip (shield), over a `bg-surface` body showing the `참여 역할` (role name + English role chip) and a `유효기간 · 참여 현황` row (mono usage count) — an **info "최종 확인" banner**, and the `이 팀으로 참여하기` CTA. The org name / role / validity / usage values are clearly-marked **demo placeholders** (a `demo` object in the branch) that the real invite-code lookup replaces when wired; all UI chrome goes through the new `auth.gating.invite*`/`org*`/`role*`/`terms*`/`confirm*` keys (ko/ja/en), with `confirmBody` using a `{role}` token. Added `InfoIcon` to `src/app/auth/login/page.tsx`. This completes Band 3. `npm run lint`, `npx tsc --noEmit`, and `npm run build` all pass.
- **Blocked / suspended states — implemented 2026-06-18 (Band 4, 3 screens: "멤버십 정지 / 팀 접근 해제 / 계정 비활성").** **Design-first preview** at `/auth/login?view=blocked&state=suspended|removed|disabled` (a single branch keyed by a `configs` map). Shared centered `scard` layout — 72px tinted rounded icon, eyebrow, two-line title (where the handoff wrapped), body, optional email chip — over two stacked CTAs (navy primary + ghost-outline secondary). Per-state config: **suspended** (amber lock icon, `관리자에게 문의` + `로그아웃`, shows email), **removed** (neutral user-x icon, `다른 코드로 참여` + `로그아웃`, no email), **disabled** (red power icon, `지원팀에 문의` + `다른 계정으로 로그인`, shows email). The email falls back to a demo placeholder when no `?email=` is supplied. New i18n group `auth.blocked.*` (ko/ja/en); added `LockIcon`/`UserXIcon`/`PowerIcon` to `src/app/auth/login/page.tsx`. This completes Band 4. `npm run lint`, `npx tsc --noEmit`, and `npm run build` all pass.
- **Error states — implemented 2026-06-18 (Band 5, 6 screens). This completes the full "Auth Entry & Sign-in" handoff.** **Design-first preview** at `/auth/login?view=error&mode=wrong_pw|email_exists|collision|rate_limit|network|google` (single branch, a local `shell()` helper wrapping the common header + section). A reusable `Banner` component (`danger`/`warn`/`info` variants, pulled into module scope) backs the inline alerts. The six frames: (1) **wrong_pw** — login title, danger banner with an inline `비밀번호 재설정` link, red-bordered password field + `5회 중 2회 시도했습니다` field error; (2) **email_exists** — signup title, info banner with a `로그인` link, login/signup segment, red-bordered email field + `이미 사용 중인 이메일입니다` error, dimmed `계속하기`; (3) **collision** — centered card, primary link icon, two-line title, email chip, navy `Google 계정 연결` (with Google glyph) + ghost `비밀번호로 로그인`; (4) **rate_limit** — login title, warn banner with a mono countdown chip (`04:32 후 재시도 가능`), disabled fields, dimmed CTA, `급하신가요? 비밀번호 재설정 · 도움말` footer; (5) **network** — centered card, neutral wifi icon, two-line title, `다시 시도` CTA with arrow; (6) **google** — entry hero + danger banner over the Google/email CTAs (reuses the wired `signInWithGoogle` form). The password show/hide toggle is intentionally **non-interactive** in this preview (these are static error-state mocks). New i18n group `auth.errs.*` (ko/ja/en); added `WarnIcon`/`ClockIcon`/`WifiIcon`/`LinkIcon`/`ArrowRightIcon`/`GoogleGlyph` + the `Banner` helper to `src/app/auth/login/page.tsx`. `npm run lint`, `npx tsc --noEmit`, and `npm run build` all pass.
- **Onboarding redesign — Profile Setup wizard, screen 1/12 (intro) — started 2026-06-19 (from the "Profile Setup (Onboarding)" handoff in "Haru Ops (2)").** The single-page glass onboarding form is being replaced screen-by-screen with a **multi-step wizard** (one question per screen, progress bar, sticky footer CTA, wheel date picker, segmented invite-code boxes, review + success). First screen implemented: the **intro** (`src/app/onboarding/onboarding-wizard.tsx`, a client component) — ivory full-screen shell, empty logo slot (brand logo added later, consistent with the auth screens), two-line `시작하기 전에\n프로필을 설정할게요` title + subtitle, a 3-row checklist card (기본 정보 / 사용 언어 / 팀 초대코드 with icons), and a sticky `프로필 설정 시작 →` CTA. **Transitional:** the `/onboarding` `needs_profile` branch now renders the wizard; pressing the CTA reveals the existing `ProfileForm` (unchanged) so the flow stays fully functional (name/birth-date/phone/language/invite still submit via `completeProfile`) while the remaining 11 screens are redesigned one at a time. New i18n group `onboarding.intro.*` (ko/ja/en). Also fixed two build blockers from concurrent backend work: a missing `signOut` import in `src/app/auth/login/page.tsx` (blocked-screen logout button) and an unreachable `suspended` branch in the onboarding `currentStepTitle`. `npm run lint` + `npm run build` pass.
- **Onboarding redesign — screen 2/12 (name step) — 2026-06-19.** The wizard (`src/app/onboarding/onboarding-wizard.tsx`) is now a step state machine: `0 intro → 1 name → 2+ (existing ProfileForm bridge)`. **Step 1 (name):** progress header `1 / 5` (navy bar at 20 %, no back chevron), `기본 정보` eyebrow, two-line `이름을\n알려주세요` title + subtitle, a name field with **real-time validation** (green border + check when non-empty), a trilingual example hint, and a sticky `계속 →` CTA that's dimmed until valid. **Back navigation** uses `history.pushState`/`popstate` so OS / edge-swipe back moves to the previous step with no in-screen button (matches the swipe-back decision). The entered name is **carried forward** into the bridged `ProfileForm` via a new optional `defaultName` prop, so onboarding still completes end-to-end. New i18n group `onboarding.steps.*` (ko/ja/en) — all wizard copy is i18n-driven (no hardcoded strings; the name hint is intentionally a trilingual example, still per-locale). `npm run lint` + `npm run build` pass.
- **Onboarding redesign — screen 3/12 (date of birth + wheel picker) — 2026-06-19.** Wizard steps now `0 intro → 1 name → 2 dob → 3+ (ProfileForm bridge)`. **Step 2 (dob):** progress `2 / 5`, `기본 정보` eyebrow, two-line `생년월일을\n입력하세요` title + privacy subtitle, a 년/월/일 segmented display (year cell wider; `YYYY`/`MM`/`DD` placeholders when unset) that opens an **iOS-style wheel-picker bottom sheet** — year (1940…current) / month / day scroll-snap wheels with a centered primary-soft selection band, top/bottom fade mask, automatic day clamping when the month/year range shrinks, and a `확인` confirm button. The sheet uses the **canonical `BottomSheet`** (per the bottom-sheet contract — slate scrim, 38px handle, drag/scrim-tap/Esc close, body portal). The picked date is committed as `YYYY-MM-DD` and **carried forward** into the bridged `ProfileForm` via a new optional `defaultBirthDate` prop, so onboarding still completes end-to-end. New i18n keys `onboarding.steps.dob*` (ko/ja/en) — all copy i18n-driven (the YYYY/MM/DD placeholders are format tokens, still per-locale keys). `npm run lint` + `npm run build` pass; wheel data + confirm→cell→CTA-enable flow verified in the running app.
- **Onboarding redesign — screen 4/12 (phone number) — 2026-06-19.** Wizard steps now `0 intro → 1 name → 2 dob → 3 phone → 4+ (ProfileForm bridge)`. **Step 3 (phone):** progress `3 / 5`, two-line `전화번호를\n입력하세요` title + subtitle, a **country-code selector** (flag + dial code) that opens a canonical `BottomSheet` with a curated, i18n-named country list (Japan/Korea/China/Taiwan/Vietnam/Philippines/Thailand/US/UK), and a number input. **Phone is stored as E.164** (`dial code + national number`) for future call-dialing: the national trunk **leading `0` is stripped** (`replace(/^0+/, "")`) so e.g. 🇯🇵 + `090 1234 5678` → `+819012345678`. A hint instructs users to omit the leading 0 (`국가번호를 선택하고, 맨 앞 0을 뺀 번호를 입력하세요…`), and the strip is also applied defensively in case they include it. The E.164 value is **carried forward** into the bridged `ProfileForm` via a new optional `defaultPhone` prop. New i18n keys `onboarding.steps.phone*` + the `onboarding.countries` name map (ko/ja/en) — no hardcoded strings. `npm run lint` + `npm run build` pass; render + leading-0 handling + country switch (→ +82) verified in the running app. (Flag emojis render as letters on Windows Chrome but are correct in the DOM / on mobile.)
- **Onboarding redesign — team-join flow (Band 2, screens 5–8 of 12) — 2026-06-19; CTA clarification fix 2026-06-24.** Decisions (user-approved): the **language step is skipped** (already chosen at login + in the form), so `TOTAL_STEPS` is now **4** (name → dob → phone → invite); the **invite step is skippable** (code-less path for platform admins / join-later). Wizard steps now `0 intro → 1 name → 2 dob → 3 phone → 4 invite entry → 5 org/role confirm` (the old `ProfileForm` bridge is kept only as an unreachable `step >= 6` fallback). **Step 4 (invite entry):** progress `4 / 4`, `팀 참여` eyebrow, two-line `팀 초대코드를\n입력하세요` title, a centered mono code input (single field — real codes vary in length, so the handoff's fixed 6-box segmented design doesn't fit), a `팀 확인` verify CTA with a `확인 중` busy state, an invalid-code danger banner (resolved via `onboarding.errors.*`), and a `코드 없이 나중에 입력` skip. **Step 5 (org/role confirm):** navy-gradient org card (org name + `확인됨` shield chip) over the localized role, and a CTA that now explicitly means **advance to review** (`가입 정보 확인하기`) rather than looking like the final join action. Wired to the real backend — `previewInviteCode` (validate + org/role preview) on verify, `completeProfile` (hidden fields carried from wizard state: name/birthDate/phone-E164/preferredLanguage=locale/inviteCode) on join or skip. New i18n group `onboarding.joinFlow.*` (ko/ja/en; renamed from `join` to avoid colliding with the existing `onboarding.join` string) — no hardcoded strings. `npm run lint` + `npm run build` pass; verified all three verify paths in the running app (invalid → banner, verifying → busy, valid `PARTTIME-TEST` → real org "Foldy Internal" / role "아르바이트`). Did NOT submit the join (would mutate the signed-in super-admin's profile + consume an invite). Remaining: Band 3 review + success screens.
- **Onboarding redesign — Band 3 (review · joining · success) + flow complete — 2026-06-19.** Final wizard order: `0 intro → 1 name → 2 dob → 3 phone → 4 invite → 5 org/role confirm → 6 review → 7 success` (old `ProfileForm` bridge is an unreachable `step >= 8` fallback). **Step 6 (review):** a card listing every entered value — 이름/생년월일(`YYYY. MM. DD`)/전화번호(`+dial national`)/언어(read-only, set at login)/소속/역할 — each with a `수정` button that jumps back to the relevant step; an info banner; and a `가입 완료하기` submit with an in-place spinner (the "가입 처리 중" busy state). **Step 7 (success):** green check, `설정 완료` eyebrow, two-line `환영합니다,\n{name}님`, an org/role-aware body, and `업무 시작하기 →`. New server action `submitOnboardingProfile` (`src/app/onboarding/actions.ts`) upserts the profile + optionally joins via invite code and **returns the destination instead of redirecting**, so the wizard can show the success screen before `router.push(dest)`. Org-confirm + invite-skip now route into review (no more direct `completeProfile` form submit from the wizard). New i18n groups `onboarding.review.*` / `onboarding.success.*` (ko/ja/en) — no hardcoded strings. `npm run lint` + `npm run build` pass. Verified the full flow in the running app: name→dob→phone→invite(`PARTTIME-TEST`)→org-confirm→**review** (all values correct: 김현준 / 2000.01.01 / +81 9012345678 / 한국어 / Foldy Internal / 아르바이트) and the **success** screen (previewed via a temporary initial-step override, since real submit would mutate the signed-in super-admin's profile + consume an invite; the override was reverted). **This completes the 12-screen Profile Setup onboarding redesign.**
- **Onboarding membership-only path unified into the wizard (2026-06-24, updated 2026-07-03).** The post-profile `needs_membership` route no longer falls back to the older join-only screen. It now reuses the same onboarding wizard and opens directly at the **invite-code step** with the saved profile values preloaded for the later review/submit step. For this membership-only path, `코드 없이 나중에 입력` is disabled and an explicit **로그인 화면으로 돌아가기** action was added so a stuck test account can exit cleanly instead of being trapped on the join screen. Docs/product sync: Organization + Invitations `04`.
- **Onboarding gender field added (2026-07-03).** The onboarding wizard now inserts a dedicated **gender step** between date of birth and phone number, using the same ivory/navy setup flow and multilingual copy (`ko` / `ja` / `en`). New onboarding submissions save `profiles.gender` via `submitOnboardingProfile` / `completeProfile`, and the fallback `ProfileForm` now includes the same field. A new nullable enum column `profiles.gender` (`female | male`) was added by migration `202607030002_profiles_gender.sql`. The field is intentionally **not** part of the legacy completeness gate in `getOnboardingState()` yet, so already-onboarded users are not forced back into onboarding just because the schema grew.
- **Runtime guard for gender migration rollout (2026-07-03).** `getOnboardingState()` and `getCurrentAppSession()` now fall back to the pre-gender `profiles` select if the remote database has not applied `202607030002_profiles_gender.sql` yet. This prevents existing users from being misclassified as `needs_profile` and sent to the new-user onboarding intro just because the new column is not live on that environment yet.
- **Login debugging pass — fixed: password-reset "set new password" screen was unreachable (2026-06-19).** **Bug:** the reset-email link lands on `/auth/login?view=email&mode=new_password` carrying a Supabase **recovery session**, so the user is *authenticated*. The login page's gating runs first and unconditionally redirects any non-unauthenticated user (`ready → dashboard`, otherwise `→ /onboarding`) — only `view=blocked` was exempt — so the new-password form (a later branch) was never reached, and password reset could never be completed. **Fix (two layers):** added an `isPasswordRecovery = view==="email" && mode==="new_password"` exemption to both gating redirects in `src/app/auth/login/page.tsx`, AND the same exemption to the `middleware.ts` auth-page redirect (which previously exempted only `view=blocked`). **The middleware layer is the real blocker in production** — it redirects authenticated users away from `/auth/login` before the page renders; the page-only fix appeared to work locally only because middleware's `getUser()` did not observe the session in this dev setup (the bounce on plain `/auth/login` came from the page, not middleware). Verified in the running app: while authenticated, `?view=email&mode=new_password` now renders the `새 비밀번호 설정` form instead of bouncing to onboarding; no console errors. Other auth flows checked and OK: action redirects (`signInWithEmailPassword`/`signUpWithEmail`/`requestPasswordReset`/`updatePassword`) match the page's `view`/`mode`/`sent` branches; `resume_existing_account` error key exists in ko/ja/en; reset-sent / verification-sent confirmations are unauthenticated-only (correctly not gated). `npm run lint` + `npm run build` pass.
- **Login review follow-ups — blocked-state CTAs wired + Google identity contract made explicit (2026-06-19).** From the confirmed code review: **(3, fixed)** the blocked-account primary CTAs were dead `href="#"` for `suspended`/`disabled` (only `removed` had a real link). They now open a **prefilled `mailto:`** to `NEXT_PUBLIC_SUPPORT_EMAIL` (new env, added to `.env.example`/`.env`; empty recipient falls back to the user's mail client) with a localized subject + body containing the account email — `src/app/auth/login/page.tsx` (per-state `primaryHref` on the blocked config; new i18n `auth.blocked.contactSubjectSuspended/contactSubjectDisabled/contactBody`, ko/ja/en). **(2, documented + guarded)** "same email = same account" for Google now has an explicit contract comment on `signInWithGoogle` (`src/app/auth/actions.ts`) and a doc section — it relies on Supabase **automatic identity linking** + **email confirmation required** (verified: the owner account carries both `email`+`google` identities). A manual link-identity flow (the "계정 연결" screen) is intentionally **not** wired — Supabase enforces email uniqueness today, so it would be premature; **action item for the user: confirm the Supabase Auth dashboard keeps automatic linking on + email confirmations required.** `npm run lint` + `npm run build` pass. (Blocked screens preview only when logged-out, since logged-in non-blocked users are gated to onboarding; the mailto wiring is build-verified.)
- **Auth backend ready for signup/reset screens (2026-06-18).** `signUpWithEmail`, `requestPasswordReset`, and `updatePassword` server actions are implemented and waiting for their respective design screens. i18n keys for all states added: `auth.email.signupSubtitle/signupCta/confirmPasswordLabel/confirmPasswordPlaceholder/passwordPolicy/verificationSentTitle/verificationSentBody/resetTitle/resetSubtitle/resetCta/resetSentTitle/resetSentBody/newPasswordTitle/newPasswordSubtitle/newPasswordLabel/newPasswordConfirmLabel/updatePasswordCta/passwordUpdatedNote` (ko/ja/en). Error keys added: `missing_password/invalid_credentials/email_already_exists/weak_password/email_not_confirmed/password_mismatch/same_password` (ko/ja/en).
- **Auth + onboarding backend fixes — 2026-06-18; rollout cleanup 2026-06-23.** Six blocking issues resolved: (1) `birth_date` now validated and saved in both `completeProfile` (onboarding) and `updateAccountProfile` (account); users were stuck in `needs_profile` forever without this. (2) Password reset route state aligned end-to-end: `requestPasswordReset` uses `?view=email&mode=reset` + appends `&email=…` on success; callback target uses `?view=email&mode=new_password`; `updatePassword` uses `?view=email&mode=new_password` for errors and redirects to `?view=email&sent=password_updated` on success. (3) New password form `email-new-password-form.tsx` created; `page.tsx` handles `view=email&mode=new_password`, `view=email&mode=signup&sent=verify`, and `sent=password_updated` success banner. (4) `isDevSeedLoginEnabled()` guards were removed from all three email auth actions, and on 2026-06-23 the remaining dev/test-login UI + `/api/dev/seed-login` route were removed entirely. (5) `setLastUsedOrganization` called after every invite-code join (`completeProfile` + `joinOrganizationWithInviteCode`). (6) Desktop root entry now redirects to `/auth/login` instead of rendering `DevEntry`; the unused `DevEntry` component was deleted on 2026-06-23. `npm run lint` + `npm run build` pass.
- **Onboarding flow wired to backend (minimal-wiring) — 2026-06-18.** The real `/onboarding` page (kept in its current layout per the approved minimal-wiring scope — NOT rebuilt into the mobile design previews) is now functional end-to-end: (1) the `needs_profile` profile form gained the required **생년월일 (`birthDate`, `<input type="date">`)** field — without it `completeProfile` could never satisfy the `birth_date` gate, so onboarding looped forever. (2) **Invite-code verify → preview → confirm** flow added via a shared client component (`src/app/onboarding/invite-code-field.tsx`): the user enters a code, taps 확인 → a new read-only `previewInviteCode` server action (`onboarding/actions.ts`) calls `validateInviteCode` and resolves the **target organization name + user-facing role category** (via `roleToInviteCategory`, never the raw DB slug), and the preview card renders before the join button activates. This satisfies the product rule "validation succeeds first, then show resolved org + role before final activation." The profile step's invite field is optional (verified → `completeProfile` joins in one step; skipped → routes to the membership step); the membership step's join button is disabled until a code is verified. Forms extracted to client components `src/app/onboarding/onboarding-forms.tsx` (`ProfileForm` + `JoinForm`). (3) **Pre-auth locale now survives into onboarding**: the page reads the `stayops_locale` cookie as a fallback (mirroring the login page) so the language chosen in the login language sheet carries through the login → callback → onboarding redirect chain even when no `?lang=` param is present. (4) The **dead design-preview branches** `view=onboarding` and `view=invite` were **removed** from `/auth/login` (mock data + `href="#"`), along with their now-unused icons; real gating happens on `/onboarding`. New i18n keys `onboarding.verifyInviteCta/inviteVerifiedBadge/previewOrgLabel/previewRoleLabel/joinTeamCta/changeInviteCode` (ko/ja/en). `npm run lint` + `npm run build` pass. (The `auth.gating.*` preview dictionary keys are left in place — harmless, no longer referenced.)
- **Auth backend follow-up cleanup — 2026-06-18.** Three review items closed: (1) desktop `/auth/login` now uses a **device-aware default next** (`/mobile` for phones/tablets, `/admin` for desktop) so desktop users no longer silently fall through to mobile after email/Google auth; (2) `birth_date` validation is now **shared and consistent** (`isValidBirthDate`) across onboarding save, account edit, and onboarding-state gating, including rejecting future dates; (3) `profiles_phone_number_unique` collisions now surface the explicit `phone_duplicate` error in both onboarding and account profile updates instead of the generic `profile_failed`. This keeps the documented account-level unique phone policy truthful at runtime.
- **Auth/onboarding final flow cleanup — 2026-06-18.** Three more review items closed: (1) the public `/onboarding` flow no longer exposes the old **first-user `developer_super_admin` claim** card/button; platform-admin bootstrap remains an operational path and is no longer part of normal user onboarding. (2) Real blocked users now go through the completed `/auth/login?view=blocked` screens: auth actions, callback, middleware, and onboarding all agree on `suspended` / `removed` / `disabled`. `removed` users can explicitly enter a **rejoin** flow (`/onboarding?rejoin=1`) and join another organization with a new valid invite code; `suspended` remains hard-blocked. (3) retried signup for an **incomplete existing account** now redirects to login with the email prefilled and a dedicated `resume_existing_account` error so the user continues the same onboarding instead of seeing a generic duplicate-email failure.
- `/onboarding` visual redesign completed on 2026-05-21 so the login -> onboarding entry flow feels continuous: the page now uses the same restrained Liquid Glass background depth, premium card surfaces, edge highlights, input rhythm, and CTA hierarchy while keeping the existing profile completion, invite-code join, routing, session, and validation semantics unchanged. Onboarding now also preserves language continuity from login for users without a saved profile language yet, and the profile preferred-language selector defaults to the effective onboarding locale instead of always Korean.
- Supabase auth callback route exists.
- Profile completion works.
- Super Admin organization creation UI exists at `/admin/settings/organization`.
- Super Admin can optionally attach themselves as organization `owner` during organization setup.
- Invite code management UI exists at `/admin/users/invites` (moved from `/admin/settings/invite-codes`
  2026-07-13; old path redirects).
- Owner or 전무(`senior_managing_director`)-only attendance site/QR settings UI exists at
  `/admin/settings/attendance` (전무 added as owner-equivalent 2026-07-13).
- **Initial real attendance site master loaded for `Foldy Internal` (2026-06-23).** The org-level `attendance_sites` table is no longer test-only: the existing temporary office QR site was promoted to the real office site (keeping its active QR/history), the old dummy attendance site was retired as an inactive legacy record, and the first real field-site rows were loaded for the current operations buildings plus the pre-open `스카이` site. Exact coordinates remain operational data in Supabase, not Markdown.
- Invite codes can be created for `staff` and `part_time_staff`.
- Invite codes can be deactivated.
- Invite-code form labels distinguish the display name from the actual code.
- Organization member directory exists at `/admin/users`.
- Organization member role/status update actions exist at `/admin/users`.
- Organization member search/filter controls exist at `/admin/users`.
- Account profile editing exists at `/account`.
- Users can now update their own name, date of birth, phone number, preferred language, and gender. Legacy users with missing birth date and/or gender are guided there with an in-page completion prompt instead of being forced back into onboarding. (Theme preference was removed on 2026-06-08 — see dark-mode removal below; the app is light-mode-only.)
- **Entry-routing policy implemented (2026-06-18):** the root-level "dashboard vs mobile" choice screen is no longer allowed in the product direction. `DevEntry` has been removed from `/`; routing is now:
  - mobile/tablet → `/mobile` (unchanged)
  - desktop/PC → `/auth/login` (then `/admin` once logged in with an admin-capable role)
  The OAuth callback passthrough (`?code=…` / `?error=…`) is preserved.
- **App/dashboard surface boundary hardened (2026-06-23):** mobile/tablet requests no longer render
  `/admin*` dashboard pages. Middleware redirects mobile `/admin*` to `/mobile`, and auth/OAuth
  callback/password-reset/onboarding completion normalize mobile `next=/admin*` to `/mobile`. This
  covers KakaoTalk/LINE/in-app-browser links and stale dashboard `next` values. Mobile app routes
  with no organization context now redirect to `/mobile/unavailable` instead of `/admin`, preventing
  app/dashboard surface mixing and redirect loops for platform/admin-only sessions.
- Admin announcement management exists at `/admin/announcements`.
- Announcements can be created as draft or published records.
- Announcement status can be changed between draft, published, and archived.
- Announcements can be deleted by allowed users from the admin announcement screen.
- Announcement deletion now requires a confirmation modal in the admin UI.
- Announcement detail reading exists at `/admin/announcements/[id]`.
- Published popup-enabled announcements appear as a dismissible popup on the admin announcement screen.
- Mobile announcement reading exists at `/mobile/announcements`.
- Mobile announcement detail reading exists at `/mobile/announcements/[id]`.
- Published popup-enabled announcements appear as a dismissible popup on the mobile announcement list screen.
- Announcement read confirmation migration has been applied remotely.
- Announcement image attachment migration has been applied remotely.
- Announcement popup dismissal migration exists at `supabase/migrations/202605110001_announcement_popup_dismissals.sql`; the SQL has been applied remotely, and migration history is reconciled.
- Admin and mobile users are marked as read automatically when they open published announcement detail.
- Admin announcement detail shows read/unread summary for the targeted audience.
- Admin announcement detail now opens read and unread user lists from the summary counts.
- Admin announcement creation supports up to 5 image attachments.
- Admin and mobile announcement detail screens display attached images.
- Admin and mobile announcement popups display attached images.
- Admin and mobile announcement popups support a 7-day hide option backed by server-side `announcement_popup_dismissals`, persisting across all devices for the same user.
- Announcement popups now wait for client-side popup hide storage before rendering, preventing visible flash on refresh.
- Announcement popup "do not show for 7 days" is now persisted server-side in `announcement_popup_dismissals` and synced across browsers and devices for the same user.
- Pages pre-filter popup announcements using server-side dismissal records before rendering, so already-dismissed popups never flash on page load from any device.
- Mobile announcement UI was visually aligned to the latest design references on 2026-05-20: refreshed list/detail card hierarchy, typography scale, attachment section style, comment composer row, and centered popup CTA layout (`View details` + `Close`) while preserving existing announcement logic and permissions.
- Mobile announcement popup alignment was corrected from bottom-aligned sheet behavior to a centered modal with dimmed/blurred backdrop, safe max-height scrolling, readable preview content, and full-width CTAs.
- Shared announcement popup CTA routing now resolves per surface: mobile popups link to `/mobile/announcements/[id]`, admin popups link to `/admin/announcements/[id]`. The secondary popup CTA was relabeled to the existing close/dismiss action because it dismisses the popup but does not mark the announcement as read; read tracking remains handled by opening detail pages.
- Admin announcement list/detail UI was visually aligned to the same announcement design system on 2026-05-20: cleaner operational header, scannable create form, table/card hybrid announcement rows with status/target/author/date metadata, thumbnail preview, refined empty state, detail summary cards, content block, attachment section, read status panel, and comments polish.
- Final announcement design polish completed on 2026-05-21 across mobile list/detail, admin list/detail, shared popup, comments, read-status panel, attachment presentation, and empty states. The Figma-alignment refinement tightened section rhythm, card proportions, metadata wrapping, modal hierarchy, attachment framing, and long-content behavior. Follow-up final polish reinforced long-title/body/comment wrapping, mobile card balance, read-status modal scrolling, and cross-surface visual cohesion with the redesigned login screen. A restrained Liquid Glass refinement was then applied mainly to mobile announcement cards, the shared popup, comments, attachments, and selected overlay/card surfaces using subtle translucency, modest blur, edge highlights, and softer shadows; admin announcement surfaces were intentionally kept more solid for operational readability. The centered popup modal now carries the strongest glass treatment in this pass, while mobile list cards received lighter translucency and the metadata separator bug was corrected. Mobile announcement list cards show the non-deleted comment count beside the target indicator. Empty states and long titles/body text/author names/role target lists were reviewed for graceful wrapping. This was visual/read-model polish only; announcement permissions, RLS assumptions, popup dismissal, upload/cleanup, read-tracking behavior, and server action semantics were not changed.
- Browser local storage is kept as a same-session fast path alongside server persistence.
- ~~System theme now follows OS dark mode from the initial render path more reliably.~~ (Obsolete: dark mode removed 2026-06-08; app is light-mode-only.)
- Announcement comments migration has been applied remotely.
- Admin and mobile announcement detail screens now show the shared comment thread and support comment creation for enabled published announcements.
- Admin announcement detail now records the current user as read on open, matching mobile detail behavior.
- Admin and mobile announcement detail screens now let comment authors edit and delete their own comments.
- Comment edit/delete ownership and announcement visibility are verified in server actions before mutation.
- Important announcements now fan out an in-app bell notification to the targeted active audience when they become `published` (2026-06-24); normal announcements still do not notify by default.
- Announcement images are now uploaded directly from the browser to Supabase Storage using the anon key and a Storage RLS INSERT policy; the Server Action receives URLs and validates their structure. The 50MB body size override has been removed from `next.config.ts`.
- Admin announcement creation now shows client-side image previews before upload.
- Selected images are compressed on the client before form submission (max 1600px long edge, quality 0.75 for JPEG/WebP/PNG; GIF is skipped to preserve animation).
- Images can be individually removed from the selection before submission.
- Client-side validation shows i18n error messages for unsupported type, count exceeded, and size exceeded conditions.
- Server-side image validation is retained as a defence-in-depth layer.
- Admin announcement detail access is now verified against the announcement's organization: only active memberships with an admin-web-capable role (owner, office_admin, cs_staff) are allowed; developer_super_admin bypasses the check.
- Announcement status changes and deletion now verify the user's current role in the announcement's organization: owner/office_admin can manage all announcements, and authors can manage their own announcements only while they still have an active non-part-time membership.
- Announcement creation now verifies the current user's membership in the selected organization instead of relying on an arbitrary active membership role.
- Admin announcement list status/delete controls are now only shown for announcements the current user can manage.
- Announcement deletion now removes attached Storage images after the DB row is deleted; cleanup only targets current Supabase project `announcement-images` URLs, and cleanup failures are logged but do not block the success response.
- Announcement draft status and back-to-draft action labels are unified per locale: Korean "임시저장", Japanese "下書き", and English "Draft".
- Admin popup candidates are now filtered by announcement target visibility (target_scope / target_roles) for the current user, matching mobile behavior.
- `announcement_popup_dismissals` update RLS has been hardened: announcement_id, organization_id, and user_id are now immutable via a trigger, and the WITH CHECK repeats the same visibility check used on insert.
- Announcement update and delete RLS policies now require the author to still have an active non-part-time membership in the announcement's organization; bare created_by_user_id match with no membership check has been removed.
- Current first admin account has been created.
- Server-side session loading reads profile, membership, platform admin, and organization summary.
- Admin/mobile routes redirect based on auth and onboarding state.
- Auth/onboarding hardening completed (2026-06-04): open-redirect defense (`sanitizeNextPath` with `//`, `://`, backslash rejection), atomic invite-code join via Supabase RPC (`join_organization_with_invite_code` with `FOR UPDATE` locking and `auth.uid()` self-only enforcement), server-side `preferredLanguage` validation via `isLocale()`
- Admin order detail page added (2026-06-04): dedicated route `/admin/orders/[id]` under `AdminShell` with full order info (title, status, building/room, requester, delivery date, items with images, memo, timeline progress). `OrderActionBar` and `updateOrderRequestStatus` reused from mobile surface. Admin orders list now links to the admin detail page instead of the mobile layout.
- Hard-delete confirmation UX added (2026-06-04): `/admin/lost-found/[id]` and `/admin/maintenance/[id]` now have a "Delete" button that opens a confirmation modal before executing the permanent deletion. Shared `DeleteConfirmButton` component (`src/components/requests/delete-confirm-button.tsx`) reused across both. Admin-scoped server actions (`deleteLostItemById`, `deleteMaintenanceReportById`) use `requireAdminSession()` and organization scoping. i18n updated for `ko`/`ja`/`en` with exact copy from the UX spec.
- Vitest unit test suite added (`npm test`): 45 tests covering safe-redirect sanitization, invite RPC error key mapping, and language locale validation. Test files: `src/lib/__tests__/safe-redirect.test.ts`, `src/lib/__tests__/invite-errors.test.ts`, `src/lib/__tests__/i18n-locale.test.ts`.
- i18n hardcoded-string guard added (2026-06-08): a Vitest test (`src/lib/__tests__/no-hardcoded-i18n.test.ts`, also runnable via `npm run check:i18n`) scans `src/app` and `src/components` for hardcoded Korean/Japanese/Kanji (CJK) literals — the highest-signal indicator of UI copy that bypassed `src/lib/i18n.ts`. English is intentionally not scanned (too noisy). Comments and complete `LocalizedText` literals (`{ ko, ja, en }`) are ignored; escape hatches are `i18n-ignore` (line), `i18n-ignore-start`/`i18n-ignore-end` (block), and `i18n-ignore-file`. Canonical building-name domain constants in the calendar/cleaning pages were wrapped with block directives. Two real hardcoded Korean fallback strings in the cleaning linked forms (`"건물 정보 없음"`, `"룸 정보 없음"`) were moved into the dictionary (`lostFound.form.noBuildingInfo/noRoomInfo`, `maintenance.form.noBuildingInfo/noRoomInfo`) across `ko`/`ja`/`en`. The guard runs as part of `npm test`.
- Cleaning Workflow Phase 7 first vertical slice started on 2026-05-21: `cleaning_sessions` schema/migration added with RLS, per-organization one-active-session-per-user protection, duration fields, and org/date/status indexes. `/mobile/cleaning` lets field roles select a room/task, start a real persisted cleaning session, view an active timer, complete through a confirmation step with an optional note, and review today's completed records. The active mobile state now separates timer/status, notes, and completion action so completion is deliberate rather than immediate. The current task dropdown is intentionally limited to Checkout Cleaning, Simple Cleaning, and Long-stay Cleaning. `/admin/cleaning` shows the organization's date-scoped cleaning status by room, task, staff, state, start time, and duration. Cleaning "today" now uses the defined UTC+9 local operating date (`Asia/Tokyo`, matching the app's operating-date helper) instead of raw UTC ISO slicing, and a corrective migration updates the DB default and active-session unique index. This slice intentionally uses a small static room/task selection surface until reservation/room master data is connected; invite/auth/session behavior, role model, RLS, persistence semantics, and other workflows were not changed.
- `owner` is now treated as a hybrid role for field operations: owners can use the mobile cleaning workflow in addition to admin web, while `developer_super_admin` still bypasses for support/debugging. Matching corrective RLS migrations keep page access and mutations aligned.
- Cleaning completion confirmation modal now displays the completion note as a read-only review block (line breaks preserved via `whitespace-pre-wrap`); the block is hidden when no note was entered, so the graceful empty case requires no additional i18n key.
- Active-cleaning linked workflow shortcuts added (2026-05-21): while a cleaning session is in_progress, the mobile cleaning card shows two shortcuts, "Report Lost Item" and "Report Issue", each linking to a create form prefilled from the active session (room auto-selected, session ID passed and re-validated server-side). After create, redirects to the new record's detail page (`/mobile/requests/lost-found/{id}?created=1` / `/mobile/requests/maintenance/{id}?created=1`). Saved records carry a `cleaning_session_id` FK back to the session. Two new tables (`lost_items`, `maintenance_reports`) added with RLS, enums, and FK indexes. TypeScript types and i18n (ko/ja/en) updated accordingly.
- Linked-workflow context-integrity hardened (2026-05-21): invalid or stale `?sessionId=` now shows an explicit error state on both linked form pages (no form rendered); login redirect preserves `?sessionId=` in the `next` param; server actions redirect with `error=invalid_session` instead of silently saving without the link; status filter removed from session validation so the link survives cleaning completion before form submit.
- Linked-form client-side validation added (2026-05-21): confirmation sheet for both linked forms is blocked from opening if the required field (item name / issue title) is empty; an inline error message appears below the field using the existing `missing_item_name` / `missing_issue_title` i18n strings. Error clears on input change. Hardcoded `"-"` placeholder was removed from summary fields because required values are always present before the sheet opens. No new i18n keys needed.
- Lost item and maintenance list/status management implemented (2026-05-21): `/mobile/requests` shows the current user's own lost items and maintenance reports in two sections with status badges, cleaning-session indicators, and date/time metadata. `/admin/lost-found` and `/admin/maintenance` provide org-scoped operational list views (recent-first). `/admin/lost-found/[id]` and `/admin/maintenance/[id]` are detail pages with full record inspection and a status-update form. Server actions `updateLostItemStatus` and `updateMaintenanceStatus` validate role, org ownership, and enum value before mutating. Status badges use distinct colors per state (registered=blue, stored=amber, disposal_scheduled=orange, disposed=muted; open=blue, in_progress=amber, resolved=green, closed=muted) across all surfaces. i18n extended with list/admin/status strings in ko/ja/en. No schema changes required.
- Mobile request detail + status tracking implemented (2026-05-21): `/mobile/requests/lost-found/[id]` and `/mobile/requests/maintenance/[id]` are detail pages for mobile users to view their own submitted reports. Access is enforced server-side with `org_id + reported_by_user_id` constraint so users can only reach their own records. Each detail page shows: item name/issue title with domain icon, current status badge, room, timestamp (found_at or created_at), optional memo/description block, and a cleaning-session indicator. A four-segment horizontal progress bar below the metadata makes the status progression legible at a glance. `/mobile/requests` list cards are now tappable links navigating to the corresponding detail page; the broken separator character (`text-border` middle dot) was replaced with `aria-hidden` middle dot styled `text-muted-foreground/30`, matching the pattern used in announcement detail. New data helpers `getMyLostItemById` and `getMyMaintenanceReportById` added with reporter-scoped access (org + user constraints). No new i18n strings needed; no schema changes.
- Mobile request filtering + post-create handoff implemented (2026-05-21): `/mobile/requests` now uses `RequestsFilterView` (client component) for type/status filtering over the already-loaded data. Type filter: All / Lost Items / Maintenance. Status filter: All / Active (registered+stored+disposal_scheduled for lost items; open+in_progress for maintenance) / Closed (disposed; resolved+closed). Filtering is client-side with no server roundtrip. Post-create flow: both `createLostItem` and `createMaintenanceReport` server actions now resolve the inserted record's ID (select by org+user, order desc, limit 1) and redirect to `/mobile/requests/lost-found/{id}?created=1` / `/mobile/requests/maintenance/{id}?created=1`. Both detail pages accept `searchParams.created` and show a localized success banner when `created=1`. Fallback on ID resolution failure is `/mobile/requests`. New i18n keys: `mobile.filterAll/filterActive/filterClosed/filterLostFound/filterMaintenance/noFilterResults`, `lostFound.createdSuccess`, `maintenance.createdSuccess` (ko/ja/en). No schema changes, no RLS changes.
- Linked cleaning-report confirmation step added (2026-05-21): in cleaning-linked mode (`sessionId` valid), both `/mobile/lost-found/new` and `/mobile/maintenance/new` now require a final confirmation sheet before submit. The sheet shows room, core report summary, report time, memo/description preview, and a guest/reservation suggestion section. Because reservation integration is still pending, the suggestion section explicitly reports that connected reservation data is unavailable; no fabricated guest/reservation suggestion is shown. Standalone mode (no `sessionId`) remains the simpler direct-submit flow.
- Cleaning list unprocessed-queue filtering implemented + hardened (2026-05-27): `/mobile/cleaning` Cleaning List and Setting List now act as unprocessed work queues. Rooms with an `in_progress` or `completed` session are excluded from both lists org-wide. `startCleaningSession` server action also blocks re-starting a processed room (`already_processed_today` error, ko/ja/en). **Further hardened (same day)**: room_label → roomKey mapping now uses a three-stage resolver: (1) catalog-based `Map<sessionRoomLabel, roomKey>` exact lookup; (2) canonical prefix parse; (3) normalized legacy alias map from active room catalog (`NFKC` + whitespace collapse + lowercase) to absorb ko/ja/en and old formatting variants. Unknown labels still return `null`, but now resolver stats are logged in dev (resolved-by-alias count + unknown count/samples), and `/mobile/cleaning` shows a warning badge when unresolved count reaches threshold (`>= 3`) so operations can react. Added one-time cleanup path `scripts/dev/normalize-cleaning-room-labels.js` (`dry-run` default, `--apply` opt-in) to rewrite recent non-standard `cleaning_sessions.room_label` values to canonical `sessionRoomLabel`. `roomCatalog` is now always fetched (previously gated on `activeSession`) so resolver maps are always available. `inProgressCount` KPI changed from personal scope to org-wide (`orgTodaySessions.filter(in_progress)`) for consistency with the other two KPIs. `청소 대상 / 셋팅 대상` KPI cells show `"-"` when `getCleaningTargets()` fails, distinguishing data load failure from genuine zero count. `getOrgTodayCleaningRoomLabels` added to `src/lib/cleaning.ts`; `buildSessionLabelToRoomKeyMap` + `resolveRoomKey` added to `page.tsx` (replacing `sessionRoomLabelToRoomKey`). `docs/product/07-cleaning-workflow.md` updated with roomKey resolution priority table and KPI consistency/failure policies.
- Cleaning KPI interaction refined (2026-05-27): the top `셋팅 대상` KPI on `/mobile/cleaning` is now clickable when the count is non-zero and opens a mobile bottom sheet with the full setting-target list. The sheet shows building/room, guest name, and PAX for each item, with immediate `Start setting` actions. No preview rows are shown inline in the KPI card. This keeps the top summary compact while still giving fast access to operational detail.
- Cleaning manual section redesigned to cascading selects (2026-05-27): the free-text room input in `/mobile/cleaning` manual section is replaced with a cascading building + room select powered by the active room master catalog (`getActiveRoomCatalogServer`). UX: building select → room select (disabled until building chosen) → task select. If the room master catalog has no classified rows (`undefined`), the form is replaced with a locale-appropriate unavailable message; there is no free-text fallback. `roomLabel` written to `cleaning_sessions` is `{canonicalPropertyName} {canonicalRoomLabel}` (or just `{canonicalPropertyName}` for Okubo-style single-room properties). Server-side validation in `startCleaningSession` calls `getActiveRoomCatalog` and rejects any submitted `roomLabel` not in the allowed set when a catalog exists; falls back to length-only check when catalog is `undefined`. Client-side state managed by new `"use client"` component `src/components/cleaning/manual-cleaning-form.tsx` using `useTransition` + `FormData`. 4 new i18n keys: `manualBuildingLabel`, `manualBuildingPlaceholder`, `manualRoomSelectPlaceholder`, `manualRoomMasterUnavailable` (ko/ja/en). `docs/product/07-cleaning-workflow.md` updated with manual section design, roomLabel generation rules, and server-side validation behavior.
- Cleaning page building labels i18n-ified (2026-05-27): building section headers in `/mobile/cleaning` now resolve through `dictionary.cleaning.buildingLabels[key]`, fixing Japanese mode showing Korean strings. Canonical building keys (`arakicho_a`, ..., `okubo_c`) are stable English slugs used for ordering/grouping; locale display labels are sourced exclusively from the i18n dictionary (ko/ja/en all provided). `CANONICAL_TO_BUILDING_KEY` maps canonical property names → keys; `BUILDING_KEY_ORDER` drives sort rank. No schema/data changes. `buildingLabels` added to FALLBACK_DICTIONARY and ko/ja `localeOverrides` in `src/lib/i18n.ts`.
- Cleaning page building-section grouping implemented (2026-05-27): `/mobile/cleaning` Cleaning List and Setting List are now grouped by building with per-building sub-section headers. Empty building sections (no targets that day) are not rendered. Buildings are displayed in a fixed operational order (아라키초A → 아라키초B → 가부키초 → 다카다노바바 → 오쿠보A → 오쿠보B → 오쿠보C; unknown buildings appended alphabetically). Rooms within each section are sorted numeric-ascending (first digit sequence extracted for sort key, label string tiebreaker). Logic implemented as pure helpers `groupByBuilding`, `BUILDING_ORDER`, `roomSortKey` in `src/app/mobile/cleaning/page.tsx`; no schema or data model changes. `docs/product/07-cleaning-workflow.md` updated with building-section display rules.
- Cleaning workflow smart list implemented (2026-05-27): `/mobile/cleaning` now derives the room selector from today's confirmed reservations instead of a hardcoded static list. Two sections are shown before an active session exists: (1) **Cleaning list** — rooms with `check_out_date = today` (Asia/Tokyo); each card shows turnover badge + arriving guest when same-day check-in exists, otherwise next check-in date within 30 days or "no check-in today". Tapping Start passes the session room label derived from canonical property+room normalization. (2) **Setting list** — rooms with `check_in_date = today` NOT in the departure set (pre-arrival setup tasks); shows arriving guest name and PAX count. Both lists filter excluded properties/rooms via `room-label-normalization.ts`. A manual free-text input section remains below for exceptions. `cleaningRoomOptions` static array removed from `src/lib/cleaning.ts`; server actions for lost-found and maintenance new forms now validate room label by length (0 < len ≤ 100) instead of the removed include-check. Form components now render a free-text input when `roomOptions = []` (standalone mode) and a single-option select when `roomOptions = [room]` (linked-from-cleaning mode). New file `src/lib/cleaning-targets.ts` added with `getCleaningTargets`, `CleaningTarget`, `SettingTarget` types. Two parallel Supabase queries (departures + 30-day arrivals window) avoid N+1. i18n extended with cleaning smart list keys (ko/ja/en): `cleaningListTitle`, `settingListTitle`, `turnoverBadge`, `noCheckInToday`, `nextCheckIn`, `noCleaningToday`, `paxUnit`, `loadError`, `manualSection`, `manualRoomPlaceholder`, `startSetting`. `docs/product/07-cleaning-workflow.md` updated with reservation-driven selection model, list types, exclusion policy, and manual fallback.
- Google OAuth login is live on `/auth/login` (2026-06-04): `signInWithGoogle` server action wired via `supabase.auth.signInWithOAuth({ provider: "google", options: { prompt: "select_account" } })`. After Google callback, `getOnboardingState()` resolves profile/membership status server-side in the callback route; new users are routed to `/onboarding` with `next` preserved; returning users are routed directly to their destination. Google profile data (name, phone, avatar) is NOT auto-filled; users must complete all required fields manually. Supabase dashboard setup is required: enable Google OAuth provider, add client ID and client secret from Google Cloud Console, add the Supabase callback URL as an authorised redirect URI.
- Auth callback onboarding gate added (2026-06-04): `/auth/callback` now resolves `getOnboardingState()` after code exchange and redirects to `/onboarding?next=<destination>` for incomplete users. Previously the callback redirected to `next` unconditionally and relied on each protected page to gate onboarding. Now the gate is enforced once at the callback boundary.
- `next` param preserved through middleware login-redirect (2026-06-04): when an authenticated user lands on `/auth/login`, the middleware now passes `next` and `lang` through to `/onboarding` instead of clearing search params.
- Onboarding `ready` redirect honours `safeNext` (2026-06-04): `/onboarding` now redirects to `safeNext || state.redirectTo` for fully-onboarded users. Previously it always redirected to `state.redirectTo` (the default role route), losing the original destination.
- Account page now shows organisation name and role (read-only) (2026-06-04).
- Mobile sidebar user card is now a tappable link to `/account?mode=mobile` (2026-06-04).
- Mobile shell menu trigger updated to a two-line hamburger icon with a shorter bottom line (2026-06-04). Sidebar behavior and layout remain unchanged.
- Mobile-first entry/login refined for real phone QA (2026-06-18): the root entry (`/`) now auto-redirects phone/tablet user agents to `/mobile` instead of showing `DevEntry`, and the local dev login page keeps mobile devices pinned to `/mobile` end-to-end.
- Test-login removal completed (2026-06-23): `/api/dev/seed-login`, `src/lib/dev-auth.ts`, and the unused `DevEntry` component were deleted. The login page now relies on real Google/email accounts only, including for QA.
- `.env.example` now exposes `ENABLE_LOCAL_DEV_TOOLS=` for non-auth local maintenance endpoints; it no longer documents a dev seed-login password or account shortcut.

### Verification

- `npm run lint` passes.
- `npm run build` passes.
- Beds24 reservation-bar recovery is now aligned to the real `/bookings` payload shape:
  - `roomId` is the primary room join key for reservation backfill/recovery
  - `unitId` is fallback-only
  - historical recovery no longer filters to `source = "beds24"` because real rows are stored under channel names (`Booking.com`, `Airbnb`, etc.)
- Beds24 reservation backfill now targets the operational overlap window (current month + next month) and follows `/bookings` pagination via `pages.nextPageLink`, preventing the previous 100-row truncation.
- Beds24 webhook reliability hardened (2026-06-10): silently-dropped webhooks no longer leave reservations invisibly missing. (1) New `beds24_webhook_events` table (migration `202606100001_beds24_webhook_events.sql`, applied remotely) logs every inbound webhook batch and reconciliation run (trigger source, http status, processed/succeeded/failed counts, modes, compact booking summary); written by `src/lib/beds24/webhook-events.ts`, platform-admin read / service-role write. (2) New production endpoint `/api/beds24/reconcile` re-pulls the operational window from Beds24 `/bookings` and upserts anything missing (idempotent; production counterpart to the dev-only backfill route), authorized via `CRON_SECRET`/`BEDS24_WEBHOOK_SECRET`. (3) Vercel Cron (`vercel.json`, `0 19 * * *` UTC = 04:00 JST) runs reconcile once daily (free Hobby-plan compatible). Webhook-first remains primary; reconciliation is a low-frequency safety net, not polling. Triggering investigation: confirmed reservation `5843903602` (Kabukicho 302, check-in 2026-06-08) was found missing from the calendar — recovered via reconciliation. **Production action required: set `CRON_SECRET` on the Vercel project so the daily cron is authorized.** Docs: `docs/product/15-reservation-calendar.md` (Webhook Reliability), `01-decision-log.md` (2026-06-10), `04-data-model.md`, `05-rls-permissions.md`, `07-environment-setup.md`.

- Announcement image Storage RLS INSERT policy exists: `supabase/migrations/202605170001_announcement_images_upload_policy.sql`.
- Storage INSERT policy hardened by corrective migrations `202605190001_harden_announcement_images_rls.sql` and `202605190002_restrict_announcement_image_filenames.sql`: path must be exactly `{UUID}/{UUID}/{safe-filename}` (3-segment check, both UUIDs validated by regex, filename length bounded, filename starts and ends with an alphanumeric character).
- `cleanupAnnouncementImagePaths` server action redesigned: signature is now `(announcementId, paths)`, cleanup is pinned to one announcement and one org, the user must have announcement creation rights in that org, invalid paths reject the whole cleanup request, and persisted announcement IDs are never cleaned up through this action.
- `createAnnouncement` now cleans up valid uploaded images on validation, permission, or DB insert failure, while refusing cleanup for an already-persisted announcement ID.
- `cleanupStoragePaths` now captures and logs Storage errors via `console.error`; previously swallowed errors silently.
- `createAnnouncement` now validates `organizationId` as a UUID (not just non-empty) in the first validation guard; non-UUID org IDs now return `invalid_organization` instead of `forbidden`.
- `purgeOrphanAnnouncementImages` platform-admin-only server action added (`src/app/admin/announcements/orphan-cleanup-actions.ts`): traverses the bucket hierarchy, skips objects within the 60-minute grace period or referenced by any announcement's `image_urls`, and deletes in batches of 100. Trigger UI (`OrphanCleanupButton`) appears in `/admin/announcements` only for platform admins.
- Orphan cleanup server action validation mirrors `actions.ts` path rules: 3-segment format, both UUID segments validated, filename length 3-160 chars, alphanumeric start/end.
- Orphan cleanup now returns explicit failure state (`ok`, `aborted`, `errorMessage`, `listingFailures`) and fails the run on any org/announcement/file Storage listing error instead of reporting a success-like zero-delete result. The admin UI shows incomplete cleanup as a destructive alert.

### Flow Trace Verification (code-level trace, 2026-05-19)

Each announcement image flow was traced against `src/app/admin/announcements/actions.ts`:

| Flow | Key guards | Status |
|---|---|---|
| Normal create success | URL structure validation -> `canCreateInOrganization` -> DB insert | Pass |
| Partial upload failure | Client: `cleanupAnnouncementImagePaths(announcementId, uploadedPaths)` -> `announcementExists` guard | Pass |
| Server validation failure | `cleanupSubmittedAnnouncementImages` before each redirect, `isValidUUID` + `announcementExists` inside | Pass |
| Permission failure | Same cleanup path, `canCreateInOrganization` rejects before DB insert | Pass |
| Duplicate/reused announcementId | Both cleanup functions gate on `announcementExists(announcementId)` before return | Pass |

### Actual Browser E2E Run / HTTP Level (2026-05-20)

Method: `seed-login` endpoint seeded an authenticated dev session via Supabase `signInWithPassword`. Authenticated HTTP requests used `curl -b <cookie-jar>`. Dev server running on port 3000 (process 20648, `npm run dev` / Turbopack).

**Limitation on server action invocation**: Next.js Turbopack dev server requires the client JS runtime to correctly serialize RSC-format request bodies for server action calls. Raw curl cannot replicate this format reliably. Action POST attempts returned 404 (action ID lookup mismatch between prod build manifest and running dev server). Server action guard verification remains at code-trace level (see prior section). This is a known limitation of curl-based Next.js server action testing.

**What was verified via HTTP:**

| Scenario | Steps | Expected | Observed | Status |
|---|---|---|---|---|
| Platform admin page load | `GET /admin/announcements` with admin cookie | 200, maintenance section visible | HTTP 200; HTML contains Korean cleanup section labels and `OrphanCleanup` | **Pass** |
| Staff role page load | `GET /admin/announcements` with staff cookie | 200, maintenance section hidden | HTTP 200; grep for cleanup labels and `OrphanCleanup` returned count 0 | **Pass** |
| Unauthenticated access | `GET /admin/announcements` (no session) | 307 -> `/auth/login?next=/admin` | HTTP 307, Location: `/auth/login?next=/admin` | **Pass** |
| `?created=1` success banner | `GET /admin/announcements?created=1` admin | Korean success string | Korean success banner text present in response | **Pass** |
| `?deleted=1` success banner | `GET /admin/announcements?deleted=1` admin | Korean success string | Korean success banner text present in response | **Pass** |
| `?statusUpdated=1` success banner | `GET /admin/announcements?statusUpdated=1` admin | Korean success string | Korean success banner text present in response | **Pass** |
| `?error=forbidden` banner | `GET /admin/announcements?error=forbidden` admin | Korean error string | Korean error banner text present in response | **Pass** |
| `?error=invalid_announcement` banner | `GET /admin/announcements?error=invalid_announcement` admin | Korean error string | Korean error banner text present in response | **Pass** |
| `?error=invalid_images` banner | `GET /admin/announcements?error=invalid_images` admin | Korean error string | Korean error banner text present in response | **Pass** |
| `?error=invalid_organization` banner | `GET /admin/announcements?error=invalid_organization` admin | Korean error string | Korean error banner text present in response | **Pass** |

**Server action invocation (browser required - blocked for curl):**

| Scenario | Why blocked | Verified by |
|---|---|---|
| `createAnnouncement` - UUID/URL guards, cleanup on failure | Next.js Turbopack action protocol not curl-compatible | Code trace (prior section) |
| `updateAnnouncementStatus` - non-UUID `announcementId` -> `invalid_announcement` | Same | Code trace |
| `deleteAnnouncement` - non-UUID `announcementId` -> `invalid_announcement` | Same | Code trace |
| `cleanupAnnouncementImagePaths` - `announcementExists` guard | Same | Code trace |
| `purgeOrphanAnnouncementImages` result structure (`ok/aborted/listingFailures`) | Same; also requires real Storage access | Code trace + TypeScript build |
| Orphan cleanup destructive alert rendering | Requires triggering failure state in running browser session | Manual |
| Image upload -> create -> Storage object saved | Requires browser File API + Supabase anon key auth | Manual |

### Supabase Migration History Status

18 local migration files exist as of 2026-05-19. All 18 match remote history. Migration history is current.

- 16 local migration files matched the remote history table as of 2026-05-17.
- 2 corrective migrations pushed 2026-05-19: `202605190001_harden_announcement_images_rls.sql`, `202605190002_restrict_announcement_image_filenames.sql`.
- The active Storage INSERT policy is the hardened `202605190002` policy: 3-segment path, both UUID segments validated by regex, filename length 3-160, alphanumeric start/end.
- 6 comment-only placeholder files remain in `supabase/migrations/` to preserve the audit trail of the original old-style version names. They contain no SQL and will never cause schema changes.
- Full migration CLI guidance is in `docs/engineering/07-environment-setup.md` under "Supabase Migration CLI".

### QA Scope Summary: Done vs Deferred (2026-05-20)

This table separates what has been verified from what requires a human QA engineer in a real browser session. Code trace and HTTP-level verification are insufficient substitutes for browser E2E; they are listed separately.

| Verification item | Code trace | HTTP E2E (curl) | Browser E2E | Deferred / formal QA |
|---|---|---|---|---|
| Page load access control (admin / staff / unauth) | Pass | Pass | Pass | None |
| Banner rendering for all error/success params | Pass | Pass | Not re-run in browser | Low |
| Announcement create with images (TC-01) | Pass | Not run | Not run | QA engineer |
| Partial upload failure cleanup (TC-02) | Pass | Not run | Not run | QA engineer |
| Server validation failure cleanup (TC-03) | Pass | Not run | Not run | QA engineer |
| Permission failure cleanup (TC-04) | Pass | Not run | Not run | QA engineer |
| Duplicate `announcementId` protection (TC-05) | Pass | Not run | Not run | QA engineer |
| `updateAnnouncementStatus` UUID guard (TC-06) | Pass | Not run | Not run | QA engineer |
| `deleteAnnouncement` UUID guard (TC-07) | Pass | Not run | Not run | QA engineer |
| Orphan cleanup success path (TC-08) | Code trace only | Not run | Not run | QA engineer |
| Orphan cleanup listing-failure abort (TC-09, TC-10) | Code trace only | Not run | Not run | QA engineer + Supabase admin |
| Multi-device popup dismissal sync | Not applicable | Not run | Not run | Formal QA (staging, multiple devices) |
| Cross-role multi-user announcement visibility | Pass | Not run | Not run | Formal QA (staging) |
| `seed-login` dev-route production guard | Pass | Not run | Re-verified locally | None |

Full checklist with steps, evidence rules, and exit criteria: `docs/planning/07-qa-checklist-announcement-images.md`.

## In Progress

### Phase 13: QA and Internal Rollout

Active as of 2026-06-03. See `docs/planning/13-qa-checklist.md` for the live checklist and release-readiness summary.

Key remaining tasks before full internal rollout:

- Browser E2E verification on real devices (iPhone, Android, desktop).
- Run `scripts/dev/beds24-backfill-room-master.sh` in production to switch calendar empty count from provisional to authoritative.
- Confirm all invited staff have completed onboarding before first operational use.

### Known deferred items (post-MVP backlog)

- ~~Hard-delete confirmation UX for lost-found and maintenance records.~~ Resolved 2026-06-04 — see completed items.
- Beds24 inventory API sync for automatic room master classification without backfill.
- In-app map integration (Google Maps deeplink present; embedded map not implemented).
- ~~i18n tooling enforcement (manual review currently; no lint-time hardcoded-string detection).~~ Resolved 2026-06-08 — see completed items (CJK hardcoded-string guard).

## Remaining MVP Phases

Completed phases (all done criteria met):

- Cleaning workflow (Phase 7)
- Announcements (Phase 9)
- Order requests (Phase 8, order slice — 2026-06-01)
- Notifications (Phase 11) — order-processed dispatch implemented (2026-06-03); task reminder/activity, suggestion, attendance, and important-announcement alerts expanded through 2026-06-24; `/mobile/notifications` now renders the live bell feed; `schemaUnavailable` fallback remains in place.
- Export flows (Phase 12) — CSV export for reservations, cleaning, maintenance, lost-found, orders; UTF-8 BOM; RFC 5987 filename.
- User profile and directory (Phase 6) — `/account`, `/mobile/directory` (phone shortcut), `/admin/users/[id]`.

Substantially complete (remaining items noted):

- Lost item + maintenance requests (Phase 8 lost/maintenance slices); image upload done; hard-delete confirmation added to admin detail pages (2026-06-04).
- Reservation calendar (Phase 10); mobile + admin view done; room master authoritative mode requires Beds24 inventory backfill (`scripts/dev/beds24-backfill-room-master.sh`).

Next up:

1. QA and internal rollout (Phase 13) — in progress.

## Release Readiness Summary (2026-06-03)

### Passed

| Area | Status |
|---|---|
| `npm run lint` | 0 errors, 2 warnings (non-blocking): unused `options` in `middleware.ts`; `@next/next/no-img-element` in `order-item-row.tsx` (blob preview) |
| `npm run build` | passes (TypeScript type error fixed in this cycle) |
| Auth / onboarding | legacy magic-link + profile completion + invite code join are implemented; 2026-06-18 auth reset still pending in code |
| Mobile shell | pull-to-refresh, scroll-aware chrome, side menu, capsule tabs |
| Home dashboard | KPI counts, active task, today activity, error/empty separation |
| Calendar — mobile | 14-day room timeline, lists mode, month nav, building picker, realtime |
| Calendar — admin | month grid, property filter, check-in/out lists, CSV export |
| Cleaning workflow | smart list, building grouping, cascading selects, timer, completion |
| Cleaning → linked requests | lost-found and maintenance auto-fill from active session |
| Lost-found requests | create, detail, admin list/detail, status management, images |
| Maintenance requests | create, detail, admin list/detail, status management, images |
| Order requests | create, approve, process (delivery date + range), close, CSV export |
| Order → notification | `order_processed` notification dispatched on status = ordered |
| Announcements | create/publish/archive, images, popup, 7-day hide, comments, read tracking |
| Notifications | list, unread badge, mark read, mark all read; graceful fallback if migration missing |
| CSV export | 5 resources (reservations, cleaning, maintenance, lost-found, orders); UTF-8 BOM |
| Profile / account | name, phone, language editing (theme editing removed — light-mode-only) |
| Staff directory | mobile `/mobile/directory` with phone call shortcut |
| Admin user management | list, detail, role/status update, `/admin/users/[id]` |
| i18n (ko/ja/en) | all production-visible surfaces covered |
| Supabase RLS | org-scoped isolation, role-based server-side enforcement |
| Remote DB migrations | all 34 migrations applied (verified 2026-06-03) |

### Fixed in This QA Cycle

| Issue | Fix |
|---|---|
| TypeScript build failure (`process-webhook-booking.ts:539`) | Explicit type annotation added |
| Home quick action "주문" linked to request list instead of order form | Now links to `/mobile/orders/new` |
| `delivery_date` column missing from remote DB | Migration applied via Supabase MCP |
| `delivery_start_date` / `delivery_end_date` missing from remote DB | Migration applied via Supabase MCP |
| `next.config.ts` ESM error (`__dirname` not defined) | Removed unnecessary `turbopack: { root: __dirname }` block (2026-06-08) |
| Hardcoded Korean strings in cleaning linked forms | `"건물 정보 없음"` / `"룸 정보 없음"` moved to `src/lib/i18n.ts` (ko/ja/en) (2026-06-08) |
| i18n tooling enforcement missing | CJK hardcoded-string guard added (`src/lib/__tests__/no-hardcoded-i18n.test.ts`); `npm run check:i18n` alias added (2026-06-08) |
| i18n guard directives blanked before detection (block/JSX comment forms silently not honored) | Directive matching moved to the raw source line; CJK detection still uses the comment-blanked view. Added `scanSource` unit tests for line/block/JSX directive forms (2026-06-08) |
| i18n guard directives matched by simple substring (string literals and code tokens could accidentally suppress scanning) | Directives now recognized only inside actual comment content via `lineHasDirective` / `sourceHasFileDirective`; regression tests added for string-literal and code-token non-suppression; suite now 64 tests total (2026-06-08) |

### Dark mode removed — app is light-mode-only (2026-06-08)

Dark mode is deferred until after the official launch (decision log "Theme Modes" / "Theme Preference" superseded). For the MVP and internal rollout, Foldy is light-mode-only. Removal was end-to-end, not a disable:

- **Styling**: all `dark:` Tailwind utilities removed across 34 files (≈577 tokens); the `:root.dark` / `:root[data-theme="dark"]` and `@media (prefers-color-scheme: dark)` blocks removed from `src/app/globals.css`. Light `:root` variables are unchanged, so the intended light appearance is preserved.
- **State / persistence**: `themePreference` removed from `SessionUser`/profile selects in `src/lib/session.ts`; `data-theme` attribute and `dark` class removed from `src/app/layout.tsx`; theme write removed from `src/app/account/actions.ts` and `src/app/api/dev/seed-login/route.ts`; unused `theme_preference` column dropped from the `src/app/admin/users` select; `src/lib/theme.ts` deleted.
- **UI controls**: theme `<select>` removed from `/account`; theme toggle + `localStorage` (`stayops.theme`) + `applyTheme`/`matchMedia` removed from `src/components/foundation-preview.tsx`.
- **i18n**: `common.theme` and the `themes` (system/light/dark) blocks removed from all three locales in `src/lib/i18n.ts`.
- **Database (out of scope, documented)**: `public.theme_preference` enum and `profiles.theme_preference` (`not null default 'system'`) remain in the already-applied migration `202605090001_initial_foundation.sql`. The app no longer reads or writes the column; new rows take the default. The column is harmless leftover state; schema removal is deferred to avoid a risky destructive migration on the live DB and because no corrective-migration is needed for the app to be light-mode-only. `src/types/database.ts` keeps the field so the generated types stay accurate to the real schema.
- **iOS browser chrome tint (2026-06-22)**: because the app is light-mode-only, `viewport.themeColor` in `src/app/layout.tsx` is declared for **both** `light` and `dark` schemes with the **same ivory `#f7f4ee`**, so iOS Safari's status bar / URL toolbar stay unified with the app's ivory chrome even when the system is in dark mode. iOS ignores a single themeColor in dark mode and falls back to black system chrome, leaving the top status bar and bottom URL toolbar black; an explicit (identical) dark variant forces the light design's chrome in both schemes. Not a design change; `mobile-shell.tsx` safe-area handling is untouched. (In-app browsers like KakaoTalk/Instagram ignore theme-color and are out of scope.)

### Open Risks

| Risk | Severity | Mitigation |
|---|---|---|
| Browser E2E not performed | Medium | Run manual golden-path check before first staff use |
| Calendar empty count is provisional | Low | Run `scripts/dev/beds24-backfill-room-master.sh` to resolve |
| ~~Admin orders link to mobile layout~~ | Resolved 2026-06-04 | Admin order detail page added at `/admin/orders/[id]` |
| ~~No hard-delete confirmation for requests~~ | Resolved 2026-06-04 | Admin lost-found and maintenance detail pages now require confirmation before permanent deletion |
| ESLint warnings (2) | Low | Non-blocking: `middleware.ts` unused `options`; `order-item-row.tsx` `<img>` vs `next/image` |

### Items Not Tested (requires real browser session)

- Actual server action execution (create/update mutations)
- PWA install on iOS/Android
- Multi-language rendering in production environment
- Push notification delivery (not yet implemented)
- Real Beds24 webhook end-to-end with live reservation changes

### Release Recommendation

**Status: Conditionally approved for limited internal rollout**

No critical code-level blockers remain. Build passes, all DB migrations are applied, and business logic has been verified by code trace. Browser E2E verification (actual form submissions, device behavior) is still pending and must be completed before Phase 13 closes.

Controlled rollout may begin once the pre-rollout steps below are done. Phase 13 remains open until manual browser verification is confirmed and the first staff batch is onboarded.

Required before first staff use:

1. Run `scripts/dev/beds24-backfill-room-master.sh` (switches calendar to authoritative empty count).
2. Perform a manual browser golden-path pass: login -> cleaning start/complete -> order request -> admin approves and processes order -> mobile user sees notification.
3. Invite first staff batch via `/admin/users/invites`.

See `docs/planning/13-qa-checklist.md` section 12 for the full verification scope breakdown.

## Important Rules

- Do not add visible UI strings outside localization dictionaries.
- Update relevant Markdown docs whenever behavior changes.
- Keep permissions enforced on the server/database side.
- Keep Korean, Japanese, and English support from the first implementation.
- Run `npm run lint` and `npm run build` after changes.

- Global mobile shell unified (updated 2026-05-28, icon updated 2026-06-04): `MobileShell` now owns the shared mobile chrome and navigation behavior: custom two-line hamburger menu trigger with a shorter bottom line (left), centered Foldy wordmark, profile avatar link (right), scroll-aware top chrome, 78%-width slide-out side menu, and floating liquid-glass capsule bottom tabs. The base mobile surface is pure white; Liquid Glass is applied selectively rather than globally. `title` prop remains an `aria-label` on `<main>` (no visual rendering from shell). All mobile routes inherit the shell without page-file changes.

## 2026-05-22 Sync Update

- Mobile shell is now fully unified across all `MobileShell` pages.
  - Left: custom two-line hamburger menu trigger (shorter bottom line)
  - Center: Foldy wordmark
  - Right: profile avatar link
  - Menu behavior: 78%-width left slide-out side menu with main-screen push and dim overlay
  - Top chrome behavior: hides on downward scroll and returns on upward scroll
  - Bottom navigation: floating liquid-glass capsule overlay
- The previous non-responsive menu icon issue is resolved by the side menu behavior.
- Request image attachment slice is completed:
  - Lost-item and maintenance request forms support up to 5 images
  - Request image validation and detail rendering are active on both mobile and admin surfaces
- Announcement mobile visual consistency is finalized:
  - `/mobile/announcements` list cards aligned with current liquid-glass spacing and metadata rhythm
  - `/mobile/announcements/[id]` detail/read blocks aligned with the same surface hierarchy
  - centered popup modal CTA hierarchy aligned with the current mobile design rules


## 2026-05-22 Phase 10 Progress Update

- Phase 10 (Reservation Calendar/Beds24) started.
- Schema foundation completed in this cycle:
  - `supabase/migrations/202605220001_reservations.sql` added
  - `reservation_status` enum + `reservations` table + RLS/indexes/constraints added
  - `src/types/database.ts` updated with `public.reservations` and `reservation_status`
- Next immediate step: implement Beds24 webhook endpoint and reservation upsert flow.

## 2026-05-22 Beds24 Webhook Progress

- Reservation schema foundation is now connected to an ingest endpoint.
- Added `POST /api/beds24/webhook` to receive Beds24 reservation payloads and upsert into `reservations`.
- Next step: align payload field mapping with the final Beds24 webhook sample and enable production webhook settings.

## 2026-05-22 Mobile Calendar Baseline

- `/mobile/calendar` route implemented at `src/app/mobile/calendar/page.tsx`.
- Organization-scoped reservation query for the current JST month window.
- Cancelled reservations excluded from all counts and the reservation list.
- Today summary counts:
  - Check-ins today: `check_in_date = today`
  - Check-outs today: `check_out_date = today`
  - Staying today: `check_in_date <= today AND check_out_date > today` (checkout-day guests are not counted as in-house)
  - Empty today: provisional, derived from the set of rooms observed in the current month's reservations minus the occupied rooms; requires room master data for accuracy
- Monthly reservation list: sorted by check-in date, each row shows guest name, property/room, date range, status badge.
- Reservation status badge localization complete: raw DB enum values (`confirmed`, `checked_in`, `checked_out`, `cancelled`, `no_show`) are now mapped to user-language labels via `dictionary.admin.reservationStatusLabels` (ko/ja/en). Fallback to raw value on unknown status.
- Month bounds computed from JST date using `Intl.DateTimeFormat` with `Asia/Tokyo` timezone (no `new Date(toLocaleString())` hack).
- `activeItem="calendar"` set in MobileShell; calendar tab is correctly highlighted.
- Calendar interaction/design slice integrated from approved references (system-adapted):
  - Overview mode: 14-day room timeline with sticky room column + horizontal date axis + source-colored reservation bars
  - Lists mode: Check-in today / Check-out today / Staying today operational lists
  - Reservation detail: tapping a reservation bar or list item opens a bottom-sheet detail modal
- Month navigation added on calendar overview header:
  - `month=YYYY-MM` query controls the selected month
  - Prev/next buttons update month and reload month-scoped reservation data

**Deferred to next Phase 10 slices:**

- Month navigation controls (prev/next month) with server-side re-fetch
- Precise empty/available count (requires room master table)
- Admin reservation calendar or list view
- Beds24 webhook production alignment and field mapping finalization

## 2026-05-23 Phase 10 Follow-up (Current Turn)

- Mobile calendar tab interaction consistency updated:
  - Tab row now supports three explicit modes: Calendar / Lists / Map.
  - Map mode is currently placeholder-only and shows clear "not yet integrated" guidance.
- Reservation detail bottom-sheet action policy implemented:
  - `Message Guest`: disabled fallback + explanatory hint (integration pending).
  - `Manage Booking`: disabled fallback + explanatory hint (integration pending).
  - Phone field now supports explicit copy/call actions with graceful fallback when number is missing.
- Empty accuracy prep is now visible and documented in-product:
  - Lists mode shows provisional empty count + warning text.
  - Formula remains reservation-observed-room-based, not room-master-authoritative.
  - Room master integration remains a planned TODO for precise empty/availability metrics.

## 2026-05-23 i18n Repair

- Fixed mixed-language UI caused by the main dictionary falling back to English for Korean/Japanese users.
- `src/lib/i18n.ts` now applies Korean and Japanese overrides across the currently implemented app surfaces, including auth, onboarding, account, admin users/settings, mobile home, cleaning, requests, reservation calendar, roles, and common shell labels.
- `npm run lint` and `npm run build` pass after the repair.

## 2026-05-24 i18n Follow-up Fix

- Login error rendering no longer exposes raw query tokens like `missing_email`; `/auth/login` now maps known auth errors through localized dictionary copy and falls back to a generic localized sign-in error.
- Admin organization settings no longer render raw `organization_status` enum values directly; organization badges now use localized labels for `active`, `suspended`, and `archived`.
- In-app browser QA confirmed localized login rendering for `ko`, `ja`, and `en`. Protected admin/mobile routes currently redirect unauthenticated access to `/auth/login`; because the local dev seed-login endpoint is disabled in this environment, those screens were validated through code-path review instead of signed-in browser traversal.

## 2026-05-23 Japanese i18n Completeness Pass

Systematically added missing Japanese translations that caused English fallback in production UI:

- `admin.settings` full block: admin settings pages were showing English.
- `admin.users.errors` + `admin.users.success`: member management error/success messages.
- `requestImages` full block: lost item + maintenance image upload UI (7 strings).
- `mobile.snapshotTitle` + `mobile.snapshotDescription`: mobile home operational status card.
- `cleaning.duration`, `cleaning.noSessions`, `cleaning.staff`, `cleaning.status`: cleaning session list/table.
- `cleaning.lostReported`, `cleaning.maintenanceReported`, `cleaning.errors`: linked workflow toast and errors.
- `lostFound.cancelConfirm`, `confirmSubmit`, `confirmationTitle`, `lostFound.errors`: linked form confirmation modal.
- `maintenance.cancelConfirm`, `confirmSubmit`, `confirmationTitle`, `maintenance.errors`: same pattern.
- `onboarding.errors`: onboarding flow validation messages.

After this pass, all three locales (ko/ja/en) cover the same production-visible UI surfaces. English (`en: {}`) continues to use the FALLBACK_DICTIONARY directly. `npm run lint` and `npm run build` pass.

## 2026-05-24 Final i18n QA / session.platformOrganization`r

- Local QA populated the dev-only seed-login credentials in .env.local for subsequent manual use on this machine.
- Authenticated verification in this turn used direct Supabase session cookies against the running dev server, confirming that ko, ja, and en render consistently on /admin/users, /admin/settings/organization, /mobile/calendar, /mobile/cleaning, and /mobile/requests.

Performed a full screen-by-screen i18n QA: `/auth/login`, `/onboarding`, `/account`, `/admin/settings/organization`, `/admin/users`, `/mobile/calendar`. No hardcoded English strings or raw enum values found in any of these pages.

One remaining gap identified: `session.platformOrganization` was missing from `localeOverrides.ja`, causing Japanese platform admins to see "Platform" (English) instead of "?쀣꺀?껁깉?뺛궔?쇈깲". Fixed by adding `session: { platformOrganization: "?쀣꺀?껁깉?뺛궔?쇈깲" }` to `localeOverrides.ja` in `src/lib/i18n.ts`.

i18n risk is now zero for all implemented production-visible surfaces. `npm run lint` and `npm run build` pass (30 routes).

## 2026-05-24 Empty Today — Provisional/Authoritative Structural Prep (first pass)

- Confirmed: room master table (`rooms` / `properties`) does not yet exist in any migration. `reservations.room_label` and `reservations.property_name` are free-text fields with no FK to a room master.
- `Empty today` calculation remains **provisional** (no room master data to switch to).

### Code changes

- `src/components/calendar/mobile-calendar-view.tsx`:
  - Extracted inline `provisionalEmptyCount` useMemo into a named `computeEmptyToday()` helper function outside the component.
  - `computeEmptyToday(roomMasterRooms, stayingToday, allReservations)` returns `{ count, isProvisional }`. When `roomMasterRooms` is a non-empty array, uses authoritative total-rooms-minus-occupied formula; otherwise falls back to provisional observed-rooms formula.
  - Added `roomMasterRooms?: string[]` prop to `MobileCalendarViewProps`. Currently `undefined` (no room master). Future: pass active room labels from a rooms table query.
  - Empty today card in Lists mode conditionally renders amber warning style + `emptyAccuracyHint` text only when `isProvisional: true`. Neutral card when authoritative — no UI or i18n changes needed at switch time.
  - TODO comment left in `computeEmptyToday()` pointing to `docs/product/06-property-room-model.md`.

**Note:** In this first pass, `rooms` (the Overview room axis) was still using reservation-observed rooms regardless of `roomMasterRooms`. See follow-up section below.

## 2026-05-24 Empty Today — Follow-up Code Review Fixes (second pass)

### Issues fixed

1. **Login redirect lost `month` query param** — `/mobile/calendar?month=2026-07` on unauthenticated access now redirects to `/auth/login?next=%2Fmobile%2Fcalendar%3Fmonth%3D2026-07`. `searchParams` is now resolved in the same `Promise.all` as session/onboarding checks, so the month param is available before the redirect. Invalid `month` values are excluded from the `next` param via the existing `isValidMonth()` guard. `src/app/mobile/calendar/page.tsx`.

2. **Room axis was inconsistent with `roomMasterRooms`** — The `rooms` useMemo in `MobileCalendarView` previously always derived the room list from reservation data. Now it uses `roomMasterRooms` when provided, falling back to observed rooms otherwise. This eliminates the "count authoritative, room axis provisional" split — both `computeEmptyToday()` and the Overview room axis now use the same source. `src/components/calendar/mobile-calendar-view.tsx`.

### Component-level status (after both passes)

| Behavior | `roomMasterRooms` undefined (current) | `roomMasterRooms` provided (future) |
|---|---|---|
| Overview room axis | Observed rooms from reservations | All active rooms from room master |
| Empty today count | Provisional (observed - occupied) | Authoritative (total - occupied) |
| Amber warning card | Shown | Hidden |
| Accuracy hint text | Shown | Hidden |

### Page-level status

- `src/app/mobile/calendar/page.tsx` does **not** pass `roomMasterRooms` — rooms/properties table does not exist yet.
- The entire calendar remains provisional until the rooms table is implemented and queried here.

### Authoritative switch procedure (future — one-time wiring)

1. Implement rooms/properties table per `docs/product/06-property-room-model.md`.
2. Query active room labels for the org server-side in `src/app/mobile/calendar/page.tsx`.
3. Pass `roomMasterRooms={activeRoomLabels}` to `<MobileCalendarView>`.
4. Both the Overview room axis and `computeEmptyToday()` switch to authoritative branch automatically.
5. Amber card + hint disappear. No UI, i18n, or component changes needed.

`npm run lint` and `npm run build` pass.

## 2026-05-24 Empty Today — Code Review Follow-up 2 (third pass)

### Issues fixed

1. **authoritative 판정 기준 수정** (`roomMasterRooms !== undefined` 으로 전환)
   - 이전: `roomMasterRooms && roomMasterRooms.length > 0` → room master 연결됐으나 active room 0개인 경우 provisional fallback으로 떨어지는 버그
   - 수정: `roomMasterRooms !== undefined` → `undefined`만 "미연결" 의미, `[]`는 "연결됨 + 0개 (authoritative zero-room)"
   - 변경 위치: `computeEmptyToday()` + `rooms` useMemo 양쪽 동일 기준 적용
   - `roomMasterRooms = []` 일 때 결과: empty count = 0, isProvisional = false, room axis = 빈 목록 (amber 카드 미표시)

2. **onboarding까지 `month` 보존** (로그인 → onboarding → 캘린더 복귀 전 흐름)
   - `src/app/mobile/calendar/page.tsx`: `state.status !== "ready"` 분기에서 `/onboarding?next=<encodedCalendarPath>` 로 redirect
   - `src/app/auth/login/page.tsx`: authenticated-but-not-ready 상태에서 `/onboarding?lang=<locale>&next=<encodedCalendarPath>` 로 redirect 하도록 수정
   - `src/app/onboarding/page.tsx`: `next?: string` prop 추가, `safeNext` 검증 (상대 경로 + `://` 미포함 + `//` 미포함), `completeProfile`/`joinOrganizationWithInviteCode` 두 form에 `<input name="next" type="hidden">` 삽입
   - `src/app/onboarding/page.tsx`: unauthenticated 재진입 시에도 onboarding 내부 `next`를 다시 로그인 페이지로 감싸 전달
   - `src/app/onboarding/actions.ts`: `sanitizeNext()` 헬퍼 추가 (동일 검증 로직), `completeProfile`에서 성공 시 `next || getDefaultRouteForRole(role)`, membership-pending 재진입 시 `next` 보존, `joinOrganizationWithInviteCode`에서 성공 시 `next || getDefaultRouteForRole(role)`

### `month` 보존 흐름 최종 상태

| 단계 | URL | month 보존 여부 |
|---|---|---|
| 비인증 접근 | `/mobile/calendar?month=2026-07` | — |
| login redirect | `/auth/login?next=%2Fmobile%2Fcalendar%3Fmonth%3D2026-07` | ✓ |
| login page -> onboarding | `/onboarding?lang=ko&next=%2Fmobile%2Fcalendar%3Fmonth%3D2026-07` | ✓ |
| auth callback | → `/mobile/calendar?month=2026-07` | ✓ |
| onboarding 필요 | `/onboarding?next=%2Fmobile%2Fcalendar%3Fmonth%3D2026-07` | ✓ (이번 턴 수정) |
| onboarding 비인증 재진입 | `/auth/login?next=%2Fonboarding%3Flang%3Dko%26next%3D%252Fmobile%252Fcalendar%253Fmonth%253D2026-07` | ✓ (이번 턴 수정) |
| onboarding 완료 (직접) | → `/mobile/calendar?month=2026-07` | ✓ (이번 턴 수정) |
| onboarding profile만 저장 후 membership 대기 | `/onboarding?next=%2Fmobile%2Fcalendar%3Fmonth%3D2026-07` | ✓ |
| membership 완료 | → `/mobile/calendar?month=2026-07` | ✓ |

**edge case (허용):** `joinInviteCode` 헬퍼 내부 error redirect (`/onboarding?error=invalid_invite` 등)는 `next`를 보존하지 않음. 이 경우 onboarding 오류 정정 후 기본 route로 이동. month 복귀 실패는 오류 케이스이므로 허용.

`npm run lint` and `npm run build` pass (30 routes).

## 2026-05-24 Phase 10 — properties/rooms 스키마 도입 + calendar 연결

### 추가된 것

- **`supabase/migrations/202605240001_properties_rooms.sql`**: `properties` + `rooms` 테이블, 3개 새 enum (`property_type`, `property_status`, `room_status`), 양쪽 모두 RLS + updated_at 트리거 + 인덱스 포함.
- **`src/lib/rooms.ts`**: `BEDS24_INACTIVE_MIN_STAY_THRESHOLD = 50`, `isInactiveBeds24Room()`, `getActiveRoomLabels()` — Beds24 활성 room 필터를 캡슐화한 헬퍼 모듈.
- **`src/types/database.ts`**: `properties`, `rooms` 테이블 타입과 `property_status`, `property_type`, `room_status` enum 추가.
- **`src/app/mobile/calendar/page.tsx`**: `getActiveRoomLabels()` 를 reservations 쿼리와 병렬 호출 후 `roomMasterRooms` prop 전달. 이제 page가 완전히 연결됨.

### authoritative 전환 현황

| `roomMasterRooms` 값 | 의미 | Overview room axis | Empty today | amber 카드 |
|---|---|---|---|---|
| `undefined` | 테이블 미연결 / 비어 있음 | 예약 관측 rooms | provisional | 표시 |
| `["A", "B", ...]` | 활성 room master 데이터 존재 | master rooms | authoritative | 숨김 |

- rooms 테이블이 비어 있으면 `getActiveRoomLabels()` 가 `undefined` 반환 → provisional 유지.
- rooms 데이터가 채워지면 자동으로 authoritative 전환 — 코드 변경 불필요.
- Beds24 safety guard: `external_minimum_stay` 가 `NULL` 인 Beds24 rows는 active/inactive 판정 불가로 간주하여 active room list에서 제외.

`npm run lint` and `npm run build` pass.

## 2026-05-24 Phase 10 — Beds24 webhook property/room sync 구현

### 추가된 것

- **`supabase/migrations/202605240002_beds24_sync_indexes.sql`**:
  - `properties`: `UNIQUE (organization_id, name)` constraint 추가
  - `rooms`: `rooms_beds24_ext_room_id_idx` partial unique index 추가 (beds24 + external_room_id 조합)
- **`src/lib/beds24/room-sync.ts`** 신규 생성:
  - `classifyBeds24Room(minimumStay)` — `null | >= 50` → inactive, `< 50` → active
  - `extractBeds24RoomSyncFields(payload)` — minimumStay 포함 5개 필드 추출 (다중 key alias 지원)
  - `syncBeds24PropertyAndRoom(organizationId, fields, supabase)` — property/room upsert 오케스트레이터
- **`src/app/api/beds24/webhook/route.ts`** 업데이트:
  - 필수 필드 검증 통과 후 → property/room sync → reservation upsert 순서
  - sync 실패는 로그만, reservation upsert는 계속
  - response에 `roomSync` 메타데이터 추가

### 설계 결정 요약

| 항목 | 결정 |
|---|---|
| property upsert key | prefer `(organization_id, external_provider, external_property_id)`; fallback to `(organization_id, name)` only when external property ID is missing |
| room upsert key | `(organization_id, room_label)` unique constraint (기존) |
| inactive room 저장 정책 | 저장하되 `status = 'inactive'` — 추적성 유지, active list에서 제외 |
| minimum_stay NULL 처리 | `inactive` 처리 — unknown을 active inventory에 포함시키지 않음 |
| sync 실패 시 reservation | 차단 안 함 — 로그만 남기고 계속 진행 |

### authoritative 전환 상태

| 단계 | 상태 |
|---|---|
| Schema (properties/rooms 테이블) | ✓ 완료 |
| Active room filter helper (`src/lib/rooms.ts`) | ✓ 완료 |
| Calendar wiring (`page.tsx`) | ✓ 완료 |
| Webhook → properties/rooms 적재 | ✓ 완료 (이번 턴) |
| 첫 webhook 수신 후 authoritative 전환 | 자동 — 코드 변경 불필요 |

`npm run lint` and `npm run build` pass.

### Follow-up fix (same day)

- `getActiveRoomLabels()` now treats `0 active rooms` as authoritative zero-room state when room-master rows already exist.
- Result:
  - `undefined` = no room-master rows yet → provisional
  - `[]` = room master connected, but all current rows inactive/filtered → authoritative zero-room state
  - non-empty array = authoritative active-room state
- This prevents the calendar from falling back to reservation-observed rooms and re-exposing inactive Beds24 room IDs.

## 2026-05-24 Phase 10 — Beds24 v2 Payload 정밀화 + E2E 검증 구조

### 확인된 Beds24 v2 Booking Webhook 필드명

| Beds24 v2 native 필드 | 의미 | 비고 |
|---|---|---|
| `bookId` | 예약 ID | `apiReference` / `id` 대신 v2 native |
| `propId` | property ID (정수) | `propertyId` alias도 지원 |
| `propName` | property 이름 | payload에 없을 수 있음 |
| `unitId` | unit/room ID (정수) | `roomId` alias도 지원 |
| `unitName` | unit/room 이름 | payload에 없을 수 있음 |
| `firstNight` | 첫 번째 숙박일 | = check-in date (같은 날짜) |
| `lastNight` | 마지막 숙박일 | **≠ check-out date** |
| `referer` | 채널/소스 | "Booking.com", "Airbnb", "Direct" 등 |
| `guestFirstName` | 성 | `firstName` alias도 지원 |
| `guestLastName` | 이름 | `lastName` alias도 지원 |

### 핵심 날짜 변환 규칙 (검증됨)

```
checkOutDate = lastNight + 1 calendar day
```

- `lastNight = "2026-06-04"` → `check_out_date = "2026-06-05"`
- Beds24에서 lastNight은 숙박 마지막 날 밤. 체크아웃 아침 = lastNight + 1일
- 잘못 처리하면 check_out_date 1일 오차 발생 → 캘린더 점유 계산 오류
- 구현: `lastNightToCheckout()` in `src/app/api/beds24/webhook/route.ts`
  - UTC date string (YYYY-MM-DD) 파싱 → `Date.UTC(y, m-1, d+1)` → ISO slice
  - `lastNight` 먼저 시도 → 없으면 `checkOut`/`departure` fallback

### 중요한 gap: minimumStay는 booking webhook에 없음

- **Beds24 v2 booking webhook payload에는 `minimumStay` 필드가 포함되지 않는다.**
- `minimumStay`는 Beds24 inventory API (`GET /v2/inventory/rooms`)의 room 설정값.
- booking 이벤트는 예약 정보만 전달 — room 설정(min stay, rates, restrictions)은 포함하지 않음.

**결과:**

- webhook으로 sync된 room rows는 항상 `minimumStay = null` → `classifyBeds24Room(null) = "inactive"`
- `getActiveRoomLabels()`는 classified row가 하나도 없으면 `undefined` 유지
- 즉 booking webhook만으로 생성된 Beds24 room rows는 provisional 해제를 유발하지 않음
- 캘린더는 webhook만으로는 authoritative 모드로 전환되지 않음

**해결 방법 (미구현, 향후 작업):**

Beds24 Inventory API를 별도 호출하여 `external_minimum_stay` 컬럼을 업데이트해야 함:
```
GET /v2/inventory/rooms?propId={propId}
→ rooms[].minimumStay
→ UPDATE rooms SET external_minimum_stay = minimumStay WHERE organization_id = ? AND room_label = ?
```
이 업데이트 후 `getActiveRoomLabels()`가 active rows를 반환하면 캘린더가 자동으로 authoritative 모드로 전환됨.

### 코드 변경 내용

**`src/app/api/beds24/webhook/route.ts`:**

- `lastNightToCheckout()` 함수 추가 — UTC 파싱 후 +1일 변환
- checkOut 날짜 추출: `lastNight` 먼저 시도 (변환 포함), fallback으로 `checkOut`/`departure` 등
- checkIn 날짜: `firstNight` / `first_night` alias 추가
- property: `propName` / `prop_name` / `propId` / `prop_id` alias 추가
- room: `unitName` / `unit_name` / `unitId` / `unit_id` alias 추가
- source: `referer` alias 추가 (Beds24 v2 native channel 필드)
- bookingId: `bookId` / `book_id` alias 추가
- guestName: `guestFirstName` / `guestLastName` alias 추가
- numeric booking status support:
  - `0` -> `cancelled`
  - `1`, `2`, `3`, `-2` -> `confirmed`
  - `statusText` / `statusName` / `bookingStatusText` alias 우선 해석

**`src/lib/beds24/room-sync.ts`:**

- `extractBeds24RoomSyncFields()` property/room alias 확장:
  - property: `propName`, `prop_name`, `propId`, `prop_id` 추가
  - room: `unitName`, `unit_name`, `unitLabel`, `unit_label`, `unitId`, `unit_id` 추가
- NOTE 주석 추가: "minimumStay는 booking webhook에 없음 — inventory API 별도 호출 필요"

**`src/lib/beds24/inventory-sync.ts`:**

- current-date Beds24 inventory lookup 추가
- `propId` 기준 `/inventory/rooms/calendar` 호출 시도
- `minimumStay`를 `rooms.external_minimum_stay`에 저장
- `status`를 active/inactive로 재분류
- `external_room_id` 기준 매칭

### authoritative 전환 상태 (updated)

- booking webhook only:
  - `properties / rooms / reservations` 적재 가능
  - `minimumStay` 없으면 provisional 유지
- booking webhook + inventory sync success:
  - `external_minimum_stay` 채워짐
  - `getActiveRoomLabels()`가 classified active rows 반환 가능
  - `/mobile/calendar` authoritative 전환 가능

### 2026-05-25 remote verification

- Remote Supabase project `sspdgzkytkpmquqsfaup` confirmed missing the 2026-05-24 room-master migrations at the start of this turn.
- Applied remote migrations:
  - `properties_rooms`
  - `beds24_sync_indexes`
  - `beds24_property_external_key`
- After remote apply, local sample webhook POST succeeded against `/api/beds24/webhook`:
  - `roomSync.propertyId` returned a real UUID
  - `roomSync.roomId` returned a real UUID
  - `roomSync.roomStatus` = `inactive`
  - `inventorySync` initially skipped on missing env, then retried after env setup
- SQL verification on the remote DB confirmed the webhook-created `rooms` row exists:
  - `external_room_id = 67890`
  - `external_minimum_stay = null`
  - `status = inactive`
- Current blocker to full authoritative verification:
  - initial blocker was invalid Beds24 token, but this was resolved later the same day with a valid long-life token
  - real `properties?includeAllRooms=true` calls now succeed and expose `roomTypes[].minStay`
  - real same-day `inventory/rooms/calendar` calls still return `calendar: []`, so calendar endpoint remains fallback-only for now
- Follow-up hardening applied same day:
  - inventory sync now supports `BEDS24_API_REFRESH_TOKEN` in addition to `BEDS24_API_TOKEN`
  - `GET /authentication/token` access-token refresh is handled server-side with in-memory caching
  - skipped reasons now distinguish missing env, invalid refresh token, invalid access token, and generic HTTP failures
  - property sync now attaches real `external_property_id` onto an existing name-matched property row instead of failing on unique-name collisions
  - real-ID webhook replay (`Arakicho A`, `propId=176430`, `unitId=383971`) verified:
    - `inventorySync.matchedRooms = 1`
    - `inventorySync.updatedRooms = 1`
    - resulting room row: `room_label = 201`, `external_room_id = 383971`, `external_minimum_stay = 1`, `status = active`
  - mobile route safety fix:
    - platform-admin sessions without an organization context now redirect from `/mobile*` to `/admin`
    - this prevents `organization_id = "platform"` from reaching reservations/rooms queries and causing 500s
  - `getActiveRoomLabels()` no longer depends on complex PostgREST `.or()` chains
    - the function now loads the org room rows once and classifies active/classified rows in application code
  - development-only verification added for final calendar QA:
    - `/mobile/calendar?debug=rooms` renders a dev-only room-source card in local development
    - staff-session verification confirmed `mode = authoritative_active`
    - active room labels included `201`
  - follow-up operational tooling added:
    - `backfillBeds24InventoryMinimumStay()` can iterate existing Beds24-linked properties and re-run inventory minimum-stay sync
    - `POST /api/dev/beds24/backfill-inventory` is now available for localhost-only reclassification runs behind `ENABLE_LOCAL_DEV_TOOLS=true` and `x-beds24-webhook-secret`
    - `scripts/dev/beds24-backfill-inventory.sh` provides a repeatable local trigger so existing rows do not need to wait for a fresh booking webhook before authoritative classification is refreshed
  - full room-master bootstrap path added:
    - `POST /api/dev/beds24/backfill-room-master` imports all Beds24 properties and roomTypes from `GET /properties?includeAllRooms=true`
    - default target is all active organizations (optionally `?organizationId=<uuid>`)
    - `scripts/dev/beds24-backfill-room-master.sh` provides a repeatable local trigger

### Sample Fixture Files (개발 전용)

- `scripts/dev/beds24-webhook-sample.json` — Booking.com 채널 v2 payload 샘플 (propName, unitName 포함)
- `scripts/dev/beds24-webhook-airbnb-sample.json` — Airbnb 채널 v2 payload 샘플 (이름 필드 없이 ID만)
- `scripts/dev/beds24-webhook-test.sh` — curl로 로컬 dev 서버에 테스트 POST하는 스크립트

사용법:
```bash
BEDS24_WEBHOOK_SECRET=<secret> bash scripts/dev/beds24-webhook-test.sh
```

두 샘플 모두 `minimumStay` 필드 없음 — 실제 webhook payload에 없는 것을 의도적으로 반영.

`npm run lint` and `npm run build` pass.

## 2026-05-26 Phase 10 — 예약 fetch window 운영 기준으로 수정

### 문제 정의

기존 `/mobile/calendar` page.tsx는 `selectedMonth` 기준 1개월 범위만 쿼리했음:

```
check_in_date  < nextMonthStart   (선택 월의 다음달 1일)
check_out_date >= monthStart      (선택 월 1일)
```

결과:
- 현재 월(5월)을 보는 동안 6월 예약이 전혀 조회되지 않음
- 운영 기준인 "현재월 + 다음월 2개월 뷰"와 불일치

### 수정 내용

**`src/app/mobile/calendar/page.tsx`:**

- `[year, month]` / `nextMonthStart` 변수 제거 (selectedMonth 기반 — 더 이상 불필요)
- 운영용 fetch window를 `today` 기준으로 별도 계산:
  - `currentJstMonth = today.slice(0, 7)` — 오늘이 속한 월
  - `operationalMonthStart = "YYYY-MM-01"` — 현재월 1일
  - `operationalWindowEnd = "YYYY-MM-01"` — 다다음달 1일 (exclusive)
- reservations query를 운영 window로 교체:
  - `check_in_date < operationalWindowEnd`
  - `check_out_date >= operationalMonthStart`
- `roomSourceDebug`에 `fetchWindow: { from, to }` 필드 추가 (dev debug용)

**`src/components/calendar/mobile-calendar-view.tsx`:**

- `roomSourceDebug` 타입에 `fetchWindow?: { from: string; to: string }` 추가
- debug 카드에 `fetch: YYYY-MM-DD → YYYY-MM-DD` 한 줄 추가

### 최종 fetch window 규칙

| 항목 | 값 |
|---|---|
| `operationalMonthStart` | 오늘이 속한 월의 1일 (JST 기준) |
| `operationalWindowEnd` | 다다음달 1일 (exclusive) |
| 대상 예약 | 현재 투숙 중 + 이번달 + 다음달 |
| selectedMonth와의 관계 | 독립 — UI 탐색용, fetch 범위에 영향 없음 |

### UI 의미 정리

| 탭/섹션 | 기준 |
|---|---|
| Overview (바 렌더링) | `selectedMonth` 기준 날짜축 — 선택 월만 그림 |
| 바 데이터 source | 2개월 운영 fetch 결과 (selectedMonth 무관) |
| Lists — Check-in Today | `today` 기준 (선택 월 무관) |
| Lists — Check-out Today | `today` 기준 (선택 월 무관) |
| Lists — Staying Today | `today` 기준 (선택 월 무관) |
| Empty Today / Occupied | `today` 기준 (선택 월 무관) |

### 현재 제한사항 (문서화)

- 사용자가 운영 window 밖의 월(예: 7월 이후)로 이동하면 Overview 바가 빈 상태로 표시됨.
- MVP는 full historical/future browser가 아님. 이 제한은 의도적으로 남김.
- 제품 문서 "current month + next 2 months"는 aspirational 요구사항이며, 현재 MVP 구현은 current month + next month (총 2개월)임.

`npm run lint` and `npm run build` pass.

## 2026-05-26 Phase 10 — 월 탐색 범위 밖(Out-of-Window) 예약 비노출 및 안내 개선

### 문제 정의

- 사용자가 운영 fetch window(현재월+다음월, 총 2개월) 밖인 월(예: 7월)로 이동했을 때, 6월 말 체크인 후 7월 투숙이 지속되는 예약의 일부가 7월 화면에 부분 노출되는 현상이 있었음.
- 이는 사용자에게 "7월 예약 전체가 정상 조회되는 중이나 다른 예약이 없는 상태"라는 오해를 줄 위험이 큼.

### 수정 내용 (Option A 채택)

- **`src/components/calendar/mobile-calendar-view.tsx`:**
  - `isOutOfWindow` 판단 로직 구현: `selectedMonth`가 현재월(JST)과 다음월이 모두 아니면 범위 밖으로 감지.
  - `effectiveReservations = isOutOfWindow ? [] : reservations` 파생 상태 적용. 범위 밖에서는 캘린더 그리드(`activeInRange`) 및 오늘의 리스트(`checkInsToday`, `checkOutsToday`, `stayingToday`)에 사용하는 예약 데이터를 의도적으로 빈 배열로 완전 격리하여 부분 데이터 노출을 원천 방지함.
  - `mode === "overview"` 렌더링 수정: 네비게이션 헤더는 유지하되, 달력 그리드 영역 대신 다국어 경고 안내 카드 노출.
  - `mode === "lists"` 렌더링 수정: 범위 밖 진입 시 리스트 영역 대신 동일한 다국어 경고 안내 카드 노출.
  - `roomSourceDebug` 컴포넌트의 유니코드 `→` 화살표 구분자가 환경에 따라 깨져 보이는 문제를 해결하기 위해 표준 `->`로 정리하고 `(exclusive)` 표기를 명확히 함.
- **`src/app/mobile/calendar/page.tsx`:**
  - 다국어 키인 `calendarOutOfWindowTitle` 및 `calendarOutOfWindowBody`를 뷰의 `copy` Prop에 주입.
- **`src/lib/i18n.ts`:**
  - 한국어(`ko`), 일본어(`ja`), 영어(`en` / `FALLBACK_DICTIONARY`)에 새로운 경고용 안내 제목 및 본문 번역 키 추가.

`npm run lint` and `npm run build` pass.

## 2026-05-26 Phase 10 — 코드리뷰 잔여이슈 정리 (P2/P3 완결)

### P2: 서버 단 out-of-window query skip

**문제:** `selectedMonth`가 운영 window 밖이어도 서버에서 reservations query가 항상 실행된 뒤 클라이언트에서 빈 배열로 처리했음 → 불필요한 DB 조회.

**해결:**
- `src/app/mobile/calendar/page.tsx`: `nextJstMonth` + `isOutOfWindow` 계산을 Supabase client 생성 전에 배치. `isOutOfWindow === true`이면 reservations query 완전 skip, `reservations = []` 초기화. `getActiveRoomLabels`는 out-of-window 여부와 무관하게 항상 호출 (debug 정보 일관성 + room-source 상태 유지).
- `roomSourceDebug`에 `reservationsQuery: "skipped" | "executed"` 필드 추가. `?debug=rooms` dev mode에서 쿼리 실행 여부 확인 가능.

### P2: 클라이언트 isOutOfWindow 판단 단일화

**문제:** `mobile-calendar-view.tsx`에서 `isOutOfWindow` useMemo가 서버 계산과 동일한 로직을 중복 실행 → 단일 source 아님.

**해결:**
- `src/components/calendar/mobile-calendar-view.tsx`: `MobileCalendarViewProps`에 `isOutOfWindow: boolean` prop 추가. 기존 `isOutOfWindow` useMemo 제거. 서버에서 전달된 값을 그대로 사용.
- `effectiveReservations = isOutOfWindow ? [] : reservations` 방어 가드는 유지 (서버가 이미 `[]`를 전달하지만 명시적 의도 표현).
- `roomSourceDebug` 타입에 `reservationsQuery?: "executed" | "skipped"` 추가.

### P3: 문서 어휘/범위 정합성 정리

**확정 정책 (변경 없음):** 2개월 운영 window (현재월 + 다음월). out-of-window 월은 서버 단에서 query skip + UI 안내 배너.

**문서 변경:**
- `docs/product/15-reservation-calendar.md`: Out-of-Window Policy 설명을 서버 query skip 반영하여 업데이트. "Future / Post-MVP: Extending the Window" 섹션 신설 — 3개월 이상 확장은 별도 product 결정이 필요한 post-MVP 항목임을 명시.
- `docs/engineering/06-implementation-plan.md`: Phase 10 Remaining을 "MVP backlog"와 "Post-MVP / Optional"로 분리. "Extend fetch window to 3 months (aspirational)" 항목을 MVP backlog에서 분리하여 post-MVP 섹션으로 이동.
- 두 문서 모두 현재 확정 2개월 정책과 향후 확장 backlog를 별도 섹션으로 분리하여 혼동 제거.

### 수정 파일

- `src/app/mobile/calendar/page.tsx` — 서버 단 isOutOfWindow + query skip + isOutOfWindow prop 전달
- `src/components/calendar/mobile-calendar-view.tsx` — isOutOfWindow prop 수신 + useMemo 제거 + roomSourceDebug 타입 확장
- `docs/product/15-reservation-calendar.md` — Out-of-Window Policy 업데이트 + Post-MVP 섹션 추가
- `docs/engineering/06-implementation-plan.md` — Phase 10 Remaining 분리 + 이번 턴 변경사항 추가
- `docs/planning/06-current-status.md` — 이번 턴 변경사항 추가

`npm run lint` and `npm run build` pass.






## 2026-05-26 Mobile Calendar Building Filter (implemented)

- `/mobile/calendar` now renders building filter chips from active room-master/reservation data.
- Building selection is stored in `property` query and preserved while moving month prev/next.
- Room timeline axis and lists are filtered consistently by selected building.
- Current UI building order is pinned for operations:
  - 아라키초A, 아라키초B, 가부키초, 다카다노바바, 오쿠보A, 오쿠보B, 오쿠보C

## 2026-05-26 Real Reservation Bars Bootstrap

- Added a dev bootstrap path to populate real reservation bars immediately:
  - `POST /api/dev/beds24/backfill-reservations`
  - fetches Beds24 bookings for current+next month operational window
  - upserts into `reservations` so `/mobile/calendar` shows real bars without waiting for webhooks

## 2026-05-26 Calendar load hardening (active rooms only)

- `/mobile/calendar` reservation mapping now filters by active `roomMasterRooms` in authoritative mode.
- Operational effect: buildings with dual Beds24 room-id sets (e.g. 아라키초A/가부키초/오쿠보C) only show reservations tied to the active room-id set (`minimumStay < 50`).

## 2026-05-27 Documentation Governance Update

- Team rule is now explicit: when project behavior/policy changes, related Markdown docs must be updated first (or at minimum closed in the same cycle before completion).
- Coding rule is now explicit: implementation must follow the defined project workflow, not bypass it for speed.
- Source docs updated in this cycle:
  - `docs/planning/05-ai-collaboration-rules.md`
  - `docs/planning/04-project-workflow.md`
  - `docs/product/16-mobile-navigation.md`
  - `docs/product/15-reservation-calendar.md`

## 2026-05-26 Room label canonicalization (ops-specific)

- Added property-aware room-label canonicalization for mobile calendar rendering.
- Canonicalization is display-level only; active/inactive room-id eligibility still follows room master (`minimumStay < 50`).
- Effect: duplicate room-id aliases no longer split one physical room into multiple rows.

## 2026-05-26 Room-key collision fix

- Fixed mobile calendar building filter bug where same canonical room labels across different buildings collided (`roomLabel` key-only mapping).
- Calendar now uses property-scoped canonical room sets (`property -> [rooms]`) to render room axis.
- Result: Arakicho A/B no longer hide rooms due to cross-building key overwrite.

## 2026-05-26 Reservation room-label recovery

- Added room-label recovery logic when reservation `room_label` is polluted (e.g. `1`, property name).
- Recovery order: reservation room label -> raw payload unit/room name -> raw payload unit/room ID (`external_room_id`) -> single-room fallback.
- Recovered labels are validated against active room-master labels per property before rendering.

## 2026-05-26 Arakicho A inactive-alias overlap fix

- Root cause: inactive room-id aliases (e.g. `201_2`) were allowed to fall back through digit-collapsed labels (`201`) after canonicalization, so inactive reservations could render on the active room row and look overlapped.
- Fix: keep Arakicho A/B display canonicalization collapsed to the physical room label (`201_2` -> `201`), but in authoritative mode require reservation payload `roomId`/`unitId` to exist in the active room catalog before it can render.
- Result: inactive alias rows do not appear, and inactive room-id reservations no longer merge into active rows.

## 2026-05-26 Arakicho A 201 overlap root-cause fix

- Root cause: legacy/manual test rows for `Taro Yamada` had `room_label = 201` and no raw Beds24 room identity, so they bypassed external room-id validation and rendered under the real `Marc Sofilos` booking on the same row/date range.
- Fix: in authoritative mode, reservation rendering no longer trusts DB `room_label` alone. A reservation must resolve through raw payload room identity (`roomId`/`unitId`) or payload display label that matches the active room catalog.
- Result: raw-payload-less legacy seed rows no longer overlap real Beds24 bookings in the mobile calendar.

## 2026-05-26 Phase 10 — 오늘 날짜 하이라이트 정렬 수정 + auto-scroll

### 원인
본문 컨테이너에 `p-1`(4px 수평 패딩)이 있어 room row 내부 좌표가 4px 우측으로 어긋남 → 헤더 today 셀과 본문 today stripe의 x가 불일치.

### 수정
- 본문 컨테이너 `p-1` → `py-1`: 수평 패딩 제거로 헤더 셀 x와 바/하이라이트 x 완전 정렬
- `dates.indexOf(today)` → `dates.findIndex((date) => date === today)`: 의도 명확화
- 가로 스크롤 컨테이너에 `ref={scrollRef}` 추가
- `useEffect` auto-scroll 구현:
  - 의존 배열: `[mode, isTodayInView, todayIndex, selectedMonth, selectedProperty]`
  - `mode !== "overview"` 이거나 `!isTodayInView` 이면 no-op
  - `Set<string>` 기반으로 `selectedMonth:selectedProperty` key 추적 → 세션 내 같은 조합은 1회만 실행
  - `scrollLeft = max(0, todayIndex - 1) * DAY_WIDTH`: 전날도 함께 보이도록 1일 앞에서 시작
- `useEffect`, `useRef` import 추가

수정 파일: `src/components/calendar/mobile-calendar-view.tsx`

`npm run lint` and `npm run build` pass.

## 2026-05-26 Phase 10 — today 정렬 기준 단일화 + source canonical + Beds24 운영 문서 보강

### 1) 모바일 캘린더 today 정렬 기준 단일화

- `src/components/calendar/mobile-calendar-view.tsx`
  - 날짜 열 기준폭 단일화: 헤더 날짜 셀과 본문 highlight/bar 계산이 모두 `DAY_WIDTH`를 사용하도록 정리.
  - `todayIndex` 계산을 `dates.findIndex((date) => date === today)`로 명시.
  - 헤더/본문 모두 `index * DAY_WIDTH` 좌표를 공유하도록 구성.
  - 룸 라벨 고정열은 `ROOM_LABEL_WIDTH` 상수로 분리하고, 스크롤 영역은 date-grid 좌표계만 사용하도록 명확화.
  - overview 최초 진입 auto-scroll은 기존 정책 유지:
    - target index: `max(todayIndex - 1, 0)`
    - scroll left: `targetIndex * DAY_WIDTH`
    - `selectedMonth:selectedProperty` 조합당 1회만 실행.

### 2) Beds24 reservation source canonicalization (중복 방지)

- 새 helper: `src/lib/beds24/source-normalization.ts`
  - `booking`, `booking.com`, `Booking.com` -> `Booking.com`
  - `airbnb`, `Airbnb` -> `Airbnb`
  - `api`, `API` -> `API`
  - 그 외 -> `trim` 원본 유지
- 적용:
  - `src/lib/beds24/reservations-backfill.ts`
  - `src/app/api/beds24/webhook/route.ts`
- 효과: upsert conflict key `organization_id, source, source_reservation_id`의 source 축 흔들림 완화.

### 3) Beds24 linked properties + webhook/backfill 역할 문서 보강

- `docs/engineering/01-beds24-integration.md`
  - linked properties 기본 비활성 리스크 명시
  - 토큰 체크리스트 추가:
    - bookings
    - bookings-personal
    - inventory
    - properties
    - Allow linked properties
  - 웹훅(실시간 반영) vs 백필(초기 적재/누락 복구/운영 구간 재동기화) 역할 분리
  - 예약 누락 시 점검 순서(토큰 scope -> webhook -> backfill) 추가
- `docs/engineering/07-environment-setup.md`
  - Beds24 token scope 체크리스트에 linked properties 항목 포함
  - 토큰 갱신 직후 검증 포인트 추가:
    - `GET /v2/properties?includeAllRooms=true` linked property 노출 확인
    - 운영 overlap bookings 조회에서 linked property 예약 노출 확인
    - 누락 시 코드보다 token scope(`Allow linked properties`) 우선 점검

## 2026-05-26 Beds24 webhook vs backfill 책임 분리 명문화

- MVP 신뢰 모델:
  - webhook = 실시간 반영 레이어 (신규/변경/취소 이벤트 freshness)
  - backfill = 보정 레이어 (초기 적재 + 누락 복구 + 운영 overlap 재동기화)
  - 캘린더 완전성은 webhook 단독으로 100% 보장하지 않으며 backfill이 필수
- 장애 대응 분기:
  1. linked properties 포함 token scope 확인
  2. 최신 예약 누락이면 webhook 경로 우선 점검
  3. 과거/겹침 구간 누락이면 backfill overlap/pagination 우선 점검

## 2026-05-26 Beds24 치명 이슈 3건 보강

### 1) backfill pagination partial failure 비성공 처리

- `src/lib/beds24/reservations-backfill.ts`
  - `nextPageLink` 체인 중간 페이지 실패 시 단순 `break`로 부분 row를 성공 처리하지 않도록 수정.
  - 반환 타입에 `partial`, `failedPageUrl` 추가.
  - partial일 때는 rows를 성공 처리하지 않고 skipped reason에 partial failure를 포함.
- `src/app/api/dev/beds24/backfill-reservations/route.ts`
  - 응답에 `mode: success | partial_failure | no_data` 추가.
  - partial failure는 `ok: false`로 노출하여 운영자가 정상 성공으로 오해하지 않게 함.

### 2) webhook numeric room_label 오염 차단

- `src/app/api/beds24/webhook/route.ts`
  - payload room label 후보에서 `unitId`/`unit_id`/`roomId`/`room_id` 제거.
  - numeric ID-like label은 room sync 입력에서 제거해 room master 오염 차단.
  - existing room lookup(`external_room_id`)이 있으면 해당 `room_label` 사용.
  - lookup/label 모두 없을 때도 reservation upsert는 유지(안전 fallback label + raw payload 저장), room master 신규 오염 row는 생성하지 않음.
- `src/lib/beds24/room-sync.ts`
  - `extractBeds24RoomSyncFields().roomLabel`에서 numeric-ID fallback 제거.

### 3) source canonical policy 확장

- `src/lib/beds24/source-normalization.ts`
  - known canonical 추가: `Direct`, `Agoda`.
  - unknown source도 casing 정규화하여 dedupe key 흔들림 완화(`foo`/`FOO`/`Foo` 통합).
- backfill/webhook 모두 동일 helper를 계속 사용.

### 추가 sanity check 결과

- `reservations-backfill.ts`: `externalRoomId`는 여전히 `roomId` 우선, `unitId` fallback 유지.
- `recoverReservationsRoomLabels()`: 여전히 `roomId` 우선, `unitId` fallback 유지.
- 캘린더 UI 파일 변경 없음 (`mobile-calendar-view.tsx` 영향 없음).

## 2026-05-26 Phase 10 — 모바일 캘린더 overview 가독성 개선 + 오늘 날짜 하이라이트

### 변경 내용

**`src/components/calendar/mobile-calendar-view.tsx`:**

- 행 높이 `h-8`(32px) → `h-10`(40px): 헤더, 룸 라벨, 예약 행 모두 동일하게 적용
- 최대 높이 `max-h-[460px]` → `max-h-[560px]`: 행이 커진 만큼 보이는 룸 수 유지
- 날짜 헤더 폰트 `text-[10px]` → `text-[11px]`: 날짜 숫자 가독성 향상
- 룸 라벨 폰트 `text-[11px]` → `text-xs`(12px), `text-muted-foreground` → `text-foreground/70`: 대비 향상
- 예약바 `top-1 h-6`(24px) → `top-1.5 h-7`(28px): 게스트 이름 잘림 감소, 여백 확보
- **오늘 날짜 세로 하이라이트**: `today` prop(server에서 Asia/Tokyo 기준 계산) 기반 — 클라이언트에서 재계산 없음
  - 헤더 오늘 셀: `bg-orange-200/50 text-orange-600 font-bold` (dark: `bg-orange-500/25 text-orange-400`)
  - 본문 각 룸 행: `pointer-events-none absolute` div로 `bg-orange-200/30` (dark: `bg-orange-500/15`) 스트라이프 — 예약바 DOM 앞에 배치하여 예약바가 위 레이어로 렌더됨

`npm run lint` and `npm run build` pass.

## 2026-05-26 Phase 10 — 월 마지막 날짜 예약바 off-by-one 수정

### 원인

`mobile-calendar-view.tsx`에서 바 width 계산의 end clamp 값이 `rangeEnd = dates.at(-1)` (inclusive 마지막 날, 예: "2026-05-31")이었음. `check_out_date`는 exclusive semantics인데 `end = min(checkOutDate, "2026-05-31")` 처리하면 `widthDays = May31 - May29 = 2`가 되어 31일 칸이 렌더에서 누락됨.

### 수정

- `rangeEnd` 삭제 → `rangeEndExclusive = "${nextMonth}-01"` (예: "2026-06-01")으로 교체
- `activeInRange` 필터: `checkInDate <= rangeEnd` → `checkInDate < rangeEndExclusive`
- 바 width: `end = min(checkOutDate, rangeEnd)` → `endExclusive = min(checkOutDate, rangeEndExclusive)`
- `widthDays = (endExclusive - start) / 1day`

수정 파일: `src/components/calendar/mobile-calendar-view.tsx`

`npm run lint` and `npm run build` pass.

## 2026-05-26 Phase 10 — 아라키초A 예약바 미표시 원인 수정

### 근본 원인

권위 모드(authoritative mode)에서 `resolveReservationCanonicalRoomLabel`이 두 가지 경로에서 실패하여 예약바가 `activeCanonicalRoomSet`에서 탈락했음:

1. **property-name 정규화 실패**: Beds24가 일본어 property name(예: "荒木町A")을 전송하면 `getCanonicalPropertyName()`이 인식하지 못해 `"荒木町A"`를 그대로 반환 → `canonicalRoomLabelsByProperty["荒木町A"]` = undefined → `allowed = new Set()` → 모든 `allowed.has()` 체크 실패.

2. **externalRoomId 글로벌 fallback 부재**: property-name mismatch로 `externalRoomToCanonicalByProperty[wrongKey]`도 실패 → 4단계 resolver 모두 실패 → 최종 `fromReservation` 반환 (property를 모르면 room label 정규화도 틀림) → `activeCanonicalRoomSet.has()` false → 예약 누락.

### 수정 내용

**`src/lib/room-label-normalization.ts`:**
- 각 property recognizer 함수에 일본어 한자 alias 추가:
  - `isArakichoA`: `"荒木町a"` 추가
  - `isArakichoB`: `"荒木町b"` 추가
  - `isKabukicho`: `"歌舞伎町"` 추가
  - `isTakadanobaba`: `"高田馬場"` 추가
  - `isSano`: `"佐野"` 추가
  - `isOkuboA`: `"大久保a"` 추가
  - `isOkuboB`: `"大久保b"` 추가
  - `isOkuboC`: `"大久保c"` 추가
- `normalizeKey()`가 `.toLowerCase()`를 적용하므로 alias는 소문자 형태로 저장

**`src/app/mobile/calendar/page.tsx`:**
- `globalExternalRoomToCanonical` Map 추가: rooms catalog의 externalRoomId → canonicalRoomLabel 전체 매핑 (property-name 무관, org 전체)
- `resolveReservationCanonicalRoomLabel` step 3에 글로벌 fallback 추가: property-specific lookup 실패 시 globalExternalRoomToCanonical으로 재시도; `allowed.has()` 체크 없음 — catalog가 이미 authoritative
- `payloadUnitName` alias에 `"unitLabel"`, `"unit_label"`, `"room_label"` 추가 (Beds24 payload 필드명 변형 대응)
- 예약 매핑 중복 제거: `mappedReservations` + authoritative 재매핑 패턴 → `filteredRows` + `mapToCalendarItem` 헬퍼 + 단일 `resolved` 패스로 리팩터
- dev-only 서버 진단 로그 추가: `process.env.NODE_ENV === "development"` 블록에서 rawDbCount, afterExclusionFilter, afterMapping, afterActiveFilter, activeCanonicalRoomSet, failedSamples(최대 5개) 를 JSON으로 출력

**`scripts/dev/debug-calendar-recovery-arakicho-a.js`** (신규):
- `.env.local` 파싱 후 Supabase REST API 직접 호출 (npm 의존성 없음)
- 아라키초A 활성 rooms → activeCanonicalSet + externalRoomToCanonical Map 구성
- 해당 운영 window의 아라키초A 예약 목록 조회
- 각 예약에 대해 directMatch(정규화 일치) / globalMatch(externalId 일치) / recovered 결과 출력
- JSON 리포트: succeeded/failed count + failedSamples(최대 10개) + succeededSamples(최대 5개)

### 수정 파일

- `src/lib/room-label-normalization.ts` — 일본어 한자 alias 추가 (8개 함수)
- `src/app/mobile/calendar/page.tsx` — globalExternalRoomToCanonical + 글로벌 fallback + alias 추가 + 리팩터 + dev 로그
- `scripts/dev/debug-calendar-recovery-arakicho-a.js` — 신규 진단 스크립트

`npm run lint` and `npm run build` pass.

## 2026-05-26 Reservation recovery root cause fix

- The reservation recovery path was updated to consume `unitId` as well as `roomId` when repairing broken Beds24 reservation room labels.
- This is required because many real Beds24 bookings in the current account store room identity in `unitId` only.

## 2026-05-26 Phase 10 — Mobile calendar overview grid and bar polish

**Changes in `src/components/calendar/mobile-calendar-view.tsx`:**

- **Vertical grid lines lightened**: `rgba(0,0,0,0.10)` → `rgba(0,0,0,0.06)` — visible but not distracting.
- **Horizontal room row separators added**: `border-b border-border/20` on each room row div (right body) and each room label div (left column). Previously only vertical column dividers existed; horizontal separators now delineate rooms clearly.
- Row gap (`space-y-1`) and container vertical padding (`py-1` / `p-1`) removed from both sides — rows stack directly separated by borders only.
- **Reservation bars pill-shaped**: `rounded-md` → `rounded-full`, size adjusted `top-1.5 h-7` → `top-2 h-6`, padding `px-1` → `px-1.5`. Full capsule shape reduces visual crowding between adjacent bars.

**lint**: clean. **build**: clean.

## 2026-05-26 Phase 10 — Mobile reservation detail modal redesign

- `src/components/calendar/mobile-calendar-view.tsx` reservation detail bottom sheet was redesigned to an information-first Liquid Glass layout:
  - header (status badge, guest name, reservation ID, close)
  - property/room summary cards
  - check-in/check-out timeline card
  - phone/contact card (copy + call actions)
- Removed modal bottom actions:
  - `Message Guest`
  - `Manage Booking`
- Missing-data policy applied:
  - guest count is not rendered when unavailable
  - phone missing state keeps existing localized fallback and disabled actions
  - check-in/check-out times now use operating defaults (`10:00`, `16:00`)
- i18n cleanup (`src/lib/i18n.ts`, ko/ja/en):
  - removed unused message/manage booking keys
  - added modal label keys: check-in, check-out, property, room, reservation ID
- mobile calendar page wiring updated (`src/app/mobile/calendar/page.tsx`) to pass new dictionary keys into `MobileCalendarView` copy props.

## 2026-05-26 Beds24 multi-room reservation persistence

- Same reservation ID may legitimately appear on multiple Beds24 room rows.
- Foldy now persists reservation rows per room assignment, not per reservation ID only.
- Upsert key changed from:
  - `organization_id, source, source_reservation_id`
  to:
  - `organization_id, source, source_reservation_id, room_label`
- Impact:
  - the same guest/reservation can appear on `301` and `401` simultaneously when Beds24 does so
  - mobile overview room timeline will no longer look missing for these cases
  - follow-up UX policy may still be needed for list views if one reservation spans multiple rooms

## 2026-05-26 Beds24 multi-room reservation persistence (compatible rollout)

- Same reservation ID may legitimately appear on multiple Beds24 room rows.
- Because the current DB unique key is still `organization_id, source, source_reservation_id`, Foldy now stores a room-assignment storage key in `source_reservation_id`:
  - `"{originalReservationId}::room::{room_label}"`
- Impact:
  - the same guest/reservation can appear on `301` and `401` simultaneously when Beds24 does so
  - mobile overview room timeline no longer looks missing for these cases
  - UI detail surfaces must display the original reservation ID from raw payload (or de-suffixed value), not the storage key

## 2026-05-26 Beds24 webhook-only freshness + mobile realtime refresh

- Reservation freshness baseline changed to webhook-first in practice and webhook-main in operations.
- `src/components/calendar/mobile-calendar-live-view.tsx` added: subscribes to Supabase Realtime on `public.reservations` filtered by `organization_id`, then debounced `router.refresh()` updates the open mobile calendar automatically.
- `src/app/mobile/calendar/page.tsx` now renders the live wrapper so users no longer need manual reload after a webhook-written reservation change.
- Backfill remains in the repo as a manual/dev recovery path, but it is no longer the intended source of day-to-day freshness.
- Added migration `supabase/migrations/202605260002_enable_reservations_realtime.sql` so `public.reservations` is included in `supabase_realtime` publication.

## 2026-05-26 Beds24 cancelled webhook immediate reflection hardening

- `src/app/api/beds24/webhook/route.ts`
  - status normalization hardened for cancellation-family payloads:
    - numeric text (`"0"`) and channel-specific cancellation text are mapped to `cancelled`
    - `no_show` policy unchanged (kept as `no_show`)
  - cancel-event fallback update path added:
    - when cancel payload does not carry room identity, existing rows are found by original reservation id (`exact` + `::room::` suffix pattern)
    - matched rows are updated to `status='cancelled'` to avoid stale confirmed duplicates
  - minimal dev logging added for cancel processing (`sourceReservationId`, `resolvedRoomLabel`, `mappedStatus`, `updatedRows`)
- `src/components/calendar/mobile-calendar-live-view.tsx`
  - realtime refresh timing hardened:
    - hidden-tab reservation events are queued
    - queued refresh runs immediately when visibility returns to `visible`
    - open calendar still refreshes on `event: "*"` updates without manual reload
- Added dev fixture:
  - `scripts/dev/beds24-webhook-cancelled-sample.json`
- Local webhook verification log confirmed:
  - cancel webhook updated existing reservation row (`updatedRows: 1`)
  - follow-up `/mobile/calendar` server render count decreased (`rawDbCount` 637 -> 636), matching cancellation exclusion policy.

## 2026-06-02 Beds24 webhook/cancel/calendar consistency alignment

- Webhook processing is no longer described accurately as a single large route-only implementation.
- Current structure:
  - `src/app/api/beds24/webhook/route.ts`
    - secret verification
    - body parsing
    - batch payload orchestration
  - `src/lib/beds24/booking-payload.ts`
    - strict backfill extractor
    - relaxed webhook extractor for sparse cancellation payloads
  - `src/lib/beds24/process-webhook-booking.ts`
    - single-booking processing
    - room sync / inventory sync
    - cancelled-booking handling
  - `src/lib/beds24/reservation-lookup.ts`
    - source-agnostic original-booking lookup
    - cancel consistency cleanup
- Cancellation policy update:
  - booking identity is anchored on `toOriginalReservationId(...)`, not on the normalized channel source
  - cancellation lookup must match:
    - exact original booking id
    - `originalId::room::*` room-assignment rows
  - stale active or `(unknown)` duplicate rows are cleaned after cancel processing
- Sparse cancellation webhook update:
  - webhook extraction now accepts cancellation payloads that contain a booking id plus cancellation signals even when stay dates are omitted
  - if no local row exists and the payload is too sparse to create a meaningful cancelled row, the processor returns a successful no-local-row outcome instead of creating a bad duplicate
- Calendar room-axis update:
  - internal room identity and display room label are now separated
  - Arakicho internal keys preserve distinct units such as `301`, `301_2`, `A301`, `A301_2`
  - display rows strip numeric `_N` suffixes only:
    - `402` + `402_2` -> display row `402`
    - `A301` + `A301_2` -> display row `A301`
    - `A301` and `301` remain separate rows
- Clarification:
  - the earlier note saying the DB upsert key changed to `(organization_id, source, source_reservation_id, room_label)` is not the current implementation
  - the effective live strategy is still the compatible rollout:
    - DB uniqueness remains `(organization_id, source, source_reservation_id)`
    - room assignment identity is encoded into `source_reservation_id` as `"{originalReservationId}::room::{room_label}"`

## 2026-05-26 Map tab — building directory + filter chip hide

- `/mobile/calendar` Map tab placeholder replaced with a Liquid Glass building card list (`src/lib/property-map-links.ts`).
- Building filter chip row (`아라키초A / 아라키초B / …`) has been superseded by the dedicated building picker entry screen. The calendar view now shows a compact selected-building card with a change action instead of horizontal chips.
- `src/lib/property-map-links.ts`: `PROPERTY_MAP_META` with 7 buildings, `kind: "hotel" | "house"`, address/URL fields, shared access codes, and optional room access codes.
- i18n: `calendarMapAddressMissing`, `calendarMapOpenInMaps` added to ko/ja/en.
- Airbnb bar color darkened: `bg-rose-400/90`, Booking bar: `bg-cyan-600/85`.

## 2026-05-28 Mobile calendar building picker

- `/mobile/calendar` without a `property` query now opens a building picker grid before showing reservation data.
- The building picker hero uses a Lottie animation asset (`src/assets/building-lottie.json`) instead of a CSS-drawn mascot.
- Selecting a building navigates to `/mobile/calendar?month=YYYY-MM&property=<building>`.
- Okubo properties use a detached-house icon; all other properties use a hotel/building icon.
- The selected-property calendar screen no longer renders the old horizontal building chip row.

## 2026-05-27 Mobile calendar selective Liquid Glass update

- `/mobile/calendar` visual surfaces were upgraded to the current selective Liquid Glass quality level.
- The shared `MobileShell` now provides the pure-white shell, scroll-aware top chrome, slide-out menu, and floating liquid-glass capsule bottom navigation. The `appearance` prop is not used for shell tinting.
- No feature/data/permission logic was changed; this cycle is UI-only.
- `src/components/calendar/mobile-calendar-view.tsx` now uses shared glass surface rules for:
  - segmented mode control and selected-building card
  - overview frame and list cards
  - reservation/map/empty bottom sheets
- Result:
  - stronger cross-tab family consistency
  - improved readability via clearer text contrast and spacing rhythm
  - preserved performance-friendly blur/shadow depth.

## 2026-05-26 Map tab — operational access hub completion

- `src/lib/property-map-links.ts` upgraded to canonical operational metadata model:
  - `address` (ko/ja/en)
  - `googleMapsUrl`
  - `sharedAccess[]`
  - optional `roomAccess[]`
  - `kind` icon hint (`hotel` / `house`)
- Real operational building data reflected for:
  - 아라키초A / 아라키초B / 가부키초 / 다카다노바바 / 오쿠보A / 오쿠보B / 오쿠보C
- `src/components/calendar/mobile-calendar-view.tsx` map UX upgraded:
  - card summary (address + counts) + dedicated "access info" action
  - bottom sheet with:
    - address copy
    - Google Maps open
    - shared access code list + per-code copy
    - room access code list + per-code copy
  - liquid-glass visual continuity maintained with existing mobile calendar style
- icon policy enforced:
  - houses (`오쿠보A/B/C`) use house icon
  - others use building/hotel icon
- map-related i18n keys expanded minimally across ko/ja/en for copy/access sheet labels and copy feedback.

## 2026-05-27 Cleaning card title locale fix

- Root cause: building section headers were localized, but each cleaning/setting card title still rendered `sessionRoomLabel` (canonical Korean-based storage label).
- Fix: `/mobile/cleaning` card title rendering now uses `getLocalizedRoomTitle(canonicalPropertyName, canonicalRoomLabel, copy)` in `src/app/mobile/cleaning/page.tsx`.
- Storage/action compatibility preserved: hidden form `roomLabel` still posts `sessionRoomLabel` to `startCleaningSession`.
- Additional cleanup:
  - `CANONICAL_TO_BUILDING_KEY` values restored from mojibake to proper canonical Korean names.
  - Next-check-in sublabel separator replaced with locale-safe delimiter (`|`) instead of hardcoded broken text.

## 2026-05-27 Mobile cleaning top KPI summary

- `/mobile/cleaning` top card switched from static copy to real-time KPI summary.
- KPI values now render from live data:
  - cleaning targets (`cleaningList.length`)
  - setting targets (`settingList.length`)
  - in-progress sessions (current user's `status=in_progress` count)
- `getCleaningTargets()` is now loaded regardless of active session state so KPI is always visible and consistent.
- Added i18n keys (ko/ja/en): `todayOpsTitle`, `kpiCleaningTargets`, `kpiSettingTargets`, `kpiInProgress`, `operatingDateLabel`.

## 2026-05-27 Remaining follow-up (cleaning queue)

- KPI scope is now org-wide for all three top summary metrics in `/mobile/cleaning`.
- Remaining technical risk reduced: resolver now covers catalog exact, canonical prefix, and normalized legacy aliases, plus dev warning telemetry; however, a small subset of non-deterministic historical labels can still be unresolved and skipped from `processedRoomKeys`.
- Operational follow-up: run `npm run cleaning:normalize-room-labels -- --org=<organization_id> --days=<N>` in dry-run first, then `--apply` to canonicalize old rows and reduce unresolved cases further.

## 2026-05-29 Mobile Home Screen — Error/Empty State Separation + Accessibility Fix

### 문제 정의

`/mobile` 홈 화면의 3개 데이터 섹션(체크인/체크아웃, 활성 청소 작업, 오늘 기록)에서 Supabase 조회 실패와 데이터 없음 상태가 동일하게 처리되고 있었음:
- 조회 실패(네트워크 오류, DB 에러)를 catch한 뒤 빈 값(0건, null, [])을 반환 → UI는 빈 상태로만 표시됨
- `error` 객체를 확인하지 않아 DB 에러가 조용히 묻힘

추가로 체크인/체크아웃 2개 카드 섹션의 `aria-label`이 "Check-ins"(단일 의미)로만 지정되어 있어 섹션 의미와 불일치.

### 수정 내용

**`src/lib/home.ts`:**
- `HomeResult<T>` discriminated union 추가: `{ status: "ok"; data: T } | { status: "empty" } | { status: "error" }`
- `getHomeCheckInOutCounts`: `HomeResult<HomeCheckInOutCounts>` 반환. supabase `error` 존재 → `error`. 성공 → `ok`.
- `getHomeTodayActivity`: `HomeResult<HomeActivityEvent[]>` 반환. 3개 Promise.all 중 하나라도 `error` → `error`. 이벤트 0건 → `empty`. 이벤트 있음 → `ok`.
- `getHomeActiveCleaningSession`: `HomeResult<HomeActiveSession>` 반환. supabase `error` → `error`. 세션 없음 → `empty`. 세션 있음 → `ok`.
- 모든 함수에서 platform org는 DB 쿼리 없이 `{ status: "empty" }` 즉시 반환. catch는 `{ status: "error" }` 반환.

**`src/app/mobile/page.tsx`:**
- 체크인/체크아웃 섹션 `aria-label`: `dictionary.admin.stats.checkIns` → `dictionary.mobile.homeStatsSectionLabel`.
- 3개 섹션 모두 `status` 기반 분기:
  - `"error"` → `homeSectionLoadError` 문구 표시 (섹션 단위, 앱 전체 에러 아님)
  - `"empty"` → 기존 empty 문구
  - `"ok"` → 기존 정상 데이터
- 체크인/체크아웃 error 상태: `col-span-2` 단일 에러 카드로 대체; empty 상태: "—" 표시.

**`src/lib/i18n.ts`:**
- `mobile.homeSectionLoadError` 추가 (ko/ja/en)
- `mobile.homeStatsSectionLabel` 추가 (ko/ja/en)

### 상태 분리 설계

| 함수 | ok | empty | error |
|---|---|---|---|
| `getHomeCheckInOutCounts` | `{ status:"ok", data:{checkIns,checkOuts} }` | platform org | supabase error / throw |
| `getHomeTodayActivity` | `{ status:"ok", data:events[] }` | platform org 또는 이벤트 0건 | 3개 쿼리 중 하나라도 error |
| `getHomeActiveCleaningSession` | `{ status:"ok", data:session }` | platform org 또는 세션 없음 | supabase error / throw |

`npm run lint` and `npm run build` pass.

## 2026-05-29 Mobile Home — Quick Actions 라우팅 연결

### 변경 내용

**`src/app/mobile/page.tsx`:**
- `quickActions` 문자열 배열 → `QuickActionItem[]` 메타 객체 배열로 교체 (`id`, `label`, `href`, `enabled`, `Icon` 포함)
- `enabled: true` 항목: `<Link>` + `<Card>` 구조로 전환 (`transition-opacity active:opacity-70` 탭 피드백 추가)
- `enabled: false` 항목: 클릭 차단, `aria-disabled="true"` / `tabIndex={0}` / `opacity-50` / `cursor-not-allowed` / `select-none` 적용
- 서브 라벨: enabled → `ready`, disabled → `homeQuickActionComingSoon`

**`src/lib/i18n.ts`:**
- `mobile.homeQuickActionComingSoon` 추가 (ko/ja/en)

### Quick Action 매핑

| id | label key | href | enabled |
|---|---|---|---|
| `cleaning` | `quickActions.cleaning` | `/mobile/cleaning` | ✓ |
| `maintenance` | `quickActions.maintenance` | `/mobile/maintenance/new` | ✓ |
| `lostItem` | `quickActions.lostItem` | `/mobile/lost-found/new` | ✓ |
| `order` | `quickActions.order` | `/mobile/requests` | ✓ (주문 화면 미구현 → 요청 목록으로 대체) |

`npm run lint` and `npm run build` pass.

## 2026-05-29 Mobile Requests — 상세 접근 정책 수정 + 카드 레이아웃 개선

### 변경 내용

**상세 페이지 org-scope 전환:**
- `/mobile/requests/lost-found/[id]/page.tsx`: `getMyLostItemById` → `getLostItemById` (org + id 스코프, reporter_name 포함)
- `/mobile/requests/maintenance/[id]/page.tsx`: `getMyMaintenanceReportById` → `getMaintenanceReportById` (동일 패턴)
- 상세 reporter 표시: `session.user.name` → `item/report.reporter_name || "—"` (실제 등록자 이름)

**카드 레이아웃 변경 (requests-filter-view.tsx):**
- 타입: `LostItemRow[]` → `LostItemWithReporter[]`, `MaintenanceReportRow[]` → `MaintenanceReportWithReporter[]`
- `LostFoundCopy` / `MaintenanceCopy` 타입에 `reporter: string` 추가
- 헤더 우측: 날짜(text-[11px]) + 상태 배지 (세로 스택)
- 메타라인: 건물 · 객실 → 건물 · 객실 · 등록자 이름 (날짜 제거, reporter 추가)
- `resolveRequestLocation` 중복 호출 → item당 1회로 통합

`npm run lint` and `npm run build` pass.

## 2026-05-29 Mobile Requests — 전체/내 등록 scope 토글

### 변경 내용

**`src/app/mobile/requests/page.tsx`:**
- `getMyLostItems` → `getOrgLostItems` (전체 org 데이터 fetch, 이미 존재하는 함수)
- `getMyMaintenanceReports` → `getOrgMaintenanceReports`
- `currentUserId={session.user.id}` + scope i18n 키 2개를 `RequestsFilterView`에 추가 전달

**`src/components/requests/requests-filter-view.tsx`:**
- `ScopeFilter = "all" | "mine"` 타입 추가
- `currentUserId: string` prop 추가
- `scopeFilter` state (기본값 `"all"`)
- `scopedLostItems` / `scopedMaintenance`: scope="mine"이면 `reported_by_user_id === currentUserId` 필터 적용, 이후 기존 status 필터 체인
- 필터 컨트롤 첫 행에 scope 토글 추가 (전체/내 등록)
- `FilterLabels` 타입에 `filterScopeMine`, `groupScope` 추가

**`src/lib/i18n.ts`:** `filterGroupScope`, `filterScopeMine` 추가 (ko/ja/en)

`npm run lint` and `npm run build` pass.

## 2026-05-29 Lost-Found + Maintenance — 건물 다국어화 + Maintenance 건물/객실 cascade

### 변경 내용

**`src/lib/room-label-normalization.ts`:** `localizePropertyName(canonicalPropertyName, buildingLabels)` export 추가. `CANONICAL_TO_BUILDING_KEY`로 building key 조회 후 `buildingLabels[key]`(= `dictionary.cleaning.buildingLabels`) 반환, 실패 시 canonical 이름 fallback.

**분실물 폼 (lost-found)**:
- `LostFoundCreateForm` + `LostFoundLinkedForm`: `buildingLabels: Record<string, string>` prop 추가. 건물 버튼/드롭다운 표시에 `localizePropertyName` 적용 (내부 state/submit은 canonical 유지).
- `lost-found/new/page.tsx`: `buildingLabels={dict.cleaning.buildingLabels}` 전달.

**수리 요청 폼 (maintenance) — 신규 건물+객실 cascade 도입**:
- `MaintenanceCreateForm` 전체 재작성: `roomOptions` → `roomCatalog + buildingLabels`. Section 1이 단순 텍스트 입력 → 건물(Building) 드롭다운 → 객실(Room) 드롭다운 cascade로 교체. canonical dedup 동일 적용.
- `MaintenanceLinkedForm` 전체 재작성: `roomOptions` → `roomCatalog + buildingLabels`. Section 1이 잠금 건물+객실 표시로 교체. `canonicalRoom = linkedItem.canonicalRoomLabel` 적용. 건물 표시에 `localizePropertyName` 적용.
- `maintenance/new/page.tsx`: `getActiveRoomCatalogServer` import 추가, catalog 로딩, 새 props 전달. `roomOptions` 제거.

**`src/lib/i18n.ts`:**
- maintenance.form: `building`, `buildingPlaceholder`, `roomPlaceholderSelectBuilding`, `roomPlaceholderSelectRoom`, `noRoomsInBuilding` 추가 (en/ko/ja).
- maintenance.errors: `missing_building`, `invalid_room` 추가 (en/ko/ja).

`npm run lint` and `npm run build` pass.

## 2026-05-29 Lost-Found New — Room Canonical Mapping 정합성 수정

### 문제

`/mobile/lost-found/new` 객실 목록이 `ActiveRoomCatalogItem.roomLabel`(raw DB 라벨) 기준으로 표시/제출되어, 동일 객실의 복수 raw 라벨이 중복 노출되고 캘린더와 불일치.

### 수정 내용

**`src/components/requests/lost-found-create-form.tsx`:**
- `availableRooms` 계산을 `roomLabel` 기준 filter/sort → `canonicalRoomLabel` 기준 dedup + sort로 교체.
- dedup 정책: 첫 등장 우선(캘린더와 동일). 결과 타입 `string[]` (canonical labels).
- 드롭다운 key, 선택값 비교, 클릭 핸들러, 표시 텍스트 모두 `canonicalRoomLabel` 사용.
- 기존 hidden input `roomLabel`은 `selectedRoom` state(이미 canonical)를 그대로 사용 → 서버 액션 계약 유지.

**`src/components/cleaning/lost-found-linked-form.tsx`:**
- `canonicalRoom = linkedItem ? linkedItem.canonicalRoomLabel : defaultRoom` 파생.
- hidden input `roomLabel`, 잠금 표시 라벨, `handleConfirm`의 `formData.set("roomLabel", ...)`, confirm modal 위치 행 모두 `canonicalRoom` 사용.
- 유효성 검사(`!defaultRoom`)는 기존 prop 기준 유지.

### 캘린더와 공유한 매핑 유틸

- `ActiveRoomCatalogItem.canonicalRoomLabel` — `src/lib/rooms.ts`의 `getActiveRoomCatalog`가 계산해 반환하는 canonical 라벨 (이미 캘린더가 room axis dedup에 사용)
- `getActiveRoomCatalogServer` — page에서 catalog 로드 (unchanged)

### raw → canonical → dedupe → display 흐름

```
catalog[].roomLabel (raw DB) 
  → catalogItem.canonicalRoomLabel 
    → dedup by Set<canonicalRoomLabel> (first-wins)
      → sort → display & submit
```

`npm run lint` and `npm run build` pass.

## 2026-05-29 Mobile Home — 업데이트 시각 자동 갱신 + 수동 새로고침 버튼 제거

### 변경 내용

**`src/components/mobile/home-last-updated-clock.tsx`** (신규):
- `"use client"` 컴포넌트. `useState(initialTime)` + `useEffect` 기반 60초 타이머.
- `msToNextMinute = 60000 - (Date.now() % 60000)` 으로 실제 시계 분 단위와 정렬 후 인터벌 시작.
- `getJstHHMM()`: `Intl.DateTimeFormat` Asia/Tokyo HH:MM 포맷 (서버 `formatActivityTimeJst`와 동일 로직).
- `getDictionary(locale)` 클라이언트 측 호출 (순수 함수, 서버 전용 코드 없음).
- 언마운트 시 `clearTimeout` + `clearInterval` cleanup 보장.
- `aria-live="polite"` 적용.

**`src/app/mobile/page.tsx`:**
- `HomeLastUpdatedClock` import 추가.
- 상단 "Last updated / Refresh" div → `<HomeLastUpdatedClock initialTime={lastUpdatedTime} locale={...} />` 교체.
- `homeRefresh`, `homeRefreshAriaLabel` 사용 제거 (버튼 삭제).
- `HomeRefreshButton` import는 유지 (error 상태 재시도 CTA에서 계속 사용).
- `lastUpdatedTime` 계산은 유지 (초기 값 prop으로 전달).

**`src/lib/i18n.ts`:**
- `homeRefresh`, `homeRefreshAriaLabel` 제거 (ko/ja/en).
- `homeRetry`, `homePullToRefresh`, `homeRefreshing`, `homeReleaseToRefresh` 유지.

### 자동 갱신 방식

`HomeLastUpdatedClock`이 마운트되면:
1. `(Date.now() % 60000)` 으로 현재 분의 경과 ms 계산
2. `setTimeout(msToNextMinute)` → 다음 정각 분에 첫 갱신
3. 이후 `setInterval(60000)` 으로 매 분 갱신
4. 서버/API 호출 없음 — `new Date()` + `Intl.DateTimeFormat` 클라이언트 연산만 사용

`npm run lint` and `npm run build` pass.

## 2026-05-29 Mobile Shell — Pull-to-Refresh

### 변경 내용

**`src/components/shell/mobile-shell.tsx`:**
- `useTransition` + `useRouter` 추가.
- 상수: `PULL_THRESHOLD=72`, `MAX_PULL=120`, `RESISTANCE=0.45`, `INDICATOR_REFRESH_H=48`
- 상태: `pullDistanceState`, `isPulling`, `isRefreshPending`(useTransition), `startRefreshTransition`
- refs: `touchStartYRef`, `touchStartXRef`, `isPullingRef`, `pullDistanceRef` — 렌더 외 로직용 ref, 이벤트 핸들러 stale closure 방지
- `syncPullDistance(v)` — ref + state 동시 갱신 헬퍼
- 파생값: `displayH`, `isReadyToRefresh`
- 터치 핸들러: `handleTouchStart`, `handleTouchMove`, `handleTouchEnd`
  - `handleTouchStart`: `scrollTop > 0`이거나 사이드바 열림이면 즉시 리턴. 멀티터치/가로 스와이프 무시.
  - `handleTouchMove`: `scrollTop > 0` 이면 pull 취소. 수직/수평 비교 후 가로 스와이프 무시. `deltaY > 0`이면 `isPullingRef = true`.
  - `handleTouchEnd`: `pullDistanceRef.current >= PULL_THRESHOLD`이면 `startRefreshTransition(() => router.refresh())`.
- 스크롤 컨테이너: `overscroll-y-contain` 추가 (브라우저 기본 PTR 억제), touch 핸들러 연결.
- 인디케이터: 스크롤 컨테이너 첫 자식. `height: displayH px`, `isPulling`일 때 transition 없음(손가락 추적), 아닐 때 `height 200ms ease-out`. 3단계 텍스트: pull / release / refreshing.

**`src/lib/i18n.ts`:** `homePullToRefresh`, `homeReleaseToRefresh`, `homeRefreshing` 추가 (ko/ja/en)

### 제스처 동작 요약

| 항목 | 값 |
|---|---|
| 임계값 (`PULL_THRESHOLD`) | 72 px (터치 원시 거리) |
| 최대 당김 (`MAX_PULL`) | 120 px |
| 저항값 (`RESISTANCE`) | 0.45 → 인디케이터 최대 높이 54 px |
| 새로고침 인디케이터 높이 | 48 px (고정) |
| 트리거 조건 | `scrollTop === 0` + 수직 드래그 + 단일 터치 + dist ≥ 72 |
| 취소 조건 | `scrollTop > 0`, 가로 스와이프, 멀티터치 |
| 중복 실행 방지 | `isRefreshPending` 가드 + `isPullingRef` ref 가드 |
| 적용 범위 | 모든 모바일 페이지 (`MobileShell` 공유) |

`npm run lint` and `npm run build` pass.

## 2026-05-29 Mobile Home — 데이터 신뢰도 UX

### 변경 내용

**`src/components/mobile/home-refresh-button.tsx`** (신규):
- `"use client"` 컴포넌트. `useRouter().refresh()` + `useTransition` 조합으로 `router.refresh()` 호출. 트랜지션 중 `disabled` → 중복 클릭 방지. 상단 새로고침 / 섹션 재시도 두 용도에서 공유.

**`src/app/mobile/page.tsx`:**
- `lastUpdatedTime = formatActivityTimeJst(new Date().toISOString())` — data fetch 직후 서버 렌더 시각 계산 (JST HH:MM).
- 히어로 아래 `[업데이트: HH:MM] [새로고침]` 행 추가.
- 체크인/체크아웃, Active Task, Today's Activity 3개 섹션 `status === "error"` 상태에 `homeRetry` CTA(`HomeRefreshButton`) 추가. empty 상태는 미변경.

**`src/lib/i18n.ts`:** 4개 키 추가 (ko/ja/en): `homeLastUpdated(time)`, `homeRefresh`, `homeRefreshAriaLabel`, `homeRetry`

### 재시도/새로고침 CTA 매핑

| 위치 | 라벨 키 | 동작 | 노출 조건 |
|---|---|---|---|
| 히어로 아래 우측 | `homeRefresh` | `router.refresh()` | 항상 |
| 체크인/체크아웃 섹션 | `homeRetry` | `router.refresh()` | `status === "error"` |
| Active Task 섹션 | `homeRetry` | `router.refresh()` | `status === "error"` |
| Today's Activity 섹션 | `homeRetry` | `router.refresh()` | `status === "error"` |

`npm run lint` and `npm run build` pass.

## 2026-05-29 Mobile Home — CTA 강화

### 변경 내용

**`src/app/mobile/page.tsx`:**

1. **공지 카드**: `<Card>` → `<Link><Card>` 로 전환. href: 공지 있으면 `/mobile/announcements/{id}`, 없으면 `/mobile/announcements`. 카드 하단 우측에 `homeAnnouncementViewDetail` 텍스트 CTA 추가. `aria-label`은 공지 제목 또는 공지 섹션 타이틀로 설정.

2. **Quick Actions**: `QuickActionItem` 타입에 `subLabel: string`, `primary?: boolean` 추가. 청소 액션은 `primary: true` 표시 → 아이콘 `bg-cyan-50 text-cyan-700`, 서브 라벨 `text-cyan-600`, 카드 보더 `border-cyan-100`. 서브 라벨: cleaning → `homeQuickActionStart`, 나머지 → `homeQuickActionGo`.

3. **Active Task empty 상태**: `homeActiveTaskStartCta` 링크(`/mobile/cleaning`) 추가. error 상태에는 CTA 없음.

4. **Today's Activity empty 상태**: `homeActivityStartCta` 링크(`/mobile/cleaning`) 추가. error 상태에는 CTA 없음.

**`src/lib/i18n.ts`:** 5개 키 추가 (ko/ja/en): `homeAnnouncementViewDetail`, `homeQuickActionStart`, `homeQuickActionGo`, `homeActiveTaskStartCta`, `homeActivityStartCta`

### CTA 매핑

| 위치 | 라벨 키 | href | 노출 조건 |
|---|---|---|---|
| 공지 카드 | `homeAnnouncementViewDetail` | `/mobile/announcements/{id}` or `/mobile/announcements` | 항상 |
| Quick Action: cleaning | `homeQuickActionStart` | `/mobile/cleaning` | enabled |
| Quick Action: 나머지 3개 | `homeQuickActionGo` | 각 라우트 | enabled |
| Active Task empty | `homeActiveTaskStartCta` | `/mobile/cleaning` | `status === "empty"` |
| Activity empty | `homeActivityStartCta` | `/mobile/cleaning` | `status === "empty"` |

`npm run lint` and `npm run build` pass.

## 2026-05-29 Mobile Home Activity — Room Label Localization

### 문제 정의

`/mobile` 홈 "오늘 기록" 타임라인의 이벤트 문구 안에서 건물/객실명(`room` 필드)이 DB에 저장된 한국어 canonical 표기(예: "아라키초A 301")로 고정되어 `ja`/`en` 사용자에게도 한국어로 노출되던 문제.

### 수정 내용

**`src/lib/room-label-normalization.ts`:**
- `CANONICAL_TO_BUILDING_KEY` 상수 export 추가: canonical 한국어 property명 → stable i18n building key 매핑
- cleaning page의 동일 상수를 공유 lib으로 단일화

**`src/app/mobile/page.tsx`:**
- `getCanonicalPropertyName`, `CANONICAL_TO_BUILDING_KEY` import 추가
- `localizeRoomLabel(rawRoom, buildingLabels)` 헬퍼 추가:
  - `getCanonicalPropertyName(rawRoom)` → canonical property명 추출
  - `CANONICAL_TO_BUILDING_KEY[canonicalProperty]` → i18n building key
  - `dictionary.cleaning.buildingLabels[buildingKey]` → 로케일 건물명
  - `rawRoom.slice(canonicalProperty.length).trim()` → 객실번호 추출
  - 반환: `"{localizedBuilding} {roomPart}"` 또는 단일룸이면 `"{localizedBuilding}"`
- 활동 타임라인 렌더에서 `event.room` → `localizeRoomLabel(event.room, dictionary.cleaning.buildingLabels)` 변환 후 `getActivityLabel` 호출

### Fallback 규칙

| 순서 | 조건 | 결과 |
|---|---|---|
| 1순위 | building key + locale 라벨 모두 존재 | locale 건물명 + 객실번호 |
| 2순위 | building key 또는 locale 라벨 없음 | rawRoom 그대로 |
| 3순위 | canonical property 인식 불가 | rawRoom 그대로 |

`npm run lint` and `npm run build` pass.

## 2026-06-01 Order Request — 주문처리 용어 통일 및 UX 정리

Term and UX realignment applied across the order request workflow:

### Terminology changes (UI/i18n only)

- "발주 처리" button → **"주문 처리"** (ko) / **"注文処理"** (ja) / **"Process Order"** (en)
- `ordered` status label: "발주됨" → **"주문 처리됨"** (ko) / "発注済み" → **"注文済み"** (ja)
- Success modal: "발주 처리되었습니다" → **"주문 처리되었습니다"** (ko)
- Order form success body: "관리자 승인 후 발주가 진행됩니다" → **"관리자 승인 후 주문이 진행됩니다"** (ko)
- Japanese order form: `successTitle` / `successBody` updated to 注文 terminology

### Error message i18n

- Hardcoded Korean error strings in `OrderActionBar` replaced with i18n props.
- Added keys: `errorInvalidTransition` / `errorSaveFailed` (ko/ja/en) to `mobile.orderDetail`.

### Timeline / status display

- `TIMELINE_STATUSES` in detail page trimmed to 3 steps: `requested → approved → ordered`.
- `received` is excluded from the timeline progress bar (not an active operational step in MVP).
- If `status === "received"` is encountered, it maps to the "ordered" position (fully progressed bar).
- `received` status badge still renders correctly if the record exists in DB.

### Notification policy (documented, not yet implemented)

- When `ordered` status is set: requester receives notification (planned).
- Content: order processing completed.
- Delivery date notification deferred; `delivery_date` field reserved for future use.

### Calendar integration (planned)

- When `ordered` + `delivery_date` is set: calendar entry planned (not implemented).
- See `docs/product/15-reservation-calendar.md` → "Order Delivery Date + Calendar Integration".

### Japanese i18n follow-up (2026-06-01)

Remaining `発注` instances in `src/lib/i18n.ts` replaced with `注文`:

- `localizedNavigationLabels.admin.orders`: `ja: "発注/備品"` → `"注文/備品"`
- `ja.orderForm.title`: `"備品発注の申請"` → `"備品注文の申請"`
- `ja.orderForm.submit`: `"発注をリクエスト"` → `"注文をリクエスト"`
- `ja.quickActions.order`: `"備品発注"` → `"備品注文"`

No 発注/발주 strings remain in `src/`.

Files changed:

- `src/lib/i18n.ts`
- `src/components/requests/order-action-bar.tsx`
- `src/app/mobile/requests/orders/[id]/page.tsx`
- `docs/product/10-order-request-workflow.md`
- `docs/product/14-notification-design.md`
- `docs/product/15-reservation-calendar.md`

No DB schema, RLS, or server action logic changes in this update.

## 2026-06-01 Order Request — closed 상태 타임라인 오표시 수정

Fixed a display issue where `closed` order requests were rendered with a fully-progressed (full blue) timeline bar, creating a false impression of completion for rejected/early-closed requests.

Changes (display only, no DB/API/permission changes):

- `closed` status now renders a **neutral (all-muted) timeline bar** with no steps highlighted.
- The `closed` badge continues to communicate the terminal state.
- `received` behavior unchanged: still maps to the `ordered` progress position (MVP policy).
- `progressStatus` is `null` for closed; `currentIdx = -1` makes all bar segments muted via the existing `i <= currentIdx` guard.
- Label highlight guard updated: `progressStatus !== null && s === progressStatus`.

File changed: `src/app/mobile/requests/orders/[id]/page.tsx`
Doc updated: `docs/product/10-order-request-workflow.md`

## 2026-06-01 Order Request — 배송예정일 입력 구현

Delivery date (`delivery_date`) is now captured when marking an order as "주문 처리됨".

### DB

- `supabase/migrations/202606010002_order_requests_delivery_date.sql`: `ALTER TABLE order_requests ADD COLUMN delivery_date date;` (nullable).
- `src/types/database.ts`: `delivery_date: string | null` added to `order_requests` Row/Insert/Update.

### Server action (`src/actions/orders.ts`)

- `deliveryDate?: string` added to input.
- Validation: when `targetStatus === "ordered"`, `deliveryDate` is required and must be `YYYY-MM-DD` format. Returns `missing_delivery_date` or `invalid_delivery_date` on failure.
- DB update now writes both `status` and `delivery_date` in a single UPDATE when ordering.

### UI modal (`src/components/requests/order-action-bar.tsx`)

- 주문 처리 modal now shows: title ("주문 처리"), body (delivery date prompt), date input (`<input type="date">`).
- Confirm button is disabled until a date is entered.
- Error messages for missing/invalid date are shown inline using i18n strings.
- Approve/Reject flows unchanged.

### Display (`src/app/mobile/requests/orders/[id]/page.tsx`)

- Delivery date card shown below location/requester when `delivery_date` is set.
- Date formatted with `Intl.DateTimeFormat` (locale-aware, TZ-safe local parse).

### List card (`src/components/requests/requests-filter-view.tsx`)

- Orders with `delivery_date` show a secondary meta row: `배송예정 YYYY.MM.DD`.

### i18n (`src/lib/i18n.ts`)

- 7 new keys added to `mobile.orderDetail` (ko/ja/en): `deliveryDateLabel`, `deliveryDatePlaceholder`, `deliveryDateRequired`, `deliveryDateInvalid`, `actionProcessOrderWithDateTitle`, `actionProcessOrderWithDateBody`, `deliveryDateShort`.

### Incidental fix

- `src/components/calendar/mobile-calendar-live-view.tsx`: added missing `calendarTokyoNowLabel` to `MobileCalendarLiveViewProps.copy`.
- `src/app/mobile/calendar/page.tsx`: added missing `calendarBuildingPickerQuestion` to copy object (pre-existing TypeScript error, not related to this feature).

`npm run lint` and `npm run build` pass.

## 2026-06-01 Order Request — Tokyo-timezone display + i18n refinement

Follow-up pass on the delivery date feature:

- `formatDeliveryDate()` in both `[id]/page.tsx` and `requests-filter-view.tsx` now uses `Date.UTC(y, m-1, d, 3, 0, 0)` (03:00 UTC = noon JST) + `timeZone: "Asia/Tokyo"` in `Intl.DateTimeFormat`. This guarantees the stored calendar day is displayed correctly in any server/client timezone.
- Added `orderProcessedWithDeliveryDate` i18n key to ko/ja/en: reserved for future notification dispatch when ordering with delivery date.
- `docs/product/14-notification-design.md`: clarified that `delivery_date` is now captured at order time; notification dispatch remains planned; key documented.
- `docs/product/15-reservation-calendar.md`: updated "Order Delivery Date" section to reflect that the field is now actively captured at time of ordering; calendar auto-entry remains planned.

No schema, RLS, or server action logic changes in this pass.

## 2026-06-03 Auth and Onboarding Slice

Historical slice note: the bullets below describe the initial auth rollout state on 2026-06-03. The current consolidated login/onboarding behavior is defined by the newer 2026-06-18 auth foundation section further below.

Google OAuth, logout, membership-state access control, phone validation, and invite-code error handling were implemented.

### Changes

- **Google login**: `signInWithGoogle` server action added to `src/app/auth/actions.ts`. Uses `supabase.auth.signInWithOAuth({ provider: "google", options: { prompt: "select_account" } })`. Google button on `/auth/login` is now active.
- **No auto-prefill from Google**: Google profile data is authentication only. All required onboarding fields (name, phone, language, invite code) must still be entered manually. This is intentional for operational data quality.
- **Logout**: `signOut` action was already present but not exposed in the UI. Logout button added to `/account` page. Clears session and redirects to `/auth/login`.
- **Membership state access control**: the early slice added `suspended` / `removed` blocking. The current flow has since expanded to `suspended`, `removed`, and `disabled`, all routed into the dedicated blocked state on `/auth/login`; `removed` can explicitly branch into a re-join flow with a new invite code.
- **Phone number validation**: `isValidPhone()` helper added to `src/lib/onboarding.ts`. Validates 7-15 digits, allows +, spaces, hyphens, parentheses. Applied in both onboarding profile completion and account editing.
- **Invite code error specificity**: `joinInviteCode` now returns distinct error codes: `invite_expired`, `invite_inactive`, `invite_maxed`, `invalid_invite`. Previously all errors returned `invalid_invite`.
- **Account page improvements**: `/account` now shows a success banner after save, phone hint text, and a dedicated logout section.
- **i18n**: All new strings added to ko/ja/en — Google errors, logout, suspended/removed messages, phone hint, invite error variants, onboarding subtitle updates.

### Files changed

- `src/app/auth/actions.ts` — `signInWithGoogle` added
- `src/app/auth/login/page.tsx` — Google button enabled
- `src/lib/onboarding.ts` — `suspended`/`removed` states, `isValidPhone()`
- `src/app/onboarding/page.tsx` — suspended/removed blocked screen
- `src/app/onboarding/actions.ts` — phone validation, specific invite error codes
- `src/app/account/page.tsx` — logout button, saved banner, phone hint
- `src/app/account/actions.ts` — phone validation, cleaner revalidation
- `src/lib/i18n.ts` — all new keys (ko/ja/en)

### Supabase dashboard setup required

Google OAuth must be enabled in the Supabase project dashboard before the Google button works in production:

1. Supabase dashboard -> Authentication -> Providers -> Google.
2. Enable Google provider.
3. Enter Google OAuth Client ID and Client Secret (from Google Cloud Console).
4. Add the Supabase callback URL to the Google OAuth app's authorized redirect URIs.

No new DB migrations are needed for this slice.

`npm run lint` and `npm run build` pass.

## 2026-06-18 Auth / Signup Backend Foundation (implemented)

The full auth/signup backend foundation was implemented to match the confirmed target policy.

### Implemented

**Auth actions (`src/app/auth/actions.ts`):**
- `signInWithEmailPassword` — email + password login, routes to onboarding or app via `getOnboardingState()`
- `signUpWithEmail` — validates password policy (min 8 chars, letter + number), sends verification email, detects duplicate accounts via empty `identities` array
- `requestPasswordReset` — sends reset email, never reveals whether email exists
- `updatePassword` — validates confirm match + password policy, calls `supabase.auth.updateUser`
- `setLocaleCookie` — persists locale in `stayops_locale` cookie (90 days, httpOnly false)
- `signInWithGoogle` / `signOut` — unchanged
- Magic-link (OTP) fully removed

**Login UI (`src/app/auth/login/`):**
- `page.tsx` — handles the full auth state set: root entry, email login (`view=email`), email signup (`view=email&mode=signup`), password-reset request (`view=email&mode=reset`), reset-sent confirmation, new-password entry (`view=email&mode=new_password`), and blocked-account states (`view=blocked`); locale from `?lang=` param or cookie; device-based routing (`isMobileUserAgent`)
- `email-login-form.tsx` — wired to `signInWithEmailPassword`, show/hide password toggle, loading spinner
- `email-signup-form.tsx` — wired to `signUpWithEmail`, password strength meter (4 segments), email validation state, terms consent block
- `language-sheet.tsx` — calls `setLocaleCookie` before navigation so locale persists across redirects

**Profile & onboarding state (`src/lib/onboarding.ts`):**
- `getOnboardingState()` now checks `birth_date` as a required field (in addition to name, phone, preferred_language)
- Multi-org support: queries ALL non-invited memberships; prefers `last_used_organization_id` when user has multiple active memberships
- `ProfileSnapshot` now includes `birthDate: string | null`
- `setLastUsedOrganization(userId, orgId)` — updates `profiles.last_used_organization_id`
- `disabled` Auth-level account state is also surfaced by `getOnboardingState()` using `user.banned_until`, separate from membership-level `suspended` / `removed`

**Invite code backend (`src/lib/auth-invite.ts`):**
- `validateInviteCode(code)` — checks `invite_codes` table; returns `ok: true` with `organizationId` + `defaultRole`, or `ok: false` with error `"invalid" | "expired" | "inactive" | "maxed_out"`
- `joinOrganizationWithInviteCode(userId, code)` — validates first, then calls `join_organization_with_invite_code` RPC

**Role category mapping (`src/config/roles.ts`):**
- `INVITE_CATEGORIES` — 5 user-facing display categories
- `inviteCategoryToRole` — maps display category to DB `organization_role` slug
- `roleToInviteCategory` — reverse mapping

**Database migration (`supabase/migrations/202606180004_profiles_birth_date_and_last_org.sql`):**
- `profiles.birth_date date` — nullable, replaces `age` as the operational identity field
- `profiles.last_used_organization_id uuid REFERENCES organizations(id) ON DELETE SET NULL`
- Partial unique index on `phone_number` (excludes NULL and empty rows)

**Types (`src/types/database.ts`):** `profiles` Row/Insert/Update updated with `birth_date` and `last_used_organization_id`.

**i18n (`src/lib/i18n.ts`):** Added to `onboarding` namespace in ko/ja/en:
- `birthDateLabel`, `birthDatePlaceholder`, `birthDateHint`
- `roleCategories` (5 display category labels)
- `missing_birth_date`, `phone_duplicate` error keys

**Migration status:** `202606180004` is **applied to the linked Supabase project (2026-06-18)** — `birth_date` + `last_used_organization_id` columns and the `profiles_phone_number_unique` partial index are live, and the migration is recorded in `supabase_migrations.schema_migrations` (version `202606180004`). Before the unique index could build, two dev E2E seed accounts that shared placeholder phone `000-0000-0000` were given distinct placeholders (`000-0000-0001` / `000-0000-0002`). Existing profiles may still have `birth_date = NULL`, but active legacy users are now allowed into the app and guided to complete missing profile fields from `/account` instead of being forced through the new-user onboarding intro.

### Confirmed target policy (still applies)

- Auth methods: `Google` + `email/password`; magic-link removed
- Google profile data is auth-only; Foldy must not auto-fill name/phone from Google
- Same-email Google/email attachment currently relies on Supabase automatic identity linking + confirmed-email settings; the email-signup path separately resumes duplicate/incomplete accounts in app code
- Required onboarding before app access: name, date of birth, gender, phone number, preferred language, team invite code
- Team invite code determines `organization + role category` (5 categories: Part-time Staff, Office Staff, Field Staff, Part-time Staff (Manager), Owner)
- `Owner` invite codes are one-time use; others: 3 months / max 100 joins
- Multi-org: one account can belong to multiple organizations; login returns to last-used org
- Phone number is unique at account level (enforced via partial unique index)
- Root routing: desktop/PC requests enter `/auth/login` first and default to `/admin` after auth/onboarding resolution; mobile/tablet requests enter `/mobile` (device-based routing via `isMobileUserAgent`)

### Remaining (not yet implemented)

- Onboarding `birth_date` field — **DONE 2026-06-18** (see "Onboarding flow wired to backend" above): `<input type="date">` in the `needs_profile` form, validated + saved.
- Invite-code input + role-category preview in onboarding — **DONE 2026-06-18** (see above): verify → preview (org + role category) → confirm join, via `previewInviteCode`.
- Optional follow-ups (deferred, not blocking): rebuilding `/onboarding` into the new mobile design language (currently kept in its existing layout); a dedicated multi-org switcher UI (last-used-org backend is live, switcher UI not built); invite-code validity/usage figures in the preview card (currently org + role category only).

## 2026-06-22 Mobile Scroll-Stability Pass — Fix #1/7: header toggle no longer shifts scroll content

`src/components/shell/mobile-shell.tsx`: removed the `headerVisible`-driven top-padding toggle on the
scroll container. The container previously switched between `pt-5` (header visible) and `pt-0` (header
hidden); because that div is what actually scrolls, changing its `padding-top` shifted rendered content
by 20px while `scrollTop` stayed put, so users saw the page "snap up / snap down" whenever the header
hid/showed — and the inline `padding 300ms ease-out` transition made the jump glide visibly. Fix:

- Scroll container now keeps a **single constant `pt-5`** (resting design unchanged).
- Removed `padding 300ms ease-out` from the inline `transition` in both branches; the
  `transform 420ms cubic-bezier(0.34,1.56,0.64,1)` pull-to-refresh animation is kept exactly as-is
  (the `isPulling` branch becomes `none`, i.e. transform tracks the finger with no transition, same as
  before once padding is dropped).

The header element itself still hides/shows via its own opacity + translate-y transition (non-reflowing,
unchanged). Bottom tab-bar slide, pull-to-refresh logic/thresholds/indicator/curtain, edge-back drag,
and all color/spacing tokens are untouched. `npm run lint` + `npm run build` pass. This is **fix #1 of 7**
in the mobile scroll-stability pass; items #2–#7 (threshold/`headerVisible` semantics, etc.) are tracked
for follow-up turns.

## 2026-06-22 Mobile Scroll-Stability Pass — Fix #2/7: header toggle debounced against scroll jitter

`src/components/shell/mobile-shell.tsx` (`updateVisibility`): raised the header hide/show accumulated-delta thresholds (hide 28→64px, show 12→36px) and applied the existing `< -4px` small-delta filter to the hide branch too (`delta > 0` → `delta > 4`), so iOS Safari momentum micro-oscillation no longer flickers the header in/out during normal scrolling. The `scrollTop ≤ 8` snap-to-visible, accumulator resets, rAF throttle, and `lastScrollYRef`/`tickingRef` bookkeeping are unchanged; header animation timing untouched. `npm run lint` + `npm run build` pass. Fix **#2 of 7** in the mobile scroll-stability pass; #3–#7 remain.

## 2026-06-22 Mobile Scroll-Stability Pass — Fix #3/7 was partially reverted after real-device Safari gaps

`src/components/shell/mobile-shell.tsx`: the earlier fix changed **all three nested shell
containers** (`<main>`, centered wrapper, inner safe-area column) from `h-dvh` to `h-svh` to keep
the frame stable during iOS URL-bar collapse. That removed one jump class, but real-device Safari
showed the cost was too high: the shell could become visibly shorter than the actual viewport,
creating large ivory gaps below the bottom tab bar and making the sidebar/footer/scrim appear to stop
above the real screen bottom.

Final as-built correction: the **outer** shell uses `h-dvh` again, while the two nested descendants
now use `h-full` rather than their own viewport units. That keeps only one live viewport-bound box in
the stack, so the shell once again fills the visible screen without the "three nested containers all
resize independently" amplification. Notch padding, inner scrolling, pull-to-refresh, and the
overlay/tab-bar structure are unchanged. `npm run lint` + `npm run build` pass.

## 2026-06-22 Mobile Scroll-Stability Pass — Fix #4/7: touchmove setState coalesced to one per frame

`src/components/shell/mobile-shell.tsx`: added two rAF refs (`pullRafRef`, `edgeRafRef`) and rewrote `syncPullDistance` + the `setEdgeDx` line in `handleSwipeMove` so per-`touchmove` React state updates (PTR pull distance + edge-back `edgeDx`) are coalesced to **one setState per animation frame** instead of firing 1–2 full-subtree re-renders at the ~120Hz touch rate. The underlying refs (`pullDistanceRef`, `edgeRawDxRef`) still update synchronously every sample so the commit thresholds (PTR ≥72, edge >64) read live values. Terminal paths cancel any pending frame and commit the resting 0 immediately (`handleTouchEnd` cancels + `setPullDistanceState(0)`; `endEdgeDrag` cancels before `setEdgeDx(0)`) so spring-back is instant and no stale frame reintroduces a non-zero value. `setIsPulling`, `requestVisibilityUpdate`/`handleContentScroll`, thresholds, and all animation timing unchanged. `npm run lint` + `npm run build` pass. Fix **#4 of 7** in the mobile scroll-stability pass; #5–#7 remain.

## 2026-06-22 Mobile Scroll-Stability Pass — Fix #5/7: PTR gated to gestures that started at the top

`src/components/shell/mobile-shell.tsx`: added `ptrEligibleRef` so pull-to-refresh only arms when the finger gesture **started at `scrollTop ≤ 0`**. `handleTouchStart` sets the flag from the initial scroll position (and early-returns otherwise); `handleTouchMove` clears it + re-anchors `touchStartY/X` the moment `scrollTop > 0`, and when at the top but ineligible it keeps the anchor fresh and bails before the `deltaY` math; `handleTouchEnd` resets the flag unconditionally. This stops the spurious "page snaps down and back" that happened when a momentum/rubber-band coast reached `scrollTop === 0` under a held finger and computed a huge `deltaY` against a stale anchor (instantly exceeding `PULL_THRESHOLD`). Clean top-of-page pulls are byte-for-byte unchanged; thresholds, indicator, gradient, rAF batching (fix #4), and edge-back logic untouched. `npm run lint` + `npm run build` pass. Fix **#5 of 7** in the mobile scroll-stability pass; #6–#7 remain.

## 2026-06-22 Mobile Scroll-Stability Pass — Fix #7/7 + pass COMPLETE: edge-back hint is now zero-render

`src/components/shell/mobile-shell.tsx`: removed the `edgeDx` React state (and the fix-#4 `edgeRafRef` rAF machinery for it) and drive the left-edge back gradient/chevron hint entirely from a `--edge-progress` (0..1) CSS custom property written straight to the hint DOM node via a new `edgeHintRef` + `writeEdgeProgress` helper. `handleSwipeMove` and `endEdgeDrag` now call `writeEdgeProgress(dx)` / `writeEdgeProgress(0)` instead of `setEdgeDx`, the inline styles read `var(--edge-progress)` through `calc()` (opacity = progress, chevron translate = `(progress - 1) * 12px`), and the derived `edgeProgress` const is deleted. The edge drag now re-renders the shell **zero** times mid-gesture — only the start/end `edgeDragging` flip (which toggles the spring transition) renders. Visual behavior (opacity ramp, ~64px commit, spring-back, right-edge forward fling) is byte-for-byte identical. PTR rAF batching (`pullRafRef`/`syncPullDistance`) and all other logic untouched. `npm run lint` + `npm run build` pass.

**Mobile scroll-stability pass COMPLETE (#1–#7 all landed):** #1 padding-toggle jump removed · #2 header toggle debounced (64/36 thresholds + both-direction jitter filter) · #3 shell height on `svh` (URL-bar-collapse stable) · #4 touchmove setState coalesced to 1/frame · #5 PTR gated to gestures that started at the top · #6 (prior) · #7 edge-back hint moved to a DOM-written CSS custom property (zero mid-drag re-renders).

## 2026-06-22 Mobile sidebar scrim no longer tints iOS Safari chrome black

`src/components/shell/mobile-shell.tsx`: the sidebar dismiss scrim was `fixed inset-0 bg-slate-950/42`, so under `viewport-fit: cover` its dark layer reached the viewport's literal top/bottom edge pixels (the aside only covers ~78% width, leaving the right edge fully dark top-to-bottom). iOS Safari samples those edges to pick its chrome tint, so it painted the top status bar and bottom URL toolbar black. The earlier fix insetting the scrim by `env(safe-area-inset-top/bottom)` helped **standalone/PWA** safe-area bands, but **regular Safari browser mode** still reproduced the issue because its browser chrome is outside the safe-area model. Final fix: keep the dismiss target `fixed inset-0`, but paint the scrim with a vertical gradient that leaves transparent top/bottom edge bands (`max(16px, env(safe-area-inset-*))`) and only dims the center span. Safari now keeps sampling the ivory page edge in both browser mode and standalone while the visible dim across the main content stays effectively the same. Scrim click area, opacity transition, z-index, aside geometry/gradient/shadow, and all other shell surfaces are untouched.

Follow-up seam fixes: after the black bands were removed, two Safari artifacts remained. First, a thin bright vertical line could still appear on the sidebar's right edge; root cause was the sidebar's `border-r border-border`, which read like a white seam against the dimmed scrim and could be exaggerated by Safari's compositing at the transformed layer edge. The right border was removed; depth now comes from the existing sidebar shadow only. Second, the first pass's transparent chrome-safe bands used `max(16px, env(safe-area-inset-*))`, which kept Safari's chrome light but made visible horizontal bright seams near the top and bottom in regular browser mode. The fallback band size was reduced to **literal edge rows only** (`max(1px, env(safe-area-inset-*))`): standalone still clears the real safe-area bands, while browser mode keeps just enough transparent edge for Safari chrome sampling without showing visible lines.

Standalone follow-up: the 1px-edge fix still was not enough for **installed home-screen mode** because `env(safe-area-inset-top/bottom)` there resolves to the full real safe-area sizes, so the sidebar scrim either left a visible hard seam below the status bar / above the home indicator or, when made full-bleed, painted the top system status area dark and could leave that tint perceptually "stuck" after close. Final fix is **mode-aware scrim paint**: browser mode keeps the gradient with transparent edge rows; standalone mode dims only the middle content span and explicitly leaves the shared `safe-area + 64px header` zone and bottom-tab zone undimmed. `mobile-shell.tsx` detects standalone via `matchMedia("(display-mode: standalone)")` plus legacy `navigator.standalone`. Result: browser-mode Safari keeps its chrome light, and the installed app no longer shows horizontal bars or a dark status-bar strip.

Top-black-band follow-up: on a real iPhone, the standalone sidebar could still leave the **top** status-bar strip dark after open/close even after the mode-aware gradient landed. Root cause: the dismiss scrim still existed as a **viewport-wide fixed layer** even while fully transparent/closed, and iOS Safari/standalone could keep sampling that layer for status-bar paint. Fix: both sidebar layers are now **shell-local absolute layers** inside the mobile shell (`aside` + scrim use `absolute`, not `fixed`), and the scrim is **mounted only while `sidebarOpen` is true**. The existing browser/standalone gradient logic remains, but once the drawer closes there is no hidden full-screen scrim left for iOS to sample, which removes the lingering dark top strip.

Open-drawer polish follow-up: even after the tint/seam fixes, the open side menu still showed the shared **top bar and bottom tab bar** dimly on the right-side sliver, which read less like a native drawer and more like "the app is still visibly running behind a menu." `mobile-shell.tsx` now treats `sidebarOpen` as an override for both shared chrome surfaces: the top bar uses the same hide transform plus `opacity-0 pointer-events-none`, and the bottom tab bar mirrors that hide path too. Result: while the drawer is open the user sees the drawer + dimmed content only, not the shared app chrome underneath.

Standalone visual follow-up: after hiding that shared chrome, a remaining artifact was the **bright top-right and bottom-right blocks** in the exposed sliver. Root cause: the standalone scrim logic was still preserving clear bands (first the old `safe-area + 64px header` / bottom-tab zones, then literal safe-area rows) even though those surfaces were now hidden during `sidebarOpen`. Fix: when the sidebar is open in standalone mode, the exposed right-side area now uses one continuous `rgba(2,6,23,0.42)` scrim with no transparent horizontal bands. Because the scrim is shell-local and unmounts on close, there is no closed-state hidden layer left for iOS to sample, while the open drawer no longer looks split into horizontal blocks.

Native-feel direction follow-up: the partial-width 78% drawer still left a visible right-side slice of the current page, which made iOS standalone/PWA top-edge behavior feel less like a native menu even when the scrim bands were removed. `mobile-shell.tsx` now opens the side menu as a **full-width navigation sheet** (`w-full`) with the same slide-in/out transition and close button. The old right-edge panel shadow is removed because there is no longer an exposed edge to separate. This aligns the menu with the desired ChatGPT-like pattern: status bar remains system-owned, while the app content below it reads as one continuous menu screen.

Top-surface blend follow-up: after switching to a full-screen sheet, the menu still felt subtly separated from the iOS status-bar area because the sheet gradient started at `#fbf8f1` while the root/status-bar ivory is `var(--background)` / `#f7f4ee`. `mobile-shell.tsx` now holds the sheet's first 96px at `var(--background)` before fading into the warmer sidebar gradient, so the system status area and menu top read as one continuous surface.

## 2026-06-22 Mobile sidebar black-band follow-up: page color-scheme locked to light

`src/app/layout.tsx`: after the `themeColor` light/dark variants and the sidebar scrim safe-area fix both landed, real iOS Safari in OS dark mode still painted black status-bar / URL-toolbar bands while the sidebar was open. Root cause was a missing `color-scheme` declaration — without it, dark-mode iOS Safari treats the page as dark-capable and applies its dark canvas/chrome defaults, which the dim scrim then reinforced through chrome color sampling. Added `viewport.colorScheme = "light"` to the existing Next.js `Viewport` export, which emits the `color-scheme: light` meta and locks the page to light-mode rendering on both light and dark devices. No surface, color token, or component is altered — the app's ivory design is unchanged.

## 2026-06-22 Attendance result sheet scope fix + PWA manifest ivory chrome

Two fixes in one cycle:

1. **Attendance result sheet rendered unstyled** (`src/components/attendance/attendance-capture.tsx`): the clock-in/out success/failure `BottomSheet` is `createPortal`-ed to `<body>`, escaping the `<div class="att">` scope. All attendance result-sheet CSS is written as `.att .rsheet__…` / `.att .ic svg { width: 1em }`, so outside `.att` the content rendered with no styling — intrinsic-size (giant) SVG icons and unstyled stacked text (matches the reported screenshot). Fix: the `BottomSheet` now carries `className="att att__result-sheet"` so the portaled dialog itself is the `.att` scope root; all descendant rules match again. `.att` only sets CSS variables + color + box-sizing (no padding/display), so BottomSheet's own `px-5`/`pb-[safe-area]` layout is unaffected.

2. **PWA manifest stale teal chrome** (`public/manifest.webmanifest`): `theme_color` was `#00796f` (retired teal) and `background_color` `#fbfcfc` (near-white) — both pre-rebrand leftovers. Corrected to ivory `#f7f4ee` to match `viewport.themeColor` and the ivory canvas. These drive the OS status-bar tint and launch splash **only in installed/standalone (Add to Home Screen) mode**; in-browser Safari chrome is still governed by the in-page `themeColor`/`colorScheme` meta. Also removes a "teal retired" brand-rule violation.

`npm run lint` + `npm run build` pass.

## 2026-06-22 Mobile top bar converted to a full-slide overlay (matches bottom bar)

`src/components/shell/mobile-shell.tsx`: the top bar previously hid on scroll-down by **fading its inner content** while the outer `h-16` in-flow block stayed in place — so a blank 64px band remained at the top while scrolling (reported: "상단바가 하단바랑 같이 사라져야하는데 떠있어"). The earlier design avoided collapsing the in-flow height because that reflowed the scroll content and caused a snap jump. Fix: the top bar is now an **absolute overlay** (`absolute inset-x-0 top-[env(safe-area-inset-top)] z-30 h-16`) that slides fully up on scroll-down (`-translate-y-[calc(100%+env(safe-area-inset-top))]`) and back on scroll-up — the exact pattern the bottom tab bar already uses. The scroll container now carries a **constant** `pt-[84px]` (64px header + ~20px breathing) so it clears the overlay at rest and scrolls under where the header was; the padding never toggles, so there is no reflow jump. The inner header bar's own fade/translate was removed (the overlay slide replaces it), and the PTR indicator + gradient curtain were offset to `top-16` so they sit below the overlay header. `headerVisible` threshold/jitter logic is unchanged. `npm run lint` + `npm run build` pass. **Browser-preview verification was not possible** (the Windows-launched preview server can't reach the WSL UNC project path); validated via lint/build + parity with the already-working bottom-bar slide pattern — visual scroll confirmation pending on a real local device.

## 2026-06-22 Native standalone PWA hardening pass (installed home-screen feel)

A four-part pass to make the installed (home-screen / standalone) PWA feel native on iOS Safari + Android, from a code audit of manifest/SW/icons, native-feel touch CSS, standalone navigation, and screen bugs.

**A — Global native-feel touch (`src/app/globals.css`):**
- `-webkit-tap-highlight-color: transparent` globally (kills the grey tap-flash on every button/link).
- `-webkit-touch-callout: none` + `user-select: none` on UI chrome (button/a/label/summary/[role=button]/[role=tab]/.tabbar/.wordmark); body text + inputs stay selectable.
- `html, body { overscroll-behavior: none }` (no document rubber-band / white gap above header / below tab bar).
- Input zoom-on-focus killed: `@media (pointer: coarse) { input/textarea/select { font-size: 16px } }` (specificity beats Tailwind `text-sm/-xs` utilities, desktop sizes untouched). The one oversized field (onboarding invite code, 19px) opts out via `data-keep-font-size`. CSS-file inputs bumped directly: suggestions `textarea.inp`/`.csheet__in`, attendance `textarea.memo`.
- Note: Tailwind v4 already gates `hover:` behind `@media (hover:hover)`, so sticky-hover was a non-issue.

**B — Standalone "stuck / kicked-out" fixes:**
- Edge-back never strands the user: `goBack()` in `mobile-shell.tsx` falls back to `/mobile` when `window.history.length <= 1` (cold-launched onto a deep screen has no browser back button).
- Photos open in an in-app lightbox instead of `target="_blank"` (which ejected standalone into Safari): new controlled `ImageLightbox` (`src/components/shell/image-lightbox.tsx`) + reusable `LightboxThumbs` wrapper; wired into `announcement-image-grid`, order-detail item photos, and linen-return record photos (each keeps its original thumbnail look).
- Out of scope / left as-is (recoverable via app switcher): genuine external destinations — calendar Google-Maps link, order shopping links (Amazon/IKEA), `mailto:`/`tel:`. Google OAuth-in-standalone (Safari cookie-jar) is a known limitation, not changed (auth-flow risk).

**C — PWA infrastructure:**
- Icons (were entirely missing → blank/screenshot home icon): generated brand icons (navy gradient squircle + ivory serif "S") via `scripts/dev/generate-pwa-icons.mjs` (sharp) → `public/icons/{icon-192,icon-512,maskable-512,apple-touch-icon}.png`; referenced in `manifest.webmanifest` `icons[]` and `layout.tsx` `metadata.icons` (apple-touch-icon for iOS).
- `manifest.webmanifest`: added `id` + `scope` (`/`) and changed `start_url` `/` → `/mobile` (drops the `/`→`/mobile` launch redirect hop for the installed app).
- Service worker (was none → no Android install prompt, blank offline): `public/sw.js` registered prod-only by `ServiceWorkerRegister` (mounted in `layout.tsx`). Conservative: navigations stay **network-first** (no stale HTML/RSC), static `/_next/static` + `/icons` cache-first, `/offline` fallback page (`src/app/offline/page.tsx`, trilingual). Unlocks the Android install prompt (SW + fetch handler + maskable icon). Bump `CACHE` to invalidate static cache on deploy.
- Cleanup: removed leftover default Next.js svgs from `public/`.

**D — Screen bugs:**
- Added `src/app/mobile/loading.tsx` shared ivory skeleton (no more blank-shell flash / layout shift on mobile route transitions).
- Notifications screen bottom padding now clears the home indicator (`.sg .scroll` → `max(26px, env(safe-area-inset-bottom))`).
- Deferred (need device testing / larger refactor, noted for follow-up): visualViewport keyboard-inset for hand-rolled fixed bars (the rendered comment composer is a flex footer, not fixed, so iOS auto-scrolls it — lower risk than first thought); `.csheet` → canonical `BottomSheet` migration; calendar horizontal-scroll vs left-edge-back gesture conflict; header icon buttons stay the documented 38px.

Verification: `npm run lint` + `npm run build` pass. Generated `icon-512.png` visually confirmed (navy squircle + ivory "S"). On-device standalone behavior (install prompt, offline page, home-screen icon, no tap-flash, no input zoom) not yet verified on a real device.

## 2026-06-22 Standalone PWA black status-bar bands fixed (html background)

`src/app/globals.css`: ivory `--background` is now painted on **both `html` and `body`** (was body-only). In an installed/standalone iOS PWA the area behind the status bar / notch and any safe-area / overscroll band exposes the **root `<html>`** background; with none set, iOS painted those bands black — reported when opening the sidebar and on the standalone attendance screens (Safari browser mode hid it because `themeColor` tinted the chrome). Painting `<html>` ivory removes the black bands. `apple-mobile-web-app-status-bar-style` stays `default` (dark text on light) — correct for the light app; `black-translucent` intentionally avoided (would force invisible white status-bar text on ivory). Not a design change. Standalone-only behavior + WSL/UNC preview limitation means this was not browser-preview verified — re-test on the installed app / tunnel: sidebar open should show no black band at the top.

## 2026-06-22 Native standalone PWA — pass 2 (keyboard + touch responsiveness)

Second native-feel pass (after the 2026-06-22 pass 1). Two low-risk batches landed; the large
navigation-architecture work is scoped but pending decision (see below).

**Global touch (`src/app/globals.css`):**
- `touch-action: manipulation` on tappable controls (button/a/summary/[role=button]/[role=tab]) — removes the legacy ~300ms tap delay + double-tap-to-zoom so taps register instantly. Scoped to controls only, never scroll containers.
- `html { -webkit-text-size-adjust: 100% }` so iOS doesn't inflate text (e.g. landscape).

**Keyboard / input native correctness (attribute-only edits, no layout/logic change):**
- `enterKeyHint` added across single-line inputs (was 0 in the codebase): login email→`next`, password→`go`, reset→`go`, new-password→`next`/`done`; comment composers (suggestions, task update-log)→`send`; search bars→`search`; invite code→`done`.
- Search bars (`suggestions-user-picker`, `projects-board` invite) → `type="search"` (+ `autoFocus` on the in-sheet picker so it focuses on open).
- Onboarding name→`autoComplete="name"`, phone→`type="tel"` + `autoComplete="tel"` (wizard + fallback form).
- Invite-code fields → `autoCorrect="off"` + `spellCheck={false}` + `autoComplete="off"` (no autocorrect/underline on codes).
- Already-correct (kept): auth `type="email"`/`type="password"` + autoComplete, order quantity `inputMode="numeric"`, custom wheel date pickers in the live flows.

**Scoped but NOT yet done — navigation architecture (the biggest remaining native gap), pending user decision:**
- `MobileShell` is rendered per-page (no `src/app/mobile/layout.tsx`), so it **remounts on every navigation** — header/tab bar re-animate + flash, scroll/header state resets, bottom-tab active state lags one nav behind. Fix = move the shell into a shared `mobile/layout.tsx` (persist across routes), derive `activeItem` from `usePathname`, and resolve the per-page `title`/`hideBottomNav`/`badges` props in the layout (blocker: `hideBottomNav` varies per route → needs a pathname allowlist or a client setter). Touches ~36 pages + the documented shell contract.
- No route transition animations (web-swap feel); Next 16 `experimental.viewTransition` / a `mobile/template.tsx` slide are the options, coordinated push/pop with the edge-back `goBack()`.
- Scroll restoration is broken on back-nav because the app scrolls an inner div (Next restores window scroll only) — needs manual per-pathname scrollTop save/restore in the shell.
- visualViewport keyboard handling for the two genuinely `position:fixed` submit bars (linen-return create, attendance correction) — deferred with the above.

Verification: `npm run lint` + `npm run build` pass.

## 2026-06-22 Native standalone PWA — pass 2b (route transitions, scroll restoration, keyboard inset)

Landed the user-approved "navigation feel" work. Delivered the visible native outcomes via a
**lower-risk implementation** than the full persistent-shell folder restructure (which would have
forced the shell onto shell-exempt screens like `/mobile/notifications` and the full-screen capture
flow — too risky to restructure blind):

- **iOS-style route transitions**: `src/app/mobile/template.tsx` plays a slide+fade per navigation — forward pushes in from the right (`.screen-push`), back pops in from the left (`.screen-pop`). Direction is tracked by `src/lib/nav-direction.ts`: the shell's `goBack()` flags "back" before navigating; everything else defaults to forward. CSS keyframes in `globals.css`, honoring `prefers-reduced-motion`. (Subtle 14% slide, not a full 100% slide, so nothing reveals blank canvas.)
- **Scroll restoration** (inner scroll container): the app scrolls an inner div, which Next's built-in restoration can't track, so back-nav always lost your place in long lists. `MobileShell` now saves `scrollTop` per pathname (module-scoped `SCROLL_POSITIONS` Map, survives the per-route remount) and restores it on mount.
- **Removed `src/app/mobile/loading.tsx`** (added in pass 1): a chrome-less skeleton that flashed and fought the slide. Without a loading boundary, Next keeps the previous screen mounted until the new RSC is ready, then the template slides it in — more native than a skeleton flash.
- **Keyboard occlusion**: new `KeyboardInsetSync` (`src/components/pwa/keyboard-inset-sync.tsx`, mounted in `layout.tsx`) publishes the keyboard height as `--keyboard-inset` via VisualViewport. The two genuinely `position:fixed` submit bars now sit at `bottom: var(--keyboard-inset)` so the keyboard never covers them: linen-return create (`linen-return-create-form.tsx`) and attendance correction (`.att .submitbar` in `attendance.css`). Flex-flow composers (suggestions/task/announcement comments) are auto-scrolled by the browser and need no change.

**Not done (deeper optimization, deferred):** the shell still remounts per route (no shared `mobile/layout.tsx`), so header `headerVisible` state resets on navigation and the bottom-tab active highlight still updates on arrival rather than instantly on tap. A true persistent shell needs a route-group restructure to exempt the no-shell screens; deferred as a follow-up. The slide transition + scroll restoration deliver most of the perceived native nav feel without that risk.

Verification: `npm run lint` + `npm run build` pass. Route transitions + keyboard-inset behavior need on-device verification (transitions are isolated to `template.tsx` + `globals.css` and trivially revertible).

## 2026-06-22 Pay-amount hide toggle: drop filter:blur (iOS rectangle/white-edge artifact)

`src/components/attendance/attendance.css`: the pay-screen eye toggle hid amounts with `filter: blur()` on the text (`.entryrow__val.masked`, `.paycard.hide .pc__amt`, `.paycard.hide .pc__v`). On real iOS Safari, `filter: blur()` on text inside the `.paycard { overflow: hidden }` card clips the blur halo into a hard rectangle / white hairline — the reported "네모·흰 테두리" artifact. Replaced with **transparent text + `text-shadow` blur** (no element-box filter region → no edge artifact), with shadow color per card variant (`var(--ink)` on the light `--expected` card, white on the dark `--final` card). `transition` switched from `filter` to `color, text-shadow`. CSS-only; obscuring strength preserved. `npm run lint` passes; dev server hot-reloads CSS so it's re-testable on the tunnel. Not browser-preview verified here (iOS-specific artifact + WSL/UNC preview limitation). Doc: `docs/product/24-attendance-workflow.md` pay section.

## 2026-06-22 Native standalone PWA — pass 3 (interaction polish + performance)

Third pass from a fresh audit (performance + interaction), implementing the high-value low-risk
findings; verified false positives were dropped.

**Press feedback (native tactile, app-wide):**
- Shared `Button` (`ui/button.tsx`) gains `active:` states per variant + `active:scale-[0.98]` (Tailwind v4 gates `hover:` to hover-capable devices, so touch had zero feedback) — fixes dozens of buttons at once; honors reduced-motion.
- Bottom tab items (`.tabbar__item:active`, the most-tapped control) and notification rows (`.sg .notif:active`) now depress on tap.
- Cleaning active-session quick-action links get `active:` (were hover-only).

**Double-submit guards:** new shared `SubmitButton` (`ui/submit-button.tsx`, `useFormStatus`) disables + spins while a `<form action>` server action is in flight. Wired into the plain-form submits that lacked a pending guard: cleaning completion, cleaning-linked confirmation, announcement delete. (Most other forms already had `disabled={isPending}` — confirmed, left as-is.)

**Performance:**
- Calendar clock interval 1s → 30s (it only shows HH:MM; the 1s tick re-rendered the whole large calendar component every second).
- Calendar sticky date header `bg-surface/95 backdrop-blur-xl` → solid `bg-surface` (backdrop-blur is the most expensive scroll-time paint; this one repainted across the whole grid during 2-axis scroll).
- `getCurrentAppSession` wrapped in React `cache()` — it's a multi-query waterfall called on the layout + page + `getMobileNavBadges` every render; now one execution per request.
- Task photo thumbnails (raw `<img>`) get `loading="lazy"` + `decoding="async"` (were eager-loading full-size originals into tiny boxes).
- Announcement `next/image` thumbnails get `sizes` (no more oversized srcset on mobile).
- `SCROLL_POSITIONS` restoration Map capped at 30 entries (LRU) so it can't grow unbounded.

**Gesture:** the calendar horizontal grid `stopPropagation`s its touch events so a left-edge horizontal scroll no longer fires the shell's edge-back `router.back()`.

**Deferred (noted, higher risk / larger):** long-list virtualization or `content-visibility` (cleaning/requests/tasks/suggestions render all rows); `tasks-workspace` filter/sort/group memoization + `React.memo(TaskCard)`; module-level `Intl` formatter singletons; `getMobileNavBadges` cross-request `unstable_cache` (would make advisory counts stale); hand-rolled sheets (context-picker, user-picker, project rename modal) → canonical `BottomSheet` for full scroll-lock; the persistent-shell layout refactor (from pass 2b).

Verification: `npm run lint` + `npm run build` pass. Interaction/perf changes need on-device confirmation.

## 2026-06-22 Native standalone PWA — pass 4 (bug fixes + remaining native gaps)

Final pass from a 4-agent audit (bug hunt, a11y/i18n, native-gaps, edge-cases). Fixed the confirmed
real bugs and filled the highest-value native gaps; verified false positives were dropped.

**Bugs fixed:**
- Malformed (non-UUID) deep-link → **500 crash** → now not-found: `getTaskDetail`/`getOrderRequestById`/`getLinenReturnRecordById` treat Postgres `22P02` as null instead of rethrowing.
- Order status change **lost-update / TOCTOU**: both `order_requests` UPDATEs now add `.eq("status", current.status)` + `.select("id")` and report `invalid_transition` on 0 rows (was overwriting + double-notifying when two users acted at once).
- Linen create line list keyed by array index → **wrong-row rebind on mid-list delete**: keyed by per-line-unique `itemId`.
- Task complete/reopen optimistic hide had **no rollback** → row vanished until refresh on error: wrapped in try/finally so it always un-hides.
- Route-transition direction (`nav-direction.ts`) could get **stuck on "back"** and mis-animate the next forward nav (when goBack landed on a non-template route): now expires after 1200ms.
- Scroll restoration keyed by pathname only → **restored a stale position across query variants** (`?view=`/`?month=`): now keyed by full path+query (`window.location`).

**Native gaps filled:**
- `src/app/mobile/error.tsx` + `not-found.tsx` — branded ivory, trilingual, retry/home (was a bare white English root error page = "crash" feel).
- Service-worker **update flow**: `ServiceWorkerRegister` reloads once on `controllerchange` (only if an old SW was controlling) so a deploy doesn't strand users on the old shell / cause chunk-load errors.
- **Scroll-to-top on active bottom-tab re-tap** (native behavior) via the shell's `scrollElRef`.
- `/offline` page now **actually auto-reloads** when back online (`OfflineAutoReload`) — it previously only promised to.
  (2026-10-22 정정: 이 컴포넌트는 실제로는 돌지 않았다 — 맨 스크립트로 교체, 아래 2026-10-22.)

**A11y / i18n / overflow:**
- Global `:focus-visible` outline (keyboard focus was invisible after the tap-highlight removal) + `prefers-reduced-motion` disables `animate-spin`.
- Fixed a Hangul word ("누락") embedded in a Japanese i18n string (`tasks.contextPickerGuestSub`).
- Task card title `line-clamp-2 break-words`; cleaning room title `truncate` + `min-w-0` (long labels overflowed).

**Deferred (documented, larger/lower-severity):** global toast/snackbar system (the one big missing native feedback primitive — its own task); per-form free-text length clamps + order quantity/items/image server clamps (incl. the 5-image rule for order items); icon-button `aria-label`s + custom-dropdown keyboard semantics + form label associations (need new ko/ja/en keys); order processor-role button gating UX; client delivery-calendar "today" → Tokyo seed; iOS splash screens; long-list virtualization; persistent-shell layout refactor.

Verification: `npm run lint` + `npm run build` pass. Behavior needs on-device confirmation.

## 2026-06-25 — Board comments: @mention backend

Comment-side mention support landed on the existing board comment server action (no new route).
 now takes an optional  and persists them to
the new  /  columns (migration in flight from
database-engineer). Server validates every mention id against  of the
caller's org so a stale/forged id cannot leak a notification cross-org.

New notification events on the existing  enum (no enum migration):
 (individual) and  (org-wide fan-out).  suppresses the
per-user  notifications for the same comment so no recipient gets two pings. When the
post author is also a mention recipient, the  author notification is skipped — again
to avoid double-notifying. Actor is always excluded.

Also added:  server action +  /
 /  helpers in  for
autocomplete + server-side guard. ko/ja/en notification strings added
(, ).

Files: , ,
, ,
.

Verification: 
> stayops@0.1.0 lint
> eslint + 
> stayops@0.1.0 build
> next build

▲ Next.js 16.2.6 (Turbopack)
- Environments: .env

  Creating an optimized production build ...
✓ Compiled successfully in 12.0s
  Running TypeScript ... pass. End-to-end behavior pending the matching DB
migration (mentioned_user_ids/mention_all columns) from database-engineer.

## 2026-06-25 — Board comments: @mention backend

Comment-side mention support landed on the existing board comment server action (no new route).
`addBoardComment` now takes an optional `{ mentionedUserIds, mentionAll }` and persists them to the
new `board_comments.mentioned_user_ids` / `mention_all` columns (migration in flight from
database-engineer). Server validates every mention id against `memberships(status='active')` of the
caller's org so a stale/forged id cannot leak a notification cross-org.

New notification events on the existing `board_activity` enum (no enum migration): `mentioned`
(individual) and `mention_all` (org-wide fan-out). `mention_all` suppresses the per-user `mentioned`
notifications for the same comment so no recipient gets two pings. When the post author is also a
mention recipient, the `commented` author notification is skipped — again to avoid double-notifying.
Actor is always excluded.

Also added: `searchMentions(query)` server action + `searchMentionableMembers` /
`validateMentionTargets` / `getActiveOrgMemberIds` helpers in `src/lib/board-queries.ts` for
autocomplete + server-side guard. ko/ja/en notification strings added (`boardMentionTitle/Body`,
`boardMentionAllTitle/Body`).

Files: `src/app/mobile/board/[id]/actions.ts`, `src/lib/board-queries.ts`,
`src/lib/notifications/{types,create,display}.ts`, `src/lib/i18n.ts`,
`docs/product/23-board-workflow.md`.

Verification: `npm run lint` + `npm run build` pass. End-to-end behavior pending the matching DB
migration (`mentioned_user_ids` / `mention_all` columns) from database-engineer.

### 2026-06-26 — 교통비 정산 백엔드 (query layer + server actions)

급여(payroll)와 완전 분리된 증빙 기반 교통비 정산 모듈의 서버 사이드 구현. 마이그레이션
(`202606260001_transport_reimbursement.sql`, 3개 테이블 + 5단계 storage 경로 정책)은 이미 작성됨.

Query layer `src/lib/transport-reimbursement.ts` (server-only, caller-agnostic):
`getOrCreateTransportReport`, `getTransportReport`, `getTransportItems` (items+images),
`getLinkedTransportCandidates` (선택 월의 attendance_sessions + cleaning_sessions에서 후보 생성 —
DB 미저장, 쿼리 계산), `syncReportTotalAmount`, `getTransportReportSummaryForAdmin`,
`getTransportReportUserDetailForAdmin`. 모든 함수 organization-scoped. cleaning_sessions는
property_id가 없어 room_label → rooms → properties 매칭으로 건물명 해석.

Server actions `src/app/mobile/attendance/transport/actions.ts` (self-only, service-role write):
`createTransportItemAction` (report 자동 생성, draft/rejected에서만 편집 가능),
`updateTransportItemAction`, `deleteTransportItemAction` (storage 파일 선삭제 후 cascade),
`addTransportItemImageAction` / `deleteTransportItemImageAction` (5단계 경로 검증),
`submitTransportReportAction` (항목 0개 → `no_items`, 증빙 누락 → `missing_evidence`로 제출 차단).
오류는 코드만 반환(i18n 미포함), UI 문자열 없음. 교통비 total은 wage/payroll과 절대 섞지 않음.

타입 주의: `transport_reimbursement_*` 테이블이 아직 `src/types/database.ts`에 생성되지 않아
service-client 접근을 로컬 `untyped()` 캐스트로 우회 중. database.ts 재생성 시 제거 예정
(database-engineer).

Files: `src/lib/transport-reimbursement.ts`,
`src/app/mobile/attendance/transport/actions.ts`,
`docs/engineering/11-attendance-payroll-technical-design.md` (As-built 섹션).

Verification: `npm run lint` + `npm run build` pass.

### 2026-06-26 — 모바일 공지 댓글 UI 제거 (레거시 정리)

모바일 공지 상세(`src/app/mobile/announcements/[id]/page.tsx`)에서 댓글 섹션을 제거.
`AnnouncementCommentsSection` 렌더링, `getAnnouncementComments` 호출, 댓글 관련
`searchParams`(error/commentSaved/commentUpdated/commentDeleted) 처리, 관련 import를 삭제.
읽음 추적(`ensureAnnouncementRead`)은 그대로 유지 — 서버 로직은 살아 있고 모바일 UI 블록만 제거.

보존 대상(어드민 공용이라 미변경): `src/lib/announcements.ts`의
`getAnnouncementComments`/`ensureAnnouncementRead`, 댓글 server actions
(`createAnnouncementComment`/`updateAnnouncementComment`/`deleteAnnouncementComment` —
`src/app/announcements/actions.ts`), `AnnouncementCommentsSection` 컴포넌트,
어드민 상세(`src/app/admin/announcements/[id]/page.tsx`)는 계속 댓글을 렌더. DB 스키마
(`announcement_comments` 테이블, `allow_comments` 컬럼)는 미변경.

Files: `src/app/mobile/announcements/[id]/page.tsx`,
`docs/product/11-announcement-workflow.md`.

Verification: `npm run lint` + `npm run build` pass.

### 2026-06-29 — 컴플레인(customer_complaints) 백엔드 구현

OTA 고객 컴플레인 기록 기능의 서버 사이드를 구현. 도메인 헬퍼 `src/lib/complaints.ts`
(server-only) 와 모바일 server action 래퍼 `src/actions/complaints.ts` 추가.
프론트엔드(목록/상세/작성 화면)는 아직 design-only 목 데이터 — 이번 작업은 백엔드 한정.

핵심:
- 읽기(`listComplaints`/`getComplaint`/`listComplaintComments`)는 RLS-scoped 서버 클라이언트 +
  `organization_id` 직접 필터. 쓰기는 service-role 클라이언트 + 코드 레벨 권한 게이트.
- 권한: 작성 = developer_super_admin·owner·office_admin·cs_staff / 댓글 = part_time_staff 제외
  전원 / 상태변경·삭제 = 작성자 본인 또는 owner·office_admin·developer_super_admin.
- 컴플레인 본체 hard-delete, 댓글 soft-delete(`deleted_at`).
- 이미지: `request-images` 버킷 공유, 경로는 세션 org id 기반 서버 구성
  (`{org}/complaint-images/{id}/...`, 댓글은 `{org}/complaint-comment-images/{id}/{commentId}/...`),
  MIME image/* + 8MB + 최대 5장.
- `customer_complaints`/`complaint_comments` 가 아직 생성 DB 타입에 없어 untyped 클라이언트 뷰로
  접근 (타입 재생성 시 정리 예정).

Files: `src/lib/complaints.ts`, `src/actions/complaints.ts`,
`docs/product/25-complaint-workflow.md`.

Verification: `npm run lint` + `npm run build` pass.

## 2026-07-10 급여 내보내기 상태 정리 + 마감 차단 딥링크 + 패널 교통비 표시

- **급여 PDF/Excel 내보내기 = 최종(완료).** 옛 문서/주석의 "CSV 임시 · 최종 엑셀 템플릿 대기" 표현이
  스테일이라 정정했다: 실제 최종 형식은 월별·직원별 **Excel 워크북 + PDF**(2026-07-03 구현)이며, 6/18의
  CSV(`attendance-export.ts` / `runPayrollExport`)는 레거시/백호환 기반으로만 남는다.
  - 정정 위치: `docs/engineering/11-attendance-payroll-technical-design.md`(Step 13 Superseded 배너 +
    "Still pending"·Export Rules 2곳), `src/lib/attendance-export.ts` 헤더 주석.
- **마감 차단 사유 → 검토 큐 딥링크 + 패널 자동 오픈 (신규).** 급여 사이드 패널의 마감 차단 카드(검토
  필요 세션 / 정정 요청 대기 / 진행 중 세션)를 클릭하면 해당 직원·유형으로 사전 필터된 검토 큐로 이동하며,
  **도착 즉시 그 직원의 사이드 패널(첫 해당 세션/정정 상세)이 자동으로 열린다.**
  - 검토 필요·진행 중 → `filter=review`, 정정 요청 → `filter=corr`, 공통으로 `?ym=<선택월>&q=<직원명>`.
  - `/admin/attendance/queue`가 `filter`(`review|pending|corr|all`, 기본 `review`) + `q`(이름 검색, ≤60자)
    searchParams를 읽어 `AttendanceQueueClient`의 초기 `filter`/`nameQuery`로 시드하고, `panel` useState
    초기화 함수에서 이름·필터에 맞는 첫 세션/정정 항목을 찾아 패널을 연다(명시적 `sessionId` 딥링크 우선).
  - 흐름: 차단 3건(검토 2 + 정정 1 등) 해소 → `finalizationEligible=true`(마감 버튼 활성) → 마감 실행 →
    직원별 PDF/Excel 내보내기 활성. i18n `payPanelBlockerGo`(ko/ja/en) 추가.

- **급여 검토 사이드 패널에 교통비 2줄 추가 (신규).** 직원별 사이드 패널 "월별 요약"의 예상 세전 총액
  아래에 **교통비**(승인분) + **총 지급액(교통비 포함 = 예상 세전 + 교통비)** 2줄을 추가해, 화면 요약과
  내보내기 PDF/Excel의 총액을 일치시킨다.
  - `AdminPayrollRow`에 `transportApproved`(¥) 필드 추가. `getAdminAttendancePayroll`가 내보내기와
    동일 소스(`transport_reimbursement_reports`, `status='approved'`, `target_month='YYYY-MM-01'`,
    `total_amount_cached`)로 조인 → 패널 숫자가 파일 총액과 드리프트하지 않음.
  - 라벨은 기존 `payExportTransport`("교통비") + `payExportTotalWithTransport`("총 지급액(교통비 포함)")
    재사용(ko/ja/en). 총 지급액 줄은 `.kv--total`(상단 구분선 + primary 강조). 정규직은 예상 세전과
    동일하게 총 지급액을 "—"로 표기(임금이 이 패널에서 산출되지 않음), 교통비 금액은 표시.

Files: `src/app/admin/attendance/queue/page.tsx`,
`src/components/admin/attendance/attendance-queue-client.tsx`,
`src/components/admin/attendance/attendance-payroll-client.tsx`,
`src/components/admin/admin-console.css`, `src/lib/i18n.ts`, `src/lib/attendance-export.ts`,
`src/lib/admin-attendance.ts`, `docs/engineering/11-attendance-payroll-technical-design.md`.

Verification: `npm run lint`(0 errors) + `npm run build` pass. 브라우저 프리뷰 검증은 인증된 어드민
세션 + 특정 차단 데이터(6월 임시)가 필요해 샌드박스에서 재현 불가 — 로직은 코드 리딩으로 확인.

## 2026-07-10 근태 추가수당(attendance allowance) 구현

바쁜 날/인력 부족일에 **기본 시급을 바꾸지 않고** 특정 근무일에만 추가 지급하는 "추가수당" 레이어.
보너스/인센티브가 아니라 운영상 추가수당. (마이그레이션 `202607100001`, 프로덕션 적용)

- **테이블 `attendance_pay_allowances`** — `target_date`, `target_user_id`(null=전체 시급직), `allowance_type`
  (`daily_fixed`|`hourly_extra`), `amount_yen`, `reason_type`(5종), `memo`, `status`(`active`|`cancelled`),
  생성/취소 감사 컬럼. RLS 읽기전용(본인 대상 행 또는 급여 관리자). `attendance_month_snapshots`에
  `allowance_breakdown jsonb` 추가 — 마감 시 적용 내역(id/date/type/amount/paidMinutes/calc/reason/memo) 보존.
- **계산(`attendance-pay.ts`)** — 월 활성 추가수당 로드 → **인정 근무가 있는 시급직 날짜에만** 적용.
  `daily_fixed`=하루 1회 고정, `hourly_extra`=인정분×추가시급. `expectedGross`가 이제 **기본급+추가수당**
  (월 최종 10엔 올림 1회), `baseGross`=`expectedGross−allowanceTotal`로 분리 노출. 순수 헬퍼
  `allowanceCalculatedExact`.
- **서버 액션** — `createAttendanceAllowance`/`cancelAttendanceAllowance`(service-role, `isAttendancePayrollAdmin`
  게이트). **확정된 user-month는 생성/취소 차단**(대상 지정=해당 유저, 전체=그 달 확정 스냅샷 있으면 차단) →
  변경하려면 마감 해제 후 재확정. 마감 시 `allowance_breakdown` 저장.
- **UI** — `/admin/attendance/wages`에 **추가수당 섹션**(`AttendanceAllowancesSection`, 유형/대상/날짜/금액/사유/메모,
  목록+취소). 별도 탭 없음. 급여 검토 패널에 기본급·추가수당 분리 표시. `/mobile/attendance/pay`에 본인 적용
  추가수당 섹션 + 기본급 소계.
- **Export** — 월별/직원별 Excel·PDF에 **기본급 / 추가수당 / 교통비**를 각각 별도 컬럼으로(총액=합). 교통비는 계속
  별도 총액. 직원별 일별 기본급은 base total로 정산.
- i18n: `payPanelKvBase`·`payPanelKvAllowance`·`payExportBaseWage`·`payExportAllowance`·`allow*`(어드민),
  `payAllowance*`·`payBaseSubtotal`(모바일) ko/ja/en 추가.

Files: `supabase/migrations/202607100001_attendance_pay_allowances.sql`, `src/types/database.ts`,
`src/lib/attendance-pay.ts`, `src/lib/attendance-pay-calculation.ts`, `src/lib/admin-attendance.ts`,
`src/app/admin/attendance/actions.ts`, `src/app/admin/attendance/wages/page.tsx`,
`src/components/admin/attendance/attendance-allowances-section.tsx`(신규),
`src/components/admin/attendance/attendance-payroll-client.tsx`, `src/components/attendance/attendance-pay.tsx`,
`src/lib/attendance-payroll-workbook.ts`, `src/lib/attendance-payroll-report.ts`,
`src/lib/attendance-user-payroll-export.ts`, `src/components/admin/admin-console.css`, `src/lib/i18n.ts`,
docs(11/04/05/21/01/06).

Verification: 추가수당 관련 파일 **`npx tsc --noEmit` 타입 에러 0** + `npm run lint` **에러 0**(경고만).
전체 `npm run build`는 **무관한 미추적 예약 캘린더 WIP**(`src/lib/property-operation-info.ts`,
`src/app/admin/calendar/page.tsx` — 병렬 작업, database.ts 타입/컴포넌트 prop 미정합)로 인해 통과하지 못함 —
추가수당 코드와 무관. 브라우저 프리뷰 검증은 인증된 어드민 세션 + 실제 데이터 필요로 샌드박스 재현 불가.
## 2026-07-10 Reservation Calendar Status

- Admin reservation calendar building info now has a real shared save path backed by Supabase.
- Mobile calendar map/access view now reads the same building-operation metadata as admin.
- Reservation bar internal notes are shared organization-wide and show a visual indicator on bars.
- Reservation calendar export now uses the A4 landscape print page, not reservation CSV.
- Beds24 webhook/reconcile ingestion is intentionally paused until the external integration is
  restored.

## 2026-07-10 추가수당 → 추가수당/특별수당 2구분 + 엑셀 특별수당 컬럼

- **구분(category) 도입** — `reason_type`(5종 사유) → **`category`**(`regular`=추가수당 / `special`=특별수당)로
  교체(마이그레이션 `202607100003`, 적용). 폼 필드 라벨 **"사유" → "구분"**, 옵션 2개.
- **계산 분리** — `attendance-pay.ts`가 적용 수당을 **추가수당/특별수당 버킷으로 분리 집계**
  (`allowanceRegularTotal`/`allowanceSpecialTotal` + 일별 `allowanceRegularExact`/`allowanceSpecialExact`).
  `allowanceTotal`=둘 합, `baseGross`=`expectedGross−allowanceTotal`. `hourly_extra`는 기본급은 그대로,
  추가 시급×인정시간 **차액만** 해당 구분 칸으로(요구사항대로).
- **엑셀/PDF 특별수당 컬럼 추가** — 월별·직원별 모두 `기본급 | 추가수당 | 특별수당 | 교통비 | 총액`. 폼에서
  구분에 맞춰 자동으로 해당 칸에 반영. `AdminPayrollRow`에 regular/special 분리 노출.
- **표시** — 급여 검토 패널: 추가수당·특별수당 각각 줄. `/mobile/attendance/pay`: 각 적용 수당에 구분(추가/특별)
  라벨. 임금관리 목록 행: 구분 pill(추가=info, 특별=warn) + 유형 pill.
- **취소** — 아래 목록 각 행 "취소" 버튼 + `cancelAttendanceAllowance`(기존 구현, 확인). 등록 건이 생기면 노출.
- **UI 개선(같은 날)** — 추가수당 폼을 전체 폭 4열 그리드로(오른쪽 여백 제거), 그라데이션 제거 → 크림(`--bg2`)
  단색, 사유/직원 셀렉트를 커스텀 `AdminSelectField`(공유 컴포넌트)로 교체.
- i18n `allowFieldCategory`·`allowCatRegular`·`allowCatSpecial`·`payPanelKvSpecial`·`payExportSpecialAllowance`
  (어드민), `payAllowanceRegular`·`payAllowanceSpecial`(모바일) ko/ja/en 추가.

Files: `supabase/migrations/202607100003_attendance_allowance_category.sql`, `src/types/database.ts`,
`src/lib/attendance-pay.ts`, `src/lib/admin-attendance.ts`, `src/app/admin/attendance/actions.ts`,
`src/components/admin/attendance/attendance-allowances-section.tsx`,
`src/components/admin/attendance/attendance-payroll-client.tsx`, `src/components/attendance/attendance-pay.tsx`,
`src/lib/attendance-payroll-workbook.ts`, `src/lib/attendance-payroll-report.ts`,
`src/lib/attendance-user-payroll-export.ts`, `src/components/admin/shared/admin-select-field.tsx`(신규),
`src/components/admin/admin-console.css`, `src/lib/i18n.ts`, docs(04/11/06).

Verification: 전체 `npm run build` **통과**(예약 캘린더 타입 누락도 병렬 세션이 해결, 빌드 그린), `npx tsc --noEmit`
**0 에러**, `npm run lint` **에러 0**. 신규 i18n 키 3로케일 완비 확인. 브라우저 프리뷰는 어드민 인증 필요로 미실행.

## 2026-07-10 수기 근무 입력 + 근무 위치 export + 수당 규칙 완화

현장 변수(외부 근무·출퇴근 누락) 대응. 근무가 (수기로라도) 들어가면 급여·수당이 따라붙는 구조를 완성.

- **수기 근무 입력 UI** — `/admin/attendance/queue`(검토 큐) 툴바 **"근무 추가"** → 모달(`ManualSessionModal`,
  신규): 직원·날짜·출근·퇴근(선택)·**근무 위치(자유 텍스트)**·사유. `createManualAttendanceSession` 확장 —
  **근무지(site) 대신 위치 텍스트 허용**(site 없이 저장, 위치 또는 site 중 하나 필수). ko/ja/en, 공통 모달/토스트.
- **스키마** — `attendance_sessions.manual_location text`(마이그레이션 `202607100004`, 적용).
- **근무 위치 export** — 직원별 PDF/Excel에 **"근무 위치" 열**(수기 위치 우선, 없으면 등록 근무지명).
  `UserPayrollExportRow.location` + `buildUserPayrollExportData` 세션+사이트명 조인.
- **추가수당 규칙 완화** — `daily_fixed`는 **그 날짜 출퇴근 세션이 없어도** hourly 대상이면 그 달 급여에 가산.
  `getMonthlyPayView`에 "수당 전용 일자" 루프 추가(`hourly_extra`는 인정 분 없어 미적용). 근무 없는 날 수당도 반영.
- 경량 헬퍼 `listActiveAttendanceStaff`. i18n `manual*`·`userExportColLocation` ko/ja/en.

Files: `supabase/migrations/202607100004_attendance_manual_location.sql`, `src/types/database.ts`,
`src/app/admin/attendance/actions.ts`, `src/lib/attendance-pay.ts`, `src/lib/admin-attendance.ts`,
`src/lib/attendance-user-payroll-export.ts`, `src/app/admin/attendance/queue/page.tsx`,
`src/components/admin/attendance/attendance-queue-client.tsx`,
`src/components/admin/attendance/manual-session-modal.tsx`(신규), `src/components/admin/admin-console.css`,
`src/lib/i18n.ts`, docs(04/11/24/06).

Verification: `npx tsc --noEmit` **0 에러**. build/lint는 마지막에 실행. 브라우저 프리뷰는 어드민 인증 필요로 미실행.

## 2026-07-13 연차 승인자 관리 탭 제거 + 권한 부여를 사용자 화면으로 통일 (방향 확정)

- **방향 확정:** 모든 **역할·권한 부여를 사용자 화면(`/admin/users`)으로 통일**한다. 급여 담당
  (`attendance_payroll_admin`) · 연차 결재자(`leave_approver_role`) · 시간제한 권한 예외
  (`membership_permission_overrides`) 모두 사용자 상세에서 관리. 부여 가시성은 **대표(owner)·개발자**
  전용(권한 예외 카드 기준).
- **Step 1 (이번 커밋) — 연차 '승인자 관리' 서브탭 제거.** 기능이 사용자 화면으로 이관되므로 연차 콘솔의
  승인자 관리 탭을 삭제. 연차 서브탭은 **5개**(승인 심사 / 팀 캘린더 / 직원 잔여·부여 / 문서 / 이력)로 축소.
  - 제거: `leave-approvers-view.tsx`(파일 삭제), `leave-queue-client.tsx`의 `approvers` 뷰/탭/프롭/`Shield`
    아이콘, `leave/page.tsx`의 `listAdminApprovers` fetch·프롭, `leave/actions.ts`의 `setLeaveApproverAction`.
  - **유지(의도적):** `annual-leave-admin-server.ts`의 `AdminApproverMember`/`listAdminApprovers`/
    `setLeaveApprover` — 곧 사용자 화면 권한 백엔드에서 재사용(주석 명시). `i18n.subTabApprovers` 등 승인자
    전용 문자열은 무해한 dead 항목으로 남겨둠(추후 정리).
  - **주의:** 사용자 백엔드 연결 전까지 `leave_approver_role`는 DB 직접 변경 외 경로 없음(개발 단계 허용).
- **Step 2 (다음, 디자인만) — 사용자 화면 재구현.** `design_handoff_permission_override` 핸드오프대로
  `/admin/users` 명단 + `/admin/users/[id]` 상세 + **권한 예외 카드**를 **100% 디자인만** 구현(서버 미연결).
  핸드오프에 없는 급여 담당·연차 결재자도 같은 디자인 언어로 유동 배치. 백엔드는 **디자인 컨펌 후**.
- **문서 정정(코드 대조):** 기존 status의 "연차 문서출력 미구현/모바일 잔여 미연동" 서술은 **오류**였음 —
  둘 다 이미 구현됨(위 '연차 sub-tabs' 정정 참조). 실제 잔여 연차 갭은 **신청자 알림**과
  **`employment_type` 기준 시급직 제외**뿐.
- 마이그레이션 없음. 빌드/푸시 미실행(사용자 지시), lint만.

Files: `src/components/admin/attendance/leave-queue-client.tsx`,
`src/app/admin/attendance/leave/page.tsx`, `src/app/admin/attendance/leave/actions.ts`,
`src/lib/annual-leave-admin-server.ts`(주석), `src/components/admin/attendance/leave-approvers-view.tsx`(삭제),
docs(26/05/06/01).

## 2026-07-13 사용자 화면 재디자인 (Step 2 — 디자인만, 백엔드 보류)

- **범위:** `design_handoff_permission_override` 핸드오프대로 `/admin/users` 명단 + `/admin/users/[id]`
  상세 + **권한 예외 카드**를 재구현. **디자인/인터랙션만** — 저장/부여/회수는 로컬 상태 + 토스트
  프로토타입이며 **실제 DB 미반영**(백엔드는 디자인 컨펌 후). 역할·상태 서버 액션(`users/actions.ts`)은
  보존(미사용) → 나중에 배선.
- **CSS:** `src/components/admin/users-console.css`(flow.css+perm4.css를 `.adm` 스코프로 이식,
  `--primary-tint` 추가). 기존 클래스 충돌 없음.
- **컴포넌트(신규):** `adm-dropdown.tsx`(커스텀 `.dd` 드롭다운), `users-directory-client.tsx`(명단),
  `user-detail-client.tsx`(상세 — 프로필/역할·상태/근태 권한/권한 예외 hero/부여폼/회수확인/토스트).
  급여 담당·연차 결재자는 핸드오프에 없어 상세의 **별도 '근태 권한' 카드**(owner/개발자 전용)로 배치.
- **권한 예외 카드 가시성:** owner/`developer_super_admin`만 렌더(office_admin은 미렌더). 프로토타입의
  "보는 사람" 데모 토글은 제외(세션 역할로 판정).
- **i18n:** `admin.users.console` 네임스페이스 ko/ja/en 3종 추가(권한 키 화이트리스트 라벨/설명 포함).
- **프리뷰:** ~~`src/app/users-preview/page.tsx`(임시 미인증, mock 데이터)~~ — 디자인 확인용 임시 라우트.
  **삭제 완료.** 같은 성격의 `leave-preview`도 2026-07-15에 함께 삭제됐다(둘 다 코드 참조 0건, 데이터 미조회).
- 검증: `npx tsc --noEmit` 0, `npm run lint` 0 errors, 프리뷰 렌더 확인(콘솔 에러 없음). 빌드/푸시 미실행.
- **미완(컨펌 후):** 서버 배선(역할/상태/리포트 실제 저장, 급여담당/연차결재자/권한예외 CRUD +
  `membership_permission_overrides` 연동·RLS), `27-permission-override-workflow.md`·`05-admin-web-ia.md`
  본문 갱신, 프리뷰 라우트 삭제.

Files(신규): `src/components/admin/users-console.css`,
`src/components/admin/users/adm-dropdown.tsx`, `src/components/admin/users/users-directory-client.tsx`,
`src/components/admin/users/user-detail-client.tsx`, `src/app/users-preview/page.tsx`.
Files(변경): `src/app/admin/users/page.tsx`, `src/app/admin/users/[id]/page.tsx`, `src/lib/i18n.ts`.

## 2026-07-13 사용자 권한 백엔드 연결 (Phase 1 — 실제 저장/CRUD)

디자인 컨펌 후, 재디자인 사용자 화면을 **실제 DB에 연결**. 프로토타입(로컬 상태)이던 저장/부여/회수가
이제 서버 액션 → Supabase로 반영된다. **마이그레이션 없음**(모든 컬럼/테이블 기존재).

- **결과-반환형 서버 액션** (`src/actions/users.ts` 전면 정비, FormData·redirect → `{ok,error}`):
  `setMemberRole`/`setMemberStatus`(owner·office_admin·dev, 본인 차단, office_admin은 상위 역할 부여 불가),
  `setMemberReportAccess`(`profiles.can_generate_report`), `setMemberPayrollAdmin`
  (`memberships.attendance_payroll_admin`, **owner·dev만**), `setMemberLeaveApprover`
  (`memberships.leave_approver_role`, **owner·dev만**, min-1·self-lock·시급직 제외 가드),
  `grantPermissionOverrideAction`/`revokePermissionOverrideAction`(**owner·dev만**, service-role).
- **권한키 화이트리스트** `src/config/permission-overrides.ts`(4키) + 서버 검증(키·만료 미래·사유 필수·self-grant 차단).
- **override 데이터 레이어** `src/lib/permission-overrides-server.ts`(list/grant/revoke, service-role).
  `membership_permission_overrides`는 쓰기 RLS 없음 → service-role로만 기록(설계대로). revoke=소프트(`revoked_at`).
- **`setLeaveApprover` 리팩터** — 세션 기반 → `{organizationId, actorUserId, userId, isApprover}` 명시형
  (dev 크로스-org 정확성). ⚠️ "연차 결재=전무 고정" 확정건: 현재 부여 default가 `department_head`라
  전무 지정 경로는 추후 조정 필요(기능상 승인권은 동일, 문서 도장칸만 차이).
- **클라이언트 배선:** 명단/상세가 `useTransition`으로 액션 호출, 성공/실패 토스트(에러 i18n
  `admin.users.console.err*` ko/ja/en 추가). 상세는 `listMemberOverrides` 실데이터 로드.
- 검증: `npx tsc --noEmit` 0, `npm run lint` 0 errors. 빌드/푸시 미실행.

**미완 (Phase 2 — 권한 예외 실효성, 별도):** `has_permission_override()`가 아직 어느 기능의 RLS/게이트에도
연결 안 됨 → 부여해도 실제 권한은 안 변함. 4키를 각 도메인(주문/수리/건물·객실/리포트)에
`OR has_permission_override(...)`로 채택하는 **새 마이그레이션** 필요(사용자가 적용). 도메인별 인증 모델
조사 후 단계 적용 예정. 문서: `27-permission-override-workflow.md`.

Files: `src/actions/users.ts`, `src/config/permission-overrides.ts`(신규),
`src/lib/permission-overrides-server.ts`(신규), `src/lib/annual-leave-admin-server.ts`,
`src/components/admin/users/users-directory-client.tsx`,
`src/components/admin/users/user-detail-client.tsx`, `src/app/admin/users/[id]/page.tsx`,
`src/lib/i18n.ts`, docs(27/06).

## 2026-07-13 사용자/권한 모델 개편 — P1 (접근 통제) 백엔드

결정 로그(2026-07-13 "사용자/권한 모델 개편") 기준. **P1 = 사용자 화면 접근을 개발자 기본으로 잠금 + 위임.**

- **마이그레이션(작성, 적용 대기):** `202607130001_membership_manage_users.sql` — `memberships.manage_users boolean default false`.
- **게이트:** `src/lib/user-management-access.ts`(신규) — `isDeveloper`, `actorCanOpenUserManagement`
  (개발자 또는 `manage_users` 보유), `actorCanManageUsersInOrg`(org 범위). `/admin/users`·`/admin/users/[id]`
  진입 시 미통과 → `/admin` 리다이렉트. **owner·office_admin의 자동 사용자관리 접근 제거** — 이제 개발자
  또는 위임받은 사람만.
- **액션 게이트 교체:** 역할/상태/리포트 저장의 기본 게이트를 `actorCanManageUsersInOrg`로 변경(기존
  owner/office_admin/dev → 개발자‖manage_users). 급여담당/연차결재자/권한예외는 여전히 owner‖dev(P2에서 +전무).
- **개발자 전용 액션(신규):** `setMemberManageUsers`(manage_users 위임, **재위임 불가=개발자만**),
  `assignDeveloper`(`platform_admins` 기록, 최고권한, **본인 개발자 해제 차단**=lockout 방지).
- 참고: 마이그레이션 적용 전에도 개발자는 게이트 단축평가로 정상 접근(비개발자는 차단). 김현준=개발자
  (`platform_admins`)이라 영향 없음.
- 검증: `npx tsc --noEmit` 0, `npm run lint` 0 errors.

**P1 UI 완료(2026-07-13):** 사용자 상세에 **개발자 전용 카드 "개발자 · 사용자 관리"**(isDeveloperViewer
게이트) — `개발자 지정`(assignDeveloper)·`사용자 관리 권한`(setMemberManageUsers) 토글 + 안내문.
목록/상세에서 **플랫폼 개발자를 "개발자"로 표시**(org role은 작업 드롭다운에서 별도 편집 유지 — 개발자는
플랫폼 평면). i18n `console.dev*`/`manageUsersLabel` ko/ja/en. 마이그레이션 `202607130001` **적용됨**.
프리뷰 렌더 확인(콘솔 에러 없음), tsc 0 / lint 0.

**다음 단계:** P2 전무 역할(enum+RLS 스윕+연차결재 기본값=전무), P3 상태 축소+완전차단, P4 가드형 삭제.

Files(추가): `src/lib/i18n.ts`, `src/app/admin/users/page.tsx`, `src/app/admin/users/[id]/page.tsx`,
`src/components/admin/users/users-directory-client.tsx`,
`src/components/admin/users/user-detail-client.tsx`, `src/app/users-preview/page.tsx`.
Files(P1 백엔드): `supabase/migrations/202607130001_membership_manage_users.sql`,
`src/lib/user-management-access.ts`, `src/actions/users.ts`, `src/types/database.ts`, docs(01/06).

## 2026-07-13 사용자/권한 모델 개편 — P2 (전무 역할, owner 동급)

`senior_managing_director`(전무)를 조직 역할로 추가하고 **owner와 완전 동급**으로 처리.

- **마이그레이션 2개(적용 필요, 순서 중요):** `202607130002_add_senior_managing_director_role.sql`
  (enum 값 추가) → `202607130003_senior_managing_director_owner_equivalent.sql`(`has_org_role` 재정의).
  **핵심 기법:** owner를 검사하는 모든 RLS가 `has_org_role(org, array['owner',...])`를 통과하므로,
  `has_org_role` **함수 하나만** "전무면 owner 허용 통과"로 고쳐 **정책을 하나도 안 건드리고 전역 적용**.
- **연차 결재 기본값 = 전무:** `DEFAULT_APPROVER_ROLE`를 `department_head` → `senior_managing_director`
  (`is_leave_approver()`는 non-null만 보므로 승인권은 동일, 休暇届 도장칸만 전무로).
- **config/roles.ts:** `organizationRoles`에 전무 추가(드롭다운 자동 노출) + `isOrgTopAdmin(role)=owner|전무`
  헬퍼 + `adminWebRoles`/`fieldOperationRoles`/`cleaningRecordViewerRoles`에 전무 포함.
- **앱 코드 owner-게이트 스윕:** `users/actions.ts`(canManagePermissions/canAssignRole),
  `users/[id]/page.tsx`(카드 가시성), `attendance-review.ts`(isAttendancePayrollAdmin) → 전무 포함.
  나머지(settings/announcements/complaints/invite-codes)는 동일 원칙으로 스윕(프로젝트-멤버 owner는 제외).
- **i18n:** `roles.senior_managing_director` + `announcement targetRoles` ko(전무)/ja(専務)/en(Managing Director).
- `database.ts` enum에 전무 추가. tsc 0 / lint 0.
- ⚠️ **마이그레이션 적용 전 전무 배정 금지**(enum 값 없으면 저장 실패). leave_approver_role는 text라 무관.

Files: `supabase/migrations/202607130002_*.sql`·`202607130003_*.sql`(신규), `src/config/roles.ts`,
`src/types/database.ts`, `src/lib/annual-leave-admin-server.ts`, `src/lib/attendance-review.ts`,
`src/actions/users.ts`, `src/app/admin/users/[id]/page.tsx`, `src/lib/i18n.ts`,
`src/lib/announcement-i18n.ts` + settings/announcements/complaints(에이전트 스윕), docs(06).

## 2026-07-13 사용자/권한 모델 개편 — P3 (상태 활성/비활성 + 완전 차단)

- **설계 판단(마이그레이션 없음):** Postgres는 enum 값을 삭제할 수 없고 `invited/suspended/removed`는
  초대·온보딩·디렉토리 흐름에서 실사용 중이라, enum을 **파괴적으로 줄이지 않았다.** 대신 **사용자 화면을
  활성/비활성 2개로** 두고, `비활성`은 기존 **`suspended`**(이미 온보딩에서 차단)로 매핑. 안전 + 무마이그레이션.
- **완전 차단(신규):** `setMemberStatus`가 상태 저장 시 **Supabase auth 밴까지** 적용 —
  `service.auth.admin.updateUserById(userId, { ban_duration: active ? "none" : "876000h" })`. 활성→언밴,
  비활성→밴. 이제 조직 접근 차단(기존 세션 로직)뿐 아니라 **로그인 자체가 차단**됨. 본인 상태 변경은
  기존대로 차단되어 self-lockout 없음.
- **UI:** 상태 SET 드롭다운 = 활성/비활성(비활성 저장 시 `suspended`), 필터 = 활성/비활성(비활성 = non-active
  전체), 표시/상태 pill은 active→활성(green) / 그 외→비활성(muted)로 축약. i18n `console.statusActive/
  statusInactive` ko(활성/비활성)·ja(有効/無効)·en. tsc 0 / lint 0, 프리뷰 확인.
- 참고: 이 변경 전부터 있던 suspended/invited 계정은 auth 밴이 안 걸려 있음 — 필요시 1회 백필(선택).
- **다음:** P4 가드형 하드 삭제(활동 기록 있으면 차단, 허용 시 auth 계정까지 삭제, 2단계 확인).

Files: `src/actions/users.ts`, `src/components/admin/users/users-directory-client.tsx`,
`src/components/admin/users/user-detail-client.tsx`, `src/lib/i18n.ts`, docs(06). 마이그레이션 없음.

## 2026-07-13 사용자/권한 모델 개편 — P4 (가드형 하드 삭제) + 본인 행 정리

- **가드형 삭제(`deleteMember`):** 기본은 비활성, 하드 삭제는 **실수/미활동 계정 정리용**. **활동 기록
  가드(넓게, 옵션 A):** `attendance_sessions.user_id` / `cleaning_sessions.staff_user_id` /
  `annual_leave_requests.user_id` 중 하나라도 있으면 **삭제 차단**(`has_activity`) → 비활성 유도(기록 보호).
  기록 없으면 memberships→profiles→**auth 계정까지** 삭제(전체 제거). 개발자‖manage_users 게이트, **본인
  삭제 차단**. 마이그레이션 없음(기존 테이블·auth API).
- **UI:** 사용자 상세 하단 **위험 존**(destructive) — "회원 삭제" + 안내 + **2단계 확인**(취소/삭제).
  본인(self) 상세엔 미표시. i18n `console.delete*`/`toastDeleted`/`errHasActivity` ko/ja/en.
- **본인 UI 정리(목록+상세):** 목록에서 **내(self) 행의 작업(역할/상태) 컨트롤을 "—"로 대체**하고,
  **본인 상세에선 편집 카드 전부 숨김**(역할·상태·개발자관리·근태권한·권한예외·삭제 → 프로필 정보만 표시).
  최고권한이 자기 자신을 설정할 필요가 없고, 자기 변경은 어차피 서버에서 차단(self_update_blocked)됨.
- 검증: `npx tsc --noEmit` 0, `npm run lint` 0 errors, 프리뷰 렌더 확인(삭제 존·본인행 "—").
  (프리뷰 콘솔에 편집 중간 HMR stale 에러가 남을 수 있으나 옛 라인번호 참조로, 현재 컴파일과 무관.)

**→ P1~P4 전부 코드 완료.** 적용 대기 마이그레이션: `202607130002`·`003`(전무, ①→② 순서). P3/P4는 마이그 없음.

Files: `src/actions/users.ts`, `src/components/admin/users/user-detail-client.tsx`,
`src/components/admin/users/users-directory-client.tsx`, `src/lib/i18n.ts`, docs(06). 마이그레이션 없음.

## 2026-07-13 권한 예외 실효성 연결(enforcement) + 임시 프리뷰 삭제 — 마무리

권한 예외가 이제 **부여하면 실제 권한이 바뀝니다**(기존엔 카드에 기록만).
- **마이그레이션(적용 필요):** `202607130004_permission_override_enforcement.sql`
  - `order_processor` → `order_requests` UPDATE RLS에 `OR has_permission_override(...)` 추가(주문/비품 상태변경).
  - `maintenance_status_change` → `maintenance_reports` UPDATE RLS 동일.
  - `property_room_manage` → `properties`/`rooms`에 override 관리 정책 신설 + authenticated DML 그랜트
    (쓰기는 여전히 platform-admin 또는 override 보유자만 RLS로 허용).
- **앱 게이트(리포트):** `can_generate_report`는 RLS가 아니라 앱에서 검사 →
  `hasPermissionOverride()`(`permission-overrides-server.ts`)를 `generateDailyReport`(mobile)에 추가.
  활성(미만료·미회수) override면 시급직도 리포트 생성 가능.
- **정리:** 임시 디자인 검증 라우트 `src/app/users-preview` **삭제**.
- 검증: `npx tsc --noEmit` 0, `npm run lint` 0 errors. 문서(27/06) 갱신.

**→ 사용자/권한 개편 전체 완료.** 남은 적용 마이그레이션: `202607130002`·`003`(전무) + `202607130004`(권한예외 enforcement).

Files: `supabase/migrations/202607130004_permission_override_enforcement.sql`(신규),
`src/lib/permission-overrides-server.ts`, `src/actions/task-report.ts`,
`src/app/users-preview/`(삭제), docs(27/06).

## 2026-07-13 권한 예외 부여 폼 UI 정리

- **권한 키 드롭다운:** 좌측 mono 키 컬럼 → **세로 스택**(라벨 굵게 → `permission_key`(mono, muted) → 설명)으로
  정리해 스캔이 쉬워짐. `adm-dropdown.tsx` rich 렌더 + `users-console.css`(`.dd__opt__key`/`--wide` 정렬).
- **만료일시:** 네이티브 `datetime-local` → 앱 공용 **`AdminDatePicker`(팝오버 달력) + `AdminTimePicker`(팝오버
  시간)** 로 교체. 날짜+시간을 각각 고르면 `form.expires`(YYYY-MM-DDTHH:mm)로 합침. `min`=오늘.
- **공용 `AdminDatePicker` 보강(빈 값 안전):** 값이 비었을 때 달력이 깨지던 것(`calendarMonth=""`)을
  min→오늘 달로 폴백, `placeholder` prop 추가(빈 트리거 표시). 기존 호출부(항상 값 있음)엔 영향 없음.
- i18n `console.datePrev/dateNext/dateToday/datePlaceholder` ko/ja/en. 검증: tsc 0 / lint 0, 프리뷰에서
  빈 값 달력(2026년 7월·31칸·Invalid 없음)·드롭다운 스택·콘솔 무에러 확인 후 임시 프리뷰 삭제.

Files: `src/components/admin/users/adm-dropdown.tsx`, `src/components/admin/users/user-detail-client.tsx`,
`src/components/admin/users-console.css`, `src/components/admin/shared/admin-date-picker.tsx`,
`src/lib/i18n.ts`, docs(06).

## 2026-07-13 사용자/권한 기능 — 완료 정리 ✅

사용자/권한 개편 이니셔티브를 **완료**로 마감. 멤버 라이프사이클(초대 → 역할·권한 관리 → 비활성 → 삭제)이
모두 **사용자 화면 한 곳**으로 통일되고 실제 동작한다.

**완료 범위:**
- 접근 통제(개발자 기본 + `manage_users` 위임, 재위임 개발자만), 개발자 지정(`platform_admins`)
- 전무(`senior_managing_director`) = owner 동급(RLS는 `has_org_role` 1함수로 전역, 연차 결재 기본=전무)
- 상태 활성/비활성 + 비활성=Supabase auth 밴(로그인 차단, 기존 온보딩 "disabled"와 정합)
- 가드형 하드 삭제(활동 기록 있으면 차단, 없으면 auth 계정까지 삭제, 2단계 확인)
- 권한 예외 CRUD + **enforcement 연결**(주문/수리=RLS, 건물·객실=RLS+grant, 리포트=앱 게이트)
- 초대코드(팀코드) 관리를 `/admin/users/invites`로 이전(설정→리다이렉트), 게이트 통일
- 본인 UI 정리(목록 작업 "—", 본인 상세 편집 카드 숨김), 재디자인 사용자 명단/상세(핸드오프 100%)
- 권한 예외 폼 정리(권한 키 세로 스택, 만료일시 커스텀 팝오버 피커)

**적용 필요 마이그레이션(전부 적용 시 실동작):** `202607130001`(manage_users, 적용됨),
`202607130002`·`003`(전무, 적용됨), `202607130004`(권한 예외 enforcement — **미적용 시 적용 필요**).

**의도적으로 남긴/후속 항목(완료 판단에 지장 없음):**
- 권한 예외 **만료 상한 없음** — 현재 미래이기만 하면 최대 9999년까지 가능(설계상 "영구 금지" 취지와는
  일부 어긋나나, 사용자 결정으로 상한 미적용). 필요 시 피커 `max` + 서버 검증에 상한 추가.
- 연차 stage 3(신청자 알림), employment_type 기반 시급직 연차 제외는 **연차 도메인** 후속(사용자 기능 아님).
- `getManageableOrganizations`는 `manage_users` 기준으로 정렬됨(초대 org 선택).

검증 전반: `npx tsc --noEmit` 0, `npm run lint` 0 errors 유지. 실기기 E2E 클릭 확인은 대표님 몫으로 남김.

## 2026-07-13 예약 캘린더 A4 인쇄 폭 동적 계산 수정

`/admin/calendar/print` 일자 컬럼 폭을 고정 `7.78mm` → `calc((256mm - var(--label-width)) /
<dateCount>)` 동적 계산으로 변경. 고정폭에서는 30~31일 달(예: 7월 31일 → 약 275mm 필요)이 A4 landscape
콘텐츠 폭(약 257mm)을 넘어 `overflow: hidden`으로 우측 날짜가 잘렸음. 이제 28~31일 어떤 달 길이든 라벨
컬럼+전체 일자 컬럼이 한 페이지에 맞는다. 예약 바는 공유 `--day-width` 변수를 기준으로 배치되어 정렬
유지. 상세: `docs/product/15-reservation-calendar.md` → "2026-07-13 A4 Print Fit Fix". Files:
`src/app/admin/calendar/print/page.tsx`.

## 2026-07-13 현장 매니저·직원 어드민 웹 접근 허용 (문서-코드 정합 후속)

문서 감사 중 `05-admin-web-ia.md`의 "part_time 제외 전원 어드민 접근" 서술이 코드(`adminWebRoles`)와
어긋난 게 발견됨. 대표님 확인 결과 **문서 의도(현장 매니저·직원도 접근 가능)가 정답** → 코드를 정정.

- `src/config/roles.ts` `adminWebRoles`에 `field_manager`·`staff` 추가(= part_time 제외 전원 접근).
- **접근 ≠ 기본 착지 분리:** 새 헬퍼 `defaultsToAdminSurface(role)`(field_manager/staff/part_time → 모바일,
  그 외 → 어드민)로 `preferredMode`(`session.ts`)·`getDefaultRouteForRole`(`onboarding.ts`)를 교체 →
  현장 인력은 어드민 접근은 되지만 **기본 착지는 모바일 유지**(기존 동작 불변).
- `canSwitchToFieldMode`를 `role !== 'part_time_staff'`로 완화(직원도 어드민↔현장 모드 전환 가능).
- 민감 페이지(사용자/설정/급여)는 각자 더 강한 페이지별 게이트를 그대로 유지.
- 검증: `npx tsc --noEmit` 0, `npm run lint` 0 errors. 문서 `05-admin-web-ia.md` 정정.

Files: `src/config/roles.ts`, `src/lib/session.ts`, `src/lib/onboarding.ts`, docs(05/06).

## 2026-07-13 근태·사용자·예약 캘린더 — 완료 정리 (연기 항목 명시)

세 도메인의 코드·문서 정합성 작업을 마감. 문서 감사(3도메인)로 나온 코드↔문서 불일치를 코드=정답 기준으로
전부 정정했고(9개 문서, 별도 항목 참조), 남은 것은 아래 **의도적 연기** 항목뿐.

- **사용자/권한 — 완료 ✅.** 접근 통제·전무·상태·삭제·권한 예외(enforcement 포함)·초대코드 이전·UI·문서 전부.
  마이그레이션 `202607130001~0004` **적용 확인**(DB 상태 직접 검증).
- **근태 — 코어 완료 ✅.** 출퇴근·급여(PDF/Excel export, 급여 PDF "총 지급액" 열 잘림 수정 포함)·교통비·
  추가/특별수당·정정·수기 근무입력(근무 위치)·명단·전무 게이트·문서 정합. 
  - **연기:** **연차(annual leave)** 잔여(신청자 알림, `employment_type` 시급직 제외, 결재 흐름 실검증) —
    **연차 결재 담당 전무가 아직 미가입**이라 가입 후 진행.
- **예약 캘린더 — 기능 완료 ✅.** 관리자 콘솔 4뷰·A4 인쇄(폭 동적 계산)·Building info 실저장·모바일 캘린더·문서 정합.
  - **연기:** **Beds24 실시간 연동(webhook/reconcile)** — 인프라 재작업 중(파일:본인). **알림(notifications)** —
    예약 관련 알림은 후속.

검증 전반: `npx tsc --noEmit` 0, `npm run lint` 0 errors 유지.

Files: docs(06) — 상태 기록.

## 2026-07-14 어드민 수리·점검 콘솔 — 디자인 구현 완료 (목데이터)

`/admin/maintenance`가 기존 목록 카드 화면 → **운영 콘솔**로 교체됐다. Claude Design 핸드오프를 100%
이식한 것으로, **데이터는 전부 목데이터**이고 백엔드 연동은 후속이다(청소 콘솔과 동일한 순서).

- **3뷰**: 현황 보드(접수/처리중/무효 3칼럼, 완료는 제외) · 목록·이력 · 완료. KPI 5칸(접수·처리중·긴급·
  오래된 미해결·완료).
- **우측 상세 패널** + **예외 개입 모달 3종**(강제 완료 / 무효 처리 / 삭제, 각각 사유 메모 선택).
- **파생 값**: 재실 중(예약 `ci ≤ 오늘(Tokyo) < co`) · 오래된 미해결(`open` + 접수 72h 초과). 저장 안 함.
- **날짜/드롭다운은 공용 프리미티브**(`AdminDateRangePicker`, `AdmDropdown`) — 어드민 캘린더 캐논 준수.
- **내보내기 버튼 없음** — 핸드오프에 없어서 뺐다(한시적 예외). 서버 액션은 살아 있고, 백엔드 연동 시
  `<AdminExportButtons>`로 다시 붙인다.
- 청소 전용 CSS에 있던 공용 콘솔 프리미티브를 `admin-console.css`로 승격(수리·점검이 두 번째 소비자).
- i18n `dictionary.maintenance.console` ko/ja/en 동시 추가.

검증: `npx tsc --noEmit` 0, `npm run lint` 0 errors, `npm run build` 통과, 3뷰·패널·모달 브라우저 렌더 확인
(콘솔 에러 0).

**남은 것(후속 사이클)**: 마이그레이션(`priority`/`category`/`resolution_memo`/`completed_at`/
`resolution_image_urls`/`cancelled` 상태) → 실데이터 연결 → 예외 개입 서버 액션 → 내보내기 재부착 →
모바일 신청 폼 카테고리 10종·우선순위 4종 교체.

Files: `src/app/admin/maintenance/page.tsx`, `src/app/admin/maintenance/actions.ts`(주석),
`src/components/admin/maintenance/*`(7개 신규), `src/components/admin/admin-console.css`,
`src/components/admin/cleaning/cleaning-console.css`, `src/lib/i18n.ts`,
docs(05-admin-web-ia / 08-maintenance-workflow / 01-decision-log / 06-current-status).

## 2026-07-14 수리·점검 — 백엔드 연동 + 모바일 현장 처리 (✅ 완료, 2026-07-15 확정)

어드민 콘솔이 목데이터 → **실데이터**로 붙었고, 그동안 없던 **모바일 현장 처리 UI**를 만들었다.

- **스키마**: `priority` / `category`(10종) / `resolution_memo` / `resolution_image_urls` /
  `completed_at` / `completed_by` / `completed_by_admin` / `is_building_only` 추가.
  상태 enum 재정의 — `resolved` 폐기(→ `closed` 병합), `cancelled` 추가. `property_name` 따라잡기.
- **모바일**: 상세 화면에 "현장 처리" 블록 신설 (상태 + 처리 메모 + 완료 사진 ≤5). 신청 폼의
  카테고리·우선순위가 이제 실제로 저장된다(그전엔 전부 버려졌다).
- **어드민**: 예외 개입(강제 완료 / 무효 처리 / 삭제)이 실제 서버 액션.
  **Excel/PDF 내보내기는 없다**(확정) — 버튼·서버 액션 모두 삭제.
- **같이 고친 버그**: `property_name` 마이그레이션 누락 · 상태 변경 silent-success · RLS UPDATE 정책의
  `staff` 누락 · 건물 전체 신고가 로케일별 문자열로 저장되던 문제.

검증: `npx tsc --noEmit` 0, `npm run lint` 0 errors, `npm run build` 통과, `/admin/maintenance`와
`/mobile/maintenance/new` 라우트 컴파일·인증 게이트 확인.

> ✅ **마이그레이션 적용 완료 (2026-07-14).** `202607160001_maintenance_backend.sql`이 연결된
> Supabase 프로젝트에 반영됐고, 원격 DB에서 직접 확인했다 — 컬럼 22개, enum 3종
> (`maintenance_status` / `maintenance_priority` / `maintenance_category`), 인덱스 2개,
> RLS UPDATE 정책에 `staff` + `with check` 포함, 스토리지 정책에 `maintenance-resolutions` 폴더 포함,
> security advisor 신규 경고 없음. 적용 시점 테이블 행 수가 0이라 `resolved`→`closed` 병합과
> 건물 전체 백필은 각각 0행에 적용됐다.
>
> ✅ **기능 완료 확정 (2026-07-15).** 라이브 DB에 테스트 신고 6건을 사진 첨부로 삽입해
> (상태 4종 · 긴급 · 72h 초과 · 건물 전체 · 완료사진 포함) 스토리지 업로드 경로와 public 읽기를
> 실제로 검증했다 — 신고 사진(`maintenance-reports/`)·완료 사진(`maintenance-resolutions/`) 모두
> 인증 없이 `HTTP 200 image/png`로 열린다(스토리지 정책 통과). 코드 외 미검증이던 마지막 경로가
> 닫혔다. **수리·점검은 완료.** 유일한 후속 항목은 긴급 건 푸시 알림이며, 이는 개발 완료 후 출시 전
> **프로젝트 전체 알림 단계**에서 일괄 구현한다(수리·점검만의 미완이 아님).

Files: `supabase/migrations/202607160001_maintenance_backend.sql`, `src/types/database.ts`,
`src/lib/maintenance-constants.ts`(신규), `src/lib/maintenance-reports.ts`,
`src/lib/admin-maintenance.ts`(신규), `src/app/admin/maintenance/{page,actions}.ts(x)`,
`src/app/mobile/requests/maintenance/actions.ts`(신규),
`src/app/mobile/requests/maintenance/[id]/page.tsx`, `src/app/mobile/maintenance/new/actions.ts`,
`src/components/requests/maintenance-handling-form.tsx`(신규),
`src/components/requests/{maintenance-create-form,request-image-upload,requests-filter-view}.tsx`,
`src/components/cleaning/maintenance-linked-form.tsx`, `src/components/admin/maintenance/*`,
`src/lib/i18n.ts`, docs(04/05-eng, 05/08-product, 01/06-planning).

## 2026-07-15 분실물 — 모바일 반환(현장 처리) 백엔드 연동 (디자인 이식 + 백엔드)

수리·점검과 **동일한 매커니즘**을 분실물에 이식했다. 그동안 모바일 분실물은 등록·조회·삭제만 됐고
상태 변경 UI가 없었다(상태 진행바는 읽기 전용). 이번에 **현장이 모바일에서 직접 처리**(상태 변경 +
처리 메모 + 증빙 사진)하게 만들었고, 특히 **반환완료**(손님에게 전달)를 누구나 처리할 수 있다.

- **디자인**: Claude Design 핸드오프(`Foldy 분실물 반환 (mobile)/분실물 반환 처리 (mobile).html`)
  100% 이식. 기존 상세 화면은 그대로 두고, 읽기 전용 상태 스테퍼를 처리 블록으로 승격.
- **상태**: `lost_item_status`에 `returned`(반환완료) 추가(enum ADD VALUE). 완료 = returned/disposed.
- **스키마**: `handling_memo` / `handling_image_urls` / `handled_at` / `handled_by` /
  `handled_by_admin` 추가. storage 폴더 화이트리스트 += `lost-found-handling`.
- **모바일**: 상세에 처리 블록 신설(상태 칩 5 + 메모 + 사진 ≤5). 반환완료는 되돌릴 수 없어 저장 전
  canonical `BottomSheet`로 확인. 완료 → 처리 이력 카드, 파트타임 → 읽기 전용 + 잠금.
- **버그 함께 수정**: lost_items UPDATE RLS에서 `staff` 누락(수리·점검과 동일) → 추가 + `with check`.

검증: `npx tsc --noEmit` 0, `npm run lint` 0 errors, `npm run build` 통과.

> ⚠️ **대표님 작업 필요**: 마이그레이션 `202607170001_lostfound_return.sql`을 Supabase 대시보드
> SQL 에디터에서 실행해야 한다. 적용 전에는 `/mobile/requests/lost-found/[id]`가 없는 컬럼을 읽으려다
> 깨진다. (수리·점검 때와 동일한 방식.) 적용 후 라이브 E2E 1회 권장.
>
> **범위**: 이번은 **모바일까지**. 대시보드(어드민)의 반환 이력 표시·예외 개입 UI는 후속.

Files: `supabase/migrations/202607170001_lostfound_return.sql`(신규), `src/types/database.ts`,
`src/lib/lost-found-constants.ts`(신규), `src/lib/lost-found.ts`,
`src/app/mobile/requests/lost-found/actions.ts`(신규),
`src/app/mobile/requests/lost-found/[id]/page.tsx`,
`src/components/requests/lost-found-handling-form.tsx`(신규),
`src/components/requests/request-image-upload.ts`,
`src/app/admin/lost-found/{page,[id]/page}.tsx`, `src/components/requests/requests-filter-view.tsx`,
`src/lib/i18n.ts`, docs(04/05-eng, 09-product, 01/06-planning).

## 2026-07-15 분실물 — 반환완료 전용 목록 화면 (모바일)

반환 처리에 이은 후속. 반환이 쌓이면 일반 목록에서 진행 중 건에 묻혀서, **반환완료만 모아 보는
전용 화면**을 추가했다. Claude Design 핸드오프(반환완료 분실물 목록) 이식.

- **진입점**: 요청 → 분실물 탭 "내 등록" 토글 옆의 네이비 "반환완료" pill →
  `/mobile/requests/lost-found/returned`.
- **화면**: 통계(총 반환/이번 달/이번 주, Tokyo 서버 계산) + 검색 + 기간(전체/오늘/7일/30일)·건물
  필터(canonical BottomSheet) + 월별 그룹 카드(반환일시·처리자·위치·메모).
- **데이터**: `getReturnedLostItems(session)` — `status='returned'`, `handled_at` 내림차순, 기간 무제한.
- **범위**: 기간 필터 프리셋만(커스텀 범위는 후속). DB 변경 없음(반환 처리 마이그레이션에 포함됨).

검증: `npx tsc --noEmit` 0, `npm run lint` 0 errors, `npm run build` 통과(`/mobile/requests/lost-found/returned` 라우트 등록 확인).

Files: `src/app/mobile/requests/lost-found/returned/page.tsx`(신규),
`src/components/requests/returned-lost-found-list.tsx`(신규),
`src/lib/lost-found.ts`, `src/components/requests/requests-filter-view.tsx`,
`src/app/mobile/requests/page.tsx`, `src/lib/i18n.ts`, docs(09-product, 16-product, 06-planning).

## 2026-07-29 어드민 콘솔 정합성 수정 2건

**1. 청소 대시보드 객실 정렬.** `/admin/cleaning` 오늘 현황/기록의 객실 카드가 예약 조회 순서 그대로
렌더링돼 가부키초가 `402 → 302 → 202`처럼 뒤섞여 보이던 문제. `compareRoomLabel()`
(`src/lib/room-label-normalization.ts`, 신규)을 추가하고 `src/lib/admin-cleaning.ts`에서
**건물 순 → 객실번호 오름차순**으로 서버에서 한 번만 정렬한다. 숫자 구간을 숫자로 비교하므로
`202 < 302 < 402`, `AB201 < AB202 < AB301`, `8 < 9 < 10`. 기록 탭은 날짜 순서를 유지한 채 같은 날짜
안에서만 재정렬하며, 화면 테이블과 Excel/PDF 내보내기가 같은 배열을 공유한다. Docs: 07-product.

**2. 근태 subnav 탭 간 시각 일관성.** 연차 탭에서만 (a) 배지 칩이 사라져 탭 위치가 밀리고 (b) 우측이
피커 대신 페이지 제목과 중복되는 정적 텍스트로 나오던 문제. 연차 페이지도 배지를 넘기도록 수정하고,
정적 텍스트 폴백을 제거했으며, 출근자 명단에만 적용되던 solid navy 활성 스타일(`.subnav__t--entry`)을
삭제해 7개 탭의 활성 스타일을 통일했다. Docs: 05-product, 01-planning(결정 로그).

검증: `npm run lint` 0 errors, `npm run build` 통과. 실제 로그인 화면 확인은 사용자 몫.

Files: `src/lib/room-label-normalization.ts`, `src/lib/admin-cleaning.ts`,
`src/app/admin/attendance/leave/page.tsx`, `src/components/admin/attendance/attendance-subnav.tsx`,
`src/components/admin/admin-console.css`, docs(07-product, 05-product, 01-planning, 06-planning).

## 2026-07-30 — 모바일 지시(받은/보낸)

관리 콘솔에만 있던 받은/보낸 지시를 모바일에 반영했다. 기존 **공유함 탭을 지시 탭으로 재구성**해
탭 수는 7개 그대로다. 탭 안에 받은/보낸 세그먼트(Bell/Megaphone + 카운트)를 두고, 상태 그룹은
콘솔과 같은 순서(받은: 지연 → 해야 할 지시 → 진행 중 → 완료 / 보낸: 미확인·대기 → 진행 중 → 완료)를
쓴다. 탭 배지는 미확인 받은 지시 건수.

받은 지시는 오늘/내일/관리함에도 계속 보이고, **내가 보낸 지시는 내 일정 뷰에서 빠진다**(대상자의
일정이므로 — 콘솔 `myOwn` 과 동일). 지시 판별 술어는 `src/lib/task-directives.ts` 한 곳으로 모으고
콘솔 `helpers.ts` 는 재수출만 하도록 바꿔 쌍둥이 파일 분기를 막았다.

담당자별 진행률 바는 **구현하지 않았다** — `task_participants` 에 담당자별 완료 상태가 없어
현재 데이터 모델로 만들 수 없다. 보낸 지시 카드는 담당 인원 수 + 작업 상태만 보여준다.

검증: `tsc --noEmit` 0 errors, `npm run lint` 0 errors(경고 11 = 기존). **`npm run build` 미실행**
(개발 서버 구동 중). 실제 기기 확인은 사용자 몫.

Files: `src/lib/task-directives.ts`(신규), `src/lib/i18n.ts`,
`src/components/tasks/{tasks-workspace,task-card,task-detail-view}.tsx`,
`src/components/admin/tasks/helpers.ts`, `src/app/mobile/tasks/page.tsx`,
`src/app/mobile/tasks/[id]/actions.ts`, docs(18·16·23-product, 01·06-planning, 09-engineering).

## 2026-07-30 — 반복 회차 건너뛰기

오늘/내일 화면에서 반복 카드를 삭제하면 시리즈 전체가 사라지던 문제를 고쳤다. 반복 작업을 회차로
보고 있을 때는 삭제 시 `이 날짜만 건너뛰기` / `반복 전체 삭제` 를 먼저 묻는다(BottomSheet).
건너뛴 회차는 기존 `task_occurrence_state` 의 `skipped` 로 남고 반복은 예정대로 계속되며,
6초짜리 실행 취소 토스트가 뜬다. 새 테이블·새 개념 없음.

함께 고친 것: 모바일·콘솔의 회차 필터가 완료만 걸러 **건너뛴 회차가 목록에 남던** 문제
(`state !== "completed"` → `!state`).

관리 콘솔에도 같은 선택지를 붙였다 — 오늘/내일 목록의 반복 행 `⋯` 메뉴가 회차 날짜를 들고 열리고,
삭제 시 `RecurDeleteModal` 이 뜬다. 상세 패널 삭제와 관리함처럼 회차가 아닌 목록은 의도적으로
시리즈 삭제 그대로다.

검증: `tsc --noEmit` 0 errors, `npm run lint` 0 errors. `npm run build` 미실행(개발 서버 구동 중).

## 2026-07-31 — 콘솔 "오늘 진행 현황" 집계 오류

오늘 탭이 9건인데 레일의 대기가 2로 뜨던 문제. 레일이 `isTodayTask || isOverdue` 만 세는데
`isTodayTask` 는 반복 작업을 제외하도록 되어 있어 반복 회차 7건이 빠졌다. 레일 집계를 탭
배지(`todayCount`)와 같은 기준(일회성 + 오늘 회차 + 반복 지연)으로 맞췄다. 반복은 회차별 상태가
없으므로 행 `status` 로 대기/진행 중을 가른다. Docs: 28-product.

검증: `tsc --noEmit` 0 errors, `npm run lint` 0 errors.

## 2026-07-31 — 지시 보내기 진입점 (콘솔 + 모바일)

지시를 보는 화면은 있는데 보내는 수단이 없던 문제. 콘솔 `보낸 지시` 뷰에 인라인 **지시 보내기**
트리거를 넣고(`AddDraft.ctx = "instr"`, 날짜 기본 오늘, 대상 없으면 저장 불가), 모바일에는
생성 폼의 **"지시로 보내기" 토글** + `보낸 지시` 화면 진입점(`?directive=1`)을 추가했다.

모바일은 그동안 `is_directive` 를 쓰는 경로가 아예 없어 모든 공유가 peer 공유로만 저장됐다 —
이제 서버가 `is_directive: directive && shareIds.length > 0` 로 콘솔과 같은 규칙을 쓴다.

검증: `tsc --noEmit` 0 errors, `npm run lint` 0 errors(경고 11 = 기존). Docs: 18-product.

## 2026-07-31 — 참여자 재초대(Re-sharing) 통일: 문서 쪽(참여자 허용)

참여자 추가 권한이 모바일(참여자 허용)과 콘솔(작성자만)로 갈라져 있었다. 문서가 "참여자도 재공유
가능" 이라 **콘솔을 열어** 통일했다.

**부르기만 열고 축출은 잠갔다.** 콘솔 `shareConsoleTask` 는 피커 체크 상태로 집합을 재조정하는
구조라 그냥 열면 참여자가 다른 참여자를 뺄 수 있다 — 작성자가 아니면 제거분을 버리고 추가만
적용하며, `is_directive` 전환도 무시한다. 팝오버에서도 기존 참여자 행을 잠갔다.

지시 작업에 참여자가 누군가를 추가하면 그 사람에게는 원 작성자가 보낸 지시로 보인다(실제 초대자는
`task_participants.added_by_user_id`). 소유자가 이 점을 알고 편의를 택한 결정.

검증: `tsc --noEmit` 0 errors, `npm run lint` 0 errors(경고 11 = 기존).

## 2026-07-31 — 투두 모바일↔콘솔 불일치 정리 (3건)

1. **반복 옵션 비대칭 해소** — 모바일에 `weekends`, 콘솔에 `yearly` 추가. 라벨과 엔진 지원은 원래
   양쪽에 다 있었고 선택 목록에서만 빠져 있었다. 콘솔 주석의 "yearly 백엔드 미지원" 은 오기라 정정.
2. **모바일 목록 일괄 삭제에 실행 취소 추가** — 상세 삭제에만 있던 되돌리기를 목록에도. 서버가 실제
   지운 id 만 돌려주고, 클라이언트 되돌리기 상태를 id 배열로 일반화해 두 경로가 한 토스트를 쓴다.
3. **완료 로그 조회 중복 제거** — `admin-tasks.ts` 가 `tasks.ts` 의 `getTaskCompletions()` 에 위임.
   콘솔 완료·기록과 모바일 완료·기록/업무일지가 같은 소스를 보게 된다.

검증: `tsc --noEmit` 관련 오류 0, `npm run lint` 0 errors(경고 11 = 기존). Docs: 18-product.

## 2026-08-03 — 투두(Todoist) 기능 완료

구현·문서·커밋에 더해 **실제 동작 확인까지 완료**(소유자 확인, 2026-08-03). 이후 투두 관련
작업은 신규 요구사항이나 회귀 대응으로만 다룬다.

마지막 투두 커밋: `537bbe5` (2026-07-31, 화면 간 불일치 정리 — 반복 옵션 · 삭제 되돌리기 ·
완료 집계 단일화).

## 2026-08-03 — 연차 자기부여 권한 구멍 차단

직원이 모바일에서 **자기 연차 부여일수·입사일을 무제한으로 설정**할 수 있던 문제. service-role
쓰기라 RLS 가 못 막는데, 상한(40/8)·활성 멤버십·시급직 제외 검사가 관리자 경로에만 있었다.

검증을 **유일한 쓰기 지점**인 `setAnnualLeaveBaselineForUser()` 안으로 옮겨, 호출자가 늘어나도
자동 적용되게 했다. 관리자 경로의 하드코딩 상수도 공용 상수를 참조하도록 정리.

파트타임이 모바일 연차 화면에서 저장하면 이제 이유가 보이는 문구가 뜬다(`exSetupHourlyErr`,
ko/ja/en). 해당 페이지에 역할 게이트가 없어 진입 자체는 가능한 상태 — 게이트 추가는 별건.

검증: `tsc --noEmit` 관련 오류 0, `npm run lint` 0 errors. Docs: 05-engineering.

## 2026-08-03 — 감사 잔여 항목 일괄 처리 (에이전트 4대 병렬)

**연차 승인** 잔여 계산이 기사용분을 차감하지 않아 **초과 경고가 발화 자체를 하지 않던** 문제를
정본 함수 위임으로 해소. **근태**는 로스터 상태키 dead code, 어드민 정정 큐 증빙 사진 누락, 정정
재요청 중복 pending 3건 수정(급여 총액 불일치는 오탐). **린넨**은 건물명 현지화·목록 헤더·모바일
사진 편집·어드민 세션 가드·revalidate 통일.

**CSS 변수 충돌**은 전면 정리했다. `.adm` 42파일 887건 + 나머지 6개 스코프(`.cx` `.sg`
`.att`/`.lv`/`.trn` `.authx`) 14파일 361건을 접두어(`--adm-*` `--cx-*` `--sg-*` `--att-*`
`--authx-*`)로 치환. **값을 바꾸지 않아 렌더 결과는 픽셀 동일**이고, `.adm` 안 공용 컴포넌트가
이제 globals 값을 제대로 받는다. `/account` 의 임시 하드코딩 4곳도 토큰으로 원복.
규칙은 `01-decision-log` · `05-admin-web-ia` 에 ABSOLUTE 로 기록.

**결정 대기 3건**: ① 잔여 초과 승인 이력 조회 여부 ② 출근자 명단 전화번호 노출 범위(현재 전
조직원, 의도된 것으로 보이나 페이지 주석과 모순) ③ 린넨 자동 합산의 운영 리스크(사무실 정정
덮어쓰기 · 1행 삭제 = 그날 전체).

검증: `tsc --noEmit` 관련 오류 0, `npm run lint` 0 errors(경고 11 = 기존).

## 2026-08-03 — 결정 대기 3건 확인 완료

**① 잔여 초과 승인 — 조치 불필요.** 원격 DB 조회 결과 승인 사용합계가 부여총액을 넘는 사용자
**0명**. 다만 데이터가 소량(연차 요청 3건 중 승인 1건, baseline 2행)이라 **경고가 고장 난 채로
실사용에 들어가기 전에 잡은 것**에 가깝다. 정정 요청 대기도 0건이라 근태 쪽에서 우려한 legacy
중복 pending 정리도 불필요.

**② 출근자 명단 — 주석만 정정.** 개방은 `roles.ts` 의 "roster is not a privileged view" 로 확정된
의도이고, 페이지 주석이 말하던 리다이렉트 코드는 존재한 적이 없었다. 권한은 유지, 주석을 실제
동작으로 고쳤다.

**③ 린넨 자동 합산 — 삭제 범위 안내 추가.** 합산 자체는 문서상 정본 모델이라 유지. 다만 삭제
모달이 "그날 제출 전체가 지워진다"는 범위를 알리지 않던 것은 UX 결함으로 보고 안내를 넣었다
(`dScopeNote`, ko/ja/en).

검증: `tsc --noEmit` 관련 오류 0, `npm run lint` 0 errors.

## 2026-08-03 — 정정 요청 철회 기능

마이그레이션 `202608030001` **원격 적용 완료**(status CHECK 에 `cancelled` 추가, `cancelled_at`
컬럼). 요청자가 대기 중인 정정 요청을 스스로 거둘 수 있다 — 예전에는 잘못 낸 요청이 관리자 반려
전까지 대기 큐에 남고 **그 달 근태 마감을 막았다.**

타입(`AttendanceCorrectionStatus`)에 `cancelled` 를 추가하자 **타입 시스템이 누락 지점 3곳을 정확히
짚어 줬다**(상태 라벨 맵 · 모바일 진행 표시 · 어드민 큐 pill). 전부 채웠다.

i18n `stepCancelled` / `corrStatusCancelled` / `corrCancel*` ko·ja·en 추가.

검증: `tsc --noEmit` 0 errors, `npm run lint` 0 errors.

## 2026-08-03 — 결정 대기 3건 처리

1. **비밀번호 정책 강화** — 최소 10자 + 뻔한 문자열/이메일 로컬파트 거부. 오류 문구 ko·ja·en
   갱신. **Supabase 대시보드의 유출 비밀번호 차단은 소유자가 직접 켜야 한다**(코드로 불가).
2. **연차 승인 모달에 초과 경고** — 경고가 큐 상단 요약 카드에만 있어, 정작 승인 버튼을 누르는
   모달에서는 음수(`2일 → -1일`)만 보이고 초과인 줄 몰랐다. 결정하는 화면에 danger 톤 경고를
   넣었다(`balanceOverWarning`, ko·ja·en).
3. **린넨 목록 상한** — 기간 필터가 없는 전체 이력 조회라 건물당 기록이 무한 누적된다.
   페이지네이션 전까지의 안전장치로 최신 200건 `limit`.

**보류**: 모바일 "교통비 포함 총 지급액" — 소유자 확인 결과 Excel/PDF 내보내기에 이미 나와
있어 불필요.

**해소됨 — 코드 문제가 아니었다.** `/admin/users/invites` 의 조직 드롭다운이 줄무늬 박스로 깨져
보인다는 보고가 있었으나, **코드 변경 없이 재빌드만으로 정상화**됐다(이후 커밋·미커밋 변경 0).

원인은 **CSS 변수 접두어 치환(1,248건)이 진행 중일 때 개발 서버가 반쯤 반영된 CSS 를 서빙한
것**으로 보인다. `.dd__btn` 의 `background: var(--card)` 가 일시적으로 해석되지 않아 투명해지면
그 아래 `.ui-card` 의 `backdrop-filter: blur(16px)` 가 비쳐 줄무늬처럼 보인다.

**교훈: 대규모 CSS 변수 치환 중에는 HMR 상태의 화면을 버그로 판단하지 말 것.** 치환을 끝내고
개발 서버를 재시작한 뒤 판단해야 한다. 이번에는 코드에서 원인을 찾느라 시간을 썼는데, 코드에는
애초에 문제가 없었다.

검증: `tsc --noEmit` 0 errors, `npm run lint` 0 errors.

## 2026-08-03 — 근태 QR 발급 RPC 가 로그인 없이 호출 가능하던 문제

`issue_attendance_qr` 은 권한 검사가 전혀 없는데 PUBLIC EXECUTE(Postgres 기본값)가 살아 있어,
org/site UUID 만 알면 **로그인 없이 근태 QR 을 폐기·재발급**할 수 있었다. 인쇄된 QR 을 먹통으로
만들거나, 자기가 정한 토큰으로 새 QR 을 발급해 현장에 없이도 유효한 토큰을 쥘 수 있는 상태였다.

마이그레이션 `202608030002` 원격 적용 완료 — `issue_attendance_qr` ·
`update_staff_suggestion` · `lostfound_auto_dispose` · `lostfound_auto_purge` 네 개에서
`public`/`anon`/`authenticated` EXECUTE 회수, `service_role` 만 유지. 네 함수 모두 앱에서는
service-role 로만 호출하므로 동작 변화 없음. Supabase security advisor 에서 해당 4건이 사라진 것을
확인했다.

RLS 판정 헬퍼(`is_task_participant` 등)는 정책 안에서 호출자 역할로 실행되므로 회수하면 정책이
깨진다 — 의도된 노출로 남긴다.

## 2026-09-09 — 초대코드 생성 폼 자동화

「초대코드로 가입했는데 컴퓨터로 접속해도 어드민 대시보드가 안 뜬다」 제보 조사 결과, 코드 문제가
아니라 조직의 유일한 초대코드가 `part_time_staff` 였던 것이 원인이었다(파트타임은
`adminWebRoles` 에서 제외된 유일한 역할). 재발 방지로 초대코드 생성 폼을 손봤다.

- 폼 입력은 **조직 + 역할 2개**로 축소. 이름·코드·만료일(오늘+30일)·최대 사용 횟수(10)는 자동 생성
- 접힌 "세부 설정"에서 네 값 모두 덮어쓰기 가능, 코드는 ↻ 재생성
- 코드 충돌 시 자동 코드는 최대 5회 재시도, 수동 코드는 `duplicate_code` 안내

신규: `src/lib/invite-code-gen.ts`, `src/components/admin/users/invite-create-form.tsx`.
수정: `src/app/admin/users/invites/page.tsx`, `src/app/admin/settings/actions.ts`,
`src/lib/i18n.ts`(ko/ja/en 6키), `src/components/admin/users-console.css`.
`npm run lint` / `npm run build` / `vitest`(222건) 통과.

기존 데이터는 그대로다 — 이미 파트타임으로 가입한 계정을 어드민에 넣으려면 사용자 관리에서 역할을
바꾸거나, 사무직 초대코드를 새로 발급해 재가입시켜야 한다.

## 2026-09-09 — 온보딩 위저드 데스크톱 입력 보강

PC 회원가입 시 생년월일 휠이 마우스로 조작되지 않던 문제와, 같은 화면에서 발견한 데스크톱 불편
두 가지를 함께 처리했다.

- **생년월일 휠**: 마우스 휠(네이티브 리스너, 50px = 1칸) · 항목 클릭 · 키보드(↑↓ · PageUp/Down ·
  Home/End · Enter) · 숫자 타이핑 점프(`199` → 1990). `role="listbox"` + 포커스 링 추가,
  시트를 열면 연도 컬럼에 포커스
- **Enter 로 다음 단계**: 이름 · 전화번호 · 초대코드(검증 실행). 셋 다 폼 밖 단독 `<input>` 이라
  Enter 가 무반응이었다
- **뒤로 버튼**: `ProgressHeader` 좌측 빈 슬롯에 추가, 모바일에도 노출. `history.back()` 기반이고
  히스토리 state 의 `obDepth` 로 진입 지점에서는 숨긴다

수정: `src/app/onboarding/onboarding-wizard.tsx`, `src/app/onboarding/page.tsx`,
`src/lib/i18n.ts`(`onboarding.steps.backCta` ko/ja/en).
문서: `docs/product/04-organization-invitations.md`(초대코드 자동 생성 절 정정 + 데스크톱 입력 절 신설).

`npm run lint` / `npm run build` / `vitest`(226건) 통과. 실제 브라우저 조작 확인은 아직 안 했다.

## 2026-09-09 — 회원가입·로그인 한글 타이포 보정

「회원가입 글씨체가 어색하다」 제보 처리. 세 가지였다.

- **폰트 토큰**: `--font-sans` / `--font-mono` 에 Noto Sans KR/JP 추가. `font-sans` 유틸을 쓴 6곳
  (회원가입 초대코드 placeholder, 린넨 반품 단위 라벨 등)에서 한글이 시스템 글꼴로 떨어지던 문제
- **CJK 자간**: `.t-eyebrow` / `.t-display` 공용 유틸 신설. 온보딩 위저드 제목 9곳·아이브로우 9곳,
  로그인 화면 6개 셀렉터에 적용. `:lang(ko)`/`:lang(ja)` 에서만 걸리고 영어 화면은 그대로
- **`<html lang>`**: 세션 → `stayops_locale` 쿠키 → Accept-Language → ko. 로그아웃 상태에서 항상
  "ko" 로 선언되던 접근성 버그를 함께 해소. `?lang=` 구간은 `.authx` / 온보딩 `<main>` 의
  자체 `lang` 이 덮는다

수정: `src/app/globals.css`, `src/app/layout.tsx`, `src/app/onboarding/onboarding-wizard.tsx`,
`src/app/auth/login/auth-frame.tsx`, `src/app/auth/login/auth-console.css`.
문서: `docs/design/05-white-redesign.md` → 「1-1. 글꼴 — 한글 · 일본어 규칙」(2026-12-09 `design/00` 에서 옮김).

`npm run lint` / `npm run build` 통과. 서빙되는 CSS 에서 규칙 반영과 `<html lang>` /
`.authx lang` 동작을 실측 확인했다(`?lang=ja` → `html lang="ko"` · `.authx lang="ja"`).

**남은 것**: Noto Sans KR/JP 가 `preload: false` 라 캐시 없는 첫 방문에서 한글이 잠깐 시스템
글꼴로 보인다. 전 라우트 선로딩과의 교환이라 별도 결정 대기.

## 2026-09-09 (2차) — 한글 타이포 보정 앱 전체 확대

「다른 폰트도 어색한 게 없냐」는 확인 요청으로 전수 조사. 회원가입 화면에서 고친 것과 같은 결함이
앱 전반에 있었다.

- **손으로 쓴 CSS 47개 규칙 / 13개 파일** — 어드민 사이드바(`운영`·`인력`·`정보`), 테이블 헤더,
  근태 라벨, 제안·컴플레인·모바일 홈 등. 각 파일 끝에 `:lang()` 오버라이드 co-locate
- **Tailwind 인라인 124곳** — `globals.css` 의 `.uppercase[class*="tracking-[0."]` 한 벌로 처리
- **폰트 토큰** — `--mono` 6곳 통일(그중 5곳에 CJK 없었음), `--font` 정의를 공지 콘솔에서
  `admin-console.css` `.adm` 으로 이동 + `.att` 에도 추가, `--hm-mono` / `--att-mono` 폴백 보강

`text-transform` 은 앱 전체 규칙에서 건드리지 않았다 — 한글에 효과가 없고 라틴 라벨의 대문자만
잃기 때문이다.

수정 파일 14개(CSS 13 + globals). `npm run lint` / `npm run build` / `vitest` 239건 통과.
**프로덕션 빌드 산출물에서 47개 규칙 + 브로드 규칙 반영을 직접 확인했다.**
(dev 서버는 globals.css 청크가 stale 이라 재시작 필요 — 코드 문제 아님.)

**2차 스윕**: 1차가 `uppercase` 가 붙은 규칙만 잡았기에, 자간만 걸린 규칙을 다시 훑어 21곳
추가 보정(양수 12 · 음수 9). 숫자 표시·일본어 입사서식(`.jp__*`)·라틴 전용(초대코드·워드마크)과
+0.02em 이하 17곳은 **의도적으로 제외**했다 — 그쪽 자간은 맞게 쓰인 것이다.
프로덕션 산출물에서 21곳 적용과 제외 6곳 미변경을 각각 확인했다.

여전히 남은 것: Noto Sans KR/JP `preload: false` 로 인한 첫 진입 글꼴 전환.

## 2026-09-09 (3차) — 투두 가시 범위를 앱에서 강제

콘솔 「오늘」에 다른 사용자의 개인 투두가 섞여 보이던 문제. 원인은 가시 범위 판정을 RLS 에만
맡긴 것 — `tasks` select 정책의 `is_platform_admin()` 예외가 참여자 조건을 건너뛴다.

- `src/lib/tasks.ts` — `getTaskScope(session)` 추가(`react.cache` 로 요청당 1회).
  `taskIds` = 내 `task_participants` ∪ 내 프로젝트의 작업, `projectIds` = 내 `project_participants`
- 적용: `getVisibleTasks` · `getTasksByIds` · `getOccurrenceStates` · `getOccurrenceOrders` ·
  `getTaskCompletions`(session 인자 추가) · `getTaskDetail`(범위 밖 → `null`) ·
  `getProjectTasks`(비참여 → `[]`)
- `src/lib/projects.ts` — `getVisibleProjects` 필터, `getProjectDetail` 범위 밖 → `null`
- 호출부 2곳 시그니처 갱신: `src/lib/admin-tasks.ts`, `src/app/mobile/tasks/page.tsx`

모바일과 콘솔이 같은 함수를 쓰므로 두 화면이 함께 닫혔다. **RLS 정책은 바꾸지 않았다** —
관리자 예외는 조직 간 운영용으로 유지하고 앱 경계에서 이중 방어한다.

적용 전 실측(Supabase): 작성자 참여자 행이 없는 작업 0건 / 소유자 참여자 행이 없는 프로젝트 0건 —
본인 작업이 본인에게서 사라질 위험 없음. `npm run lint` / `npm run build` 통과.

문서: `docs/product/18-todo-task-workflow.md`, `docs/product/28-admin-todoist-console.md`,
`docs/engineering/09-todo-task-technical-design.md`, `docs/engineering/05-rls-permissions.md`,
`docs/planning/01-decision-log.md`

## 2026-09-09 (4차) — 완료·기록에서 보낸 지시 제외

지시 대상자의 완료가 지시자의 완료·기록에 찍히던 문제. `myOwn`(보낸 지시는 대상자의 일정)이
오늘·내일·관리함·캘린더에는 적용돼 있었으나 완료·기록만 빠져 있었다.

- `src/components/admin/tasks/admin-tasks-console.tsx` — `completedView` 에서
  `sentInstr(task, meId) && r.byUserId !== meId` 인 행 제외
- `src/components/tasks/tasks-workspace.tsx` — `completionRows` 에 같은 필터
  (완료 탭 배지 카운트도 같은 배열을 쓰므로 함께 맞는다)

공유(공동 작업)의 팀 완료 표시는 유지, 내가 직접 완료한 보낸 지시도 유지.
2026-07-29 "완료·기록은 팀 완료 표시" 결정을 **지시에 한해** 부분 철회했다(문서에 병기).

`npm run lint` / `npm run build` / `vitest` 239건 통과.

문서: `docs/product/18-todo-task-workflow.md`, `docs/product/28-admin-todoist-console.md`(12.7 절
정정 + 신설 절), `docs/planning/01-decision-log.md`

## 2026-09-09 (5차) — 공유함 레일이 보낸 지시를 공유로 세던 문제

공유함 탭은 비어 있는데 오른쪽 레일의 「공유함」 카드에는 상대가 1명으로 떴다. 같은 판정식이
콘솔에 세 번 복사돼 있었고 레일 카드만 지시 제외 조건이 빠져 있었다.

- `src/lib/task-directives.ts` — `plainShared(t, meId)` 신설(= 참여자 있음 && 보낸 지시 아님 &&
  받은 지시 아님). `isSharedTask` 도 이 파일로 이동, `helpers.ts` 는 재수출만
- `src/components/admin/tasks/admin-tasks-console.tsx` — 탭 카운트 · 공유함 뷰 · 레일 카드
  세 곳이 모두 `plainShared` 를 쓴다

`npm run lint` / `npm run build` / `vitest` 239건 통과.
문서: `docs/product/28-admin-todoist-console.md`

## 2026-09-17 — 운영 관리자 영역 골격 (UI 먼저)

STAY ARI Manager 이전의 첫 코드. 기획·디자인은 끝났고(31~34 + Claude Design 6개 화면)
**UI 부터 넣는다** — 데이터 쓰기는 병행 기간이 끝날 때까지 켜지 않는다.

- `src/config/capabilities.ts` — `ops_admin.access` 추가. **영역 하나 = 키 하나**.
  다섯 화면을 기능별로 쪼개지 않는다(32-ops-admin-area.md)
- `supabase/migrations/202609100001_capability_foundation.sql` — 생성 구간 재생성
  (`capability-registry.test.ts` 가 이 파일을 검사한다)
- `supabase/migrations/202609170001_ops_admin_capability.sql` — **이미 적용된 DB 를 위한 보충**.
  0001 은 다시 돌지 않으므로 새 키의 행만 upsert 한다
- `src/lib/ops-admin.ts` — `canAccessOpsAdmin` · 화면 목록 · `opsNavId`
- `src/app/admin/ops/ops-page-session.ts` — 다섯 화면이 쓰는 문 하나
- `src/config/navigation.ts` — 사이드바 묶음 `ops` 신설(**맨 아래**). 5개 항목 전부
  `capability: "ops_admin.access"` → 권한 없으면 묶음째 사라진다
- `src/lib/ops-calendar.ts` — 판매 캘린더 읽기 계층. **어제부터 30일** 롤링 창 + 월간.
  기존 `/admin/calendar` 의 3개월 제한은 여기에 없다
- `src/components/admin/ops/ops-calendar-grid.tsx` — 객실당 트랙 3줄(가격·최소숙박·예약).
  예약 막대는 **체크인 칸 가운데 → 체크아웃 칸 가운데**
- `src/components/admin/ops/ops-console.css` — `.ops` 스코프. 색은 `.adm` 의 것을 그대로 쓰고
  이 영역만의 값만 `--ops-*`
- `src/lib/i18n.ts` — `opsAdmin` 네임스페이스 ko/ja/en + 사이드바 라벨 5개 + 묶음 라벨

**가격은 아직 없다.** Beds24 의 `price` / `minStay` / `numAvail` 을 한 번도 가져온 적이 없어
위 두 트랙이 비어 있고, 화면이 그 사실을 상단에 적는다. 빈칸을 0원처럼 두면 잘못된 가격표가 된다.

`npm run lint` / `npm run build` / `tsc --noEmit` / `capability-registry.test.ts` 통과.
문서: `docs/product/32-ops-admin-area.md`, `docs/engineering/14-permission-architecture.md`

## 2026-09-17 (2차) — 룸 매핑 대조 (저쪽 프로젝트 ↔ 우리)

가격을 쓰기 시작하면 매핑이 틀린 만큼 엉뚱한 방의 가격이 바뀐다. roomId 단위로 전수 비교했다.
전체 기록: `docs/engineering/15-room-mapping-parity.md`

**일치**: 아라키초B(8) · 가부키초(20) · 스테이아리(26) · 오쿠보(1/1/3) · 비활성 기준 minStay ≥ 50
· 아라키초A 501호 대표 유닛(502229)

**사용자 결정 4건**
1. 다카다노바바 객실명은 `2`~`9` **그대로 둔다** (저쪽은 `201호`~`901호`. 우리 값이 Beds24 원본이고
   예약 2,265건 전부가 그 값이다)
2. **사노를 판매 캘린더에 넣는다** — 예약 338건, 2027-05-03 까지 잡혀 있는 파는 건물이다.
   기존 청소·예약 캘린더의 제외는 그대로 둔다
3. 가부키초 803호 가격은 **624198**(우리 DB 활성)에 쓴다. 저쪽 하드코딩은 `648398` 을 가리키는데
   우리 DB 에서는 inactive(99)다 → **저쪽 `PREFERRED_DUAL_ROOM_IDS` 를 그대로 옮기지 않는다**
4. 다카다노바바 `401_2`(556719)는 **계속 숨긴다**

**코드**
- `src/lib/rooms.ts` — `getActiveRoomCatalog` 에 `includeNonOperationalProperties` 옵션.
  객실 단위 제외(`isExcludedOperationalRoom`)는 이 옵션과 무관하게 계속 걸린다
- `src/lib/ops-calendar.ts` — 건물 단위 제외를 걸지 않는다(사노 포함)

**열린 항목** — 아라키초A 401호의 두 번째 유닛 `515300` 이 우리 `rooms` 에 없다.
다른 10개 방은 전부 쌍이 있다. 폐쇄된 유닛인지 동기화가 놓친 것인지 Beds24 확인 필요.

`npm run lint` / `tsc --noEmit` 통과.

## 2026-09-17 (3차) — 방 마스터 동기화가 방을 조용히 덮어쓰던 버그

아라키초A 401호의 두 번째 유닛(`515300`)이 우리 `rooms` 에 없었다. 사용자 확인 결과
**Beds24 에 살아 있는 같은 객실**이었다 — 우리가 놓친 것이다.

**원인.** `upsertRoom` 이 `onConflict: "organization_id,room_label"` 로 upsert 했다.
`rooms` 에는 `UNIQUE (organization_id, room_label)` 이 걸려 있어, Beds24 가 **같은 이름의 방 둘**을
내려주면 두 번째가 첫 번째 행을 UPDATE 해 버린다 — 에러도 `skipped` 도 없이 **방 하나가 증발한다.**
다른 듀얼 유닛은 Beds24 가 이름을 구분해 줘서(`201` / `201_2`) 살아남았고, 401호만 둘 다 같은
이름이라 충돌했다.

**더 위험했던 점** — 어느 쪽이 행을 차지할지가 Beds24 응답 순서에 달려 있었다. 순서가 바뀌면
주 유닛(`440617`, 2027-01-11 까지 예약)으로 들어오는 새 예약이 `(unknown)` 이 되기 시작한다.

**피해** — `515300` 예약 78건이 `room_label = "(unknown)"` 로 쌓였다. 전체 DB 에서 `(unknown)` 은
이 roomId 하나뿐이다.

**고친 것**
- `src/lib/beds24/room-sync.ts` — `upsertRoom` 의 기준을 **`external_room_id`** 로.
  ① ext id 로 찾아 update(라벨 유지) ② 없으면 라벨이 겹칠 때 `_2` 를 붙여 insert.
  접미사를 받으면 `console.warn` — 조용히 넘어가면 안 되는 사건이다
- `src/lib/beds24/room-label-candidates.ts` — 후보 생성만 순수 모듈로 분리(테스트용)
- `src/lib/__tests__/beds24-room-label-candidates.test.ts` — 회귀 테스트
- `src/lib/i18n.ts` — `opsAdmin.calendar.weekDaysFromSunday` / `monthTag` 를 사전으로 이동
  (`no-hardcoded-i18n` 가드가 컴포넌트의 요일 리터럴을 잡았다). 일요일 시작이라
  `recruit.weekDays`(월요일 시작)를 재사용하면 하루 밀린다

**남은 두 단계** (아직 안 함)
1. 방 마스터 동기화 1회 — 22행이 되면 원인 확정 + `515300` 이 실제 minStay 와 함께 들어온다
2. 예약 78건의 `room_label` 을 `(unknown)` → `401_2` 로 보정

`npm run lint` / `npm run build` / `vitest` 322건 통과.
문서: `docs/engineering/15-room-mapping-parity.md`

## 2026-09-17 (4차) — 방 동기화 실행 · 401호 복구 · minStay 덮어쓰기 사고

**결과: 아라키초A 21행 → 22행.** `515300` 이 생겼고 **라벨 충돌이 원인이었음이 확정**됐다.
전체 기록: `docs/engineering/15-room-mapping-parity.md` ⑤

- `515300` → `401_2_2` · inactive · minStay **99**. 다른 두 번째 유닛(`201_2`·`501_2` 도 99)과
  똑같다 — Beds24 에 살아 있지만 **판매하지 않는 유닛**이다
- 예약 78건의 `room_label` · `source_reservation_id` 를 `(unknown)` → `401_2` 로 보정.
  **전체 DB 에 `(unknown)` 0건**

**왜 `401_2_2` 인가** — Beds24 는 `401_2` 라고 부르는데 그 라벨을 **다카다노바바 `556719`** 가
이미 쓰고 있었다. 라벨 유니크는 건물별이 아니라 **조직 전체**다. 저장값은 두고 표시 계층에서
뗀다 — `stripArakichoDisplaySuffix` 가 `(?:_\d+)+$` 를 제거해 `401` 로 보인다.

### 같이 터진 사고 — 방 마스터 동기화가 minStay 를 덮어썼다

동기화 직후 **비활성 24개가 전부 활성**이 됐다. `GET /properties` 의 `roomTypes[].minStay` 는
방의 **기본 설정값**이고, 활성/비활성을 가르는 값은 `GET /inventory/rooms/calendar` 의
**기간별 값**이다(`inventory-sync.ts`). 기본값이 덮으면서 은퇴 유닛이 되살아났다.

**원래 있던 버그다** — 예전 코드도 같은 필드를 썼다. 동기화를 안 돌려서 안 드러났을 뿐이다.

- 복구: 인벤토리 동기화 재실행 → 91객실 제자리 (아라키초A 11 active / 11 inactive)
- 예방: `upsertRoom` 이 **기존 방에는 `external_minimum_stay`·`status` 를 안 쓴다.**
  그 두 필드의 주인은 `inventory-sync` 이고, 방 마스터 동기화는 **방의 존재와 소속만** 맞춘다
- **방 마스터 동기화를 돌리면 인벤토리 동기화도 함께 돌린다**

**코드**
- `src/lib/beds24/room-sync.ts` — 기존 방 업데이트에서 minStay/status 제외
- `src/lib/room-label-normalization.ts` — `_N` 이 여러 번 붙어도 전부 뗀다
- `src/lib/__tests__/room-label-display.test.ts` — `401_2_2` → `401` 회귀 테스트
- `.env` — `ENABLE_LOCAL_DEV_TOOLS=true` (dev 라우트 게이트)

`npm run lint` / `npm run build` / `vitest` 322건 통과.

## 2026-09-17 (5차) — 가격 저장소 (`room_daily_rates`)

판매 캘린더의 세 트랙 중 두 줄이 비어 있던 원인. Foldy 는 Beds24 에서 **예약만** 가져오고
가격·최소숙박·재고는 한 번도 저장한 적이 없었다.

**Beds24 응답 실측 (2026-09-17)** — `GET /inventory/rooms/calendar`

```json
{"from":"2026-09-23","to":"2026-09-24","numAvail":0,"minStay":2,"maxStay":50,
 "override":"none","price1":23671}
```

- **날짜별이 아니라 구간별**로 온다 (59구간 중 26구간이 이틀 이상) → 동기화가 날짜로 펼친다
- **`price1` 만 온다.** `price2`/`price3` 는 이 계정에 설정된 적이 없어 응답에 안 나타난다.
  표에는 세 칸을 다 두었다 — 나중에 쓰기 시작해도 표를 안 바꾸려고
- `numAvail: 0` 은 예약이 차 있어도 0 이라 공실 판단에 못 쓴다. 블락은 `override='blackout'`
  하나로만 본다 (`room_blocks` 와 같은 규칙)

**새로 만든 것**
- `supabase/migrations/202609170002_room_daily_rates.sql` — 객실 × 날짜, `unique(room_id, stay_date)`
- `src/lib/beds24/room-rates-sync.ts` — 구간 → 날짜 펼치기, 1000행씩 청크 upsert.
  토큰은 `access-token.ts` 의 공용 캐시를 쓴다(모듈마다 따로 두면 갱신이 여러 번 일어난다)
- `src/app/api/dev/beds24/backfill-rates/route.ts` + `scripts/dev/beds24-backfill-rates.sh`
- `src/types/database.ts` — `room_daily_rates` 타입

**백필 결과** — 어제 ~ +12개월, **33,306행** (91객실 × 366일), 7,774구간, 30초.
매칭 안 된 roomId **0개**(401호 수정 덕분). price1 20,320행 · blackout 4,616행.

**화면** — `ops-calendar.ts` 가 창 범위의 요금을 한 번에 집어 오고 격자가 `42.7K` 형식으로
그린다. 값이 없으면 회색 대시 — **0원이 아니라 「안 판다」**는 뜻이다. 「가격 없음」 안내는
요금이 하나도 없을 때만 뜬다.

`npm run lint` / `npm run build` / `vitest` 322건 통과.
문서: `docs/product/32-ops-admin-area.md`

## 2026-09-17 (6차) — 1박 갭 감지

「하루만 비어 있는데 최소 2박이라 아무도 살 수 없는 날」을 자동으로 찾는다. 사용자가 업무 시간을
크게 줄여준다고 한 기능이다.

- `src/lib/ops-gap-detection.ts` — **순수 모듈**. 저쪽 `getCheckInGapInfo` 를 줄 단위로 옮겼다.
  판정식이 곧 돈이라 테스트로 고정한다
- `src/lib/__tests__/ops-gap-detection.test.ts` — 14건. 「minStay 를 못 읽으면 unknown」
  「구간의 첫날만 센다」 「내일을 모르면 갭 아님」 등 각 조건을 개별로 고정
- `src/lib/ops-calendar.ts` — 창 ±1일까지 요금을 읽고 갭을 계산해 `gapCells` 로 내려보낸다
- 격자 — 갭 칸 빨간 테두리 + 최소숙박 `2` 빨간색. **라벨은 안 얹는다**(가격을 가린다)
- 상단 `1박 갭 [N]` 배지 — 0건이면 안 뜬다

**저쪽과 다르게 한 것** — 점유 판정에 **예약·블락을 함께 본다.** `numAvail` 은 요금 동기화
시점의 값이라 그 뒤 예약을 모른다. 그 틈으로 이미 팔린 밤이 갭으로 잡히면 minStay 를 1로 바꿔
놓고 「왜 안 팔리지」가 된다.

**듀얼 유닛은 날짜별로 판단한다.** `rooms.status` 는 `inventory-sync` 가 읽은 **오늘 하루의
스냅샷**이라 특정 날짜의 판매 가능 여부에는 답하지 못한다. 한 행에 유닛이 여럿이면 그 날짜에
팔 수 있는 유닛의 값을 쓴다.

실측(2026-09-15 ~ 10-20, 5주): 갭 **10건 / 8객실**.

`npm run lint` / `npm run build` / `vitest` 336건 통과.
문서: `docs/product/33-calendar-write-features.md`

## 2026-09-17 (7차) — 가격 변경 웹훅

사용자 확인: 「저쪽은 가격설정이 되어있는 달까지 자동으로 전부 가져오고, 가격이 바뀌면 전부
웹훅 기준이다.」

**범위는 이미 같았다** — 저쪽도 `tokyoNow.add(12, "month")` 다(`functions/index.js` 2859·3252·6789).
빠져 있던 것은 **웹훅**이다. 우리 웹훅은 예약만 처리해서 가격 배달이 「no_booking_candidates」로
버려지고 있었다 — 에러 로그만 쌓이고 요금 표는 갱신되지 않는다.

- `src/lib/beds24/price-webhook.ts` — 저쪽 `exports.priceWebhook` 을 옮겼다.
  `roomId` + `action`(`PRICE_CHANGE`·`SYNC_ROOM`·없음) 판정, 모르는 방이면 **Beds24 를 부르지
  않고 끝낸다**, 그 건물만 재동기화, **건물별 60초 디바운스**
- `src/app/api/beds24/webhook/route.ts` — 예약이 없는 배달에서 가격 신호를 먼저 걸러낸다
- `src/lib/beds24/room-rates-sync.ts` — `externalPropertyIds` 옵션(건물 한정)
- `src/lib/__tests__/beds24-price-webhook.test.ts` — 모양 판정 6건

**디바운스는 건물별이어야 한다.** 처음에 조직 전체로 짰다가 고쳤다 — 아라키초A 를 방금
동기화하면 가부키초 웹훅이 통째로 버려진다.

실측: 아라키초A 웹훅 → 8,052행 재동기화 / 즉시 재요청 → `debounced` /
가부키초 웹훅 → 7,320행(막히지 않음) / 모르는 roomId → Beds24 호출 없이 종료.

**미확인** — Beds24 계정에서 우리 엔드포인트로 가격 웹훅이 오도록 등록돼 있는지.
저쪽은 자기 함수 URL 로 받고 있다.

`npm run lint` / `npm run build` / `vitest` 344건 통과.

## 2026-09-17 (8차) — 요금 주기 동기화 (웹훅만으로는 안 된다)

**실측으로 확인** — 2026-07-22 ~ 09-16 웹훅 배달 **20,157건이 전부 예약**이고 가격은 **0건**.
Beds24 설정의 그 칸은 **「予約Webhook」**(예약 웹훅)이고 저쪽 URL 이름도 `beds24bookingwebhook`
이다. 저쪽 `priceWebhook` 은 별개 함수라 URL 이 다르고 그 칸에 없다 — 가격 트리거는 다른 곳이다.
**토큰 문제가 아니다** (웹훅은 Beds24 → 우리 방향).

**저쪽도 웹훅 하나에 기대지 않는다**: `priceWebhook`(즉시) + `scheduledBeds24PriceSync`
(**15분마다 전체**). 우리도 두 번째 축을 붙였다.

- `src/app/api/beds24/rates-sync/route.ts` — 프로덕션 라우트. `reconcile` 과 같은 인증
  (`CRON_SECRET` 또는 Beds24 웹훅 시크릿), `maxDuration = 60`
- `.github/workflows/beds24-rates-sync.yml` — 매시 `:07 :22 :37 :52`.
  GH Actions 는 정시에 안 오지만(이 저장소 실측 40분~3시간 40분 지연) 멱등이라 무해하다
- `src/lib/beds24/room-rates-sync.ts` — **건물별 오류 격리.** 각 건물 요청을 try/catch 로 감싸
  `skipped` 에 남기고 넘어간다. 일시적 `fetch failed` 하나가 전체 실행을 500 으로 죽이는 것을
  실제로 겪었다(첫 호출 실패 → 재시도 성공)

실측: 33,306행 / 9건물 / `skipped: []`. 시크릿 없이 호출 → 403.

**남은 것** — Beds24 에서 가격/재고 트리거에 우리 URL 을 등록하면 즉시 반영까지 켜진다.
지금은 주기 동기화가 그 사이를 메운다.

`npm run lint` / `npm run build` / `vitest` 344건 통과.

## 2026-09-24 — 채용: 지원서 인쇄 (A4 한 장)

예전 채용 사이트 관리자 포털에 있던 인쇄 기능을 Foldy 로 되살렸다.

- `src/components/admin/recruit/application-print-sheet.tsx` — 화면에서 숨어 있는 A4 시트
  `#rcSheet` + 헤더의 「인쇄」 버튼(`window.print()`)
- `src/components/admin/recruit/recruit-console.css` — `@media print` 로 시트만 남긴다.
  `admin-console.css` 의 전역 `body * { visibility:hidden }` 를 id 선택자로 되돌리고,
  `position:fixed` 로 패널의 `overflow`·`transform` 밖으로 꺼낸다(休暇届 과 같은 처리)
- `src/components/admin/admin-console.css` — `.panel__tool` 신설(패널 헤더 보조 동작 자리,
  공용 프리미티브)
- `src/lib/i18n.ts` — 9개 키 추가, ko/ja/en

**연락처는 인쇄물에 포함한다.** Excel·PDF 내보내기(연락처 제외)와 판단이 갈리는 지점이라
문서에 근거를 남겼다. 이력서 첨부는 인쇄에 포함하지 않는다(별도 파일, 형식 제각각).

`npm run lint` / `npm run build` / `vitest` 354건 통과. 실제 인쇄 미리보기 육안 확인은 아직 안 했다.

문서: `docs/product/30-recruit-workflow.md`(지원서 인쇄 절 신설),
`docs/product/05-admin-web-ia.md`(`.panel__tool`), `docs/planning/01-decision-log.md`

## 2026-09-24 (2차) — 채용 사이트 어드민·실시간 상담 폐지

별도 저장소(`KIMHYUNJUN95/haru-job-web`) 작업. 커밋 `24c9d99`, **−1,406줄**, 호스팅 배포 완료.

- 삭제: `AdminPage.tsx`(451줄) · `components/Chat/*` · `hooks/useChat.ts` · `utils/slack.ts` ·
  `admin.html`(구 정적 어드민 630줄)
- `/admin` 라우트, 푸터 `Admin` 링크, 랜딩의 채팅 배선(상태·핸들러·CTA 카드·플로팅 버튼) 제거
- 운영 번들 해시가 로컬 빌드와 일치함을 확인(`index-DqAKsU8G.js`). 호스팅 사이트 둘
  (`stayari.web.app` · `haru-recruit.web.app`)이 같은 번들을 서빙하는 복제본이라 둘 다 나간다.

**부수 효과 — Slack 웹훅 URL 번들 노출이 해소됐다.** 그 URL 을 쓰던 곳이 채팅 하나뿐이었다.

**폐지 전 보존.** 문의 3건 내보냄, 미답변 0건(2건은 폼만 제출, 1건은 종결된 대화). 개인정보가
담겨 저장소 밖에 보관했다.

### 남은 것

- **Firestore 규칙 배포 대기.** `chat_rooms` 는 아직 인증 없이 읽힌다(실측 200). 규칙 파일은
  작성해 뒀고(`haru-job-react/firestore.rules`), WSL 쪽 firebase 토큰이 만료돼 배포가 막혀 있다.
- **방문자 카운터가 이미 죽어 있다**(`siteStats` 403). 이번 규칙에서 일부러 열지 않았다 —
  `docs/product/30-recruit-workflow.md` 참고.

## 2026-09-25 — Beds24 API 토큰 재발급

Beds24 관리 화면에서 토큰이 실수로 삭제됐다. **증상이 조용한 게 이 사고의 핵심이다** —
`rates-sync` 는 `200` 을 돌려주면서 `skipped: ["room-rates:refresh-token-invalid"]` 만 남기고,
판매 캘린더는 마지막으로 성공한 시점의 요금을 그대로 띄운다. 화면 어디에도 실패가 안 뜬다.

진단하며 걸렸던 함정 하나: 재발급 뒤에도 계속 `401` 이 나서 IP 화이트리스트를 의심했는데,
`.env` 값의 해시를 떠 보니 **삭제된 그 토큰을 다시 넣은 것**이었다. 값을 눈으로 비교하지 말고
해시로 비교할 것. `/authentication/details` 는 잘못된 토큰에도 `200` + `validToken: false` 를
주므로 HTTP 상태코드만 보면 안 된다.

- 재발급 절차·검증·주의사항(특히 **IP 화이트리스트는 비운다**)은
  `docs/engineering/07-environment-setup.md` → 「Beds24 토큰 재발급 (rotation)」 에 정리했다.
- 도구 둘 추가: `scripts/dev/beds24-redeem-invite-code.mjs` (초대코드 → 리프레시 토큰 교환 + `.env`
  기록), `scripts/dev/beds24-push-token-to-vercel.mjs` (Vercel production 주입). 둘 다 토큰 값을
  출력하지 않고, 교환 쪽은 실제 발급이 되는 것을 확인한 뒤에만 `.env` 를 건드린다.
- 복구 확인: 건물 9 · 객실 91 전부 매칭, `rows 33,306` · `unmatchedRoomIds []` · `skipped []`.
- `BEDS24_WEBHOOK_SECRET` 은 무관하다. GitHub Actions 4개 워크플로는 그 시크릿만 쓴다.

## 2026-09-25 (2차) — 판매 캘린더: 최소 숙박일 모드

시안 `6-minstay.dc.html` 구현. 편집 모드를 **가격 / 최소 숙박일** 둘로 갈랐다. 같은 격자·축·
선택 규칙을 쓰고 패널 안쪽만 다르다.

- **「1박 갭 자동 선택 (N)」** — 화면 안의 갭을 한 번에 고른다. 갭은 눈에 안 띄는 손실이라
  찾아 주는 것만으로는 부족하다. 격자에서 6칸을 하나씩 찾아 누르게 하면 그냥 안 한다.
  과거 날짜는 뺀다 — 표시는 하지만 고쳐도 팔 수 없다.
- **갭 목록에 앞뒤를 적는다** (`Booking ▸ 1박 ▸ Airbnb`). `402호 · 12/3` 만으로는 격자를 다시
  봐야 한다. 판정은 `src/lib/ops-gap-context.ts` — 앞은 `checkOut === 갭날짜`, 뒤는
  `checkIn === 갭날짜 + 1`. 예약 막대는 체크아웃 날 밤이 비어 있어 **하나만 밀려도 엉뚱한
  예약이 붙는다.** 취소된 예약은 맥락으로 세지 않는다. 회귀 테스트 9개.
- 감지 기준 세 줄을 패널에 적어 뒀다. 「왜 이건 갭이 아니지?」가 반드시 나오고, 규칙을 숨기면
  그때마다 코드를 열어야 한다.
- 자동 선택은 **축 선택을 비운다** — 축으로 고른 것이 아니므로, 넣으면 축을 다시 누를 때
  「축이 기여한 칸만 걷는」 규칙에 걸려 갭이 같이 걷힌다.

i18n `ko`/`ja`/`en` 동시 추가. 테스트 513개 통과.
설계·근거는 `docs/product/33-calendar-write-features.md` → 「최소 숙박일 모드」.

### 같이 고친 것 — 글자색 토큰 (2026-09-25)

「감지 기준」 문단이 거의 안 보인다는 지적에서 드러났다. `ops-console.css` 가 글자색으로
쓰던 `--muted` 는 이 화면에 정의가 없었고, 대신 **`globals.css` 에 이름만 같은 `--muted`**
(`hsl(40 22% 90%)`)가 잡혔다 — 그건 글자색이 아니라 **밝은 배경**이다. `--soft` 는 아예
정의가 없어 선언 자체가 무효가 되어 부모 색을 물려받았다.

새로 만든 최소 숙박일 패널에서 눈에 띄었을 뿐, **가격 패널의 메시지·버튼 글자도 같은
문제**였다(8곳 전부 글자색, 그중 4곳이 이전부터). `.ops` 범위에 시안 값으로 두 토큰을
정의해 한 번에 고쳤다 — `--soft: hsl(222 20% 28%)`, `--muted: hsl(222 10% 44%)`.
`--faint` 는 `admin-console.css` 에 이미 시안과 같은 값으로 있다.

패널 왼쪽 버튼은 「취소」가 아니라 **「해제」**(`scopeClear`)로 맞췄다 — 확인 단계를 무르는
것이 아니라 선택을 비우는 버튼이고, 가격 패널이 이미 그 라벨을 쓴다.

## 2026-09-25 (3차) — 쓰기 대상 유닛을 실측으로 확정

「어느 건물이건 어느 객실이건 활성 객실을 찾아내서 제대로 반영되어야 한다」(사용자)에 맞춰
`resolveMinStayWriteRoomId`(단수) → `resolveMinStayWriteRoomIds`(복수)로 바꿨다.

**하나만 쓰면 화면의 숫자가 안 바뀐다.** 표시는 활성 유닛들의 **가장 짧은** minStay 인데,
다른 활성 유닛이 더 짧으면 한쪽만 고쳐도 표시가 그대로다. 저쪽이 가부키초 803호에서 겪고
`PREFERRED_DUAL_ROOM_IDS` 하드코딩으로 때운 자리가 이것이다.

활성이 둘인 날짜는 예외가 아니라 **정기적으로 생긴다** (실측 188일 중):
- 아라키초A·가부키초 듀얼 21개 방 — 10/01~10/04 **4일** (유닛 교체 구간)
- 다카다노바바 401호 — **188일 전부** (저쪽 표에 없어서 저쪽에선 미해결)

잠긴 유닛(`minStay ≥ 50`)은 절대 건드리지 않는다. 그게 곧 잠금장치라, 덮어쓰면 **일부러
접어둔 listing 이 조용히 다시 열린다.** 접어둔 유닛은 나중에 다시 쓸 수 있게 남겨 둔 상태다.

조사하며 정정한 것 둘:
- **더블부킹 걱정은 틀렸다.** 의존 설정이 있는 유닛 47개 중 46개가 서로 의존(`qty 1` ·
  `sumAllBookings`)이라 Beds24 가 이미 막는다. 예외는 가부키초 302호 하나이고 노출 0일.
- **가격은 손댈 것이 없었다.** `p1`·`p3` 만 쓰고 `p2` 는 안 쓰는 현재 구현이, 실측한 링크
  규칙(`Booking 1.48 / Agoda 1.35 / Homepage 1`)과 정확히 맞는다.

`rooms.preferred_min_stay_room_id` 를 탈출구로 추가했다(마이그레이션 `202609250002`, 적용
완료). 보통 비어 있고, 특정 유닛에만 써야 하는 예외가 생길 때만 채운다.

**미결 — 다카다노바바 방 이름.** Beds24 의 roomType 이름이 `2·3·4…9` 다(`201호`가 아니다).
그래서 `401_2`(556719)가 본 유닛 `4`(513700)와 한 행으로 안 합쳐지고, 캘린더에도 `4` 로 보인다.
2026-09-25 에 「어느 쪽이 진짜인가」로 실제 혼선이 있었다. Beds24 개명 또는 정규화 규칙 추가 중
하나를 정해야 한다.

설계·실측값은 `docs/product/33-calendar-write-features.md` → 「쓰기 대상 유닛」.

## 2026-09-25 — 인계 메모: 여기까지 했고, 다음은 이것부터

다음 작업이 **다음 주**다(사용자 확인 2026-09-25). 맥락 없이 이어받아도 되도록 적는다.
「왜 그렇게 했는가」는 각 항목이 가리키는 문서에 있다 — 여기서는 **상태와 다음 행동**만 적는다.

### 오늘 푸시한 것

| 커밋 | 무엇 |
| --- | --- |
| `0333c63` | Beds24 API 토큰 재발급 절차 + 교환·주입 스크립트 |
| `b18ee74` | 재고(가격) 웹훅 `GET` 수신 + 전달 스위치 — **기본 꺼짐** |
| `eb664a4` | 판매 캘린더 **최소 숙박일 모드** (시안 `6-minstay.dc.html`) |
| `c581cb0` | 패널 글자가 거의 안 보이던 문제 — 이름만 같은 토큰을 잡고 있었다 |
| `4aea3ba` | 최소숙박 쓰기를 **활성 유닛 전부**로 — 하드코딩 표가 필요 없어졌다 |
| `f51f138` | 캘린더 가독성(가격 우선) + 건물 순서 바로잡기 |

### 다음에 할 일 ①  6단계 — 수동 예약 · Block (**반쯤 열려 있다**)

| | 상태 | 파일 |
| --- | --- | --- |
| 블록 쓰기 로직 | ✅ 있음 — **아직 아무 데서도 부르지 않는다** | `src/lib/beds24/block-write.ts` · `block-write-payload.ts` |
| 스냅샷 테이블 | ✅ 적용 완료 | `supabase/migrations/202609250001_room_block_snapshots.sql` |
| 블록 서버 액션 | ❌ | `src/actions/ops-calendar.ts` 에 추가 |
| 블록 UI | ❌ | 모드에 `block` 을 하나 더 (`ops-calendar-grid.tsx` 의 `mode: "off" \| "price" \| "minstay"`) |
| 수동 예약 생성 | ❌ | `POST /bookings`. **저쪽 모달 800줄을 아직 안 읽었다** |
| 예약 취소 | ❌ | Beds24 에도 반영되고 되돌릴 수 없다 — 확인 단계 필요 |
| 취소된 예약 보기 | ❌ | 우리 DB 에 4,094건 있는데 화면이 안 보여준다 |

**블록 UI 는 반나절이면 된다.** 쓰기 계층이 이미 있고, 최소숙박 모드를 만들며 생긴 모드
구조에 하나만 얹으면 된다. 수동 예약은 저쪽 모달을 읽는 것이 먼저다.

### 다음에 할 일 ②  결정 상태 (2026-09-25 사용자 답변 반영)

1. **블록 라이브 검증** — ✅ **다음 주에 구현하면서 같이 한다.** 먼 날짜에 실제로 걸었다
   바로 푸는 방식. 거는 순간 그 방이 채널에서 판매 정지되므로, 되읽기로 확인한 뒤 즉시 해제한다.
2. **다카다노바바 방 이름** — ✅ **지금 그대로 둔다**(`2 · 3 · 4 … 9`). 개명도, 정규화 규칙
   추가도 하지 않는다.
   - 따라오는 결과: `401_2`(556719)는 `4`(513700)와 **계속 별도 행**으로 보인다. 그래도
     문제가 없는 이유는 `401_2` 가 예전에 테스트로 만든 뒤 안 쓰는 계정이기 때문이다
     (사용자 확인). 행이 나뉘어 있으므로 **한 행에 활성 유닛이 둘인 상황도 생기지 않는다.**
   - 다시 쓰기로 하면 그때 A(Beds24 개명) 또는 B(정규화 `N` → `N01`)를 정하면 된다.
   - **주의:** 이름만 보면 `401_2` 가 진짜 401호처럼 보이고 `4` 는 쓰레기처럼 보인다.
     실제로는 반대다 — `4`(513700)가 예약 100건을 들고 도는 본 유닛이다.
     2026-09-25 에 이 이름 때문에 실제로 혼선이 있었다.
3. **가부키초 302호 설정 흠** — ⏸ **다음 주에 논의.** `452062` 만 `includeBookings` 가 비어
   있다(다른 22개는 다 있음). 둘이 동시에 팔 수 있는 날이 187일 중 0일이라 지금 노출은
   없지만, 생기면 더블부킹이 된다.
4. **노출된 시크릿 정리** — ⏸ **다음 주에 논의.** 2026-09-25 에 `.env` 전체가 스크린샷으로
   찍혔다. Slack Webhook URL 과 `BEDS24_WEBHOOK_SECRET` 은 전체가 읽힌다 — 후자는
   프로덕션의 `rates-sync`·`reconcile`·`price-jobs/worker` 를 호출하고 **가짜 예약 웹훅을
   밀어넣을 수 있다.** 바꾸려면 Vercel · GitHub Actions · Beds24 URL **세 곳을 동시에**.

### 다음에 할 일 ③  저쪽 프로젝트 정리 (다음 주 중 목표)

원칙은 `docs/planning/01-decision-log.md` 2026-09-25 항목 — **만들어 두고 한 번에 전환**,
모든 새 연동은 기본값 `off`, 쓰기는 한쪽만, Beds24 크레딧은 계정 단위 5분 예산.

남은 덩어리와 실측 코드량:

```
매출 · 전표          2,476행      가동률 533행 · 객실별 성과 1,099행
그 밖 대시보드        2,609행
슬랙 리포트          1,231행      5개 스케줄 · 재발송 · 스냅샷
구글 시트            4,679행      시트 리포트 + 목표 시트
Notion 동기화        2,008행
차트·청소 인력 예측   1,294행
Firestore → Supabase 과거 데이터 이관 (수기 전표·메모는 재생성 불가)
```

**순수 작업일 약 19일**(낙관 15 / 비관 26). 최근 페이스(달력 3일당 작업 1일)로 환산하면
**7~9주**. 여기에 안 들어간 것: 구글 서비스 계정·슬랙 앱·Notion 토큰 발급(사용자 작업),
그리고 **병행 운영 1~2주**(매일 도는 리포트라 결과 대조가 필요하다 — 이건 달력 시간이다).

전환일 절차는 `docs/engineering/07-environment-setup.md` → 「Beds24 재고(가격) 웹훅 전환」.

### 오늘 알아낸 사실 (다시 파지 않도록)

- **가격 링크 구조.** 자식 유닛은 자기 가격이 없고 소스에서 계산된다 —
  `Booking 1.48 / Agoda 1.35 / Homepage 1`. 그래서 `p1`·`p3` 만 쓰고 `p2` 는 안 쓴다.
- **가격 소스와 활성 유닛은 다른 축이다.** 아라키초A 501호는 소스가 활성, 201호는 소스가 잠김.
- **활성이 둘인 날은 정기적으로 생긴다.** 듀얼 21개 방이 10/01~10/04(유닛 교체 구간).
- **더블부킹은 Beds24 가 이미 막는다.** 의존 유닛 47개 중 46개가 상호 의존(`qty 1` ·
  `sumAllBookings`). 잠긴 유닛을 안 건드리는 이유는 더블부킹이 아니라 **접어둔 listing 이
  다시 열리는 것**이다.
- **minStay 는 Beds24 그대로 들어온다.** 전수 대조 8,827칸 불일치 0, 예약이 걸린 칸만
  따로 봐도 344칸 불일치 0.
- **이 WSL 환경의 외부 연결이 불안정하다.** Supabase 5회 중 2회가 12초 타임아웃.
  로컬이 느리면 코드가 아니라 이것일 수 있다 — `wsl --shutdown` 으로 재시작.

## 2026-09-28 — 6단계: 차단(블록) 걸기·해제 완료

지난주에 만들어 둔 쓰기 계층(`block-write.ts`)에 **화면과 서버 액션을 붙였다.** 이제 판매
캘린더에서 「차단」 모드로 칸을 골라 막고 풀 수 있다.

- 편집 모드가 셋이 됐다 — `가격` / `최소 숙박일` / **`차단`**. 같은 격자·축·선택 규칙을
  쓰고 패널 안쪽만 다르다.
- 고른 칸을 **방별 연속 구간**으로 묶어 보낸다(`groupSelectionIntoRanges`). 끊긴 구간을
  하나로 묶으면 **고르지도 않은 날이 같이 막히므로** 반드시 나눈다 — 회귀 테스트 7개.
- 패널이 「9칸」이 아니라 「2구간 · 9박」으로 보여준다. 구간 수를 감추면 10/1·10/2·10/5 를
  고른 사람이 「10/1~10/5 를 막았다」고 오해한다.
- 최소숙박과 달리 **모든 유닛에 건다.** 한 유닛만 막으면 나머지 listing 으로 그 방이 팔린다.
- 큐에 넣지 않고 동기로 쓴다 — 사람이 화면 앞에서 결과를 기다리고, 모른 채 넘어가면
  그 자리에서 초과예약이 난다. 첫 구간 실패 시 거기서 멈춘다.

**라이브 검증 완료 (사노 481152 · 2027-08-10~12 · 예약 0건).** 걸기 → `override=blackout`
확인 → 해제 → `override=none` 복구 → 스냅샷 정리까지 전부 통과. 재현 스크립트는
`scripts/dev/beds24-block-live-check.ts`(`BEDS24_BLOCK_LIVE_CHECK=yes` 필요).

i18n `ko`/`ja`/`en` 동시 추가. 테스트 527개 통과.
설계·근거는 `docs/product/33-calendar-write-features.md` → 「차단(블록) — 구현」.

### 6단계 남은 것

| | 상태 |
| --- | --- |
| 블록 걸기·해제 | ✅ 완료 (라이브 검증 포함) |
| 취소된 예약 보기 토글 | ❌ — 우리 DB 에 4,094건 있는데 화면이 안 보여준다 |
| 수동 예약 생성 | ❌ — **저쪽 모달 800줄 읽기가 선행** |
| 예약 취소 | ❌ — Beds24 에도 반영되고 되돌릴 수 없다. 확인 단계 필요 |

## 2026-09-28 (2차) — 취소된 예약 보기: 저쪽 규칙 그대로

「취소 기준이라던가 그런 거 전부 저쪽 프로젝트에서 그대로 가져오도록 해」(사용자 지시)에 따라
`BuildingCalendar.jsx` 를 읽어 옮겼다. **토글과 데이터 로딩은 이미 있었고, 규칙이 달랐다.**

**제일 큰 차이 — 「추가로 보기」가 아니라 「취소만 보기」다.** 저쪽 판정은
`isCancelled === showCancelled` 한 줄이라, 켜면 **일반 예약이 사라지고 취소된 것만 남는다.**
토글 라벨도 켜지면 `Show Cancelled` → `Cancelled Only` 로 바뀐다. 우리 구현은 「추가로
보여주는」 쪽이었고, 이번에 저쪽에 맞췄다(라벨도 상태에 따라 바뀌게 했다).

합쳐 보여주지 않는 이유: 취소된 자리는 대개 다시 팔리므로 취소 막대와 그 자리를 메운
막대가 같은 밤에 겹쳐 서로를 덮는다.

**겹치면 층을 나눈다.** 실측(최근 90일): 취소가 걸린 방-밤 3,069칸 중 **622칸(20%)이 2건
이상**, 한 칸 최대 **5건**. 한 줄에 그리면 못 읽는다. `assignBarLanes`(저쪽
`cancelledBarLaneMap`)로 층을 배정하고 층 수만큼 예약 트랙을 키운다. 회귀 테스트 9건.

**계산에는 항상 취소를 뺀다** — 토글과 무관하다. 갭 판정·팔린 밤 빗금·선택 차단은 그대로
동작한다. 저쪽도 맵을 계산용/렌더용 둘로 나눠 둔 이유가 이것이다.

**취소 기준 자체는 같다.** 저쪽은 `status === 'cancelled'` 만 본다. 우리는 `no_show` 도 같이
보는데 실측으로 0건이라(`confirmed` 11,703 · `cancelled` 4,238) 동작이 같다.

**하나만 다르게 뒀다.** 저쪽은 취소 막대에 `[Cancelled] ` 접두어를 붙이지만 우리는 회색 +
취소선만 쓴다 — 「취소만 보기」에서는 모든 막대가 취소라 접두어가 폭만 먹고 손님 이름이
잘린다. 신호는 같고 자리는 덜 먹는다.

i18n `ko`/`ja`/`en` 동시 추가. 테스트 536개 통과.
설계·실측값은 `docs/product/33-calendar-write-features.md` → 「취소된 예약 보기」.

### 6단계 남은 것

| | 상태 |
| --- | --- |
| 블록 걸기·해제 | ✅ 완료 (라이브 검증 포함) |
| 취소된 예약 보기 | ✅ 완료 |
| 수동 예약 생성 | ❌ — **저쪽 모달 800줄 읽기가 선행** |
| 예약 취소 | ❌ — Beds24 에도 반영되고 되돌릴 수 없다. 확인 단계 필요 |

### 취소 막대 접기(`+N`)는 시도했다가 되돌렸다 (2026-09-28)

「트랙이 커지는 게 보기 힘들다」는 지적에 0층만 그리고 나머지를 `+N` 으로 접어 봤다.
두 번 시도했고 둘 다 아니었다 —

- **구간 전체에 배지를 띄운 것**: 점선 박스가 구간을 덮어 **또 하나의 예약 막대처럼** 보였다.
- **막대 오른쪽 끝에 숫자만 붙인 것**: 조용해졌지만 **몇 건이 어느 날짜에 있는지**가 안 보였다.

최종 결론은 **「모든 예약 막대가 보이고, 줄이 그만큼 자연스럽게 늘어난다」**(사용자 확정).
`assignBarLanes` 로 층을 배정하고 층 수만큼 트랙을 키우는 원래 방식으로 되돌렸다.
접는 방식을 다시 꺼내기 전에 이 항목을 읽을 것.

## 2026-09-28 (3차) — 6단계: 수동 예약 생성

저쪽 `ManualBookingModal`(약 800줄) + `createBooking` 을 읽고 구현했다. 빈 칸의 `+` 를 누르면
그 방·그 날짜로 열린다.

**금액은 총액이다**(1박 단가가 아니다 — Beds24 예약 한 건에 붙는 값). 그래서 날짜를 바꾸면
골라 둔 기준가를 버린다. 일수가 달라지면 그 금액은 더 이상 그 숙박의 값이 아니다.

**밤별 요금과 합계를 보여주고 눌러서 채운다.** 총액을 손으로 계산하게 하면 아무도 안 쓴다.
`-10 / -5 / 0 / +5 / +10 %` 조정도 저쪽과 같다. 다만 **요금을 모르는 밤이 하나라도 있으면
자동 채우기를 막는다** — 모르는 값을 빼고 더한 숫자를 「제안」으로 내밀면 그게 그대로 청구된다.

**예약은 roomId 하나에 붙으므로 숙박 전체에서 한 유닛을 골라야 한다.** 교체 구간
(10/01~10/04)을 걸치면 뒷날짜에는 잠긴 유닛이 되어 채널에서 사라진다. 저쪽처럼 거부하되
**어느 날짜부터 갈리는지 같이 알려준다**(사용자 확인). 저쪽보다 **덜 거부한다** — 저쪽은
날짜별 선호를 비교해 앞뒤가 같은 유닛뿐인 숙박도 괜히 막는데, 우리는 교집합을 본다.

**손님 이름으로 차단을 만드는 매직 문자열은 뺐다**(사용자 확인). 저쪽은 이름에 `blackout` ·
`room block` 이 들어가면 예약이 아니라 차단을 만든다. 숨은 규칙은 모르면 못 쓰고 알면 실수로
발동한다 — 실제 손님 이름에 그 단어가 들어가면 예약 대신 차단이 만들어진다. 우리는 차단
전용 모드가 따로 있다.

**만든 뒤 바로 보인다.** 웹훅을 기다리지 않고 예약 웹훅과 같은 처리기에 태워 우리 표에 넣는다.

날짜 입력은 공용 `AdminDatePicker` 를 쓴다(CLAUDE.md §4a — 콘솔에 달력은 하나뿐이다).
i18n `ko`/`ja`/`en` 동시 추가 — 검증 문구·플레이스홀더·에러까지 전부.
테스트 556개 통과(신규 20건).
설계는 `docs/product/33-calendar-write-features.md` → 「수동 예약 생성」.

### 6단계 남은 것

| | 상태 |
| --- | --- |
| 블록 걸기·해제 | ✅ 완료 (라이브 검증 포함) |
| 취소된 예약 보기 | ✅ 완료 |
| 수동 예약 생성 | ✅ 완료 — **아직 실제로 만들어 보지는 않았다** |
| 예약 취소 | ❌ — Beds24 에도 반영되고 되돌릴 수 없다. 확인 단계 필요 |

## 2026-09-28 (4차) — 6단계 완료: 예약 취소

막대를 누르면 예약 상세가 뜨고 거기서 취소한다. **6단계가 전부 끝났다.**

**되돌릴 수 없다.** Beds24 와 채널 양쪽에 나가고, 다시 `confirmed` 로 돌려도 손님에게 간
취소 통지는 취소되지 않는다. 저쪽은 `window.confirm` 으로 한 번 물었는데, 우리는 **무엇이
취소되는지**(손님·객실·날짜)를 그 자리에 적는다 — 브라우저 기본 창에는 그게 안 들어가서
「예」를 누를 때 무엇을 지우는지 모른 채 누르게 된다.

**예약번호를 잘못 집으면 엉뚱한 예약이 취소된다.** 기존 `readBeds24BookingId` 는
`apiReference` 를 먼저 봐서 **채널 예약코드**(`HMZEYJJX5W`)를 돌려준다. 우리 표의 실제
모양은 `apiReference`=채널코드, `id`=Beds24 예약번호(`92553068`)다. 그래서
`readBeds24CancelTargetId` 를 따로 뒀고 **숫자일 때만** 부른다.

사유는 선택이다(저쪽은 아예 안 받는다). 필수로 만들면 급할 때 아무 글자나 넣게 되어
사유 칸이 쓸모없어진다. 적으면 `Cancelled: {사유}`, 비우면 `Cancelled by User` 로 Beds24
주석에 남는다 — 저쪽과 같은 형식이라 병행 기간에 둘이 같아 보인다.

i18n `ko`/`ja`/`en` 동시 추가. 테스트 561개 통과.
설계는 `docs/product/33-calendar-write-features.md` → 「예약 취소」.

### 6단계 — 전부 완료

| | 상태 |
| --- | --- |
| 블록 걸기·해제 | ✅ 라이브 검증 포함 |
| 취소된 예약 보기 | ✅ |
| 수동 예약 생성 | ✅ |
| 예약 취소 | ✅ |

**사용자가 직접 테스트할 차례다**(2026-09-28 합의). 만들고 → 확인하고 → 취소하는 한 바퀴를
돌면 된다. 만든 예약은 채널에 실제로 나가므로 먼 날짜를 쓰는 편이 안전하다.

### 다음 작업

판매 캘린더 이식은 여기서 끝난다. 남은 것은 저쪽 정리에 필요한 나머지다 —
매출·전표·가동률·객실별 성과 화면, 그리고 자동화(슬랙·시트·Notion).
추정과 근거는 2026-09-25 인계 메모 참고.

## 2026-09-28 (5차) — 수동 예약: 격자에서 기간 고르기 + 사이드 패널

사용자 테스트 중 지적 두 가지를 반영했다.

**① `+` 를 누르자마자 입력창이 뜨던 것.** 저쪽처럼 **체크인 → 체크아웃 두 번 클릭**으로 바꿨다.
첫 `+` 가 체크인, 마우스를 올리면 그 사이가 예약 막대 모양으로 미리 칠해지고(「N박」), 두 번째로
누른 날이 체크아웃이다. 팔린 밤을 넘어가는 날은 처음부터 누를 수 없다(저쪽은 누른 뒤 `alert`
로 튕겨냈다). 체크인 칸 재클릭·Esc·툴바 「취소」로 무른다. 규칙은 `checkoutCandidates()` +
회귀 테스트 5건.

**② 중앙 모달 → 오른쪽 사이드 패널.** 콘솔 공용 `.panel` / `.fld` / `.btn` 과
`useAdminPanelA11y` 를 그대로 쓴다(`ops-booking-modal.tsx` → `ops-booking-panel.tsx`).
격자에서 고른 기간이 패널 뒤에 가려지지 않는다.

**③ 가격 영역 정리.** 밤별 표와 버튼에 같은 숫자가 두 번 나오고 열 이름이 없던 것을, **총액
입력칸 + 채널별 합계 카드 두 장**(라벨 위·금액 아래·채널 색 점)으로 바꿨다. 밤별 내역은 2박
이상일 때만 접어서 보여준다(열 이름 있음). 요금 결손 판정을 채널별로 나눴다.
ko `mbTotalHint` 에 `**` 가 그대로 찍히던 것도 고쳤다.

i18n `ko`/`ja`/`en` 동시 추가(`mbPickCheckout` · `mbFillFrom` · `mbAirbnb` · `mbBooking` · `mbClose`),
안 쓰게 된 키 4개 제거. 테스트 566개, lint·tsc·build 통과.
설계는 `docs/product/33-calendar-write-features.md` → 「수동 예약 생성」.

**후속 — 기간 고르기가 끊기던 것.** 칸마다 hover 로 격자 상태를 바꿔 한 칸 옮길 때마다 격자
전체가 다시 그려졌다. 미리보기를 `OpsBookingDraft` 레이어로 떼어 **포인터 좌표로 날짜를 잡고
그 줄만 다시 그리게** 했다. 막대 끝은 늘어나는 전환을 주고, 팔린 밤 너머로 끌면 벽 앞에서
멈춘다(`resolveDraftCheckout`, 테스트 4건). **드래그(누른 채 끌어 놓기)도 된다** — 클릭 두 번도
그대로. 키보드 ←/→ · Enter. 테스트 570개, lint·build 통과.

**후속 — 팔 수 있는 날만 고르게.** 패널 피커가 예약·차단·판매 중지 밤을 **회색 + 가로줄**로
막고, 체크인을 찍으면 그 밤을 넘어가는 체크아웃도 막는다. 공용 `AdminDateRangePicker` 에
`isDateDisabled` · `onMonthChange` 선택 prop 을 추가했다(안 주면 예전과 같다, 05번 문서).
피커가 여는 달마다 `loadRoomAvailability` 로 읽고, 모르는 날은 막는다. 격자도 판매 중지 밤에는
`+` 를 안 띄우게 맞췄다.

**⚠ 서버 겹침 검사가 없었다.** `submitManualBooking` 이 예약·블록 겹침을 보지 않았고 Beds24 도
수기 예약 겹침을 막지 않아, 피커로 창 밖 날짜를 고르면 **초과예약을 만들 수 있었다.** 만들기
직전에 격자와 같은 매칭(`readOpsRoomUnavailableNights`)으로 다시 보고 `occupied` 로 거절한다.
i18n `mbErrOccupied` · `mbErrNightsTaken` · `mbAvailHint` · `mbAvailFailed` ko/ja/en.
lint·tsc·build·테스트 570개 통과.

**후속 — 가격·최소숙박이 새로고침해야 보이던 것.** 큐 접수 직후의 재렌더는 워커가 쓰기 전이라
옛 값이었고, 작업 상태 조회(`getPriceJobStatus`)는 부르는 곳이 없었다. 격자에 `runWrite`
(`ops-write-tracker.ts`)를 두어 ① 누르는 즉시 새 값을 흐리게(최소숙박 포함) ② 작업이 끝날 때까지
상태를 묻고 ③ 끝나면 `router.refresh()` 로 서버 데이터만 다시 받아 확정 값으로 바꾼다. 실패하면
되돌린다. 패널의 「반영 완료」는 이제 **실제 반영 뒤에** 뜬다(예전엔 접수 즉시). 툴바에 반영 중
표시. i18n `writePartial` · `writeFailed` · `writeSlow` ko/ja/en. 테스트 570개 · lint · build 통과.
설계는 33번 문서 「반영되면 새로고침 없이 보인다」.

**후속 — 최소 숙박일 패널의 갭 목록.** 앞뒤 예약의 채널 칩(`Airbnb ▸ 1박 ▸ Airbnb`)이 플랫폼이
두 번 찍힌 것처럼 읽혔고, 최소 숙박일을 정하는 데 필요도 없었다 — 뺐다. 대신 **건물 · 방 · 날짜
(요일)**를 적고 격자 순서로 정렬한다. 패널 머리글도 건물별로 묶는다(`아라키초A 502 / 오쿠보B 107`
— 가격·차단 패널에도 같이 적용). 안 쓰게 된 i18n 키 3개(`msNeighborNone` · `msNeighborBlock` ·
`msNight`) 제거. 테스트 571개 · lint · build 통과.

**후속 — 다른 페이지로 넘어가도 반영되는가 + 속도.** 반영은 서버 워커가 하므로 화면과 무관하다.
다만 `void kickWorker()` 는 배포 환경에서 응답과 함께 멈출 수 있어 **다음 크론(실측 수십 분
지연)까지 밀릴 수 있었다** → `after(kickWorker)`(큐가 빌 때까지 최대 5건·50초). 속도: 「저장」
응답에서 쓸모없던 `revalidatePath` 제거, 워커가 **완료를 먼저 적고** 연결 유닛 확인은 뒤로,
방별 이력·로컬 반영 병렬화, 화면 상태 확인 0.5초부터, 완료 즉시 진하게.
**버그:** 「1박으로」 되읽기가 Beds24 의 줄 생략을 「모른다」로 봐서 반영됐는데도 실패로 끝나던
것 — 저쪽 `3e44564` 실측대로 **줄이 없으면 1박**(방 응답이 통째로 비면 여전히 모른다). 옛 전제를
고정하던 테스트 1건을 바꾸고 3건 추가. 테스트 574개 · lint · build 통과.

**후속 — 예약 상세를 사이드 패널로, 가져올 수 있는 정보 전부.** 막대를 누르면 공용 `.panel` 로
뜨고 숙박 · 금액(총액·수수료·실수령·1박 평균·요금 설명) · 손님(이메일·전화·휴대폰·국가·언어·
주소) · 메시지(손님 요청·내부 메모·채널 메시지) · 예약(채널 예약번호·Beds24 번호·그룹·플래그·
예약/변경/취소 시각)을 보여준다. 빈 값은 숨기고 연락처·번호는 복사 버튼. 취소는 패널 하단.
`raw_payload` 에 결제 토큰이 있어 **서버가 이름 지정 필드만** 꺼낸다(`ops-reservation-detail.ts`,
테스트 9건 — 토큰 누출 검사 포함). `ops-reservation-card.tsx` → `ops-reservation-panel.tsx`,
중앙 모달 CSS(`.opsmb` · `.opsrc`)는 쓰는 곳이 없어져 지웠다. i18n `rp*` 38개 ko/ja/en.
테스트 583개 · lint · build 통과. 같은 이유로 패널로 옮길지는
사용자 확인이 필요하다. 브라우저 동작은 사용자가 직접 확인해야 한다(이 환경에 로그인
세션이 없다).

**후속 — 손님 국가를 전화번호로 채운다.** Airbnb 는 국가를 거의 안 주고(체크인 6월 이후 709건
빈칸) 전화번호는 100% 국제 형식이다. `resolveGuestCountry`(`src/lib/guest-country.ts`)가 채널 값
우선, 없으면 전화번호 국가번호로 정한다. `+1` 의 미국·캐나다·카리브 구분 때문에
**`libphonenumber-js` 를 추가했다**(사용자 승인, 결정 로그). 실측 Airbnb 미상 709 → 0. 예약 상세
패널은 추정 국가에 「전화번호로 추정」을 붙인다. 국가별 점유·분포를 옮길 때 이 함수를 쓴다
(34번 문서). 테스트 594개 · lint · build 통과.

**후속 — 「해제」 → 「선택 해제」 + 드래그 선택을 스프레드시트처럼.** 세 패널의 「해제」는 격자 선택을
비우는 버튼인데 차단 모드의 「차단 해제」와 헷갈려서 「선택 해제 / 選択解除 / Clear selection」으로
바꾸고 Esc 도 붙였다(입력칸 밖에서만). 가격 패널은 적어 둔 금액도 같이 비운다. 드래그는 칸마다
`mouseenter` 로 지나간 칸만 켜서 빨리 움직이면 칸이 빠지고 막대 줄·경계에서 끊겼다 → 스크롤 영역
한 곳에서 포인터 좌표로 (행, 열)을 재고 **두 모서리 사각형**(`applyDragRect`, 테스트 5건)으로
정한다. 포인터 캡처 · 위아래 자동 스크롤 · Shift+클릭 범위 · 십자 커서. 테스트 599개 · lint ·
build 통과.

**후속 — 차단 패널: 「선택 해제」와 「차단 해제」를 가른다.** 하단 「해제」가 Beds24 차단 해제였는데
선택 해제로 읽혀 눌렸다(그 날짜는 원래 안 막혀 있어 바뀐 것 없음 — 확인). 하단은 **[선택 해제]
[차단]**, 「차단 해제」는 고른 칸 중 **실제로 막힌 밤이 있을 때만** 본문에 나타나 그 밤들만 바로
푼다. 목록의 방 이름에 행 키(`아라키초A::401`)가 보이던 것 → `아라키초A 401`. i18n
`bkRelease`(→ 차단 해제) · `bkBlockedNote` ko/ja/en, `bkConfirmRelease` 제거. 테스트 599개 · lint ·
build 통과.

## 2026-09-29 — 저쪽(STAY ARI Manager) 전수 조사 결과를 문서에 반영

9/28 에 캘린더·자동화·가동률·매출 네 영역의 저쪽 코드를 전수 조사했다. 문서의 틀린 전제를 고쳤다
(코드 변경 없음).

- **34번**: 매출은 `netRevenue` 우선이 아니라 **총액**, 인식은 **숙박일 1박 균등 분배**(열린 질문 1
  해결). 가동률은 차단일도 분모 · 노쇼/0원도 점유 · 새 객실이 과거 분모에 소급. **전표는 일별 장부가
  아니라 향후 8개월 스냅샷**(과거분 원본 이관 필수). 화면마다 제외 건물·채널 조건이 다르다.
  자동화 「13종」 → 실제 목록으로(Slack 06:30, 시트, Notion, **Hotelsmart 외부 수집**, 인증 없는 수동
  발송 4개). 예약 정합성 창은 **아직 3개월** — 매출 켜기 전에 넓혀야 한다. 「착수 전에 정할 것」 4개.
- **33번**: 이식 상태 표 — 남은 것(예약 수정 · 블록 일괄 정리 · 가격 개입 전환 · 큰방 정렬 · 툴팁),
  만들지 않는 것(재고 관리 · 가격 인사이트 · checkAvailability — 저쪽에서 안 쓰임). 갭 편집 =
  최소숙박 모드. 가격 개입 전환 규칙, 9/10 이후 저쪽 변경의 영향.
- **31번**: 진행 상황 표, 최신 규모, 다음 순서, 「저쪽은 계속 바뀐다」.

**다음**: 캘린더 잔여 — 예약 수정부터.

## 2026-09-29 — 캘린더 잔여 ①: 예약 수정

예약 상세 패널 하단 「수정」 → 같은 패널에서 편집 폼. 결정(사용자): **채널 예약은 날짜·금액을
못 바꾼다**(이름·연락처·인원·내부 메모만) · **메모는 Beds24 내부 메모**(손님 요청 원문 보존).
저쪽은 날짜를 바꿔도 검사가 없었다 — 우리는 새로 묵는 밤의 **겹침**(자기 자신 제외)과 **그 유닛의
판매 여부**를 서버에서 막는다. 바뀐 필드만 보내고, 원래 값은 DB 에서 다시 읽는다. 저장 뒤 Beds24
에서 다시 읽어 우리 표를 맞춘다. 수동 예약 패널의 가용일 로직을 `use-room-availability.ts` 로
떼어 공용화(묵는 중인 손님의 체크아웃 연장 지원). i18n `re*` 9개 ko/ja/en. 테스트 616개 · lint ·
build 통과. **라이브 수정은 아직 안 해 봤다 — 사용자 확인 대기.**

다음: 블록 일괄 정리 → 가격 개입 전환.

**후속 — 「우리 앱의 가격 수정이 Beds24·채널까지 가는가」 조사와 수정.** 9/24 에 바꾼 오쿠보C 12/11 을
실측: 소스 `p1` 88,000 → 판매 유닛 648399 `p1`(Airbnb) 88,000 · Booking.com 130,240(×1.48) · Agoda
114,400(×1.3) — **간다.** 조사 중 찾은 것:
1. **버그 — 예약 웹훅이 가격 링크를 지웠다**(`upsertRoom` 기본값 `null`). 판매 유닛 17개가 링크를 잃어
   가격 수정이 「일부 실패」로 끝났다. 모르면 칸을 빼도록 고치고(`room-identity.ts`, 테스트 3건),
   배포 후 17개를 가격 소스 칸만 복구.
2. **`p3` 는 방마다 다른 채널**(홈페이지 37 · 오쿠보C Agoda · 사노 Booking.com), 전부 링크 — 이제
   **`p1` 만** 쓴다.
3. 가격 뒤 부킹닷컴 가격이 요금 동기화(실측 ~6시간 간격)까지 옛 값 → 워커가 쓴 날짜를 링크 포함해
   다시 읽어 우리 표를 바로 맞춘다.
4. **(사용자 확인 필요)** 오쿠보C 의 Booking.com 연결은 옛 유닛 450096(최소숙박 50 = 잠김)에만 있다 —
   유닛 교체 때 Booking.com 이 안 옮겨졌을 수 있다(Beds24 설정 문제, 코드 아님).

예약 수정: 사용자 결정으로 **채널 예약도 총액은 고친다**(손님 청구액은 안 바뀌고 매출 기록만 — 칸 아래
경고). 날짜는 계속 잠금. 테스트 620개 · lint · build 통과.

## 2026-09-29 — 캘린더 잔여 ②: 블록 일괄 정리는 **안 만든다**

저쪽 「Clean Blocks」의 대상은 수동·앱 블록을 뺀 나머지 = Beds24 `status: "black"` 예약인데, 이
계정은 그걸 쓰지 않는다(Beds24 전 기간 조회 0건 — 차단은 전부 재고 오버라이드). 사용자 결정으로
만들지 않는다.

**후속 — 차단을 12개월 전부 보이게.** BLOCK 막대가 3개월 창(`room-blocks-sync`)만 봐서 그 너머 Beds24
차단(예: 아라키초B 2027-05-01~06-11)이 빈 칸으로 보였다. 격자가 이미 읽는 12개월 요금 칸의
`override_kind` 로 구간을 묶고(`ops-block-ranges.ts`, 테스트 4건), 요금 칸이 없는 날만 `room_blocks` 로
채운다. 차단을 걸고 풀 때 요금 칸도 바로 고친다(`patchLocalOverride` — 안 그러면 푼 차단이 몇 시간
남는다). 「판매 전」 장기 차단도 숨기지 않는다(사용자 결정). 수동 예약 · 예약 수정의 겹침 검사도
요금 표 blackout 을 찬 밤으로 센다. 테스트 624개 · lint · build 통과.

## 2026-09-29 — 캘린더 잔여 ③: 가격 개입 전환

「가격을 바꾸고 48시간 안에 그 방·그 날짜로 들어온 예약」(저쪽 `priceAttribution.js` 규칙 그대로 —
같은 방 · 바꾼 날짜를 덮음 · `적용 < 생성 ≤ 적용+48h` · 그 날짜가 당시 비어 있었음 · 후보 중 가장
최근 개입). 판정 순수 함수 `ops-price-attribution.ts`(테스트 9건). 서버가 최근 90일 가격 이력을
작업 단위로 묶어 판정하고, 판매 캘린더에 「가격 개입 성공 N」 토글(전환 예약만 진하게)과 목록 사이드
패널(이전 → 이후 ±% · 몇 시간 만에 · 누르면 예약 상세)을 붙였다. 저쪽과 달리 목록이 창과 무관하고,
가격은 칸 단위 이력에서 그 예약의 밤만 뽑는다. **한계**: 우리 앱 가격 변경만(9/24 16:50~) — 지금 가격
이력 0건이라 목록은 비어 있다. i18n `pw*` ko/ja/en. 테스트 633개 · lint · build 통과.

**캘린더 이식 잔여**: 큰방 위쪽 정렬 · 오늘 빈방만 · 가격 이력 툴팁 · 모바일.

**후속 — Beds24 에서 바꾼 가격도 개입으로 센다(사용자 결정).** 가격 웹훅에는 가격이 없어서, 요금
동기화가 우리 표를 덮기 직전에 이전 값과 비교해 바뀐 칸을 `price_change_logs`("Beds24")에 남긴다
(`external-price-changes.ts`, 테스트 6건 — 소스 유닛 `price1` 만, 새로 들어온 날·지난 날 제외).
판정은 한 번의 동기화를 한 개입으로 묶고, 우리 작업과 겹친 중복은 거른다. 칸 이력 툴팁에도 나온다.
**시각 정확도는 웹훅 전환에 달렸다** — 전환 전에는 주기 동기화(~6시간) 때 잡혀 시각이 늦다. 전환은
사용자 작업(07번 문서 절차, 전달 주소는 Beds24 칸의 현재 값 복사). 테스트 639개 · lint · build 통과.


## 2026-09-29 — Beds24 재고 웹훅 전환 완료 · 가격·재고를 웹훅 기준 실시간으로

**전환 완료(사용자 작업).** 9개 건물의 재고(가격) 웹훅이 `stay-ops-two.vercel.app/api/beds24/webhook`
(커스텀 헤더 시크릿)으로 온다. 실측: 시크릿 없으면 403 · 실제 배달로 건물 12개월 재조회 · 예약 가격
변경은 예약 웹훅으로 약 10초 뒤 반영. 저쪽을 곧 멈추므로 전달(`BEDS24_PRICE_WEBHOOK_FORWARD_URL`)은
쓰지 않는다.

**실시간 보강** (`price-webhook.ts` · `room-blocks-sync.ts` · 웹훅 라우트):
- 디바운스 60초 「버리기」 → 20초 + 「창이 끝나면 한 번 더 읽기」(건물당 잠금 하나, `after()`,
  `maxDuration = 60`). 연달아 바꾼 마지막 변경이 몇 시간 늦던 문제.
- 웹훅이 그 건물의 차단 막대(`room_blocks`, 현장 예약 캘린더)도 같이 다시 읽는다. 삭제는 그 건물로만.
- 최소 숙박일도 웹훅이 온다(아래 후속 — 실측). 주기 동기화는 안전망으로 유지.

문서: 33번 「모든 가격·재고를 웹훅 기준으로」, 07번 전환 상태. 테스트 639개 · lint · build 통과.

## 2026-09-29 — Beds24 관련 화면 전부 새로고침 없이 실시간

사용자 결정: 「모바일이건 대시보드이건 Beds24 관련은 전부 웹훅으로」. Beds24 데이터(예약·요금·차단)를
쓰는 서버 코드가 끝에 조직 채널 `beds24-live:<조직>` 으로 Realtime 신호 하나를 보내고
(`src/lib/beds24/live-signal.ts`), 화면이 받아 0.6초 모아 다시 읽는다
(`src/components/shared/beds24-live-refresh.tsx`). 적용 화면: 어드민 대시보드·예약 캘린더·판매
캘린더·청소, 모바일 홈·예약 캘린더·청소. 요금 표 행 단위 알림은 켜지 않는다(웹훅 한 번에 ~9,500행).
실측으로 신호 전달 확인. 문서: 33번 「화면도 웹훅 기준으로」, 15번. 테스트 639개 · lint · build 통과.

**후속 (같은 날).** 최소숙박일만 바꿔도 Beds24 재고 웹훅이 온다는 것을 실측으로 확인(건물 176430,
02:48 UTC) — 가격·재고·차단·최소숙박 모두 웹훅 기준 실시간. 같은 초에 여러 건 오는 배달이 각자
12개월을 다시 읽던 것을 건물당 잠금 하나로 줄였다(`price-webhook.ts` `claimRunLock`).
중복 배달 탓에 두세 번 들어간 「Beds24」 가격 이력 13행(09-29 01:59·02:00 UTC — 같은 방·날짜·전후 값이
60초 안에 겹친 것, 첫 기록만 남김)을 DB 에서 지웠다. 남은 이력 16행 = 변경 3번.

## 2026-09-29 — 캘린더 잔여 ④: 큰방 위쪽 정렬 (STAY ARI Apartment Hotel 한정)

저쪽 `29e714c` 그대로 — STAY ARI Apartment Hotel 의 큰방(O101·O102·O201·O202·O302)을 그 건물 묶음 맨
위로 모은다. 사용자 확인으로 **이 건물 한정**. 기본 켜짐, 판매 캘린더 도구줄 「큰방 위로」 토글(그 건물
탭을 골랐을 때만 — 「전체」에서는 없음), 큰방 행 객실명 칸에 왼쪽 강조선. 표시 순서만 바꾸고 드래그 선택·행 순서가 같은 목록을
쓴다. `src/lib/ops-large-rooms.ts`(테스트 4건), i18n `largeFirst` ko/ja/en. 테스트 643개 · lint · build 통과.

**후속 — 오늘 빈방만.** 도구줄 「오늘 빈방만 N」 토글(기본 꺼짐). 오늘(도쿄) 밤을 차지한 살아 있는 예약이
없는 방만 남긴다 — 저쪽과 같이 취소는 안 세고 차단된 방은 빈방으로 남긴다. 보는 기간에 오늘이 없으면
숨긴다. `src/lib/ops-vacant-today.ts`(테스트 4건), i18n `vacantToday` ko/ja/en. 테스트 647개 · lint · build 통과.

**후속 — 가격 이력 호버 카드.** 브라우저 `title` 한 줄을 콘솔 팝오버 카드로 바꿨다(`ops-cell-history-card.tsx`) —
현재 가격·최소숙박 머리, 최신이 위인 타임라인(이전 → 이후 · 증감액·% · 시각 · 작성자, Beds24 변경은 배지),
「외 N건」. 가격·최소숙박 줄 모두에서 뜨고, 0.14초 머물러야 뜨며 드래그·스크롤에 닫힌다. 증감은 이전·이후
값으로 계산(`viewHistoryEntry`, 테스트 4건). i18n `hc*` ko/ja/en. 테스트 651개 · lint · build 통과.

**후속 — 가격 수정 확인 버튼 문구.** 「9개 객실 27칸이 바뀝니다. 채널에 그대로 나갑니다.」가 버튼 안에서 두 줄로
차던 것을 「27칸 반영」(ja 「27セルを反映」, en 「Apply 27 cells」)으로 줄였다(사용자 요청).

**후속 — 이력 · Beds24 전송 로그.** 판매 캘린더 도구줄 「이력」 → 사이드 패널 두 탭. 「변경 이력」은 수정 한 번 =
한 줄(우리 앱 + Beds24, 이전 → 이후 범위 · 객실 · 기간 · 칸, 7일씩), 「Beds24 전송」은 가격·최소숙박 작업과
차단의 반영됨 · 일부 실패 · 실패 · 대기 · 보내는 중과 실패 사유, 3분 넘게 멈추면 「지금 보내기」. 버튼에 최근
7일 실패 + 멈춘 작업 수. 차단 실패 기록용 `beds24_block_logs` 신설(운영 적용). 판매 캘린더를 열 때 대기 작업이
있으면 워커를 깨운다(06:28 작업이 22분째 대기였던 것 — 로컬 개발 서버 저장분). `src/lib/ops-history.ts`
(테스트 8건). 테스트 659개 · lint · build 통과.
후속: 방 이름을 판매 캘린더 행과 같은 규칙으로(가부키초 `203#` → `203`), 건물 이름은 보는 사람 언어로
(`buildingLabels` 에 STAY ARI · 사노 추가). 칸 표는 방별로 이어진 날짜를 한 줄로 접는다(`collapseCellRuns`).
배지 클래스가 콘솔 셸 `.adm .app`·Tailwind `.block` 과 겹쳐 패널이 깨지던 것 → 수식 클래스 전부 `is-*`.
테스트 663개.
「지금 보내기」가 반응 없던 것: 워커 잠금이 15분 고아로 남아(개발 서버 Supabase 연결 끊김으로 해제 실패) 모든 깨우기가
조용히 멈췄다. 고아 잠금 회수(1분 넘게 잡혔는데 처리 중 작업이 없으면) + 「지금 보내기」가 첫 결과를 기다려 사람 말로
보여준다(`hsSendResult` ko/ja/en).

**후속 — Beds24 에서 바꾼 최소숙박 · 차단도 변경 이력에.** 요금 동기화가 가격만이 아니라 최소숙박(판매 중 값 1~49
사이 변경만)·차단(blackout ↔ 열림)도 이전 값과 비교해 `price_change_logs`(「Beds24」)에 남긴다
(`detectExternalRateChanges`, 테스트 6건). 우리 앱 차단도 같은 표에 남긴다(`field = 'blackout'`, 1/0). 마이그레이션
`202609290002`(운영 적용). 칸 호버 이력이 로그 라벨 그대로 칸을 찾아 STAY ARI·가부키초 Beds24 변경이 안 뜨던 것 →
`room_id` 로 행 키에 붙인다. 테스트 669개 · lint · build 통과.

**버그 수정 (2026-09-30) — 저장 후 선택이 남던 것.** 최소숙박 4칸을 저장한 뒤 한 칸을 누르면 「5칸 저장」이 되고
새로 누른 객실이 요약의 「외 1」에 가려졌다. 가격·최소숙박 저장이 접수되면 선택을 비운다(실패하면 남긴다).

**속도 (2026-09-30, 사용자 보고 — 버튼·건물 이동 딜레이).** 서버: 예약 원본 JSON 을 통째로 받던 것(약 4MB)을
필요한 키만(JSON 경로 선택)으로, 차례로 돌던 조회를 동시에, 고른 건물 객실의 요금만 읽고 보이는 객실 것만 화면으로 —
DB 대기 1.0~2.7초 → 0.4~0.6초(실측). 화면: 건물·기간 이동 즉시 로딩 표시(`ops-nav.tsx`), 격자 행 메모(`OpsGridRow`)로
바뀐 행만 다시 그림, 이력 호버를 격자 한 곳에서 받음. 실시간 새로고침 줄이기는 하지 않음(사용자 결정). 33번
「속도」. 테스트 669개 · lint · build 통과.

**버그 수정 (2026-09-30) — 동기화가 방금 쓴 값을 되돌리던 것.** 우리 앱이 쓰고 확인한 최소숙박 3칸(가부키초 803 9/30 ·
STAY ARI 210 10/4 · 206 10/18)을 판매 캘린더 열 때의 요금 새로고침이 쓰기 전 값으로 덮었다(Beds24 에는 우리 값).
같은 조회 주소의 옛 응답으로 보임(미확정). Beds24 조회에 캐시 우회(`_ts`) + 최근 60분 우리 쓰기와 어긋나면 객실 단위로
다시 읽는 보호(`recent-write-guard.ts`, 테스트 5건). 세 칸 바로잡고 최근 7일 48칸 대조 일치. 테스트 674개 · lint · build 통과.

**유닛마다 최소숙박이 다른 칸 (2026-09-30).** 보내기는 이미 운영 중 유닛 전부. 화면이 짧은 값만 보여 어긋남이 숨던 것 →
칸에 주황 삼각형 + 유닛별 값, 1박 갭은 가장 긴 값 기준(「1박으로」가 두 유닛 모두 맞춤). 전수 조사 5칸(가부키초 10/1~10/4).
테스트 677개 · lint · build 통과.

**「1박 갭 N」 버튼 (2026-09-30).** 누르면 최소 숙박일 모드 + 갭 칸 전부 선택 + 오른쪽 패널(`ops-gap-button.tsx`).

**캘린더 이식 잔여**: 모바일.

**Beds24 틱 — 쿨다운 뒤 1분 안에 이어받기 · 미뤄 둔 웹훅 재조회 (2026-09-30).** 쿨다운으로 `requeued` 된 가격 작업이
GitHub 크론(실측 3~5시간)까지 앉아 있던 것, 쿨다운·대기 작업에 물러난 재고 웹훅 변경이 버려지던 것 → Supabase pg_cron
매 분 `beds24_tick_if_needed()` 가 필요할 때만 pg_net 으로 `/api/beds24/tick` 호출(작업 우선, 없으면 미뤄 둔 건물
재조회). 새 표 `beds24_deferred_refreshes`(service-role 전용), 토큰은 Vault(SQL 안에서 난수 생성, 새 env 없음).
마이그레이션 `202609300003` · `202609300004` **운영 미적용**(리드 검토 대기). 33번 「쿨다운이 풀리면 1분 안에…」,
04 · 05 · 07 엔지니어링 문서. tsc · vitest(745) · lint 통과.

**판매 캘린더 조직 격리 보강 (2026-09-30, 감사 저위험 3건).** ① 수동 예약 · 예약 수정이 화면의 `roomKey` 대신 서버가
유닛 id 로 다시 계산한 행 키로 겹침을 검사(조직 밖 유닛 · 어긋난 키 거절, `src/lib/ops-room-key.ts`) ② 「지금 보내기」는
호출 조직의 가격 작업만 집음(`runNextPriceJob` 선택 인자 `organizationId`, 크론·틱·킥은 전역 그대로) ③ Beds24 웹훅 예약의
조직을 페이로드가 아니라 건물/객실 → 조직 DB 매핑으로 정하고 매핑이 없을 때만 기본값(`webhook-organization.ts`).
05 RLS 문서 · 33번 끝 절. tsc · vitest(776) · lint 통과.

- 2026-10-26 콘솔 점검 수정(mobile-bugfix): 투두 콘솔 서버 액션(순서 저장 범위 · 사진 주소 조직 폴더 · 회차 쓰기 실패 처리 · 중복 완료 · 건너뛰기 덮어쓰기 · 프로젝트 작업 이동 권한) · 공지(읽음 수 기준 · 중요/대상 확대 알림 · 길이 상한 · 다조직 목록 · 사진 정리) · API 시크릿 상수 시간 비교(`src/lib/api-secret.ts`) · 웹훅 로그/거절 본문 상한 · recruit sync 최신분 응답 축소 · 설정 역할 판정 · `shiftMonthKey` 잘못된 입력 대비. 문서: 09-engineering · 11 · 07-environment-setup.
- 2026-10-26 PC(관리자) 전체 점검 수정(mobile-bugfix, 위 줄 포함 한 묶음):
  - 근태 · 휴가: 교통비 내보내기 승인분만 · 끝난 달만 마감(`not_ended`) · 마감된 달 **출근**만 막음(퇴근은 허용, `month_finalized`) · 휴가 승인/반려/취소 처리 건수 확인 · 승인 때 겹침 검사 · 대리 신청은 승인권자만(시급직 제외) · 세션 수정 `expectedUpdatedAt`(`stale`) · 시급/고용형태 새 행 먼저 · 휴가 내보내기 서버 재조회. 문서 24 · 26 · 39.
  - 판매 캘린더: 차단 이력은 실제 바뀐 밤만 · 차단에 방 잠금(`room_busy`, 잡는 중 예외면 모두 놓음) · 가격/최소숙박 서버 검사(`past_date` · `too_many_cells` · `invalid_values`) · 같은 사람/방식 작업만 합침 · 예약 수정/옮기기/취소 `stale` 안내 · 자동화 켜기 자기 열만 · 건물 모르는 예약 옮기기는 `unknown_room`. 문서 33 · 36.
  - 요청: 분실물 · 수리 · 발주 상태 조건부 갱신 · 발주 정정 `ordered` 는 배송일 필수 · 발주 내보내기 필터 반영 · 채용 날짜 도쿄 기준/내보내기 서버 재조회 · 컴플레인 사진 권한 + 허용 형식(jpeg/png/webp/gif/heic/heif) · 분실물 연장 기본일은 내일 이후. 문서 08 · 09 · 10 · 25 · 30.
  - 청소: 보류/해제 · 강제 완료 시간 · 린넨 사진 주소 검사 · 인쇄 달력 차단 표시 · 월 제안에서 끝난 방 제외 · 고정 인원 실패 복구 · 달력 메모 2000자. 문서 07 · 15 · 19 · 37.
  - 공지: 본문 10,000자 · 댓글 2,000자 입력칸에도 상한.
  - 확인: lint · tsc · vitest 1490 · build 통과, Opus 회귀 리뷰 2건 반영.
  - 남은 결정: 웹훅 시크릿 없을 때 통과(Vercel 환경변수 확인 필요) · 예약 있는 밤 차단(33번 결정 유지) · 잔여 초과 휴가 승인 · 경조 휴가와 겹침도 막는지 · 다조직 공지 목록 기준.
- 2026-10-26 문서 정리: 지난 문서 7개 삭제(다음 회의 안건 · Stitch 2개 · 디자인 프롬프트 2개 · 옛 게시판 기획/기술 초안 — 지금 기준은 23번 게시판) · 5개를 `docs/archive/` 로 이동(기술 선택지 · 초기 구현 계획 · MVP 우선순위 · 기능 묶음 계획 · STAY ARI 이식 기록). README · INDEX · CLAUDE.md · 참조 문서 링크 갱신. 01 · 06 안의 옛 경로 언급은 이력이라 그대로 둠.
