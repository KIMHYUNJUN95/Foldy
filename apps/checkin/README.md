# foldy-checkin

셀프 체크인 손님 웹 + 서버 API. Foldy 와 **따로** 빌드 · 배포한다(Vercel 프로젝트 `foldy-checkin`, Root Directory `apps/checkin`). Vercel 에서는 루트 고정을 끄고 webpack 으로 빌드한다(`next.config.ts` · `vercel.json`, 이유는 `docs/engineering/16` §7).

- 설계: `docs/engineering/16-self-checkin-technical-design.md` · 요구: `docs/product/44-self-checkin-prd.md`
- DB: 같은 Supabase 의 `checkin` 스키마(`supabase/migrations/202611020001_checkin_schema.sql` 외, 운영 적용 2026-11-10)
- 건물: 건물 이름 맞추기 · 방 이름 규칙 · 열쇠 보관함 공개 · 셀프 체크인 켬/끔 · 화면의 건물 이름은 코드가 아니라 회사별 `public.buildings` 줄에서 읽는다(`src/lib/buildings/`, 출입 번호를 내보내는 곳은 캐시 없이 · 화면 이름은 회사 하나 60초 캐시 · 읽기 실패는 오류(화면 이름만 비움)). 메인 앱 코드는 가져오지 않는다. 시험은 고객 1번 건물 fixture(`src/lib/__tests__/fixtures/`)로 옛 규칙과 같은 결과인지 본다. `/p/<건물>` 주소의 키 목록(`src/lib/building-key.ts`)만 아직 코드에 있다(0-D ⑤ S3-3 에서 손님 링크 id 로 바꿈) — `docs/engineering/16`
- 환경 변수(서버 전용): `SUPABASE_URL` · `SUPABASE_SERVICE_ROLE_KEY` · `LIVEKIT_URL` · `LIVEKIT_API_KEY` · `LIVEKIT_API_SECRET`(직원 통화, 없으면 호출이 `unconfigured`, 운영 URL 은 `wss://` 필수)

```bash
cd apps/checkin
npm install
npm run dev     # http://localhost:3100/p/<건물>
npm run lint && npm run test && npm run build
```
