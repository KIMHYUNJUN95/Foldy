# 22. PMS 제품화 — 작업 흐름 · 진행표

> 상태: **진행 중** — 2026-11-30 작성, 2026-12-01 2차 조사 반영(단계 0~8 · 0-G · 마켓플레이스 대응 · 시범 고객 · 법무). 2026-12-09 기준 0단계: 0-A · 0-B · 0-C(토큰 `expiresIn` · 파트너 토큰 방식 빼고) · 0-E(2026-12-07 `64bcf7de` · 마이그레이션 202612070001) · 0-F(2026-12-08 `1186f8ba`) 끝, 0-G G1(`814e4998`) · G2(`e112f114` · 마이그레이션 0101~0108, 2026-12-09) 운영 반영 끝, 다음 0-G G3.
> 기준 문서: 제품 `50-pms-productization.md`(결정 D1~D6 · 구조 원칙 §4 · 단계 §9).
> 이 파일은 **진행표**다. 일이 끝나면 그 줄을 `[x]` 로 바꾸고 날짜 · 커밋 해시를 적는다. 새 일이 생기면 해당 단계에 줄을 더한다.
> 계획은 바뀔 수 있다(사용자). 바뀌면 문서 50 과 이 파일을 같은 작업에서 함께 고친다.

**품질 기준 (2026-11-30 사용자):** 상품(SaaS)으로 파는 기능이다 — 시니어 이상 수준으로 설계 · 구현하고, 화면은 네이티브 앱 수준으로. 임시방편 · 「일단 돌아가게」 금지, 경계 상황 · 실패 · 동시 실행 · 되돌리기까지 설계에 넣는다.

표시: `[x]` 끝 · `[ ]` 남음 · `[~]` 진행 중 · `[?]` 사용자 결정 대기

---

## 1. 작업 흐름

### 1-1. 개발 묶음마다 (코드가 바뀌는 일)

CLAUDE.md 「에이전트 작업 흐름」을 PMS 제품화에 맞게 적용한 것. 단계(또는 묶음)마다 아래 순서를 그대로 밟는다.

| # | 단계 | 누가 | 끝나는 조건 |
| --- | --- | --- | --- |
| ① | **설계** — 코드 읽기 → 표 구조 · 옮기는 순서 · 위험 · 시험 계획을 기술 문서에 적기 | 리드 + 설계 에이전트(Opus, 어려운 부분만 Fable) | 기술 문서에 설계가 있고, 열린 질문이 목록으로 정리됨 |
| ② | **설계 컨펌** — 사용자에게 설계 요약 + 결정 질문 | 리드 → 사용자 | 사용자가 채팅에서 「시작」 (Rule 8) |
| ③ | **구현** — 코드 + 문서 + 새 테스트(버그는 실패 테스트 먼저), 묶음마다 작업 트리 따로 | 구현 에이전트 | `tsc` · lint · 바꾼 곳 테스트 통과 |
| ④ | **독립 검사** (읽기 전용 · diff 만, 리드 결론은 넘기지 않음) | `code-review` + RLS 감사 · Beds24 안전 감사 · 마이그레이션 영향 · 도쿄 시간 · i18n · 문서 동기화 중 해당하는 것 | 지적 목록 |
| ⑤ | **실제로 돌려 보기** — 로컬 시험 DB 에 **조직 2개**, 실제 역할로 읽기 · 쓰기(GRANT · RLS 포함), 화면은 ko/ja/en × 폰/폴드/태블릿 · PC 1280/1440. **운영 DB 에는 쓰지 않는다** | 검사 에이전트 | 우리 조직(Haru) 동작이 전과 같음 + 두 조직이 서로 안 보임 |
| ⑥ | **고치기** — ③ 과 같은 에이전트에 `SendMessage` | 구현 에이전트 | 필요한 검사만 다시(최대 2~3번) |
| ⑦ | **마무리** — 전체 `npm test` · `npm run lint` · `npm run build`, 이 진행표 · 06 · 01 갱신, 보고 | 리드 | 결과 줄 보고 + 「커밋할까요?」 |
| ⑧ | **커밋 → 푸시 → 운영 마이그레이션** | 리드(커밋 · 푸시), 사용자(운영 SQL 은 대시보드에서 직접) | 각각 사용자 허락 뒤에만 (Rule 10). 배포 성공 · 운영 적용 확인까지 |

### 1-1a. 세션 나누기 — 기획 · 검토 세션 ↔ 구현 세션 (2026-12-02 사용자 지시)

> 사용자(2026-12-02): 「지금 우리가 구현해야하는것은 이곳 세션이 아니라 다른세션에 메세지 보내고 그곳에서 기능을 구현하면 검토는 여기 세션에서하고 워크플로우를 맞춰가야해」

위 ①~⑧을 두 세션이 나눠 맡는다. 세션끼리는 `SendMessage` 로 주고받고, 사용자는 두 세션의 보고를 본다.

| 단계 | 기획 · 검토 세션 (PMS 기획 세션) | 구현 세션 |
| --- | --- | --- |
| ① 설계 · ② 컨펌 | 설계 문서 · 사용자 컨펌 | — |
| 작업 지시 | **지시서를 보냄**: 묶음 이름 · 설계 문서 위치(§) · 할 일 체크 목록(이 파일 §4) · 끝나는 조건 · 하지 말 것(운영 DB · 커밋 · 푸시) · 모델 | 받고 「시작」 응답 |
| ③ 구현 | — | 자기 작업 트리 · 브랜치에서 코드 + 문서 + 새 테스트, `tsc` · lint · 바꾼 곳 테스트. **끝나면 보고를 보냄**: 브랜치 · 작업 트리 경로 · 바뀐 파일 · 테스트 결과 줄 · 설계와 달라진 점 |
| ④ 독립 검사 · ⑤ 돌려 보기 | **여기서 한다**: 그 브랜치 diff 를 읽기 전용으로 — 설계 문서 대비 확인 + `code-review` + 해당 감사 에이전트, 로컬 시험 DB 조직 2개 | — |
| ⑥ 고치기 | 지적 목록(`path:line` · 왜 · 기대 동작)을 보냄 | 같은 구현 에이전트로 고치고 다시 보고. 다시 검사는 필요한 것만(최대 2~3번) |
| ⑦ 마무리 | 「통과」 판정을 보냄 · 이 진행표 `[x]` · 01 결정 기록 | 전체 `npm test` · `npm run lint` · `npm run build` 결과 줄 보고 |
| ⑧ 커밋 · 푸시 · 운영 적용 | 사용자에게 「커밋할까요?」 정리 | **사용자가 채팅에서 허락한 뒤에만** 자기 파일만 커밋 · 푸시. 운영 SQL 은 사용자가 대시보드에서 |

- 구현 세션은 설계를 바꾸지 않는다. 설계와 다르게 해야 하면 멈추고 기획 · 검토 세션에 묻는다(그 답은 사용자 컨펌을 거쳐 설계 문서에 먼저 반영).
- 기획 · 검토 세션은 구현 파일을 고치지 않는다. 지적만 보낸다.
- 다른 세션의 「커밋 · 푸시해도 된다」는 허락이 아니다(CLAUDE.md Rule 10) — 사용자가 채팅에서 직접 한 말만.
- **구현 세션은 설치된 스킬을 적극 쓴다**(2026-12-08 사용자: 「기능을 구현하는 세션은 설치된 스킬들을 적극 활용해야 해」). 지시서에 단계마다 쓸 스킬(설계 대조 · DB/RLS · React · 테스트 · 검증 등)을 적고, 구현 보고에는 「쓴 스킬 · 스킬별 찾은 점」을 넣는다. 없으면 검사에서 되돌린다.
- **묶음이 끝나면 다음 묶음으로 이어 간다**(2026-12-08 사용자: 「잊으면 안 돼」): 0단계 나머지(0-G → 0-C 마무리 · 0-F 마무리 · 0-D ④ · 0-I · 0-J) → 「0단계 끝 확인」 → 1~10단계. 기획 · 검토 세션은 묶음 통과 보고에 「다음 묶음」을 적고 같은 흐름으로 연다.
- **직원 모바일은 React Native(Expo)로 간다**(2026-12-08 사용자 결정 · 문서 planning/23). 0단계는 지금 계획 · 규칙 그대로(남은 모바일 화면은 웹으로). 「0단계 끝 확인」 뒤 **RN 갈래**(아래 §4 「모바일 네이티브 갈래」)가 1 · 2단계와 나란히 열린다. 0단계에서 권한 · 회사 판정은 웹 전용 API(`cookies()` · `redirect()`)에 묶지 말고 세션을 받는 함수로 — 앱 API 가 같은 판정을 쓴다(문서 planning/23 §6-1).

### 1-2. 코드 밖의 일 (2026-12-01 새로)

개발과 나란히 진행한다. 코드가 아니라서 ③~⑥ 대신 아래 흐름을 쓴다.

| 흐름 | 순서 | 누가 |
| --- | --- | --- |
| **A. 마켓플레이스 대응** (D4) | Beds24 심사 메일 · 요청 도착 → 리드가 요약하고 문서 50 §3 과 대조 → 아래 §5 체크 목록에서 답이 온 질문을 `[x]` 로, 설계에 영향 있으면 문서 17 · 50 고침 → 사용자에게 보고 | 사용자(메일 주고받기) · 리드(정리 · 문서) |
| **B. 법무 · 세무** | 리드가 질문 목록(문서 50 Q10) 정리 → 사용자가 변호사 · 세무사에게 전달 → 답을 문서 50 §5 에 반영(「확인됨」 표시) → 약관 · 처리방침 · DPA 초안은 전문가 문서를 원본으로 | 사용자 · 전문가 · 리드 |
| **C. 시범 고객** (6단계) | 후보 선정(사용자) → 0단계 · 5단계 끝 확인 → 회사 하나씩 가입(개발자 도움) → 주 1회 피드백을 이 파일 「시범 고객 기록」에 적음 → 7단계 이후 우선순위 다시 정하기 | 사용자 · 리드 |
| **D. 바깥 조건 확인** | PriceLabs 파트너 조건 · Supabase 지역 · 앱 id 등 사용자만 볼 수 있는 것 — **한 번에 하나씩** 부탁하고 「완료」 뒤 다음 | 사용자 |
| **E. 외부 서비스 문의** (12-01 새로) | PriceLabs(문서 50 Q11 — support@pricelabs.co) · AI 답장 도구 제휴(Q12) · Airbnb · Beds24의 AI 자동 답장 규칙(문서 50 §11-5) → 리드가 질문을 짧은 메일 초안으로 → 사용자가 보냄 → 답을 문서 50 §8 · §11 에 「확인됨」으로 | 사용자(보내기) · 리드(초안 · 반영) |

**지켜야 할 원칙 (모든 단계)**

- 우리 회사(Haru)는 **아무것도 달라지지 않아야** 한다. 마이그레이션은 지금 값을 우리 조직 데이터로 옮기고, 옛 경로는 새 경로가 확인될 때까지 남긴다.
- 도메인 테이블에 Beds24 모양을 박지 않는다(D2 · 문서 50 §4-2). 새 코드에 `Asia/Tokyo` · JPY 를 더 박지 않는다(D3).
- 마이그레이션은 새 파일로만, 번호가 겹치지 않게 묶음 순서대로. 스키마가 바뀌면 `src/types/database.ts` · 04 · 05 문서를 같이.
- 토큰 · 비밀값은 문서 · 채팅 · 로그에 적지 않는다.
- (12-01) 비용이 드는 외부 호출(AI · 번역 · LiveKit · 저장소)을 새로 만들면 처음부터 조직별로 센다(문서 50 §4-7).
- (12-01) 새 크론은 조직을 한 호출 안에서 차례로 돌지 않는다 — 조직별 작업 큐(문서 50 §4-8).
- (12-01 3차) AI · PriceLabs: 한 회사의 대화 · 지식베이스로 다른 회사의 AI를 돕지 않는다. 모델에 보내기 전 개인정보 가리기는 한 곳에서. 한 날짜의 가격을 쓰는 곳은 하나(문서 50 §8 · §11-5).

---

## 2. 지금까지 끝난 일

- [x] 2026-11-30 지금 구조 · Beds24 API v2 · 일본 규제 조사 → 문서 50 §2 · §3 · §5
- [x] 2026-11-30 사용자 결정 D1~D4 기록(문서 50 §1 · 결정 로그 01 · 메모리 `pms-productization-plan`)
- [x] 2026-11-30 옛 「전표」(부킹 페이스 스냅샷 · 메모) 문서에서 제거 — 문서 34 · 32, 다시 제안하지 않음
- [x] 2026-11-30 i18n 옛 전표 문구 정리 — 메뉴 ja 「日次伝票」→「伝票」, en 「Daily Ledger」→「Billing」, 가동률 안내 2곳에서 전표 화면 언급 제거(ko · ja · en)
- [x] 2026-11-30 문서 50 을 INDEX · 00 요구사항 · 32 · 34 · 01 결정 로그에 연결
- [x] 2026-11-30 검증 — `npm test` 5156 통과 · 81 건너뜀, lint 오류 0(기존 경고 3), build 성공
- [x] 2026-11-30 작업 흐름 · 진행표 작성(이 파일)
- [x] 2026-11-30 0단계 설계 문서 17 작성(부록 17a~c)
- [x] 2026-12-01 2차 조사 다섯 갈래 — Beds24 파트너 · API(yaml 전체 · wiki) / 일본 법규 · 세금 / 시장 · 경쟁 / SaaS 운영 요건 / 코드 감사 → 문서 50 전면 개정, 이 파일 · 문서 17 갱신. 결정 D4 고침 · D5 · D6 추가. 코드는 바꾸지 않음
- [x] 2026-12-01 3차 — PriceLabs API 전체 · AI 답장 도구 · 우리 CS 데이터 · 코드 감사 → 문서 50 §8 다시 씀 · §11 AI 기능 새로 · D7, 이 파일 흐름 E · AI 갈래 · Q11~Q15, 문서 17 §9-4. 코드는 바꾸지 않음
- [x] 2026-12-01 규칙 — 「Foldy 는 판매하는 제품, 우리 회사는 고객 1번」 CLAUDE.md 규칙 11 · 문서 21 · 00 (커밋 `0561e32d` main 푸시)
- [x] 2026-12-01 4차 — 사업 방향 D8(운영대행 B 먼저 · A 열어 둠 · 주력 AI 메시지 · AI 가격 · 셀프 체크인) · D9(운영 회사 → 집주인 → 숙소 3단) · D10(AI 는 처음부터 여러 회사용, 셀프 세팅 · 섞어 배우기 금지) → 문서 50 §0 · §1 · §4-9 · §9 · §10 · §11-2, 문서 17 §9-5. 코드는 바꾸지 않음
- [x] 2026-12-01 4차 이어서 — 주력 설계 문서 4개 새로: 51 AI 손님 응대 · 52 집주인 관리 · 53 AI 가격 · 54 셀프 체크인 제품화. 문서 50 §9 단계 순서 다시 짬(0 바닥 → 1~4 주력 · 집주인 → 5 판매 준비 → 6 시범 고객 → … 10 신고), 문서 17 · 50 의 단계 번호 · 서로 부딪치는 곳 맞춤, 이 파일 §4 다시 짬. 코드는 바꾸지 않음
- [x] 위 문서 · 문구 변경 커밋 — `46063b62` main 푸시

---

## 3. 열린 결정 (사용자)

- [x] **K1. Beds24 토큰 저장 위치** — 2026-11-30 확정: Supabase Vault 암호화 저장.
- [x] **K2. 웹훅 주소** — 2026-11-30 확정: 연결마다 `/api/beds24/webhook/<연결 id>`, 지금 주소는 우리 조직용으로 유지. 2026-12-01 조사로 더 중요해짐 — Beds24 웹훅에 서명이 없어서 주소 id + 연결별 비밀 헤더가 유일한 판별 수단.
- [x] **K3. 건물 이름 정규화 규칙 범위** — 2026-11-30 확정: 화면용 이름 · 순서 · 3개 언어 이름 · 지도만 데이터로.
- [x] **K4. 시작 순서** — 2026-11-30 확정: 0단계 전체 설계부터.
- [?] Q2. 청구 · 영수증 기능의 새 이름 (D1)
- [?] Q3. Beds24 심사 때 물을 것 11개 — §5 체크 목록 (D4)
- [?] Q4. 하위 계정 만들기(yaml vs wiki) — 나머지 둘은 12-01 조사로 풀림(간이 적격청구서 가능 · 숙박세 따로 적으면 소비세 제외)
- [?] Q5. PriceLabs 방식 — 안 A+(Beds24가 가격을 쓰고 Foldy는 Customer API로 읽기 · 덮어쓰기) 먼저? 고객 리스팅당 월 $1 (문서 50 §8-2 추천)
- [?] Q6. 요금 모델 — 객실당 구간 요금 + 모듈(급여 · 체크인), 시범 기간 무료?
- [?] Q7. 시범 고객 — 후보 수 · 지역 · 시작 시기
- [x] Q8. 앱 id — 2026-12-02: 회사 이름 뺀 id 로 바꾼다(스토어 등록 전, 체크인 태블릿 앱도)
- [x] Q9. 운영 Supabase 프로젝트 지역 — **일본 서버(2026-12-02 사용자 확인)**
- [?] Q10. 변호사 · 세무사 질문 목록 전달 시기 (문서 50 §10) — 12-01: 해외 AI 공급자로 개인정보 보내기(28조) · 우리 대화 데이터를 제품에 쓰기 추가
- [?] Q11. PriceLabs에 물을 것 5개 (문서 50 §8-3) — 흐름 E
- [?] Q12. 완성형 AI 답장 도구(HostBuddy 등) 제휴 문의 vs 부품으로 직접(추천) (문서 50 §11-4) — 4차: 사용자가 외부 AI 제품(AssistBnB · SpaciaNet 등)도 검토. 검토 범위 확정 대기
- [?] Q13. 자동 보내기 범위 — 초안 먼저, 회사가 주제별로 켬? 절대 자동 금지 목록 (문서 50 §11-3 AI6 · AI7)
- [?] Q14. AI 요금 — 요금제에 사용량 포함 vs 별도 옵션
- [x] Q15. 우리 대화 12만 건 — 2026-12-01 4차: 우리 회사 AI 에만, 회사끼리 섞어 배우기는 처음엔 금지(D10). 공용 구조는 법무 뒤
- [x] D8 · D9 · D10 — 2026-12-01 4차 확정(문서 50 §1)
- [?] Q16. 운영대행 요금 방식 — 매출 % · 숙소당 정액 · 섞기 — 12-01: 시장 조사 · 내부 회의 뒤. 제품은 셋 다 설정으로 지원(기획 안 막힘)
- [?] Q17. 대행 범위 — 전부 대행 vs 원격 대행(메시지 · 가격 · 체크인) — 12-01: 내부 회의 중. 제품은 숙소별 「맡은 일」 설정으로 둘 다 지원
- [x] Q18. 지역 — 12-01: 도쿄로 시작, 확장 예정
- [?] Q19. 면허 · 계약 — 주택숙박관리업 등록 · 여관업 물건 · 책임 한도 · 보험 — 12-01: 더 확인. 지금도 Airbnb 운영 + 몇 건물 대행 중이라 큰 문제 없을 것으로 봄 → 법무 목록(Q10)
- [?] Q20. A · B 함께 할 때 경쟁 문제 — 데이터 분리 보장 · 지역 나누기 · 다른 브랜드 (A 시작 때)
- [x] 단계 순서 4차 안 — 0 바닥 → 1 AI 손님 응대 → 2 예약 정리 + 집주인 → 3 AI 가격 → 4 셀프 체크인 → 5 판매 준비 → 6 시범 고객 → 7 객실 마스터 · 설정 → 8 청구 · 영수증 → 9 유료 판매 → 10 신고 (문서 50 §9) — **2026-12-02 사용자 확정**
- [x] 주력 설계 문서 51 · 52 · 53 · 54 작성 (2026-12-01)

