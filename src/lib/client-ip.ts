/**
 * 요청 보낸 쪽 IP(시도 제한용). docs/engineering/05-rls-permissions.md 「로그인 계정 잠금 · 보안 문자 · 공개 입구 IP 제한」
 *
 * 믿는 전제: Vercel 이 `x-vercel-forwarded-for` · `x-forwarded-for` 를 손님이 보낸 값 대신 자기가 본 IP 로 덮어쓴다.
 * 그래서 Vercel 위(`VERCEL=1`)에서는 `x-vercel-forwarded-for` 를 먼저 본다. 그 밖(로컬 개발 등)은 `x-forwarded-for` 첫 값 →
 * `x-real-ip` 인데, 앞에 덮어쓰는 프록시가 없으면 손님이 마음대로 넣을 수 있다 — IP 한도는 그 환경에선 믿지 않는다.
 * 앞에 Cloudflare 같은 프록시를 더 두게 되면 여기를 다시 볼 것. 없으면 null(IP 한도는 건너뛰고 다른 키 한도만).
 */
export function clientIpFromHeaders(headers: Pick<Headers, "get">, onVercel = process.env.VERCEL === "1"): string | null {
  const first = (value: string | null) => value?.split(",")[0]?.trim() || null;
  if (onVercel) {
    const vercel = first(headers.get("x-vercel-forwarded-for"));
    if (vercel) return vercel;
  }
  return first(headers.get("x-forwarded-for")) ?? (headers.get("x-real-ip")?.trim() || null);
}
