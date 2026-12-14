import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { getDictionary } from "@/lib/i18n";

/**
 * 0-J J6b 지킴이 — 202612220104_j6b_cleanup.sql + 겹치는 초대코드 문구.
 * 실제 역할 시험은 scripts/dev/0j-j6b-role-sim.sql(로컬 · rollback), 동시 실행은 scripts/dev/0j-j6b-race-check.sh.
 * 여기서는 글자로 지킬 약속만 본다:
 *  - apply_employment_type_change 가 합류(0103)와 **같은 열쇠**로 advisory lock 을 잡는다(같은 사람 · 같은 회사 한 줄로).
 *  - 대상이 그 회사 멤버십 줄이 없으면 invalid(상태 무관), 권한 확인 뒤 · stale 앞.
 *  - 열린 줄은 RPC 가 잠금 아래에서 다시 본다 — 앱이 미리 읽은 id 가 낡았으면 아무것도 쓰지 않고 stale 로 돌려준다.
 *  - 「한 사람 열린 줄 하나」 부분 unique 인덱스 · 적용 전 겹침 확인(있으면 멈춤).
 *  - has_capability 의 anon 실행 회수(authenticated · service_role 그대로) · organizations UPDATE 를 authenticated 에서 회수.
 *  - 직접 넣은 코드가 겹칠 때 문구는 「다른 회사에 있다」를 드러내지 않는 한 문장(ko · ja · en).
 */

const MIGRATIONS = join(process.cwd(), "supabase/migrations");
const J5_INVITE = readFileSync(join(MIGRATIONS, "202612220103_j5_invite_tier.sql"), "utf8");
const J6B = readFileSync(join(MIGRATIONS, "202612220104_j6b_cleanup.sql"), "utf8");
const J6B_ROLLBACK = readFileSync(join(process.cwd(), "scripts/dev/0j-j6b-rollback.sql"), "utf8");

function functionDefinition(sql: string, name: string): string {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + "$function$".length);
  expect(end, name).toBeGreaterThan(start);
  return sql.slice(start, end + "$function$;".length);
}

/** pg_advisory_xact_lock(hashtextextended('foldy.invite_join:' || <org> || ':' || <user>, 0)) 에서 열쇠 틀만 꺼낸다. */
function lockKeyShape(def: string, orgExpr: string, userExpr: string): string {
  const m = def.match(/pg_advisory_xact_lock\(\s*hashtextextended\(([\s\S]*?),\s*0\s*\)\s*\)/);
  expect(m, "advisory lock").not.toBeNull();
  return m![1].replace(/\s+/g, " ").trim().replace(orgExpr, "<org>").replace(userExpr, "<user>");
}

