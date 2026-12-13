"use client";

import { useState, type ReactNode } from "react";
import { ORG_TIERS, type OrgTier } from "@/config/capabilities";
import type { getDictionary } from "@/lib/i18n";
import {
  onlyOnGroups,
  type TierPermissionView,
} from "@/lib/tier-permission-view";
import { SegmentedControl, segmentTabId } from "./segmented-control";
import { tierLabel } from "./member-tier-ui";

type Console = ReturnType<typeof getDictionary>["admin"]["users"]["console"];

/**
 * 단계별 권한 보기(0-J J5 ④) — 대시보드 사람 패널 · 모바일 `/mobile/users/[id]/permissions` 가 같이 쓰는 **읽기 전용** 표.
 * 데이터는 서버가 만든 `TierPermissionView`(`buildTierPermissionView` — 단계 표 · 회사가 끈 기능은 이미 빠짐)만 그린다.
 * 스위치 · 사람별 더하기/빼기 없음(17f §3-1). 고르기 버튼은 비교용 — 저장하지 않는다.
 */
export function TierPermissionTable({
  view,
  initialTier,
  c,
  headingLevel = 2,
  leading,
  idPrefix,
}: {
  view: TierPermissionView;
  initialTier: OrgTier;
  c: Console;
  headingLevel?: 1 | 2;
  /** 제목 앞에 놓을 것(대시보드 패널의 뒤로 단추). */
  leading?: ReactNode;
  idPrefix: string;
}) {
  const [tier, setTier] = useState<OrgTier>(initialTier);
  const [onlyOn, setOnlyOn] = useState(false);
  const table = view[tier];
  const groups = onlyOn ? onlyOnGroups(table) : table.groups;
  const Heading = headingLevel === 1 ? "h1" : "h2";
  const titleId = `${idPrefix}-title`;
  const subId = `${idPrefix}-sub`;
  // 고르기 = 아래 표만 바꾸는 보기 전환(저장 없음) → tabs + tabpanel(고치기 1차 L3).
  const tabPrefix = `${idPrefix}-tab`;
  const panelId = `${idPrefix}-panel`;

  return (
    <section className="tpv" aria-labelledby={titleId}>
      <div className="tpv__head">
        {leading}
        <Heading id={titleId} className="tpv__title">
          {c.tpvTitle.replace("{tier}", tierLabel(c, tier))}
        </Heading>
      </div>
      <p id={subId} className="tpv__sub">
        {c.tpvSub}
      </p>
      <SegmentedControl
        fullWidth
        kind="tabs"
        idPrefix={tabPrefix}
        aria-label={c.tpvTierAria}
        aria-describedby={subId}
        value={tier}
        options={ORG_TIERS.map((value) => ({
          value,
          label: tierLabel(c, value),
          controls: panelId,
        }))}
        onChange={setTier}
      />
      <div
        id={panelId}
        role="tabpanel"
        aria-labelledby={segmentTabId(tabPrefix, tier)}
        className="tpv__panel"
      >
        <div className="tpv__bar">
          <span className="num">
            {c.wPermCount.replace("{n}", String(table.on))}
          </span>
          <button
            type="button"
            className={`tpv-only${onlyOn ? " on" : ""}`}
            aria-pressed={onlyOn}
            onClick={() => setOnlyOn((v) => !v)}
          >
            {c.wPermOnlyOn}
          </button>
        </div>
        {groups.length === 0 ? (
          <p className="tpv__empty">{c.tpvNoneOn}</p>
        ) : (
          groups.map((group) => (
            <section
              key={group.id}
              className="tpv-g"
              aria-labelledby={`${idPrefix}-g-${group.id}`}
            >
              <h3 id={`${idPrefix}-g-${group.id}`} className="tpv-g__h">
                <span>{c.permGroups[group.id]}</span>
                <span className="tpv-g__n num">
                  {c.wPermGroupCount
                    .replace("{on}", String(group.on))
                    .replace("{total}", String(group.total))}
                </span>
              </h3>
              <ul className="tpv-g__rows">
                {group.rows.map((row) => (
                  <li
                    key={row.key}
                    className={`tpv-r${row.on ? "" : " is-off"}`}
                  >
                    <span className="tpv-r__t">
                      {c.keys[row.key]?.label ?? "—"}
                    </span>
                    <span className="tpv-r__s">
                      {row.on ? c.tpvCan : c.tpvCannot}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </section>
  );
}
