"use client";

import { Check, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";

import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import type { YuraBundleChoice } from "@/lib/ai-yura/tools/bundle-levels";
import type { YuraBundleLevel } from "@/lib/ai-yura/tools/types";
import { yuraLevelCounts, yuraLevelRows, type YuraLevelRow } from "@/lib/yura-level-rows";
import { yuraRowSub, type YuraLevelsCopy } from "@/lib/yura-levels-i18n";

/**
 * 설정 › AI 「유라가 할 수 있는 일」(51b §11-5) — PC 는 줄마다 공용 드롭다운, 모바일은 줄을 누르면 공용 시트.
 * 고를 수 있는 단계 · 바꿀 수 있는 사람은 서버가 정해 보낸 값만 본다. 저장이 끝나기 전에는 앞의 값을 그대로 보인다.
 */

/** 서버에서 읽은 값. "failed" = 읽지 못함(「사용 안 함」처럼 보이지 않게 따로 그린다). */
export type YuraLevelsData = { bundles: YuraBundleChoice[]; canManage: boolean } | "failed";

export type YuraLevelsProps = {
  copy: YuraLevelsCopy;
  /** 바꿀 권한이 없는 사람에게 보이는 한 줄. */
  managerNote: string;
  data: YuraLevelsData;
  saving: boolean;
  onLevel: (row: YuraLevelRow, level: YuraBundleLevel) => void;
  onRetry: () => void;
};

/** 줄의 값 — 묶음마다 다르면 「일부만 …」. */
const levelText = ({ level, mixed }: Pick<YuraLevelRow, "level" | "mixed">, copy: YuraLevelsCopy) => (mixed ? copy.partial.replace("{level}", copy.levels[level]) : copy.levels[level]);

const summaryText = (rows: readonly YuraLevelRow[], copy: YuraLevelsCopy) => {
  const counts = yuraLevelCounts(rows);
  return counts.length === 1
    ? copy.summaryAll.replace("{n}", String(counts[0].count)).replace("{level}", levelText(counts[0], copy))
    : counts.map((item) => `${levelText(item, copy)} ${item.count}`).join(" · ");
};

function LoadFailed({ copy, onRetry, saving }: Pick<YuraLevelsProps, "copy" | "onRetry" | "saving">) {
  return (
    <div className="ais-yl__failed" role="alert">
      <p>{copy.loadFailed}</p>
      <button type="button" className="gm-btn ais-btn" disabled={saving} onClick={onRetry}>
        {copy.retry}
      </button>
    </div>
  );
}

/** 제목 · 안내 · 줄들. `heading` 이 없으면(하위 화면) 제목은 그 화면의 큰 제목이 맡는다. */
export function YuraLevels({ copy, data, heading = true, managerNote, onLevel, onRetry, saving, variant }: YuraLevelsProps & { heading?: boolean; variant: "pc" | "mobile" }) {
  const id = useId();
  const [picking, setPicking] = useState<YuraLevelRow["key"] | null>(null);
  const rows = data === "failed" ? [] : yuraLevelRows(data.bundles);
  const canManage = data !== "failed" && data.canManage;
  const picked = rows.find((row) => row.key === picking);

  return (
    <section className="ais-sec ais-yl" aria-labelledby={heading ? `${id}-h` : undefined} aria-label={heading ? undefined : copy.title}>
      {heading ? <h3 id={`${id}-h`}>{copy.title}</h3> : null}
      <p className="ais-note">{copy.note}</p>
      {data === "failed" ? <LoadFailed copy={copy} onRetry={onRetry} saving={saving} /> : null}
      {data !== "failed" && !canManage ? <p className="ais-note">{managerNote}</p> : null}
      <div className="ais-yl__rows">
        {rows.map((row) => {
          const { name } = copy.rows[row.key];
          const level = levelText(row, copy);
          const text = (
            <span className="ais-row__text">
              <strong>{name}</strong>
              <span>{yuraRowSub(copy, row.key, row.keys)}</span>
            </span>
          );
          if (canManage && variant === "mobile") {
            return (
              <button key={row.key} type="button" className="ais-row ais-yl__row" data-yura-row={row.key} aria-haspopup="dialog" disabled={saving} onClick={() => setPicking(row.key)}>
                {text}
                <span className="ais-row__end">
                  <span className="ais-label">{level}</span>
                  <ChevronRight aria-hidden="true" />
                </span>
              </button>
            );
          }
          return (
            <div key={row.key} className="ais-row ais-yl__row" data-yura-row={row.key}>
              {text}
              <div className="ais-row__end">
                {canManage ? (
                  <AdmDropdown
                    ariaLabel={`${name}: ${level}`}
                    disabled={saving}
                    onChange={(value) => onLevel(row, value as YuraBundleLevel)}
                    options={row.levels.map((item) => ({ value: item, label: copy.levels[item], desc: copy.levelNotes[item] }))}
                    rich
                    size="sm"
                    // 섞인 줄은 고른 값이 하나가 아니다 — 어느 것에도 체크하지 않고 「일부만 …」을 보인다.
                    placeholder={level}
                    value={row.mixed ? "" : row.level}
                  />
                ) : (
                  <span className="ais-label">{level}</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {picked ? (
        <BottomSheet onClose={() => setPicking(null)} ariaLabelledBy={`${id}-pick`}>
          {({ close }) => (
            <div className="gm-root ais-sheet ais-yl__sheet">
              <h2 id={`${id}-pick`}>{copy.rows[picked.key].name}</h2>
              <div role="group" aria-labelledby={`${id}-pick`}>
                {picked.levels.map((level) => (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={!picked.mixed && level === picked.level}
                    onClick={() => {
                      onLevel(picked, level);
                      close();
                    }}
                  >
                    <span>
                      <strong>{copy.levels[level]}</strong>
                      {copy.levelNotes[level] ? <small>{copy.levelNotes[level]}</small> : null}
                    </span>
                    {!picked.mixed && level === picked.level ? <Check aria-hidden="true" /> : null}
                  </button>
                ))}
              </div>
            </div>
          )}
        </BottomSheet>
      ) : null}
    </section>
  );
}

/** 폰 · 폴드의 설정 › AI 에 두는 한 줄 — 누르면 11줄이 있는 화면으로. 태블릿은 줄들을 바로 펼쳐 둔다. */
export function YuraLevelsLink({ copy, data, href }: { copy: YuraLevelsCopy; data: YuraLevelsData; href: string }) {
  return (
    <Link className="ais-row ais-yl-link" href={href}>
      <span className="ais-row__text">
        <strong>{copy.title}</strong>
        <span>{data === "failed" ? copy.loadFailed : summaryText(yuraLevelRows(data.bundles), copy)}</span>
      </span>
      <ChevronRight aria-hidden="true" />
    </Link>
  );
}
