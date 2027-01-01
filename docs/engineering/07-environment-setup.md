# Environment Setup

## Purpose

This document defines environment variables and external service setup needed for Foldy.

Do not store real secret values in Markdown files.

## Security Rule

Never commit:

- Supabase service role key
- OAuth client secrets
- Beds24 API keys/secrets
- Web Push private keys
- Any production secrets

Use `.env.local` for local development and Vercel environment variables for deployment.

## Environment Files

Expected local file:

```txt
.env.local
```

Current local status:

- `.env.local` exists locally and is ignored by Git.
- All three Supabase variables are configured locally.

Example file to create later:

```txt
.env.example
```

`.env.example` should include variable names only, with placeholder values.

## Supabase

Required variables:

```txt
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
```

Current project URL:

```txt
https://sspdgzkytkpmquqsfaup.supabase.co
```

Usage:

- `NEXT_PUBLIC_SUPABASE_URL`: browser/client Supabase URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`: browser/client anon key
- `SUPABASE_SERVICE_ROLE_KEY`: server-only admin operations

Important:

- Never expose `SUPABASE_SERVICE_ROLE_KEY` to client code.
- Use service role only in server-only code paths.

Implementation note:

- Supabase clients are initialized lazily so `next build` can run before real environment values are available.
- Browser client uses only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
- Server/service clients must not be imported into client components.

Auth 시도 제한 (2026-11-26, `202611260005`):

- 로그인 · 가입 · 확인 메일 다시 보내기 · 비밀번호 재설정은 앱이 먼저 `public.auth_attempts` 로 센다(`src/lib/auth-attempt-limit.ts`). 기존 `SUPABASE_SERVICE_ROLE_KEY` 로 부른다(2026-12-02 부터 보안 문자 키 2개 추가 — 아래).
- 마이그레이션이 없는 환경(로컬 등)에서는 함수 호출이 실패해 fail open(로그 `[auth-attempt-limit]` 만)으로 동작한다.
- Supabase 대시보드 Auth → Rate Limits 의 「IP Address Forwarding」(`Sb-Forwarded-For`)은 앱이 아직 쓰지 않는다. 쓰려면 비밀 키(`sb_secret_…`) 전용 Auth 클라이언트가 필요해 결정 대기(`05-rls-permissions.md` 같은 날 항목).

로그인 계정 잠금 · 보안 문자 (2026-12-02, `202612020005`):

- `NEXT_PUBLIC_TURNSTILE_SITE_KEY` · `TURNSTILE_SECRET_KEY` — Cloudflare Turnstile. 같은 계정이 1시간 안 3번 틀리면 로그인 화면에 보안 문자가 뜨고, 우리 서버가 확인한다.
  로컬(NODE_ENV ≠ production)에서 비워 두면 Cloudflare 「항상 통과」 시험 키를 쓴다. **운영 · 미리보기(Vercel)에는 둘 다 넣는다** — 비밀 키가 없으면 보안 문자 단계에서 로그인이 막힌다.
  Cloudflare 대시보드 위젯에 허용 도메인(운영 주소 · 미리보기 주소 · 로컬은 시험 키라 필요 없음)을 넣는다.
  직원 앱(React Native)의 보안 문자 화면 `/auth/app-captcha` 도 같은 두 키를 쓴다(새 환경 변수 없음, 2026-12-23 R2-2). 앱은 이 화면을 우리 주소로 열기 때문에 허용 도메인도 그대로다. 운영에서 사이트 키가 없으면 화면이 멈추지 않고 안내 문구와 `captcha-error` 신호를 낸다.
  앱 안 웹 화면 모양을 로컬에서 보려면 브라우저 UA 끝에 ` FoldyStaff/1.0.0` 을 붙여 `/mobile` 을 연다(탭 바 · 메뉴 서랍 · 레일이 사라진다). 앱이 레일을 그릴 때의 모양은 콘솔에서 `document.documentElement.setAttribute("data-staff-app-nav","rail")`. 신호까지 보려면 `window.ReactNativeWebView = { postMessage: console.log }` 를 먼저 넣는다.
  새 앱에서는 서비스 워커를 등록하지 않고 있던 것은 해제 + 캐시 삭제한다(웹 푸시도 시도하지 않음, 2026-12-23). 서비스 워커 등록은 `NODE_ENV=production` 에서만 돌아 개발 서버로는 볼 수 없다 — 확인은 운영 빌드나 실제 앱에서 한다(기기에 옛 서비스 워커가 남아 있으면 첫 화면이 한 번 다시 읽힌다, `sessionStorage` `foldy.staffApp.swReloaded`). 이름 정보 · 카드 등록 안내의 「나중에」는 새 앱에서만 `localStorage` 의 `foldy.identityPrompt.dismissed:<사람>:<회사>` · `foldy.idCardPrompt.dismissed:<사람>:<회사>` 에 적힌다(브라우저는 전과 같이 `sessionStorage`).
- 잠금 안내 메일 · 「비밀번호를 잊었어요」 메일 모두 Supabase 「Reset password」 템플릿을 그대로 쓴다(서비스 클라이언트 · implicit 흐름). 링크가
  `/auth/callback?flow=recovery…` 로 돌아오므로 Supabase Auth → URL Configuration 의 Redirect URLs 에 운영 주소 `/auth/callback` 이 있어야 한다(기존 재설정과 같음).
- **`SUPABASE_SERVICE_ROLE_KEY` 를 바꾸면(교체 · 유출 대응) 모든 로그인 잠금 · 시도 세기가 초기화된다.** 시도 기록 해시 키가 그 값에서 파생되므로
  지난 줄 · 잠금이 새 해시와 맞지 않는다 — 잠긴 계정이 모두 풀린 것과 같다. 교체 뒤 필요하면 관리자가 의심 계정을 다시 살핀다.
- 👤 **로그인 잠금 Access Token 훅 켜기**(마이그레이션 `202612020005` 적용 **뒤**, 코드 배포 뒤): Supabase 대시보드 → Authentication → Hooks →
  「Custom Access Token」 추가 → 종류 **Postgres** → 스키마 `public` · 함수 `auth_lock_access_token_hook` → 켜기. 켜면 잠긴 계정은 Supabase Auth 를
  바로 불러도 토큰을 못 받고, 잠길 때 열려 있던 세션도 다음 갱신(약 1시간 안)에 끝난다. 켠 뒤 확인: 잠기지 않은 계정으로 로그인 · 새로 고침이 그대로 되는지.
  **되돌리기**: 같은 화면에서 훅을 끄면 바로 예전처럼(앱 잠금만) 동작한다 — 함수 · 표는 그대로 둬도 된다. 훅은 안에서 오류가 나면 통과시키므로(fail open)
  훅 고장으로 모두 로그인 못 하는 일은 없지만, 이상하면 먼저 끈다.

## App URL

Required variables:

```txt
NEXT_PUBLIC_APP_URL=
```

Guest check-in app origin (2026-12-21, PMS 0-D ⑤ S3-3):

```txt
CHECKIN_APP_URL=https://checkin.example.com
```

- 서버 전용. 손님 체크인 앱(`apps/checkin`)이 배포된 주소 — `http(s)://` 로 시작, 끝의 `/` 없이.
- **메인 앱 Vercel 프로젝트에 넣는다**(체크인 앱 프로젝트가 아니다). 「설정 › 숙소 정보」 건물 패널이 이 값으로 손님 체크인 링크 `<주소>/p/<링크 id>` 를 만든다(`src/app/admin/settings/properties/page.tsx`).
- 비어 있으면 화면은 경로(`/p/<링크 id>`)만 보여 주고 「복사」 버튼을 숨긴 채 「손님 링크 주소가 아직 준비되지 않아 복사할 수 없어요. Foldy 지원팀에 문의해 주세요.」 안내를 띄운다(Foldy 운영 쪽 설정이라 고객 어드민에게 설정하라고 하지 않는다). 링크 다시 만들기 · 체크인 앱 동작에는 영향 없음.
- 플랫폼 값 하나(모든 회사 공통). 회사별 도메인이 생기면 회사 설정으로 옮긴다.

Examples:

```txt
http://localhost:3000
https://stay-ops-two.vercel.app
```

프로덕션 도메인은 `stay-ops-two.vercel.app` 이다(2026-09-09 확인). 예전 문서에 있던
`stayops.vercel.app` 은 이 프로젝트에 연결된 적이 없다.

Usage:

- Auth redirects
- Invite links
- PWA metadata if needed

### 린트 범위 — 세션 작업 트리 제외 (2026-11-01)

`eslint.config.mjs` 의 `globalIgnores` 에 `.claude/**` 를 둔다. 세션별 작업 트리(`.claude/worktrees/*`)는 저장소 사본과
각자의 `.next` 를 품고 있어서, 본 저장소에서 `npm run lint` 를 돌리면 그 안까지 검사해 29만 건으로 실패했다.
`ios/**` · `android/**` · `.handoff/**` 와 같은 이유로 뺀다 — 앱 코드 검사 범위는 그대로다.

### Local Dev Tools

Optional local-only gate:

```txt
ENABLE_LOCAL_DEV_TOOLS=
```

Usage:

- Set to `true` only in `.env.local` when a localhost-only maintenance endpoint is needed.
- Do not set it in production or staging.
- It does **not** provide a test-login shortcut; QA now signs in with real Google/email accounts.

#### Sample data — linen returns (`scripts/dev/seed-linen-returns.js`)

Creates sample 린넨 반품 records so `/admin/linen-return` has something to look at. It reads the
organization's real building catalog, active `linen_items`, and active members, then writes records
across the current Tokyo month plus two in the previous month (for range-filter checks). Notes are
prefixed with `[샘플]` so seeded rows are easy to spot and delete from the console. Photos are not
seeded (they would need real storage objects). Uses `SUPABASE_SERVICE_ROLE_KEY` — **local only**.

```bash
node scripts/dev/seed-linen-returns.js                  # dry run (prints the plan, writes nothing)
node scripts/dev/seed-linen-returns.js --apply          # first organization
node scripts/dev/seed-linen-returns.js --apply --org <organization_id>
```

Delete seeded rows from the console UI (삭제 → 확인), or by the `[샘플]` note prefix.

#### Sample data — 근태 · 급여 데모 (`scripts/dev/seed-attendance-demo.js`, 2026-10-27)

> **지금 상태(2026-10-27): 비워 둠.** 사용자 「실제 엑셀데이터랑 데모데이터도 지워줘 · 데모데이터는 나중에 한번에 전부 출시전에 넣을거야」 —
> 「Foldy Demo」 조직의 기록을 전부 지움(조직 · 데모 로그인 계정 7개의 소속만 남김, 사용자가 대시보드 SQL 편집기에서 실행).
> 실제 엑셀 38명은 계정까지 지웠고, 로컬 `.env.demo-real-payroll.json` 도 지웠다. 출시 전에 데모를 다시 넣을 때 아래 스크립트를 쓴다.

근태 · 급여를 처음부터 끝까지 직접 눌러 보기 위한 데이터. **「Foldy Demo」 조직(slug `stayops-review-demo`)에만** 넣는다 —
slug 가 다르면 멈추고, 지우는 범위도 그 조직 + 스크립트의 사람들뿐(실제 Haru 데이터는 건드리지 않음). 운영 DB 에 넣는다(앱이 운영 웹을 띄우므로).

- 로그인 계정 3개: 데모 관리자(owner · 사장 결재) · 데모 전무(전무 결재 · 휴가 승인) · 데모 알바(시급, 본인 화면). 비밀번호는 처음 만들 때
  무작위로 정해 저장소 루트 `.env.demo-accounts`(git 제외, 권한 600)에 적고, 다시 돌려도 그 값을 쓴다.
- **시급 알바 = 실제 급여 엑셀(`新アルバイト給与管理20261009` — 9월 근무분 · 10/9 지급)의 38명만**(2026-10-27 사용자 지시 — 다른 데이터는
  전부 지우고 이 엑셀로, 테스트가 끝나면 전부 지운다). 실제 이름 · 금액이라 저장소에 넣지 않는다:
  `scripts/dev/extract-real-payroll-demo.js` 가 엑셀을 읽어 저장소 루트 `.env.demo-real-payroll.json`(git 제외, 권한 600)을 만들고,
  시드는 이 파일이 있으면 그 사람들을 넣는다. 근무 달은 엑셀 設定 시트 「支給年月」에서 읽는다(세무사용 파일을 두 번째 인자로 주면
  그다음 달분도 만들지만 금액만 있어 시간을 추정하므로 쓰지 않음).
  - 엑셀 그대로: 이름 · 가타카나 · 시급 ① · ②(② 는 달 끝 며칠에 오른 시급) · 분 단위 시간 · 출근 일수 · 調整分 · 残業手当 · 休日出勤(→ 주말수당) ·
    住宅補助(→ 특별수당) · 교통비 · 현금/이체 · 甲乙丙(備考2 — 빈칸인데 원천세가 있으면 甲, 엑셀 수식이 빈칸을 甲 표로 계산). 通勤課税가 있으면 멈춘다(넣을 칸 없음).
    수식 칸(다른 파일 VLOOKUP)은 저장된 결과만 쓴다 — 결과가 없으면 빈칸.
  - 엑셀에 없어 정한 것: 출퇴근 날짜 · 시각(일수 · 분 합계는 원본과 같게 달에 고르게, 9시 전후 출근, 6시간 넘으면 휴식 1시간),
    전화(필수 · 겹치면 안 되는 칸이라 사람 id 로 만든 데모 번호). 계좌 · 생년월일은 넣지 않는다(이체인 사람은 「계좌 없음」 확인 필요).
  - 대조(2026-10-27, 급여 준비 계산 `loadPrepRows` ↔ 엑셀): 38명 課税計 · 교통비 · 일수 · 원천세 일치(1엔 미만을 반올림으로 바꾼 뒤 課税 1엔 차이 4명 — 모두 딱 .5엔, 엑셀 시각값 부동소수 끝으로 .5 를 내림한 쪽이 틀림),
    원천세 합계 103,361엔 = 엑셀 = 세무사 파일. 실수령은 엑셀 10엔 올림 ↔ 1엔 단위로 몇 엔씩, 한 사람은 엑셀 差引支給額 칸에 원천세가 안 빠져 있음.
  - 시드가 넣기 전에 사람마다 일수 · 분이 원본과 같은지 따지고, 다르면 멈춘다.
  - 다시 돌리면 예전 가짜 시급 직원 5명(사토 하나 등)과 지금 JSON 에 없는 예전 실제 사람 계정(`stayops.demo.real-*`)의 근태 · 급여 데이터와 소속을 지운다.
- 월급 사무 1명(휴가 견본). 데모 알바는 10월만 근무(9월 합계가 원본과 같게) — 10월 견본(검토 필요 · 수기 입력 · 퇴근 누락 + 정정 요청 · 무효 ·
  시간 정정 요청 · 주말 · 특별 추가수당 · 교통비 대기), 휴가(승인 · 대기), 회사 급여 설정(지급일 10일 · 결재자 · 2026년도 고용보험 5.5‰).
- 넣지 않는 것: 근태 마감 · 결재 · 지급 확인 · 세무사 송부 — 직접 해 보는 단계.

```bash
node scripts/dev/extract-real-payroll-demo.js <급여 엑셀 新アルバイト給与管理…xlsx>   # 실제 사람 JSON 만들기(git 제외)
node scripts/dev/seed-attendance-demo.js           # dry run (계획 + 원본 대조만)
node scripts/dev/seed-attendance-demo.js --apply   # 넣기 — 이미 있으면 그 사람들의 근태 · 급여 데이터를 지우고 다시 넣음(처음 상태로 되돌리기)
```

저장소 루트(`.env` · `.env.local` 이 있는 곳)에서 돌린다. 다시 돌리면 테스트하며 바꾼 마감 · 결재 · 입력도 함께 처음 상태로 돌아간다.

#### 안 끝난 달 마감 — `FOLDY_DEV_ALLOW_OPEN_MONTH_CLOSE` (2026-10-27, 개발 서버 전용)

```txt
FOLDY_DEV_ALLOW_OPEN_MONTH_CLOSE=1
```

- 근태 마감은 원래 끝난 달만 된다(이번 달은 `not_ended`). 데모 데이터는 이번 달에 있어 흐름을 끝까지 못 눌러 보므로, 루트
  `.env.local` 에 위 줄을 넣고 개발 서버를 다시 켜면 이번 달도 마감된다.
- **운영(`NODE_ENV=production`) · Vercel(`VERCEL` 있음)에서는 코드가 무시한다.** Vercel 환경 변수에 넣지 말 것.
- 다 보고 나면 줄을 지우거나 `0` 으로. 문서 24 「끝나지 않은 달은 마감 불가」.

#### 급여 준비 첫 달 앞당기기 — `FOLDY_DEV_PAYROLL_PREP_FROM` (2026-10-27, 개발 서버 전용)

```txt
FOLDY_DEV_PAYROLL_PREP_FROM=2026-08
```

- 급여 준비 · 결재 · 지급 · 출력은 원래 **10월분부터**(`PAYROLL_PREP_START_YM`). 데모 조직의 실제 9월분 급여(위 「근태 · 급여 데모」)로
  마감 → 급여 준비 → 엑셀 · 세무사용을 해 보려면 루트 `.env.local` 에 위 줄을 넣고 개발 서버를 다시 켠다(`payrollPrepStartYm()`).
- 10월보다 앞 달만, `YYYY-MM` 꼴만 받는다. **운영 · Vercel 에서는 코드가 무시한다.** Vercel 환경 변수에 넣지 말 것.
- 데모 조직 화면은 데모 관리자 계정(`.env.demo-accounts`)으로 로그인해서 본다. 다 보고 나면 줄을 지운다.

### Testing the dev server on a phone over any network (Cloudflare quick tunnel)

To open the local dev server on a phone **without** needing the same WiFi (works on cellular too):

1. Start the dev server in WSL: `npm run dev` (binds `*:3000`).
2. Install cloudflared once: download `cloudflared-linux-amd64` to `~/.local/bin/cloudflared`, `chmod +x`.
3. Run a quick tunnel: `~/.local/bin/cloudflared tunnel --url http://localhost:3000 --no-autoupdate`.
   It prints a random `https://<random>.trycloudflare.com` URL — open that on the phone.

Two dev-only allowances make this work (no production effect):

- `next.config.ts` → `allowedDevOrigins` includes `"*.trycloudflare.com"` so Next dev serves HMR/client chunks to the tunnel origin.
- The dev temp-QR route (`src/app/api/dev/attendance/temp-qr/route.ts`) `isLocalDevHost()` also accepts `*.trycloudflare.com` hosts, so the temp clock-in QR page opens through the tunnel. It stays gated by `NODE_ENV=development` + `ENABLE_LOCAL_DEV_TOOLS=true`, so it is never reachable in production regardless of host.

Notes / cautions:

- The quick-tunnel URL is **random per run** and changes whenever cloudflared restarts; the config uses a wildcard so no edit is needed each time.
- A quick tunnel exposes the dev server **publicly** to anyone with the URL — use it only for short testing sessions and stop cloudflared when done.
- Log into the app **through the tunnel URL** on the phone first; the temp-QR page needs an org-scoped session on that origin (otherwise it returns `no_org_context`). Auth callback origin is derived from the request host, so login over the tunnel domain works.

## 오픈소스 라이선스 목록 (2026-12-03)

- 운영 의존성(`package.json` `dependencies`)을 추가 · 변경하면 `npm run licenses:generate` 를 다시 돌려 `src/lib/legal/open-source-licenses.json` 을 같이 커밋한다(`/legal/licenses` 가 이 파일을 읽고, 단위 테스트가 어긋남을 잡는다).

## Google OAuth

Required later for Google login:

```txt
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
```

Depending on Supabase Auth setup, these may be configured inside Supabase dashboard rather than app environment variables.

Document final setup after Supabase Auth is configured.

## Apple Login

Not required for MVP.

Future variables may include:

```txt
APPLE_CLIENT_ID=
APPLE_TEAM_ID=
APPLE_KEY_ID=
APPLE_PRIVATE_KEY=
```

Apple login is deferred until Apple Developer account is available.

## Beds24

Webhook-first integration.

Variables:

```txt
BEDS24_WEBHOOK_SECRET=
BEDS24_API_BASE_URL=
BEDS24_API_TOKEN=
BEDS24_API_REFRESH_TOKEN=
CRON_SECRET=
```

Usage:

- `BEDS24_WEBHOOK_SECRET`: verifies incoming Beds24 webhook deliveries (`/api/beds24/webhook`). **Required in production (2026-11-13)** — unset means the webhook answers `503 not_configured` and nothing is stored. See 「API 라우트별 비밀값」 below.
- `BEDS24_PRICE_WEBHOOK_FORWARD_URL`: 선택. 받은 Beds24 **가격** 배달만 그대로 넘길 주소 — 예약 배달(손님 정보)은 넘기지 않는다(2026-11-26)(줄바꿈/쉼표로 여러 개). **미설정이 기본이고 그때는 아무 데도 넘기지 않는다.** 전환기에만 쓴다 — 아래 「Beds24 재고(가격) 웹훅 전환」 참고
- `BEDS24_WEBHOOK_CAPTURE_MESSAGES`: 선택 · **임시**(2026-11-12, `docs/product/47-guest-messaging.md` §3-4 V1). **2026-12-02 PMS 0-A-1: 플랫폼 비상 스위치 — 실제 기록 = 이 값 `1` AND 배달에 든 회사 모두의 `organization_settings.beds24_webhook_capture_messages`**(아래 「회사별 설정」). `1` 이면 손님 메시지(`messages` 배열)가 실린 예약 웹훅 원문을 `beds24_webhook_events.raw_payload` 에 남긴다(모드 `messages_capture`, 첨부는 길이만 · 6만 자 상한). 기본 꺼짐. **끄는 법**: 이 환경변수를 지우고 재배포 → 사용자 컨펌 뒤 SQL Editor 에서 `delete from public.beds24_webhook_events where 'messages_capture' = any(modes) and failed_count = 0;`(원문에 손님 개인정보가 있다 — 47 §3-4)
- `GUEST_MESSAGES_SEND_ENABLED`: 선택 · 코드 기본 꺼짐(2026-11-13, `docs/product/47-guest-messaging.md` §5-4). **2026-12-02 PMS 0-A-1: 플랫폼 비상 스위치 — 실제 발송 = 이 값 `1` AND 회사 칸 `organization_settings.guest_messages_send_enabled`**(아래 「회사별 설정」). **운영은 켜져 있다**(2026-11-26 운영 DB 확인 — 첫 발송 2026-11-16, 11-24 까지 Airbnb 답장 19건 모두 `sent` · Beds24 메시지 번호 받음 · 오류 0. 켠 날짜 기록은 없어 첫 발송일 기준). **`1` 일 때만** 손님 메시지 답장을 실제로 Beds24 로 보낸다. 꺼져 있으면 답장은 발송 큐에 `queued` 로 쌓이기만 하고 화면에 「보낼 차례 기다림 · 발송이 아직 꺼져 있어요」가 보인다. 켜기 전에 47 §3-4 V1~V4 확인 + 사용자 허락. 발송 작업은 보내기 · 다시 보내기 뒤 `after()` 로만 돌고(목록 · 대화 읽기는 부작용 없음), 10분 넘게 `sending` 인 줄은 다시 보내지 않고 `uncertain` 으로 푼다. 수동 실행은 `POST /api/guest-messages/outbox`(`Authorization: Bearer $CRON_SECRET`, 정기 실행은 아직 안 붙임).
- `BEDS24_API_BASE_URL`: Beds24 API base URL
- `BEDS24_API_TOKEN`: short-lived Beds24 access token for direct inventory/property calls
- `BEDS24_API_REFRESH_TOKEN`: long-lived Beds24 refresh token used to mint access tokens when `BEDS24_API_TOKEN` is unset or expired
- `BEDS24_GUEST_MESSAGES_CONNECT_ENABLED`: 선택 · 기본 막힘(2026-12-02 PMS 0-C-1). 정확히 `1`(앞뒤 공백 무시)일 때만 회사별 Beds24 **손님 메시지 전용 연결**(`purpose = guest_messages`)을 새로 만들 수 있다 — 그 밖의 값 · 미설정이면 서버 액션이 `disabled`. 예약용 연결(`reservations`)과 지금 env 토큰 동기화 · 웹훅 · 크론에는 영향 없음. 0-C-2(연결별 손님 메시지 동기화) 전에는 켜지 않는다. **임시 — 시험 계정 확인 뒤 지움, 조직 설정으로 옮기지 않음.** 설계: `docs/engineering/17-appendix/17b-0C.md` 「0-C-1 구현(202612020012)」.
- `DEEPL_API_KEY`: DeepL API key used to translate external reviews on demand. **Server-only** — never expose it to the browser. Optional: without it the review detail simply offers no translate button and the original text still renders. Free-tier keys end in `:fx`; the host is picked automatically (`api-free.deepl.com` vs `api.deepl.com`), or override with `DEEPL_API_URL`. Usage is capped in code at 450,000 characters per calendar month against DeepL API Free's 500,000 so a burst cannot overshoot the free tier. See `docs/product/25-complaint-workflow.md` → "Review Translation".
- 손님 메시지 과거 가져오기(2026-11-13, `docs/product/47-guest-messaging.md` §4-0-2): 새 환경변수 없음. **정기 실행에 넣지 않는다** — 손으로 `curl "$APP_URL/api/beds24/messages-backfill?organizationId=<조직 id>&mode=measure" -H "Authorization: Bearer $CRON_SECRET"`(또는 pg_cron Vault 토큰 — 2026-11-13 부터 `authorizeGuestMessagesCron`. 운영 CRON_SECRET 은 Vercel 에서 Sensitive 라 꺼낼 수 없으므로, 운영 전체 가져오기는 SQL Editor 에서 잠깐 거는 잡 `guest-messages-backfill-once`(3분마다 `pages=20`, `net.http_post` + Vault 토큰)로 돌리고 끝나면 `cron.unschedule`) 로 먼저 비용을 재고(넣지 않음), `mode` 를 빼고 부르면 10페이지씩 이어 받는다(`pages=1~20`, `restart=1` 은 처음부터, 재기는 5분에 한 번). 관리 화면 단추(`guest_messages.manage`)도 같은 함수를 부른다 — 그 설정 페이지는 `maxDuration = 300`. **`BEDS24_DEFAULT_ORGANIZATION_ID` 는 가져오기에 쓰이지 않는다** — 건물 · 객실 매핑이 없는 예약은 넣지 않고 「못 넣음」으로만 센다(가져오기 전에 매핑을 먼저 채울 것). 크레딧은 남은 것이 100(가져오기 선) 근처면 멈추고 다음 실행이 이어 받는다. 마이그레이션 `202611130002` 적용 전에는 쓰지 말 것.
- 손님 메시지 3 · 4단계(2026-11-13, 47 §5-5): 새 환경변수 없음. 마이그레이션 `202611130003_guest_messages_stage3_4.sql` 은 운영 적용 2026-11-13 — 적용 전에는 설정 탭 「정해 둔 문구」 · 건물 손님용 정보 읽기/저장이 실패로 보인다(읽기 실패 안내). 적용 순서: `202611130001` → `202611130002` → `202611130003`.
- 손님 메시지 5단계 자동 안내(2026-11-13, 47 §5-6): 새 환경변수 없음(`GUEST_MESSAGES_SEND_ENABLED` · `CRON_SECRET` 를 같이 씀). 입구 `GET|POST /api/guest-messages/auto`(`Authorization: Bearer $CRON_SECRET` 또는 pg_cron 토큰, `?organizationId=` 로 한 조직만) — 계획(보낼 예정 · 막힘)을 다시 하고, **발송 플래그가 `1` 일 때만** 보낼 시각이 된 안내를 큐에 넣고 발송 작업을 돈다. 꺼져 있으면 큐에 쌓지 않는다. 정기 실행은 `vercel.json` 이 아니라 Supabase pg_cron 5분(`202611130006`, 아래 「손님 메시지 정기 실행」 — 미적용, 적용은 사용자 허락 뒤). 이 입구는 이번에 큐에 넣은 안내가 있을 때만 발송 작업을 같이 돈다 — 밀린 줄은 발송 잡(`/api/guest-messages/outbox`, 5분)이 맡는다. 예약 웹훅은 그 예약의 계획만 다시 한다(켜 둔 규칙이 하나도 없으면 예약도 읽지 않고 끝남). 마이그레이션 `202611130004_guest_messages_auto.sql` 은 운영 적용 2026-11-13 — 적용 전 환경에서는 자동 안내 탭 · 대화 패널 목록이 읽기 실패로 보이고 웹훅 계획은 조용히 건너뛴다.
- 손님 메시지 6단계 메시지 → 업무(2026-11-13, 47 §5-7): 새 환경변수 없음. 마이그레이션 `202611130005_guest_message_links.sql` 은 운영 적용 2026-11-13 — 적용 전에는 「업무 만들기」가 링크 넣기에서 실패(업무는 남음)하고 대화의 업무 줄 · 「해결됐어요」 표시가 읽기 실패로 빠진다.
- **손님 메시지 운영 반영 순서**: 마이그레이션 `202611130001` → `0002` → `0003` → `0004` → `0005` 를 이 순서로 운영에 적용(사용자 허락 뒤, SQL Editor) → **그 다음에** 코드 배포. 코드가 먼저 나가면 화면은 읽기 실패 안내로 버티지만, 예약 웹훅 뒤 계획 · 발송 작업이 없는 표 오류를 로그에 남긴다. 다섯 개 모두 운영 적용 2026-11-13(사용자 SQL Editor, 적용 뒤 표 11개 RLS 확인). 이어서(확정 2026-11-12 사용자, 47 §10): 코드 배포 뒤 정기 실행 `202611130006` 적용 → 과거 가져오기는 `mode=measure` 로 비용부터 재고 실제 가져오기는 **밤에**(가격 · 예약 동기화와 같은 Beds24 크레딧을 나눠 씀) → **실제 OTA 예약 하나로 답장 시험을 한 뒤에만** `GUEST_MESSAGES_SEND_ENABLED=1` — 운영은 켜져 있다(첫 발송 2026-11-16, 2026-11-26 확인).
- **손님 메시지 정기 실행 (pg_cron + pg_net + Vault, 2026-11-13 · 운영 적용 2026-11-13 — 첫 보정 조회 성공, 웹훅으로 메시지 수신 확인)**: 마이그레이션 `202611130006_guest_messages_cron.sql` 이 아래 「Beds24 틱」과 같은 방식으로 잡 3개를 건다 — `guest-messages-reconcile`(15분, `/api/beds24/messages-reconcile`, 늘 부름 · Beds24 크레딧 씀) · `guest-messages-outbox`(5분, 보낼 시각이 된 queued 줄 · 10분 멈춘 sending 줄이 있을 때만) · `guest-messages-auto`(5분, 켜 둔 자동 안내 규칙이 있을 때만). 판단은 `guest_messages_cron_fire(종류)` 가 DB 안에서 하고 결과(`idle` · `fired` · `not_configured`)는 `cron.job_run_details.return_message` 에 남는다. Vault `guest_messages_cron_token`(SQL 안에서 난수 — 값은 어디에도 안 나옴) · `guest_messages_cron_base_url`(`https://stay-ops-two.vercel.app`, 도메인을 옮기면 `vault.update_secret` 으로 바꾼다). 라우트는 `CRON_SECRET` 또는 이 토큰을 받는다(`src/lib/guest-messages/cron-auth.ts`). **알고 둔 점**: 발송 플래그(`GUEST_MESSAGES_SEND_ENABLED`)는 앱 환경변수라 SQL 이 모른다 — 플래그가 꺼져 있어도 보낼 시각이 된 queued 줄이 있으면 발송 잡이 5분마다 라우트를 부르고, 라우트는 202 로 아무것도 안 하고 끝난다(Vercel 함수 호출만 생기고 Beds24 크레딧은 안 씀). 발송을 켜면 사라진다. **새 환경변수 없음.** `vercel.json` 에 넣지 않은 이유: 지금 크론은 하루 한 번짜리뿐이고 Vercel 요금제가 Hobby 다(2026-11-13 확인 — Hobby 는 하루보다 짧은 크론을 거절해 배포가 실패할 수 있음). 과거 가져오기(`/api/beds24/messages-backfill`)는 정기 실행에 넣지 않는다. 확인은 `cron.job_run_details` 에서 jobname 을 `guest-messages-%` 로 바꿔 아래 「Beds24 틱」 쿼리와 같게.
- **AI 자동 응답(2026-12-24, `docs/product/51d-ai-auto-reply.md`, 운영 DB 적용 끝 2026-12-24)**: 새 환경변수 `GUEST_AI_AUTO_SEND_ENABLED` — 선택 · 기본 꺼짐. 플랫폼 비상 스위치로, 실제 자동 발송 = 이 값 `1` AND `GUEST_MESSAGES_SEND_ENABLED` AND 회사 발송 칸. 꺼져 있으면 비교만 한다. 직원 확인 후 발송은 이 값을 보지 않는다. 입구 `/api/guest-messages/ai`(`CRON_SECRET` 또는 pg_cron 토큰), 잡 `guest-messages-ai`(1분, `202702080102`). 할 일이 없으면 `idle` 로 부르지 않는다. 올리는 순서는 51d §5-6.
- **알림 엔진 크론 (단계 N1, 2026-12-10 — 운영 DB 적용 2026-12-11)**: 마이그레이션 `202612200101_n1_notification_engine.sql` 이 pg_cron 잡 3개를 건다 — `notification-dispatch`(매분, 보낼 대기열 · 넘길 ★ 사건이 있을 때만 `POST /api/notifications/dispatch`) · `notification-retention`(매일 18:40 UTC, 90일 지난 알림 · 확인 기록 지우기, 앱 안 부름) · `attendance-reminders`(30분마다, 열린 근무가 있을 때만 `POST /api/attendance/reminders` — 예전엔 등록된 크론이 없었다). 토큰은 Vault `notification_dispatch_cron_token`(SQL 안에서 난수, 값은 어디에도 안 나옴), 앱 주소는 기존 Vault `app_cron_base_url`(`202612020002` — 없으면 틱이 `not_configured`). 두 라우트는 `Authorization: Bearer <CRON_SECRET 또는 이 Vault 토큰>`(`authorizeCronSecretOrVaultToken`). **새 환경변수 없음**(웹 푸시 VAPID 는 N2). 확인: `select jobname, status, return_message from cron.job_run_details d join cron.job j using (jobid) where j.jobname in ('notification-dispatch','notification-retention','attendance-reminders') order by start_time desc limit 20;`
- **N1 알림 엔진 운영 반영 (2026-12-11 — 운영 DB 적용 끝 · 코드 배포는 같은 날 main 푸시)** — 운영 DB 에 SQL 을 넣는 것은 **사용자가 채팅에서 허락한 뒤에만**(대시보드 SQL Editor, CLAUDE.md 규칙 10).
  - **2026-12-11 실제로 한 것**: 대시보드 SQL Editor 로 `202612200101` 적용 → 확인 SQL 결과 표 9 · 함수 15 · 크론 3(`attendance-reminders */30` · `notification-dispatch` 매분 · `notification-retention 40 18`) · Vault 토큰 1 · authenticated INSERT 권한 false. 운영에 `app_cron_base_url` 이 **없었다**(기존 크론 4개 · 손님 메시지 크론은 작업별 옛 Vault 주소를 썼고, 모두 같은 운영 주소였다) → 사용자 허락 뒤 `vault.create_secret(<운영 앱 주소>, 'app_cron_base_url', …)` 로 넣음(`select public.app_cron_base_url();` 확인). 기존 크론 4개는 같은 주소 · 같은 경로라 동작 차이 없음, 옛 작업별 주소 비밀은 그대로 둠. 남은 확인: 배포 뒤 30분 안에 `cron.job_run_details` 에서 `attendance-reminders` 200.
  - **순서: 마이그레이션 먼저 → 바로 코드 배포.** 이유(실제 의존): 새 코드는 알림을 만들 때마다 새 표(`notification_org_settings` · `_preferences` · `_follows` · `_scopes` · `_acks`)와 함수(`notification_member_candidates`)를 읽는다 — 코드가 먼저 나가면 버그 신고 · 근태 · 재류카드 알림이 그 사이 만들어지지 않는다. 반대로 마이그레이션만 먼저 있으면 해가 없다: 옛 코드는 새 표를 안 쓰고, `notification-dispatch` 틱은 할 일(대기열 · 넘길 사건)이 있을 때만 부르는데 옛 코드는 대기열을 안 만들고, `attendance-reminders` 틱이 옛 `/api/attendance/reminders` 를 Vault 토큰으로 부르면 401 로 끝난다(배포 뒤부터 통과).
  - **먼저 확인**: Vault `app_cron_base_url` 이 운영 앱 주소로 있어야 한다(`202612020002`, `select public.app_cron_base_url();` 가 null 이 아니어야) — 없으면 틱이 `not_configured` 를 돌려주고 아무것도 부르지 않는다. Vault `notification_dispatch_cron_token` 은 **마이그레이션이 SQL 안에서 난수로 자동으로 만든다**(이미 있으면 그대로, 값은 출력하지 않음 — 따로 넣을 것 없음).
  - **적용 뒤 확인**: 표 9개 · 함수 15개(`select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and (p.proname like 'notification\_%' or p.proname = 'attendance_reminders_tick');` = 15) · 크론 3개(`select jobname, schedule from cron.job where jobname in ('notification-dispatch','notification-retention','attendance-reminders');`) · authenticated 쓰기 권한 없음(`select has_table_privilege('authenticated','public.notification_preferences','INSERT');` = false). 배포 뒤 30분 안에 위 `cron.job_run_details` 에서 `attendance-reminders` 가 200 인지.
  - **되돌리기 SQL**(새 마이그레이션 또는 SQL Editor, 사용자 허락 뒤 — 알림 설정 · 확인 기록이 지워진다):
    ```sql
    select cron.unschedule(jobname) from cron.job where jobname in ('notification-dispatch','notification-retention','attendance-reminders');
    drop function if exists public.notification_dispatch_tick(), public.attendance_reminders_tick(), public.notification_dispatch_cron_token_ok(text),
      public.notification_retention_cleanup(), public.notification_ack(uuid, text, uuid), public.notification_due_escalations(integer), public.notification_escalation_failed(uuid, uuid, smallint),
      public.notification_advance_escalation(uuid, uuid, smallint, smallint, smallint, boolean), public.notification_finish_delivery cascade;
    drop table if exists public.notification_deliveries, public.notification_acks, public.notification_usage_daily, public.notification_scopes,
      public.notification_follows, public.notification_preferences, public.notification_org_settings, public.push_subscriptions, public.device_push_tokens cascade;
    drop function if exists public.notification_record_usage cascade;
    drop function if exists public.notification_claim_deliveries cascade;
    drop function if exists public.notification_member_candidates cascade;
    drop function if exists public.notification_scopes_same_org() cascade;
    drop function if exists public.notification_touch_updated() cascade;
    drop function if exists public.notification_event_key_ok(text) cascade;
    delete from vault.secrets where name = 'notification_dispatch_cron_token';
    ```
    되돌린 뒤에는 코드도 N1 이전으로 되돌려 배포해야 한다(새 코드는 새 표 없이는 알림을 못 만든다).
