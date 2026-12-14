"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { createOpsOrganization, deleteOpsOrganization, renameOpsOrganization } from "@/app/ops/console-actions";
import { opsErrorText, useOpsToast } from "@/components/ops/ops-console-parts";
import type { OpsConsoleCopy } from "@/components/ops/ops-shell";
import { ConfirmDialog, ResultToast } from "@/components/service-pause/ops-service-pause-console";
import type { OpsLocale } from "@/lib/ops-console";

export type OpsCompanyRow = {
  id: string;
  name: string;
  status: string;
  statusLabel: string;
  statusTone: "done" | "warn" | "muted";
  joined: string;
  memberCount: number;
  /** 모든 멤버십(초대 · 비활성 포함) — 지우기 조건. */
  membershipCount: number | null;
  timeZone: string;
  currency: string;
};

type Pane = { kind: "none" } | { kind: "create" } | { kind: "org"; id: string };

export function OpsCompaniesConsole({ copy, locale, rows }: { copy: OpsConsoleCopy; locale: OpsLocale; rows: OpsCompanyRow[] }) {
  const router = useRouter();
  const [pane, setPane] = useState<Pane>({ kind: "none" });
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { toast, show, dismiss } = useOpsToast();

  const selected = pane.kind === "org" ? (rows.find((r) => r.id === pane.id) ?? null) : null;

  const open = (next: Pane) => {
    setError(null);
    setConfirmDelete(false);
    setPane(next);
  };

  const run = (task: () => Promise<{ ok: boolean; error?: Parameters<typeof opsErrorText>[1] }>, done: () => void) => {
    setError(null);
    startTransition(async () => {
      const result = await task();
      if (result.ok) {
        done();
        router.refresh();
      } else if (result.error) {
        setError(opsErrorText(copy, result.error));
        if (result.error === "not_found") router.refresh();
      }
    });
  };

  return (
    <div className="opc" lang={locale}>
      <div className="opc__bar">
        <span className="opc__count">{copy.companiesCount.replace("{count}", String(rows.length))}</span>
        <span className="opc__bar-gap" />
        <button className="btn btn--pri" onClick={() => open({ kind: "create" })} type="button">
          <Plus aria-hidden="true" className="ic" />
          {copy.newCompany}
        </button>
      </div>

      <div className={`opc__split${pane.kind === "none" ? " opc__split--solo" : ""}`}>
        {rows.length === 0 ? (
          <p className="opc__empty">{copy.companiesEmpty}</p>
        ) : (
          <table className="qtbl">
            <thead>
              <tr>
                <th>{copy.colCompany}</th>
                <th>{copy.colJoined}</th>
                <th className="num">{copy.colMembers}</th>
                <th>{copy.colStatus}</th>
                <th>{copy.colTimeZone}</th>
                <th>{copy.colCurrency}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  aria-selected={selected?.id === row.id}
                  className={selected?.id === row.id ? "sel" : undefined}
                  key={row.id}
                  onClick={() => open({ kind: "org", id: row.id })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      open({ kind: "org", id: row.id });
                    }
                  }}
                  tabIndex={0}
                >
                  <td className="opc__strong wrap">{row.name}</td>
                  <td className="muted">{row.joined}</td>
                  <td className="num">{row.memberCount}</td>
                  <td>
                    <span className={`pill pill--${row.statusTone}`}>{row.statusLabel}</span>
                  </td>
                  <td className="muted">{row.timeZone}</td>
                  <td className="muted">{row.currency}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {pane.kind === "create" ? (
          <CreatePane copy={copy} error={error} onCancel={() => open({ kind: "none" })} onSubmit={(input) => run(() => createOpsOrganization(input), () => { show(copy.createdToast); open({ kind: "none" }); })} pending={pending} />
        ) : null}

        {selected ? (
          <OrgPane
            copy={copy}
            error={error}
            key={selected.id}
            onClose={() => open({ kind: "none" })}
            onDelete={() => setConfirmDelete(true)}
            onRename={(name) => run(() => renameOpsOrganization(selected.id, name), () => show(copy.renamedToast))}
            pending={pending}
            row={selected}
          />
        ) : null}
      </div>

      {confirmDelete && selected ? (
        <ConfirmDialog
          actionLabel={copy.deleteAction}
          body={copy.deleteBody}
          cancelLabel={copy.cancel}
          isWide
          lang={locale}
          notice={error}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() =>
            run(
              () => deleteOpsOrganization(selected.id),
              () => {
                show(copy.deletedToast);
                open({ kind: "none" });
              },
            )
          }
          pending={pending}
          title={copy.deleteTitle.replace("{name}", selected.name)}
          tone="danger"
        />
      ) : null}

      {toast ? <ResultToast key={toast.id} onDismiss={dismiss} text={toast.text} /> : null}
    </div>
  );
}