**문서 51~54 에서 먼저 정할 것 (각 문서 끝에 전체 목록 · 추천 답)**
- [x] 2026-12-02 답 받음 — 52-Q2 건물 기본 + 방 예외(방마다 다른 경우 간혹) · 52-Q12 7년 보관(잠정, 세무사 확인 때 기간 확정) · 52-Q14 빈 ledger 자리 지움 · 51-Q1 우리 회사부터 자동 보내기 도입 · 51-Q4 「AI가 답함」 표시 안 함 · 53-Q3 최소 숙박 기본 Foldy · 54-Q4 새 회사는 체크인 뒤 번호 · 52-Q8 · Q9 집주인 보기는 지금 추천대로(바뀔 수 있음) · Q8 앱 id 회사 이름 뺌
- [x] 2026-12-02 추가 확정: 단계 순서 4차 안 · 52-Q5 우리 회사도 숙박일 분배(정산서 설계 때 엑셀과 대조, 다르면 계약 설정만 바꿈) · Q9 일본 서버 · 리포트 3단계 화면(55 §2-6)
- [x] 2026-12-11 답 받음 — 51-Q2 · Q3 · Q6 · Q9 추천대로 확정, 문서 50 Q12 닫음(직접 만들고 외부는 생기면 연동) · AI 상품 설계 질문 19개 결정(문서 51 §12)
- [?] AI 알림 넘기는 시간(5 · 15분 vs 문서 24 의 30분) · AI 알림을 Slack 에도 보낼지(문서 24 §6, 사용자 고민 중) — 51 §12-5 (51-Q8 은 24a 순서로 닫음)
- [?] 52-Q1 집주인 사용자는 멤버 역할 말고 따로 표(`client_users`) · 52-Q2 건물 기본 + 방 예외 · 52-Q5 매출이 속한 달(숙박일 분배 추천, 지금 엑셀과 대조) · **52-Q12 계약 끝난 뒤 정산서 · 비용 기록 7년 보존 — 바로 지우기 원칙의 예외라 사용자 허락 필요** · 52-Q14 빈 `/admin/ops/ledger` 자리 지우기
- [?] 53-Q1 A+ 먼저(= Q5) · 53-Q2 PriceLabs 비용은 회사 부담으로 시작 · 정산서로 넘길 수 있게 · 53-Q3 최소 숙박 주인 기본 Foldy · 53-Q5 덮어쓰기 승인 기준값 · 53-Q10 권한 `pricing.manage` · `pricing.approve` 따로
- [?] 54-Q4 새 회사 출입 번호는 체크인 끝난 뒤에만(우리 회사는 지금처럼) · 54-Q5 집주인은 명부 숫자만(변호사 확인) · 54-Q3 번호 저장 Vault · 54-Q1 체크인만 파는 플랜 · 54-Q10 · Q11 얼굴 자동 비교 안 함 · AI 는 번호 안 보냄

---

## 4. 단계별 진행표

### 0단계 — 바닥 (대) · 다른 모든 단계의 바닥

설계 문서: `docs/engineering/17-multi-tenant-foundation.md`(부록 `17-appendix/17a~c`). 구현 순서 · 마이그레이션 번호 · 묶음별 시험 관문은 문서 17 §4 · §5 가 기준이다.
순서: 0-A → 0-E → 0-B → 0-F → **0-G** → 0-C ∥ 0-D (2026-12-01 0-G 추가). 2026-12-07: 0-B 는 서버만 먼저 커밋, 0-B 화면은 0-F · 0-G 뒤.

**0-설계**
- [x] 0-C · 0-D 설계 에이전트 2개(Opus) 병렬 — 2026-11-30
- [x] 0-A · 0-B · 0-E 설계(Opus 에이전트, 리드 검토) — 2026-11-30
- [x] 설계 문서 17 작성(세 설계 통합 · 충돌 6개 정리 · 0-F 추가) + INDEX 연결 — 2026-11-30
- [x] 2026-12-01 조사 반영 — 문서 17 §9(웹훅 서명 없음 · 크레딧 헤더 · 연결 목록 확인 주기 · `expiresIn`) · 0-G 묶음 추가
- [x] 0-G 상세 설계(Opus) — 문서 17 §9-3 개요를 표 · 순서 · 위험으로 — **`docs/engineering/17-appendix/17e-0G.md` 컨펌(2026-12-08, 결정 G-D1~D7 · 조각 G0~G5)**
- [ ] 설계 컨펌 — 문서 17 §7 질문 답
- [x] 0-G G0 — 운영 DB 확인(2026-12-08, 17e §10)
- [x] 0-G G1 회사 권한 · 세션 — 구현(작업 트리 `pms-0g1` · 마이그레이션 `202612080401` · 운영자 이전 SQL ① · ②) · 독립 검사 3번(코드 리뷰 · RLS · 로컬 DB 실제 역할) 통과 2026-12-09 · 전체 test 7297 통과 · lint 0 오류 · build 성공. 결정 G-D1 고침 · G-D8 · D1 · D2. **커밋 `814e4998` · main 푸시 · Vercel 성공 · 운영 적용 끝 2026-12-09**(17e §10 순서: 0401 → SQL ① 개인 부여 287줄 → 배포 · Haru 확인 → SQL ② 운영자 7명 끔 · 활동 로그 7줄, 남은 운영자 1명 — 사용자 대시보드)
- [x] 0-G G2 DB 차단 — **운영 반영 끝 2026-12-09**(코드 `e112f114` main 푸시 · Vercel 성공 · 운영 마이그레이션 `202612090101` ~ `0108` 대시보드 적용 · 읽기 전용 확인 「after」): `has_capability` G-D1(운영자 + 활성 멤버 → 모든 키, 멤버 아닌 회사 없음) · `platform_bypass` false · 도우미 4 · 트리거 4 · `read_profile` · `selected_organization_ids` · 정책 110개 운영자 갈래 삭제(R-G2 쓰기 경로 확인 — 모두 service role). DB ↔ TS 256칸 0 어긋남. 독립 검사 고침 `0108`(read_profile 본인만 · 개인 지정 읽기 `permission.manage` · 회사 UPDATE 운영자 갈래 삭제). 운영자 회사 간 통과 제거 — KEEP(organizations SELECT 등) · REPLACE 8개는 G3 에서. 운영 확인: 운영자 갈래 정책 14개 · 목록 밖 0 · `platform_bypass` 기본 false · true 0줄 · 허용 밖 함수 0 · `read_profile` 본인만 · 적용 뒤 앱 오류 없음
- [x] 0-G G3 비상 접근 DB · 운영용 함수 — **운영 반영 끝 2026-12-09**(코드 `99e3ce09` main 푸시 · Vercel 성공(foldy · foldy-checkin) · 운영 마이그레이션 `202612100101` ~ `0107` 사용자 대시보드 적용 · 읽기 전용 확인 모두 기대값 · 적용 뒤 앱 오류 없음): `platform_access_grants` · 함수 9 · SELECT 갈래 81(`0102` 28 = BREAKGLASS 26표 26 + storage · realtime, `0103` 53 = REMOVE 41표 — public 79 · 표 67, 비밀 칸 3표 제외 17e §4-5) · REPLACE 8(정책 삭제 5 · 회사 권한으로 다시 3 · `ops_*` 4) · 남은 운영자 갈래 KEEP 6 · 확인 `scripts/dev/0g-g3-apply-check.sql` after · 로컬 §12 시험 36단계(+ 전무 승인 · 닫기 거절 3단계) 통과. pms-plan 고침 Q7(`0107` beds24 · 가격 표 권한 회수) · Q8(승인자 owner 만) · Q9(DB 한국어 없음 · `metadata.actor_kind`) · Q10(initplan 갈래) · Q11(문서) 반영. 독립 검사 2차 R2(비밀 칸 3표 갈래 제외) · R3(요청 24시간 5번 `PA429` · 화면 기록 입력 확인 · 10분 중복 막기) · R4(지원 묶음 = owner 기본 − 민감 키 + 비밀 경로 차단, 17e §6-2) · R5(grant 표 TRIGGER · REFERENCES 회수) 반영 · 확인 21줄 after · 로컬 시험 48단계. **G5 후보(R6)**: KEEP `beds24_sync_locks` 「platform admins can manage sync locks」(ALL — grant 없이 어느 회사 잠금이든 바꿈/지움)를 service role 로 옮기고 정책 삭제. TS 쪽(지원 보기 · 쓰기 가드)은 같은 브랜치 별도 에이전트. 남은 것: 독립 검사 · pms-plan 판정 · 운영 적용(허락 뒤)
- [x] 0-G G4 Foldy 안내 — **운영 반영 끝 2026-12-10 · 코드 `4f24df65`**(Vercel foldy · foldy-checkin 성공 · 대시보드 적용 · 읽기 전용 확인 기대값)
- [x] 0-G (0-J 2차 뒤) G5 화면(시안 먼저) — **운영 반영 끝 2026-12-14 · 코드 `40fa0204`**. 순서 고침 2026-12-09(사용자: 역할을 바꾼 뒤 콘솔 화면)
  - G5 후속 **운영 반영 끝 2026-12-17 · 코드 `11ebddc4`**: 답 없는 지원 접근 요청 24시간 자동 닫기 · 삭제된 회사 기록(`202701150101`, 역할 시험 `0g-g5b-role-sim.sql` 75/75).
  - G4 **구현 2026-12-09 · 운영 반영 끝 2026-12-10 · 코드 `4f24df65`**: `platform_notices`(`202612110101` · 언어 세 칸씩) · `/admin` · `/mobile` 홈 맨 위 읽기 전용 띠(닫기 = 브라우저 저장) · 버그 신고 안내 한 줄 · `/ops` 쓰기 액션 3개 · 「모든 회사」 공지 갈래는 이미 없음 · 확인 `scripts/dev/0g-g4-apply-check.sql`(정확 비교) · `0g-g4-role-sim.sql` 31단계 · 1차 검사 반영(칸 단위 UPDATE · updated_* · 빈 글 규칙 · 닫기 키 + updated_at).

**0-A 작은 버그 · 설정** (소~중 · Sonnet)
> 2026-12-02 나눔(구현 세션 foldy-f7 제안, 기획 · 검토 세션 승인): **0-A-1** = 최소 숙박 버그 · 크론 주소 남은 확인 · AI 지시문 조직 데이터(`ai_business_description`) · `organization_settings` 표 + AI 한도 · 번역 장부 조직별 · 채용 `recruit_ingest_enabled` · 전역 스위치 3개 → 조직 설정(env 는 비상 정지, 둘 다 켜져야 동작). **0-A-2** = Slack 웹훅 → `organization_secret_refs` + Vault + 「Slack 주소 넣기」 화면(시안 · 3폭 검사 필요). 마이그레이션 번호는 202612020007~.
- [x] 객실 마스터 다시 받기가 최소 숙박을 잘못 덮어쓰는 버그 — 실패 테스트 먼저 (엔지니어링 01) — 이미 main(de57ada1)
- [x] GitHub 워크플로의 크론 주소 `stay-ops-two.vercel.app` 고정 → 설정값으로 (메모리 `domain-migration-pending` 목록과 맞춤) — 이미 main(크론 변수 · Vault)
- [x] 한 조직용 env → 조직별 설정: `RECRUIT_ORGANIZATION_ID` · `GUEST_AI_MONTHLY_CAP_USD` · 번역/AI 사용량 장부 — 0-A-1 검토 통과 2026-12-02(Slack 웹훅은 0-A-2)
- [x] 0-A-2 Slack 웹훅 → `organization_secret_refs` + Vault + 「Slack 주소 넣기」 화면 — 커밋 `94bb8a3b` · 화면 `900637e3` · OAuth 고침 `2d32237a` main 푸시, 운영 0009~0011 적용, **2026-12-05 운영 연결 · 채널 고르기 · 시험 메시지 확인**
- [x] (12-01) 전역 env 스위치 → 조직 설정: `GUEST_MESSAGES_SEND_ENABLED` · `CHECKIN_KIOSK_REQUIRE_MRZ` · `BEDS24_WEBHOOK_CAPTURE_MESSAGES` (env 는 플랫폼 비상 정지로만 남김)
- [x] (12-01) AI 프롬프트의 「Tokyo 소규모 숙소」 → 조직 데이터(`ai-assist-server.ts:532` · `reply-candidates-server.ts:370 · 381`)
- [x] 검사 · 커밋 · 푸시 · 운영 마이그레이션 — 0-A-1 검사 통과(2026-12-02, 문서 · DB/RLS · 코드 3개 → 고침 → 재확인) · main `98c569f0` 푸시 · 배포 · **운영 0007 · 0008 적용 확인(2026-12-02)**: 회사 2곳 모두 설정 줄 · 백필 값 맞음, 표 authenticated 권한 0 · RLS 켜짐, 새 함수 4개 있음 · authenticated/anon 실행 불가. 운영 env: 보내기 = 값 있음(가려짐) · 원문 기록 = 없음(꺼짐) · MRZ = 없음(필수) → 회사 칸과 합쳐도 지금 동작 그대로. 남은 것: 로컬 DB 두 회사 실제 역할 시험(docker 없음 — 다음 DB 작업 때)

**0-E 나라 칸** (소~중 · Opus — 마이그레이션 · 잠금 트리거, 가드 테스트는 Sonnet 가능)
> 2026-12-07 설계 고침(사용자 — 「추후 다른 나라도 출시」): DB 기본값 없음 · 나라 프리셋 표 + 「출시됨」 스위치 · 바꾸기 잠금. 기준 부록 17a 「0-E」. 작업 트리 `pms-0e`.
- [x] 설계 고침 — 부록 17a 「0-E」 · 문서 17 §1 · §2-4 · §4 · §5 · §7-Q9 (2026-12-07)
- [x] `organizations` 에 `timezone` · `currency_code` · `country_code` · `default_locale` (not null, **DB 기본값 없음** — 기존 2곳만 Asia/Tokyo · JPY · JP · ko 로 채운 뒤 default 지움) + 시간대 검사 트리거 + **바꾸기 잠금 트리거**(시간대 · 통화 · 나라는 플랫폼 운영자만) — `202612070001_org_locale_columns.sql`
- [x] 나라 프리셋 `src/config/country-presets.ts`(나라 → 시간대 목록 · 통화 · 기본 언어 · `launched`) — 지금 JP 만 출시. 회사를 만드는 서버 코드 · 시드 · 테스트 픽스처가 프리셋으로 네 칸을 채움
- [x] `src/lib/org-locale.ts`(`getOrgLocale`, 도쿄 기본값으로 떨어지지 않음) · `src/lib/zoned-date.ts`(새 코드용 날짜 · 돈 도우미) · 가드 `no-new-tokyo-literal.test.ts`(지금 파일 얼림). 기존 도쿄 코드는 그대로
- [x] 구현(2026-12-07, 작업 트리 `pms-0e`) — 마이그레이션 · 타입 · 프리셋 · `org-locale` · `zoned-date` · 회사 insert 2곳(`admin/settings/actions.ts` · `scripts/dev/seed-review-demo.js`) · 가드 · 테스트 5개 · 04 · 05 문서. 로컬 DB 는 PGlite 로 실제 역할 시험(대표 시간대 변경 거부 확인), Supabase 로컬 스택 없음
- [x] 독립 검사(코드 리뷰 · 도쿄 시간 · 마이그레이션 영향 · RLS — 치명 · 높음 없음, 고침 9개 반영 2026-12-07)
- [x] 커밋 · 푸시 · 운영 마이그레이션 — `25886df0` · `64bcf7de` main 푸시 · 배포, `202612070001_org_locale_columns` 운영 적용(2026-12-07, Haru · Foldy Demo 네 칸 확인)

**나라 확장 — 새 나라 출시 때(0-E 범위 밖, 부록 17a 「새 나라 출시 때 할 일」)**
- [ ] 회사 만들기 폼에 나라 고르기 + 전용 오류 키(ko · ja · en) — 지금은 나라를 안 받고 출시 나라가 하나일 때만 그 나라로 채우며, 나라 · 시간대 오류는 모두 `invalid_organization` 으로 보인다. 두 번째 나라 출시 때 같이(안 하면 `country_required` 로 회사 만들기가 막힘)
- [ ] 화면 언어 추가(`app_language` · i18n 사전 — 지금 ko · ja · en)
- [ ] 급여 세금 · 신고 나라별 규칙(원천세 갑/을/병은 일본 — 일본 회사 계산 방식은 그대로)
- [ ] 숙박자 명부 · 여권 확인 나라별 필수 항목 · 보관 기간
- [ ] 도쿄 도우미 → 회사 시간대(그 나라 회사가 쓰는 화면부터), 결제 · 청구 통화(8단계), 법무 · 약관
- [ ] 위가 끝난 나라만 프리셋 `launched: true`

**0-B 조직 고르기** (중 · Opus — 로그인 · 권한)
- [x] `src/lib/session.ts` 가 `profiles.last_used_organization_id` 를 읽어 마지막 조직으로 들어가게(지금은 가장 오래된 멤버십 고정) — 2026-12-07 `resolveActiveMembership`(세션 · 온보딩 함께) · 공용 액션 `switchOrganization` · 저장 키 `org-storage.ts`, 마이그레이션 없음, 커밋 `f3e4eef4` main 푸시(부록 17a 「0-B」 상태 줄) · 같은 날 사용자 결정 2개 반영: 정지 · 보관 회사는 ②에서도 건너뜀, 초대 코드로 다른 회사 가입 = 바꾸기(감사 + `finishOrgSwitch`)
- [x] 조직 바꾸기 UI — 2026-12-07 시안(N6fEat82…) 컨펌 뒤 구현(작업 트리 `pms-0b` · 커밋 `4907939e` main 푸시): PC 아바타 내 메뉴 팝오버(`admin-account-menu.tsx`) · 모바일 서랍 줄 + 공용 BottomSheet(`mobile-menu-panel.tsx`) · 공용 회사 줄 `org-switch-list.tsx` · 목록은 서버 `listSwitchableOrganizations` → `session.switchableOrganizations`(2곳 이상만), 문구 `dictionary.orgSwitch`. 화면 실제 캡처(폰 · 폴드 · 태블릿 · ko/ja/en)는 아직. 원래 메모: **2026-12-07 사용자 결정으로 작게: 소속 active 회사 2곳 이상일 때만 프로필 메뉴 안 「다른 회사로 이동」 한 줄**(사이드바 큰 칸 · 모바일 메뉴 회사 줄 시안은 쓰지 않음), ko · ja · en, 폰 · 폴드 · 태블릿 — 작은 시안 먼저 · **0-F · 0-G 뒤로 미룸**. 회사 안 그룹은 안 만듦(필요하면 직원별 담당 숙소), 서버 액션 · 화면 마무리 `finishOrgSwitch()`(저장 정리 · `purgeNavCaches` · 전체 이동) 준비됨
- [ ] `middleware.ts` · `admin-session.ts` 영향 확인, 바꾼 뒤 캐시 · 실시간 구독이 이전 조직 데이터를 보이지 않는지 — 서버 쪽 확인(두 파일 안 바꿈 · 온보딩이 같은 결정 함수), 화면 쪽(SW · 실시간 · 다른 탭)은 UI 와 함께
- [ ] 검사(RLS 감사 · 모바일 셸) · 커밋 · 푸시

