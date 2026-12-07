// 연결 주소 웹훅의 주소(PMS 0-C-2b · 설정 「연결」 실시간 받기) — Beds24 「Booking Webhook URL」 칸에 넣을 값.
// 기준 주소는 요청 호스트가 아니라 설정값(`NEXT_PUBLIC_APP_URL` → `APP_BASE_URL` → Vercel 운영 주소) — 관리자가 LAN IP ·
// 미리보기 주소로 들어와도 같은 주소를 보여 준다(자동화 runner · 출근 QR 과 같은 순서). 없으면 경로만(화면이 그대로 보여 준다).
// 서버 · 클라이언트 둘 다 쓸 수 있게 순수 함수만.

export function beds24IntegrationWebhookPath(integrationId: string): string {
  return `/api/beds24/webhook/${integrationId}`;
}

type Env = Readonly<Record<string, string | undefined>>;

export function appBaseUrlFromEnv(env: Env = process.env): string | null {
  const configured = env.NEXT_PUBLIC_APP_URL?.trim() || env.APP_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const vercel = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  return vercel ? `https://${vercel.replace(/\/+$/, "")}` : null;
}

/** 절대 주소. 기준 주소가 없으면 경로만 돌려준다. */
export function beds24IntegrationWebhookUrl(integrationId: string, env: Env = process.env): string {
  const base = appBaseUrlFromEnv(env);
  const path = beds24IntegrationWebhookPath(integrationId);
  return base ? `${base}${path}` : path;
}