- **손님 메시지 사진 사본 (2026-11-13, `docs/product/47-guest-messaging.md` §5-8 — 마이그레이션 운영 적용 2026-11-13, 따라잡기 잡은 아직)**: 새 환경변수 없음. 마이그레이션 `202611130007_guest_message_media.sql`(비공개 버킷 `guest-message-media` + `guest_messages.media_*` 칸 4개 + 트리거, 이미 있는 Airbnb 사진 줄을 `pending` 으로 표시 — 운영 약 4.5만 줄 중 수천 줄, 검사 제약은 `not valid` 뒤 검증)은 **운영 적용 2026-11-13** — 코드보다 먼저 적용해도 된다(적용 전 코드는 사진을 Airbnb `?im_w=` 주소로 보이고, 복사 작업은 칸이 없어 로그만 남기고 끝난다). 새 메시지 사진은 웹훅 뒤(방금 들어온 줄만) · 보정 조회 · 과거 가져오기 뒤 `after()` 가 조금씩 복사하고(사진마다 1200 · 480 두 파일), **밀린 것(운영 수천 건 + 가져오기로 늘어나는 것)은 따라잡기 라우트** `GET|POST /api/guest-messages/media-backfill?organizationId=<조직 id>&limit=25`(`Authorization: Bearer <CRON_SECRET 또는 pg_cron Vault 토큰>`, `limit` 1~50, 50초, 응답 `{ result: { checked, copied, failed, done, more }, remaining }`)가 맡는다. Airbnb 사진 서버만 부른다 — Beds24 크레딧 0. 운영 CRON_SECRET 은 Sensitive 라, 아래 SQL 을 **마이그레이션 `0007` 적용 · 코드 배포 뒤에** SQL Editor 에서 잠깐 걸고(2분마다 25개 ≈ 시간당 750개 — 실행이 겹쳐도 `media_claim_id` 로 줄을 나눠 잡는다), `remaining` 이 0 이 되면(또는 `select count(*) from public.guest_messages where media_state = 'pending';` 이 0 근처) 지운다 — **아직 돌리지 않음(사용자 허락 뒤)**:
  ```sql
  -- 걸기(조직 id 를 넣는다). Vault 토큰 · 주소는 202611130006 이 만든 것을 쓴다.
  select cron.schedule('guest-messages-media-once', '*/2 * * * *', $job$
    select net.http_post(
      url := rtrim((select decrypted_secret from vault.decrypted_secrets where name = 'guest_messages_cron_base_url' limit 1), '/')
             || '/api/guest-messages/media-backfill?organizationId=<조직 id>&limit=25',
      body := '{}'::jsonb,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'guest_messages_cron_token' limit 1)
      ),
      timeout_milliseconds := 60000
    );
  $job$);
  -- 진행 보기: 남은 수 · 실패로 멈춘 수
  select media_state, count(*) from public.guest_messages where media_state is not null group by 1;
  -- 끝나면 지우기
  select cron.unschedule('guest-messages-media-once');
  ```
  `failed`(5번 실패)는 화면에서 Airbnb 주소로 계속 보인다 — 다시 해 보려면 `update public.guest_messages set media_state = 'pending', media_attempts = 0, media_next_try_at = null where media_state = 'failed';`(운영 데이터 변경 — 사용자 허락 뒤).
- **Beds24 크레딧 사용 기록 (2026-11-18, `docs/engineering/01-beds24-integration.md` → 「크레딧 사용 기록」 — 운영 적용 2026-11-18)**: 새 환경변수 없음. 마이그레이션 `202611180003_beds24_credit_usage.sql` 이 표 `beds24_credit_usage`(RLS — `ops_admin.access` 조직 읽기만, 쓰기는 service role) · 창 집계 함수 `beds24_credit_usage_windows` · 계정 값 쓰기 함수 `beds24_record_account_credit`(둘 다 service role 전용) · pg_cron 잡 `beds24-credit-usage-purge`(매일 도쿄 0:35, 30일 지난 줄 하드 삭제)를 만든다. 코드보다 먼저든 나중이든 괜찮다 — 적용 전 코드는 기록 줄 쓰기만 로그 오류로 남기고(Beds24 호출 · 응답은 그대로), `account_credit` 은 예전 upsert 로 쓴다. 적용은 사용자 허락 뒤 SQL Editor.
- `CRON_SECRET`: shared secret authorizing production scheduled/maintenance endpoints: Beds24 reconcile,
  external-review sync/health/relink, Todo reminders, attendance reminders, and guest messages
  (`/api/guest-messages/outbox`, `/api/guest-messages/auto`, `/api/beds24/messages-reconcile`, `/api/beds24/messages-backfill`, `/api/guest-messages/media-backfill` —
  none of these is in `vercel.json`; the first three are scheduled by Supabase pg_cron migration `202611130006`
  (unapplied; they also accept its Vault token), backfill and media-backfill are manual / temporary pg_cron only). Vercel sends it
  automatically only to routes declared in `vercel.json`; GitHub Actions and manual callers send the
  bearer header (`BEDS24_WEBHOOK_SECRET` no longer opens any of these — 2026-11-13). An unset reminder
  secret returns 404; invalid/missing caller credentials return 403.
- **시크릿 비교 공용 규칙 (2026-10-26)**: 모든 API 시크릿 확인은 `src/lib/api-secret.ts`(상수 시간 · 길이 무관). Bearer / 지정 헤더 / (허용된 경로만) `?secret=` 중 **하나라도 맞으면** 통과 — 예전 `a ?? b ?? c` 는 첫 값만 봤다. 쿼리 시크릿은 호환을 위해 유지. 웹훅의 fail-open(비밀값 미설정 시 통과)은 2026-11-13 닫았다 — 아래 표.
- **API 라우트별 비밀값 (2026-11-13 보안 점검)** — `BEDS24_WEBHOOK_SECRET` 은 Beds24 웹훅 설정 화면(커스텀 헤더 · 주소)에 그대로 보이는 값이라, Beds24 계정에 들어온 사람도 안다. 그래서 **이 값은 웹훅 수신만 연다.** 크론 · 작업 라우트는 `CRON_SECRET`(`Authorization: Bearer`)과 이미 있던 pg_cron Vault 토큰만 받는다(헤더 `x-beds24-webhook-secret` · `x-recruit-sync-secret` · 쿼리 `?secret=` 는 크론 라우트에서 안 받음).

  | 라우트 | 실제 호출자 | 받는 값 | 서버에 비밀값이 없으면 |
  | --- | --- | --- | --- |
  | `POST · GET /api/beds24/webhook` | Beds24 (예약 · 가격 V1 배달, 커스텀 헤더) — **기본 회사(Haru) 전용** | `BEDS24_WEBHOOK_SECRET` — `x-beds24-webhook-secret` · Bearer · `?secret=` | **503** `not_configured` (예전엔 통과). 2026-12-03 부터 `PLATFORM_HOME_ORGANIZATION_ID` 가 비어도 503 |
  | `POST · GET /api/beds24/webhook/<연결 id>` (0-C-2a) | Beds24 — 회사마다 자기 연결 주소 | 헤더 `x-beds24-webhook-secret`(있으면 이것) 또는 `?secret=` = 그 연결 회사의 Vault `beds24.webhook_secret`(Bearer · env 비밀은 안 받음). Beds24 설정: URL 칸 = 이 주소(비밀 없음), カスタムヘッダー 칸 = `x-beds24-webhook-secret: <값>` 한 줄(콜론까지 그대로, 2026-12-08 — 설정 「실시간 받기」에서 복사). `?secret=` 는 헤더를 못 넣는 다른 PMS 용. 주소 · 쿼리 · 비밀은 앱 로그에는 남기지 않는다(`?secret=` 를 쓰면 Vercel 같은 플랫폼 요청 기록에는 남음 — 새었다고 보이면 「비밀값 다시 만들기」). | 실패는 모두 같은 **401** `unauthorized`(없는 id · 끊긴 연결 · 비밀 없음 · 틀림). env 없음 |
  | `/api/beds24/tick` | Supabase pg_cron (Vault `beds24_tick_token`) · 사람 | Bearer `CRON_SECRET` · Vault 토큰 | 토큰 대조만 |
  | `/api/beds24/messages-reconcile` · `messages-backfill` | pg_cron (`guest_messages_cron_token`) · 사람 | Bearer `CRON_SECRET` · Vault 토큰 (`cron-auth.ts`) | 404 |
  | `/api/beds24/reconcile` | pg_cron (`beds24_reconcile_cron_token`, 2026-12-02) + Vercel Cron (자동 Bearer) + GitHub Actions `beds24-reconcile.yml` | Bearer `CRON_SECRET` · Vault 토큰 (`cron-token-auth.ts`) | 404 |
  | `/api/beds24/reviews-sync` · `reviews-sync/health` | GitHub Actions `beds24-reviews-sync.yml` · `beds24-reconcile.yml` | Bearer `CRON_SECRET` | 404 |
  | `/api/beds24/reviews-sync/relink` | 사람(일회성) | Bearer `CRON_SECRET` | 404 |
  | `/api/beds24/rates-sync` | GitHub Actions `beds24-rates-sync.yml` | Bearer `CRON_SECRET` | 404 |
  | `/api/beds24/price-jobs/worker` | GitHub Actions `beds24-price-job-worker.yml` | Bearer `CRON_SECRET` | 404 |
  | `POST /api/recruit/sync?mode=full` | GitHub Actions `recruit-sync.yml` (전량 훑기만, 최신분은 시크릿 없음) | Bearer `CRON_SECRET` | 403 |
  | `/api/dev/beds24/*` | 로컬 사람 | `x-beds24-webhook-secret` (상수 시간 비교) + `ENABLE_LOCAL_DEV_TOOLS` · localhost | 404 |

  GitHub Actions 5개 워크플로는 저장소 시크릿 **`CRON_SECRET`** 을 `Authorization: Bearer` 로 보내고, 시크릿이 비어 있으면 그 실행을 실패(`::error::`)로 끝낸다(조용히 넘어가지 않음 — recruit 은 전량 훑기 실행만).
  **배포 순서 (사용자 할 일):**
  1. **배포 전** — GitHub 저장소 Settings → Secrets and variables → Actions 에 `CRON_SECRET` 추가(값은 Vercel Production 의 `CRON_SECRET` 과 같게). Vercel Production 에 `BEDS24_WEBHOOK_SECRET` · `CRON_SECRET` 이 둘 다 있는지 확인. 없으면 웹훅은 503(예약 · 가격 알림을 못 받음), 크론 라우트는 404.
  2. 배포(코드 + 워크플로가 같은 커밋 — 배포 전에 워크플로가 먼저 돌아도 옛 라우트가 `CRON_SECRET` Bearer 를 이미 받으므로 끊기지 않는다).
  3. **배포 직후** — Actions 탭에서 5개 워크플로(`Beds24 reconcile` · `Beds24 reviews sync` · `Beds24 rates sync` · `Beds24 price job worker` · recruit sync 를 `full` 로)를 수동 실행해 HTTP 200(워커는 200/202) 확인.
  4. 확인 뒤 저장소 시크릿 `BEDS24_WEBHOOK_SECRET` 은 워크플로가 더 쓰지 않는다 — 지워도 된다(Vercel 쪽 값은 웹훅용으로 그대로).
- **크론이 부르는 앱 주소 (PMS 0-A ②, 2026-12-02 — 커밋 전)** — 설계: `docs/engineering/17-appendix/17a-0ABE.md` 「0-A ②」. 주소는 두 곳에서만 정한다.
  - **GitHub Actions** — 저장소 **변수**(Settings → Secrets and variables → Actions → **Variables** 탭, 비밀 아님) `APP_BASE_URL`. 앱을 부르는 워크플로 5개(`beds24-reconcile` · `beds24-reviews-sync` · `beds24-rates-sync` · `beds24-price-job-worker` · `recruit-sync`)가 단계 `env:` 에 `APP_BASE_URL: ${{ vars.APP_BASE_URL || 'https://stay-ops-two.vercel.app' }}` 를 두고, 스크립트 첫 줄에서 끝 `/` 를 뗀 뒤(`APP_BASE_URL="${APP_BASE_URL%/}"`) `"${APP_BASE_URL}/api/…"` 로 주소를 만든다. **변수를 만들지 않으면 지금과 똑같다.** 가드 테스트 `src/lib/__tests__/workflow-base-url.test.ts` 가 다른 자리에 주소를 다시 박으면 실패한다. `CRON_SECRET` 헤더는 그대로.
  - **Supabase pg_cron** — Vault 비밀 `app_cron_base_url`(origin 만, 끝 `/` 없음). 마이그레이션 `202612020002_cron_base_url_vault.sql`(2026-12-02 운영 적용 — 대시보드)이 `public.app_cron_base_url()`(security definer · `search_path = ''` · service_role 만 — 값을 앞뒤 공백 · 끝 `/` 떼고 돌려주고, 없거나 비면 null)을 만들고, 1분 틱 함수 4개(`beds24_tick_if_needed` · `automation_tick_if_needed` · `ops_stats_tick_if_needed` · `task_report_tick_if_needed`)를 같은 이름으로 다시 정의한다. 주소 고르는 순서: ① `app_cron_base_url` 이 있으면 그 값 + 작업 경로 ② 없으면 작업별 옛 Vault 주소(`beds24_tick_url` · `automation_tick_url` · `ops_stats_tick_url` · `task_report_tick_url`)를 지금과 똑같이 ③ 둘 다 없으면 지금처럼 `not_configured`. 그래서 적용만 해서는 아무것도 바뀌지 않는다(값 확인 불필요). 크론 작업(`beds24-tick` · `automation-tick` · `ops-stats-tick` · `task-report-tick`)은 이름 · 일정 · 본문 그대로(본문에 주소가 없었다). 작업별 옛 주소는 ①을 넣고 4개 틱이 `fired` 뒤 HTTP 200 인 것을 본 다음 지워도 된다. 손님 메시지 크론(`guest_messages_cron_base_url`)과 체크인 크론(`checkin_sync_url` · `checkin_retention_url`)은 아직 따로다.
  - **도메인을 옮길 때**: ① GitHub 저장소 변수 `APP_BASE_URL` = `https://새-도메인` ② SQL Editor 에서 Vault 값 하나만 — `select vault.create_secret('https://새-도메인', 'app_cron_base_url', 'App origin pg_cron ticks call (no trailing slash).');`(이미 있으면 `vault.update_secret((select id from vault.secrets where name = 'app_cron_base_url'), 'https://새-도메인')`) ③ `guest_messages_cron_base_url` · `checkin_*_url` 도 같이 — **할 일(나중에 합치기)**: `guest_messages_cron_base_url` 은 앱 주소를 담는 두 번째 Vault 값이다(손님 메시지 크론 · 2026-12-02 `202612020001` 의 `beds24-reconcile` pg_cron 이 읽음). 아직 `app_cron_base_url` 로 합치지 않았다 ④ Actions 수동 실행 · `cron.job_run_details` 로 `fired` 뒤 HTTP 200 확인. 오타면 모든 크론이 404 — `beds24-reconcile` 의 `HEALTH_URL` 단계가 실패로 알린다.
- 웹훅 로그에는 본문 표본을 남기지 않고(키 · 길이만), 저장하는 거절 본문 · 실패 배치 본문은 20,000자 상한(넘으면 표본 4,000자 + 길이, 실패 배치 2026-11-26). 웹훅의 순서 · 되읽기 확인(못 읽으면 본문 적용 · 자동 안내 없음, 429 차단기) · 예약 수 · 처리 시간(20초) 상한 · `?secret=` 를 헤더로 옮기는 방법은 `01-beds24-integration.md` 「2026-11-26 웹훅 순서 · 확인 · 상한」. `/api/recruit/sync` 최신분(`mode=recent`)은 `{ok, count}` 만 돌려준다.
- Existing Beds24-linked properties can be backfilled locally through `POST /api/dev/beds24/backfill-inventory`

### Beds24 토큰 재발급 (rotation)

Beds24 관리 화면에서 토큰을 지우면 **그 리프레시 토큰은 되살릴 수 없다.** 증상은 조용하다 —
`/api/beds24/rates-sync` 가 `200` 을 주면서 `skipped: ["room-rates:refresh-token-invalid"]` 만 남기고,
판매 캘린더는 **마지막으로 성공한 시점의 요금을 계속 보여준다.** 실패가 화면에 안 뜨므로
요금이 안 바뀐다는 신고가 먼저 들어온다.

**발급 절차** — Beds24 `設定 → Marketplace → API`:

1. `ALL` 열 `すべて選択` (7줄 전부). 최종 스코프는
   `all:bookings+all:bookings-personal+all:bookings-financial+all:inventory+all:properties+all:accounts+all:channels`.
2. `Select which properties` → `このアカウントに登録された施設のみ`.
3. **`IP address whitelist` 는 반드시 비운다.** Vercel 은 송신 IP 가 고정이 아니라, 한 줄이라도
   넣으면 프로덕션이 전부 `401 Token not valid` 로 떨어진다. 발급된 토큰의
   `/authentication/details` 응답에서 `whiteListOnly: false` 로 검증할 수 있다.
4. **`Generate invite code`** (❌ `Generate long life token` 아님 — 우리 앱은 리프레시 토큰 구조다).
   나오는 초대코드는 172자 base64 라 리프레시 토큰과 생김새가 같지만 **다른 물건**이고,
   **1회용에 수 분 내 만료**된다.

**교환·주입**:

```bash
# 초대코드를 .beds24-invite-code 에 한 줄로 저장한 뒤 (gitignore 됨)
node scripts/dev/beds24-redeem-invite-code.mjs   # → .env 의 BEDS24_API_REFRESH_TOKEN 갱신, 코드 파일 폐기
node scripts/dev/beds24-push-token-to-vercel.mjs # → Vercel production 갱신 (vercel login 필요)
```

두 스크립트 모두 토큰 값을 stdout 에 찍지 않는다 — 길이와 스코프만 보고한다. 교환 스크립트는
`/authentication/token` + `/authentication/details` 로 **실제 발급이 되는 것을 확인한 뒤에만**
`.env` 를 건드린다.

**검증** (로컬 dev 서버 재시작 후):

```bash
curl -sX POST localhost:3000/api/beds24/rates-sync -H "authorization: Bearer $CRON_SECRET"
# 기대: skipped: [] · matchedRooms 91 · unmatchedRoomIds []
```

`BEDS24_WEBHOOK_SECRET` · `CRON_SECRET` 은 이 절차와 **무관하다.** GitHub Actions 워크플로는 `CRON_SECRET` 만
쓰므로 토큰 교체 시 건드리지 않는다. 갱신 대상은 로컬 `.env` 와 Vercel 프로덕션 두 곳뿐이다.

### Beds24 재고(가격) 웹훅 전환

가격 변경 알림의 설정 지점은 Beds24 웹 화면 `設定 → Marketplace → API → Webhooks` 의
**`Inventory Webhooks`** 다. API 로는 보이지도 고칠 수도 없다.

**URL 칸이 프로퍼티당 한 줄만 받는다.** 예약 웹훅 칸은 `\r\n` 으로 여러 개를 받지만 여기는
안 된다. 그래서 가격 알림은 주인이 하나고, 지금 그 자리는 저쪽 프로젝트(Firebase
`priceWebhook`)가 갖고 있다.

**현재 상태 (2026-09-29): 전환 완료.** 9개 건물 전부 `https://stay-ops-two.vercel.app/api/beds24/webhook`
+ 커스텀 헤더 `x-beds24-webhook-secret` 로 바꿨다. 실측: 시크릿 없는 요청 403, 있는 요청 200,
실제 배달(건물 343112, 01:35 UTC)이 들어와 9,516행을 다시 읽었다.

**`BEDS24_PRICE_WEBHOOK_FORWARD_URL` 은 일부러 비워 둔다.** 저쪽 프로젝트를 곧 멈추므로 저쪽에
넘길 이유가 없다(사용자 결정). 아래 「전환일에 할 일」 1번과 5번의 저쪽 확인은 건너뛰었다.

**예약 웹훅의 저쪽 URL 은 아직 지우지 않는다** — 저쪽 자동화(시트·슬랙·노션)가 이쪽으로 옮겨질
때까지 그 배달이 필요하다.

**왜 옮기나 (2026-09-29 추가 이유).** 판매 캘린더의 「가격 개입 전환」이 Beds24 에서 바꾼 가격도 센다.
우리는 요금 동기화 때 이전 값과 비교해 그 변경을 이력에 남기는데, 웹훅이 저쪽에 있으면 주기 동기화
(실측 약 6시간 간격) 때에야 알아채 **바꾼 시각이 늦게 찍힌다.** 웹훅이 이쪽으로 오면 몇 초 안에
잡힌다.

**전달 주소는 Beds24 칸의 현재 값을 그대로 복사해 쓴다** — 저쪽 함수들은
`us-central1-my-booking-app-3f0e7.cloudfunctions.net` 아래에 있지만, 추측한 주소로 넘기면 전환 순간
저쪽 가격 알림이 조용히 끊긴다.

#### 전환일에 할 일

1. Vercel 프로덕션에 `BEDS24_PRICE_WEBHOOK_FORWARD_URL` = 저쪽 `priceWebhook` 주소를 넣고
   재배포한다. (**순서 중요** — Beds24 를 먼저 바꾸면 그 사이 배달이 저쪽에 안 간다.)
2. Beds24 `Inventory Webhooks` 에서 **9개 건물 각각** 드롭다운을 바꿔가며 URL 을
   `https://<도메인>/api/beds24/webhook` 로 교체한다.
3. 시크릿은 **`カスタムヘッダー` 칸**에 `x-beds24-webhook-secret: <값>` 으로 넣는다.
   `?secret=` 은 쓰지 않는다 — `GET` 배달이면 Beds24 가 `?roomId=…` 를 URL 에 붙이므로
   질의 문자열이 엉킬 수 있다. 라우트는 헤더·`Authorization` 베어러·`?secret=` 셋 다 받는다.
4. 각 객실의 `同期する` 체크가 켜져 있는지 확인한다.
5. 확인: `beds24_webhook_events` 에 `roomId` 가 실린 행이 들어오는지, 저쪽 로그에도 계속
   배달이 찍히는지 **둘 다** 본다.

#### 저쪽을 정리할 때

`BEDS24_PRICE_WEBHOOK_FORWARD_URL` 을 **지우고 재배포**하면 끝이다. 코드 수정도, Beds24 설정
변경도 없다.

#### 되돌리기

Beds24 URL 을 저쪽 주소로 되돌리면 즉시 원상복구된다. 그 사이 놓친 요금은 주기 동기화
(`/api/beds24/rates-sync`, 15분 예정 · 한 번에 가장 오래된 건물 3곳 — 2026-10-21)가 메운다 — 웹훅은 「즉시」를 위한 것이지 유일한 경로가 아니다.

### 객실 × 월 집계 틱 (pg_cron + pg_net, 2026-10-08)