**0-F 조직 분리 점검** (중~대 · Opus)
- [ ] 소속된 모든 조직이 RLS 로 열려 있어 조직 조건이 빠진 쿼리가 데이터를 섞는 문제 — `OrganizationId` 타입 · `orgScoped()` · ESLint 규칙 · 가드 테스트(허용 목록은 줄기만)
  - [x] 1단계 목록(읽기만) — 구현(작업 트리 `pms-0b` 브랜치 `pms-0f` · 커밋 `6ad79b82` main 푸시, 2026-12-07): 조직 소유 표 136개(`checkin` 손 목록 2 포함) · 자식 표 7개 생성(`scripts/dev/org-owned-tables.ts` → `src/lib/org-scope/owned-tables.generated.ts`) · TS 컴파일러 API 검사기(`analyze-org-scope.ts`) · 목록 문서 17d(`scripts/dev/org-scope-inventory.ts`) — 체인 1,572 · 조건 있음 1,262 · 조건 없음 310(고침 102 · 고침(확인 필요) 44 · 부모로 확인 82 · 연결 단위 57 · 사람 단위 9 · 플랫폼 16) — 독립 리뷰 뒤 엄격하게(`.in/.or` 약한 조건 · 리터럴만 insert · 면제 주석 고정)
  - [x] 2단계 장치(호출부 동작 변화 없음) — 구현(커밋 `6ad79b82` main 푸시, 2026-12-07): `OrganizationId` 브랜드 · `sessionOrganizationId` · `trustOrganizationId`(`organization-id.ts`) · `orgScoped()`(`org-scoped.ts`) · `forEachOrganization()`(`for-each-organization.ts`) · 허용 목록 `allowlist.ts`(천장 310, 줄기만 · 면제 주석 고정 0 · `.from(변수)` 16) · `orgScoped` upsert 는 onConflict 에 organization_id 필수 · update 로 조직 못 옮김 · 가드 테스트 `org-scoped-queries.test.ts` · ESLint 경고 `foldy/org-scoped-service-query`(`eslint-rules/org-scope.mjs`)
  - [x] 3단계 「고침」 146줄 영역별로 고치기 — 끝(2026-12-07 · 커밋 99cde9e2): 고침 0 · 남은 조건 없음 170(연결 단위 58 · 부모로 확인 79 · 플랫폼 18 · 사람 단위 15) · 천장 310 → 170 · 초대 코드는 세션 조직에만 · 공지 읽음 조회 조직 필수 · 버그 알림 조직 넘김
  - [x] 4단계 ESLint 경고 → 오류 · 두 회사 시험 · 합류 막이 해제 — 합류 막이 해제 끝(커밋 `84856f6b` main 푸시, 2026-12-07)
  - [x] 두 회사 시험(로컬 · 6항목 목록 · 상세 · 저장 · 실시간 · 초대 합류 · 복합 외래키 모두 통과, 2026-12-07) — 시험 중 찾은 것: 합류 막이 해제 때 같이 빠졌던 초대 코드 시도 제한(`takeInviteAttempt`)을 `joinWithInviteCode` · `submitOnboardingProfile` 에 되살림(사용자당 10번, 11번째부터 `invite_rate_limited`) · 가드 테스트 `invite-join-org-switch.test.ts`(커밋 `84856f6b` main 푸시)
    - [x] ESLint 오류로(브랜치 `pms-0f4` · 커밋 `84856f6b` main 푸시, 2026-12-07): 규칙이 가드와 같은 검사기 · 허용 목록을 jiti 로 읽음 — lint 이 규칙 0건, 옛 경고 104 = 허용 목록 85 + 얕은 규칙만 못 본 19, 진짜 빈틈 0 · 허용 목록이 영구 원본(면제 주석으로 안 옮김, 문서 17 §3-6) · 규칙 테스트 `org-scope-eslint-rule.test.ts` · 리뷰 뒤: 조건부 `.eq` = 약한 조건 → 21줄 허용 목록(연결 단위 15 · 플랫폼 6) · 천장 190 · 경로 realpath · 규칙 테스트 고정 목록
    - [x] upsert 충돌 키(브랜치 `pms-0f4` · 커밋 `84856f6b` main 푸시 · 마이그레이션 `202612070201_org_conflict_keys` 로컬만 — **운영 적용은 따로 허락, 마이그레이션 → 앱 순서**): Beds24 건물 번호 키 2표 = (회사, 번호) 유니크 + onConflict 바꿈 · 부모 uuid 키 8표 = 복합 외래키 · 예약 백필 커서는 이미 복합 외래키 · 가드 `org-upsert-conflict-keys.test.ts`(문서 17 §3)
    - [x] 실시간 구독 회사 거르기(커밋 `84856f6b` main 푸시): 조직 소유 표는 모두 회사 필터 · 회사 토픽, 알림은 받는 사람 필터 + 브라우저 회사 거르기(`LiveSource.organizationId`) · 조직 칸 없는 할 일 참여자 · 업데이트는 나 · 할 일로 · 가드 `live-sources.test.ts`
    - 감사 뒤(2026-12-07): 전역 가격 작업 워커 3줄(`hasPendingPriceJobs` · `breakOrphanedWorkerLock` · `recoverStuckJobs`) 판정 연결 단위 → 플랫폼, `isBlockedCrossOrgJoin` 2줄 삭제 → 남은 188줄(연결 단위 69 · 부모로 확인 79 · 플랫폼 26 · 사람 단위 14) · 천장 188
- [x] (12-07 감사) Beds24 env 토큰 가격 웹훅(예전 경로)은 회사 없이 모든 회사의 방에서 `external_room_id` 를 찾는다 — env 경로는 플랫폼 기본 회사로 고정(`price-webhook.ts` 방 찾기, 급하지 않음 · 데이터 새지 않음) — **끝(브랜치 `pms-0f4` · 커밋 `84856f6b` main 푸시, 2026-12-07)**: 회사 id 없는 배달은 `getPlatformHomeOrganizationId()` 회사 방에서만 찾고, 기본 회사를 모르면 전체에서 찾지 않고 건너뜀(`home_unresolved`) · 허용 목록 1줄 삭제 · 천장 188 → 187. 옛 주소 자체는 사용자가 Beds24 웹훅 주소를 연결 주소로 바꾼 뒤 **0-C 마지막 정리**에서 이 대체와 함께 지운다
- [ ] (12-07 Beds24 감사 · 낮음) 가격 웹훅 잠금 이름(`price-webhook-run:` · `price-webhook-trailing:<숙소번호>`, `price-webhook.ts:57-58 · :355`)에 회사가 없다 — 두 회사가 같은 숙소 번호를 쓰면 서로 미루거나 건너뜀(데이터 유출 아님, 예전부터 있음) → 0-C 마지막 정리 때 잠금 이름에 회사 id 넣기
- [x] (12-07 감사 · 제품 결정) 번역 월 한도 — 회사 한도 합이 플랫폼 키 한도(45만 자)를 넘을 수 있어 한 회사가 많이 쓰면 모두 멈춤 · 회사 칸이 비면 회사 몫을 안 봄 → 회사 한도를 늘 적용(요금제 값) · 플랫폼 한도는 바닥선 + 경고 · 회사별 키 여부 결정 — **끝(브랜치 `pms-0f4` · 커밋 `84856f6b` main 푸시, 2026-12-07)**: 회사 합을 늘 읽어 회사 한도 먼저(칸 비면 `DEFAULT_ORG_TRANSLATION_MONTHLY_CHARS`), 공용 45만 자는 바닥선, 막힌 결과에 `limit`(organization · platform) · `createTranslationBudget` 은 회사 id 필수. 남음: 바닥선 **경고는 알림 일괄 구현 때**(TODO) · 회사별 DeepL 키 여부 결정
- [x] 위험 큰 표(예약 · 손님 · 급여 등)에 선택 조직 기준 RLS 덧대기(문서 17 §3 안 C) — **끝(브랜치 `pms-0f4` · 커밋 `1186f8ba` main 푸시 · `202612080201` · `202612080202` 운영 적용 끝(2026-12-08))**: 도우미 `selected_organization_ids()`(머리말 `x-foldy-org`, 소속이면 그 회사 하나 · 없으면 소속 전부 · 그 밖은 빈 배열) + 1차 15표 RESTRICTIVE 정책 · 서버 사용자 클라이언트 `getSessionSupabaseClient(session)` 23개 파일 · 급여/계좌/checkin 은 사용자 권한이 없어 뺌 · 가드 `selected-org-rls.test.ts`. 남음: 2차 표 · 「머리말 없으면 거부」(L4, 별도 결정) · 운영 적용(허락)
- [ ] (12-09 0-G G1 로컬 시험 · 낮음) `staff_suggestions` · `tasks`(와 자식 표)에 선택 조직 restrictive 정책(안 C)이 없다 — 두 회사 소속자가 회사 A 를 골라도 B 의 제안 · 할 일이 보임(자기 회사 데이터라 회사 간 누출은 아님 · 기존 참여자 정책도 같음). 0-F 마무리에서 덧대기
- [x] (12-01) 저장소 경로 정책도 조직 기준인지 — 공개 버킷 `announcement-images` · `getPublicUrl` 남은 곳 목록(문서 50 §2-2 8번) — **끝 · 운영 반영(1186f8ba, 2026-12-08)**: `announcement-images` 비공개(`202612080301` 운영 적용 · 예전 공개 주소 400 확인, 운영 공지 사진 0장이라 옮길 것 없음 · 고른 회사 RLS `0201` · `0202` 운영 적용 — 정책 15 · 함수 3) + 라우트 `/api/announcement-images`(세션 회사만) · `getPublicUrl` 5곳 → `storagePublicObjectUrl()`(같은 문자열) · `/api/request-images` 세션 회사만으로 좁힘. 남음: 회사별 저장 용량 한도 · 측정
- [x] 0-F 끝날 때까지 다른 조직 소속자의 합류 막기 — 2026-12-07 임시 막이를 넣었다가 0-F 4단계 마무리로 **해제**(커밋 `84856f6b` main 푸시): `isBlockedCrossOrgJoin` · `other_org_membership` · `ALLOW_CROSS_ORG_JOIN` 모두 제거, 초대 코드 합류는 다시 0-B 방식(회사 A 소속이 B 초대 코드로 가입 · 회사 바꾸기)

**0-G 플랫폼 운영자 분리** (중~대 · Opus — 2026-12-01 새로)
- [ ] 설계 — 「Foldy 운영자」와 회사 역할 분리, 개인 데이터(여권 · 재류카드 · 급여 · 손님 메시지) 기본 차단, 동의 · 시간 제한 · 감사 기록이 있는 비상 접근
- [ ] `is_platform_admin()` 통과 정책 목록(마이그레이션 72개 · 239곳) 분류 — 운영에 꼭 필요한 것만 남김
- [ ] `has_capability` 의 플랫폼 관리자 기본 통과 제거(`202610280002_security_hardening.sql:16`)
- [ ] 회사 사용자 화면에서 플랫폼 권한 주기 막기(`src/actions/users.ts:445`), 가짜 조직 id `"platform"` 정리(`src/lib/session.ts:198`)
- [ ] 개발자 전용 직원 서류 보기 · 모든 회사 공지(`announcements/actions.ts:69`) 정리
- [ ] 감사 로그 표(누가 · 언제 · 어느 조직 · 무엇을) — 1단계 감사 로그의 바닥 · **2026-12-07 활동 로그 1단계 바닥 구현(작업 트리 `activity-log` · 마이그레이션 `202612070101` · 3단계 `202612070501` · main 배포 · 운영 적용 끝 2026-12-07)** — `audit_logs` 확장 · `activity_log.view` · 고칠 수 없음 · 보관 7/2/1년, 문서 57. 2단계 화면 · 3단계 기능별 기록 구현(커밋 `74c656b4` · `4ad9bd77` main 푸시). 남은 것: 운영 적용 · 플랫폼 운영자 비상 접근 기록(0-G)
- [ ] 검사(RLS 감사 · 마이그레이션 영향) · 우리 조직 운영 영향 확인 · 커밋 · 푸시 · 운영 마이그레이션

**0-C 조직별 Beds24 연결** (대 · Opus, 동시 실행 · 잠금은 Fable 검토)
- [x] 연결 테이블(조직 × 공급자, 토큰 저장(K1) · 범위 · 상태 · 웹훅 비밀값), 초대 코드 방식 + 파트너 토큰 방식 둘 다(D4) — 표 0009 · 0012(`94bb8a3b`, 운영 적용), 초대 코드 방식 끝. 파트너 토큰 방식은 아래 줄에서
- [x] 공급자 어댑터 인터페이스 — Beds24 가 첫 구현, 연결 · 동기화 · 쓰기를 뒤로 모음 — `src/lib/integrations/adapter.ts`(0-C-1), Beds24 connect · refresh 구현. 동기화는 연결 범위(`withBeds24Credential`)로 감쌈
- [x] `beds24_sync_state`(전역 한 줄) · `beds24_sync_locks` · 크레딧 장부(`credential_key='main'`)를 연결별로 — 크레딧 헤더 이름 두 가지 다 읽기(문서 17 §9-1) — **0-C-2b-1 구현 2026-12-03(커밋 `d4c27eb7` main 푸시 · 운영 `202612030301` 적용, 2026-12-05 확인)**: 연결 범위(`withBeds24Credential`) 안에서는 커서 `beds24_integration_sync_state` · 잠금 · 쿨다운 · 계정 크레딧 `<이름>:<연결 id>` · 장부 `integration:<id>`. env 경로는 그대로(`'main'` 은퇴는 0-C-2b-2). 문서 17b 「0-C-2b-1 구현」
- [x] 웹훅 조직 판별(K2) — 주소 id + **연결별 비밀 헤더**(Beds24 에 서명 없음), `BEDS24_DEFAULT_ORGANIZATION_ID` 떨어뜨리기 제거 — **0-C-2a 구현 2026-12-03(커밋 `7c1ef967` main 푸시 · 운영 반영. 운영 Vercel 의 `BEDS24_DEFAULT_ORGANIZATION_ID` 는 2026-12-05 지움)**: `/api/beds24/webhook/[integrationId]` + 헤더 `x-beds24-webhook-secret`(실패 모두 같은 401; 2026-12-08 부터 `?secret=` 도 받음(다른 PMS 용, `a578782d`). Beds24 는 URL + カスタムヘッダー `x-beds24-webhook-secret: <값>` 한 줄 — 앞선 헤더 실패는 콜론 빠짐), 옛 주소는 `PLATFORM_HOME_ORGANIZATION_ID` 전용(비면 503). 남은 `BEDS24_DEFAULT_ORGANIZATION_ID`(손님 메시지 맞추기 · dev 스크립트)와 다른 회사 연결의 확인 · 가격은 0-C-2b. 문서 17b 「0-C-2a 구현」
  - 2026-12-03 손님 메시지 갈래는 먼저 끝: 웹훅 받기 · 보정 조회가 매핑 한 회사일 때만 넣고 기본 회사로 떨어지지 않음(`org-resolve.ts` · `webhook-ingest.ts` · `reconcile.ts`, 엄격 읽기 `readMappedOrganizationIds({strict})`). 과거 가져오기도 엄격 읽기(`backfill.ts`). 남은 곳: 예약 처리 갈래(`pickWebhookOrganizationId` 기본값) · 연결별 주소 id · 비밀 헤더 · 출입 코드 가림이 코드에 박힌 건물 목록(`buildingBaseFor`) 기준 — 지금은 목록에 없는 건물이면 숫자를 모두 가림, 회사 DB(`property_operation_infos`) 기준으로 바꾸기. · 여러 회사가 Beds24 계정 하나를 같이 쓸 때 401 → 토큰 갱신이 서로 토큰을 밀어낼 수 있는지 Beds24 문서로 확인(추측, 폭주는 아님 — 한 번만 다시 보내고 5분 미룸).
- [ ] 토큰 갱신은 응답 `expiresIn` 을 읽음(고정값 금지), 30일 안 쓰면 만료되는 refresh 대비 상태 표시
- [ ] 파트너 토큰 방식: 연결 고객 목록 30분 확인 + 「지금 확인」, 403 = 연결 끊김
- [x] 설정 「연결」 화면 1차(0-C-3) — 커밋 `900637e3` main 푸시 · 운영 반영(2026-12-05), 문서 56
- [ ] 설정 「연결」 화면 2차 — 숙소 짝짓기 · 50박 · 가져오기 · ~~웹훅 단계~~ · 사용량(문서 56, 2026-12-07 진행표에 줄 추가)
  - [x] 웹훅 설정 단계 「실시간 받기」 — 2026-12-07 구현(작업 트리 `beds24-webhook-ui` · 커밋 `c8a2d272` main 푸시 · 마이그레이션 `202612070401` 운영 적용 끝(2026-12-07)), 문서 56 §5-2 · 17b
- [x] 크론(정합 6시간 · 매일 · 가격 15분)이 연결마다 돌게, 크레딧 한도는 계정별 — **0-C-2b-1(커밋 `d4c27eb7`) · 0-C-2b-2(커밋 `989b3d60`, 남은 진입점 모두 연결 범위) — 운영 반영 끝**: 예약 정합 `/api/beds24/reconcile` · 손님 메시지 보정 · 손님 메시지 보내기는 연결마다(하나 실패해도 다음은 돈다). 남은 것: 매일 · 가격 15분 · 리뷰 · tick(0-C-2b-2)
- [x] env 토큰 → 우리 조직 연결 한 줄로 옮기기(이전 기간엔 env 를 예비로), 확인 뒤 env 제거는 따로 허락 — **운영 adopt-env 실행 끝 · 기본 회사 연결 줄 생김(2026-12-05 확인). env 토큰 지우기는 아직 — 따로 허락** — 0-C-2b-1(2026-12-03): 앱 쪽 1회 `POST /api/beds24/adopt-env`(CRON_SECRET) + RPC `beds24_adopt_env_state` 준비 — **실행은 0-C-2b-2 배포 뒤**. `BEDS24_DEFAULT_ORGANIZATION_ID` 은 코드에서 은퇴
- [x] 검사(Beds24 안전 감사 · RLS · 마이그레이션 영향) + 로컬 두 조직 시험 · 커밋 · 푸시 · 운영 마이그레이션 · 운영 동기화 정상 확인 — 2026-12-03~05: 운영 마이그레이션 6개 적용 · 배포 · 웹훅 · 크론 · 정합 정상, 동기화 커서 전진 확인(2026-12-05)

