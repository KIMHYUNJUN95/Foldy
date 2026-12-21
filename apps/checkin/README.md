# foldy-checkin

셀프 체크인 손님 웹 + 서버 API. Foldy 와 **따로** 빌드 · 배포한다(Vercel 프로젝트 `foldy-checkin`, Root Directory `apps/checkin`). Vercel 에서는 루트 고정을 끄고 webpack 으로 빌드한다(`next.config.ts` · `vercel.json`, 이유는 `docs/engineering/16` §7).

- 설계: `docs/engineering/16-self-checkin-technical-design.md` · 요구: `docs/product/44-self-checkin-prd.md`
- DB: 같은 Supabase 의 `checkin` 스키마(`supabase/migrations/202611020001_checkin_schema.sql` 외, 운영 적용 2026-11-10)
- 건물: 건물 이름 맞추기 · 방 이름 규칙 · 열쇠 보관함 공개 · 셀프 체크인 켬/끔 · 화면의 건물 이름은 코드가 아니라 회사별 `public.buildings` 줄에서 읽는다(`src/lib/buildings/`, 출입 번호를 내보내는 곳은 캐시 없이 · 화면 이름은 회사 하나 60초 캐시 · 읽기 실패는 오류(화면 이름만 비움)). 메인 앱 코드는 가져오지 않는다. 시험은 고객 1번 건물 fixture(`src/lib/__tests__/fixtures/`)로 옛 규칙과 같은 결과인지 본다. — `docs/engineering/16`
- 손님 주소: `/p/<손님 링크 id>` — 링크 id(`public.buildings.guest_link_id`, 모든 회사를 통틀어 하나)가 회사와 건물을 정한다(`src/lib/buildings/link.ts`, 캐시 없음). 없는 id 는 404, 닫힌 링크(다시 만들어 버린 id · 보관한 건물 · 셀프 체크인을 끈 건물)는 회사 · 건물을 밝히지 않는 안내 화면. 예약 찾기(`/api/guest/claim`)도 링크 id 로 회사를 정하고 예약 · 잠금 키를 그 회사로 좁힌다. 한 IP 가 10분 안에 **없는 주소**를 20번 열면 그 IP 는 잠시 없는 · 닫힌 주소를 더 확인하지 못한다 — 열린 주소는 그대로 열리고, 닫힌 주소는 세지 않는다(공용 와이파이 손님이 같이 막히지 않게. IP 원문은 저장하지 않는다). **배포 전제:** 손님 IP 는 `x-forwarded-for` 의 첫 값으로 읽는다 — Vercel 이 이 헤더를 자기 값으로 덮어쓰는 것에 기댄다. 헤더를 그대로 넘기는 프록시 뒤에 두면 손님이 IP 를 꾸밀 수 있어 횟수 제한이 뚫린다(그런 배포에서는 프록시가 헤더를 덮어쓰게 한다). 링크 다시 만들기는 메인 앱 「설정 › 숙소 정보」에서(어드민 단계)
- CI: `.github/workflows/ci.yml` 의 `checkin` 작업이 이 폴더에서 `npm test` · `npm run lint` · `npm run build` 를 돌린다
- 환경 변수(서버 전용): `SUPABASE_URL` · `SUPABASE_SERVICE_ROLE_KEY` · `LIVEKIT_URL` · `LIVEKIT_API_KEY` · `LIVEKIT_API_SECRET`(직원 통화, 없으면 호출이 `unconfigured`, 운영 URL 은 `wss://` 필수)

```bash
cd apps/checkin
npm install
npm run dev     # http://localhost:3100/p/<손님 링크 id>
npm run lint && npm run test && npm run build
```