- 크론 `ops-stats-tick`(매 분) → `ops_stats_tick_if_needed()` — dirty 달이 있을 때만 `/api/ops/stats-tick` 을 부른다. 주소는 Vault `ops_stats_tick_url`,
  토큰은 **Beds24 틱 토큰(`beds24_tick_token`)을 같이 쓴다**(대조 `beds24_tick_token_ok`) — 새 비밀값 · 환경변수 없음. 손으로 부를 때는 `CRON_SECRET`.
- 크론 `ops-stats-daily`(04:10 도쿄) — 모든 달을 dirty 로(안전망). 실행 결과는 `cron.job_run_details.return_message`(`idle` · `not_configured` · `fired`).
- 틱이 멈춰도 숫자는 틀리지 않는다 — 화면이 읽기 전에 dirty 달을 스스로 계산한다(느려질 뿐).

### 업무일지 예약 틱 (pg_cron + pg_net + Vault, 2026-10-20)

업무일지 예약 보내기(`docs/product/18-todo-task-workflow.md` 「업무일지 예약 보내기」)를 그 시각에 Slack 으로 보낸다. Beds24 틱과 같은 방식.

- 마이그레이션 `202610200005_task_report_schedules.sql` 이 표 · 함수 3개 · Vault 시크릿 2개 · pg_cron 잡 `task-report-tick`(매 분)을 만든다. **새 환경변수 없음**
  (Slack 은 기존 `SLACK_DAILY_REPORT_WEBHOOK_URL`). 손으로 부를 때는 `CRON_SECRET`.
- Vault `task_report_tick_token`(SQL 안에서 난수, 출력하지 않음) · `task_report_tick_url` = `https://stay-ops-two.vercel.app/api/tasks/report-tick`.
- 할 일이 없으면 `idle` 을 돌려주고 Vercel 함수는 뜨지 않는다. 확인: `cron.job_run_details` 에서 jobname `task-report-tick`(idle / not_configured / fired).
- 도메인이 바뀌면 `vault.update_secret` 으로 `task_report_tick_url` 을 같이 바꾼다(Beds24 틱 주소와 함께). `202612020002` 적용 뒤에는 Vault `app_cron_base_url` 하나만 넣으면 이 값보다 먼저 쓰인다(위 「크론이 부르는 앱 주소」).

### Beds24 틱 (pg_cron + pg_net + Vault, 2026-09-30)

쿨다운(429·크레딧 부족)이 풀린 뒤 대기 가격 작업과 미뤄 둔 웹훅 재조회를 **1분 안에** 이어받는다.
계약: `docs/product/33-calendar-write-features.md` → 「쿨다운이 풀리면 1분 안에 이어서 보낸다 · 미뤄 둔 웹훅 재조회」.

- 마이그레이션 `202609300003_beds24_deferred_refreshes.sql` · `202609300004_beds24_tick_cron.sql` 이 전부 만든다
  — `pg_net` 활성화, Vault 시크릿 2개, 함수 2개, pg_cron 잡 `beds24-tick`(매 분). **새 환경변수는 없다.**
- Vault `beds24_tick_token`: 마이그레이션이 SQL 안에서 난수(32바이트 hex)로 만든다. 값은 저장소·채팅·로그
  어디에도 나오지 않는다. Vault `beds24_tick_url`: `https://stay-ops-two.vercel.app/api/beds24/tick`.
- 배포 순서: 라우트(`src/app/api/beds24/tick/route.ts`)가 **먼저 배포된 뒤** 마이그레이션을 적용하는 편이
  깔끔하다. 거꾸로 해도 그 사이 호출이 404 로 끝날 뿐 해는 없다.
- `BEDS24_SYNC_PAUSED` 가 켜져 있으면 라우트는 202 로 아무것도 안 한다(워커와 같다).
- GitHub Actions `beds24-price-job-worker.yml` 은 마지막 안전망으로 그대로 둔다.

확인(값을 출력하지 않는 쿼리만 쓴다):

```sql
-- 최근 판단 결과: cooldown / busy / idle / not_configured / fired
select start_time, status, return_message
  from cron.job_run_details
 where jobid = (select jobid from cron.job where jobname = 'beds24-tick')
 order by start_time desc limit 20;

-- 라우트가 돌려준 요약(몇 시간 보관)
select created, status_code, left(content, 300) from net._http_response order by created desc limit 10;

-- 미뤄 둔 재조회
select external_property_id, reason, attempts, requested_at, last_error
  from public.beds24_deferred_refreshes order by requested_at;
```

**토큰 교체** — 새 값을 SQL 안에서 만들어 바로 넣는다. `vault.decrypted_secrets` 를 select 하지 않는다:

```sql
select vault.update_secret(
  (select id from vault.secrets where name = 'beds24_tick_token'),
  encode(extensions.gen_random_bytes(32), 'hex')
);
```

라우트는 매 요청 Vault 와 대조하므로 재배포가 필요 없다. 도메인이 바뀌면 같은 방식으로
`beds24_tick_url` 을 `vault.update_secret(id, 'https://<새 도메인>/api/beds24/tick')` 로 고친다(`202612020002` 적용 뒤에는 Vault `app_cron_base_url` 하나만 넣으면 4개 틱 모두 그 값이 먼저 — 위 「크론이 부르는 앱 주소」).
잠시 끄려면 `select cron.unschedule('beds24-tick');`, 다시 켜려면 마이그레이션 ④의 `cron.schedule` 문을 다시 실행한다.

### Beds24 예약 보정 정기 실행 (pg_cron + pg_net + Vault, 2026-12-02)

예약 보정(`/api/beds24/reconcile`)을 **6시간마다 확실히** 돌린다. 지금까지 트리거는 GitHub Actions(`13 */6 * * *`) ·
Vercel Cron(Hobby 라 하루 한 번, `0 19 * * *`)뿐이었는데 GitHub 스케줄이 몇 시간씩 늦고, 2026-12-01 에는 세 번 연속
건너뛰어 자동화 관제실의 16시간 경보(`HEALTH_RECONCILE_STALE_MS`)가 울렸다(웹훅은 정상 — 빠진 데이터 없음).

- 마이그레이션 `202612020001_beds24_reconcile_cron.sql` 이 전부 만든다 — Vault 토큰 `beds24_reconcile_cron_token`
  (SQL 안에서 난수, 값은 어디에도 안 나옴), 함수 2개(`beds24_reconcile_cron_token_ok` · `beds24_reconcile_cron_fire`,
  둘 다 SECURITY DEFINER · `search_path = ''` · service_role 만 실행), pg_cron 잡 `beds24-reconcile`
  (`43 */6 * * *` — 00:43 · 06:43 · 12:43 · 18:43 UTC, GitHub 의 :13 과 엇갈림). **새 환경변수는 없다.**
- 주소는 손님 메시지와 **같은 Vault `guest_messages_cron_base_url`** 을 쓴다(앱 주소 하나 — 도메인을 옮기면 한 번만 바꾼다).
  없으면 마이그레이션이 `https://stay-ops-two.vercel.app` 로 만든다.
- **최근 5시간 안에 성공한 전체 보정**(`beds24_webhook_events` 의 `trigger_source = 'reconciliation'` · `http_status < 400` ·
  `organization_id is null`)이 있으면 부르지 않고 `recent` 로 끝난다 — GitHub · Vercel · 수동 실행이 제때 돌았으면 **pg_cron 쪽만**
  한 번 더 부르지 않는다. GitHub · Vercel 은 이 기준 없이 늘 돌므로 pg_cron 실행과 하루 1~2번 겹칠 수 있다(보정은 멱등 — 크레딧만
  조금 더 씀). 최악의 간격은 약 11시간(16시간 경보 전).
- 「성공」에는 **207(일부 실패)도 들어간다** — 자동화 관제실 「예약 맞추기 성공 없음」 경보(`src/lib/automation/health.ts`)와 같은 기준.
- 한 조직만 수동 보정한 기록(`?organizationId=` — 그때만 `organization_id` 가 채워진다)은 다른 조직을 맞추지 않았으므로 건너뛰기에
  세지 않는다. 관제실 경보는 조직마다 「전체 실행 + 그 조직만 실행한 기록」을 본다(다른 조직 기록은 안 봄, 2026-12-02).
- 라우트는 `CRON_SECRET` 또는 이 토큰을 받는다(공용 `src/lib/cron-token-auth.ts` — 손님 메시지 라우트와 같은 규칙).
  `BEDS24_SYNC_PAUSED` 면 202 로 아무것도 안 한다.
- 배포 순서: 라우트(토큰을 받게 바뀐 코드)가 **먼저 배포된 뒤** 마이그레이션을 적용한다. 거꾸로 하면 그 사이 pg_cron 호출이
  403 으로 끝날 뿐 해는 없다(GitHub · Vercel 은 그대로 돈다).
- GitHub Actions `beds24-reconcile.yml` · `vercel.json` 크론은 **보조로 그대로 둔다**(보정은 멱등).

확인(값을 출력하지 않는 쿼리만 쓴다):

```sql
-- 최근 판단 결과: recent / not_configured / fired
select start_time, status, return_message
  from cron.job_run_details
 where jobid = (select jobid from cron.job where jobname = 'beds24-reconcile')
 order by start_time desc limit 20;

-- 라우트가 돌려준 요약(몇 시간 보관)
select created, status_code, left(content, 300) from net._http_response order by created desc limit 10;

-- 보정 기록(어느 트리거든 같은 표에 남는다)
select received_at, http_status, processed_count, succeeded_count, error_message
  from public.beds24_webhook_events
 where trigger_source = 'reconciliation'
 order by received_at desc limit 20;
```

**토큰 교체** — 「Beds24 틱」과 같은 방식(`vault.decrypted_secrets` 를 select 하지 않는다):

```sql
select vault.update_secret(
  (select id from vault.secrets where name = 'beds24_reconcile_cron_token'),
  encode(extensions.gen_random_bytes(32), 'hex')
);
```

잠시 끄려면 `select cron.unschedule('beds24-reconcile');`, 다시 켜려면 마이그레이션 ④의 `cron.schedule` 문을 다시 실행한다.

### 자동화 틱 · Slack 채널 (2026-10-06)

자동화 관제실(`/admin/ops/automation`)의 정시 발송 · 재시도 · 변동 재전송 · 정정본 · 취소/당일예약 알림을 **1분 안에** 처리한다.
계약: `docs/product/36-automation-control.md`.

- 마이그레이션 `202610060003_automation_control.sql` 이 표 · Vault 시크릿 2개(`automation_tick_token` 난수 · `automation_tick_url`
  = `https://stay-ops-two.vercel.app/api/automation/tick`) · 함수 2개 · pg_cron 잡 `automation-tick`(매 분)을 만든다. 운영 적용 2026-10-06.
- 켜진 자동화가 없으면 함수는 `idle` 만 돌려주고 라우트를 부르지 않는다.
- 토큰 교체 · 주소 변경 · 끄기는 위 Beds24 틱과 같은 방식(이름만 `automation_tick_*` · `automation-tick`).

**Slack 채널 = Vercel 환경변수** — 채널 하나에 변수 하나:

```
SLACK_AUTOMATION_<KEY>_WEBHOOK_URL=https://hooks.slack.com/services/…   # KEY = 대문자 · 숫자 · _ (예: OPS_DAILY, CLEANING_STAFF)
```

- 서버가 이 접두어의 변수를 찾아 관제실 「설정 → 받는 곳 · 언어」에 행으로 보여 준다. 채널을 늘리려면 변수를 넣고 **재배포**.
- 주소는 화면 · 로그에 나오지 않는다(끝 4자리만). `hooks.slack.com` 이 아니면 「주소 오류」로 표시하고 보내지 않는다.
- **`SLACK_DAILY_REPORT_WEBHOOK_URL`(업무일지) 과 다른 변수다.** 저쪽 STAY ARI Manager 가 같은 이름을 일일 리포트에 썼지만 우리 쪽은 업무일지 채널이다.
- 실패 알림 자동화가 꺼져 있거나 받는 곳이 없으면 자동화 실패는 기존 `SLACK_OPS_ALERT_WEBHOOK_URL` 로 간다.
- **`AUTOMATION_ENV_CHANNELS_ORG_ID`**(2026-12-03, **옛 이름**) — 위 채널 변수들과 `SLACK_OPS_ALERT_WEBHOOK_URL` 을 쓸 회사 id 하나였다.
  **env 하나로 합침(2026-12-03, `PLATFORM_HOME_ORGANIZATION_ID`).** 옛 이름 `AUTOMATION_ENV_CHANNELS_ORG_ID` 는 `PLATFORM_HOME_ORGANIZATION_ID` 가 비었을 때만 대신 쓴다(서버 로그에 한 번 경고). 두 값이 다르면 닫힘(아무 회사도 env 를 못 탐, 로그 한 번). 배포 전에 운영 Vercel 에 어느 값이 있는지 확인하고, `PLATFORM_HOME_ORGANIZATION_ID` 로 옮긴 뒤 옛 값을 지운다. 고른 값이 **UUID 모양이 아니면 닫힘**(null, 경고 한 번). **Beds24 마지막 문(`beds24Fetch` 의 env 토큰 판정, `credit-ledger.ts`)도 같은 함수를 쓴다** — 옛 값만 있으면 env 토큰을 허용하고, 두 값이 다르면 거절한다. 판정은 `src/lib/platform-home.ts` 의 `getPlatformHomeOrganizationId()` 하나 — 자동화 env 채널 · 운영 경보뿐 아니라 업무일지 Slack · 옛 Beds24 웹훅 주소 · env Beds24 토큰도 같은 값을 쓴다. 값은 문서에 적지 않는다.
- 실패 알림 자동화가 꺼져 있거나 받는 곳이 없으면 자동화 실패는 그 회사의 운영 경보 자리(`ops_alert`)로 간다 — 기본 회사는 `SLACK_OPS_ALERT_WEBHOOK_URL`.
- **2026-12-02 (0-A-2) 이 env 채널은 기본 회사(`PLATFORM_HOME_ORGANIZATION_ID`)만 탄다.** 다른 회사는 아래 「Slack 연결(회사별)」의 봇 채널 · 회사 웹훅을 쓴다.
- 알림의 「Foldy 에서 열기」 링크는 `NEXT_PUBLIC_APP_URL`(없으면 `APP_BASE_URL` → `VERCEL_PROJECT_PRODUCTION_URL`)로 만든다.

## Recruit (채용 지원서 수신)

회사마다 연결한 외부 채용 사이트(Firebase)의 지원서를 받는 경로 — 지금은 **당겨오기**(`/api/recruit/sync`)가 주 경로이고
아래 push 입구는 예비다. 어느 회사 · 어느 Firebase 프로젝트인지는 env 가 아니라 회사 설정 칸(`organization_settings.recruit_*`,
2026-12-03 `202612030101`)이 정한다. 계약은 `docs/product/30-recruit-workflow.md`.

Variables:

```txt
RECRUIT_WEBHOOK_SECRET=
RECRUIT_ORGANIZATION_ID=
```

Usage:

- `RECRUIT_WEBHOOK_SECRET`: `POST /api/recruit/applications` 의 공유 시크릿. **미설정이면 수신을
  거부한다(503).** 개인정보가 들어오는 입구라 기본값이 거부다. 값은 채용 사이트의 Cloud Functions
  쪽에도 같은 값으로 넣는다 — **클라이언트 번들에는 절대 넣지 않는다.** **32바이트 이상 무작위 값**이어야 한다
  (예: `openssl rand -base64 32` 로 만든 값). 맞혀 보기를 막는 건 이 길이다 — 틀린 시크릿의 IP 한도(1시간 10번 → 429)는 소음 · 로그만 줄이고,
  IP 를 바꿔 가며 보내면 피할 수 있다. 👤 운영 · 미리보기 값의 **길이를 확인**할 것(값은 출력 · 공유하지 않는다 — 길이만). 짧으면 새로 만들어
  채용 사이트 쪽과 함께 바꾼다.
- `RECRUIT_ORGANIZATION_ID`: ~~지원서가 속할 조직. 생략하면 유일한 조직을 쓰고, 조직이 둘 이상이면
  추측하지 않고 거부한다. 현재 조직은 1개라 설정 불필요(2026-09-09 확인).~~
  ~~2026-12-02 PMS 0-A-1: `recruit_ingest_enabled` 가 켜진 회사가 정확히 하나면 그 회사가 먼저(env 보다), 둘 이상이면 멈춤, 없으면 위 방식 그대로.~~
  (두 줄 모두 2026-12-03 부터 낡음 — 아래가 지금 규칙.)
  **2026-12-03 채용 점검 수정(`202612030101`) — 위 대체는 없어졌다.** 받는 회사는 `recruit_ingest_enabled` 가 켜진 회사 **정확히 하나** +
  그 회사의 `organization_settings.recruit_firestore_project_id` 뿐이다. `RECRUIT_ORGANIZATION_ID` · `RECRUIT_FIRESTORE_PROJECT_ID` 는
  이제 **확인용** — 비워 둬도 되고, 넣으면 회사 칸과 **같아야** 한다(다르면 받지 않음). 「유일한 조직」 · `haru-recruit` 기본값도 없다.
  배포 순서: 사전 확인(`select count(*) from public.organization_settings where recruit_ingest_enabled and recruit_firestore_project_id is null;`)
  → 마이그레이션 → 운영자 SQL(문서 30 「2026-12-03 채용 점검 수정」, 자리표시만) → 사전 확인 다시(0건) → `validate constraint
  organization_settings_recruit_ingest_needs_project` → 앱.

### Firestore 서비스 계정 (2026-09-11 — 공개 읽기를 잠글 때 필요)

```txt
RECRUIT_FIRESTORE_SERVICE_ACCOUNT=
```

채용 사이트 Firestore 는 **인증 없이 읽힌다** — 어드민이 Firebase Auth 를 쓰지 않아(비밀번호가
번들 안 상수) 규칙이 공개 읽기를 허용해야 그 화면이 동작하기 때문이다. 그 결과 지원자 이름·전화·
주소·국적·비자·이력서가 URL 만 알면 열린다. 그 URL 은 숨겨진 값이 아니다 — `projectId` 와 컬렉션
이름이 사이트 번들에 문자열로 들어 있고, 개발자도구 Network 탭에도 그대로 보인다.

규칙을 잠그면 그 노출이 닫히는 대신 **Foldy 의 당겨오기도 함께 죽는다.** 그래서 서비스 계정으로
읽는 경로를 먼저 깔아 둔다.

- 값은 **서비스 계정 JSON 통째로** 넣는다(Firebase 콘솔 → 프로젝트 설정 → 서비스 계정 → 새 비공개
  키 생성). `client_email` 과 `private_key` 만 쓴다.
- 이메일·키를 따로 넣고 싶으면 `RECRUIT_FIRESTORE_CLIENT_EMAIL` /
  `RECRUIT_FIRESTORE_PRIVATE_KEY` 도 받는다. 줄바꿈이 `\n` 리터럴로 저장돼도 코드가 되돌린다.
- **미설정이면 예전처럼 인증 없이 읽는다.** 그래서 이 코드를 배포하는 것만으로는 아무것도 바뀌지
  않는다 — 키를 넣고 규칙을 잠그는 순간 넘어간다(무중단).
- 지금 어느 쪽으로 읽고 있는지는 `POST /api/recruit/sync` 응답의 **`auth`** 로 확인한다:
  `anonymous` / `service_account`.
- 권한은 **읽기만** 요청한다(`datastore` 스코프). Firestore 쓰기는 채용 사이트가 한다.

**전환 순서(무중단).** ① 이 코드 배포 → ② 서비스 계정 키를 Vercel 에 넣고 재배포 →
`auth: "service_account"` 확인 → ③ Firestore 규칙 잠그기 → 동기화가 계속 도는지 확인.
②를 건너뛰고 ③을 하면 지원서 수신이 멈춘다(GitHub Actions 가 502 로 빨간불이 되므로 드러나긴 한다).


**자동 연동은 환경변수 없이 돈다 (2026-09-09).** 채용 사이트에 Cloud Function 이 없다는 것이
확인되어(저장소에 `functions/` 자체가 없다) push 대신 **당겨오기**로 간다:
`POST /api/recruit/sync` + GitHub Actions `.github/workflows/recruit-sync.yml`(주기 실행 + 하루 1회
전량). 이 경로는 **시크릿이 없다** — 외부 입력을 받지 않아 위조가 불가능하고, 남용은
`recruit_sync_state` 의 60초 창으로 막는다. Firestore 는 공개 읽기라 API 키도 필요 없다
(~~`RECRUIT_FIRESTORE_PROJECT_ID` 미설정 시 코드 기본 프로젝트를 쓴다~~ — 2026-12-03 부터 기본값 없음, 회사 칸 `recruit_firestore_project_id` 를 쓴다.
「환경변수 없이 돈다」도 이제 「회사 칸만 있으면 돈다」로 읽는다 — 받기 켬 회사 · 프로젝트 id 가 없으면 당겨오기는 아무것도 받지 않는다).

**프로덕션 상태 (2026-09-09):** 아래 push 경로용 `RECRUIT_WEBHOOK_SECRET` 은 **아직 설정되지 않았다.**
당겨오기가 그 자리를 대신하므로 지금 당장 막히는 것은 없다. 나중에 Cloud Function 을 붙일 때 설정한다.
`POST https://stay-ops-two.vercel.app/api/recruit/applications` 가 503 `not_configured` 를 돌려준다.
Vercel Settings → Environment Variables 에 Production 으로 넣고 **재배포**해야 반영된다(빌드 시점
env 를 쓴다). 같은 값을 채용 사이트 Cloud Functions 의 환경변수에도 넣는다.

**Vercel Deployment Protection 은 이 경로를 막지 않는다.** Standard Protection
(`ssoProtection.deploymentType = all_except_custom_domains`)은 프리뷰 배포만 막고 프로덕션
도메인은 통과시킨다 — 위 503 이 401 이 아닌 것으로 확인했다. 웹훅 때문에 이 보호를 끄지 말 것.
  - requires `ENABLE_LOCAL_DEV_TOOLS=true`
  - requires localhost access
  - requires the same `BEDS24_WEBHOOK_SECRET` value in `x-beds24-webhook-secret`
  - helper script: `scripts/dev/beds24-backfill-inventory.sh`
- External reviews can be collected locally through `GET/POST /api/dev/beds24/sync-reviews`
  - same gate as the other dev routes: `ENABLE_LOCAL_DEV_TOOLS=true`, localhost only, `BEDS24_WEBHOOK_SECRET` in `x-beds24-webhook-secret`
  - `organizationId` (UUID) is **required**; optional `sinceDays` (1–365, default 90)
  - production counterpart: `/api/beds24/reviews-sync` (see below)

Reconciliation safety net (production):

- `GET/POST /api/beds24/reconcile` re-pulls the operational window (**current month + next two months**, 3 months total, widened 2026-07-17) from Beds24 `/bookings` and upserts anything missing. The window is keyed by **arrival/stay overlap, never by booking date** — a reservation booked long ago whose check-in falls in the window is still pulled. It is the production-safe, idempotent counterpart to the dev-only `backfill-reservations` route. That dev route now also accepts `from`/`to` (YYYY-MM-DD) query params for a one-time **wide catch-up** of far-future reservations the narrow window never reaches (used 2026-07-17 to seed 2026-06 → 2027-12).
- Driven by Vercel Cron (`vercel.json`, `0 19 * * *` UTC) **and** — since 2026-07-22 — an independent
  GitHub Actions schedule (`.github/workflows/beds24-reconcile.yml`, every 6h). Webhooks remain the primary
  update path; this only heals dropped/never-delivered webhook events.
- **Third trigger, now primary (2026-12-02):** Supabase pg_cron `beds24-reconcile` (every 6h at :43) — see
  「Beds24 예약 보정 정기 실행」 below. GitHub's schedule itself proved unreliable (hours late; three runs in a
  row skipped on 2026-12-01 → 16h stale alert). GitHub Actions and Vercel Cron stay as backups.
- **Why two triggers (2026-07-22):** the Vercel cron was found to have silently stopped firing for days
  (0 invocations for both crons — a Vercel-side scheduling failure, not code/token: the endpoint returns
  HTTP 200 when hit manually). The GitHub Actions schedule is a redundant external trigger that does not
  depend on Vercel's cron scheduler, so the safety net survives a broken Vercel cron. reconcile is
  idempotent, so running from both is harmless. **Required GitHub repo secret:** `CRON_SECRET`
  (same value as on Vercel, sent as `Authorization: Bearer` — 2026-11-13; was `BEDS24_WEBHOOK_SECRET`) — set it under repo Settings → Secrets and variables → Actions.
- Every run (and every inbound webhook) is logged to `beds24_webhook_events` for observability.
- Manual trigger: `curl "$APP_URL/api/beds24/reconcile" -H "Authorization: Bearer $CRON_SECRET"`. The webhook secret is no longer accepted (2026-11-13).

Webhook ingestion hardening (2026-07-22):

- The webhook endpoint (`/api/beds24/webhook`) previously rejected any delivery whose
  booking record it could not locate with a bare **HTTP 400, before writing any
  observability row** — so a run of unrecognized deliveries went silently missing. Fixed:
  1. **Defensive body parsing** — the raw body is read once and parsed as JSON *or*
     `application/x-www-form-urlencoded` (a form field whose value is itself JSON is unwrapped),
     so a delivery is never dropped merely for its transport encoding.
  2. **Envelope-agnostic extraction** — `extractBeds24WebhookBookingCandidates` now recurses
     into *every* nested object/array (bounded depth), so a booking wrapped under any envelope
     key (`booking`, `data`, `bookings`, …) is still found; duplicates are de-duped by booking id.
  3. **No silent drops, ever** — when no booking can be extracted, the full raw body +
     `Content-Type` are persisted to `beds24_webhook_events` (`raw_payload` / `content_type`
     columns, migration `202607220001_beds24_webhook_raw_capture.sql`) with mode
     `no_booking_candidates`, and the endpoint **ACKs 2xx** so Beds24 does not retry-storm. The
     daily reconcile still heals the missed reservation from the Beds24 API. Partially-failed
     batches likewise keep their raw body for replay/debug.
- `raw_payload` is captured **only** for failed/unparsed deliveries (the case that needs
  debugging), not for every successful booking, keeping bulk guest PII out of the log.

Task reminder cron (production):

- `GET/POST /api/tasks/reminders` first materializes recurring Todo / Shared Task instances for the active task window, then evaluates time-based notifications and fans out one deduped reminder per task per recipient. Due-soon = active task due today (Asia/Tokyo); overdue = active task due before today. It is org-scoped and participant-only. See `src/lib/notifications/task-reminders.ts` and `docs/product/14-notification-design.md`.
- **N3 (2026-12-13, 커밋 전 · 운영 미적용)**: Vercel Cron 에서 빠지고(`vercel.json` 줄 삭제) Supabase pg_cron 이 부른다 — 마이그레이션 `202612230101_n3_notification_stage_minutes_and_crons.sql` 의 `task-reminders`(매시 정각) · `daily-maintenance`(23:00 UTC, body `{"cleanup":true}` — **정리만**: 확인 안 된 가입 · 서류 보관 기한 · 주인 없는 업로드. 알림은 같은 시각 매시 틱이 맡아 다시 계산하지 않는다). 회사마다 그 회사 시간대의 기준 시각(`notification_org_settings.reference_time` 의 `task.due_soon` · `residence_card.expiring`, 없으면 08:00)부터 **6시간 안**일 때 그 회사를 돈다(날짜도 회사 시간대, 도쿄 고정 아님). 다 돈 (회사, 날짜)는 `notification_scheduled_runs` 에 끝남 표시 → 창 안의 다음 틱은 건너뛴다(`?organizationId=` 손으로 돌리기는 무시하고 다시). 회사는 id 순 · 틱마다 시작점을 돌리고, 할 일 · 재류카드 반복이 **따로** 20초 예산(새 회사 시작만 막음 — 두 반복 + 마지막 회사 몫이 60초 안) — 넘으면 새 회사를 시작하지 않고(`deferredOrganizations`) 표시가 없으니 다음 매시 틱이 다시 집는다. 실패한 회사도 같다: 할 일은 `runTaskReminders` 의 `failed`(후보 · 기능 스위치 · 참여자 · 반복 회차 상태 읽기 실패, 알림 넣기 실패 — 이미 보냄은 실패 아님), 재류카드는 넣기 실패가 0 일 때만 끝남 표시(서류 · 멤버십 · 이름 읽기 실패는 던져서 표시 없음). 두 번 보내기는 dedupe 키가 막는다. 6시간 창이라 서머타임 시작일에 기준 시각이 빠진 시간에 걸려도 놓치지 않는다. **기준 시각이 늦어 창이 자정을 넘으면(18시 이후) 0시 뒤 틱도 기준 날짜(`org.today` = 기준 시각이 있던 날)로 돈다 — 의도(알림은 기준일 몫, 할 일 · 아침 요약 · 매일 확인 공통).** 하루 정리(`{"cleanup":true}`)가 14일 지난 끝남 표시를 지운다. 매일 확인(`notification-daily-checks`)도 창 최소 6시간(기준 시각부터 그날 끝, 원래 매시 다시 돌고 dedupe 로 한 번). 인증 = `Authorization: Bearer <CRON_SECRET 또는 Vault notification_dispatch_cron_token>`(`authorizeCronSecretOrVaultToken`) — **이 라우트에 `CRON_SECRET` 은 더 이상 필요 없다**(손으로 부를 때만). 같은 마이그레이션이 `morning-summary`(15분, `/api/notifications/morning-summary`) · `notification-daily-checks`(매시 5분, `/api/notifications/daily-checks`)도 건다 — 모두 `notification_cron_call(이름)`(앱 주소 = Vault `app_cron_base_url`, 없으면 `not_configured`). `?organizationId=<id>` 는 그 회사만 · 시각 창 무시 · 정리 안 함.
  - **운영 반영 순서**: ① 마이그레이션 `202612230101`(사용자 허락 뒤 대시보드 — enum 값 추가 9줄이 트랜잭션 밖 맨 앞. 코드가 먼저 나가면 2순위 새 알림 · 아침 요약 줄 쓰기가 실패한다) → ② 코드 배포. ①보다 코드가 먼저 나가면 Vercel 크론이 빠진 채 pg_cron 도 없어 할 일 · 재류카드 알림과 정리가 그날 안 돈다(배포 직후 ①을 바로). ②보다 ①이 먼저면 pg_cron 이 옛 라우트를 부르는데 옛 라우트는 Vault 토큰을 안 받아 403(로그만, 다음 배포 뒤 정상). 확인: `select jobname, status, return_message from cron.job_run_details d join cron.job j using (jobid) where j.jobname in ('task-reminders','daily-maintenance','morning-summary','notification-daily-checks') order by start_time desc limit 20;`
- (N3 전) Driven daily by Vercel Cron (`vercel.json`, `0 23 * * *` UTC = 08:00 Asia/Tokyo). Authorized with `CRON_SECRET` only (returns 404 if `CRON_SECRET` is unset, 403 if the secret is missing/wrong).
- Requires the `task_due_soon` / `task_overdue` enum values from `supabase/migrations/202606110001_task_reminder_notifications.sql` (**applied to the linked project on 2026-06-11**); if a fresh environment lacks them, reminder inserts fail soft (logged, no crash) until applied.
- Manual trigger: `curl "$APP_URL/api/tasks/reminders" -H "Authorization: Bearer $CRON_SECRET"`.