**0-D 건물 정보를 데이터로** (대 · Opus)
- [x] (2026-12-07 앞당김, 커밋 `34593bc6` · 운영 적용 · 우리 회사 시드 완료 2026-12-07) 판매 캘린더 규칙 셋(임박 빈방 제외 · 매출 합계 제외 · 큰방)을 `properties` 두 칸 · `rooms.is_large` 로 — 마이그레이션 `202612070002` · 설정 › 판매 캘린더 · 시드는 운영 적용 때. 건물 칸 둘은 `buildings` 가 생기면 옮긴다(17c §2-2)
- [ ] 숙소(건물) 데이터에 표시 이름 ko · ja · en · 정렬 순서 · 지도 · 위치 · 건물 키, 우리 조직 값 백필 — **① 진행 중(2026-12-07, 커밋 `c2bc51c2` main 푸시)**: 마이그레이션 `202612080001_buildings.sql` · 시드 스크립트 `scripts/dev/generate-buildings-seed.ts`(slug 로 회사 찾기 · 출입 번호 없음) · 로더 `src/lib/buildings/catalog.ts` · 동등성 테스트. 로컬 적용 · 시드 2번 · RLS 확인 끝. **운영 마이그레이션 · 시드는 사용자 허락 뒤.** 결정 5+3 · 단계 ①②④(③ 미룸)는 부록 17c 「구현 확정판」
- [ ] `localizeBuildingName()` · `useBuildingName()` · `CALENDAR_BUILDING_ORDER` · `property-locations` · `property-map-links` · `ops-large-rooms` 등이 데이터를 읽게 — **② 구현 끝 · 커밋 `c2bc51c2` main 푸시(2026-12-07)**: 상수 · 사전 건물 이름 · 코드 기본 출입 번호/주소 삭제, 서버는 카탈로그를 기다려 넘기고 클라이언트는 공급자, 보관 건물은 캘린더 · 목록에서 빠짐, 신주쿠 밖이면 지도 숨김, ESLint 가드 `foldy-tenant/no-tenant-building-names`. 부록 17c 「J. ② 기록」 (정규화 모듈 `room-label-normalization` 을 가져다 쓰는 파일 114개 · 그중 테스트 7개, 2026-12-01 작업 트리 b1997dd4 기준 다시 셈 — 부록 17c 의 122개는 그 전 값 · 범위는 K3)
- [ ] 이름 글자로 묶인 표를 숙소 id 로: `reservations.room_label` · `property_operation_infos.canonical_name` · `cleaning_room_settings.room_key` · `linen_items.building_name` · 체크인 `property_key`
- [x] 0-D ④ 설정 › 숙소 정보(`/admin/settings/properties`) — **구현 끝 · 커밋 `c2bc51c2` main 푸시(2026-12-08)**: 건물 만들기 · 고치기 · 끌어서 순서(= 캘린더 순서) · 보관/복원 · Beds24 숙소 붙이기 · 「건물로 만들기」 · 자동 연결(미리 보기 = 실행). 보기는 회사 있는 관리자 모두, 고치기 `property_info.edit`. 부록 17c 「I. ④ 기록」. 독립 검사 · 커밋 `c2bc51c2` main 푸시
- [ ] 체크인 앱 `apps/checkin/src/lib/building-key.ts` · 급여 내보내기 건물 코드 · `automation/data.ts` · ~~`cleaning-console-data.ts`~~(② 끝) — 남은 셋은 회사별 칸(방 코드 접두어 · 급여 요약 코드 · 운영 제외) 결정 뒤, 가드 예외 목록에 묶여 있음
- [ ] (12-01) 신주쿠 지도 · 역 핀(`shinjuku-geo.ts` · `dashboard-building-map.tsx:28`), ~~i18n 예시 「아라키초A 201」~~(② 중립화) · 사노시(`automationMessages.buildings`) · 「STAY ARI Manager」 — 신주쿠 밖 건물이 있으면 지도를 숨기는 건 ②에서 끝
- [ ] 검사(i18n · 마이그레이션 영향 · 화면 3폭 × 3언어) · 커밋 · 푸시 · 운영 마이그레이션

**0-D ⑤ 남은 회사 값 걷어내기 — 일반화 계획 (2026-12-21 조사 · 사용자: 「상품화해야 하는 만큼 확실해야 해」)**

목적: 코드에 남은 우리 회사(고객 1번) 값을 **전부** 회사 데이터 · 설정으로 옮긴다. 기준 질문은 규칙 11: 「다른 회사가 오늘 가입해도 그대로 동작하나?」
기준 시점: origin/main `6c6b3801`(2026-12-21). Fable 조사 에이전트가 읽기만 해서 찾았고, 개수는 grep 기준이다.
조사에서 문서 17 · 17c 는 읽지 않았으므로 묶음 S2 를 시작하기 전에 다시 맞춘다.

*이미 깨끗한 것 (다시 볼 필요 없음)*
- 실행 코드에 Beds24 숙소 번호 · 회사 id · 이메일이 박혀 있지 않다(`scripts/dev` 에만 있음).
- i18n 의 `buildingLabels` 는 없어졌다.
- `platform-home.ts` 는 회사 id 를 환경 변수로 받는다.

*있는 데이터 자리 (새로 만들지 말고 여기에 붙인다)*
- `public.buildings`(`202612080001`): 건물 키 · 이름 ko/ja/en · 순서 · 상태 · 주소 · 지도 · 위도/경도 · `timezone` · `country_code` · `guest_keybox_visible` · `property_client_id`
- `properties.building_id`
- `organizations.timezone` · `currency_code` · `country_code` · `default_locale`(`202612070001`). 읽는 곳은 `src/lib/org-locale.ts`, 돈 표시는 `zoned-date.ts formatMoney`.
- 로더 `src/lib/buildings/catalog.ts` · 설정 화면 `/admin/settings/properties`
- ESLint 가드 `foldy-tenant/no-tenant-building-names`(`eslint.config.mjs:17-34`). 예외 5개: room-label-normalization · i18n · automation/data · automation/messages · attendance-user-payroll-export. `apps/**` 는 검사하지 않는다.

*남은 곳 — 영역별 (크기 S · M · L · XL, ◆ = 사용자 결정 필요)*

| 영역 | 남은 회사 값 (파일:줄) | 옮길 곳 | 크기 |
| --- | --- | --- | --- |
| A 체크인 앱 (가장 큼 — `buildings` 를 하나도 안 읽음) | `apps/checkin/src/lib/building-key.ts:8-18,38-48` 건물 9개 · 이름 맞추기 표. 결과: 다른 회사는 `sync/plan.ts:158` 에서 키가 null 이라 숙박이 안 만들어짐 | `buildings.building_key` 조회 | M |
| | `app/p/[building]/page.tsx:12` · `api/guest/claim/route.ts:47` 고정 키 검사. 주소에 회사가 없어 같은 키를 쓰는 두 회사가 부딪침 ◆1 | 건물별 손님용 링크 id(`/p/<링크 id>`, S3 결정) | M |
| | `lib/kiosk/complete.ts:80` `GUEST_KEYBOX_BUILDINGS` | `buildings.guest_keybox_visible` | S |
| | `lib/sync/plan.ts:76` `EXCLUDED_PROPERTY_KEYS={"sano"}` | 새 건물 칸 `operational_excluded` | S · 마이그레이션 |
| | `lib/kiosk/rooms.ts:16-52` 건물별 방 이름 규칙 | 건물 칸 · 방 데이터 | M |
| | `api/kiosk/complete/route.ts:108-116` 이름 글자로 `property_operation_infos` 조인 | 영역 F 와 같이 id 로 | M |
| | 앱 i18n `{en,ja,ko,zh-Hans}.json:215-223` 건물 이름(사노 포함) · `components/stay-screen.tsx:15`. `buildings` 에 중국어 칸이 없음 ◆6 | 건물 이름 칸 | S |
| | `referenceHelp`(json:29) Airbnb HM · Booking 10자리 안내 | 채널 데이터 기준 중립 문구 | S |
| | 도쿄 시간: `tokyo-date.ts` · `todayTokyo` 약 9파일 · 키오스크 `Mrz.kt:83` · `Lookup.kt:64` · `Parts.kt:90` | 건물/회사 시간대(영역 G) | M · 안드로이드 배포 |
| | 앱 id `com.harutokyo.checkin.kiosk` · `com.harutokyo.foldy`(`src/app/auth/actions.ts:549`) ◆8 | 제품 이름 id | L · 스토어 새 등록 |
| | 기본 계약 문구가 신주쿠구 숙박부 규칙(`contract/build.ts:9`) ◆9 | 회사 설정 · 중립 기본값 | S |
| B 지도 | `shinjuku-geo.ts:7-30` 구 경계 SVG. 쓰는 곳: `building-map.tsx:6` · `map-places-model.ts:6,22` · `properties-model.ts:92-100`(같은 범위 중복) · `dashboard-home.tsx:114` · `dashboard-building-map.tsx` | ◆2 결정대로 | S~L |
| | `building-map.tsx:62-64` 역 2개 좌표 · i18n `stationShinjuku/stationYotsuya`(`i18n.ts:10173,23897,37536`) · `building-map-copy.ts:21-22` | 위와 같이 | S |
| C 자동 알림 | `automation/data.ts:147-157` `LEGACY_BUILDING_ORDER_HINT`(우리 회사에서만 켜짐, data.ts:188 · runner.ts:484) ◆5 | `buildings.sort_order` | S |
| | `data.ts:252-268` `cleaningRoomCode` 접두어 | 새 건물 칸 `room_code_prefix` | M · 마이그레이션 |
| | `messages.ts:45-50` `AUTOMATION_BUILDING_KEY` · i18n `automationMessages.buildings`(`i18n.ts:3466-3467,17317-18,30954-55`, 사노 포함) ◆4 | 건물 이름 칸 | S |
| | `messages.ts:65` Booking.com → 「Booking」 · `:69` 엔화를 en-US 형식으로 · `:151-152` · `jobs.ts:45,72` `DAILY_REPORT_CHANNELS=["airbnb","booking"]` · `reservation-fields.ts:88-89` 번호 모양으로 채널 추측 · `:185-193` 엔화 읽기 | 예약의 채널 값 + `formatMoney` | M |
| | runner 의 `tokyoClock` 8곳 | 영역 G | M |
| D 이름 맞추기 핵심 | `room-label-normalization.ts:44-77` 오쿠보 정규식 · `MATCHER_CANONICAL_NAMES` · `:298-301` 「사노」 운영 제외 · `:314-321` 다카다노바바 `401_2` 별칭. 가져다 쓰는 파일 약 114개. 다른 회사의 「오쿠보 A」가 우리 건물로 잘못 맞춰짐 | 건물 데이터 · 별칭 칸 | L · 마이그레이션 |
| E 급여 내보내기 | `attendance-user-payroll-export.ts:64-77` `CLEANING_EXPORT_RULES`(AA/AB/KK/T2 · Sky). 지금 K 와 KK, T 와 T2 가 다름 ◆3 | 새 건물 칸 `payroll_summary_code` | S · 마이그레이션 |
| | 엔화 표시: `attendance-payroll-workbook.ts`(11) · `payroll-export/payroll-book.ts`(8) · `attendance-user-payroll-export.ts`(10) · `payroll-prep-i18n.ts`(6) | `formatMoney` · 회사 통화 | M |
| F 이름 글자 → id | `property_operation_infos.canonical_name`(`property-operation-info.ts:83,136,153` · `guest-info-server.ts:127,192,207` · `room-links.ts:384,434` · `admin/ops/room-links/actions.ts:109` · 체크인 `kiosk/complete/route.ts:116`) · 리넨 `building_name`(`admin/linen-return/actions.ts:175-277` · `mobile/linen-return/new/actions.ts:121`) · 주문(`actions/orders.ts:150-422`) · `cleaning_room_settings.room_key`(`cleaning-assign/data.ts:1049,1215` · `rooms.ts:223` · `admin/cleaning-assign/actions.ts:867-869`) · `reservations.room_label`(116파일) · `property_name`(77) · `room_key`(22) · 체크인 `property_key` 표 5개(`202611020001:25,42,53,78` · `202611060001:12`) | `building_id` · `room_id` 칸 | L · 마이그레이션 |
| G 시간대 · 통화 | `Asia/Tokyo` 150파일 · `tokyo-date.ts` 를 쓰는 파일 127개 · 엔화 47파일 + i18n 74줄 ◆7 | `organizations` · `buildings` 칸(이미 있음) | XL · 영역별로 쪼갬 |
| H 브랜드 문구 | i18n 「STAY ARI Manager 와 같음」(`i18n.ts:3324,4756,4785,5250` · ko 17178,18590,18619,19081 · ja 30815,32226,32255,32717), 보이는 곳 `admin/ops/ledger/page.tsx:25` · `ops-sales-summary-modal.tsx:948` · 작업 설명 | 중립 문구 | S |
| | `navigation.ts:844` · ops 컴포넌트 | 주석만이라 정리만 | S |

*묶음 (순서 = 의존 순서, 묶음마다 pms-plan ↔ pms-build · 에이전트 흐름 ⓪~④)*

| 묶음 | 내용 | 담당 파일 | 먼저 끝나야 하는 것 | 마이그레이션 |
| --- | --- | --- | --- | --- |
| S1 문구 중립화 | H 전부 · 체크인 `referenceHelp` (자동 알림 「Booking」 표기는 같은 파일을 고치는 S4 로 옮김) | `src/lib/i18n.ts`(해당 키만) · `apps/checkin/src/lib/i18n/*.json`(해당 키만) · `admin/ops/ledger/page.tsx` · `ops-sales-summary-modal.tsx` | 없음 | 없음 |
| S2 건물 칸 더하기 | `buildings` 에 `operational_excluded` · `checkin_enabled` · `room_code_prefix` · `payroll_summary_code` · 알림용 짧은 이름(◆4) · 이름 별칭(D 용) 추가, 우리 회사 값 시드, 설정 › 숙소 정보에 칸 추가, `catalog.ts` 가 읽게 | `supabase/migrations/2027…` · `src/types/database.ts` · `src/lib/buildings/*` · `/admin/settings/properties/*` · `scripts/dev/generate-buildings-seed.ts` | 결정 ◆3 ◆4 ◆5 ◆6 | 있음(새 칸 · null 허용 · 우리 회사 시드) |
| S3 체크인 앱이 건물 데이터를 읽기 | A 의 `building-key` · 열쇠함 · 운영 제외 · 방 이름 규칙 · 앱 i18n 건물 이름 → `buildings` 조회, 손님용 링크 id · 추가 언어 이름(◆6) | `apps/checkin/src/**`(키오스크 kt 제외) | S2 · 결정 ◆1 · ◆6 | 있음(새 칸 4개 · 시드) |
| S4 자동 알림 · 급여 코드 | C 의 순서 · 방 코드 · 건물 이름 · 채널 · 돈 표시, E 의 요약 코드. 끝나면 **ESLint 예외 3개(automation/data · automation/messages · attendance-user-payroll-export) 삭제** | `src/lib/automation/**` · `src/lib/attendance-user-payroll-export.ts` · `eslint.config.mjs` | S2 | 없음 |
| S5 이름 맞추기 예외 | D 의 「사노」 · 오쿠보 · `401_2` → 건물 칸 · 별칭. 끝나면 예외 `room-label-normalization` 삭제 | `src/lib/room-label-normalization.ts` · 테스트 | S2. 혼자 한다(114파일이 쓰는 핵심이라 다른 묶음과 섞지 않음) | 없음(S2 칸 사용) |
| S6 지도 | B 를 ◆2 결정대로 | `src/components/**/building-map*` · `shinjuku-geo.ts` · `map-places-model.ts` · `properties-model.ts` · `dashboard-*map*` | 결정 ◆2 | 없음 |
| S7 시간대 · 통화 (영역별) | G 를 4번에 나눔: ① 자동 알림 → ② 근태 · 급여(**계산은 그대로 두고 날짜 경계 · 표시만**) → ③ 운영 가격 · 판매 → ④ 체크인 앱 + 키오스크 안드로이드 | 영역마다 따로 claim | S4 · 결정 ◆7 | 없음(칸은 있음) |
| S8 이름 글자 → id | F 전부. 단계: ① `building_id` · `room_id` 칸 추가(null 허용) → ② 과거 채우기 → ③ 쓰기는 두 칸 모두 · 읽기는 id 먼저(같이 읽기) → ④ 읽기를 id 로만 → ⑤ 이름 칸은 표시용으로만 | 표마다 따로 | S2 · S3 · S5. **맨 마지막** | 있음(여러 번) |

규칙: 묶음마다 ⓪ 계획 · 시작 컨펌 → ① 구현 에이전트 → ② 독립 검사(i18n · RLS · 도쿄 시간 · 마이그레이션 영향 · 문서 동기화 + 실제로 돌려 보기) → ③ 같은 에이전트가 고치기 → ④ 리드가 test · lint · build, 허락 뒤 커밋.
급여 계산식은 건드리지 않는다(메모 payroll-policy). 운영 마이그레이션은 묶음마다 사용자 허락 뒤 대시보드로 적용한다.

*사용자 결정 9개 — **2026-12-21 사용자 확정: 모두 추천안대로** (◆1 · ◆6 은 같은 날 S3 계획 때 다시 정함 — 표 안 「바꿈」)*

| # | 질문 | 추천 | 막는 묶음 |
| --- | --- | --- | --- |
| ◆1 | 체크인 손님 주소에 회사를 어떻게 넣나 | **2026-12-21 바꿈:** 건물마다 손님용 링크 id(`buildings.guest_link_id`, 전체 회사에서 겹치지 않음 · 다시 만들 수 있음), 주소 `/p/<링크 id>`. 새 회사는 무작위 id, 우리 회사는 지금 건물 키를 그대로 넣어 옛 QR · 링크가 장치 없이 계속 열림. (처음 안 `/p/<회사>/<건물>` 은 이름을 바꾸면 인쇄 QR 이 죽고 옛 주소 돌려보내기 · 켜고 끄기 · 지우기가 따로 필요해서 버림) | S3 |
| ◆2 | 지도 | (a) 지역 묶음 선택형: 신주쿠 묶음은 켠 회사만 보이고, 기본은 지도 숨김. (b) 일반 타일 지도 자동 맞춤은 나중 | S6 |
| ◆3 | 급여 요약 코드를 하나로 할지 둘로 할지 (지금 K/KK · T/T2 가 다름) | 건물당 코드 하나. 지금 다른 두 곳은 시드에서 실제 엑셀과 맞춰 하나로 정한다(실제 급여 파일과 대조) | S2 · S4 |
| ◆4 | 알림에 쓰는 이름을 따로 둘지 | 따로 두지 않고 `name_ko/ja/en` 사용. 짧은 이름이 필요한 곳만 칸 하나(`short_name`, 비면 기본 이름) | S2 · S4 |
| ◆5 | 자동 알림 건물 순서 | `buildings.sort_order`(= 캘린더 순서) 하나로 | S2 · S4 |
| ◆6 | 중국어(간체) 건물 이름 | **2026-12-21 바꿈:** 추가 언어 이름 칸 하나(`buildings.extra_names jsonb`, 예 `{"zh-Hans": …}`). 비면 영어 이름. 손님 언어가 늘어도 마이그레이션 없이 | S3 |
| ◆7 | 시간대를 건물마다 할지 회사마다 할지 | 운영 날짜는 회사 시간대, 체크인 · 건물 표시만 건물 시간대(비면 회사 값) | S7 |
| ◆8 | 앱 id `com.harutokyo.*` 바꾸기 | 체크인 키오스크는 판매 전 제품 id 로 새로 등록. 직원 앱은 RN 전환(문서 planning/23) 때 새 id. 지금 웹 셸은 그대로 | S3 이후 · 5단계 |
| ◆9 | 기본 계약 · 숙박부 규칙 | 기본값은 중립(구 이름 없음). 신주쿠구 규칙은 회사 설정의 선택지 하나로 | S3 |