function CreatePane({
  copy,
  error,
  pending,
  onSubmit,
  onCancel,
}: {
  copy: OpsConsoleCopy;
  error: string | null;
  pending: boolean;
  onSubmit: (input: { name: string; slug?: string; addOwner: boolean }) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [addOwner, setAddOwner] = useState(false);
  return (
    <form
      className="opc__pane"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ name, slug: slug.trim() || undefined, addOwner });
      }}
    >
      <h2 className="opc__pane-h">{copy.createTitle}</h2>
      <label className="opc__lang">
        <span className="opc__label">{copy.nameLabel}</span>
        <input className="opc__input" maxLength={120} onChange={(e) => setName(e.target.value)} required value={name} />
      </label>
      <label className="opc__lang">
        <span className="opc__label">{copy.slugLabel}</span>
        <input className="opc__input" maxLength={60} onChange={(e) => setSlug(e.target.value)} pattern="[a-z0-9-]*" value={slug} />
        <span className="opc__hint">{copy.slugHint}</span>
      </label>
      <label className="opc__check">
        <input checked={addOwner} onChange={(e) => setAddOwner(e.target.checked)} type="checkbox" />
        {copy.addOwnerLabel}
      </label>
      {error ? <p className="opc__err" role="alert">{error}</p> : null}
      <div className="opc__pane-foot">
        <button className="btn btn--ghost" disabled={pending} onClick={onCancel} type="button">
          {copy.cancel}
        </button>
        <button className="btn btn--pri" disabled={pending || name.trim() === ""} type="submit">
          {copy.createSubmit}
        </button>
      </div>
    </form>
  );
}

function OrgPane({
  copy,
  row,
  error,
  pending,
  onRename,
  onDelete,
  onClose,
}: {
  copy: OpsConsoleCopy;
  row: OpsCompanyRow;
  error: string | null;
  pending: boolean;
  onRename: (name: string) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(row.name);
  const canDelete = row.membershipCount === 0;
  return (
    <section aria-label={row.name} className="opc__pane">
      <h2 className="opc__pane-h">{row.name}</h2>
      <p className="opc__pane-meta">
        {copy.membersLine.replace("{count}", String(row.memberCount))} · {row.joined}
      </p>
      <form
        className="opc__lang"
        onSubmit={(e) => {
          e.preventDefault();
          onRename(name);
        }}
      >
        <span className="opc__label">{copy.renameTitle}</span>
        <input aria-label={copy.renameTitle} className="opc__input" maxLength={120} onChange={(e) => setName(e.target.value)} value={name} />
        <div className="opc__pane-foot">
          <button className="btn btn--pri" disabled={pending || name.trim() === "" || name.trim() === row.name} type="submit">
            {copy.renameSubmit}
          </button>
        </div>
      </form>
      {error ? <p className="opc__err" role="alert">{error}</p> : null}
      <div className="opc__sec">
        {canDelete ? null : (
          <p className="opc__note">
            {row.membershipCount === null ? copy.errOrgNotEmpty : copy.deleteBlocked.replace("{count}", String(row.membershipCount))}
          </p>
        )}
        <div className="opc__pane-foot">
          <button className="btn btn--ghost" onClick={onClose} type="button">
            {copy.close}
          </button>
          <button className="btn btn--danger-ghost" disabled={pending || !canDelete} onClick={onDelete} type="button">
            {copy.deleteAction}
          </button>
        </div>
      </div>
    </section>
  );
}
