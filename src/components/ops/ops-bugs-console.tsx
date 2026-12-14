"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { OpsOrgPicker, type OpsOrgOption } from "@/components/ops/ops-console-parts";
import type { OpsConsoleCopy } from "@/components/ops/ops-shell";
import type { BugStatus } from "@/lib/bug-reports";
import type { OpsLocale } from "@/lib/ops-console";

export type OpsBugRow = {
  id: string;
  title: string;
  description: string;
  company: string;
  status: BugStatus;
  received: string;
  updated: string;
  imageUrls: string[];
};

const STATUS_TONE: Record<BugStatus, string> = { submitted: "open", reviewing: "info", fixed: "done", closed: "muted" };
const STATUSES: readonly BugStatus[] = ["submitted", "reviewing", "fixed", "closed"];

/** 버그 신고 — 회사 · 상태로 걸러 보고, 줄을 누르면 오른쪽 상세. 신고자 이름은 보여 주지 않는다. */
export function OpsBugsConsole({
  copy,
  locale,
  organizations,
  orgId,
  status,
  rows,
}: {
  copy: OpsConsoleCopy;
  locale: OpsLocale;
  organizations: OpsOrgOption[];
  orgId: string;
  status: BugStatus | "";
  rows: OpsBugRow[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = rows.find((row) => row.id === selectedId) ?? null;

  return (
    <div className="opc" lang={locale}>
      <div className="opc__bar">
        <OpsOrgPicker allLabel={copy.filterCompanyAll} copy={copy} organizations={organizations} value={orgId} />
        <AdmDropdown
          ariaLabel={copy.filterStatusAria}
          onChange={(next) => {
            const query = new URLSearchParams(params.toString());
            if (next) query.set("status", next);
            else query.delete("status");
            const qs = query.toString();
            router.push(qs ? `${pathname}?${qs}` : pathname);
          }}
          options={[{ value: "", label: copy.filterStatusAll }, ...STATUSES.map((s) => ({ value: s, label: copy.bugStatus[s] }))]}
          value={status}
        />
        <span className="opc__bar-gap" />
        <span className="opc__count">{copy.bugsCount.replace("{count}", String(rows.length))}</span>
      </div>

      <div className={`opc__split${selected ? "" : " opc__split--solo"}`}>
        {rows.length === 0 ? (
          <p className="opc__empty">{copy.bugsEmpty}</p>
        ) : (
          <table className="qtbl">
            <thead>
              <tr>
                <th>{copy.colReport}</th>
                <th>{copy.colCompany}</th>
                <th>{copy.colStatus}</th>
                <th>{copy.colReceived}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  aria-selected={row.id === selectedId}
                  className={row.id === selectedId ? "sel" : undefined}
                  key={row.id}
                  onClick={() => setSelectedId(row.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedId(row.id);
                    }
                  }}
                  tabIndex={0}
                >
                  <td className="opc__strong wrap">{row.title}</td>
                  <td className="muted wrap">{row.company}</td>
                  <td>
                    <span className={`pill pill--${STATUS_TONE[row.status]}`}>{copy.bugStatus[row.status]}</span>
                  </td>
                  <td className="muted">{row.received}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {selected ? (
          <section aria-label={selected.title} className="opc__pane">
            <span className={`pill pill--${STATUS_TONE[selected.status]}`} style={{ alignSelf: "flex-start" }}>
              {copy.bugStatus[selected.status]}
            </span>
            <h2 className="opc__pane-h">{selected.title}</h2>
            <p className="opc__pane-meta">
              {selected.company} · {selected.received}
            </p>
            <p className="opc__pane-body">{selected.description}</p>
            {selected.imageUrls.length > 0 ? (
              <div>
                <h3 className="opc__label">{copy.photosTitle}</h3>
                <div className="opc__photos">
                  {selected.imageUrls.map((url, index) => (
                    <a href={url} key={url} rel="noreferrer" target="_blank">
                      {copy.photoLink.replace("{n}", String(index + 1))}
                    </a>
                  ))}
                </div>
              </div>
            ) : null}
            <p className="opc__note">{copy.updatedLine.replace("{time}", selected.updated)}</p>
            <p className="opc__note">{copy.reporterHidden}</p>
            <div className="opc__pane-foot">
              <button className="btn btn--ghost" onClick={() => setSelectedId(null)} type="button">
                {copy.close}
              </button>
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