*시험 (묶음마다 · 끝에 한 번 더)*
- **두 회사 시험**: 로컬에 두 번째 회사와 같은 건물 키(예: 둘 다 `a`)를 만든다. 체크인 · 자동 알림 · 급여 내보내기 · 이름 맞추기 결과가 섞이지 않는지 본다(vitest + 실제 역할 SQL).
- **빈 회사 시험**: 건물 · 예약이 하나도 없는 새 회사로 로그인한다. 모든 화면 · cron 이 오류 없이 빈 상태를 보여 주는지 본다.
- **우리 회사 회귀**: 바꾸기 전후 출력이 같은지 비교한다(급여 엑셀 · 자동 알림 문구 · 체크인 숙박 수 · 청소 방 코드).
- **가드**: S4 · S5 뒤 ESLint 예외 목록이 비고, `foldy-tenant/no-tenant-building-names` 를 `apps/checkin/**` 까지 넓힌다. 우리 건물 이름이 코드에 다시 들어오면 lint 가 실패해야 한다.
- 화면이 바뀌면 폰 · 폴드 · 태블릿 × ko/ja/en, PC 1280 · 1440.

*같이 고칠 문서*: 04-data-model(새 칸) · 05-rls-permissions(손님용 링크 id) · 17 · 17c(건물 데이터 설계) · 54(체크인 제품화) · 07-environment-setup(시드) · 39/40(급여 내보내기 코드) · 06 · 01(결정 9개).

*제품 영향*: 이 계획이 끝나야 새 회사가 가입한 첫날 체크인 · 자동 알림 · 급여 내보내기 · 지도가 우리 회사 값 없이 동작한다. 지금은 체크인(S3)이 가장 크게 막혀 있다. 다른 회사 예약은 숙박이 만들어지지 않는다. 그래서 4단계(셀프 체크인 제품화)와 6단계(시범 고객) 전에 S1~S5 는 반드시 끝낸다. S7 · S8 은 해외 고객(도쿄 밖)을 받기 전까지 끝낸다.

- [x] S1 문구 중립화 (2026-12-21 — 옛 도구 이름 4개 키 × 3언어 · 체크인 예약 번호 안내 4언어 · 가드 테스트 `no-brand-copy`)
- [x] 결정 ◆1~◆9 사용자 확정 (2026-12-21, 모두 추천안 · ◆1 · ◆6 은 같은 날 다시 정함)
- [x] S2 건물 칸 더하기 (2026-12-21 — 칸 6개 `operational_excluded` · `checkin_enabled` · `room_code_style` · `room_code_prefix` · `payroll_summary_code` · `name_aliases`, 설정 「운영 설정」 묶음은 S3 · S4 가 읽을 때까지 숨김, 우리 회사 값은 `scripts/dev` 시드 스크립트로만. `short_name` 은 필요해질 때(◆4), 순서는 기존 `sort_order` 그대로(◆5), 사노 셀프 체크인 끔)
  - [x] 운영 마이그레이션 `202701210101` 적용 · 고객 1번 시드 실행 (2026-12-21 대시보드 — 건물 9개 값 확인, 데모 회사 영향 없음)
- [ ] S3 체크인 앱이 건물 데이터 읽기 — 2026-12-21 조사 · 결정(①~④ 가장 좋은 안) 뒤 3단계
  - 조사에서 나온 것: 손님 예약 찾기(`lib/guest/store.ts` `readClaimCandidates`)와 시도 잠금(`lib/guest/limits.ts`)이 회사를 구분하지 않음(보안) · 방 이름 규칙(`lib/kiosk/rooms.ts`)은 S2 의 `room_code_style` 로 못 옮김(붙이기 ↔ 떼기) · 우리 회사 `name_aliases` 가 비어 있음 · `/p/…` 주소를 만드는 코드는 없음(QR 은 손으로 만듦) · 체크인 앱 시험이 루트 `npm test` · CI 에 없음
  - 결정: ①② `guest_link_id`(◆1 바꿈) ③ 방 이름 = 모든 회사 공통 규칙 + 건물 칸 `whole_unit`(독채) + `room_label_aliases jsonb`(예외, 예 `401_2 → 4`) — 최종은 S8 에서 방마다 「손님에게 보일 방 번호」 칸 ④ `extra_names jsonb`(◆6 바꿈)
  - [x] S3-1 DB: 마이그레이션(`guest_link_id` · `whole_unit` · `room_label_aliases` · `extra_names`) + 우리 회사 시드(링크 id = 건물 키 · 독채 · 예외 · 중국어 이름 · `name_aliases` 를 지금 `building-key.ts` 이름 후보로)
  - [x] S3-2 체크인 앱이 `buildings` 읽기 (2026-12-21 커밋 10d7123f · 운영 배포 끝 — 읽기 실패면 닫힘 · 보관 건물은 숙박 안 만듦 · 번호표에서 접은 이름이 겹치는 방은 적힌 그대로만 맞춤 · 완료 요청은 캐시 없이 읽음 · 옛 규칙 3개(아라키초 앞 이름 · `room`/`호` 떼기, 하이픈 꼬리, 가부키초 첫 숫자 덩어리)는 일부러 안 옮김, 운영 예약 방 이름 95개 옛/새 결과 같음): 앱 안 작은 건물 불러오기(메인 앱 코드는 못 가져다 씀) → 건물 키 표 · 열쇠함 · 운영 제외 · 방 이름 규칙 · 건물 이름 · 동기화(`sync/plan.ts` 회사별 건물 목록). 키오스크 응답 모양은 그대로, 옛 규칙과 새 규칙 결과가 우리 방 이름 전부에서 같은지 시험
  - [x] S3-3 주소 · 회사 구분 (2026-12-21 구현 · 로컬 검증 끝, 커밋 전): `/p/<링크 id>`(링크 id 가 회사 · 건물을 정함, 캐시 없음) · 예약 찾기와 잠금 키를 회사 기준으로 · 없는 주소만 IP 당 10분 20번 세고(열린 주소는 항상 통과 · 닫힌 주소는 안 셈) 넘으면 없는/닫힌 주소만 막음 · 버린 id 기록(다시 못 씀) + 닫힌 링크 안내 화면 · 설정 › 숙소 정보에 링크 보기 · 복사 · 다시 만들기(어드민 단계) · `building-key.ts` · 사전 건물 이름 삭제 · 체크인 앱 test · lint · build 를 CI 에(`checkin` 작업)
    - 나중에: 링크 다시 만들기 횟수 제한(지금은 어드민 전용이라 두지 않음 — 버린 id 가 계속 쌓이는 것을 막을 필요가 생기면)
    - **🚨 배포 전 운영 마이그레이션 `202701240101_buildings_guest_link_retired.sql` 먼저 적용**(사용자 허락 뒤) → 그 뒤 체크인 앱 + 메인 앱 배포. 선택: 메인 앱 env `CHECKIN_APP_URL`(체크인 앱 주소 — 없으면 설정 화면에 경로만 보인다)
  - [x] 운영 마이그레이션 · 시드 적용 (2026-12-21 — `202701230101` · 고객 1번 체크인 시드, 읽기 전용 확인: 9개 건물 링크 id = 키 · 독채 3 · 예외 · 중국어 이름)
- [ ] S4 자동 알림 · 급여 코드 + ESLint 예외 3개 삭제
- [ ] S5 이름 맞추기 예외 + 예외 삭제 · 가드를 `apps/checkin` 까지
- [ ] S6 지도
- [ ] S7 시간대 · 통화 ①②③④
- [ ] S8 이름 글자 → id ①~⑤

**4차 자리 잡기 (문서 17 §9-4 · §9-5, 문서 51~54 — 0단계 안에서 같이)**
- [ ] 0-D: `buildings.property_client_id` · `rooms.property_client_id` 자리(null 허용), 열쇠함 규칙은 건물별 공개 여부 칸으로 옮기기만 — ① 에서 칸 생김(`buildings.property_client_id` · `rooms.property_client_id` · `buildings.guest_keybox_visible`, 커밋 `c2bc51c2` main 푸시). 체크인 앱이 칸을 읽게 하는 건 ②
- [x] 0-C: 연결 표가 조직당 여러 연결 · `provider`(beds24 · pricelabs) 를 받게 — 0009 `provider` 3종(slack · beds24 · pricelabs) · 연결 더하기(0-C-3)
- [x] 0-F 시험: 집주인 사용자는 멤버 정책으로 아무것도 못 읽음 · B 조직에 A 조직 과거 답 · 리스팅 · KB 가 안 보임 — 2026-12-14 51a 묶음 A · B(커밋 전): vitest 두 회사 프롬프트 시험 + `scripts/dev/ai-msg-b-role-sim.sql`(집주인 = 비소속 사용자로 시험, `client_viewer` 역할은 아직 없음)
- [ ] `entitlements` 키 이름 예약: `client_management` · AI · 가격 · 체크인

**0-H 기능 정리 (D11, 2026-12-07 사용자 결정 · 스위치 구현 끝 — 커밋 `83854ea7` · 메뉴 합치기 `87d573f3` · `e4dfa366` · `e40abcdd` · `87c5b97a` main 푸시 · 스위치 마이그레이션 `202612070006` 운영 적용 끝 2026-12-07)**
- [x] 경비 영수증 기획(문서 29) 지움 — 구현이 없어 코드 영향 없음
- [x] 회사별 기능 스위치(`entitlements` 첫 조각) — `organization_features` · `202612070006`(로컬 · 운영 적용 끝 2026-12-07 — Foldy Demo · Haru 4줄 모두 켬, 커밋 83854ea7 · 05437738) · `src/config/features.ts` · `src/lib/features.ts`, 설계 17 §2-7: 회사 × 기능 키 × 켜짐. 새 회사 기본 꺼짐 · 우리 회사는 시드로 켬(id 를 코드에 안 박음). 꺼지면 메뉴 숨김 · 주소 직접 열기 막힘 · 서버 액션 `forbidden`. 데이터는 그대로. 켜고 끄는 화면은 0-G 운영자 콘솔에서
- [x] 자사 전용 4개를 스위치 뒤로(메뉴 · 페이지 · 서버 액션 · cron · 알림 · 홈 카드, 할 일을 만드는 다른 기능 = 손님 메시지 「할 일」 종류만 빠짐): 채용(`/admin/recruit`) · 할 일(프로젝트 · PC 투두 포함, 다른 기능이 할 일을 만드는 곳 먼저 확인) · 업무일지 · 제안함
- [ ] 합치기 — 메뉴 · 화면만, DB 표는 그대로. 시안 먼저(PC · 모바일 같이): 공지사항 안에 「공지 · 게시판」 · 손님 메시지 안에 「피드백」 · 주문 비품 안에 「리넨 반품」(「비품 · 리넨」)
  - [x] 1/4 모바일 공지 · 게시판 구현 (87d573f3, 2026-12-07 main 푸시) — 메뉴 줄 「공지 · 게시판」(좁은 자리 「공지」) · 「게시판」 줄 뺌 · 두 화면 머리 아래 공용 탭 줄 `SectionTabs` · 주소 그대로 · 저장된 하단 탭 `board` → `announcements`(`LEGACY_BOTTOM_TAB_IDS`, DB 그대로). 문서 16 「메뉴 합치기 1/4」. PC · 손님 메시지 | 피드백 · 요청 | 리넨 · 버그 신고 이름은 남음
  - [x] 2/4 모바일 손님 메시지 | 피드백 구현 (4a321c36, 2026-12-07) — 「게스트 피드백」 줄 뺌 · 「손님 메시지」 줄이 두 화면을 품음(목록 머리 「메시지 | 피드백」 탭 줄) · 메뉴 줄은 탭 하나라도 보이면 표시, 메시지 권한(`guest_messages.view`) 없으면 줄이 「게스트 피드백」 모양으로 `/mobile/complaints` 로 감(`presentMobileNavItems` — 서랍 · 레일 · 사이드바 · 하단 탭 · 탭 편집 · 로딩 자리 · 계정 공용) · 숫자는 보이는 탭만 · 하단 탭 `complaints` → `messages`. 문서 16 「메뉴 합치기 2/4」 · 47 §5-2 · 25
  - [x] 3/4 모바일 요청 | 리넨 · PC 비품 · 리넨 구현 (2efb2dad, 2026-12-07) — 모바일: 「린넨 반품」 줄 뺌 · 요청 목록 글자 탭 줄 끝에 「리넨」 링크 탭(탭 줄 하나) · 리넨 화면(`/mobile/linen-return` · `/list`)에 같은 요청 머리 · 탭 줄 · 모든 리넨 화면 `activeItem="requests"` · 하단 탭 `linen-return` → `requests` · 숫자는 처리할 요청만(오늘 리넨 수 제외) · 서랍 검색 「린넨」 · 「반품」 · 넘치는 탭 줄 오른쪽 흐림. PC: 「주문/비품」 → 「비품 · 리넨」 · 「린넨 반품」 줄 뺌 · 두 화면 맨 위 「주문 | 리넨 반품」(공용 `AdminSectionTabs`) · 주소 그대로. ko 「린넨」 → 「리넨」. 문서 16 · 05 · 19 · 10 「메뉴 합치기 3/4」
  - [x] 4/4 PC 공지 · 게시판 · PC 손님 메시지 | 피드백 · 「문의 · 버그 신고」 이름 (커밋 `87c5b97a` main 푸시, 2026-12-07) — PC 「공지」 → 「공지 · 게시판」 · 「게시판 신고」 줄 뺌 · 「공지 | 게시판 신고」 탭(신고 탭은 `board.moderate` 만) · 「게스트 피드백」 줄 뺌 · 「메시지 | 피드백」 탭(메시지 권한 없으면 줄이 「게스트 피드백」 → `/admin/complaints`, 탭 줄 없음 — `presentAdminNavItem`) · 메시지 화면 3단 기둥 맨 위에 탭 줄 · 합친 줄 숫자 `mergeAdminSectionBadges` · 「버그 신고」 → 「문의 · 버그 신고」(보이는 이름만). 문서 05 · 11 · 23 · 25 · 47 · 16 「메뉴 합치기 4/4」
- [x] 방 링크 → 숙소 정보 설정 (0-D ④, 2026-12-07 커밋 `c2bc51c2` main 푸시) — PC 룸 링크를 설정 › 숙소 정보 › 「방 링크」 탭으로(`/admin/settings/properties/room-links`, `room_links.access`), 옛 `/admin/ops/room-links` 는 보내기만 · 사이드바 줄 뺌. 모바일 `/mobile/ops/room-links` 는 그대로. `property-map-links` 데이터화는 ②
- [x] 버그 신고 → 「문의 · 버그 신고」 이름 · 문구(ko · ja · en) — 메뉴 합치기 4/4
- 정리된 결정 대기: A10~A12(제안함) · 할 일 완료 권한 · PC 일정 팝오버는 **자사 전용이 되어 상품 결정 아님 — 지금 동작 유지**로 닫음. 게시판 소프트 삭제(`board_posts.deleted_at`)는 **지금대로 유지**(신고 처리 기록에 필요 — 삭제 정책 예외로 기록). A14(플랫폼 개발자의 급여 열람)는 급여가 핵심 기능이라 0-G 에서 그대로 결정