Lost & found auto purge cron (production, 2026-11-26):

- `GET/POST /api/lost-found/purge` hard-deletes lost items disposed more than 90 days ago (Tokyo dates) across all organizations, photos first then the row; a row whose photo removal fails is kept for the next day. Max 200 rows per run. Response is counts only (`checked` · `deleted` · `photosRemoved` · `photoFailures` · `deleteFailures`). Policy: `docs/product/09-lost-found-workflow.md`.
- Driven daily by Vercel Cron (`vercel.json`, `15 15 * * *` UTC = 00:15 Asia/Tokyo, after the pg_cron auto-dispose at 15:05). `CRON_SECRET` only (404 if unset, 403 if missing/wrong). No new env vars.
- Replaces the pg_cron job `lostfound-auto-purge`, removed by `supabase/migrations/202611260004_lostfound_purge_to_app_route.sql`. Rollout: deploy code first, then apply the migration (applying it first only skips one day of purging).
- Manual trigger: `curl "$APP_URL/api/lost-found/purge" -H "Authorization: Bearer $CRON_SECRET"`.

External review collection cron (production):

- `GET/POST /api/beds24/reviews-sync` pulls Airbnb / Booking.com reviews from Beds24 into `external_reviews` (pure upsert on `organization_id, provider, external_review_id`). Reviews have no webhook, so this is the one Beds24 read path that must be scheduled. See `docs/engineering/01-beds24-integration.md` → "External Reviews".
- Driven daily by GitHub Actions (`.github/workflows/beds24-reviews-sync.yml`, `5 23 * * *` UTC =
  08:05 Asia/Tokyo). Routine runs use the workflow's rolling window; `?full=1` requests a deeper recovery
  sweep. Optional `?organizationId=<uuid>` limits the run to one org, otherwise active organizations are processed.
- Auth matches the reconcile endpoint: `CRON_SECRET` bearer only (2026-11-13 — the webhook secret and `?secret=` are no longer accepted). 404 when `CRON_SECRET` is not configured, 403 when the provided one is wrong. `BEDS24_SYNC_PAUSED` short-circuits the run with `202 {ok:true,paused:true}`.
- Per-organization failures do not abort the run — they surface in `failures[]` with HTTP 207. The response carries `creditsRemaining` / `stoppedEarly` so a credit-limited early stop is visible; the next cycle resumes the remainder.
- Manual trigger: `curl "$APP_URL/api/beds24/reviews-sync?full=1" -H "Authorization: Bearer $CRON_SECRET"`.

Token scope checklist (must verify on token create/refresh):

- bookings
- bookings-personal
- inventory
- properties
- Allow linked properties (linked properties access is not guaranteed by default)

Validation checkpoints (recommended after token update):

- `GET /v2/properties?includeAllRooms=true` returns expected linked properties.
- Current-month overlap bookings query returns reservations for linked properties.
- If not, check token scope first before debugging app code paths.

Important:

- Avoid frequent polling.
- Prefer webhook updates.
- Keep access/refresh tokens server-only.

## Web Push

Required for PWA push notifications:

```txt
NEXT_PUBLIC_VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=
```

Usage:

- `NEXT_PUBLIC_VAPID_PUBLIC_KEY`: browser subscription
- `VAPID_PRIVATE_KEY`: server-only push signing
- `VAPID_SUBJECT`: contact subject, usually mailto or URL

Example subject:

```txt
mailto:admin@example.com
```

**N2 (2026-12-11, 커밋 `54ba4525` · 운영 반영 끝)** — 웹 푸시 보내기(`src/lib/notifications/web-push-sender.ts`, `web-push` 3.6.7)가 위 세 값을 읽는다.

- 키 만들기: `npx web-push generate-vapid-keys` — 공개 키 → `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, 비밀 키 → `VAPID_PRIVATE_KEY`(서버 전용, Vercel 에 **Sensitive**). 값은 채팅 · 문서 · 로그에 적지 않는다.
- `VAPID_SUBJECT`: `mailto:` 또는 `https://` — 회사 하나가 아니라 **제품 운영자 연락처**(판매 제품 기준). 
- **세 값 중 하나라도 없으면** 보내는 쪽이 없다: 대기열 푸시 줄은 예전처럼 영구 실패로 닫히고, 화면의 「이 기기에서 알림 받기」 줄도 안 보인다(공개 키 없음). 앱 안 알림은 그대로.
- 키를 바꾸면 기존 구독은 다 무효(브라우저가 새 공개 키로 다시 구독해야 함) — 처음 정한 키를 계속 쓴다.
- 서비스 워커는 운영 빌드에서만 등록된다(`service-worker-register.tsx`) — 로컬에서 푸시를 보려면 `npm run build && npm start`.
- 보내기 한계: 푸시 한 번 10초 timeout, 크론 한 틱 시간 예산 40초(넘으면 남은 줄은 다음 틱) · 사람(회사 안)당 구독 10개. 구독 주소는 브라우저 푸시 서비스(FCM · Mozilla · Apple · Windows) 호스트만 받는다 — 새 브라우저 푸시 서비스가 생기면 `src/lib/notifications/push-devices-core.ts` 목록에 더한다.
- **알려진 한계(공용 기기)**: 구독은 로그아웃할 때만 지운다. 로그아웃 없이 세션만 끝나면(쿠키 만료 · 브라우저 데이터 일부 삭제) 그 기기는 다음 사람이 켜기 전까지 앞 사람 알림(잠금 화면 글은 개인 정보 최소)을 계속 받을 수 있다.
- **운영 반영 순서**: ① 마이그레이션 `202612210101_n2_maintenance_urgent_notification.sql`(enum 값 `maintenance_urgent` 하나 — 사용자 허락 뒤 대시보드) → ② Vercel 에 VAPID 세 값(Production) → ③ 코드 배포. ①보다 코드가 먼저 나가면 급한 수리 알림 줄 쓰기만 실패(로그) — 신고 저장은 그대로. ②가 없으면 앱 안 알림만 나간다. 되돌리기: 코드만 되돌리면 됨(enum 값은 지울 수 없고 남아도 무해).
  - **2026-12-11 실제로 한 것**: 대시보드 SQL Editor 로 `202612210101` · `202612210102` 적용 → Vercel Production 에 VAPID 세 값 → 코드 배포(`54ba4525`). 남은 확인: 실제 기기 푸시 받기(사용자).

## LiveKit (셀프 체크인 직원 통화, 2026-11-06)

`LIVEKIT_URL` · `LIVEKIT_API_KEY` · `LIVEKIT_API_SECRET`. 서버 전용이며 `NEXT_PUBLIC_` 을 붙이지 않는다. Foldy(직원 토큰)와 `apps/checkin`(태블릿 토큰) 두 Vercel 프로젝트에 같은 값을 넣는다.

- **운영 `LIVEKIT_URL` 은 `wss://` 필수다.** 태블릿 앱이 평문 연결을 막는다.
- 값이 하나라도 없으면 호출은 `unconfigured` 로 끝나고 행도 알림도 만들지 않는다. 태블릿은 연락처 화면을 보여 준다.
- 동작 약속: `docs/product/46-self-checkin-staff-call.md`.

## Daily Report (Todo 완료/기록 tab)

No environment variable required. The daily work-report generator
(`generateDailyReport` in `src/actions/task-report.ts`) is **template-based and free** —
it builds the report deterministically from the day's completed tasks with a local text tidy-up
(whitespace, bullet glyphs, punctuation spacing). No external API or key, no per-use cost.

> History: an LLM-backed version (`@anthropic-ai/sdk` + `ANTHROPIC_API_KEY`, `claude-haiku-4-5`) was
> prototyped but replaced with the free template approach (2026-06-13). If richer 맞춤법 correction is
> ever wanted, re-introducing the SDK + key behind the same `generateDailyReport` contract is the
> upgrade path.

### `ANTHROPIC_API_KEY` — 재류카드 · 마이넘버 카드 글자 읽기 (2026-10-23)

- `@anthropic-ai/sdk` 를 다시 들였다 — 업무일지가 아니라 **신분 서류 사진 읽기** 전용(`src/lib/staff-documents/ocr.ts`, `docs/product/41` §10).
- 키는 **서버 전용** 환경변수 `ANTHROPIC_API_KEY`(Vercel Production). 사용자가 Claude Console 에서 발급해 직접 넣는다 — 채팅 · 문서에 값을 적지 않는다.
  `NEXT_PUBLIC_` 접두어 금지. 키가 없거나 거절되면 읽기만 건너뛰고(손 입력) 가입 · 등록은 그대로 된다.
- 키 만료일을 정했다면 그 전에 새 키로 바꿔야 한다(만료되면 읽기만 멈춤).
- 크레딧: 사용자 계정은 Max 플랜 포함 API 크레딧(월 US$100)을 연결해 쓴다(2026-10-23). 한 장 몇 엔 수준.

### 손님 메시지 AI 답장 도우미 (2026-11-18, `docs/product/49-guest-message-ai-reply-assist.md` §8)

모두 **서버 전용**(`NEXT_PUBLIC_` 금지). 값은 채팅 · 문서에 적지 않는다. 설정 한 곳: `src/lib/guest-messages/ai-config.ts`.

- `VOYAGE_API_KEY` — 뜻 숫자(임베딩, `voyage-4` 1024). 없으면 도우미 줄 자체가 안 뜬다(`unavailable`), 메시지함은 그대로.
- `ANTHROPIC_API_KEY` — 초안(`claude-sonnet-5-5`). 위 재류카드 읽기와 같은 키를 쓴다. 없으면 초안만 `unavailable`(문구 추천은 계속).
- `GUEST_AI_MONTHLY_CAP_USD` — 한 달(도쿄) 초안 비용 상한, 기본 30(비어 있으면 기본값, `0` 이면 초안 끔). 모든 조직 합. **2026-12-02 PMS 0-A-1: 이 값은 플랫폼 전체 한도이자 회사 한도의 기본값** — 회사 칸 `organization_settings.guest_ai_monthly_cap_micro_usd` 가 있으면 그 회사는 그 값(플랫폼 한도보다 클 수 없음), 둘 다 검사.
- `GUEST_AI_FAKE=1` — 로컬 시험용. 외부 호출 없이 가짜 숫자 · 고정 초안. `VERCEL_ENV=production` · `NODE_ENV=production` 에서는 무시.
- 백필 `scripts/dev/guest-reply-pairs-backfill.ts` 는 `.env` 를 읽지 않는다 — 환경 변수를 직접 넘기고, 로컬 주소가 아니면 `--allow-remote` 없이 멈춘다.
- **참고 자료(51a §10-14, 2026-12-16)**: 새 키 없음 — 그림 · 스캔 PDF 옮겨 적기는 `ANTHROPIC_API_KEY`, 대목 임베딩은 `VOYAGE_API_KEY` 를 같이 쓴다. 의존성 `unpdf`(PDF 글자) · `mammoth`(docx 글자)는 **서버 전용**(`reference-extract.ts` 가 `server-only` 안에서 동적 import). 링크 읽기는 밖으로 https 연결을 연다(내부 주소 막음).

### Slack single-channel delivery

Set this server-only variable in local development and the deployed environment:

```txt
SLACK_DAILY_REPORT_WEBHOOK_URL=
```

It must be a Slack Incoming Webhook for the single company daily-report channel. Do not put this URL
in client variables, documentation, source code, or browser logs. The report send action permits only
`https://hooks.slack.com` endpoints, sends the reviewed textarea body unchanged, and rechecks the
existing daily-report permission server-side. Leaving it unset keeps report generation/copy working
and returns a localized "not configured" message for Slack send.

### Slack 연결(회사별) — 0-A-2 (2026-12-02, 운영 적용 전)

한 회사용 Slack env(`SLACK_DAILY_REPORT_WEBHOOK_URL` · `SLACK_OPS_ALERT_WEBHOOK_URL` · `SLACK_AUTOMATION_<KEY>_WEBHOOK_URL`)는
이제 **기본 회사 한 곳의 기본값**일 뿐이다. 받는 곳 순서: 봇 채널(OAuth) → 회사 웹훅(Vault) → 기본 회사만 env → 보내지 않음.
설계 · 호출부: `docs/engineering/17-appendix/17a-0ABE.md` 「(나) (b)」.

```txt
PLATFORM_HOME_ORGANIZATION_ID=      # 기본 회사(운영 = Haru 조직 id) — env Slack · 옛 Beds24 웹훅 주소가 쓰는 회사. 비면 아무도 env 를 못 타고 옛 웹훅은 503
SLACK_CLIENT_ID=                    # Slack 앱 「Basic Information」
SLACK_CLIENT_SECRET=                # 서버 전용 · 절대 클라이언트 변수 금지
SLACK_STATE_SECRET=                 # OAuth 상태값 HMAC 서명 키(난수 32바이트 이상, 서버 전용)
SLACK_OAUTH_REDIRECT_URI=           # https://<배포 주소>/api/integrations/slack/callback
```

- **env 하나로 합침(2026-12-03, `PLATFORM_HOME_ORGANIZATION_ID`).** 옛 이름 `AUTOMATION_ENV_CHANNELS_ORG_ID` 는 `PLATFORM_HOME_ORGANIZATION_ID` 가 비었을 때만 대신 쓴다(서버 로그에 한 번 경고). 두 값이 다르면 닫힘(아무 회사도 env 를 못 탐, 로그 한 번). 배포 전에 운영 Vercel 에 어느 값이 있는지 확인하고, `PLATFORM_HOME_ORGANIZATION_ID` 로 옮긴 뒤 옛 값을 지운다. 고른 값이 **UUID 모양이 아니면 닫힘**(null, 경고 한 번). **Beds24 마지막 문(`beds24Fetch` 의 env 토큰 판정, `credit-ledger.ts`)도 같은 함수를 쓴다** — 옛 값만 있으면 env 토큰을 허용하고, 두 값이 다르면 거절한다. 판정은 `src/lib/platform-home.ts` 의 `getPlatformHomeOrganizationId()` 하나 — 자동화 env 채널 · 운영 경보뿐 아니라 업무일지 Slack · 옛 Beds24 웹훅 주소 · env Beds24 토큰도 같은 값을 쓴다.
- **운영 마이그레이션(0009~0011) 적용 · 배포 전에 Vercel 에 `PLATFORM_HOME_ORGANIZATION_ID`(= 운영 Haru 조직 id)를 먼저 넣는다(필수).** 2026-12-03(0-C-2a)부터 `BEDS24_DEFAULT_ORGANIZATION_ID` 대체는 **없다** — 비면 null(닫힘): Haru 의 업무일지 · 자동화 · 경보 Slack 이 조용히 끊기고(서버 로그에 한 번 경고), 옛 Beds24 웹훅 `/api/beds24/webhook` 은 비밀 확인 뒤 **503** `not_configured`(예약 · 손님 메시지 받기 멈춤, 로그 `home_org_not_configured`).
- **`BEDS24_DEFAULT_ORGANIZATION_ID` 는 은퇴(2026-12-03, 0-C-2b-1)** — 코드가 더 이상 읽지 않는다(손님 메시지 맞추기는 대상마다 넘긴 회사로 떨어뜨림: env 대상 = `PLATFORM_HOME_ORGANIZATION_ID`, 연결 대상 = 그 연결 회사). Vercel 에서 지워도 되지만 **0-C-2b-1 배포 뒤에** 지운다(이전 배포로 되돌릴 때 필요).
- **Beds24 회사별 동기화(0-C-2b-1, 마이그레이션 `202612030301`) 적용 순서**: ① Vercel `PLATFORM_HOME_ORGANIZATION_ID` 확인(이미 0-C-2a 에서 필수) → ② 운영 마이그레이션 `202612030301` 적용(대시보드 SQL — 이 파일만 먼저 적용하면 아무 동작도 바뀌지 않는다: 새 함수 3개 + 조건부 DO 블록은 `imported_from_env` 줄이 없으면 건너뜀) → ③ 코드 배포 → ④ **0-C-2b-2 배포 뒤에만**(0-C-2b-1 코드에서는 `src/lib/beds24/adopt-env-switch.ts` 가 꺼져 있어 이 주소가 409 `not_ready` 를 돌려준다 — **0-C-2b-2 에서 켰다**, 아래 줄) 앱 쪽 1회 단계 `curl -X POST "$APP_URL/api/beds24/adopt-env" -H "Authorization: Bearer $CRON_SECRET"` — env refresh 토큰을 기본 회사의 예약 연결 줄 + Vault 비밀로 옮기고 env 커서 · 쿨다운 · 계정 크레딧 줄을 그 연결 이름으로 복사한다(다시 불러도 같음, env 토큰은 지우지 · 취소하지 않음) → ⑤ 확인 SQL(마이그레이션 머리말, 읽기만). 되돌리기도 머리말에. ④ 전에는 기본 회사가 지금처럼 env 로 돈다(연결 줄 없음 = env, 시험이 고정). env 경로는 항상 기본 회사 하나로 회사 범위를 묶고, `PLATFORM_HOME_ORGANIZATION_ID` 가 비어 있으면 env 는 돌지 않는다(보정 응답 207 · 건너뜀 `home_not_configured`). 기본 회사 + env 토큰이 있는 동안 설정 › 연결의 초대 코드 연결은 `use_env_adopt` 로 막힌다.
- **Beds24 0-C-2b-2 운영 순서(2026-12-03 — 각 단계 사용자 허락 뒤에만. 새 마이그레이션 `202612030402`(pg_cron 틱 판단을 회사 연결별로 — 배포 뒤 아무 때나 적용, 머리말에 되돌리기) 는 ② 와 함께 적용):** ① 배포(0-C-2a · 2b-1 · 2b-2 코드가 함께 나감 — 연결 줄이 없는 동안 기본 회사는 env 경로 그대로라 배포만으로 동작이 바뀌지 않는다) → ② 운영 마이그레이션 `202612030301` 적용(대시보드 SQL) → ③ Vercel `PLATFORM_HOME_ORGANIZATION_ID` 확인(바꿨으면 다시 배포) → ④ `POST /api/beds24/adopt-env`(`Authorization: Bearer $CRON_SECRET`) **한 번** — 응답 `ok:true` · `integrationId` 확인, 설정 › 연결에서 우리 회사 Beds24 예약 연결 「연결됨」. 그 뒤 크론 · 웹훅 · 판매 캘린더가 그 연결 이름(잠금 · 쿨다운 · 커서 · 크레딧 열쇠)으로 돈다. env 토큰(`BEDS24_REFRESH_TOKEN` 등)은 지우지 않는다 — 되돌릴 때는 연결 줄을 끊으면 env 경로로 돌아간다. **단, 연결이 refresh token 을 회전시켰다면 env 토큰은 이미 죽었을 수 있다 — 회전이 일어났으면 env 토큰은 다시 발급해야 함**(초대 코드로 새로 받아 Vercel 에 넣고 다시 배포).
- **Beds24 0-C-2b-2 마지막 수정(2026-12-03, 마이그레이션 `202612030402` 운영 미적용):** env 토큰(`BEDS24_API_REFRESH_TOKEN` 등)은 기본 회사의 env 범위 안에서만 쓰인다 — 기본 회사에 끊기지 않은 Beds24 예약 연결 줄이 생기면(adopt · 초대 코드) env 토큰 호출은 403 으로 거절된다(60초 기억, 다른 인스턴스는 최대 60초 늦게). 연결을 끊으면 다음 확인부터 env 로 돌아간다. 개발 백필 라우트(`/api/dev/beds24/*`)도 회사 범위가 없으면 409 `no_beds24_scope`. `202612030402` 는 코드 배포 뒤 아무 때나 대시보드 SQL 로 적용(틱 판단 함수만 바꿈 — 헛 틱을 줄임), 확인은 함수를 직접 부르지 말고 `cron.job_run_details` 결과로, 되돌리기는 `202612020002` 의 「② Beds24 틱」 블록 다시 실행.
- **Beds24 0-C-2b-2 세 번째 수정(2026-12-03):** `/api/beds24/adopt-env` 가 성공하면 그 인스턴스는 바로 env 토큰을 거절한다(다른 인스턴스는 여전히 최대 60초). 기본 회사 env 토큰이 없거나(`missing_env`) `PLATFORM_HOME_ORGANIZATION_ID` 가 비어 있으면(`home_not_configured`) 연결 없는 회사의 가격 작업은 지우지 않고 기다리며, pg_cron 틱은 그동안 매분 불린다 — 설정을 고치면 바로 돈다. 7일 넘은 가격 작업은 보내지 않고 `stale:` 로 끝난다.
- **로그 원칙(2026-12-03):** 회사 id 는 운영 진단용으로 로그에 남긴다(Beds24 마지막 문 거절 · Slack 연결 · 손님 메시지 맞추기). 토큰 · 비밀값 · 웹훅 주소는 남기지 않는다. 단 기본 회사 판정(`platform-home.ts`) 경고에는 env 값을 싣지 않는다.
- **env 토큰은 기본 회사만:** 연결 범위 밖 Beds24 호출은 회사 이름이 `PLATFORM_HOME_ORGANIZATION_ID` 와 같을 때만 나간다. 다른 회사 · 회사를 모름 · **`PLATFORM_HOME_ORGANIZATION_ID` 가 비어 있음** 이면 `beds24Fetch` 가 Beds24 를 부르지 않고 403 `beds24_org_not_scoped`(로그엔 회사 id 만) — 그래서 이 값이 비면 기본 회사 env 경로도 돌지 않는다(개발용 `src/app/api/dev/beds24/*` 만 예외).
- OAuth 가 끝나면 `/admin/ops/automation?slack=<코드>` 로 돌아간다(연결 화면이 생기면 `SLACK_SETTINGS_PATH` 하나만 바꿈). 설치 시작은 `integrations.manage` 가 없으면 `?slack=forbidden`.
- **Slack 워크스페이스 하나 = 회사 하나.** 같은 앱 · 같은 워크스페이스는 같은 봇 토큰을 주므로, 두 회사가 나눠 쓰면 한쪽이 끊을 때 다른 회사도 끊긴다 — 0011 이 막는다.
- 봇 연결(OAuth)은 `SLACK_CLIENT_ID` · `SLACK_CLIENT_SECRET` · `SLACK_STATE_SECRET` · `SLACK_OAUTH_REDIRECT_URI` 넷이 다 있어야 켜진다. 없으면 회사 웹훅 넣기만 쓸 수 있다.
- Slack 앱 설정(api.slack.com/apps): 「OAuth & Permissions」 → Redirect URL 에 `SLACK_OAUTH_REDIRECT_URI` 와 같은 주소 하나 · Bot Token Scopes 6개
- `middleware.ts` 는 `?code=` 가 붙은 요청을 Supabase 콜백으로 보고 `/auth/callback` 으로 돌리지만 **`/api/*` 는 빼 둔다** — 외부 OAuth(Slack 등) 돌아오기 주소는 반드시 `/api/` 아래에 둔다. 빼기 전에는 Slack 의 `code` 가 지워져 연결이 늘 「연결을 마치지 못했어요」로 끝났다(2026-12-03).
  `chat:write` · `chat:write.public` · `channels:read` · `groups:read` · `channels:manage` · `groups:write`. 다른 회사도 깔 수 있게 「Manage Distribution」 공개 배포를 켠다.
- 봇 토큰 · 회사 웹훅 주소는 Vault(`organization_secret_refs`)에만 있다. 화면 · 로그에는 끝 4자리 · 채널 이름만.

### Slack operator alerts — a *different* channel (2026-08-07)

```txt
SLACK_OPS_ALERT_WEBHOOK_URL=
```

Used by `src/lib/slack-notify.ts` (the external-review freshness check — platform alert, env only) and,
since 0-A-2 (2026-12-02), as the **home organization's** `ops_alert` fallback for automation failure /
system alerts (`src/lib/automation/channels.ts` `postOpsAlert`). **Do not
point this at the daily-report webhook.** That channel is where field staff post work logs; a
"review collection looks stalled" alert there reaches people who cannot act on it and pushes real
logs off screen. Different audience → different channel.

**Optional.** Unset means no Slack message at all — detection still runs and the reconcile workflow
still prints a `::warning::` in its run log. Setting it is opting *in* to an extra alert.

### 회사별 기능 스위치 `organization_features` (D11 · 0-H, 2026-12-07)

- **적용 순서: 마이그레이션 `202612070006_organization_features.sql` → 앱 배포.** 앱이 먼저 나가면 표가 없어 앱은 「지금 동작 그대로」(네 기능 모두 켬)로 읽고 `[features] table missing` 로그를 남긴다(새 회사도 잠깐 보인다). 되돌리기는 앱 먼저 — 표를 지우면 바꿔 둔 켜고 끄기가 모두 사라지고, 이 코드가 남아 있으면 새 회사까지 모두 켬이 된다(지우기 전에 `select` 로 남겨 둘 것).
- 백필은 표가 비어 있을 때만 돈다 — 나중에 이 파일을 다시 붙여 넣어도 그 사이 생긴 회사를 켜지 않는다.
- 읽기 오류(표 없음 말고): 세션은 한 번 더 읽고, 그래도 실패하면 네 기능 모두 켬 + `[features] session falls back to all features on` 로그(회사 id · 오류 코드). cron · 받기 API 는 그 실행을 건너뛰고 5xx(`feature_check_failed`) — 업무일지 예약은 `scheduled` 로 돌아가 다음 틱에 다시 나간다.
- 적용 뒤 확인(읽기 전용): 파일 머리의 확인 SQL — 그때 있던 회사마다 4줄 · 모두 켬.
- 켜고 끄기(플랫폼 운영자, 운영 DB 쓰기는 사용자 허락 뒤 · 회사 id 는 대시보드에서 확인):

```sql
insert into public.organization_features (organization_id, feature_key, enabled)
values ('<회사 id>', 'tasks', true)            -- recruit · tasks · work_report · suggestions
on conflict (organization_id, feature_key) do update set enabled = excluded.enabled;
```

- `work_report` 는 `tasks` 가 켜져 있어야 동작한다. 끄면 데이터는 그대로, 다시 켜면 그대로 보인다. 바뀐 값은 다음 요청부터(요청마다 읽음).

## 플랫폼 운영자 (0-G G1, 2026-12-08)

플랫폼 운영자(`platform_admins`, 활성)는 **회사 안에서는 그 회사 멤버십 역할로만** 일한다(설계 `docs/engineering/17-appendix/17e-0G.md`).
운영자 자리 자체는 회사 밖 일(`/ops`, G3 · G5 에서 운영 콘솔)과 G2 까지 남는 DB 통과 갈래(`platform_bypass`)에만 쓰인다. 회사 멤버십이
없는 운영자는 로그인하면 `/ops` 빈 자리로만 간다(가짜 회사 `"platform"` 은 없앴다).

- **운영자 추가 · 해제는 화면에서(2026-12-14):** 활성 운영자가 `/ops` → 「운영자 관리」(`/ops/operators`)에서 이메일로 추가 · 해제한다. 사람은 먼저 일반 계정으로 가입해야 한다(없으면 「가입한 계정이 없어요」). 마지막 운영자는 해제할 수 없고, 바뀐 자리는 최대 30초 뒤 반영(미들웨어 캐시). 기록은 `platform_admin_events`(같은 화면 아래). 마이그레이션 `202612240201_platform_operators.sql` **운영 적용 끝**(2026-12-14, 커밋 `5892818a` — 확인: RPC 4개 · `platform_admins` 정책 1개 · authenticated 수정 권한 없음 · 기록 표 있음 · 활성 운영자 1).
- **운영자 추가 SQL — 첫 운영자 · 비상 때만(운영 DB · 사용자 허락 뒤 · SQL 편집기):** 운영자가 한 명도 없거나 화면이 안 열릴 때만. 앱에 회사 화면 「개발자로 지정」 버튼은 없다(G1 에서 없앰).
  ```sql
  insert into public.platform_admins (user_id, role, is_active)
  values ('<profiles.id>', 'developer_super_admin', true)
  on conflict do nothing;   -- 끄기는 지우지 말고 is_active = false
  ```
  회사 안 힘이 필요하면 그 회사에 초대로 들어가 역할 · 개인 부여를 받는다(운영자 자리로는 회사 힘이 생기지 않는다 — G2 뒤 완전히).
- **기존 운영자 이전(한 번 · G1 배포 때):** `scripts/dev/0g-move-operators-1-grant.sql` → G1 코드 배포 → `scripts/dev/0g-move-operators-2-deactivate.sql`.
  **대상은 이름 목록이 아니라 「keep 을 뺀 모든 활성 운영자」다** — 돌리기 전에 `platform_admins` 의 활성 줄을 먼저 본다(로컬에 남은 예전 시험 운영자도 대상이 된다).
  두 파일 모두 맨 위 `g1_params` 의 `keep_user_id`(남길 운영자) 한 곳만 바꾸고, 한 번에 보내면 한 거래 · 다시 돌려도 안전. ① 은 남길 사람을 뺀 활성 운영자에게 그들이 활성 멤버인
  회사마다 모든 키를 무기한 개인 부여(이미 있는 활성 부여는 기한만 지워 무기한으로)하고 같은 대상의 활성 차단을 거둔다(예전엔 운영자 갈래가 차단보다 앞서 차단이 효과 없었다).
  ② 는 그들을 `is_active = false` 로 끄고 회사마다 활동 기록 `member.platform_operator_off` 한 줄.
  두 파일 모두 맨 앞 확인에서 어긋나면 오류로 멈추고 아무것도 안 바뀐다 — ①·② keep 이 활성 운영자가 아님 · ② 끌 운영자의 멤버십에 무기한 부여가 빠진 키가 있음(= ① 먼저) ·
  ② 끌 운영자 중 활성 멤버십이 없는 사람이 있음(끄면 모든 접근을 잃는다 — ① 결과 `operators_without_membership` 가 0 이어야 한다, 운영 G0 기준 0 명).
  대시보드는 마지막 결과만 보여 주므로 요약 표는 맨 끝 한 장이다(② 의 `active_operators_left` 는 1 이어야 한다).
  로컬 확인(2026-12-08, 운영자 3명 대표 · 사무 · 알바): `has_capability` 전 키 162칸 전후 차이 0 · 다시 돌리면 부여 0 · 해제 0.
  로컬 확인(2026-12-09, 되돌린 거래): keep 틀림 → ①·② 오류로 멈춤 · ① 없이 ② → 빠진 키 110 개로 멈춤 · ① 부여 109 + 기한 남은 부여 1 무기한 · 다시 돌리면 0 · ② 끔 2 · 기록 2 · 남은 운영자 1. 멤버십 잃은 운영자 1 명 섞임 → ① 결과 1 · ② 오류로 멈춤.

## 0-G G3 — 비상 접근 · 운영용 함수 적용 (2026-12-09, **운영 반영 끝** — 대시보드에 7개를 한 블록으로 적용 · 코드 `99e3ce09`)

