"use client";

import { useState, useTransition } from "react";

import {
  type PropertyRuleKey,
  type SalesCalendarRuleResult,
  setPropertyRule,
  setRoomsLarge,
} from "@/app/admin/settings/sales-calendar/actions";
import { useBuildingName, useRoomPlaceLabel } from "@/components/shared/building-names";
import type { Dictionary } from "@/lib/i18n";

/**
 * 설정 › 판매 캘린더 — 회사마다 건물 · 방 규칙(2026-12-07).
 *
 * 도메인 계약: `docs/product/33-calendar-write-features.md` → 「회사별 건물 · 방 규칙」
 *
 * 건물마다 스위치 둘(임박 빈방에서 빼기 · 매출 합계에서 빼기)과 「큰방」 고르기. 누르면 바로 저장하고(낙관적으로 먼저 바꾼다),
 * 서버가 거절하면 되돌리고 한 줄로 알린다. 건물 이름은 데이터라 보는 사람 언어로 바꿔 그린다.
 */
/** 큰방 한 줄 = 판매 캘린더 한 행(`key`). 켜고 끄면 그 행 뒤 유닛 전부(`roomIds`)가 같이 바뀐다. */
export type SalesRulesRoom = { key: string; label: string; roomIds: string[]; isLarge: boolean };
export type SalesRulesProperty = {
  id: string;
  name: string;
  excludeFromUrgentVacant: boolean;
  excludeFromSalesTotal: boolean;
  rooms: SalesRulesRoom[];
};

type Copy = Dictionary["admin"]["settings"]["salesRules"];

export function SalesCalendarRules({ copy, initialProperties }: { copy: Copy; initialProperties: SalesRulesProperty[] }) {
  const buildingName = useBuildingName();
  const roomLabel = useRoomPlaceLabel();
  const [properties, setProperties] = useState(initialProperties);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const errorText = (result: Exclude<SalesCalendarRuleResult, { ok: true }>) =>
    result.error === "forbidden" ? copy.forbidden : result.error === "not_found" ? copy.notFound : copy.saveFailed;

  const patchProperty = (id: string, change: (property: SalesRulesProperty) => SalesRulesProperty) =>
    setProperties((list) => list.map((property) => (property.id === id ? change(property) : property)));

  const toggleProperty = (property: SalesRulesProperty, rule: PropertyRuleKey) => {
    const field = rule === "urgent_vacant" ? "excludeFromUrgentVacant" : "excludeFromSalesTotal";
    const value = !property[field];
    setError(null);
    patchProperty(property.id, (p) => ({ ...p, [field]: value }));
    startTransition(async () => {
      const result = await setPropertyRule({ propertyId: property.id, rule, value }).catch(
        (): SalesCalendarRuleResult => ({ ok: false, error: "save_failed" }),
      );
      if (!result.ok) {
        patchProperty(property.id, (p) => ({ ...p, [field]: !value }));
        setError(errorText(result));
      }
    });
  };

  const toggleRoom = (propertyId: string, room: SalesRulesRoom) => {
    const value = !room.isLarge;
    const setLarge = (next: boolean) =>
      patchProperty(propertyId, (p) => ({ ...p, rooms: p.rooms.map((r) => (r.key === room.key ? { ...r, isLarge: next } : r)) }));
    setError(null);
    setLarge(value);
    startTransition(async () => {
      const result = await setRoomsLarge({ roomIds: room.roomIds, value }).catch(
        (): SalesCalendarRuleResult => ({ ok: false, error: "save_failed" }),
      );
      if (!result.ok) {
        setLarge(!value);
        setError(errorText(result));
      }
    });
  };

  if (properties.length === 0) {
    return <div className="stw-empty">{copy.empty}</div>;
  }

  return (
    <div className="stw-rules">
      <p className="stw-rules__intro">{copy.intro}</p>
      {error ? (
        <p className="stw-flash is-red" role="alert">
          {error}
        </p>
      ) : null}
      <div className="stw-th" role="presentation">
        <span>{copy.colBuilding}</span>
        <span title={copy.colUrgentHint}>{copy.colUrgent}</span>
        <span title={copy.colSalesHint}>{copy.colSales}</span>
        <span title={copy.colLargeHint}>{copy.colLarge}</span>
      </div>
      <ul className="stw-rows stw-rules__list">
        {properties.map((property) => {
          const name = buildingName(property.name);
          const largeCount = property.rooms.filter((room) => room.isLarge).length;
          const open = openId === property.id;
          const panelId = `stw-rules-rooms-${property.id}`;
          return (
            <li key={property.id} className="stw-rules__item">
              <div className="stw-tr">
                <span className="stw-rules__name">{name}</span>
                <span>
                  <button
                    type="button"
                    role="switch"
                    className={`switch${property.excludeFromUrgentVacant ? " on" : ""}`}
                    aria-checked={property.excludeFromUrgentVacant}
                    aria-label={`${name} · ${copy.colUrgent}`}
                    onClick={() => toggleProperty(property, "urgent_vacant")}
                  >
                    <span className="switch__k" aria-hidden="true" />
                  </button>
                </span>
                <span>
                  <button
                    type="button"
                    role="switch"
                    className={`switch${property.excludeFromSalesTotal ? " on" : ""}`}
                    aria-checked={property.excludeFromSalesTotal}
                    aria-label={`${name} · ${copy.colSales}`}
                    onClick={() => toggleProperty(property, "sales_total")}
                  >
                    <span className="switch__k" aria-hidden="true" />
                  </button>
                </span>
                <span className="stw-rules__large">
                  <span className={largeCount > 0 ? undefined : "stw-none"}>
                    {largeCount > 0 ? copy.largeCount.replace("{n}", String(largeCount)) : copy.largeNone}
                  </span>
                  <button
                    type="button"
                    className="stw-link"
                    aria-expanded={open}
                    aria-controls={panelId}
                    aria-label={`${name} · ${open ? copy.closeRooms : copy.pickRooms}`}
                    onClick={() => setOpenId(open ? null : property.id)}
                  >
                    {open ? copy.closeRooms : copy.pickRooms}
                  </button>
                </span>
              </div>
              {open ? (
                <div className="stw-rules__rooms" id={panelId}>
                  {property.rooms.length === 0 ? (
                    <p className="stw-none">{copy.noRooms}</p>
                  ) : (
                    property.rooms.map((room) => (
                      <button
                        key={room.key}
                        type="button"
                        className={`stw-rules__room${room.isLarge ? " on" : ""}`}
                        aria-pressed={room.isLarge}
                        aria-label={`${name} ${roomLabel(room.label)} · ${copy.colLarge}`}
                        onClick={() => toggleRoom(property.id, room)}
                      >
                        {roomLabel(room.label)}
                      </button>
                    ))
                  )}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <dl className="stw-rules__help">
        <dt>{copy.colUrgent}</dt>
        <dd>{copy.colUrgentHint}</dd>
        <dt>{copy.colSales}</dt>
        <dd>{copy.colSalesHint}</dd>
        <dt>{copy.colLarge}</dt>
        <dd>{copy.colLargeHint}</dd>
      </dl>
    </div>
  );
}