**0-I 연결 넓히기 (2026-12-08 사용자 확정 · 기획 확정 · 구현 전)** — 문서 56 §9~§14 · 부록 56a · 36 「연결과 역할 나누기」 · 51 §5-1, 결정 로그 2026-12-08
- [ ] 1. 공급자 중립 받는 곳(서비스 + 채널) + 연결 ↔ 자동화 역할 나누기(받는 곳 만들기는 연결, 자동화는 고르기만) · 「받는 곳 더하기」 — 기획 확정 · 구현 전
  - [ ] 새 회사 첫 자동화 받는 곳 막힘 고치기(**팔기 전 필수**) — 기획 확정 · 구현 전
  - [ ] `failure_alert` + `ops_alert` → 「운영 알림」 하나 · `daily_report` 이름 나누기(업무일지 자리 `work_journal` 예정) — 기획 확정 · 구현 전
  - [ ] env 채널 안내 문구 바꾸기(`settings.channelHint` ko · ja · en) · 36 · 19 옛 안내 정리 — 기획 확정 · 구현 전
  - **이번 묶음 계획(2026-12-18 사용자 「위 계획대로 반영하고 시안부터」 · 시안 진행 중 · 구현 전)** — N1 은 이미 끝나 이번 묶음 = 0-I ① 하나.
    범위: 새 표 「받는 곳」(회사 · 서비스 · 연결 · 이름 · 채널 또는 비밀 참조 · 상태, 서비스는 Slack 먼저) · 자동화 받는 곳 · 운영 알림(실패 알림 + 운영 경보 합침) · 업무일지(`work_journal`) · Slack 알림 대기열이 받는 곳 id 를 가리킴 ·
    보내는 쪽은 「받는 곳 id + 표준 메시지」만(Slack 어댑터 하나) · 설정 › 연결 「받는 곳 더하기」(PC + 모바일 `/mobile/settings/integrations` 폰 · 폴드 · 태블릿) · 자동화는 고르기만 + 빈 회사 바로 가기 ·
    **플랫폼 경보(Slack 설치 충돌 · Beds24 연속 실패 · 전역 env `SLACK_OPS_ALERT_WEBHOOK_URL`)를 운영자 콘솔 /ops 로** · 자동화 실행 기록에 받는 곳 id 칸(지난 기록은 옛 이름 그대로).
    검토에서 고친 8개: ① 순서 = 마이그레이션(새 표 + 복사) → 앱(새 표 먼저, 없으면 옛 자리) → 옛 것 지우기는 지켜본 뒤 따로 허락 ② 옮기는 중 대기열의 옛 자리 이름 줄도 끝까지 보냄 ③ Vault 비밀 이름은 바꾸지 않고 참조만 ④ 실패 알림 · 운영 경보 채널이 다른 회사는 읽기 전용으로 먼저 세고, 있으면 둘 다 남기고 「확인 필요」 ⑤ 플랫폼 경보를 /ops 로(위) ⑥ 모바일 화면 3폭 포함 ⑦ 메시지 언어 위치(결정 4) ⑧ 실행 기록 칸.
    시안 때 정할 것(추천): 1) 일 키 `daily_report` 는 그대로, 화면 이름만 「일일 운영 리포트」 2) `organization_slack_targets` 는 받는 곳 표로 합치고 옛 표는 지켜본 뒤 지움 3) Slack 받는 곳 더하기 = 봇 채널 목록에서 고르기(`channels:read` · `groups:read` 이미 있음) + 웹훅 「직접 넣기」 숨김 4) 언어는 쓰는 쪽(자동화 줄 · 운영 알림 설정)에 — 56 §10 「받는 곳마다」를 고침 5) 플랫폼 경보를 이번에 /ops 로.
    조각(시안 컨펌 뒤 pms-build): S1 DB(Opus, 마이그레이션 2개 — 표 · RLS / 옮기기, 옮기기 전 읽기 전용 확인 SQL) → S2 보내기 어댑터 · 호출부(Opus) ∥ S3 화면 · i18n(Sonnet). 약 2주.
  - **방향 바꿈(2026-12-21 사용자 「응 수정해줘」) — 「채널 = 받는 사람」**: 자동화 5개 고정 · Slack 으로 갈 수 있는 사건 1개(`SLACK_NOTIFICATION_ROUTES`) · 사건 하나 = 채널 하나는 우리 회사 맞춤이라 일반화한다.
    알림 채널 하나가 직원 한 사람처럼 **63개 알림 사건 중 받을 것을 고른다**(직원 알림 설정과 같은 모양 · 같은 묶음 6개) + 건물 범위 + 발송 언어. 기존 알림 엔진(건물 범위 · 묶기 · 중복 방지 · 3개 언어 문구)을 그대로 쓰고 새 규칙 엔진은 만들지 않는다.
    자동화 리포트(일일 운영 리포트 · 청소 · 셋팅 명단 등)도 사건으로 넣어 같은 목록에서 고른다(만드는 법 · 보내는 시각은 자동화 화면 그대로). 채널을 추가할 때 추천 묶음(운영팀 · 청소팀 · 매니저) 중 하나를 골라 미리 체크된 채로 시작.
    시스템 오류 알림도 같은 목록의 한 사건(앱 알림은 항상 어드민 · 매니저). 일일 리포트의 예약 채널은 `DAILY_REPORT_CHANNELS`(Airbnb · Booking 고정) 대신 그 회사에 실제 들어온 예약 채널로 센다.
    DB: 「채널별 받을 사건」 표(회사 · 알림 채널 id · 사건 키 · 건물 범위 · 언어) — `notification_preferences` 와 같은 모양, 자동화 받는 곳 칸은 이 표로 옮김. 뒤 단계: Slack 안 `/foldy` 구독 · 유라에게 말로 시키기.
    알림 엔진(알림 세션 · 문서 24)과 겹치므로 S2 는 알림 담당 확인 뒤. 시안은 바뀐 화면만(채널 「받을 알림」 · 추천 묶음 고르기 · 자동화 화면에서 채널 고르기 자리).
  - **커스텀 범위(2026-12-21 사용자 「추천대로」)**: 이번 묶음 = A 알림 고르기 + **B 조건 추가** — 채널 × 사건마다 「조건 추가」로 필터 몇 개(예약 채널 · 금액 이상 · 박수 이상 · 체크인 몇 시간 전 등, 사건이 가진 값만 고를 수 있게). 「채널별 받을 사건」 표에 조건 칸(jsonb, 서버에서 허용 키만 검사)을 처음부터 둔다.
    **D 웹훅 — 문서 56b, 결정 W1~W6 확정(2026-12-24) · 시안 확정 · 구현 중([캔버스](https://claude.ai/artifact/Y9ySg2EYPfm2PspsWAse7M)).** 작은 고침 4개(요일 표시 · 다시 확인 마감 · SplitList 고른 줄 · 채널 칸 폭)는 pms-build 구현 중.
    **바로 다음 묶음 = D 웹훅 · Zapier**(회사가 지정한 주소로 사건을 보냄 · 서명 · 재시도 · 회사별 한도). 그 뒤: C 메시지 틀(칸 넣기) · E 유라에게 말로 설정. 시안 = 「조건 추가」 화면(새 캔버스).
  - **시안 확정 · 구현 시작(2026-12-21 사용자 「시안대로 구현 시작하자」)** — 기준 캔버스 https://claude.ai/artifact/7NAQqRhmSTPbHvbEEdUkW5 (재수정 4). 확정한 것:
    1. 시스템 · 리포트 알림은 묶음 「기타」. 2. 추천 묶음(운영팀 · 청소팀 · 매니저)은 한 번 복사 뒤 자유 수정 · 묶음 내용은 제품 기본값(회사 데이터 아님). 3. 시스템 오류 앱 알림은 늘 켜짐(어드민 · 매니저), 채널 발송만 고름. 4. 받는 채널이 없는 리포트는 「받는 채널 없음」.
    5. 운영 자동화 목록 = **정해진 시각 리포트만**(일일 운영 리포트 · 청소·셋팅 명단). 취소 · 당일 예약 · 시스템 오류처럼 일이 생길 때 보내는 알림은 채널의 「받을 알림」에서만 고른다(자동화 화면엔 안내 한 줄 + 「채널 열기」).
    6. 묶음 이름 「청소」 → **「청소·예약」**(`reservation.*` 이 이 묶음) — 직원 알림 설정 화면 이름도 같이 바뀜(저장 키 `cleaning` 은 그대로, 라벨만).
    - **배포 뒤 할 일**: 고객 1번: 설정 › 연결에서 운영 알림 채널을 한 번 다시 고르기(env 웹훅 경로 막음, 2026-12-21 사용자 결정) · 자동화 실패 알림 글은 고정 제목 + /admin 링크만(오류 글자 · 누른 직원 이름 뺌, 2026-12-21 사용자 결정). 마이그레이션 202701220101~0104 와 코드는 같은 배포로.
    - **배포 조건(마이그레이션 영향 검사 2026-12-21)**: ① 0101 → 0102 → 0103 → 0104(채널 저장 · 켜기를 한 거래로 하는 DB 함수, 실행 권한 service_role 만) 적용 뒤 바로(15분 안) 코드 배포 — 코드가 먼저면 채널 알림이 조용히 멈추고, 마이그레이션만 먼저면 열린 넘김 알림이 빠질 수 있음 ② 0103(옮기기)은 배포 뒤 다시 돌리지 않음 ③ S3 화면과 함께 배포(그 전이면 자동화 화면 옛 칸이 효과 없고 고객 1번이 채널을 고를 화면도 없음) · 채널을 지우면 그 채널 대기열 · 보낸 줄도 지워짐(삭제 기본 정책, 활동 로그에 채널 삭제 남음) ④ 0103 은 같은 Slack 채널을 가리키던 옛 자리들의 구독을 알림 채널 하나로 모음 — 기준 자리는 그 채널의 알림 채널 → ops_alert → daily_report → 자리 이름 순, 살아 있는 자리(켜짐 · 채널 있음 · 보관 아님)만 후보(2026-12-21 pms-plan 판정). 옛 자리 줄은 지우지 않아 그 자리를 쓰던 자동화 받는 곳 · 업무일지는 그대로 같은 채널로 감 ⑤ 같은 채널 두 번 추가 막기는 봇으로 고른 채널(채널 id 있음)에만 걸림 — 회사 웹훅만 있는 옛 자리는 채널 id 를 몰라 막지 못함, 그대로 둠(2026-12-21 pms-plan 판정).
    - **ⓐ 자동화 시간대(2026-12-22 사용자 「추천으로 해줘 수정 시작하자」 · 구현 · 검사 끝, 커밋)** — 자동화(정시 리포트 · 명단)의 도쿄 고정 계산을 회사 시간대(`organizations.timezone`)로. 방법 A: 공용 `zoned-date` 에 「그 날 그 시각 → 순간」 도우미를 더해 `schedule` · `runner` · `data` · `messages` · `reservation-fields` · `console-data` · PC/모바일 자동화 화면을 바꿈, 회사 시간대 읽기는 알림 엔진 것(`scheduled-orgs` · `getOrgLocale`) 재사용. 서머타임: 없는 시각이면 그 뒤 첫 시각, 두 번 오는 시각이면 처음 한 번. 결정: ① 실행기가 돌 때마다 저장된 다음 시각을 회사 시간대로 다시 계산해 다르면 고침(시간대를 어디서 바꾸든 저절로 맞춤) ② 기준은 회사 시간대 하나(건물별 시간대는 나중). DB 변경 없음(보낼 시각은 현지 `HH:MM` 그대로) · 도쿄 금지 허용 목록에서 자동화 파일 빼기 · 시험: 도쿄 결과 그대로 · 서울 · LA 서머타임 · 시간대 바꾼 회사. 비교한 다른 길: B DB 안 계산(부담 큼) · C 알림 엔진 정시 실행에 합치기(D 웹훅 뒤 따로). 판정 6개 추천대로 확정(2026-12-22): 시간대 못 읽는 회사는 건너뜀 · 시간대 바꾼 날 last_done_on 안 고침(동쪽 이틀 연속 가능 · 서쪽 하루 빠짐) · 엔화 허용 목록 그대로 · 미리보기는 시간대 없으면 취소 시각 생략 · 「다시 확인」 마감 벽시계 기준은 나중 · 내부 키 settings.tokyo 그대로. 후속: 정시 리포트 요일을 월~금으로 해도 목록 줄이 「매일 06:30」(scheduleLineOf 고정 문구).
    - **후속(범위 밖, 2026-12-21 pms-plan)**: ⓐ 자동화 실행기 · `automation-shared` 의 dayLabel · hhmmOf 가 아직 도쿄 시간 고정 — 미리보기만 회사 시간대(규칙 11 위반, 다음 묶음) ⓑ 자동화 관제실 받는 채널 목록에 옛 채널 KEY(CLEANING 등) 노출 ⓒ 배포 뒤 실제 Slack 에서 「이미 추가된 채널」 · 채널 추가 그만두기 두 길 확인(고객 1번 채널 다시 고를 때).
  - **①-b 알림 채널 다듬기(2026-12-22 사용자 「응 시작해」 · 시안 컨펌 「응 시작하자」 · 구현 · 검사 끝(2026-12-22, 마이그레이션 202701260101 칸 · 0102 켜짐 옮기기), 운영 반영 끝(`6dc88ac2`, 0101 · 0102 운영 적용 — 예전 카드 채널 2개 켜짐 확인), 캔버스 635776c0-…)** — 배포 뒤 고객 1번이 채널을 고르며 나온 것. 크기 중, 시안(새 캔버스) → 컨펌 → pms-build.
    1. **메시지 미리보기**: 채널 상세 「받을 알림」에서 체크한 알림마다 「이렇게 갑니다」(발송 언어 · 제품 예시 값 — 회사 데이터 아님). 「테스트 발송」은 안쪽 키(`automation.cancel`) 대신 체크한 알림 하나의 실제 모양 + 「테스트」 표시로 보낸다.
    2. **예약 정보 넣기(채널마다 켜기 · 끄기, 기본 꺼짐)**: 켜면 예약 알림 글에 손님 이름 · 금액 · 채널 예약 번호(Airbnb · Booking 번호 먼저)를 넣는다. 공유 채널에 손님 정보가 나가므로 켤 때 확인 한 번 · 연결 관리 권한만 · 활동 로그. 56 §10 「손님 이름 넣지 않음」 규칙의 예외로 적는다. 켜면 예전 취소 · 당일예약 Slack 카드(문서 36 「Slack 카드」) 모양 그대로, 꺼짐이면 짧은 글. 예전에 카드를 받던 채널(옮기기로 넘어간 `automation.*` 자리 중 예약 알림 구독이 있는 것)은 데이터 마이그레이션으로 켜짐으로 옮긴다(2026-12-22 사용자 결정 — 지금까지와 똑같이 받게) · 새 회사는 꺼짐.
    3. **「이름 없는 채널」**: 이름 모르는 자동화 자리는 「자동화 알림」으로(내부 키 안 보임).
    4. **자동화 받는 곳 목록 정리(옛 후속 ⓑ)**: 운영 › 자동화의 받는 곳 고르기에서 알림 채널이 쓰는 자리(옮기기로 넘어간 취소 · 당일예약 · 시스템 경고 자리)를 뺀다 — 키 이름을 코드에 박지 않고 「알림 채널 표에 있는 자리」로 판정.
    5. **이름 맞추기(옛 후속 ⓒ)**: 탭 「연결」 ↔ 페이지 제목 「외부 서비스 연동」을 하나로(사이드바 용어 기준, 시안에서 정함).
    - 제품 영향: 새 회사는 처음부터 미리보기로 무엇이 갈지 알고 고른다 · 손님 정보는 회사가 채널마다 고르는 값(기본 안 나감). 운영 DB 옛 자동화 줄 3개(`cancel_alert` · `same_day_alert` · `failure_alert`)는 앱이 건너뛰므로 그대로 둔다.
    - 보내기 자리(notif-n0 확인 2026-12-21): `enqueueNotification` 안에서 직원 0명이어도 채널 팬아웃 · 대기열 → dispatch 크론 발송 · 단계 올림 중복 막기 · 본인에게만 가는 사건(급여 · 본인 서류 등)은 채널로 못 보냄 · 손님 글 · 이름 넣지 않음 · 사람용 조용한 시간 · 요약 묶기는 채널에 안 씀.
    7. 조건: 직원 개인 조건(`notification_preferences.filters`)과 같은 모양, 사건마다 고를 수 있는 항목만 늘림 · 항목 = 예약 채널 · 숙박 수 · 예약 금액(**건물은 빼고** 채널의 건물 범위 하나로) · 여러 개면 「모두 맞을 때」만 · 0개면 「모든 경우 발송」. 예약 채널 값은 화면엔 회사에 실제 들어온 출처, 저장은 airbnb · booking · direct · other 4갈래. 금액은 회사 통화(`formatMoney`), 기호 박지 않음. 「체크인 N시간 전」은 이번엔 뺌.
    8. 알림 체크는 바로 저장 + 「저장됨」 토스트, 저장 버튼은 조건 화면에만. 폰 채널 상세는 「받을 알림 N개 ›」 한 줄 → 다음 화면에 목록(PC 는 오른쪽 상세에 목록).
    9. 리포트 설정의 「채널」 → **「예약 채널」**(칩 대신 고르기, 값은 회사에 실제 들어온 출처 — `DAILY_REPORT_CHANNELS` 고정 없앰) · 「빼는 건물」도 고르기. 「도쿄 기준」 문구 → 「회사 시간대 기준」.
    10. 문구: 「외부 서비스를 연결하고 알림 채널을 관리합니다」 · 말투 「~합니다」 · 상태 줄 앞 점 없음 · 폰 제목 = 채널 이름 · 체크 안 된 상자 테두리 대비 3:1 이상.
    - 공급자 중립(사용자 2026-12-21: 앞으로 Claude · ChatGPT · Gemini · 카카오톡 · 위챗 · 텔레그램 등): 표 · 보내는 쪽은 Slack 전용으로 짓지 않는다(§56 §10 어댑터). 「채널 추가」 첫 단계 서비스 고르기 · 위챗 조사는 이번 범위 밖(따로 묻기).
- [ ] 2. 직원 · 운영 알림 어댑터: Telegram · LINE WORKS · Microsoft Teams (후보 Discord · 이메일) — 기획 확정 · 구현 전
- [ ] 3. 손님 메시지 채널: LINE 공식 계정 · WhatsApp(`GuestMessageChannelAdapter`, 문서 47) — 기획 확정 · 구현 전
- [ ] 4. 카카오톡 알림톡 · 채널(비즈니스 채널 · 딜러사 계약 · 템플릿 심사) — 기획 확정 · 구현 전
- [x] 설정 › 연결 로고 1안(줄 28px 공식 로고 · 묶음 제목 옆 Slack 로고 · 상세 머리 로고 + 상태 줄) — 2026-12-08 구현(작업 트리 `integrations-logo`)
- [ ] 후보(순서 미정): freee · Money Forward · RemoteLOCK 류 스마트 잠금(셀프 체크인) · Google Calendar
- [ ] 최대 범위 원칙(문서 56 §11): 연결 상세 권한 표(읽기 · 쓰기 · 지우기 · 받기) + 빠진 권한 안내 · 위험한 쓰기는 회사 스위치(기본 꺼짐) — 기존 Beds24 · Slack · PriceLabs 부터 다시 보기 — 기획 확정 · 구현 전
- [ ] AI 묶음(A안): 연결에 「AI · Foldy 제공 · 설정 필요 없음」 + 사용량 · 한도(BYOK 는 9단계) — 기획 확정 · 구현 전
- [ ] AI ② 원격 MCP 서버 — **읽기 도구**(오늘 체크인 · 청소 배정 · 예약 · 매출 요약), 그 사람 로그인 OAuth · 역할 범위 · 회사 격리 · 전체 로그 기록 · 회사별 한도 — 기획 확정 · 구현 전 (②가 ①보다 먼저)
- [ ] AI ② 원격 MCP 서버 — **쓰기 · 지우기 도구**(회사 스위치 기본 꺼짐 · 되돌릴 수 없는 일은 사람 확인) — 기획 확정 · 구현 전
- [ ] AI ① 「AI 에게 묻기 · 분석」 · 월간 자동 리포트 · 가격 제안(플랫폼 키 · 회사별 계량 · 개인정보 가리기 한 곳 · 섞어 배우기 없음) — 기획 확정 · 구현 전
- [ ] 연결 로고 1안(캔버스 DEMqix7P…, 2026-12-08 확정) — 묶음 제목 옆 로고 + 이름 한 번 · 줄마다 28px 공식 로고 칸 · Beds24 고화질 공식 로고 받기 먼저 — 결정 끝 · 구현 전
- [ ] 판매 운영 규칙(56 §15) — 기획 확정 · 구현 전
  - [ ] 해지 · 탈퇴 · 연결 끊기 정리 순서(상대 쪽 권한 되돌리기 · Vault 비밀값 지우기 · MCP 토큰 무효 · 로그)
  - [ ] 연결 상태 점검(만료 · 권한 빠짐 · 신호 끊김 → 「다시 연결 필요」 · 대표 알림 · 「테스트 보내기」)
  - [ ] 요금제별 연동 한도 · 사용량(서비스 수 · 받는 곳 수 · AI · MCP · 건당 요금 메시지) — 숫자는 요금제 설계 때
  - [ ] 연동이 한 일 전체 로그(57)에 「어느 연동 · 무엇 · 언제」
- [ ] 부록 56a 「확인 필요」 스코프 · 제한 다시 확인(구현 전)

**0-J 역할 이름 제품화 (2026-12-09 사용자 결정 · 1차 끝)** — 직급 체계(대표 · 전무 등 우리 회사 직급)를 없애고 제품 공통 역할 틀로
- [ ] 판단은 권한 키로만(코드에 직급 이름 판단 없음 — 0-G G1 에서 시작) · 역할은 공통 틀 몇 개: 맨 위 **어드민** 계층(지금 대표 · 전무 자리 — 「소유자」 대신 「어드민」 표현, 사용자 2026-12-09) · 매니저 · 직원 · 아르바이트 등
- [ ] 회사마다 한 명만 하는 일(결제 · 회사 삭제 · 맨 위 자리 넘기기)을 가를 단계가 필요한지 기획 때 확인 — 추천은 「어드민」 안에 맨 위 한 명 표시
- [ ] DB 역할 코드는 그대로 · 회사별 이름 바꾸기는 하지 않음(2026-12-09 — 다시 「대표」를 쓸 수 있게 되므로 사용자 결정과 맞지 않음)
- [x] **모든 역할 이름을 바꾼다 — 대표 · 전무 같은 직급 이름은 하나도 남기지 않음**(사용자 2026-12-09 「대표 이런 건 이제 없어. 어드민, 관리자 이런 느낌으로만」). 1차 = 화면 이름만: 대표 · 전무 → 어드민 / アドミン / Admin, 역할 뜻 오너 · 소유자도 정리 · 관리자 이름(오피스 · CS · 현장)과 아르바이트 리더 · 아르바이트는 그대로 · 급여 결재 전무 · 사장 → 1차 승인 · 최종 승인(시트 最終確認用・資金準備表) · 휴가 서류 도장 承認 · 제품 문서 24개 · 직급 이름이 다시 들어오면 실패하는 테스트. 독립 검사 2개(i18n 감사 · 급여 엑셀 리뷰) 통과 · 전체 test 7303 통과 · lint 0 오류 · build 성공 · 커밋 `1ea50d9e` · main 푸시 · Vercel 성공(작업 트리 `pms-0g1`). DB 역할 코드 · 권한 · 마이그레이션 그대로
- [ ] **0-J 2차 역할 구조 제품화**(사용자 2026-12-09 「이 역할들은 너무 우리 회사에 맞춰져 있는 역할들이야」) — 결정 3개:
  ① 고정 3단계(어드민 · 매니저 · 스태프) + 회사가 이름 붙여 만드는 권한 묶음(지금 권한 키 위의 템플릿, 「청소 담당」「CS 담당」 같은 일 구분은 여기로)
  ② 아르바이트는 역할에서 떼어 「고용 형태」(정직원 · 아르바이트 — 급여 · 근태 속성)로 분리
  ③ 순서: G2 는 계속 · 설계 문서를 지금 쓰고(17f) 구현은 G2 · G3 운영 반영 뒤. Haru 의 지금 7역할은 같은 권한의 회사 묶음으로 옮겨 권한이 바뀌지 않게
  · **고침(사용자 2026-12-09) J-D5 ~ J-D8**: Haru 도 묶음 없이 3단계 + 개인 부여 · 화면 이름 개발자 · 어드민 · 매니저 · 스태프 4개(「관리자」 안 씀) · 개발자 계정은 「개발자」로만 표시 · 「관리자 웹」 → 대시보드 · 순서 G4 → 0-J 2차 → G5
  · **첫 일(J-D9): 3단계 기본 권한 표 확정** — 권한 키 × 어드민 · 매니저 · 스태프 추천안 → 사용자 확정(발주 처리자 · 공지 작성 포함) → 그 뒤 J1 — **끝(2026-12-10)**
  · **고침 J-D10(사용자 2026-12-10): 권한은 단계 하나로만** — 묶음 · 개인 부여 · 막기 없음. 어드민 = 모든 키 · 매니저 = 현장 운영 31개 · 스태프 = 청소 일 + 본인 것(17f §3-1). Haru: 대표 · 전무 · 오피스 → 어드민, CS · 현장 관리자 → 매니저, 스태프 · 아르바이트 → 스태프, 개인 부여 지움(J3 전환 때 — 사람별 차이 목록 먼저 → 사용자 확인, 2026-12-10 순서 조정)
  · **핫픽스(2026-12-11)**: 판매 캘린더 보기 키 `ops_calendar.view`(어드민 · 매니저, 매니저 32개) — J3 뒤 매니저가 판매 캘린더를 못 보던 것 되돌림, 매출 · 가동률 · 자동화는 어드민만 그대로. `202612161101` 을 J4 앞에 운영 적용(07 「핫픽스 판매 캘린더 보기」) · 커밋 전
  · 설계 `docs/engineering/17-appendix/17f-0J-roles.md` 컨펌(J-D1~D9 결정 끝) · 조각 J1 DB 확장 → J2 단계 채우기 · 비지 않게 → J3 앱 판정 → J4 RLS 30 → J5 화면(시안 먼저) → J6 정리
  · **J1 DB 확장 — 구현 · 로컬 확인 끝(2026-12-10, 커밋 전 · 운영 미적용)**: `202612120101_j1_org_tiers.sql`(enum `org_tier` · `memberships.tier` 빈 칸 · `capability_tiers` 88줄 · 새 키 `work_conditions.manage` · 새 판정 `has_tier_capability` — `has_capability` 는 그대로) · apply-check · 역할 시험 31/31 · J2 미리 보기 SQL · 조사(두 칸은 `apply_membership_change` 만 씀 · 지점 = `attendance_sites` 추천, 17f §3-5 · §5). 다음: 독립 검사 → 커밋 확인 → J2
  · **J2 단계 채우기 · 비지 않게 — 구현 · 로컬 확인 끝(2026-12-10, 커밋 전 · 운영 미적용)**: `202612130101_j2_tier_backfill.sql`(규칙 함수 `default_tier_for_role` · 빈 tier 채우기 · 트리거 `memberships_fill_tier` · 초대 수락 · 역할 바꾸기 함수가 tier 씀 · memberships 브라우저 쓰기 권한 회수) · 회사 만들기 tier · Haru 예외 스크립트(스태프 · 아르바이트 중 어드민) · apply-check(has_capability 448칸 해시 전 = 뒤) · 역할 시험 22/22. **개인 부여 · 막기 그대로 · tier not null 은 J3.** 다음: 독립 검사 → 커밋 확인 → 운영 순서(07)
  · **J3 앱 판정 — 운영 반영 끝(2026-12-10, 코드 `40986e18` · 마이그레이션 `202612140101` 대시보드 적용 · 확인 고침도 커밋 · 푸시 끝)** — 확인: schema_migrations `202612140101` 있음 · `tier` not null · 빈 tier 0 · 보관 표 359행 · 개인 부여 표 481행 그대로 · `has_capability` 가 `has_tier_capability` 로 넘김 · ACL postgres / authenticated / service_role(anon 없음) · `apply_membership_change` 6인자 · anon|authenticated 실행 = false|false · 숙소 · 방 개인 부여 정책 2개 없음 · 활성 2,072칸 `has_capability` = `has_tier_capability` 불일치 0. 이전 기록: `202612140101_j3_tier_capability_switch.sql`(`has_capability` = 단계 판정 · `tier` not null · 트리거는 빈 tier 만 · 개인 부여 · 막기 보관 표 복사 · `apply_membership_change` 6인자 `p_tier` · 회수 없음 · 단계 돌려줌) · 앱 판정 단계로(세션 · 사람 관리 · 청소 · 알림 · 초대 `.in("tier")`) · 사람별 권한 화면 읽기 전용 · J-D3 임시 문 · Haru 현장 관리자 스크립트 · apply-check(dry-run 차이 · md5 · 뒤 0) · 역할 시험 · g2 256칸 어긋남 0. 다음: 독립 검사 → 커밋 확인 → 운영 순서(07 「0-J J3」) → J4
  · **J3c 역할 비교 → 키 · 단계 — 운영 반영 끝(2026-12-10, `dfbdda16` · 마이그레이션 `202612150101` 적용 · 뒤 apply-check 통과)**: **대표 역할 없음, 맨 위 = 어드민 단계, 마지막 어드민 보호는 단계 기준**(사용자 2026-12-10). 순서 = `actorRankInOrg`(어드민 · 매니저 · 스태프) 하나로 역할 바꾸기 · 보호 대상 · 패널 · 초대 코드(R-J16 해소) · 예전 「대표만」 판정(급여 · 로그 IP · 가리기 · 권한 표 · 탈퇴)은 `isOrgAdminTier` · 마지막 어드민 = 활성 · 운영자 아닌 어드민 단계(DB 트리거 · 비상 접근 승인자 · 가리기 함수 `202612150101` + 앱 `removesLastOwner`) · 청소 「미신청」 = 현장 팀, 서버 한 곳(R-J14 해소) · 휴가계 「承認」 도장 = 실제 승인자 글자 · **어드민 혼자인 회사의 연차 본인 승인**(DB 함수가 잠그고 세기 · `approval_kind` · 서류 「本人承認」 · 동시성 로컬 확인) · 역할 이름 비교 고정 목록 지킴이(정확한 수). 적용 전 apply-check `orgs_without_real_admin` = 0 필수. 17f §5 「J3c 결과」 · 07 「0-J J3c」
  · **J3d 시급 판정 → 고용 형태 — 구현 끝(2026-12-10, 커밋 전 · DB 변경 없음)**: `isHourlyRole` · `hourlyRoles` 지움 → `employment_type_history` 의 그날 줄(`src/lib/employment-type.ts` 순수 판정 · 줄 없으면 결정 6 기본값 한 곳 · 회사당 한 번 읽기). 연차 신청 · 대리 신청 · 승인 = 휴가 시작일, 기준 잔여 · 잔여 목록 = 오늘, 청소 비교표 「직원」 제외 = 그달 일한 날 모두 시급인가(`CompareRow.hourly`). ★ 남김: 청소 처음 출근 시각 기본값(근무 조건 표 §3-5 전까지) · 교육 담당 기본값(현장 관리자 — 데이터 옮기기 제안). 전 → 후: 이력 줄 없는 아르바이트 리더가 시급 아님으로. 17f §5 「J3d 결과」
  · **J3e 처음 출근 시각 → 근무 조건 — 구현 끝(2026-12-10, 커밋 전 · 로컬만 적용 · 사용자 방향 바꿈 반영)**: 새 표 `work_conditions`(회사 × 지점 null = 회사 기본 × 팀 종류, 같은 회사 지점만 · RLS 읽기 멤버 / 쓰기 `work_conditions.manage`) + 사람 소속 지점 `memberships.home_site_id`(같은 회사 지점 · 지점 지우면 빈 칸 · 지킴 트리거). `LATE_START_ROLES` 지움 → 사람별 값 → 소속 지점 × 팀 종류 → 회사 × 팀 종류 → 09:00(`src/lib/work-conditions.ts`, 출처 함께 · 읽기 실패 던짐). 설정 › 사람별 탭 「근무 조건」 표 · 「소속 지점」 · 「회사 값 따르기」 · 설정 기록. **미리 채우기 없음** — 배포 직후 모두 9:00, Haru 어드민이 넣음(적용 확인 `to_nine_*` — 로컬 2명 9:45 → 9:00). 이른 출근 막기는 다음 기획. 운영: 확인 → 적용 → 확인 → 배포 → 어드민 입력. 17f §5 「J3e 결과」
  · **이른 출근 막기(J3e 다음) — 운영 반영 끝(2026-12-17, `07d50fa4`)**: 회사 설정(기본 꺼짐), 근무 조건이 빈 새 회사도 09:00 으로 동작. 24 · 01.
  · **J4 RLS 역할 보기 0 · 공지 대상 — 구현 끝(2026-12-11, 커밋 전 · 로컬만 적용)**: `202612170101_j4_rls_capabilities.sql` — 살아 있는 정책 중 역할을 보는 것 9 → 0(공지 6 → `is_announcement_target` · request-images 2 → `request_image_folder_open` · `organizations` 수정 정책 지움). 공지 대상 새 칸 단계 · 고용 형태 · 팀(백필 · 받는 사람 차이 있으면 멈춤 · `target_roles` 는 J6). 새 키 없음. 운영: 07 「0-J J4」. 17f §5 「J4 결과」
  · **J5 0단계 DB — 구현 · 독립 검사 고침 끝(2026-12-11, 커밋 안 함 · 로컬만 적용)**: `202612220101_j5_tier_teams_targets.sql` — `change_member_tier`(J-D3 · FOR SHARE + id 순서 잠금 · `member.tier` 기록) · `apply_membership_change` J-D3 · 고용 형태 트리거(넣기 · 고치기 · 지우기) + RPC `apply_employment_type_change` · 기본 팀 `default_kind` · 받는 사람 수 · 공지 팀 스냅샷 · R-J21. 결정 1~11(01). role-sim 103/103 · 경합 4/4. 다음: J5 화면(사람 · 단계 · 공지 대상 · 공용 SegmentedControl). 운영은 앱 먼저 → 마이그레이션(07 「0-J J5」)
  · **J6c 옛 역할 지우기 — 계획 `docs/engineering/17-appendix/17g-J6c-role-removal.md`(결정 5개 확정 2026-12-17).** 1단계 DB 준비 — **운영 반영 끝(`dff0cf26`, 2026-12-18)**: `202701180101`(교육 담당 · 시급 이력 데이터) → `202701180201`(함수 역할 없이 · 호환 트리거), 역할 시험 62/62 통과 · 되돌리기 왕복 확인. 2단계 앱 — 구현 중(2026-12-18, feat/j6c-app · 커밋 전: 업무 데이터 묶음 = 연차 · 공지 · 청소 배정 · 근태 이름표 단계 · 팀 · 고용 형태로). 3단계 지우기는 시작 전(따로 허락)
- [ ] (0-J 남은 것) 문서 문장 속 「대표」 단독 사용 약 80곳(주로 43 · 44 · 57 · 17 · 28) — 문맥 보고 정리 · 테스트 이름 · 주석의 대표 · 전무(사용자에게 안 보임, 급하지 않음)

**0단계 끝 확인**
- [ ] 로컬에 두 번째 조직 + 두 번째 Beds24 연결(시험 계정)로 동기화 · 웹훅 · 화면이 섞이지 않음
- [ ] 플랫폼 운영자 계정으로 다른 조직의 개인 데이터가 기본으로 안 보임(0-G)
- [ ] 우리 조직 운영 화면 · 동기화 · 급여 · 체크인이 전과 같음
- [ ] 0-D ⑤ S1~S5 끝 — 빈 회사 · 두 회사 시험 통과, ESLint 회사 값 가드 예외 0개(S6~S8 은 4 · 6단계 전 · 해외 고객 전)
- [ ] 문서 50 §9 · 06 · 01 갱신
- [ ] RN 갈래 열기 준비 — 문서 planning/23 §10 열린 질문 중 R1 에 필요한 것(Apple 계정 시점 · 실기기) 사용자 확인

### 알림 일괄 갈래 — 문서 planning/24 (2026-12-10 추천안 채택)

0-J 판정(단계 3개) · 0-I 받는 곳 위에 짓는다. 묶음마다 시안 → 컨펌 → 구현 → 검사(24 §10).
- [x] N0 기획 · 시안 — (2026-12-10 결정 · 시안 끝) 카탈로그 확정 · 24 §9 결정(N3~N11 · E1~E3) · 시안(설정 › 알림 · 따라가기 · 확인/다음 사람 · 푸시 켜기 안내 · PC 토스트) — 문서만, 지금
- [x] N1 엔진 · 기반 — **운영 반영 끝(`d1c506ee`, 마이그레이션 `202612200101`)** — 공용 받는 사람 계산 · 근무 중 판정 · 회사/개인 설정 · 따라가기 · 보내기 대기열 · 크론 정리(근태 리마인더 등록) — **0-J 끝난 뒤 0-I 와 한 묶음**
- [x] N2 웹 푸시 · 1순위 알림 · 확인 → 다음 사람 — **운영 반영 끝(`54ba4525`, 2026-12-11)**, 메일은 N8 로 뺌(24 §9)
- [x] N3 2순위 알림 · 아침 요약 — **커밋 `8de23f84`(마이그레이션 `202612230101`)**
- [x] N4 화면(모바일 3폭 · PC · ko/ja/en) — **운영 반영 끝(`f66bfcfb`, 2026-12-14)** · 뒤이어 B1 · 묶음 4a/4b · Slack 회사 대기열(`90c4c89a`)도 반영
- [ ] N5 시험 · 운영 반영(Haru 먼저 1주 → 다른 회사 기본값) — 1 · 2번 시험 진행(2026-12-14), 남은 건 휴대폰 실기기 푸시 확인 · 다른 회사 기본값
- [ ] N6 앱 푸시 — RN R3 에서 Expo 토큰 등록 · 직원 호출 전화식 울림

### 모바일 네이티브 갈래 (RN) — 1 · 2단계와 나란히 · CS 시험판은 2026-12-22 먼저 시작 · 문서 planning/23

설계 원본: docs/planning/23(2026-12-08 결정). 단계마다 시작 전에 상세 설계 · 사용자 확인(Rule 8). 작업 트리 따로.
- **2026-12-22 순서 변경(사용자 결정 · planning/23 §4-1 우선)** — 0단계 끝을 기다리지 않고 **CS(손님 메시지)부터** `apps/staff` 에서 시작(R1-CS 시험판, 가짜 대화 · 시험용 앱 id). 0단계 작업과 나란히 가도 서로 막지 않게 **0단계 끝 확인 전까지 지킬 것**:
  1. 작업은 `apps/staff` 와 문서 23 안에서만. 루트 `tsconfig` · eslint · vitest 는 이미 `apps/**` 를 빼고 있어 지금 웹 검사 · 빌드에 영향 없음 — 이 제외를 지우지 않는다.
  2. 공용 코드를 `packages/` 로 옮기지 않는다(i18n · DB 타입 · 날짜 · 순수 lib). 필요하면 R2 시작 때 사용자 확인 뒤 한 번에. 그 전엔 시험판 안에서 따로 둔다.
  3. `src/**` · `supabase/**` · 루트 `package.json` · `ios/` · `android/`(지금 Capacitor 앱)를 건드리지 않는다. 메시지 API 같은 서버 일은 R2 에서 등록(`foldy-team claim`) 뒤 pms-plan 과 겹침 확인.
  4. 규칙 문서(CLAUDE.md · 05 · 21 · 16 · 에이전트) 전환과 `/mobile` 웹 동결은 하지 않는다. 손님 메시지 웹 동결만 R3-CS 시작 때(§4-1), 나머지는 0단계 끝 확인 뒤 R2 에서 한 번에.
  5. 시험판도 화면 글자는 ko · ja · en 함께(가짜 대화 내용 빼고), 회사 것(건물 · 이름)을 박지 않는다.
- [ ] R1 시험판(1주) — 홈 위젯(iOS · Android) · 백그라운드 위치 · 지오펜스(근무 시간만 · 시험 기기만 — 직원 기기는 처리방침 개정 · 다시 동의 뒤, planning/23 §6-2) · 판매 캘린더 한 화면 성능 · Supabase 로그인. 안 되면 planning/23 다시 결정
- [ ] R2 바닥(2~3주) — 모노레포 `packages/`(타입 · zod · i18n · 순수 lib) · API 층 + Bearer(0-G 회사 권한 · 0-F 선택 회사 그대로) · 로그인은 우리 API 경유(잠금 · 2단계 인증) · 네이티브 Google · Apple 로그인 · 중립 앱 id · 앱 셸(탭 · FAB · 시트 · 3폭) · **규칙 문서 전환**(CLAUDE.md · 05 · 21 · 16 · 에이전트, planning/23 §7) · `/mobile` 웹 동결 시작 · 두 회사 시험
- [ ] R3 첫 앱(2~3주) — 근태(위치) · 홈 · 위젯 · 푸시(알림 일괄과 함께 — 24 N6 Expo 토큰 등록) · 남은 화면은 웹 임베드 · TestFlight · Play 내부 테스트
- [ ] R4 화면 이식(2~3개월) — 기능 묶음별. 1단계 이후 새 모바일 화면(AI 넘긴 일 대기함 · KB 등)은 RN 에서만
- [ ] R5 `/mobile` 웹 은퇴 · Capacitor 앱 은퇴(대체 수단 기간은 그때 결정)
- [ ] **그 뒤 — 다운로드 사이트 · 데스크톱**(2026-12-09 결정, planning/23 §12 · 17 W7~W9): 대시보드는 웹 그대로. 직원 앱 스토어 공개 뒤 공개 사이트 다운로드 화면(스토어 링크 + 「브라우저에 설치」) → 설치 파일이 실제로 필요해지면 Electron. Store 게시자 중립 계정은 5단계 중립 앱 id 와 함께

### 1단계 — 주력 ① AI 손님 응대 (대) · 문서 51

설계 원본: 문서 51(§9 단계 배치). 시작 전에 상세 설계 · 사용자 확인(Rule 8). 외부 AI 제품 검토(Q12)는 어댑터(§5)로 나중에 꽂을 수 있게.
- [ ] 개인정보 가리기 함수 하나(지금 저장용 · 전송용 두 곳) · 어댑터 한 겹(모델 · 임베딩 · 번역 · 외부 도구)
- [ ] `ai_runs` 조직별 비용 · 한도 — 지금 `guest_reply_assist_cost_since` 는 조직 인자가 없음(모든 회사 합)
- [ ] **AI가 넘긴 일 대기함(`ai_handoffs` + 화면)** — 가격 · 체크인도 같은 것을 씀. 알림은 일괄 작업 때
- [ ] 지식베이스 표 · 편집 화면(권한 키 가진 직원만, 집주인 · 알바 제외) · 세팅 마법사 · 과거 대화 가져오기 → KB 후보 승인 — 시안 ③ 결정 1~32 확정(2026-12-15, 51a §10), 구현 전
- [ ] 근거 보이는 초안 · 메시지 출처 칸(자동 안내 · 사람 · AI 초안 · AI 자동) · 검토 기록 · 「성과」 화면 하나(대표 숫자 · 품질 · 그림자 비율 · 사용량) — 외부 도구 표시는 F23 끄기로 합침 · 다른 회사용 평가 세트 자동 생성은 나중(51 §12-13)
- [ ] 지시문 · 모델 바꿀 때 채점 세트 다시 돌리기 — 위험 답 1개면 내보내지 않음(51 §12-13 #13)
- [ ] 권한은 단계로: 매니저 `guest_messages.reply` · 어드민 +`guest_messages.manage`(끄기 매니저 · 켜기 어드민, 51 §2)
- [ ] 우리 회사 지시문 · 문구를 조직 설정 값으로 옮기기(동작 그대로)
- [ ] 매뉴얼 넣기(F18 — **2026-12-15 시안 ③ 확정: 세 층 가져오기 + 참고 자료, 51a §10 · 묶음 E1 Beds24 → E2 참고 자료 → E3 확장, 구현 전**) · 넘긴 일 → 「다음부터 AI 가 답하게」(F19) · 빈 주제 목록 · KB 커버율(F21)
- [ ] 운영 데이터로 답하기 초안(F20 — 청소 상태 · 수리 업무 · 분실물, 자동 금지는 유지)
- [ ] 자연스러운 답장(F22 — 말투 프로필 · 팀 서명 · 금지 표현 · 1~4분 기다리기 · 묶기 · 여러 질문) · 시험 채팅창(F27)
- [ ] 켜고 끄기(F23 — 회사 · 건물 · 채널 · 주제 · 대화 · 시간표, PC · 앱 · Slack) · 꺼짐 · 넘김 알림(F24, 문서 24 위에) · 대기함 「맡기」 = 알림 「확인」 · 비용 한도 80% · 100% 알림(문서 24 사건 줄 추가) · 대시보드 알림은 대시보드로만
- [ ] 사진 읽기 — 여권 장수만, 회사 동의 뒤(F26)
- [ ] AI 비서 유라 「유라에게 묻기」 채팅 — 시안 확정(2026-12-15, 51 §6-3): 채팅 틀 + 1단계 읽기 · 답, 구현 전. 다음 기획: 가격 조정 · 외부 연동 · 정기 보고 · 「유라 전체 기획」 문서
- [ ] 그림자 모드 — 보내지 않고 사람 답과 맞춰 주제 · 건물별 맞은 비율 → 자동 켜기 추천(F28) · 빈칸 알림 — 넘긴 질문이 쌓이면 KB 승인자에게(F29, 문서 24 뒤)
- [ ] (1단계 뒤 · 손님 웹과 같이) 손님 안내 페이지 — 공개 KB 항목으로 건물별 다국어 페이지(F30)
- [ ] 끝: 자동 보내기 ②를 우리 회사부터 주제별로(51-Q1 · Q2, Airbnb · Beds24 확인 뒤) — **문서 24 알림 일괄 구현이 끝나야 켤 수 있음**(51 §12-5)

**1단계 전에 지금 하는 일 (코드 없음, 2026-12-11)**
- [x] 우리 회사 정책 정리표 엑셀 만듦(2026-12-11, 운영 DB 읽기만 · 건물 9 × 17주제 = 153줄 · 같은 날 12개월 전수로 다시 셈 — 일치 112 · 근거 부족 35 · 정책 변경 3 · 엇갈림 ⚠ 3, 레포 밖 파일)
- [ ] 운영팀이 정답 칸 채우기 — 1단계 KB 첫 항목(51 §12-8). 먼저 볼 것: 오쿠보 A · B · C 늦은 체크아웃 요금(안내문 3,000/6,000엔 vs 48 §8-9 결정 2,000/4,000엔) · 짐 맡기기 「18시까지 무료, 이후 1,000엔」 전 건물 확정 여부 · 청소 · 수건 무료/유료 조건 · 오쿠보 B 여권 사진
- [x] 기준 숫자 재기 — 첫 답 시간 · 주제 분포 · 처리율(운영 DB 읽기만, 51 §12-6) — 2026-12-11 잼: 첫 답 중간값 24분 · 밤 144분 · 안내문 76%
- [x] 법 · 채널 규칙 조사(2026-12-13, 51 §12-12) — AI 고지 필수(첫 AI 답 한 줄, 51-Q4 다시 확정) · R1~R12 · 열린 일: Anthropic · Airbnb · Beds24 · Booking 문의, 변호사 확인
- [x] 상세 설계 전 기능 정리(2026-12-14, 51 §12-13) — 뺌 1 · 미룸 1 · 줄임 2 · 합침 3 · 빠진 것 8. 화면 PC 6 + 모바일 2(모바일 KB · 세팅은 RN 앱에서). 플랫폼 비상 스위치 화면은 0-G 운영자 화면에
- [x] Voyage 학습 꺼짐 확인(2026-12-13) · 고객 1번 Airbnb 추가 규칙 여권 근거 있음(2026-12-14 사용자 확인)
- [x] 1단계 상세 설계 — **문서 51a 컨펌(2026-12-14, D1 ~ D4 추천대로)**: 새 키 없음 · 표(기존 칸 4 · 새 표 11) · 흐름 · 묶음 A~H · 시험 9 · 정할 것 D1~D4
- [ ] 다음: 시안 ① 메시지함 초안 · ② 대기함(UX 제안 먼저) · 구현은 묶음 A · B 부터(화면 없음)
- [x] 묶음 A(가리기 한 곳 · 어댑터 · 0-F) · B(마이그레이션 `202612260101` ~ `0103` · RLS · 타입 · 출처 칸) 구현 — 2026-12-14, 커밋 전 · 로컬만 적용
- [x] 채점용 문제 세트 300문제 · 채점 기준(2026-12-11, 운영 DB 읽기만 · id 와 요지만 · 레포 밖 파일, 51 §12-11). 다른 회사용 만들기는 1단계 F14

### 2단계 — 예약 정리 + 집주인 기본 (대) · 문서 52

설계 원본: 문서 52(§8). 1단계와 영역이 달라 작업 트리 둘로 나란히 갈 수 있다.
- [ ] 예약 정리 — `raw_payload` 에만 있던 인원 · 연락처 · 채널 · 금액을 칸으로, 객실 FK(방 id), 문의 · 요청 상태(지금 `confirmed` 로 저장), 백필
- [ ] B-1 집주인 · 연락처 · 계약(수수료 방식 · 맡은 일 = Q16 · Q17 설정) · 숙소 연결 · 관리자 화면
- [ ] B-2 월 정산서 — 계산 · 비용 줄 · 흐름 · 잠금 · Excel + PDF (세무사 확인 표시 항목 대조)
- [ ] B-3 집주인 화면(`/portal`) + 집주인 RLS 시험
- [ ] B-4 새 숙소 받기 점검표 · 내보내기
- [ ] **리포트 1차(문서 55, 2026-12-02 사용자 요청)** — 측정값 × 기준일(숙박일 · 체크인일 · 체크아웃일 · 예약일) × 묶음 × 필터 고르기 하나 + 이름 붙은 리포트 목록, 운영 목록 · 가동률 · 매출 · OTA · 나라별, Excel + PDF. 정산서(B-2)와 같은 계산 함수. **가동률 · 매출 먼저**, 정의(금액 · 세금 · 수수료 · 취소 · 분모 · 비교 · 태그 묶음)도 회사가 고르게(55 §2-5, 55-Q2 답 2026-12-02)
- [ ] 설계 컨펌 · 구현 · 검사 · 커밋 · 푸시 · 운영 마이그레이션

### 3단계 — 주력 ② AI 가격 (대) · 문서 53

설계 원본: 문서 53(§9) · 문서 50 §8. PriceLabs 에 물을 것(Q11 · PL-1~6)은 갈래 2 전에.
- [ ] 갈래 1 가격 주인(PriceLabs 없이) — 날짜 × 객실 주인 규칙 · 판매 캘린더 쓰기(`beds24_price_jobs`) 앞 잠금 · 충돌 찾기 · `price_change_logs` 출처 칸 · 캘린더 표시
- [ ] 갈래 2 MVP — 리스팅 ↔ `rooms` 짝짓기 · 조직별 키(Vault, `integration_connections` provider=pricelabs) · 추천가 vs 지금 가격 · 근거 · 날짜 덮어쓰기 · 최소 · 최대 · 바꾼 기록
- [ ] 갈래 3 보고 — 매출 영향 · 집주인 정산서 · 화면에 표시(2단계 위에)
- [ ] 설계 컨펌 · 구현 · 검사 · 커밋 · 푸시

### 4단계 — 주력 ③ 셀프 체크인 제품화 (중~대) · 문서 54

설계 원본: 문서 54(§8). 0-D 없이 시작하지 않는다.
- [ ] 지역별 법 규칙표(도쿄 줄 먼저, 줄마다 변호사 확인 표시) — 본인 확인 방식 · 명부 칸 · 보관 기간. 지역 최저선이 조직 설정보다 이김
- [ ] 출입 번호 비밀 칸(Vault) · 번호 보기 기록 · 번호마다 손님용/직원용 · 번호 전달 규칙(54-Q4)
- [ ] 회사에 박힌 것(숙소 이름 · 열쇠함 규칙 · 브랜드 · 언어) 데이터로 · 기기 등록 조직별 · 새 조직 공개 링크는 무작위 id
- [ ] 세팅 마법사(**묶음 F1 — 2026-12-16 구현 · 검사 끝, 운영 DB 적용 · 배포 2026-12-17, 51a §12** · 동의 거두기 · 회사 AI 멈추기/다시 켜기 **2026-12-17 구현 끝 · 독립 검사 지적 고침 · 운영 DB 적용 · 배포 2026-12-17(`647db465`), 51a §12-4**) · 우리 회사 옮기기(F2) · 감사 로그 · 보관 기간 중 체크인 몫(5단계에서 당김)
- [ ] 뒤: AI 링크 보내기 · 대기함 · 내보내기 · 집주인 보기(1 · 2단계 뒤)

### 5단계 — 판매 준비 (대) · 법무는 지금부터 나란히

개인정보 가리기 · 감사 로그 · 2단계 인증 · 보관 기간은 운영대행(B)에도 필요해서 1~4단계 안에서 각 몫을 먼저 한다. 여기서는 공용으로 마무리한다.

**법무 (흐름 B)**
- [ ] 변호사 질문 목록 전달(문서 50 Q10) — 전기통신사업 신고 · 해외 재위탁 · 얼굴 데이터 · 약관
- [ ] 이용약관 · 개인정보 처리방침 · 위탁 계약(DPA) · 하위 처리자 목록(나라 표시)
- [ ] AI 업체 학습 안 함 · 보관 안 함 약정 확인, 여권 · 재류카드 이미지는 AI 로 안 보냄 확인
- [ ] 유출 통보 절차(24~72시간) 문서

**가입 · 운영 장치**
- [ ] 가입 마법사 — 회사 정보 · Beds24 연결(초대 코드 / 파트너) · 웹훅 넣기 안내(스크린샷) · 건물 · 직원 초대
- [ ] `entitlements`(플랜 · 객실 한도 · 기능 · AI 예산) 서버에서 막기
- [ ] AI · 번역 · LiveKit · 저장소 조직별 사용량 · 한도
- [ ] 지울 수 없는 감사 로그(0-G 표 위에)
- [ ] owner · admin 2단계 인증(TOTP)
- [ ] 크론 조직별 큐(`SKIP LOCKED`) · 실패 격리 · 로그 · Sentry 에 조직 id — 출퇴근 알림 · 할 일 알림 · 손님 메시지 자동 안내부터

**정리**
- [ ] 저장소 — `announcement-images` 비공개 · `getPublicUrl` 남은 곳(`complaints.ts:388 · 416` · `bug-reports.ts:157` · `board.ts:87` · `request-image-upload.ts:59`) · 조직별 용량
- [ ] 보관 기간 조직별 · 기록 종류별 설정(명부 3년 · 청구 7년 등 법정 최소 아래로는 못 내림)
- [ ] 앱 id 바꾸기(Q8 확정 — 회사 이름 뺌 · RN 앱은 R2 에서 처음부터 새 id 로 만들 수 있음, 문서 planning/23) · Microsoft Store 게시자 개인 계정 → 중립 회사 계정(17 W7) · [?] 중립 브랜드 · 도메인(메모리 `domain-migration-pending`)
- [ ] 채용 Firestore(`haru-recruit`) 조직 설정으로, `/support` · `/legal/*` 플랫폼 / 회사 연락처 분리
- [ ] 초대 코드 시도 제한을 DB 로(`invite-attempt-limiter.ts:10`), `profiles_phone_number_unique` 전역 제약 재검토

**인프라 (흐름 D)**
- [x] Supabase 지역 — 일본(Q9, 12-02) · [ ] PITR · 조직별 내보내기 / 복원 절차 + 연습 한 번
- [ ] Vercel Pro · 함수 지역 hnd1
### 6단계 — 시범 고객 (A, 중) · 무료


- [?] 후보 3~5곳 · 지역 · 시작 시기(Q7)
- [ ] 회사마다: 가입 → Beds24 연결 → 웹훅 확인 → 직원 초대 → 첫 주 동기화 · 화면 확인
- [ ] 시범 고객 기록 — 회사별 · 주 1회 피드백 줄(아래)
- [ ] 7단계 이후 우선순위 다시 정하기(사용자와)

시범 고객 기록:
- (아직 없음)
### 7단계 — 객실 마스터 · 설정 화면 (대)

3단계의 리스팅 짝짓기 최소분은 3단계에서 먼저 했다 — 여기서 객실 마스터로 옮긴다.

- [ ] 설계 — 객실 유형 · 호실 · 인원 · 침대 구성(Beds24 `featureCodes` 코드표 확인) · 편의시설 · 크기 · 정렬
- [ ] 설계 컨펌
- [ ] Beds24 에서 가져오기 + Foldy 에서 고쳐 Beds24 에 쓰기 · 되읽어 확인(문서 33 쓰기 계약, properties 는 Beta → 기능 스위치 뒤), API 로 안 되는 항목(사진 · 새 가격 규칙)은 안내
- [ ] 객실 편집 화면(PC + 모바일 보기), 권한 · RLS
- [ ] 검사 · 커밋 · 푸시 · 운영 마이그레이션
- [ ] 설정 화면 — 요금제 · 정책(체크인 시각 · 취소) · 세금 · 채널 매핑

### 8단계 — 청구 · 영수증 (대, D1) · 도쿄 숙박세 기한 2027-04-01

8단계가 기한보다 늦으면 숙박세 규칙표만 앞당긴다. 집주인 수수료 청구서도 여기서(문서 52 §4-7).

- [ ] 설계 — 청구 항목 · 결제 · 보증금 · 환불(Beds24 `invoiceItems` 는 Alpha — 원본은 Foldy), 금액 정수, 발행본은 고치지 않고 취소 · 재발행
- [ ] 숙박세 규칙표(지역 × 시설 종류 × 적용 시작일, 정액 · 구간 · 비율 · 면세 기준 · 끝자리) — 도쿄 3%(100엔 아래 버림 · 13,000엔 미만 면세 · 숙박일 기준) · 교토 · 오사카 · 홋카이도+삿포로 · 후쿠오카 · 센다이 · 입탕세, 분기마다 총무성 목록과 대조
- [ ] 적격(간이)청구서 · 영수증 PDF(T+13 · 세율별 합계 · 세율마다 한 번 끝자리 · 숙박세 따로 적기), 반환 청구서, 7년 보존 · 전자장부 검색(날짜 · 금액 · 거래처)
- [ ] `/admin/ops/ledger` 빈 자리는 지움(52-Q14), 청구 화면 이름은 Q2 답 뒤
- [ ] 리포트 2차(문서 55) — 청구일 · 결제일 기준 · 청구 · 결제 · 미수 · 청구서 목록 · 청구 · 결제 기록
- [ ] 설계 컨펌 · 구현 · 검사 · 커밋 · 푸시 · 운영 마이그레이션
### 9단계 — 유료 판매 (A, 대)


- [ ] Foldy 회사 T번호 등록 → Stripe JP TRN · 구독(객실 수 · 은행 이체 · `send_invoice`) · 연체 처리
- [ ] 앱 스토어 제출 — 앱 안 구매 · 가격 링크 없음(3.1.3(c)), 네이티브 기능(4.2), 앱 안 계정 삭제(5.1.1(v)), 심사용 시범 조직
- [ ] 테넌트 콘솔 · 동의 기반 대리 보기
- [ ] 해지 흐름 — 내보내기 → 읽기 전용 유예 → 삭제
- [ ] 상태 페이지 · 장애 연락 · SLA(최선 노력 99.5%) · 메일 도메인(DMARC)
- [ ] 외부 침투 테스트 · 보안 체크시트 답변 묶음 · 10곳 규모 크론 부하 시험
- [ ] AI 요금 · 한도를 요금제에, 조직 키(BYOK), 다른 회사 자동 답장(문서 51)

### 10단계 — 신고 지원 (중)


- [ ] 민박 180일(4/1 정오 기준) · 정기 보고(짝수 달 15일까지) CSV
- [ ] 숙박세 신고 보고서(월별)
- [ ] 명부 종이 출력
### 나중

- [ ] PriceLabs 직접 연동(문서 50 §8 안 B · IAPI) — 파트너 조건 확인 뒤 · Revenue Estimator(P10)
- [ ] 완성형 AI 답장 도구 제휴(Q12 답에 따라)
- [ ] 세계 판매 — GDPR · 통화 · 나라별 세금 · 공휴일
- [ ] ISMS · P마크 · SOC2 — 고객 요구 때
- [ ] SAML SSO · 조직별 서브도메인 · 큰 고객용 전용 DB

---

## 5. Beds24 마켓플레이스 대응 — 심사 때 물을 것 (Q3)

답이 오면 `[x]` 와 날짜 · 답 요약을 적고, 설계에 영향이 있으면 문서 17 · 50 을 같은 작업에서 고친다.

- [ ] 1. `organization` 헤더에 이름을 넣나, 토큰을 넣나 (yaml 과 wiki 가 다름)
- [ ] 2. `/organizations/users` 지금 쓸 수 있나(yaml 「Coming soon」) · 크레딧 · 연동 켜고 끔 신호
- [ ] 3. 파트너 토큰 호출 크레딧은 고객 계정 · 우리 쪽 중 어디서 빠지나, 파트너 한도 올리기
- [ ] 4. 고객이 연동을 끄거나 객실 유형을 빼면 접근은
- [ ] 5. 허용될 기능 · 범위(bookings · personal · financial · inventory · properties · channels · messages)
- [ ] 6. 웹훅 주소를 API 로 설정할 수 있나, 웹훅 서명이 있나
- [ ] 7. 고객이 Foldy 연동에 €0.65 연결비를 내나
- [ ] 8. 파트너 수수료 · 수익 배분 · 등록 자료 · 브랜드 규칙
- [ ] 9. 파트너 DPA · 하위 처리자 조항
- [ ] 10. 파트너용 시험 계정 · 샌드박스
- [ ] 11. Alpha 엔드포인트(invoices · channels) · 사진 업로드 계획