- **순서:** G2(`202612090101` ~ `0108`)가 운영에 있어야 한다 → `202612100101` → `0102` → `0103` → `0104` → `0105` → `0106` → `0107` 을 차례로(각 파일이 `begin … commit`
  · `lock_timeout 5s`) → 앱 배포(TS 쪽 지원 보기 · 쓰기 가드). DB 만 먼저 나가도 승인 줄이 없으면 비상 갈래는 아무것도 열지 않는다.
- **확인:** `scripts/dev/0g-g3-apply-check.sql`(읽기 전용 · 임시 표만) — 마지막 표의 `state` 가 모두 `after`. G3 뒤 `0g-g2-apply-check.sql` 은 `before`
  로 나오는 게 정상(비상 갈래 81 · 새 함수가 `platform` 글자를 가져서). G3 확인 21줄 — 비밀 칸 표 갈래 없음 · 요청 한도(`PA429`) · 화면 기록 입력 확인 · 10분 중복 막기 포함.
- **`0107` 뒤 주의:** anon · 세션(authenticated)으로 beds24 · 가격 표 4개를 쓰거나 웹훅 표를 읽는 코드는 42501 — 쓰기는 service role 로만(지금 코드는 모두 service role).
- **비상 접근 쓰는 법(운영자):** `select public.request_platform_access('<회사 id>', '<이유>');` → 그 회사 owner(전무 아님)가 `decide_platform_access(<id>, true)`
  (G5 화면 전엔 어드민 세션 SQL · RPC) → 24시간 뒤 자동 닫힘 · 언제든 `revoke_platform_access(<id>)`. 모든 단계가 그 회사 활동 로그에 남는다.
  같은 회사에 24시간 안 6번째 요청은 `PA429`. 출근 QR 토큰 · 신뢰 기기 · 건물 출입 정보는 승인 중에도 보이지 않는다(17e §4-5).
- **되돌리기(앞으로만):** 새 마이그레이션으로 ① 비상 갈래가 들어간 SELECT 정책을 G2 모양으로 다시 만들기(`0102` · `0103` 의 `drop … create` 를
  갈래 없이) ② `0104` 지운 운영자 정책은 되살리지 않는다(운영자 회사 간 통과 = G2 에서 끈 것) ③ 함수 · 표 삭제는 맨 마지막 — `selected_organization_ids`
  를 `0101` 전 모양으로 먼저 되돌린 뒤 `platform_access_grants` 삭제.

## 0-G G4 — Foldy 안내 표 적용 (2026-12-09 구현 · **운영 반영 끝 2026-12-10 · 코드 `4f24df65`** · 대시보드 적용 · 읽기 전용 확인 기대값)

- **순서:** G3(`202612100101` ~ `0107`)가 운영에 있어야 한다(`is_platform_admin()` 은 처음부터 있음) → `202612110101_g4_platform_notices.sql`(`begin … commit` · `lock_timeout 5s`, 한 파일) → 앱 배포(띠 · 버그 신고 안내 · `/ops` 액션). 표만 먼저 나가도 줄이 없으면 아무 띠도 안 뜬다.
- **확인:** `scripts/dev/0g-g4-apply-check.sql`(읽기 전용 · 임시 표만) — 마지막 표의 `state` 가 모두 `after`, `has_org_column = false` · `policies = delete:1,insert:1,select:1,update:1` · `anon_privileges = 0` · `authenticated_bad_privileges = 0` · `policy_*_exact` 4개 · `check_defs_exact` = `true` · `update_columns` = 글 · 심각도 · 기간 9칸 · `audit_trigger = platform_notices_set_audit`.
- **apply-check 는 세션 임시 표(`temp table`)를 쓴다** — `read only` 연결에서는 못 돌리지만 업무 표는 읽기만 하므로 운영 DB 에서 돌려도 안전하다. 로컬 역할 시험은 `scripts/dev/0g-g4-role-sim.sql`(로컬 전용 · 끝에 rollback).
- **안내 한 줄 넣기(G5 화면 전, 운영자 SQL):** `insert into platform_notices(title_ko,title_ja,title_en,body_ko,body_ja,body_en,severity,starts_at,ends_at,created_by) values (…, 'info', now(), now() + interval '1 day', '<내 profiles.id>');`
- **되돌리기(앞으로만):** 새 마이그레이션으로 `drop table public.platform_notices;`(정책 · 색인 함께 삭제). 쓰는 코드(띠 · 액션)는 표가 없으면 빈 목록 · `failed` 로 조용히 실패하므로 앱을 먼저 되돌릴 필요 없음.

## 0-G G5 — 운영자 콘솔 · 지원 접근 승인 DB (2026-12-14 구현 · 커밋 전 · **로컬만 적용 · 운영 미적용**)

- **로컬 적용:** `docker exec -i supabase_db_local-sb psql -v ON_ERROR_STOP=1 -U postgres -d postgres < supabase/migrations/202612270101_g5_ops_console.sql`(한 파일 · `begin … commit` · `lock_timeout 5s`, 다시 돌려도 같은 결과).
- **로컬 역할 시험:** `docker exec -i supabase_db_local-sb psql -U postgres -X < scripts/dev/0g-g5-role-sim.sql` — begin…rollback, 마지막 줄 `summary | 61 | 0`(pass 61 · fail 0). 운영 DB 에서는 돌리지 않는다(가짜 회사 · 사용자를 만든다).
- **운영 적용 순서(사용자 확인 뒤):** G3(`202612100101` ~ `0107`) · J3c(`202612150101` — `is_organization_owner` = 어드민 단계)가 운영에 있어야 한다 → `202612270101_g5_ops_console.sql`(대시보드 SQL 편집기, 한 블록) → 앱 배포(G5 `/ops` · 「Foldy 지원 접근」 화면).
  DB 만 먼저 나가도 예전 앱의 `request_platform_access(org, reason)` · `decide_platform_access(id, approve)` 호출은 기본 인자로 그대로 동작한다(기간 4시간 — 예전 24시간에서 줄어듦).
  반대로 앱이 먼저 나가면 새 함수 · 새 인자가 없어 `/ops` 기능 켜기 · 시간대 · 내 요청 목록 · 회사 쪽 목록이 실패한다 — **DB 먼저**.
- **적용 뒤 확인(읽기 전용):** `select pg_get_function_identity_arguments(oid) from pg_proc where proname in ('request_platform_access','decide_platform_access');` → 각 한 줄(`…, p_duration_hours integer` · `…, p_note text`) ·
  `select count(*) from pg_policies where tablename = 'beds24_sync_locks';` → 0 · `select column_name from information_schema.columns where table_name = 'platform_access_grants' and column_name in ('duration_hours','decision_note');` → 2줄.
- **`beds24_sync_locks` 주의:** 정책 0 · 세션(authenticated) 표 권한 없음 — 이 표를 사용자 클라이언트로 읽거나 쓰는 코드는 42501. 지금 코드는 모두 service role.
- **되돌리기(앞으로만, 앱 먼저):** 새 마이그레이션으로 새 함수 4개 drop → `request_platform_access(uuid, text, integer)` · `decide_platform_access(uuid, boolean, text)` drop 뒤 `202612100101` 본문 · 권한으로 `(uuid, text)` · `(uuid, boolean)` 다시 만들기 →
  `platform_access_log` 본문을 `202612100101` 로 → 마지막에 `duration_hours` · `decision_note` drop column(값은 사라짐). `beds24_sync_locks` 정책은 되살리지 않는다(회사 간 통과).


## 0-J J1 — 단계 DB 확장 (2026-12-10 구현 · 커밋 전 · **로컬만 적용** · 운영은 사용자 확인 뒤)

- **순서:** G4 까지 운영에 있어야 한다 → `202612120101_j1_org_tiers.sql`(`begin … commit` · `lock_timeout 5s`, 한 파일, 다시 돌려도 같은 결과) → 앱 배포는 필요 없음
  (아무 코드 · 정책도 새 함수 · 표를 아직 부르지 않는다 — `work_conditions.manage` 권한 이름 · 설명 i18n 만 사람 권한 목록에 한 줄 늘어남).
- **확인:** `scripts/dev/0j-j1-apply-check.sql`(쓰기 없음 · 세션 임시 표만 써서 `read only` 연결에서는 못 돌림) — **적용 전에 한 번 · 적용 뒤에 한 번**. 뒤 기대값: `org_tier_values = admin,manager,staff` ·
  `memberships_tier_column = org_tier|YES` · `memberships_tier_filled = 0` · `seed_admin = 56` · `seed_manager = 31` · `seed_staff = 1` · `seed_total = 88` · `seed_*_exact = true` ·
  `seed_unknown_keys = 0` · `rls_enabled = true` · `policies = select:1` · `anon_privileges = 0` · `authenticated_privileges = SELECT` · `fn_security_definer = true` ·
  `fn_search_path = search_path=""` · `fn_volatility = s` · `fn_anon_execute = false` · `fn_public_execute = false` · `new_key_policy = false|false|true` ·
  그리고 `has_capability_md5` · `has_capability_acl` · `capability_roles_old_md5` · `policies_other_md5` 가 **적용 전 값과 같음**. 파일에 적힌 md5 숫자는 **로컬 DB 값**이라 운영과 다르다 — 운영은 **적용 전 실행 결과를 저장해 두고 적용 뒤 실행 결과와 같은지 비교**한다
  (`policies_other_md5` 는 capability_tiers 를 뺀 모든 정책의 이름 · 명령 · 대상 역할 · permissive · using · with check 지문).
- **역할 시험(로컬 전용):** `scripts/dev/0j-j1-role-sim.sql` — begin…rollback, 마지막 줄 `cases 31 | pass 31 | fail 0`(운영자 + 비활성 멤버십 = 두 함수 모두 거짓 칸 포함).
- **마이그레이션 이력:** 이 문서의 「Migration history snapshot」은 2026-06-03 기록용이라 새 파일을 더하지 않는다 — 실제 적용 여부는 대상 DB 에서 `npx supabase migration list` ·
  `supabase_migrations.schema_migrations` 로 본다. 로컬은 202612080401 이후 파일을 psql 로 직접 돌려 로컬 이력 표에 `202612120101` 줄이 없다(G3 · G4 와 같음).
- **J2 미리 보기(읽기 전용):** `scripts/dev/0j-j2-diff-preview.sql` — 사람마다 지금 키(`has_capability`) vs §4 옮김 뒤 단계 키, 잃는 · 얻는 키. 이름 · 메일 없이 uuid 앞 8글자만.
  운영에서 돌리는 것은 J2 에서 사용자 확인 뒤.
- **되돌리기(새 마이그레이션 또는 SQL 편집기, 이 순서):** `drop function if exists public.has_tier_capability(uuid, uuid, text);` →
  `drop table if exists public.capability_tiers;` → `alter table public.memberships drop column if exists tier;` → `drop type if exists public.org_tier;` →
  `delete from capability_roles / capability_policies / membership_permission_overrides where … = 'work_conditions.manage'`(정책 · 역할 표의 새 키 줄).

## 0-J J2 — 단계 채우기 · 비지 않게 (2026-12-10 구현 · 커밋 전 · **로컬만 적용** · 운영은 사용자 확인 뒤)

- **순서(운영, 이 순서 그대로):**
  1. `scripts/dev/0j-j2-apply-check.sql` — **적용 전** 실행 결과를 저장한다.
  2. 마이그레이션 `202612130101_j2_tier_backfill.sql`(`begin … commit` · `lock_timeout 5s` · 다시 돌려도 같은 결과).
  3. `scripts/dev/0j-j2-haru-overrides.sql` — **Haru 운영 DB 에서만**(운영 전용 · 회사 id 앞자리 · 대상 3줄 · 활성 · 역할 조건이 안 맞으면 예외로 멈춤 · 바뀐 것 없음). NOTICE 로 앞 8글자 · 역할 · 단계 전 → 뒤만 보인다.
  4. `scripts/dev/0j-j2-apply-check.sql` — **적용 뒤** 실행, 1번과 비교.
  앱 배포는 마이그레이션 뒤 아무 때나(회사 만들기가 tier 를 넣는 한 줄 — 빠져도 트리거가 채움).
- **뒤 기대값:** `tier_null_active = 0` · `tier_null_all = 0` · `tier_off_rule` = Haru 예외 계정 수(3, 다른 DB 는 0) · `fn_exists = true` · `fn_mapping` = 17f §4 ·
  `fn_volatility = i` · `fn_security_definer = false` · `fn_search_path = search_path=""` · `fn_anon_execute = false` · `fn_public_execute = false` ·
  `trg_exists = true` · `trg_def = BEFORE INSERT OR UPDATE … FOR EACH ROW` · `trg_enabled = O` · `trg_fn_security_definer = false` · `memberships_client_writes` 비어 있음 ·
  `memberships_client_tier_update = false|false`. **적용 전 값과 같아야 하는 것:** `has_capability_cells` · `has_capability_true_cells` · `has_capability_cells_md5` · `has_capability_md5` ·
  `has_capability_acl` · `capability_roles_md5` · `policies_md5` · `overrides_md5` · `memberships_other_md5`(tier 를 뺀 멤버십 모든 칸).
  `has_capability_cells_md5` 는 개인 부여 만료(`expires_at`)에 따라 시간이 지나면 달라질 수 있다 — 전 · 뒤를 바로 이어 돌린다. md5 숫자는 DB 마다 다르다(로컬 값을 운영에 기대하지 않는다).
- **역할 시험(로컬 전용):** `scripts/dev/0j-j2-role-sim.sql` — begin…rollback, 마지막 줄 `cases 22 | pass 22 | fail 0`(로컬 프로필 5개 이상 필요).
- **되돌리기(새 마이그레이션 또는 SQL 편집기):** `drop trigger if exists memberships_fill_tier on public.memberships;` → `drop function if exists public.memberships_fill_tier();` →
  두 함수(`join_organization_with_invite_code` · `apply_membership_change`)를 `202611110003` 정의로 다시 → `drop function if exists public.default_tier_for_role(public.organization_role);` →
  (필요하면) `update public.memberships set tier = null;`. 회수한 TRUNCATE · REFERENCES · TRIGGER 는 되돌리지 않는다(쓰는 곳 없음).

## 0-J J3 — 권한 판정을 단계로 (2026-12-10 구현 · 코드 `40986e18` main · **운영 반영 끝 2026-12-10**)

- **운영 반영 끝(2026-12-10, 사용자 대시보드):** 첫 실행은 끝 확인이 anon 실행 권한까지 요구해 멈추고 전부 되돌려짐(운영 변경 없음) → 확인을 authenticated 만 보게 고쳐 다시 실행.
  읽기 전용 확인: schema_migrations `202612140101` 있음 · `tier` not null · 빈 tier 0 · 보관 표 359행 · 개인 부여 표 481행 그대로 · `has_capability` 가 `has_tier_capability` 로 넘김 · ACL postgres / authenticated / service_role(anon 없음) · `apply_membership_change` 6인자 · anon|authenticated 실행 = false|false · 숙소 · 방 개인 부여 정책 2개 없음 · 활성 2,072칸 `has_capability` = `has_tier_capability` 불일치 0.

- **순서(운영, 이 순서 그대로):**
  1. `scripts/dev/0j-j3-haru-field-managers.sql` — **Haru 운영 DB 에서만, 앱 배포 전에**(현장 관리자 활성 정확히 2줄 → 어드민 단계, 회사 id 앞자리 · 바꾸기 전 2줄 ·
     바뀐 줄 2개 · 뒤에 어드민 아닌 현장 관리자 0 이 아니면 멈춤). 앱 배포 전이 안전한 이유: 지금 앱 · DB(J2)는 역할 + 개인 부여로 판정하고 tier 를 판정에 쓰지 않으며,
     J2 트리거는 역할이 그대로면 tier 를 건드리지 않는다. 앱을 먼저 배포하면 새 앱이 단계로 판정해 그 2명이 이 스크립트까지 몇 분 급여 화면을 잃는다.
  2. **앱 배포(Vercel)** — 새 앱은 단계로 판정하고 `apply_membership_change` 를 `p_tier` 없이 부른다(옛 5인자 · 새 6인자 모두와 맞음).
     2번과 4번 사이 몇 분은 앱(단계) · DB(역할 + 개인 부여) 판정이 다르다(R-J17 — 화면이 열리거나 닫히는 정도, DB 쓰기는 DB 판정).
  3. `scripts/dev/0j-j3-apply-check.sql` **dry-run** — 사람마다 `org8|user8|role|lost|gained` + 차이 md5. **사용자가 차이 목록을 확인한다**
     (허용: 대표 `suggestion.manage_any` · 사무 관리자 `attendance.correction_takeover` 얻음).
  4. 실제 실행 — 한 거래: `begin;` + apply-check(`v_expected_md5` 에 3번 md5) + `202612140101_j3_tier_capability_switch.sql` 본문. 표를 잠근 채 차이를 다시 계산해 3번과 다르면 모두 되돌림.
  5. `scripts/dev/0j-j3-apply-check.sql` 다시 — `state = after` · `diff_rows = 0` · `tier_null_all = 0` · `tier_nullable = NO` · `has_capability_delegates = true` ·
     `apply_membership_change_client_execute = false|false` · `fill_tier_remaps_on_role_change = false` · `overrides_total` · `has_capability_acl` 적용 전과 같음.
     `has_capability_acl` 운영 값 = postgres · authenticated · service_role(**anon 없음** — 보안 점검에서 이미 회수). 마이그레이션 끝 확인은 authenticated 실행만 본다
     (2026-12-10 첫 운영 실행이 anon 까지 요구하던 확인에서 멈춰 전체가 되돌려졌다 — 운영 변경 없음 · 확인을 고쳐 다시 실행).
- **실제 실행 전 확인(운영, 읽기만):** 정책 2개를 지우면 숙소 · 방을 개인 부여로 직접 쓰던 사람이 그 길을 잃는다 — 몇 명인지 숫자만 본다(id 안 찍음).
  ```sql
  select count(*) as live_property_room_manage_grants
  from public.membership_permission_overrides o
  join public.memberships m on m.organization_id = o.organization_id and m.user_id = o.user_id and m.status = 'active'
  where o.permission_key = 'property_room_manage' and o.effect = 'grant'
    and o.revoked_at is null and (o.expires_at is null or o.expires_at > now());
  ```
  0 이 아니면 그 사람이 어드민 · 매니저 단계인지(단계 표의 `property_room_manage` = 어드민) 사용자와 확인한 뒤 4번.
- 3번과 4번 사이에 만료되는 개인 부여가 있으면 md5 가 달라져 4번이 멈춘다 — 3번부터 다시.
- **역할 시험(로컬 전용):** `scripts/dev/0j-j3-role-sim.sql` — 적용 전 · 뒤 같은 파일(빈 새 회사 · 실제 로그인 역할 · rollback).
- **되돌리기:** Vercel 이전 배포로 먼저 롤백 → `scripts/dev/0j-j3-rollback.sql`(한 거래): `has_capability` ← `202612090101` · `tier drop not null` ·
  `memberships_fill_tier` ← `202612130101`(역할이 바뀌면 tier 도 따라감) · **6인자 `apply_membership_change` 를 먼저 drop** 한 뒤 5인자 ← `202612130101`
  (6인자를 남긴 채 5인자를 만들면 앱의 이름 호출이 `is not unique` 로 깨진다 — 2026-12-10 로컬에서 재현) · `checkin.member_can_receive` ← `202611060001` ·
  숙소 · 방 「override can manage …」 정책 2개 되살림 · 끝 확인(5인자 하나뿐 · service role 만 실행). 보관 표 · Haru 현장 관리자 tier=admin 은 그대로 둔다(J2 판정은 tier 를 안 씀).
  로컬 확인(2026-12-10, begin … rollback): 되돌린 뒤 앱과 같은 이름 호출로 역할 바꾸기 `{"result": "ok"}` · tier 가 새 역할 규칙으로 따라감 · 정책 2개 · tier nullable.

## 0-J J3c — 역할 비교를 키 · 단계로 · 대표 역할 없음(맨 위 = 어드민 단계) · 마지막 어드민은 단계 기준 (2026-12-10 구현 · 커밋 전 · **로컬만 적용** · 운영은 사용자 확인 뒤)

- 마이그레이션 `202612150101_j3c_last_owner_excludes_operators.sql`(한 거래 · `lock_timeout 5s`):
  ① `enforce_last_active_owner()` = 그 회사 **활성 · 어드민 단계 · 활성 플랫폼 운영자 아님** 멤버가 0 이 되면 `last_owner`(역할은 보지 않음 · `search_path = ''`),
  트리거 열 `update of role, status, tier, organization_id or delete` 로 다시 만듦 · ② 비상 접근 승인자 `is_organization_owner(uuid)` = 활성 어드민 단계 ·
  ③ 로그 가리기 `redact_activity_log_subject` 실행자 = 활성 어드민 단계(실행 권한 service_role 만 그대로). 끝 확인(세 함수 security definer · `search_path=""` ·
  `tier = 'admin'` 있음 · `role = 'owner'` 없음 · 트리거 열 · 클라이언트 실행 없음) — 아니면 되돌림.
- **예전보다 엄격해지는 곳:** 운영자 어드민만 남는 변경 · 역할 owner 지만 단계가 매니저인 사람만 남는 변경도 막힌다. 어드민 단계가 운영자뿐인 회사는 적용 뒤 어드민 변경이 모두 막힌다(R-J22).
  **넓어지는 곳:** 비상 접근 승인 · 로그 가리기 · 급여 결재자 바꾸기 · 본인 계좌 확정 · 로그 IP 를 이제 그 회사 어드민 단계 누구나(사무 관리자 · 전무 포함) 한다.
- **순서(운영):**
  1. `scripts/dev/0j-j3c-apply-check.sql`(읽기만) — `state = before` 와 아래 수:
     - **`orgs_without_real_admin` = 0 이어야 한다**(아니면 멈추고 사용자 확인 — `orgs_without_real_admin_list` 의 회사에 실제 어드민을 먼저 세운다).
     - `real_admins_per_org`(org8:실제 어드민 수:운영자 어드민 수) — 회사마다 실제 ≥ 1.
     - `rj14_no_team_active`(org8:팀 없는 활성 멤버 수 — 「미신청」에서 빠지는 사람) · `rj14_not_applied_pool`(org8:예전:새:예전만:새만 — `cleaning.work` 단계의 활성 멤버 중
       예전 역할 기준 · 새 현장 팀 기준 「미신청」 후보 수). 예전만 · 새만이 0 이 아니면 사용자 확인(R-J24).
     - `leave_docs_per_org`(org8:승인된 휴가계:승인자 없음(도장 「印」):도장 글자가 바뀌는 서류) — 지난 서류도 다시 그리면 승인자 본인 글자로 나온다.
     - `leave_approvers_per_org`(org8:`leave.approve` 를 가진 활성 · 운영자 아닌 멤버 수:운영자 수) · `leave_sole_approver_orgs`(그 수가 정확히 1 인 회사 수) —
       1 인 회사만 「어드민 혼자 본인 승인」이 돈다. 여러 어드민 회사는 지금과 같다. `sole_admin_fn` = before `false` · after `true`(함수 · `approval_kind` 칸).
  2. 마이그레이션 본문 실행.
  3. apply-check 다시 — `state = after` · `trigger_has_tier` · `approver_is_tier` · `redact_is_tier` = true · 운영자 빼기 `last_admin_excludes_operators` ·
     `approver_excludes_operators` · `redact_excludes_operators` = true · 낸 사람 확인 `sole_admin_checks_actor` = true(수정 1차) · `search_path = search_path=""` · `security_definer = true` ·
     `trigger_calls_function = true` · `client_execute = false|false` · 나머지 1번과 같음.
  4. 앱 배포(Vercel) — 어드민 단계 판정 · 마지막 어드민 · 청소 「미신청」 · 휴가계 도장이 바뀐다. 앱이 DB 보다 먼저 나가면 어드민 단계지만 owner 역할이 아닌 사람의
     로그 가리기가 DB 에서 막힌다(안전한 쪽) — 그래서 DB → 앱 순서.
- **어드민 혼자 회사의 연차 본인 승인(같은 마이그레이션 4번):** 표시 칸 `annual_leave_requests.approval_kind`(null | `sole_admin_self`) · 함수
  `approve_annual_leave_request_sole_admin(org, request, 낸 사람, 사유, 기대 사용일수)`(service_role 전용 · 낸 사람 ≠ 신청자면 `not_self` · 신청 줄 FOR UPDATE →
  그 회사 멤버십 FOR SHARE → 조직 줄 FOR UPDATE 뒤 세기 — NO KEY UPDATE 로는 INSERT 를 못 막아 FOR UPDATE 유지). 수정 1차가 서명을 바꿔 예전 4인자 함수를 먼저 지운다.
  시험(로컬 전용): `scripts/dev/0j-j3c-sole-admin-sim.sql`(begin … rollback, 회사 4종 × 본인 · 남의 신청) · `scripts/dev/0j-j3c-sole-admin-concurrency.sh`(두 세션 —
  A 가 두 번째 어드민 추가 · 단계 올림을 잡고 있는 동안 B 의 본인 승인이 기다렸다가 A 커밋이면 `not_sole`, A 되돌림이면 `ok`. 시험 회사는 끝에 지움).
- **로컬 결과(2026-12-10):** after = 위 기대값 그대로 · `orgs_without_real_admin = 0` · `real_admins_per_org = 11111111:5:0, 22222222:1:0` · `rj14_no_team_active` 없음 ·
  `rj14_not_applied_pool = 11111111:2:2:0:0, 22222222:0:0:0:0` · `leave_approvers_per_org = 11111111:5:0, 22222222:1:0` · `leave_sole_approver_orgs = 1` ·
  `sole_admin_fn = true` · (수정 1차 다시 돌림) 운영자 빼기 셋 · `sole_admin_checks_actor` = true · 본인 승인 시뮬 15칸(대리 `not_self` 포함) · 동시성 4칸 기대대로 ·
  `leave_docs_per_org` 없음(로컬에 휴가계 없음 — begin … rollback 으로 3줄 넣어 `3:1:3` · 승인자 글자 · 「印」 확인).
- **시험(로컬 전용):** `scripts/dev/0j-j3c-last-owner-sim.sql`(begin … rollback, 14칸 d1~d4 · e1~e4 · f1~f4 · g1 · g2). 로컬 결과: 되돌린 상태 d · e · f1~f3 · g `ok`, f4 `last_owner` /
  적용 뒤 d1~d4 · f3 · f4 · g2 `last_owner`, e · f1 · f2 · g1 `ok`.
- **되돌리기:** `scripts/dev/0j-j3c-rollback.sql`(한 거래) — 앱을 먼저 되돌린 뒤 실행. `enforce_last_active_owner` = `202611110003`(owner 역할 · `search_path = public`) ·
  트리거 열 `update of role, status, organization_id or delete` · `is_organization_owner` = `202612100101` · `redact_activity_log_subject` = `202612070601`(owner 역할) ·
  `approve_annual_leave_request_sole_admin` 지움(`approval_kind` 칸은 이미 본인 승인된 기록이라 남김 — 지우려면 끝 주석 두 줄).
  로컬 확인: 되돌린 뒤 apply-check `state = before` · 세 `*_is_tier` false → 마이그레이션 다시 적용 `state = after`.

## 0-J J3d — 시급 판정을 고용 형태 이력으로 (2026-12-10 구현 · 커밋 전 · DB 변경 없음 · 배포 전 확인 필요)

시급 판정이 역할 이름에서 `employment_type_history` 의 그날 줄로 바뀐다. 줄이 없으면 결정 6 기본값(역할 `part_time_staff` → 시급, 그 밖 → 시급 아님)을 쓴다
(`docs/engineering/17-appendix/17f-0J-roles.md` §5 「J3d 결과」). 그래서 **역할 `staff` 인데 이력 줄이 없는 활성 멤버**는 배포하면 판정이 시급 → 시급 아님으로 바뀐다.
마이그레이션은 없다. 하지만 배포 전에 아래 순서를 꼭 지킨다.

1. **읽기 확인**: `scripts/dev/0j-j3d-history-gap.sql` 을 운영 SQL 편집기에서 돌린다. 이 쿼리는 select 한 문장뿐이라 운영에서 그대로 돌려도 된다.
   회사마다 `staff_without_history`(판정이 바뀌는 사람 수)와 `staff_without_history_ids`(user_id 만, 이름 · 메일 없음)가 나온다.
   `part_time_without_history` 는 참고용이다(기본값이 시급이라 판정이 바뀌지 않는다).
2. **사람마다 사용자 판정**: 나온 사람마다 「시급이 맞나」를 사용자가 정한다. 관리자 › 근태 › 시급 화면에서 『고용 형태 미정』 태그인 사람을 골라 고용 형태를 저장한다(첫 이력 줄이 생긴다).
3. **필요하면 이력 줄 넣기**: 시급이 맞는 사람에게만 `employment_type_history` 에 `hourly` 줄(시작일 = 그 사람의 계약 시작일)을 넣는다.
   운영 데이터 변경이라 사용자 허락이 있어야 한다. 넣은 뒤 1번 쿼리를 다시 돌려, 남은 사람이 모두 「시급 아님」이 맞는지 확인한다.
4. **그 뒤에만 배포**: 앱 배포(main 푸시)는 1~3 이 끝난 뒤에 한다. 배포도 사용자 컨펌이 있어야 한다.

## 0-J J3e — 처음 출근 시각 기본값을 근무 조건으로 (2026-12-10 구현 · 커밋 전 · **로컬만 적용** · 운영은 사용자 확인 뒤)

새 표 `work_conditions` · 사람 소속 지점 칸 `memberships.home_site_id` · 지킴 트리거(`supabase/migrations/202612160101_j3e_work_conditions.sql`). **미리 채우기 없음**
(사용자 2026-12-10). 새 앱은 이 표 · 칸을 읽으므로 **마이그레이션 → 배포** 순서(반대면 청소 배정 화면이 「표 없음」으로 오류). 자세한 규칙:
`docs/engineering/17-appendix/17f-0J-roles.md` §5 「J3e 결과」.

1. **적용 전 확인**: `scripts/dev/0j-j3e-apply-check.sql` 을 운영 SQL 편집기에서 돌린다(읽기만). `state = before` · `to_nine_list` · `to_nine_off_list` · `to_nine_self`
   (+ `_members` 멤버 id) = 배포 뒤 9:45 → 9:00 으로 바뀌는 사람 — 사용자에게 보인다.
2. **마이그레이션 적용**: 대시보드 SQL 편집기로 파일 그대로(한 거래 · `lock_timeout 5s`). 사용자 허락 뒤에만.
3. **적용 후 확인**: 같은 확인을 다시. 기대 `state = after` · `table_exists` · `home_site_column` true · `work_condition_rows = 0` · `site_rows_other_org = 0` ·
   `home_sites_set = 0` · `home_site_other_org = 0` · `rls_enabled = true` · `policies = 4` · `anon_privileges` 빈 값 · `authenticated_privileges = DELETE,INSERT,SELECT,UPDATE` ·
   `home_site_fk` 에 `ON DELETE SET NULL (home_site_id)` · `guard_trigger` 켜짐 · `guard_function_exec` 빈 값.
