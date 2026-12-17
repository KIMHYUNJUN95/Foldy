/**
 * 과거 예약에 손님 나라 · 근거 채우기 — docs/product/59-guest-country.md §3 「저장」.
 *
 * - 저장된 예약 원본(`raw_payload`)만 읽고 앱과 **같은 함수**(`guestCountryColumns`)로 판정한다. Beds24 는 부르지 않는다.
 * - `guest_country` · `guest_country_source` 두 칸만 쓴다. DB 트리거가 updated_at 을 그대로 두고 더 강한 근거를 지킨다.
 * - 다시 돌려도 된다: 이미 같거나 더 강한 값이 있는 줄은 건너뛴다. 중간에 끊겨도 다시 돌리면 이어진다.
 * - 읽은 뒤 웹훅이 먼저 고친 줄은 쓰지 않는다(updated_at 비교) — 「그 사이 바뀜」으로 세고, 다시 돌리면 본다.
 * - 기본은 **세기만**. 쓰려면 `--apply`. 회사는 `--org <uuid>` 로 하나씩, 전부면 `--all` 을 분명히 적는다.
 * - 건수만 찍는다. 이름 · 전화번호 · 예약번호 · 열쇠는 찍지 않는다.
 * - `.env` 를 읽지 않는다. 로컬이 아니면 `--allow-remote` 없이는 멈춘다 — 운영에 쓰는 것은 「배포」라 사용자 허락이 먼저다.
 *
 * ```bash
 * NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:<port> SUPABASE_SERVICE_ROLE_KEY=<로컬 열쇠> \
 *   npx tsx scripts/dev/guest-country-backfill.ts (--org <uuid> | --all) [--apply]
 * ```
 */
import { createClient } from "@supabase/supabase-js";
import { UNVERIFIED_MARKER_KEY } from "@/lib/beds24/unverified-marker";
import { GUEST_COUNTRY_PAYLOAD_KEYS, GUEST_COUNTRY_SOURCES, guestCountryColumns } from "@/lib/guest-country";
import type { Database } from "@/types/database";

const PAGE = 500;
const CONCURRENCY = 8;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const all = args.includes("--all");
const orgArg = args.includes("--org") ? (args[args.indexOf("--org") + 1] ?? "") : null;
const known = new Set(["--apply", "--all", "--org", "--allow-remote"]);
const unknownArg = args.find((arg, index) => !known.has(arg) && args[index - 1] !== "--org");
if (unknownArg) stop("모르는 옵션이 있습니다. --org <uuid> | --all, --apply, --allow-remote 만 받습니다.");
if (all === (orgArg !== null)) stop("--org <uuid> 또는 --all 중 하나를 적으세요.");
if (orgArg !== null && !UUID.test(orgArg)) stop("--org 값이 회사 id(uuid)가 아닙니다.");

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!url || !key) stop("NEXT_PUBLIC_SUPABASE_URL · SUPABASE_SERVICE_ROLE_KEY 가 필요합니다.");
if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname) && !args.includes("--allow-remote")) {
  stop("로컬 DB 가 아닙니다 — 운영에 돌리려면 사용자 허락 뒤 --allow-remote 를 붙이세요.");
}

const db = createClient<Database>(url, key, { auth: { persistSession: false } });

// 원본을 통째로 받지 않는다 — 판정에 쓰는 칸만(결제 토큰 · 이름이 이 프로세스로 오지 않는다).
const PAYLOAD_KEYS = [...GUEST_COUNTRY_PAYLOAD_KEYS, UNVERIFIED_MARKER_KEY];
const SELECT = [
  "id, updated_at, guest_country, guest_country_source",
  ...PAYLOAD_KEYS.map((name, index) => `p${index}:raw_payload->>${name}`),
].join(", ");

type Row = { id: string; updated_at: string; guest_country: string | null; guest_country_source: string | null } & Record<
  string,
  string | null
>;

const strength = (source: string | null) => (GUEST_COUNTRY_SOURCES as readonly (string | null)[]).indexOf(source);

async function backfillOrganization(organizationId: string) {
  const stats = { read: 0, unknown: 0, kept: 0, written: 0, changedMeanwhile: 0, failed: 0 };
  const bySource: Record<string, number> = {};
  let after: string | null = null;
  for (;;) {
    let query = db.from("reservations").select(SELECT).eq("organization_id", organizationId).order("id").limit(PAGE);
    if (after) query = query.gt("id", after);
    const { data, error } = await query;
    if (error) throw new Error(`reservations read failed: ${error.code ?? "unknown"}`);
    const rows = (data ?? []) as unknown as Row[];
    if (rows.length === 0) break;
    after = rows[rows.length - 1].id;
    stats.read += rows.length;

    const todo: Array<{ row: Row; next: ReturnType<typeof guestCountryColumns> }> = [];
    for (const row of rows) {
      const next = guestCountryColumns(Object.fromEntries(PAYLOAD_KEYS.map((name, index) => [name, row[`p${index}`]])));
      if (!next.guest_country) {
        stats.unknown += 1;
      } else if (
        strength(next.guest_country_source) < strength(row.guest_country_source) ||
        (next.guest_country === row.guest_country && next.guest_country_source === row.guest_country_source)
      ) {
        stats.kept += 1;
      } else {
        todo.push({ next, row });
      }
    }

    for (let start = 0; start < todo.length; start += CONCURRENCY) {
      await Promise.all(
        todo.slice(start, start + CONCURRENCY).map(async ({ row, next }) => {
          if (apply) {
            const result = await db
              .from("reservations")
              .update(next)
              .eq("organization_id", organizationId)
              .eq("id", row.id)
              .eq("updated_at", row.updated_at)
              .select("id");
            if (result.error) {
              stats.failed += 1;
              return;
            }
            if (result.data.length === 0) {
              stats.changedMeanwhile += 1;
              return;
            }
          }
          stats.written += 1;
          const source = next.guest_country_source ?? "";
          bySource[source] = (bySource[source] ?? 0) + 1;
        }),
      );
    }
  }
  console.log(
    `회사 ${organizationId} — 읽음 ${stats.read} · ${apply ? "채움" : "채울 것"} ${stats.written}` +
      ` (채널 ${bySource.channel ?? 0} · 전화 ${bySource.phone ?? 0} · 언어 ${bySource.language ?? 0})` +
      ` · 그대로 ${stats.kept} · 모름 ${stats.unknown} · 그 사이 바뀜 ${stats.changedMeanwhile} · 실패 ${stats.failed}`,
  );
  return stats.failed === 0;
}

async function organizationIds(): Promise<string[]> {
  if (orgArg) return [orgArg];
  const ids: string[] = [];
  for (;;) {
    let query = db.from("organizations").select("id").order("id").limit(PAGE);
    if (ids.length > 0) query = query.gt("id", ids[ids.length - 1]);
    const { data, error } = await query;
    if (error) throw new Error(`organizations read failed: ${error.code ?? "unknown"}`);
    ids.push(...(data ?? []).map((row) => row.id));
    if ((data ?? []).length < PAGE) return ids;
  }
}

async function main() {
  console.log(`손님 나라 채우기 — ${apply ? "쓰기(--apply)" : "세기만"} · ${all ? "모든 회사" : "회사 하나"}`);
  let ok = true;
  for (const id of await organizationIds()) ok = (await backfillOrganization(id)) && ok;
  if (!ok) stop("쓰지 못한 줄이 있습니다 — 다시 돌리면 이어서 채웁니다.");
}

main().catch((error: unknown) => stop(error instanceof Error ? error.message : "알 수 없는 오류"));
