"use client";

import { useEffect } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";

/** 접근 토큰의 sub(사용자 id). 서명 확인은 하지 않는다 — 이미 열린 세션과 같은 사람인지 비교만 한다. */
function tokenSubject(accessToken: string): string | null {
  try {
    const payload = accessToken.split(".")[1] ?? "";
    const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payload.length / 4) * 4, "="));
    const sub = (JSON.parse(json) as { sub?: unknown }).sub;
    return typeof sub === "string" ? sub : null;
  } catch {
    return null;
  }
}

/**
 * 비밀번호 재설정 메일(서비스 클라이언트 · 암시적 흐름)은 콜백(`flow=recovery`)을 거쳐 「새 비밀번호」 화면
 * (`view=email&mode=new_password`)에 `#access_token=…&type=recovery` 를 달고 돌아온다. 그 조각은 서버가 못 보므로 여기서
 * 세션으로 바꾼 뒤 같은 화면을 다시 연다(서버가 바꿀 계정의 가린 이메일을 보여 준다).
 * - 새 비밀번호 화면이 아니면 아무것도 하지 않는다 — 다른 주소에 토큰 조각을 붙여 남의 세션을 심는 것(login CSRF)을 막는다.
 * - 이 브라우저에 다른 사람 세션이 열려 있으면 덮어쓰지 않는다 — 로그아웃 뒤 다시 열라고 안내한다.
 */
export function RecoveryHashBridge({ lang }: { lang: string }) {
  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    if (search.get("view") !== "email" || search.get("mode") !== "new_password") return;
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    if (hash.get("type") !== "recovery") return;
    const access_token = hash.get("access_token");
    const refresh_token = hash.get("refresh_token");
    history.replaceState(null, "", window.location.pathname + window.location.search);
    if (!access_token || !refresh_token) return;

    search.delete("error");
    if (!search.has("lang")) search.set("lang", lang);
    const reopen = () => window.location.replace(`/auth/login?${search.toString()}`);

    void (async () => {
      const client = getSupabaseBrowserClient();
      const { data } = await client.auth.getUser();
      if (data.user && data.user.id !== tokenSubject(access_token)) {
        search.set("error", "recovery_other_session");
        reopen();
        return;
      }
      const { error } = await client.auth.setSession({ access_token, refresh_token });
      if (error) search.set("error", "generic");
      reopen();
    })();
  }, [lang]);

  return null;
}