4. **배포**(main 푸시, 사용자 컨펌 뒤).
5. **배포 직후 Haru 어드민이 근무 조건 · 소속 지점 · 사람별 시각을 넣기 전까지는 모두 9:00** — 대시보드 청소 배정 설정 › 사람별 탭 「근무 조건」 표(예: 현장 9:45) ·
   사람별 줄 「소속 지점」 · 처음 출근 시각(사용자 할 일, 19 C).

되돌리기(사고 때만): 앱을 먼저 이전 배포로 → `scripts/dev/0j-j3e-rollback.sql`(트리거 · 함수 · 소속 지점 칸 · 표 · 제약 지움 — 어드민이 넣은 근무 조건 · 소속 지점은 사라짐).
로컬 시험(2026-12-10): before → 적용 → after → `scripts/dev/0j-j3e-guard-sim.sql`(끝에 rollback — 다른 회사 지점 23503 · memberships 직접 고치기 42501 · 트리거 42501 ·
RLS) → 되돌리기 → 다시 적용, 모두 통과.

## 핫픽스 판매 캘린더 보기 — `ops_calendar.view` (2026-12-11 구현 · 커밋 전 · **로컬만 적용** · 운영은 사용자 확인 뒤)

새 키 `ops_calendar.view`(어드민 · 매니저) + 판매 캘린더 기록 표 3개 읽기 정책(`supabase/migrations/202612161101_hotfix_ops_calendar_view.sql`, 덧붙이기만).
**J4(`202612170101`) 보다 먼저** 적용한다. 새 앱은 이 키로 메뉴 · 문을 열므로 **마이그레이션 → 배포** 순서(반대면 매니저 화면에서 판매 캘린더가 계속 안 보이고,
화면이 열려도 이력 · 전송 기록이 비어 보인다 — 어드민은 순서와 상관없이 그대로).

1. **적용 전 확인**: `scripts/dev/hotfix-calview-apply-check.sql` 을 운영 SQL 편집기에서 돌린다(읽기만). 기대 `state = before` · `tier_rows` 빈 값 · `calendar_policies = 0` ·
   `old_ops_admin_policies = 3` · `ops_admin_tiers = admin`. `per_org`(org8:활성 매니저 수:새로 보게 되는 수) · `gain_total` 을 사용자에게 보인다.
2. **마이그레이션 적용**: 대시보드 SQL 편집기로 파일 그대로(한 거래 · `lock_timeout 5s`). 사용자 허락 뒤에만.
3. **적용 후 확인**: 같은 확인을 다시. 기대 `state = after` · `tier_rows = admin,manager` · `policy_row = 1` · `role_rows = 5` · `calendar_policies = 3` ·
   `old_ops_admin_policies = 3` · `ops_admin_tiers = admin`.
4. **배포**(main 푸시, 사용자 컨펌 뒤). 확인: 매니저 계정 — 판매 캘린더 메뉴 보임 · 가동률 · 매출 · 전표 · 자동화 메뉴 없음 · Beds24 크레딧 없음.

되돌리기(사고 때만): 앱을 먼저 이전 배포로 → `scripts/dev/hotfix-calview-rollback.sql`(새 정책 3개 · 키 줄 · 기록 줄만 지움).
로컬 시험(2026-12-11): before → 적용 → 다시 적용(같은 결과) → after → `scripts/dev/hotfix-calview-role-sim.sql`(끝에 rollback — 매니저 = 자기 회사 줄만 ·
다른 회사 0 · 스태프 0), 모두 통과.

**단계 표 운영 반영 뒤 확인(J5 ④ 고치기 M1 · 2026-12-13 · 공통)**: `capability_tiers` 를 바꾸는 마이그레이션을 운영에 적용한 뒤에는 `scripts/dev/capability-tiers-check.sql`(읽기 전용 ·
select 만)을 돌려 단계마다 `keys` · `md5` 가 파일 머리의 `expected` 줄과 같은지, `unknown_keys = 0` 인지 본다. `expected` 줄은
`src/lib/__tests__/j1-capability-tiers.test.ts` 가 `TIER_CAPABILITIES` 로 다시 계산해 비교하므로 TS 를 바꾸면 이 파일도 같이 고쳐야 테스트가 통과한다
(같은 테스트가 `supabase/migrations/*.sql` 전체를 훑어 단계 표 DML 이 있는 파일을 모으고, 목록에 없는 파일이 생기면 실패한다). 로컬 2026-12-13: 어드민 57 · 매니저 32 · 스태프 1, 지문 일치.

## 0-J J4 — 살아 있는 RLS 가 역할을 보지 않게 · 공지 대상을 단계 · 고용 형태 · 팀으로 (2026-12-11 구현 · 커밋 전 · **로컬만 적용** · 운영은 사용자 확인 뒤)

마이그레이션 `supabase/migrations/202612170101_j4_rls_capabilities.sql`(한 거래 · `lock_timeout 5s`). 역할을 직접 보던 정책 **9개 → 0개**
(공지 6 · request-images 2 · `organizations` 수정 1 — 지움). 공지에 새 칸 `target_tiers` · `target_employment_types` · `target_team_ids` 를 더하고 지난 공지를
`target_roles` 에서 옮긴다(`target_roles` 는 J6 까지 남음 — 확장 단계). 자세한 규칙: `docs/engineering/17-appendix/17f-0J-roles.md` §5 「J4 결과」.
**마이그레이션 → 배포** 순서(새 앱은 새 칸을 읽고 쓴다. 옛 앱이 `target_roles` 만 써도 호환 트리거가 새 칸을 채운다).
**먼저 적용된 것**: 바로 위 핫픽스 `202612161101_hotfix_ops_calendar_view`(판매 캘린더 보기 키 · 기록 표 3개 읽기 정책)는 **운영에 이미 적용됨**(2026-12-11,
`acdb6d54`) — J4 는 그 뒤에 적용한다. 핫픽스 정책은 역할을 보지 않아 J4 확인의 `role_ref_policies` 수에 들어가지 않는다.

1. **적용 전 확인**: `scripts/dev/0j-j4-apply-check.sql` 을 운영 SQL 편집기에서 돌린다(읽기만, 사람 이름 · 메일 없음 — 수와 id 앞 8글자).
   기대 `state = before` · `role_ref_policies = 9` · `org_update_policy = true` · `storage_role_diffs = 0` · `target_roles_checks`(옛 대상 체크 이름 —
   이름과 상관없이 정의에 `target_roles` 가 들어간 체크를 모두 지운다) · `updated_at_trigger`(있으면 `enabled`, 없어도 마이그레이션은 돈다) ·
   `empty_roles_targeted = 0`(대상 지정인데 `target_roles` 가 빈 공지 — 0 이 아니면 마이그레이션이 멈춘다) · `empty_roles_announcements`(빈 `target_roles` 공지는
   옛 체크상 「전체」뿐 — 받는 사람 그대로) · `draft_diff_rows = 0`(초안도 비교 — 보관은 제외). 사용자에게 보일 것:
   `targeted_announcements`(대상 지정 공지 발행/전체) · `unmappable_announcements` · `unmappable_list`(역할 묶음이 단계 · 고용 형태로 정확히 안 옮겨지는 공지) ·
   `diff_rows`(사람 · 표 · 동작마다 `intended` / `NOT-intended`). `organizations:update:intended` 줄 = 그 회사 owner · 전무 멤버가 REST 로 회사 정보를 직접
   고치던 길이 닫힘(앱은 서비스 키로만 고친다 — 의도). ★ `NOT-intended` 가 있으면 멈추고 사용자에게 보인다.
2. **마이그레이션 적용**: 대시보드 SQL 편집기로 파일 그대로. 사용자 허락 뒤에만. 받는 사람이 바뀌는 공지가 있으면 마이그레이션이 스스로 멈춘다 — 사용자가
   차이를 보고 받아들인 경우에만 같은 실행 맨 앞에 `set foldy.j4_accept_announcement_diffs = 'on';` 을 넣는다.
3. **적용 후 확인**: 같은 확인을 다시. 기대 `state = after` · `role_ref_policies = 0` · `role_ref_policy_list` 빈 값 · `org_update_policy = false` ·
   `announcement_policies_new = 6` · `storage_policies_new = 2` · `is_target_fn = definer|search_path=""|authenticated,service_role`(anon 없음 — anon 의 공지
   읽기는 J4 전과 같이 42501) · `map_fn_exec = authenticated,service_role|authenticated,service_role`(옮김 함수 2개 — public · anon 회수) ·
   `target_roles_checks` 빈 값 · `updated_at_trigger = enabled` · `empty_roles_targeted = 0` · `draft_diff_rows = 0` · `after_draft_diff_rows = 0` ·
   `employment_fn_client_exec` · `sync_fn_client_exec` 빈 값 · `folder_open_fn = search_path=""|authenticated,service_role` · `sync_trigger = enabled` ·
   `target_check` 새 식 · `backfill_mismatch = 0` · `announcement_diff_rows = 0` · `after_announcement_diff_rows = 0`.
4. **배포**(main 푸시, 사용자 컨펌 뒤).

되돌리기(사고 때만): 앱을 먼저 이전 배포로 → `scripts/dev/0j-j4-rollback.sql`(정책 9개를 J4 전 정의로 · 새 함수 · 트리거 · 칸 지움 — 정책 md5 가 J4 전과 같음을
로컬에서 확인). 새 칸에만 있던 대상(J4 뒤 팀으로 고른 공지 등)은 사라진다.
로컬 시험(2026-12-11): before → 적용 → after → `scripts/dev/0j-j4-guard-sim.sql`(끝에 rollback — 단계 · 고용 형태 · 팀별 보이는 공지 수 · 남의 댓글 · 읽음 쓰기
42501 · 다른 회사 팀 · 빈 대상 · 잘못된 고용 형태 23514 · `organizations` 직접 수정 0행 · request-images 올리기) → 되돌리기 → 다시 적용, 모두 통과.

### 0-J J5 (DB) — `202612220101_j5_tier_teams_targets.sql` (운영 반영 끝 2026-12-14 · 0102 와 함께)

설계 · 결과: `docs/engineering/17-appendix/17f-0J-roles.md` §5 「J5 결과(DB)」. 한 거래(`lock_timeout 5s`) · 끝에 스스로 확인(기본 팀 중복 · 스냅샷 · search_path · 실행 권한)하고 어긋나면 멈춘다.
- 로컬 적용: `docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 < supabase/migrations/202612220101_j5_tier_teams_targets.sql` 뒤
  `supabase_migrations.schema_migrations` 에 `202612220101` 한 줄.
- 로컬 시험: `scripts/dev/0j-j5-role-sim.sql`(끝에 rollback, `cases 114 | pass 114 | fail 0` — 오류는 sqlstate + 메시지까지 맞춤, teams 권한 4칸 · 받는 사람 수 공지 id 7칸(없는 id · 다른 회사 공지 id 22023 `invalid_announcement` 포함) 포함) ·
  `bash scripts/dev/0j-j5-race-check.sh`(세션 셋으로 행위자 내리기 ↔ 단계 바꾸기 경합, pg_locks 로 기다림 확인, 끝에 지움 — `cases 4 | pass 4 | fail 0`).
- **적용 전 읽기 전용 확인(운영 — 대시보드 SQL 편집기, 결과를 사용자에게 보고 · 쓰기 없음)**: ① 실제 어드민이 0 인 회사가 있으면 적용 전에 사용자 판단
  (R-J21 · `last_owner` 가 그 회사를 지키지 못한다) ② 기본 이름 팀이 없는 회사 × 종류는 `default_kind` 가 비고, 다음 멤버는 그 종류의 가장 오래된 팀으로 간다
  (팀이 아예 없으면 새 기본 팀을 만든다) — 몇 곳인지 보고 ③ 지운 팀을 가리키는 공지는 스냅샷에 이름이 없다(화면은 이름 없이 표시) — 개수 보고.

  ```sql
-- ① 회사마다 실제 어드민 수(활성 · 어드민 단계 · 운영자 아님) — 0 인 회사는 R-J21 · last_owner 판정 전 확인
select o.id, o.name,
  count(m.*) filter (where m.status = 'active' and m.tier = 'admin'
    and not exists (select 1 from public.platform_admins pa where pa.user_id = m.user_id and pa.is_active)) as real_admins
from public.organizations o left join public.memberships m on m.organization_id = o.id
group by o.id, o.name order by real_admins, o.name;
-- ② 기본 이름 팀이 없는 회사 × 종류(이름을 바꿨거나 팀이 없음) — backfill 이 기본 팀을 못 정하고 default_kind 가 비어 있게 됨
select o.id, o.name, k.kind,
  (select count(*) from public.teams t where t.organization_id = o.id and t.kind = k.kind) as teams_of_kind
from public.organizations o
cross join (values ('field'::public.team_kind, '현장'), ('office'::public.team_kind, '사무실')) as k(kind, default_name)
where not exists (select 1 from public.teams t where t.organization_id = o.id and t.kind = k.kind and t.name = k.default_name)
order by o.name, k.kind;
-- ③ 지운 팀을 가리키는 공지(스냅샷에 이름이 남지 않음 — 화면은 이름 없이 「삭제된 팀」)
select a.organization_id, a.id, a.created_at,
  array(select x from unnest(a.target_team_ids) x where not exists (select 1 from public.teams t where t.id = x)) as missing_team_ids
from public.announcements a
where exists (select 1 from unnest(a.target_team_ids) x where not exists (select 1 from public.teams t where t.id = x))
order by a.created_at desc;
  ```
- **운영 순서(사용자 컨펌 뒤): 앱을 먼저 배포한 뒤 마이그레이션(대시보드).** 이유:
  - 반대로(예전 앱 + J5 DB) 하면 예전 앱의 `setEmploymentType`(서버 키로 직접 쓰기)은 insert 는 되지만 지우기 · 기간 닫기가
    `employment_type_actor_required` 로 실패하고, 이어지는 보상 delete 도 같은 이유로 실패해 **기간이 겹치는 열린 줄 2개가 남는다 — 데이터가 깨진다.**
  - 새 앱 + 예전 DB 는 `apply_employment_type_change` · `change_member_tier` 가 없어서 오류만 나고 아무것도 쓰지 않는다 — 안전. 배포와 적용 사이에는 그 화면만 실패한다.
  - 나머지(새 칸은 기본값 · 생성 칸, 바뀐 함수는 인자 · 권한이 같음)는 어느 순서든 안전. 개발 시드도 이제 어드민 이름 + RPC 로만 쓴다.
  - 마이그레이션 실행 순서: ① `202612220101_j5_tier_teams_targets.sql` → ② `202612220102_teams_grants.sql`(운영엔 2026-12-13 같은 내용이
    이미 들어가 있지만 그대로 다시 실행한다 — grant / revoke 만이라 결과가 같고, 마이그레이션 기록도 이걸로 맞춰진다. pms-plan 판정 2026-12-13).
- 되돌리기(사고 때만): **DB 먼저 → 그다음 앱**(같은 이유 — 예전 앱 + J5 DB 조합을 만들지 않는다. 그 사이 J5 앱의 고용 형태 · 단계 바꾸기는 오류만 난다) →
  `scripts/dev/0j-j5-rollback.sql`(새 함수 · 트리거 · 칸 지움, 다시 쓴 함수 4개는 J4 · 202610230007 · J3 정의로). 팀 스냅샷 · 기본 팀 표시는 사라짐, `member.tier` 기록 줄은 남음.
  **J5 공지는 `target_roles = []` 로 저장된다(J5 ⑤ — pms-plan 판정 2026-12-13 절충).** 되돌린 동안: ① J4 PC 목록 · 패널에서 그 공지 대상 칸이 비어 보임
  ② 모바일은 대상 대신 일반 글자 ③ J4 작성 창에서 열면 저장이 막히거나 역할을 다시 고르면 팀 대상을 덮어씀. 읽기 권한 · 알림은 그대로(세 칸 + 판정 함수).
  **되돌린 동안 J4 작성 창에서 J5 공지를 고치지 말 것.** 스크립트 머리말에도 같은 글.

### 0-J J5 ⑦ 초대 단계 — `202612220103_j5_invite_tier.sql` (2026-12-14, 운영 반영 끝 — 적용 전 살아 있는 코드 0)

- 로컬 적용: `docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 < supabase/migrations/202612220103_j5_invite_tier.sql`. 확인 `scripts/dev/0j-j5-role-sim.sql` 「I」.
- **운영 순서(사용자 컨펌 뒤): 앱 배포 → 0101 → 0102 → 0103 을 이어서 적용**(J5 묶음 순서 하나, pms-plan 판정). 창을 짧게 — 앱이 올라가면 바로 세 파일.
- **창마다 무엇이 안 되는지**(로컬 실측 2026-12-14 — J5 앱 함수를 0103 블록만 되돌린 DB 에 직접 호출, 예전 앱 쪽은 service_role 직접 쓰기로 흉내):

  | 창 | 안 되는 것 | 되는 것 |
  | --- | --- | --- |
  | 새 앱 + 예전 DB(0103 전) | 초대 만들기 · 켜기 · 끄기 · 지우기 → `save_failed` 안내(500 아님). 목록 · 「쓸 수 있는 코드」 수는 빈 칸 · 0 | 가입 미리보기 · 합류(책임자 칸이 없으면 확인을 건너뛰고 예전 가입 RPC 그대로) |
  | 예전 앱 + 새 DB(앱만 먼저 되돌렸을 때) | 끄기 · 켜기 · 지우기 → `invite_actor_required`(예전 앱이 하는 사람을 못 넘김). 목록이 「멈춤」 코드를 쓰는 중으로 보임 — 그 코드 합류는 `invite_inactive` | 만들기(`created_by_user_id` 로 지나감 · 책임자 = 만든 사람) · 합류 |

  예전 결정 B 문단의 「매니저도 끄기 가능」은 고치기 1 A 로 바뀜 — 줄 수 있는 단계의 코드만. i35 ②: 책임자가 그 단계를 더는 못 주면 코드는 멈춤(합류 `invite_inactive`), 다시 켜면 켠 사람이 책임자.
- **0103 적용 전 멈출 코드 점검(읽기만, 고치기 4 — pms-plan 판정).** 0103 은 기존 코드의 책임자를 `created_by_user_id` 로 채우고, 합류 때
  책임자가 지금도 그 단계를 줄 수 있는지 본다(i35 ②) — 그래서 지금 켜진 코드 가운데 적용 순간 멈추는 코드가 있을 수 있다. 아래 select 하나로 미리 센다.
  - 누가 · 언제: **pms-plan 이 운영 DB 에서 읽기 전용으로 두 번** — ① 푸시 허락을 묻기 전 ② 0103 적용 직전(SQL 편집기, 쓰기 없음).
  - 무엇을: 켜져 있고 기한이 남은(또는 없는) 코드. 0101 · 0103 의 칸 · 함수 없이 돈다 — `created_by_user_id` · 지금 멤버십 · 단계 · `default_role` 의 기본 단계만 쓰고,
    `tier_change_allowed` · `member_management_rank`(활성 운영자 = 어드민) 규칙을 SQL 로 풀어 썼다. 고용 형태 코드는 지금 운영에 없어 따지지 않는다.
  - 출력: 회사별 · 이유별 개수와 코드 id 목록(코드 값은 내지 않음). 이유 `no_profile`(created_by 비었거나 프로필 없음) · `left_company`(그 회사 활성 멤버 아님) · `tier_short`(단계 부족).
  - 멈출 코드가 있으면 **사용자가 고른다**: 그대로 둔다 / 적용 뒤 어드민이 다시 켠다(켠 사람이 책임자) / 새 코드를 발급한다. **운영 데이터를 미리 고치지 않는다.**
  - 로컬 확인(2026-12-14): 같은 고정 데이터(멀쩡 2 · 매니저 책임자의 어드민 · 매니저 코드 · 스태프 책임자 · 정지 · 프로필 삭제 · 회사 밖 운영자 · 꺼짐 · 기한 지남)로
    0103 전 · 뒤 모두 `left_company 2 · no_profile 1 · tier_short 3` — 0103 뒤 가입 RPC 를 코드마다 실제로 불러 `invite_inactive` 6건과 같은 코드. role-sim 「I」 멈춤 경우
    (i35b · i35c · i35j = 단계 부족, i35m = 정지, i35o = 삭제, i35d = 멈추지 않음)와 같은 갈래.

  ```sql
  -- 0-J J5 ⑦ — 0103 적용 전 멈출 코드 점검(읽기만). 0101 · 0103 함수 · 칸 없이 돈다.
  -- 대상: 켜져 있고 기한이 남았거나 없는 코드. 책임자 = 0103 이 채울 값(created_by_user_id).
  -- 단계 판정 = tier_change_allowed(책임자 순위, 'staff', 코드 단계) 를 풀어 씀: 어드민은 전부, 매니저는 스태프 코드만, 그 밖은 없음.
  -- 책임자 순위 = member_management_rank 를 풀어 씀: 그 회사 활성 멤버여야 하고, 활성 운영자면 어드민, 아니면 멤버 단계.
  with codes as (
    select ic.id, ic.organization_id, ic.created_by_user_id,
           case ic.default_role::text
             when 'owner' then 'admin' when 'senior_managing_director' then 'admin' when 'office_admin' then 'admin'
             when 'cs_staff' then 'manager' when 'field_manager' then 'manager'
             else 'staff' end as code_tier
      from public.invite_codes ic
     where ic.is_active
       and (ic.expires_at is null or ic.expires_at >= now())
  ),
  judged as (
    select c.id, c.organization_id, c.code_tier,
           p.id is not null as has_profile,
           m.user_id is not null as is_member,
           case
             when m.user_id is null then null
             when exists (select 1 from public.platform_admins pa where pa.user_id = c.created_by_user_id and pa.is_active) then 'admin'
             else coalesce(m.tier::text,
                           case m.role::text
                             when 'owner' then 'admin' when 'senior_managing_director' then 'admin' when 'office_admin' then 'admin'
                             when 'cs_staff' then 'manager' when 'field_manager' then 'manager'
                             else 'staff' end)
           end as issuer_rank
      from codes c
      left join public.profiles p on p.id = c.created_by_user_id
      left join lateral (
        select mm.user_id, mm.tier, mm.role
          from public.memberships mm
         where mm.organization_id = c.organization_id
           and mm.user_id = c.created_by_user_id
           and mm.status = 'active'
         limit 1
      ) m on true
  )
  select organization_id,
         reason,
         count(*) as codes,
         array_agg(id order by id) as code_ids
    from (
      select j.*,
             case
               when not j.has_profile then 'no_profile'        -- created_by 비었거나 프로필 없음
               when not j.is_member then 'left_company'        -- 그 회사 활성 멤버 아님
               when not (j.issuer_rank = 'admin' or (j.issuer_rank = 'manager' and j.code_tier = 'staff')) then 'tier_short'
             end as reason
        from judged j
    ) r
   where reason is not null
   group by organization_id, reason
   order by organization_id, reason;
  ```
- 되돌리기(사고 때만): **DB 먼저 → 앱**(17f 와 같은 순서 — 그 사이 창은 표 첫째 줄: 정의된 오류만 나고 합류는 된다. 앱을 먼저 되돌리면 둘째 줄 창 — 끄기 · 지우기가 막히고 멈춘 코드가 쓰는 중으로 보인다). `scripts/dev/0j-j5-rollback.sql` 맨 앞 「⑦」 블록(트리거 · RPC 2개 지움, 합류 함수는 0101 정의로, 칸 세 개(`tier` · `employment_type` · `issued_by_user_id`) 지움 — 그 사이 만든 코드는 역할 기본 단계로 합류, 고용 형태는 사라짐).

### teams 표 권한 — `202612220102_teams_grants.sql` (2026-12-13)

- 2026-12-13 teams 권한 복구 — 운영 적용 끝 (202612220102 는 같은 내용, 다시 실행해도 같음)
  (증상: 운영 `public.teams` 에 authenticated · service_role SELECT 가 없어 `permission denied for table teams` — `src/lib/cleaning-assign/data.ts:92` · `src/lib/work-conditions-server.ts:34`. 사용자가 대시보드 SQL 로 고침.
  파일은 grant / revoke 만: authenticated SELECT · service_role SELECT/INSERT/UPDATE/DELETE · anon 전부 회수 · authenticated 쓰기류 회수. 로컬 적용 2026-12-13, 두 번 돌려 같은 결과 확인.)

### 0-J J6b DB 정리 — `202612220104_j6b_cleanup.sql` (2026-12-14, 운영 반영 끝 — 적용 뒤 확인 `false | false | 1`)

- 내용: `apply_employment_type_change` 에 합류와 같은 advisory lock + 잠금 아래 열린 줄 다시 보기(낡은 미리 읽기 = `stale`, 아무것도 안 씀) ·
  `employment_type_history_one_open_idx`(한 사람 열린 줄 하나) · `has_capability` anon 실행 회수 · `organizations` authenticated UPDATE 회수. 자세히 05 「0-J J6b」.
- **0103 에 기댄다 — 0101 → 0102 → 0103 → 0104 순서**(J5 묶음 뒤 같은 창 또는 그 뒤 아무 때나). 잠금 열쇠가 0103 `join_organization_with_invite_code` 와 같아야
  합류 · 바꾸기가 한 줄로 선다 — 0103 없이 0104 만 올리면 바꾸기끼리만 한 줄로 서고 합류와는 따로 돈다(오류는 없음). 0101 의 `can_change_employment_type` ·
  고용 이력 트리거는 꼭 있어야 한다(없으면 함수 만들기가 실패하지는 않지만 부를 때 오류).
- **앱과의 순서: 상관없음.** 함수 서명 · 결과 값이 그대로이고, 새 결과 `stale` 은 지금 앱(`setEmploymentType`)이 「ok 아님 = `error`」로 받아 「저장 실패」로 알린다
  (다시 누르면 새로 읽어 성공). 멤버십 줄이 없는 대상의 `invalid` 도 같은 길(앱은 그 회사 멤버만 고르므로 보통 안 남). 타입(`src/types/database.ts`) 바뀜 없음.
- **적용 전 확인(읽기만 — 운영 SQL 편집기, pms-plan)**: 열린 줄이 둘 이상인 사람이 있으면 0104 는 `j6b_open_rows_overlap` 으로 **멈춘다**(아무것도 안 바뀜 — 거래 하나).
  아래가 0행이어야 한다. 행이 있으면 사용자에게 보여 주고 고를 때까지 적용하지 않는다(운영 데이터를 미리 고치지 않는다).

  ```sql
  -- 0-J J6b — 0104 적용 전: 한 사람 열린 고용 형태 줄이 둘 이상인지(읽기만). 0행이어야 한다.
  select organization_id, user_id, count(*) as open_rows, array_agg(effective_from order by effective_from) as froms
    from public.employment_type_history
   where effective_to is null
   group by organization_id, user_id
  having count(*) > 1;
  ```
- 적용 뒤 확인(읽기만): `select has_function_privilege('anon', 'public.has_capability(uuid, uuid, text)', 'execute'), has_table_privilege('authenticated', 'public.organizations', 'update'), (select count(*) from pg_indexes where indexname = 'employment_type_history_one_open_idx');`
  → `false | false | 1`. 운영은 anon 실행이 0104 전에도 없었다(17f R-J5, 2026-12-10) — 첫 칸은 원래 `false`.
- 로컬 적용: `docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 < supabase/migrations/202612220104_j6b_cleanup.sql`(두 번 돌려도 같음).
  확인 `scripts/dev/0j-j6b-role-sim.sql`(rollback) · `bash scripts/dev/0j-j6b-race-check.sh`(세션 셋 · 끝에 지움). 되돌리기 `scripts/dev/0j-j6b-rollback.sql`
  — **`has_capability` anon 실행은 되돌리지 않는다**(J6b 리뷰: 운영은 0104 전에도 없었고, 다시 주면 R-J5 노출 — 로그인 없이 남의 멤버십 · 권한 묻기 — 이 열린다.
  로컬도 같은 상태로 둔다). 되돌리기 = 고용 형태 함수 0101 정의 · 인덱스 지움 · organizations authenticated UPDATE 다시 줌.
  로컬에서 되돌리기(`false | true | 0`) → 다시 적용(`false | false | 1`) 확인(2026-12-14).

### 0-I ① 알림 채널 — `202701220101` → `202701220102` → `202701220103` → `202701220104` (2026-12-21, **운영 미적용 · 커밋 전**)

- **순서: 0101 → 0102 → 0103 → 0104, 그다음 바로 코드 배포**(대시보드 SQL 편집기, 사용자 컨펌 뒤). 0102 의 외래 키는 0101 의 고유 (`id`, `organization_id`) 가 있어야 한다. 0104(저장 함수 둘)가 없으면 새 코드의 「사건 켜기」 · 「건물 · 언어 저장」이 `save_failed` 로 끝난다(보내기는 그대로).
- **0103 은 같은 Slack 채널을 가리키던 자리 여럿을 알림 채널 하나로 모은다(남길 순서: 이미 알림 채널인 자리 → `ops_alert` → `daily_report` → 이름 순서, 04 「알림 채널」). 두 번 돌려도 두 번째는 0줄**(0101 의 유니크 `notification_channels_external_key`). 적용 뒤 `select organization_id, external_id, count(*) from notification_channels where external_id is not null group by 1, 2 having count(*) > 1` 은 0줄이어야 한다.
- **마이그레이션 뒤 15분 안에 코드를 배포한다.** 옛 코드는 새 대기열 모양(`channel_id` · `dedupe_key` 필수)에 줄을 넣지 못한다 — 그 사이 열린 넘김은 새 코드의 다시 채우기(1~15분 전에 열린 넘김)가 이어 준다. 15분을 넘기면 그 넘김은 Slack 으로 가지 않는다(앱 안 알림은 그대로).
- **코드를 마이그레이션보다 먼저 배포하지 않는다** — 새 코드는 새 표 · 새 칸을 읽어 채널 알림이 조용해진다(직원 앱 알림은 그대로).
- **배포 뒤 0103 을 다시 돌리지 않는다.** 구독 표에 줄이 있으면 데이터 옮기기를 건너뛰게 막아 두었지만(회사가 지운 채널 · 구독이 되살아나지 않게), 다시 돌릴 이유가 없다.
- **바꾼 직후 한 번의 중복은 정상** — 계속되고 있던 시스템 경보는 새 키로 채널마다 한 번 다시 나간다.
- **고객 1번(우리 회사)은 배포 뒤 설정 › 연결에서 운영 알림 채널을 한 번 고른다** — 서버 env 웹훅은 채널 알림에 쓰지 않아서, 고르기 전에는 시스템 경보 · 넘김이 Slack 으로 가지 않는다.
- 로컬 Supabase 에 네 파일을 차례로 올려 확인했다(2026-12-21, `docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 < <파일>`). 처음 0103 은 `app_language = text` 비교 오류로 멈췄고(회사 기본 언어 칸은 enum) `::text` 로 고쳤다 — 시험 DB 도 같은 enum 을 쓰게 바꿨다.
- 확인: `FOLDY_PGLITE_DIR=… npx vitest run src/lib/__tests__/notification-channels-sql`(네 파일을 차례로 두 번 올려 본다) · 역할 시험 `scripts/dev/notif-slack-queue-role-sim.sql`(로컬 Supabase 전용 · rollback).

