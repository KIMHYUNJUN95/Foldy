import type { BuildingCatalog, BuildingRecord } from "@/lib/buildings/catalog-model";

const plain = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
/** 사람이 쓴 이름 → 건물. 저장된 이름(기준 · 키 · 세 언어)이 먼저, 없으면 그 말이 든 활성 건물이 하나뿐일 때만. */
export function findBuilding(catalog: BuildingCatalog, wanted: string): BuildingRecord | null {
  const known = catalog.lookup(wanted);
  if (known) return known;
  const near = catalog.list.filter((building) => [building.canonicalName, building.names.ko, building.names.ja, building.names.en].some((name) => name && plain(name).includes(plain(wanted))));
  return near.length === 1 ? near[0]! : null;
}
