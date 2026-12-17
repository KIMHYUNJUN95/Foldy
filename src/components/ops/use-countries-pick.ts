"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { parseChannel, selectCountries, type CountriesBase, type CountriesFilters, type OpsCountriesData } from "@/lib/ops-countries-view";

/** 서버가 정하는 조건(기간 · 기준). 건물 · 채널은 화면이 주소에서 읽는다. */
export type CountriesServerFilters = Pick<CountriesFilters, "mode" | "range" | "basis">;

/**
 * 국가별 예약 — 건물 · 채널은 서버를 다시 부르지 않고 받은 합계에서 바로 고른다.
 *
 * 도메인 계약: docs/product/59-guest-country.md §4
 *
 * 고른 값의 기준은 **주소** 하나다(새로 고침 · 뒤로 가기 · 주소 공유가 그대로 된다). 목록에 없는 건물은 전체로 본다.
 * 읽는 중이거나 읽기에 실패하면 목록과 맞춰 볼 수 없으니 주소 값을 지우지 않고 링크에 그대로 넘긴다 — `data` 가 없으면 이름을 화면에 쓰지 않는다.
 *
 * 서버를 다시 읽는 중(새 예약 신호 · 당겨서 새로 고침)이면 Next 는 주소 변화를 그 읽기가 끝난 뒤에야 알려 준다. 그동안은 방금 누른 값(`picked`)을
 * 먼저 보이고, 주소가 따라오거나 뒤로 가기를 하면 버린다.
 */
export function useCountriesPick(
  base: CountriesBase | null,
  server: CountriesServerFilters,
): { data: OpsCountriesData | null; filters: CountriesFilters; pick: (href: string) => void } {
  const current = useSearchParams();
  const query = current.toString();
  const [picked, setPicked] = useState<{ before: string; next: string } | null>(null);
  if (picked && picked.before !== query) setPicked(null);
  useEffect(() => {
    const drop = () => setPicked(null);
    window.addEventListener("popstate", drop);
    return () => window.removeEventListener("popstate", drop);
  }, []);
  const params = new URLSearchParams(picked && picked.before === query ? picked.next : query);
  // 같은 이름이 두 번 온 주소는 서버와 똑같이 「값 없음」으로 본다.
  const one = (key: string) => {
    const all = params.getAll(key);
    return all.length === 1 ? all[0] : null;
  };
  const channel = parseChannel(one("channel"));
  const asked = one("building");
  const wanted = asked && asked !== "all" ? asked : null;
  const building = base && wanted && !base.buildings.includes(wanted) ? null : wanted;
  const data = useMemo(() => base && selectCountries(base, { building, channel }), [base, building, channel]);
  /** 건물 · 채널 바꾸기 — 주소만 바꾼다(서버 왕복 없음). */
  const pick = (href: string) => {
    setPicked({ before: query, next: href.split("?")[1] ?? "" });
    window.history.pushState(null, "", href);
  };
  return { pick, data, filters: { basis: server.basis, building, channel, mode: server.mode, range: server.range } };
}