### 0-I D 웹훅 채널 — `202702060101_notification_webhooks.sql` (**운영 적용 끝 2026-12-24 · 코드 `72713456` main 배포**)

- **순서: 마이그레이션 → 코드 배포**(대시보드 SQL 편집기, 사용자 컨펌 뒤). 새 코드의 웹훅 화면과 보내기는 이 파일의 표 · 함수를 쓴다.
- **새 환경 변수 없음.** 호출 주소는 `app_cron_base_url()`, 토큰은 알림 발송과 같은 Vault 값 `notification_dispatch_cron_token` 을 쓴다.
- pg_cron 작업 두 개를 등록한다: `notification-webhook-dispatch`(매분 — 보낼 줄이나 알릴 자동 중지가 있을 때만 `/api/cron/webhooks` 호출) · `notification-webhook-cleanup`(매일 18:50 UTC). 다시 돌려도 지운 뒤 새로 걸어 하나씩만 남는다.
- 적용 뒤 확인: `select jobname, schedule, active from cron.job where jobname like 'notification-webhook-%'` 는 2줄, 모두 `active = true`.
- 로컬 적용: `docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 < supabase/migrations/202702060101_notification_webhooks.sql`.
- 시험: `FOLDY_PGLITE_DIR=… npx vitest run src/lib/__tests__/webhook-deliveries-sql`(PGlite). `webhook-*-local.test.ts` 세 개는 로컬 Supabase 가 떠 있어야 돈다.

### 0-J J6c 1단계 DB 준비 — `202701180101` → `202701180201` (2026-12-18, **로컬만 적용 · 운영 미적용 · 커밋 전**)

- `202701180101_j6c_trainer_employment_data.sql`(운영 미적용) — 현장 관리자 교육 담당 켜기 · 이력 없는 아르바이트(활성 · 초대됨 · 정지)에 시급 줄.
  끝에서 「회사 날짜 오늘을 덮는 이력 줄」이 없는 아르바이트가 남으면 멈춘다(고용 형태를 바꿀 수 있는 활성 멤버가 없는 회사 등 — 손으로 이력을 넣고 다시).
- `202701180201_j6c_role_free_functions.sql`(운영 미적용) — 옛 역할 없이 도는 DB 함수 · 호환 트리거. **처음에 같은 확인을 해서 0101 이 안 됐으면 멈춘다**
  (`apply 202701180101_j6c_trainer_employment_data.sql first`).
- **순서: 0101 → 0201**(대시보드 SQL 편집기, 사용자 컨펌 뒤). 앱 배포와 순서 상관없음. 확인 SQL 은 0101 머리 주석, 되돌리기 `scripts/dev/j6c-1-rollback.sql`,
  역할 시험 `scripts/dev/j6c-1-role-sim.sql`(로컬 전용 · rollback). 자세히 `docs/engineering/17-appendix/17g-J6c-role-removal.md` §4 · §5 · §6.

### AI 손님 메시지 묶음 B — `202612260101` ~ `0103` (2026-12-14 운영 반영 끝)

- **운영 반영 결과(2026-12-14, 대시보드 SQL 편집기)**: `0101` → `0102` → `0103` → 적용 뒤 네 문장 → origin 채우기 차례로 끝, 읽기 전용 확인 —
  표 13개 RLS 켜짐 · anon 읽기 없음 · 기계 표 4개 authenticated 권한 없음 · 제약 4개 모두 `convalidated = t` · `guest_messages_ai_run_idx` valid ·
  채울 줄 0(손님 50,071 · 직원 1,304 · 시스템 1,233 · null 80,813 = 큐 없는 host) · 채운 옛 줄 `updated_at` 바뀜 0 · 트리거 5개 모두 켜짐.
  - `0102` 실행 때 대시보드 「Potential issues」 창(파괴 · RLS 없는 표)은 「Run without RLS」 — 파일이 고리로 RLS 를 켜고, 파괴 경고는 없는 객체의 `drop … if exists` 뿐.
  - **운영에선 기본 채우기를 못 쓴다**: 대시보드 `postgres` 역할은 `session_replication_role` 을 바꿀 수 없다(`has_parameter_privilege` false) → 「대안」으로 했다.
  - **한 번 2천 줄**: 1만 줄은 대시보드 `upstream timeout`(본문 trigram GIN 색인 갱신이 느림 — 거래째 되돌려져 바뀐 것 없음), 1천 줄 2~10초, 2천 줄로 약 26번.

- 파일: `0101` 출처 칸(`guest_messages.origin` · `ai_run_id`, outbox kind `ai`, 대화 끄기 칸, 출처 트리거) · `0102` 새 표 13개 · RLS · `ai_org_set_paused` ·
  시험 세트 회사 확인 트리거 · `0103` `guest_reply_candidates` → `knowledge_candidates` 복사(운영 0줄 — 2026-12-14 리드 확인).
- **운영 순서(사용자 컨펌 뒤 · 대시보드 SQL)**: 이 트리에 같이 있는 운영 미적용 `202612230101`(N3) 다음에 → `0101` → `0102` → `0103` →
  아래 「적용 뒤 따로」 · 「origin 채우기」 → 코드 배포. 코드가 먼저 나가면 `origin` · `ai_*` 칸 · 표가 없어 AI 초안 보내기 뒤 출처 표시(로그만)와 outbox 종류 판정이 실패한다.
  J5 · N1 · N2 는 이미 운영 반영 끝.
- **큰 표 잠금(운영 guest_messages 13만 줄 · 369MB)**: 새 고유 인덱스를 만들지 않는다 — 조직 포함 외래 키는 이미 있는 `guest_messages_id_org_uidx` ·
  `rooms_id_org_uidx` · `tasks_id_org_uidx`(202612070201)를 쓴다. 칸 더하기는 기본값 없음(메타데이터만 — 그래도 ACCESS EXCLUSIVE 를 거래 끝까지 쥔다),
  체크 · 외래 키는 마이그레이션에선 `not valid` 로만(옛 줄 훑기 없음 — 새 줄은 바로 검사), 파일마다 `lock_timeout = '5s'` — 잠금을 못 잡으면 실패하니 그대로 다시 실행
  (모두 `if not exists` · `drop … if exists`).
- **적용 뒤 따로(거래 밖)**: `scripts/ops/ai-msg-b-after-apply.sql` 의 네 문장을 **한 문장씩 따로** 실행 — `create index concurrently guest_messages_ai_run_idx` ·
  `validate constraint` 셋(`guest_messages_origin_check` · `guest_messages_ai_run_fkey` · `guest_message_outbox_kind_check`). validate 는 따로 돌면
  SHARE UPDATE EXCLUSIVE 라 읽기 · 쓰기를 막지 않는다(같은 거래에 두면 칸 더하기의 ACCESS EXCLUSIVE 를 쥔 채 369MB 를 훑어서 뺐다). 새 칸이 모두 null 이라 실패하지 않는다.
- **origin 채우기(옛 줄 — 마이그레이션에 넣지 않음)**: 먼저 `begin; set local session_replication_role = replica; rollback;` 로 운영 권한을 시험한다 —
  권한 오류면 같은 파일 맨 아래 「대안」(그 거래 안에서만 실시간 · updated_at 트리거를 끄고 같은 거래에서 다시 켬 — ALTER 잠금이 다른 세션 쓰기를 커밋까지
  기다리게 해서 그들의 신호는 잃지 않음, 대신 몇 초 쓰기 멈춤 → 2천 줄씩)을 쓴다(로컬 실측: 대안도 updated_at · 실시간 그대로, 끝난 뒤 트리거 모두 켜짐).
  기본은 `scripts/ops/ai-msg-b-origin-backfill.sql` 블록을 SQL 편집기에서 **`UPDATE 0` 이 나올 때까지 되풀이**
  (한 번 1만 줄 · `skip locked` · 60초 상한). 트리거를 표 단위로 끄지 않고 그 트랜잭션만 `session_replication_role = replica` — 채우는 줄의 `updated_at` ·
  실시간 신호만 건너뛰고(화면이 13만 번 다시 읽지 않게), 같은 시각 다른 세션 쓰기는 실시간 · updated_at 트리거가 그대로 돈다(로컬 실측: 채우기 뒤
  `realtime.messages` 그대로 · `updated_at` 그대로, 보통 update 는 신호 1개). 채우기 전 null 은 「알 수 없음」과 같아 화면이 깨지지 않는다.
- 확인 SQL:
  ```sql
  select conname, convalidated from pg_constraint
   where conname in ('guest_messages_origin_check','guest_message_outbox_kind_check','guest_messages_ai_run_fkey','ai_handoffs_linked_task_fkey');
  -- 적용 직후 linked_task 만 t, 「적용 뒤 따로」 뒤 모두 t
  select count(*) from pg_tables where schemaname = 'public' and (tablename like 'ai\_%' or tablename like 'knowledge\_%');  -- 13
  select origin, count(*) from public.guest_messages group by 1 order by 1;  -- 채우기 뒤 null 은 큐 없는 host(채널에서 직접 보낸 답)만
  select count(*) from public.guest_messages m
    left join public.guest_message_outbox o on o.id = m.outbox_id and o.organization_id = m.organization_id
   where m.origin is null and public.guest_message_origin_for(m.direction, o.kind) is not null;  -- 0
  ```
- 로컬 시험: `scripts/dev/ai-msg-b-role-sim.sql`(rollback — 역할별 읽기 · 끄기 RPC · service_role 실제 insert 의 출처 트리거 · 시험 세트 · 연결 할 일 회사 확인).
- 되돌리기: 각 파일 머리말(`0103` → `0102` → `0101` 순서, 코드 먼저 되돌린 뒤).

## Storage

Active Supabase Storage buckets:

```txt
announcement-images  -- announcement image uploads (live, RLS enforced; private since 2026-12-08 — read via /api/announcement-images)
request-images       -- lost-item and maintenance-report image uploads (live)
```

Planned (not yet created):

```txt
profile-photos       -- user profile photos (deferred to post-MVP)
```

### announcement-images bucket