describe("J6b — apply_employment_type_change 잠금 · 열린 줄", () => {
  const def = functionDefinition(J6B, "apply_employment_type_change");
  const join = functionDefinition(J5_INVITE, "join_organization_with_invite_code");

  it("합류와 같은 열쇠(회사 · 사람)로 잠근다", () => {
    expect(lockKeyShape(def, "p_organization_id::text", "p_user_id::text")).toBe(
      lockKeyShape(join, "v_invite.organization_id::text", "p_user_id::text"),
    );
    expect(lockKeyShape(def, "p_organization_id::text", "p_user_id::text")).toBe(
      "'foldy.invite_join:' || <org> || ':' || <user>",
    );
  });

  it("잠금은 권한 확인 · 쓰기보다 먼저", () => {
    const lockAt = def.indexOf("pg_advisory_xact_lock");
    expect(lockAt).toBeGreaterThan(0);
    expect(lockAt).toBeLessThan(def.indexOf("can_change_employment_type"));
    expect(lockAt).toBeLessThan(def.indexOf("delete from public.employment_type_history"));
    expect(lockAt).toBeLessThan(def.indexOf("insert into public.employment_type_history"));
  });

  it("낡은 미리 읽기는 stale 로 거절(쓰기 전)", () => {
    expect(def).toContain("'stale'");
    expect(def.indexOf("'stale'")).toBeLessThan(def.indexOf("delete from public.employment_type_history"));
    // 닫기는 아직 열린 줄만
    expect(def).toMatch(/set effective_to = p_close_to[\s\S]*?effective_to is null/);
  });

  it("회사 멤버십 줄이 없는 대상은 invalid(상태는 안 봄) — 권한 확인 뒤 · stale 앞", () => {
    const memberCheck = def.search(/if not exists \(\s*select 1 from public\.memberships m\s+where m\.organization_id = p_organization_id\s+and m\.user_id = p_user_id\s*\) then\s*return jsonb_build_object\('result', 'invalid'\)/);
    expect(memberCheck).toBeGreaterThan(-1);
    expect(memberCheck).toBeGreaterThan(def.indexOf("can_change_employment_type"));
    expect(memberCheck).toBeLessThan(def.indexOf("'stale'"));
    // 상태(status)로 거르지 않는다 — 그만둔 사람의 이력 채우기는 정상
    const block = def.slice(memberCheck, def.indexOf("'invalid'", memberCheck));
    expect(block).not.toMatch(/status/);
  });

  it("되돌리기 스크립트는 has_capability anon 실행을 다시 주지 않는다(R-J5)", () => {
    const code = J6B_ROLLBACK.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");
    expect(code).not.toMatch(/grant\s+execute\s+on\s+function\s+public\.has_capability[\s\S]*?to\s+[^;]*\banon\b/i);
  });

  it("서명 · 권한 · search_path 그대로", () => {
    expect(def).toContain("security definer");
    expect(def).toContain("set search_path = ''");
    expect(J6B).toMatch(
      /revoke all on function public\.apply_employment_type_change\(uuid, uuid, uuid, text, date, date, uuid\[\], uuid\[\], date\)\s+from public, anon, authenticated;/,
    );
    expect(J6B).toMatch(
      /grant execute on function public\.apply_employment_type_change\(uuid, uuid, uuid, text, date, date, uuid\[\], uuid\[\], date\)\s+to service_role;/,
    );
  });

  it("한 사람 열린 줄 하나 — 부분 unique 인덱스 + 적용 전 겹침 확인", () => {
    expect(J6B).toMatch(
      /create unique index if not exists employment_type_history_one_open_idx\s+on public\.employment_type_history \(organization_id, user_id\)\s+where effective_to is null;/,
    );
    const precheck = J6B.indexOf("j6b_open_rows_overlap");
    expect(precheck).toBeGreaterThan(0);
    expect(precheck).toBeLessThan(J6B.indexOf("create unique index"));
  });
});

describe("J6b — 권한 회수", () => {
  it("has_capability: anon 실행 회수, authenticated · service_role 은 남김", () => {
    expect(J6B).toContain("revoke execute on function public.has_capability(uuid, uuid, text) from public, anon;");
    expect(J6B).toContain("grant execute on function public.has_capability(uuid, uuid, text) to authenticated, service_role;");
  });

  it("organizations: authenticated UPDATE 회수(앱은 서비스 키로만 고친다)", () => {
    expect(J6B).toContain("revoke update on public.organizations from authenticated;");
  });

  it("새 권한을 열지 않는다(TRUNCATE · anon · authenticated grant 없음)", () => {
    expect(J6B).not.toMatch(/grant[^;]*truncate/i);
    expect(J6B).not.toMatch(/grant[^;]*\bto\b[^;]*\banon\b/i);
    expect(J6B).not.toMatch(/grant (select|insert|update|delete)[^;]*authenticated/i);
  });
});

describe("J6b — 겹치는 초대코드 문구", () => {
  it("ko · ja · en 모두 한 문장, 「이미 있다 / 쓰이고 있다」를 말하지 않는다", () => {
    expect(getDictionary("ko").admin.settings.errors.duplicate_code).toBe("이 코드는 쓸 수 없어요. 다른 코드를 정해 주세요.");
    expect(getDictionary("ja").admin.settings.errors.duplicate_code).toBe("このコードは使えません。別のコードを決めてください。");
    expect(getDictionary("en").admin.settings.errors.duplicate_code).toBe("This code can't be used. Please choose a different code.");
    for (const locale of ["ko", "ja", "en"] as const) {
      const text = getDictionary(locale).admin.settings.errors.duplicate_code;
      expect(text).not.toMatch(/이미|사용 중|다른 회사|already|in use|another (company|organization)|すでに|使用中|他の会社/i);
    }
  });
});