The `announcement-images` bucket is live and **private since 2026-12-08** (`202612080301_announcement_images_private.sql`, PMS 0-F) —
screens open photos through `/api/announcement-images/[...path]` (login + session's selected org = first path segment → 5-minute signed URL).
Stored URLs keep the `/object/public/announcement-images/…` shape. Its Storage RLS INSERT policy enforces:

- Path structure: `{organizationId}/{announcementId}/{filename}` — exactly 3 segments.
- Both `organizationId` and `announcementId` must be valid UUIDs.
- `filename` must be 3-160 characters, start and end with an alphanumeric character, and use only letters, digits, `_`, `.`, `-`.
- Platform admins can upload to any valid organization folder.
- Active non-part-time members can upload only to their own organization's folder.

Policy migrations:

- `supabase/migrations/202605170001_announcement_images_upload_policy.sql` — initial policy
- `supabase/migrations/202605190001_harden_announcement_images_rls.sql` — corrective: full 3-segment path validation
- `supabase/migrations/202605190002_restrict_announcement_image_filenames.sql` — corrective: stricter safe filename validation

Recommended storage path pattern:

```txt
{organization_id}/{target_type}/{target_id}/{attachment_id}.{ext}
```

Profile photo path:

```txt
profiles/{user_id}/{file_id}.{ext}
```

## Vercel

Vercel environments:

- Development
- Preview
- Production

Required:

- Add all production-safe variables to Vercel environment settings.
- Keep server secrets unavailable to client bundle.

## 보안 응답 헤더 (2026-11-26)

`next.config.ts` 의 `headers()` 가 모든 경로(`/:path*`)에 아래를 싣는다(`x-foldy-build` 와 함께). 테스트: `src/lib/__tests__/next-config-security-headers.test.ts`.

| 헤더 | 값 | 이유 |
|---|---|---|
| `Content-Security-Policy` | `frame-ancestors 'self'` | 다른 사이트가 우리 화면을 iframe 에 넣는 것(클릭재킹) 방지. **CSP 는 이 지시어만** — 다른 지시어는 인라인 스크립트 · 외부 이미지 영향이 커 따로 설계한다. |
| `X-Content-Type-Options` | `nosniff` | Content-Type 추측 실행 방지 |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | 다른 출처에는 출처만 전달 |

- **`X-Frame-Options: DENY` 는 쓰지 않는다.** `SplitList` 가 같은 출처 페이지를 `stayops-pane` iframe 으로 띄운다(`src/lib/split-pane.ts`). `frame-ancestors 'self'` 는 같은 출처 프레임을 허용한다.
- Capacitor 앱(iOS · Android)은 배포 웹을 최상위 문서로 로드(`server.url`)하므로 `frame-ancestors` 는 앱 셸에 영향이 없다(프레임으로 들어가는 것이 아님).

## Canonical `.env.example` Shape

```txt
NEXT_PUBLIC_APP_URL=
NEXT_PUBLIC_SUPPORT_EMAIL=

ENABLE_LOCAL_DEV_TOOLS=

NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=

BEDS24_WEBHOOK_SECRET=
# 예약 처리 전용 — 손님 메시지는 쓰지 않음(2026-12-03)
BEDS24_DEFAULT_ORGANIZATION_ID=
BEDS24_API_BASE_URL=
BEDS24_API_TOKEN=
BEDS24_API_REFRESH_TOKEN=
BEDS24_SYNC_PAUSED=
CRON_SECRET=

DEEPL_API_KEY=
DEEPL_API_URL=
VOYAGE_API_KEY=
GUEST_AI_MONTHLY_CAP_USD=
GUEST_AI_FAKE=

SLACK_DAILY_REPORT_WEBHOOK_URL=
SLACK_OPS_ALERT_WEBHOOK_URL=
PLATFORM_HOME_ORGANIZATION_ID=
SLACK_CLIENT_ID=
SLACK_CLIENT_SECRET=
SLACK_STATE_SECRET=
SLACK_OAUTH_REDIRECT_URI=

NEXT_PUBLIC_VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=

LIVEKIT_URL=
LIVEKIT_API_KEY=
LIVEKIT_API_SECRET=
```

## Supabase Migration CLI

### Authentication requirement

Supabase CLI commands that interact with the linked project require Supabase API authentication. Use one of these approaches:

```powershell
npx supabase login
```

This opens a browser for one-time authentication and stores the access token in `~/.supabase/access-token`.

For short-lived automation, set `SUPABASE_ACCESS_TOKEN` in the current shell instead of storing a login token. Never commit tokens or paste them into documentation.

Database operations may also require the remote Postgres password through `-p <db-password>`. The access token authenticates the Supabase API request; the database password authenticates the remote Postgres connection.

### Migration history snapshot (verified 2026-06-03; historical)

At that date, all 37 local migration files matched the linked remote history. The repository has since
grown substantially (112 local migration files as of 2026-08-07), so this historical list must not be
used to claim that a deployment is current. Run `npx supabase migration list` against the actual target.

**Local migration files (37 total):**

```txt
-- Foundation placeholders (comment-only, match remote history)
20260508190109_remote_history_placeholder.sql
20260508191844_remote_history_placeholder.sql
20260509165916_remote_history_placeholder.sql
20260509174644_remote_history_placeholder.sql
20260510135642_remote_history_placeholder.sql
20260510144012_remote_history_placeholder.sql

-- Core foundation (applied via repair)
202605090001_initial_foundation.sql
202605090002_api_grants.sql

-- Announcements (applied via repair)
202605100001_announcements.sql
202605100002_announcement_reads.sql
202605100003_announcement_images.sql
202605100004_announcement_comments.sql
202605110001_announcement_popup_dismissals.sql

-- Announcement hardening
202605160001_harden_announcement_popup_dismissals.sql
202605160002_harden_announcement_manage_rls.sql
202605170001_announcement_images_upload_policy.sql
202605190001_harden_announcement_images_rls.sql
202605190002_restrict_announcement_image_filenames.sql

-- Cleaning workflow (Phase 7)
202605210001_cleaning_sessions.sql
202605210002_correct_cleaning_operating_date_and_active_index.sql
202605210003_allow_owner_mobile_cleaning_qa.sql
202605210004_allow_admin_qa_mobile_cleaning.sql
202605210005_owner_field_hybrid_cleaning_access.sql

-- Requests (Phase 8)
202605210006_lost_items.sql
202605210007_maintenance_reports.sql
202605210008_request_images.sql

-- Reservation calendar (Phase 10)
202605220001_reservations.sql
202605240001_properties_rooms.sql
202605240002_beds24_sync_indexes.sql
202605240003_beds24_property_external_key.sql
202605260002_enable_reservations_realtime.sql

-- Order requests (Phase 8 order slice)
202606010001_order_requests.sql
202606010002_order_requests_delivery_date.sql
202606020001_order_requests_delivery_range.sql

-- Notifications (Phase 11)
202606030001_notifications.sql
```

**Verified at 2026-06-03:** All 37 migrations confirmed applied on remote Supabase project `sspdgzkytkpmquqsfaup` via MCP migration list check.

### Adding new migrations

History is reconciled. The normal workflow applies from this point:

1. Create a new file in `supabase/migrations/` using the naming convention `YYYYMMDDNNNN_description.sql`
2. Run: `npx supabase db push -p <db-password>`
3. Verify with: `npx supabase migration list -p <db-password>`

Run the commands after Supabase API authentication is available through `npx supabase login` or `SUPABASE_ACCESS_TOKEN`. Use `-p <db-password>` when the CLI asks for the remote Postgres password.

**Migration-first deploys (no fallback path):** some changes ship code that reads a new column with no fallback for
when it is missing. Apply those migrations to production **before** pushing the code. Example:
`202611250003_cleaning_sessions_admin_complete_snapshot.sql` (cleaning 「완료 취소」, 2026-11-25) adds the
`admin_complete_snapshot` column plus the forgery-guard trigger. Without it, force-complete and undo fail (the write
names the missing column). See docs/product/07-cleaning-workflow.md → 「대리 완료 취소」.

## Deployment-Specific Decisions

- Confirm the production support email and `VAPID_SUBJECT` before enabling those channels.
- Verify Google OAuth and redirect URLs in the target Supabase project/dashboard.
- **앱(Capacitor) Google 로그인용 Redirect URL (2026-10-06):** Supabase Dashboard → Authentication → URL Configuration → Redirect URLs 에
  `com.harutokyo.foldy://auth/callback` 를 추가한다. 없으면 앱의 Google 로그인이 앱으로 돌아오지 못한다. 상세: `03-deployment-strategy.md` 「앱 안 Google 로그인」.
- Verify both Vercel environment variables and GitHub Actions secrets for scheduled jobs.
- In-app notifications are live; Web Push remains a separately configured delivery channel.
## Reservation Calendar Flags

### `BEDS24_SYNC_PAUSED`

- Default when unset: `false` (active). The app treats Beds24 sync as active unless it is explicitly paused.
- Set to one of `1`, `true`, `on`, or `yes` to pause webhook/reconcile processing.
- **Production activated 2026-07-17:** the Vercel production project now sets `BEDS24_SYNC_PAUSED=false`,
  so live webhooks (all 8 linked properties) and the daily reconcile cron are active. The stale
  `BEDS24_API_TOKEN` was removed so the app mints access tokens from `BEDS24_API_REFRESH_TOKEN`.
- Used by:
  - `src/app/api/beds24/webhook/route.ts`
  - `src/app/api/beds24/reconcile/route.ts`
  - admin reservation calendar sync status chip

## `next/image` 원격 호스트 허용 목록 (2026-09-11)

### 왜 신경 써야 하나

`next/image` 는 허용 목록에 없는 원격 주소를 만나면 **렌더 중에 던진다.** 사진만 안 보이는 게
아니라 **화면 전체가 안 뜨고** 에러 경계(「문제가 발생했어요」)가 대신 뜬다. 사진 한 장이 페이지를
죽이는 구조라, 새 이미지 화면을 붙일 때 반드시 같이 확인해야 한다.

브라우저 콘솔에 원인은 정확히 찍힌다:

    hostname "<ref>.supabase.co" is not configured under images in your `next.config.js`

### Supabase 주소는 두 갈래다

| 갈래 | 경로 | 언제 |
| --- | --- | --- |
| 공개 버킷 | `/storage/v1/object/public/<bucket>/**` | 저장용 주소(`storagePublicObjectUrl()` — 예전 `getPublicUrl()`). 2026-12-08 부터 우리 버킷은 모두 비공개라 화면은 이 주소로 열지 않는다 |
| 서명 URL | `/storage/v1/object/sign/<bucket>/**` | `createSignedUrl(s)()` — 비공개 파일 |

**버킷 이름이 맞아도 경로가 다르면 걸린다.** 2026-09-11 에 근태 → 교통비 영수증이 그렇게 막혀
있었다. 영수증은 `request-images` 버킷을 쓰고 그 버킷은 허용 목록에 있었지만, 영수증만 비공개라
서명 URL(`/object/sign/...`)로 열리는데 목록에는 `public` 만 있었다. 버킷이 맞으니 원인이 눈에
잘 안 띄었다.

그래서 `next.config.ts` 는 버킷마다 **public / sign 을 짝으로** 둔다. 새 버킷을 추가할 때도 둘 다
넣는다 — 한쪽만 넣으면 그 화면은 나중에 비공개로 바뀌는 순간 통째로 죽는다.

### 호스트는 환경변수에서 뽑는다

프로젝트 ref 를 문자열로 박아 두면 프로젝트를 옮길 때 이미지가 **조용히 전부** 깨진다.
`NEXT_PUBLIC_SUPABASE_URL` 에서 호스트를 뽑고 지금 값을 대비책으로 둔다. `next.config` 는 Next 가
`.env*` 를 읽은 뒤에 평가되므로 로컬·Vercel 양쪽에서 값이 들어온다.

### 확인 방법

설정을 고쳤으면 **개발 서버를 다시 켜야** 한다(`next.config` 는 기동 시에만 읽는다). 확인은 이미지
최적화 엔드포인트를 직접 때려보는 것이 빠르다:

```bash
curl -o /dev/null -w '%{http_code}\n' \
  "http://localhost:3000/_next/image?url=<URL-encoded 이미지 주소>&w=640&q=75"
# 200 이면 허용, 400 이면 목록에 없음
```

2026-09-11 실측: 영수증 서명 URL `200 image/jpeg`, 목록에 없는 `recruit-resumes` 와 외부 도메인은
각각 `400` — 허용 범위는 필요한 만큼만 열려 있다.

## request-images 비공개 전환 (2026-11-27, `202611270001_request_images_private.sql`)

> **운영 적용 완료 (2026-11-29):** `202611270002` → 코드 배포(c68e68ae) → `202611270001` 순서로 끝. 확인: `buckets.public = false`, 예전 공개 주소 400, 로그인 없는 라우트 401.

순서를 지킨다 — 거꾸로 하면 사진이 전부 깨진다.

1. **`202611270002_request_image_owners.sql` 먼저 적용** — 사진 주인 읽는 함수(service role 전용). 이것만으로는 운영 동작이 바뀌지 않는다. 빠뜨리고 코드를 배포하면 사진 붙인 근태 정정 · 할 일 · 메모 · 제안 · 댓글 저장이 「오류」(`save_failed`)로 막히고 본인 사진 열기가 403 이 된다.
   적용 전 확인: 함수 주인 `postgres` 가 `rolbypassrls = true` 여야 SECURITY DEFINER 함수가 `storage.objects` 를 읽는다 — 운영은 2026-11-27 읽기 전용 확인으로 이미 충족.
   적용 뒤 확인: `select has_function_privilege('authenticated', 'public.request_image_owners(text[])', 'execute');` → false.
2. **앱 코드 배포** — 라우트 `/api/request-images/[...path]` 와 화면의 `requestImageSrc()` 적용분. 배포 뒤 로그인한 상태로 사진이 라우트 주소(302 → `/object/sign/...`)로 뜨는지 본다. 앱(Capacitor)은 `?as=json` 으로 서명 주소를 받아 앱 안 브라우저로 연다.
3. **`202611270001_request_images_private.sql` 적용** — `update storage.buckets set public = false where id = 'request-images';` (Supabase 대시보드 SQL 편집기). `202605210008` 은 다시 돌리지 않는다.
4. **확인** — 예전 공개 주소(`/storage/v1/object/public/request-images/...`)를 로그인 없이 열면 400/404, 앱 화면 사진은 그대로 뜬다. 다른 조직 · 로그인 안 함은 라우트가 403 · 401. 근태 정정 사진 응답은 `Cache-Control: no-store`. 할 일 · 제안 · 버그 사진은 참여자(버그는 신고자 · 검토자)에게만 뜨고, 같은 조직이라도 참여하지 않은 계정은 403.
5. 되돌리기: `update storage.buckets set public = true where id = 'request-images';`

`next.config.ts` 원격 허용 목록에 이 버킷 `sign` 경로가 있어야 `next/image` 로 그리는 곳이 깨지지 않는다(위 「Supabase 주소는 두 갈래다」).

## Capacitor 앱 빌드 환경 변수 (2026-10-06)

- `CAP_SERVER_URL` (선택) — `npm run cap:sync` 할 때 앱이 띄울 웹 주소. 비우면 `https://stay-ops-two.vercel.app`. 웹 런타임 변수가 아니라
  네이티브 설정을 만들 때만 읽는다(Vercel 에 넣을 필요 없음). 빌드 환경 · 명령: `docs/engineering/03-deployment-strategy.md` 「앱 빌드」.

### 네이티브 플러그인 추가 후 (2026-10-23)

- 신분 서류 촬영 · 화면 가리기로 `@capgo/capacitor-document-scanner` · `@capgo/capacitor-privacy-screen` 이 들어왔다(docs/planning/17 H15).
  새 환경 변수는 없다. `npm install` 뒤 `npx cap sync` 를 한 번 돌리고(이미 커밋된 `ios/App/CapApp-SPM/Package.swift` ·
  `android/capacitor.settings.gradle` 과 같아야 한다), iOS 는 Xcode 에서 SPM 패키지를 다시 받고(File → Packages → Resolve Package Versions),
  Android 는 Gradle 동기화 — ML Kit 문서 스캐너는 Google Play 서비스가 있는 **실기기**에서만 돈다(에뮬레이터는 실패 → 웹 카메라).

### 회사별 설정 `organization_settings` — env 스위치의 회사 칸 (2026-12-02, PMS 0-A-1 · 마이그레이션 `202612020007` · `202612020008`, 운영 적용 완료 2026-12-02)

env 스위치 3개는 이제 **플랫폼 비상 스위치**다. 실제 동작은 회사 칸과 합쳐서 정한다.

| 스위치 | 실제 동작 | 새 회사(설정 행 없음) | 이미 있는 회사(마이그레이션 백필) | 표를 못 읽을 때 |
| --- | --- | --- | --- | --- |
| `GUEST_MESSAGES_SEND_ENABLED` | env `1` **AND** `guest_messages_send_enabled` | 꺼짐 | true(env 를 따름) | env 를 따름 |
| `BEDS24_WEBHOOK_CAPTURE_MESSAGES` | env `1` **AND** 배달에 든 회사 모두의 `beds24_webhook_capture_messages` | 꺼짐 | true | env 를 따름 |
| `CHECKIN_KIOSK_REQUIRE_MRZ` | env 필수(`≠ false`) **OR** `checkin_kiosk_require_mrz` | 필수 | false(env 를 따름) | env 를 따름 |

한도: AI 답장 도우미 = 회사 한도(칸 · null 이면 `GUEST_AI_MONTHLY_CAP_USD`) AND 플랫폼 한도(`GUEST_AI_MONTHLY_CAP_USD`). 번역 = 회사 한도(칸 · null 이면 450,000자) AND 전체 450,000자. 채용 = `recruit_ingest_enabled` 켜진 회사 하나.

**👤 운영 env 값 확인 필요** — 위 표는 env 와 합쳐지므로, 적용 전에 운영 Vercel 의 세 값이 지금 무엇인지(값만 — 비밀 아님) 확인한다. 발송은 켜져 있다고 기록돼 있다(2026-11-26).

**운영 반영 순서(사용자 허락 뒤 · SQL Editor)** — `202612020007` → `202612020008` 적용 → 코드 배포. 되돌리기는 거꾸로(코드 먼저 → 0008 → 0007).
이미 있는 회사는 마이그레이션 백필(「env 를 따른다」 값 + 지금 AI 지시문 구절 `ai_business_description`)만으로 **지금과 같게** 돈다 — 운영에 따로 넣을 설명 SQL 은 없다.

- **새 회사 설정 줄은 자동으로 만들지 않고, 줄 없음 = 새 회사 기본값**(발송 · 원문 기록 꺼짐 · MRZ 필수 · 설명 없음 = 회사 이름만 쓴 일반 문장).
- **새 회사는 Beds24 연결 뒤 원문 기록 · 보내기를 직접 켬**(지금은 운영 SQL `insert … on conflict (organization_id) do update`, 설정 화면이 생기면 그 화면 — 사용자 허락 뒤).
- 데모 등 첫 고객이 아닌 회사는 백필로 발송 · 원문 기록 칸이 켜져 있다 → 필요하면 그 회사 칸만 끈다(회사 id 는 SQL Editor 에서 확인, 문서에 적지 않음).
- 채용: ~~`recruit_ingest_enabled` 를 켠 회사가 없으면 예전처럼 `RECRUIT_ORGANIZATION_ID` 를 따른다. 켠 회사와 env 가 다르면 켠 회사가 이기고 경고 한 줄.~~
  **2026-12-03(`202612030101`) 부터** 켠 회사가 없으면 받지 않고, env 가 켠 회사 · 프로젝트와 다르면 받지 않는다(위 「채용」 절).
- 원문 기록 판정: 배달 속 예약 중 회사를 못 찾은 것이 하나라도 있으면 기록 안 함, 회사 칸 확인이 3초 안에 안 끝나면 기록 안 함(경고 로그).
- AI 한도 v2 함수가 아직 없으면(PGRST202 · 42883) v1 함수 + 플랫폼 한도로 돈다(코드가 마이그레이션보다 먼저 나가도 멈추지 않음).


### 로컬 Supabase (2026-12-07)

- Supabase CLI 는 Homebrew 로 설치(`brew install supabase/tap/supabase`, 3.5.0). Docker Desktop 이 켜져 있어야 한다.
- 이 맥에는 2026-12-03 에 만든 로컬 스택 **`local-sb`** 가 있다(포트 54321 API · 54322 DB · 54324 메일). Docker 를 켜면 자동으로 다시 뜬다.
  다른 작업 트리에서 `supabase start` 를 또 하면 포트가 겹쳐 실패한다 — 새 스택을 띄우지 말고 `local-sb` 를 쓴다.
- 새 마이그레이션 적용: `docker exec -i supabase_db_local-sb psql -U postgres -v ON_ERROR_STOP=1 < supabase/migrations/<파일>.sql` 뒤
  `supabase_migrations.schema_migrations` 에 version 한 줄을 넣는다. 적용된 번호와 저장소 파일을 `comm` 으로 대조해 빠진 것만 올린다
  (같은 번호가 두 파일인 것은 로컬에 끝자리 0 · 1 을 붙여 들어가 있다).
- 로컬은 운영과 `supabase link` 하지 않는다. 운영 키가 든 `.env` 는 그대로 두고, 앱을 로컬 DB 로 돌릴 때는 별도 env 를 쓴다.
- 확인 SQL 은 begin … rollback 으로 감싸 로컬 데이터가 남지 않게 한다.

### 회사 시간대 · 통화 · 나라 · 기본 언어 — `202612070001_org_locale_columns` (2026-12-07, PMS 0-E, **운영 적용 2026-12-07**)

`organizations` 에 `timezone` · `currency_code` · `country_code` · `default_locale` (not null, **DB 기본값 없음**) + 시간대 검사 트리거 + 바꾸기 잠금 트리거. 기존 회사는 `Asia/Tokyo` · `JPY` · `JP` · `ko` 로 채워진다. 새 env 없음.

- **운영 반영 순서(사용자 허락 뒤 · SQL Editor)** — 마이그레이션 적용 → **바로 이어서** 코드 배포. 그 사이 예전 앱의 「회사 만들기」(`createOrganization`, 플랫폼 운영자만)는 네 칸이 없어 23502(not null)로 실패한다 — **그 동안 회사를 만들지 않는다.** 반대 순서(코드 먼저)면 새 코드의 회사 만들기가 없는 칸 때문에 실패한다. 이 칸을 읽는 화면은 아직 없어 어느 순서든 화면 영향 없음.
- **확인 SQL(읽기만)**: `select name, timezone, currency_code, country_code, default_locale from public.organizations;` — 모든 회사가 `Asia/Tokyo` · `JPY` · `JP` · `ko`. 로컬 · 시험 DB 역할 확인은 `scripts/dev/sql/0e-org-locale-checks.sql`(begin … rollback, 운영 금지).
- **되돌리기**: 코드(회사 만들기의 네 칸)를 먼저 되돌린 뒤 마이그레이션 머리말의 SQL — 트리거 2개 · 함수 2개 drop → 네 칸 drop. 칸을 지우면 채운 값도 사라진다(지금은 모두 같은 값이라 다시 올리면 같아짐).

### 회사별 건물 · 방 규칙 — `202612070002_org_building_rules` (2026-12-07, **운영 적용 · 우리 회사 시드 완료 2026-12-07**)

`properties.exclude_from_urgent_vacant` · `properties.exclude_from_sales_total` · `rooms.is_large` (boolean not null default false). 새 정책 · grant · env 없음.
코드에 박혀 있던 우리 회사 규칙(임박 빈방 제외 = 사노 · 매출 합계 제외 = 오쿠보B · 사노 · 큰방 = STAY ARI 101 · 102 · 201 · 202 · 302)을 대신한다.

- **운영 반영 순서(사용자 허락 뒤 · SQL Editor)** — ① 마이그레이션 적용 → ② **우리 회사 시드 SQL**(한 번, `do $$` 블록 — 맨 위 `v_org` 에 우리 회사 id.
  STAY ARI 건물이 정확히 1개 · 큰방 번호 5개가 다 맞지 않으면 예외로 아무것도 저장 안 함) → ③ 앱 배포. 앱이 먼저 나가면 칸을 못 읽어 **규칙 없이** 그린다
  (임박 빈방에 사노 · 합계에 오쿠보B · 사노가 섞임 — 읽기 실패는 로그만, 화면은 안 깨짐). 마이그레이션만 먼저 나가는 것은 안전(예전 앱은 새 칸을 안 읽음).
- **확인 SQL(읽기만)**: 시드 끝의 확인 SELECT — 켜진 건물 2줄(사노: 둘 다 · 오쿠보B: 합계만) · 큰방 5개 번호의 유닛.
- **되돌리기**: 앱을 먼저 되돌린 뒤 마이그레이션 머리말의 SQL — `rooms.is_large` · `properties` 두 칸 drop. 칸을 지우면 설정 › 판매 캘린더에서 바꾼 값도 사라진다
  (다시 올리면 시드를 다시 돌린다). 시드만 되돌리려면 세 칸을 그 회사에서 `false` 로.

### 보안 점검 「낮음」 수정 — `202612070003` · `202612070004` · `202612070005` (2026-12-07, **운영 적용 완료 2026-12-07**(대시보드 · 확인 조회로 번역 한도 Haru/Demo 450000 · 첨부 정책 · 정리 함수 · 크론 켜짐 확인))

`202612070003_board_attachments_live_posts_only`(게시판 첨부 읽기 정책 교체) · `202612070004_beds24_webhook_events_retention`(정리 함수 + pg_cron `beds24-webhook-events-retention` 매일 19:40 UTC) · `202612070005_translation_cap_keep_existing_orgs`(기준 시각 2026-12-08 00:00 도쿄 이전에 만든 회사만 번역 한도 450,000 적기 — 다시 돌려도 새 회사는 안 채움). 새 env 없음.

- **운영 반영 순서(사용자 허락 뒤 · SQL Editor)** — ① `202612070005` → ② `202612070003` · `202612070004`(순서 무관) → ③ 앱 배포. 앱이 0005 보다 먼저 나가면 그 사이 기존 회사 번역이 100,000자로 묶인다.
- **확인 SQL(읽기만)** — 각 파일 머리말. 요약: board-attachments SELECT 정책이 새 이름 하나 · `cron.job` 에 `beds24-webhook-events-retention` 한 줄 · 기준 시각 이전 회사 중 번역 한도 null 0곳.
- **되돌리기** — 각 파일 머리말(0003: 새 정책 drop 후 202606250001 읽기 정책 다시, 0004: unschedule + 함수 drop, 0005: 앱을 먼저 되돌린 뒤 450000 → null — 관리자가 일부러 450000 을 적은 회사도 null 이 됨).

### 서비스 점검 — `202612240101_service_pause.sql` (2026-12-14, **운영 적용 끝** — 커밋 `cc967540`)

Foldy 전체(모든 회사 · 웹 · Capacitor 앱)를 잠시 막는 스위치. 막힌 화면은 `/service-pause` rewrite(화면은 200 · no-store, API · 서버 액션은 503 JSON). 운영자 · 서버끼리 부르는 경로(Beds24 웹훅 · 크론 · pg_cron net.http_post · automation tick) · 로그인 · 콜백 · 점검 화면 · 정적 파일은 열려 있다. 새 env 없음.

- **로컬 적용:** `docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 < supabase/migrations/202612240101_service_pause.sql`(두 번 돌려도 같음).
- **운영 DB 적용 전 확인(읽기만):** ① `select to_regclass('public.platform_service_pause');` 가 null(처음) ② `select count(*) from platform_admins where is_active;` ≥ 1(켤 사람이 있는지)
  ③ `select pubname from pg_publication where pubname = 'supabase_realtime';` 한 줄. 적용 뒤: 표에 `active = false` 한 줄 ·
  `select tablename from pg_publication_tables where pubname='supabase_realtime' and tablename like 'platform_service%';` = `platform_service_pause` 하나.
- **적용 기록:** SQL Editor 로 적용하면 마이그레이션 기록이 안 남는다 — 적용 뒤 `insert into supabase_migrations.schema_migrations(version, name) values ('202612240101', 'service_pause') on conflict do nothing;` 한 줄.
- **순서:** 마이그레이션 → 앱 배포. 앱이 먼저 나가도 표가 없으면(PGRST205) 상태 읽기가 실패 → 막지 않음(fail-open). 실패도 5초 캐시 · 1.5초 시간 제한이라 지연 · 로그 폭주 없음.
- **비상시 끄기(SQL Editor, postgres):** `update public.platform_service_pause set active = false where id = 1;` — 각 서버 인스턴스는 최대 5초(상태 캐시) 뒤 풀린다.
- **되돌리기(앞으로만, 새 마이그레이션):** `drop table public.platform_service_pause_events; drop table public.platform_service_pause;` 뒤 트리거 함수 둘 drop.
  표가 없으면 미들웨어는 막지 않는다(fail-open).
- **면제 주소를 더해야 할 때:** 새 크론 route(vercel.json · pg_cron) · 외부 웹훅을 만들면 `src/lib/service-pause/core.ts` `EXEMPT_EXACT` 에도 넣는다.
  `src/lib/__tests__/service-pause-core.test.ts` 가 vercel.json · 마이그레이션의 `'/api/…'` 주소가 모두 면제인지 본다.

### AI 참고 자료 판정 반영 — `202701070101_ai_msg_e2_decisions.sql` (2026-12-16, **로컬만 적용 · 운영 미적용 · 커밋 전**)

설명 51a §10-13 「판정 반영」 · 표 04 · 권한 05. 새 환경변수 없음.

- **로컬 적용:** `docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 < supabase/migrations/202701070101_ai_msg_e2_decisions.sql`(두 번 돌려도 같음). 시험: `scripts/dev/ai-msg-e2-role-sim.sql` → `TOTAL|189 pass|0 fail`(E0 50 · E1 45 도 0 fail).
- **운영 적용 전 확인(읽기만):** `select count(*) from pg_proc where proname = 'ai_reference_replace_chunks';` = 1(8인자) / `select to_regclass('public.knowledge_source_sweeps');` 있음(202701050101 적용됨).
- **적용 뒤 확인:** `select count(*) from pg_policies where tablename = 'objects' and policyname like 'knowledge sources%';` = 0 / `select pg_get_function_identity_arguments('public.ai_reference_replace_chunks'::regproc);` 끝이 `p_mask_fingerprint text, p_remask_requested_at timestamp with time zone` / `select tgname from pg_trigger where tgname in ('access_codes_request_remask', 'property_operation_infos_request_remask');` 2줄 / `select has_function_privilege('authenticated', 'public.ai_reference_remask_due_organizations(integer)', 'execute');` = false / `select public.beds24_tick_if_needed();` 오류 없음.
- **인덱스:** `ai_runs_org_prompt_hash_idx` 도 같이 만든다(트랜잭션 안이라 concurrently 아님 — `ai_runs` 가 작아 잠깐 잠김, lock_timeout 에 걸리면 다시 실행). 확인: `select to_regclass('public.ai_runs_org_prompt_hash_idx');` 있음. 되돌리기는 `drop index`.
- **적용 기록:** `insert into supabase_migrations.schema_migrations(version, name) values ('202701070101', 'ai_msg_e2_decisions') on conflict do nothing;`
- **순서:** 마이그레이션 먼저 → 앱 푸시. 지금 배포된 코드는 `replace_chunks` 를 이름 인자 8개로 부르므로 새 10인자 판(뒤 2개 기본 null)과 그대로 맞는다. 적용 직후 지금 운영에 있는 자료 줄은 `remask_requested_at` 이 null 이라 바로 대상이 되지 않는다 — 첫 비밀값 변경부터 찍힘(이미 저장된 대목을 한 번 다시 가리려면 앱 배포 뒤 `update knowledge_sources set remask_requested_at = now()` 를 따로 판단).
- **되돌리기(앞으로만, 새 마이그레이션):** `knowledge_sources_set_updated_at` 를 WHEN 없이(202701050101 본문) 다시 만들기 · `knowledge_sources_remask_idx` · `ai_runs_org_prompt_hash_idx` drop · 트리거 2개 · `knowledge_sources_request_remask` · `ai_reference_remask_due_organizations` · `ai_reference_finish_remask` drop · 두 칸 · 인덱스 drop · `ai_reference_replace_chunks` 를 202701050101 8인자 본문으로(10인자 drop) · `beds24_tick_if_needed` 를 202701050101 본문으로 · 읽기 정책을 202701050101 본문으로 다시 만들기.

### AI 참고 자료(파일 · 링크) — `202701050101_ai_msg_e2_reference_sources.sql` (2026-12-16, **로컬만 적용 · 운영 미적용 · 커밋 전**)

설명 51a §10-13 · 표 04 · 권한 05. 새 환경변수 없음. **버킷 `knowledge-sources` 는 마이그레이션이 만든다**(대시보드에서 따로 만들지 않음).

- **로컬 적용:** `docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 < supabase/migrations/202701050101_ai_msg_e2_reference_sources.sql`(두 번 돌려도 같음). 시험: `docker exec -i supabase_db_local-sb psql -U postgres -At < scripts/dev/ai-msg-e2-role-sim.sql` → `TOTAL|158 pass|0 fail`(E0 50 · E1 45 도 다시 돌려 0 fail).
- **운영 적용 전 확인(읽기만):** ① E1 `202701040101` 이 있음 — `select to_regclass('public.ai_import_job_items');` 가 null 이 아님 ② `select to_regclass('public.knowledge_sources');` 가 null(처음) ③ `select extversion from pg_extension where extname = 'vector';` 이 있음.
- **적용 뒤 확인:** `select to_regclass('public.knowledge_sources'), to_regclass('public.knowledge_source_chunks'), to_regclass('public.knowledge_mask_reports');` 모두 있음 / `select id, public, file_size_limit from storage.buckets where id = 'knowledge-sources';` = false · 20971520 / `select has_function_privilege('authenticated', 'public.ai_reference_refresh_due_organizations(integer)', 'execute');` = false / `select has_function_privilege('authenticated', 'public.ai_reference_replace_chunks(uuid, uuid, jsonb, text, integer, bigint, text, timestamptz)', 'execute');` = false / `select column_default from information_schema.columns where table_name = 'ai_org_settings' and column_name = 'reference_max_links';` = 100 / `select policyname from pg_policies where tablename = 'objects' and policyname like 'knowledge sources%';` = 「viewers can read」 하나뿐 / `select tgname from pg_trigger where tgname in ('knowledge_sources_limits', 'ai_import_job_items_missing_source');` 2줄 / `select has_function_privilege('authenticated', 'public.ai_reference_sweep_due_organizations(integer)', 'execute');` = false / `select to_regclass('public.knowledge_source_sweeps');` 있음 / `select public.beds24_tick_if_needed();` 이 오류 없이 답함.
- **적용 기록:** `insert into supabase_migrations.schema_migrations(version, name) values ('202701050101', 'ai_msg_e2_reference_sources') on conflict do nothing;`
- **순서:** 마이그레이션 먼저 → 그다음 앱 푸시. 마이그레이션만 먼저면 daily 링크 · 파일 자료 · 버킷 파일이 없어 다시 읽기 · 정리 대상이 없다(틱은 그대로).
- **되돌리기(앞으로만, 새 마이그레이션):** 예산 합 함수 2개를 `202612020008` · `202611180005` 본문으로 · 트리거 2개 · 트리거 함수 2개 drop · 새 표 4개(정리 표 포함) · 함수 5개 drop · 새 칸 drop · check 를 E1 목록으로 · 버킷 비우고 지우기 · `beds24_tick_if_needed` 를 `202701040101` 본문으로.

### AI 지식베이스 Beds24 가져오기 — `202701040101_ai_msg_e1_beds24_import.sql` (2026-12-15, **로컬만 적용 · 운영 미적용 · 커밋 전**)

설명 51a §10-11 · 표 04 · 권한 05.

- **로컬 적용:** `docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 < supabase/migrations/202701040101_ai_msg_e1_beds24_import.sql`(두 번 돌려도 같음). 시험: `docker exec -i supabase_db_local-sb psql -U postgres -At < scripts/dev/ai-msg-e1-role-sim.sql` → `TOTAL|45 pass|0 fail`.
- **운영 적용 전 확인(읽기만):** ① E0 `202701010101` · `0102` 가 있음 — `select to_regclass('public.access_codes');` 가 null 이 아님 ② `select to_regclass('public.ai_import_job_items');` 가 null(처음) ③ `select count(*) from ai_import_jobs;`(기존 줄은 kind 가 옛 값 — check 바꿔도 안 걸림).
- **적용 뒤 확인:** `select column_name, column_default from information_schema.columns where table_name = 'ai_org_settings' and column_name like 'import_max%';` = 30 · 100 / `select to_regclass('public.ai_import_text_hashes'), to_regclass('public.knowledge_source_dismissals');` 둘 다 있음 / `select has_function_privilege('authenticated', 'public.ai_kb_import_due_organizations(integer)', 'execute');` = false / `select pg_get_constraintdef(oid) from pg_constraint where conname = 'ai_import_jobs_attempt_check';` = `CHECK (attempt >= 1 AND attempt <= 3)` / `select indexdef from pg_indexes where indexname = 'ai_import_jobs_beds24_daily_key';` 에 `(organization_id, run_date, attempt)` / `select pg_get_constraintdef(oid) from pg_constraint where conname = 'ai_import_job_items_outcome_check';` 에 `skipped` / `select * from public.ai_kb_import_due_organizations(50);`(AI 가 켜져 있고 06:00 이 지난 Beds24 회사만 나옴 — AI 꺼진 회사는 안 나옴).
- **적용 기록:** `insert into supabase_migrations.schema_migrations(version, name) values ('202701040101', 'ai_msg_e1_beds24_import') on conflict do nothing;`
- **순서:** **마이그레이션 먼저 → 그다음 앱 푸시.** 코드가 먼저면 새 칸(`attempt` 등)이 없어 가져오기 상태 · 실행 액션이 실패한다(틱은 판정 함수가 없어 가져오기를 건너뜀). 마이그레이션만 먼저면 옛 라우트가 「idle」로 답해 배포 전까지 1분마다 빈 틱 요청만 간다. 첫 매일 실행은 배포 뒤 AI 가 켜진 회사의 회사 시간 06:00 이 지난 첫 틱(이미 지났으면 바로)이며 Beds24 크레딧을 쓴다(일시 실패면 같은 날 30분 뒤 최대 2번 더).
- **되돌리기(앞으로만, 새 마이그레이션):** 새 표 3개 drop · 새 칸 drop · check 를 원래 목록으로 · 판정 함수 drop · `beds24_tick_if_needed` 를 `202612030402` 본문으로.

### 직원 앱 Bearer API — R2-1 (2026-12-23, **새 환경 변수 없음 · 마이그레이션 없음 · 커밋 전**)

- `/api/app/v1/**` 와 `/auth/app-session` 은 지금 있는 값만 쓴다: `NEXT_PUBLIC_SUPABASE_URL` · `NEXT_PUBLIC_SUPABASE_ANON_KEY`(토큰 확인 · 로그인) · `SUPABASE_SERVICE_ROLE_KEY`(소속 · 잠금 표 읽기, 서버 전용) · 보안 문자 키(웹 로그인과 같은 것).
- Supabase 쪽 설정도 그대로다. Google 로그인은 아래 「직원 앱 Google 로그인」(2026-12-24).
- 로컬 확인: `curl -i -H "Cookie: x=1" http://localhost:3000/api/app/v1/me` → 401 `{"ok":false,"errorKey":"unauthorized"}`. 설계 · 약속은 `docs/planning/23a-rn-r2-design.md`, 권한 길은 `05-rls-permissions.md` 「앱 Bearer API」.

### 직원 앱 Google 로그인 — R2-2 (2026-12-24, **새 환경 변수 없음 · 마이그레이션 1개 · 운영 적용 2026-12-24**)

`POST /api/app/v1/auth/google`(설계 `23a` §4-2). 서버에는 새 환경 변수가 없다 — 앱 클라이언트 id 는 **Supabase 대시보드**와 앱 설정에만 들어간다.

- **Google Cloud**: 지금 웹 로그인에 쓰는 프로젝트에 OAuth 클라이언트를 더 만든다 — **iOS**(앱의 번들 id) · **Android**(패키지 이름 + 서명 인증서 SHA-1, 시험용 · 스토어 서명용 각각). 웹 클라이언트는 그대로 둔다.
- **Supabase 대시보드 → Authentication → Sign In / Providers → Google**:
  1. 「Client IDs」 칸에 **지금 웹 클라이언트 id 뒤에** iOS · Android 클라이언트 id 를 쉼표로 더한다(웹 id 가 맨 앞 — 웹 로그인이 그 값을 쓴다). 클라이언트 비밀값은 웹 것 그대로(앱 클라이언트에는 비밀값이 없다). Android 는 라이브러리 설정에 따라 id 토큰의 대상(aud)이 웹 클라이언트 id 로 나오기도 한다 — 그래도 Supabase 안내대로 셋 다 등록해 둔다.
  2. **「Skip nonce check」는 끈 채로 둔다.** 켜면 가로챈 id 토큰을 다시 쓸 수 있고 웹 Google 로그인까지 약해진다(`23a` §4-2).
  3. 등록하지 않은 클라이언트 id 로 온 토큰은 인증 서버가 거절한다 → 앱에는 503 `unavailable`, 서버 기록에 `google login rejected { reason: "provider_config" }`. 이 줄이 보이면 여기 목록부터 확인한다.
- **앱 id(번들 id · 패키지 이름)나 서명 인증서를 바꾸면** Google Cloud 에서 클라이언트를 새로 만들고, 새 클라이언트 id 를 위 목록에 **다시 등록**한다(옛 id 는 옛 빌드가 다 사라진 뒤에 뺀다). 앱 id 값은 등록 직전에 확정한다.
- **로컬**: 로컬 인증 서버(`local-sb`)에는 Google 제공자가 꺼져 있어 로컬에서는 이 주소가 503 `unavailable` 로 답한다(`provider_disabled`). 실제 Google 을 로컬에서 보려면 같은 DB · JWT 설정에 `GOTRUE_EXTERNAL_GOOGLE_*`(클라이언트 id 셋을 쉼표로)만 더한 인증 서버를 따로 띄우고 `/auth/v1` 만 그쪽으로 넘긴다(2026-12-24 이 방법으로 iPhone 확인).
- **로컬 서버는 정식 빌드로**: 개발 서버(`next dev`)에서는 앱 안의 웹 가입 화면이 계속 새로 고쳐져 로고에서 멈췄다(2026-12-24). `npm run build` → `next start` 에서는 정상이다.
- **마이그레이션 `202702090201_app_google_login_limit.sql`** — `auth_attempts.action` check 제약에 `app_google_login` 을 더한다(표 · 함수 · 권한 · `database.ts` 그대로).
  - **로컬 적용:** `docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 < supabase/migrations/202702090201_app_google_login_limit.sql`(두 번 돌려도 같음 — 2026-12-24 확인).
  - **적용 뒤 확인:** `select pg_get_constraintdef(oid) from pg_constraint where conname = 'auth_attempts_action_check';` 에 `app_google_login` 과 **적용 전에 있던 종류가 모두**(웹훅을 적용한 DB 면 `webhook_test` 포함) 있음 / `select has_function_privilege('authenticated', 'public.take_rate_limit(text,text,text,text,integer,integer,integer,boolean)', 'execute');` = false(anon 도).
  - **적용 기록:** `insert into supabase_migrations.schema_migrations(version, name) values ('202702090201', 'app_google_login_limit') on conflict do nothing;`
  - **순서:** **마이그레이션 먼저 → 앱 서버 푸시.** 코드가 먼저 나가도 로그인은 된다(제약에 걸려 한도 함수가 오류 → 서버가 통과시킴) — 다만 그동안 이 주소에 IP 한도가 없다.
  - **운영 상태(2026-12-24):** 이 파일이 **웹훅보다 먼저** 적용됐다(주소가 배포된 뒤라 한도 없이 둘 수 없었다). 웹훅 `202702060101` 은 아직 적용 전 — 적용하기 전에 그 파일의 종류 목록에 `app_google_login` 을 넣는다. 넣으면 아래 두 경우는 생기지 않는다. Supabase Google 제공자에도 iOS · Android(개발 키) 클라이언트 id 를 등록했다.
  - **다른 마이그레이션과의 순서(중요):** `202702060101_notification_webhooks.sql`(웹훅)은 같은 제약을 **고정 목록으로 다시 쓴다**(`app_google_login` 없음). **원칙: 웹훅 먼저 → 이 파일.** 이 파일은 지금 들어 있는 종류를 지우지 않으므로 마지막에 돌리면 맞는다. 순서가 뒤집혀 이 파일이 먼저 적용된 DB 에 웹훅을 적용(또는 다시 실행)해야 하면 두 경우로 나뉜다 — 먼저 `select count(*) from public.auth_attempts where action = 'app_google_login';` 으로 본다.
    - **줄이 있을 때(앱에서 Google 로그인을 한 번이라도 한 뒤):** 웹훅 마이그레이션이 check 제약 위반(`auth_attempts_action_check`)으로 **실패하고 통째로 되돌아간다**(로컬에서 재현 2026-12-24). 한도가 꺼지지는 않지만 웹훅이 적용되지 않는다. 절차: ① 웹훅 적용 **직전에** `delete from public.auth_attempts where action = 'app_google_login';`(한도 세는 줄뿐이라 지워도 그 10분 창의 횟수만 0 이 된다 · 줄은 어차피 하루 뒤 지워짐) → ② 웹훅 적용 → ③ **이 파일을 다시 실행** → ④ 위 「적용 뒤 확인」. ①~③ 사이에 Google 로그인이 들어오면 ②가 다시 실패할 수 있으니 붙여서 한다(②~③ 사이의 로그인은 한도 없이 통과한다). **운영 DB 에서 줄을 지우는 것은 데이터 변경이라 사용자 허락을 따로 받는다.**
    - **줄이 없을 때:** 웹훅은 오류 없이 적용되고 `app_google_login` 만 제약에서 빠진다 → 그 뒤 한도 함수가 제약 위반으로 오류 → 서버가 통과시켜 **한도가 조용히 꺼진다**(로그인은 됨, 서버 기록에 `[auth-attempt-limit]` 줄만 남음). 절차: 웹훅 적용 뒤 **이 파일을 한 번 더** 실행하고 「적용 뒤 확인」.
  - **되돌리기:** 필요 없다(종류 하나가 더 허용될 뿐). 꼭 빼려면 새 마이그레이션으로 제약을 다시 만든다 — `app_google_login` 줄은 하루 뒤 정리 작업이 지운다.

### 유라 확인 카드 — `202702160101_yura_action_proposals.sql` · `202702160102_audit_logs_via.sql` (2026-12-30, **운영 적용 끝 2027-01-02**)

- **순서:** `202702160101` → `202702160102` → 앱 배포. **앱보다 먼저** — 없으면 활동 이력 화면 · 내보내기가 열리지 않고, 유라 대화에 「확인 카드를 불러오지 못했어요」가 뜬다. 둘 다 여러 번 돌려도 같고 회사 데이터를 넣지 않는다.
- **적용 뒤 확인(읽기만):** `select to_regclass('public.yura_action_proposals');` 있음 / `select jobname, schedule from cron.job where jobname = 'yura-proposal-purge';` 한 줄 / `select column_name from information_schema.columns where table_name = 'audit_logs' and column_name in ('via', 'via_ref');` 두 줄.
- **적용 기록:** `insert into supabase_migrations.schema_migrations(version, name) values ('202702160101', 'yura_action_proposals'), ('202702160102', 'audit_logs_via') on conflict do nothing;`
- **되돌리기:** 각 파일 머리말.

### 시급 · 고용 형태 이력 보호 — `202702100101` · `202702100102` (2026-12-24, **운영 적용 끝 2026-12-24** · 앱 `f9849cb3`)

- **순서:** `202702100101` → 앱 배포 → `202702100102`. 새 앱은 `0101` 의 함수가 없으면 시급 바꾸기가 실패하고, 옛 앱은 새 줄을 먼저 넣으므로 `0102` 뒤에는 시급 바꾸기가 막힌다.
- **`0102` 적용 전 확인:** 겹친 기간이나 끝이 시작보다 앞선 줄이 있으면 `wage_history_overlap` 으로 멈추고 아무것도 바꾸지 않는다. 데이터는 사람이 확인해 고친다.
- **적용 뒤 확인(읽기만):** `select conname, convalidated from pg_constraint where conname in ('hourly_rate_history_no_overlap', 'employment_type_history_no_overlap');` 두 줄 모두 true.
- **되돌리기:** 앱을 `f9849cb3` 전으로 돌리려면 **먼저** 두 제약을 새 마이그레이션으로 뺀다. 함수와 `btree_gist` 는 남겨도 된다.

### 지운 회사의 파일 정리 — `202702130101_organization_file_purge` (2026-12-25, **운영 적용 끝 2027-01-02**)

- **순서:** 마이그레이션 → 앱 배포. 어느 쪽이 먼저여도 회사 삭제는 된다. 다만 앱만 먼저 나가면 크론이 500 을 돌려주고, 마이그레이션 전에 지운 회사의 파일은 작업 줄이 없어 자동으로 지워지지 않는다.
- **크론:** `/api/cron/organization-files` — 매일 16:15 UTC(`vercel.json`), `CRON_SECRET` 으로만 열린다. 회사 삭제 직후에도 서버가 한 번 돌리고, 크론은 남은 것을 잇는다. 실패한 회사가 있으면 500. 요청마다 시간 제한이 있어(저장소 20초 · DB 10초) 응답 없는 요청에 묶이지 않는다.
- **적용 뒤 확인(읽기만):** `select has_table_privilege('authenticated', 'public.organization_file_purge_jobs', 'select'), has_table_privilege('service_role', 'public.organization_file_purge_jobs', 'insert');` 둘 다 false.
- **멈춘 작업 보기:** `select organization_id, attempts, last_attempt_at, last_error_code from public.organization_file_purge_jobs where completed_at is null;` — 오류 코드별로:
  - `organization_exists`: 그 id 의 회사가 다시 있다. 아무것도 지우지 않고 작업만 남기며, 크론 응답에는 `blocked` 로 세고 실패로 치지 않는다. 다시 지우면 처음부터 새로 예약된다.
  - `unsafe_path`: 이름이 이상한 파일(예: `…/z.jpg//x.jpg`)만 남았다. 자동으로는 지우지 않으므로 사람이 확인하고 지운다. 그때까지 크론은 500 이다.
- **되돌리기:** `ops_delete_empty_organization` 을 `202702110102` 본문으로 되돌린 뒤 `organization_file_purge_pending` 과 표를 지운다. 이미 지운 파일은 되살릴 수 없다.

### 전화번호 중복 허용 — `202702200101_profiles_phone_not_unique` (2027-01-02, **운영 적용 끝 2027-01-02**)

- **하는 일:** `profiles_phone_number_unique`(살아 있는 계정 전체에서 전화번호 하나만)를 지운다. 새 색인 · 환경 변수 없음. 여러 번 돌려도 같다.
- **순서:** 마이그레이션 → 앱 배포(권장). 옛 앱은 그대로 돈다(「전화번호 중복」 분기를 더는 타지 않을 뿐). 앱이 먼저 나간 사이에는 중복 번호 저장이 이유 설명 없이 「프로필 저장 실패」(`profile_failed`)로 나온다 — 데이터는 안전하다.
- **적용 뒤 확인(읽기만):** `select count(*) from pg_indexes where schemaname = 'public' and indexname = 'profiles_phone_number_unique';` → 0.
- **되돌리기:** `create unique index profiles_phone_number_unique on public.profiles (phone_number) where deleted_at is null;` + 앱의 중복 안내 되살리기. 그사이 같은 번호를 쓰는 계정이 생겼으면 이 문장은 실패한다 — 먼저 `select phone_number, count(*) from public.profiles where deleted_at is null group by 1 having count(*) > 1;` 로 찾아 정리한다.
- **시험:** `FOLDY_PGLITE_DIR=… npx vitest run src/lib/__tests__/profiles-phone-not-unique.test.ts`.
