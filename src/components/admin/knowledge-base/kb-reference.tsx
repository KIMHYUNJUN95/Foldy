"use client";

/**
 * 지식베이스 › 참고 자료(묶음 E2 화면) — 자료 목록 · 회사 사용량 · 오른쪽 패널(상세 · 넣기). docs/product/51a §10-15.
 *
 * - 넣기 · 지우기 · 다시 읽기 · 「직접만」은 서버가 준 `canManage`, 「가리기가 잘못됐어요」는 `canReport` 로만 보인다(서버가 다시 막음).
 * - 파일 · 붙여 넣은 글은 같은 서명 올림 흐름(`createReferenceUploadUrl` → 올리기 → `finalizeReferenceUpload`), 사진은 공용 압축을 거친다.
 * - 시각은 회사 시간대, 건물 · 방 이름은 데이터라 현지화 훅으로만 그린다.
 */

import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { FileText, Image as ImageIcon, Link2, Lock, Type, X } from "lucide-react";
import {
  addReferenceLink,
  createReferenceUploadUrl,
  deleteReferenceSource,
  finalizeReferenceUpload,
  listReferenceSources,
  refreshReferenceNow,
  reportReferenceMask,
  resolveReferenceMaskReport,
  setReferenceRefreshMode,
} from "@/actions/knowledge-reference";
import { getReferenceSourceDetail, type ReferenceDetailResult } from "@/actions/knowledge-reference-detail";
import { compressImageFile } from "@/components/announcements/announcement-image-uploader";
import { Yura } from "@/components/ai/yura";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { rowActivateProps } from "@/components/admin/shared/row-activate";
import { useAdminPanelA11y } from "@/components/admin/shared/use-admin-panel-a11y";
import { useRoomPlaceLabel } from "@/components/shared/building-names";
import { adminLocaleTag } from "@/lib/admin-export-meta";
import type { KbBuilding } from "@/lib/ai/kb-types";
import type { ReferenceLimits, ReferenceUsage } from "@/lib/ai/reference-model";
import type { ReferenceFailure, ReferenceListResult, ReferenceSource } from "@/lib/ai/reference-types";
import { haptic } from "@/lib/haptics";
import type { Dictionary, Locale } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";
import { kbImportDay, kbImportTime } from "./kb-import-view";
import { KbConfirm } from "./kb-panel";
import {
  REF_NOTE_MAX,
  refCheckFile,
  refCheckLink,
  refDaysUntilDropped,
  refDisplayStatus,
  refFailingDays,
  refFileKind,
  refHost,
  refMaskParts,
  refMb,
  refMeterPercent,
  refMimeOf,
  refReason,
  refFinalizeNext,
  refTextFileName,
  refUploadBody,
  type RefDisplayStatus,
  type RefFileMime,
} from "./kb-reference-view";

type KbCopy = Dictionary["knowledgeBase"];
type RefCopy = KbCopy["ref"];
type RefErrorKey = keyof RefCopy["errors"];
type ListOk = Extract<ReferenceListResult, { ok: true }>;
type Fmt = { localeTag: string; timeZone: string | null };

/** 읽는 중인 자료가 있으면 목록을 이 간격으로 다시 받는다(진행 표시 · 끝나면 상태 바뀜). */
const POLL_MS = 4000;

export type RefMethod = "link" | "file" | "text";
type RefPanel = { kind: "source"; id: string } | { kind: "add"; method: RefMethod; url?: string; title?: string; scope?: ScopeValue };
type ScopeValue = { scope: "org" | "building" | "room"; buildingId: string; roomId: string };

function errorText(copy: RefCopy, key: RefErrorKey, limits: ReferenceLimits | null): string {
  return copy.errors[key]
    .replace("{mb}", refMb(limits?.fileMaxBytes ?? 0))
    .replace("{pages}", String(limits?.fileMaxPages ?? 0));
}

/** 서버 실패 키 → 사전 키(모르는 키는 「저장하지 못했어요」). */
const REF_ERROR_KEYS: ReadonlySet<string> = new Set<ReferenceFailure["error"]>([
  "forbidden", "consent_required", "invalid", "not_found", "failed", "busy", "duplicate", "not_uploaded", "unsupported_type", "file_too_large",
  "file_too_many_pages", "files_full", "bytes_full", "pages_full", "links_full", "invalid_url", "not_https",
]);
function failureKey(error: string): RefErrorKey {
  return REF_ERROR_KEYS.has(error) ? (error as RefErrorKey) : "failed";
}

export function KbReferenceView({
  copy,
  locale,
  timeZone,
  buildings,
  focusSourceId = null,
  onToast,
}: {
  copy: KbCopy;
  focusSourceId?: string | null;
  locale: Locale;
  timeZone: string | null;
  buildings: KbBuilding[];
  onToast: (message: string, tone?: "ok" | "error") => void;
}) {
  const ref = copy.ref;
  const [data, setData] = useState<ListOk | null>(null);
  const [load, setLoad] = useState<"loading" | "ready" | "error">("loading");
  const [panel, setPanel] = useState<RefPanel | null>(focusSourceId ? { kind: "source", id: focusSourceId } : null);
  const seq = useRef(0);
  const fmt: Fmt = { localeTag: adminLocaleTag(locale), timeZone };
  const placeLabel = useRoomPlaceLabel();

  const fetchList = useCallback((quiet: boolean) => {
    const mine = ++seq.current;
    return listReferenceSources().then(
      (res) => {
        if (mine !== seq.current) return;
        if (res.ok) {
          setData(res);
          setLoad("ready");
        } else if (!quiet) setLoad("error");
      },
      () => {
        if (mine === seq.current && !quiet) setLoad("error");
      },
    );
  }, []);

  useEffect(() => {
    void fetchList(false);
  }, [fetchList]);

  // 읽는 중일 때만 다시 묻는다 — 응답이 온 뒤에 다음 요청(느린 응답이 쌓이지 않게).
  const anyReading = Boolean(data?.sources.some((s) => s.status === "processing"));
  useEffect(() => {
    if (!anyReading) return;
    let stopped = false;
    let timer: number | undefined;
    const next = () => {
      timer = window.setTimeout(() => {
        void fetchList(true).then(() => {
          if (!stopped) next();
        });
      }, POLL_MS);
    };
    next();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [anyReading, fetchList]);

  const scopeLabel = useCallback(
    (source: Pick<ReferenceSource, "scope" | "buildingId" | "roomId">): string => {
      if (source.scope === "org") return ref.scopeOrg;
      const building = buildings.find((b) => b.id === source.buildingId);
      if (source.scope === "building") return building?.name ?? "—";
      const room = building?.rooms.find((r) => r.id === source.roomId);
      return room ? placeLabel(room.label) : (building?.name ?? "—");
    },
    [buildings, placeLabel, ref.scopeOrg],
  );

  if (load === "loading" && !data) {
    return (
      <div className="kb-skel" role="status" aria-live="polite">
        <p className="kb-skel__label">{copy.loading}</p>
        {Array.from({ length: 4 }, (_, i) => (
          <div className="kb-skel__row" key={i} aria-hidden="true">
            {Array.from({ length: 6 }, (__, j) => (
              <span className="kb-skel__bar" key={j} style={{ width: `${45 + ((i + j) % 3) * 18}%` }} />
            ))}
          </div>
        ))}
      </div>
    );
  }
  if (load === "error" || !data) {
    return (
      <div className="kb-status" data-tone="error" role="alert">
        <p className="kb-status__title">{copy.errorTitle}</p>
        <p className="kb-status__body">{ref.loadFailed}</p>
        <div className="kb-status__actions">
          <button type="button" className="gm-btn gm-btn--lg" onClick={() => {
              setLoad("loading");
              void fetchList(false);
            }}>
            {copy.retry}
          </button>
        </div>
      </div>
    );
  }

  const { sources, usage, limits, canManage, canReport } = data;
  const openAdd = (method: RefMethod) => setPanel({ kind: "add", method });
  const selected = panel?.kind === "source" ? sources.find((s) => s.id === panel.id) ?? null : null;

  return (
    <div className="kb-ref">
      <div className="kb-ref__top">
        <div className="kb-ref__intro">
          <p>{ref.intro}</p>
          {data.consentWithdrawn ? <p role="status">{canManage ? ref.consentNote : ref.consentNoteAsk}</p> : <p>{ref.introNote}</p>}
        </div>
        {canManage ? (
          <button type="button" className="gm-btn gm-btn--primary gm-btn--lg" onClick={() => openAdd("link")}>
            {ref.add}
          </button>
        ) : (
          <p className="kb-ref__locked">
            <Lock aria-hidden="true" />
            {ref.managerNote}
          </p>
        )}
      </div>

      <RefUsage copy={ref} usage={usage} limits={limits} />

      {sources.length === 0 ? (
        <RefEmpty copy={ref} canManage={canManage} onAdd={openAdd} />
      ) : (
        <div className="kb-scroll">
          <table className="kb-table kb-ref__table">
            <thead>
              <tr>
                <th scope="col">{ref.colTitle}</th>
                <th scope="col">{ref.colScope}</th>
                <th scope="col">{ref.colLang}</th>
                <th scope="col">{ref.colStatus}</th>
                <th scope="col">{ref.colRead}</th>
                <th scope="col">{ref.colRefresh}</th>
              </tr>
            </thead>
            <tbody>
              {sources.map((source) => (
                <tr
                  key={source.id}
                  className="kb-ref__row"
                  aria-selected={selected?.id === source.id}
                  onClick={() => setPanel({ kind: "source", id: source.id })}
                  {...rowActivateProps(() => setPanel({ kind: "source", id: source.id }))}
                >
                  <td>
                    <RefName source={source} copy={ref} />
                  </td>
                  <td>{scopeLabel(source)}</td>
                  <td>{langLabel(source.language, locale, ref.langOther)}</td>
                  <td>
                    <RefStatus status={refDisplayStatus(source, new Date())} copy={ref} />
                    {source.openMaskReports > 0 ? (
                      <span className="kb-ref__reports">{ref.reportsBadge.replace("{n}", String(source.openMaskReports))}</span>
                    ) : null}
                  </td>
                  <td className="kb-ref__time">{source.lastOkAt ? kbImportTime(source.lastOkAt, fmt.localeTag, fmt.timeZone) : ref.notRead}</td>
                  <td className="kb-ref__time">{source.kind === "link" ? (source.refreshMode === "daily" ? ref.refreshDaily : ref.refreshManual) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {panel?.kind === "source" && selected ? (
        <RefSourcePanel
          key={selected.id}
          source={selected}
          copy={ref}
          kbCopy={copy}
          fmt={fmt}
          limits={limits}
          canManage={canManage}
          canReport={canReport}
          scopeLabel={scopeLabel(selected)}
          onClose={() => setPanel(null)}
          onChanged={() => void fetchList(true)}
          onToast={onToast}
          onFixAddress={() =>
            setPanel({
              kind: "add",
              method: "link",
              url: selected.url ?? "",
              title: selected.title,
              scope: { scope: selected.scope, buildingId: selected.buildingId ?? "", roomId: selected.roomId ?? "" },
            })
          }
        />
      ) : null}
      {panel?.kind === "add" && canManage ? (
        <RefAddPanel
          key={`add:${panel.method}:${panel.url ?? ""}`}
          initial={panel}
          copy={ref}
          kbCopy={copy}
          buildings={buildings}
          usage={usage}
          limits={limits}
          onClose={() => setPanel(null)}
          onAdded={(id) => {
            haptic("success");
            onToast(ref.toastAdded);
            void fetchList(true);
            setPanel(id ? { kind: "source", id } : null);
          }}
        />
      ) : null}
    </div>
  );
}

function langLabel(lang: string | null, locale: Locale, other: string): string {
  if (!lang) return "—";
  if (lang === "other") return other;
  try {
    return new Intl.DisplayNames([adminLocaleTag(locale)], { type: "language" }).of(lang) ?? lang.toUpperCase();
  } catch {
    return lang.toUpperCase();
  }
}

function RefIcon({ source }: { source: Pick<ReferenceSource, "kind" | "mime"> }) {
  if (source.kind === "link") return <Link2 aria-hidden="true" />;
  const kind = refFileKind(source.mime);
  if (kind === "image") return <ImageIcon aria-hidden="true" />;
  if (kind === "text") return <Type aria-hidden="true" />;
  return <FileText aria-hidden="true" />;
}

function kindLabel(source: Pick<ReferenceSource, "kind" | "mime">, copy: RefCopy): string {
  return source.kind === "link" ? copy.kind.link : copy.kind[refFileKind(source.mime)];
}

function RefName({ source, copy }: { source: ReferenceSource; copy: RefCopy }) {
  const sub =
    source.kind === "link"
      ? refHost(source.url)
      : [kindLabel(source, copy), source.pages ? copy.pages.replace("{n}", String(source.pages)) : null].filter(Boolean).join(" · ");
  return (
    <span className="kb-ref__name">
      <span className="kb-ref__ico" data-kind={source.kind}>
        <RefIcon source={source} />
      </span>
      <span className="kb-ref__nm">
        <span className="kb-ref__t1">{source.title}</span>
        <span className="kb-ref__t2">{sub}</span>
      </span>
    </span>
  );
}

function RefStatus({ status, copy }: { status: RefDisplayStatus; copy: RefCopy }) {
  return (
    <span className="kb-ref__st" data-st={status}>
      {status === "reading" ? <span className="kb-imp__spin" aria-hidden="true" /> : null}
      {copy.status[status]}
    </span>
  );
}

function RefUsage({ copy, usage, limits }: { copy: RefCopy; usage: ReferenceUsage; limits: ReferenceLimits }) {
  const meters = [
    { key: "files", label: copy.usageFiles, used: usage.files, max: limits.maxFiles, text: copy.usageOf },
    { key: "pages", label: copy.usagePages, used: usage.pages, max: limits.maxPages, text: copy.usageOf },
    { key: "bytes", label: copy.usageStorage, used: usage.bytes, max: limits.maxBytes, text: copy.usageMb },
  ];
  return (
    <section className="kb-ref__use" aria-label={copy.usageAria}>
      {meters.map((m) => {
        const pct = refMeterPercent(m.used, m.max);
        const value =
          m.key === "bytes"
            ? m.text.replace("{n}", refMb(m.used)).replace("{max}", refMb(m.max))
            : m.text.replace("{n}", String(m.used)).replace("{max}", String(m.max));
        return (
          <div className="kb-ref__u" key={m.key}>
            <div className="kb-ref__k">
              <b>{m.label}</b>
              <span>{value}</span>
            </div>
            <div
              className="kb-ref__bar"
              role="meter"
              aria-label={m.label}
              aria-valuemin={0}
              aria-valuemax={m.max}
              aria-valuenow={Math.min(m.used, m.max)}
              aria-valuetext={value}
              data-full={pct >= 100 ? "" : undefined}
            >
              <i style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
      <div className="kb-ref__u kb-ref__u--count">
        <div className="kb-ref__k">
          <b>{copy.usageLinks}</b>
          <span>{usage.links}</span>
        </div>
      </div>
      <p className="kb-ref__plan">{copy.usageNote}</p>
    </section>
  );
}

function RefEmpty({ copy, canManage, onAdd }: { copy: RefCopy; canManage: boolean; onAdd: (method: RefMethod) => void }) {
  return (
    <div className="kb-ref__empty">
      <Yura state="idle" size={72} />
      <p className="kb-status__title">{copy.emptyTitle}</p>
      <p className="kb-ref__empty-body">{canManage ? copy.emptyBody : copy.emptyManager}</p>
      {canManage ? (
        <>
          <div className="kb-status__actions">
            <button type="button" className="gm-btn gm-btn--primary gm-btn--lg" onClick={() => onAdd("link")}>
              {copy.emptyLink}
            </button>
            <button type="button" className="gm-btn gm-btn--lg" onClick={() => onAdd("file")}>
              {copy.emptyFile}
            </button>
            <button type="button" className="gm-btn gm-btn--lg" onClick={() => onAdd("text")}>
              {copy.emptyText}
            </button>
          </div>
          <div className="kb-ref__sug">
            <p className="kb-sec__label">{copy.emptySuggestTitle}</p>
            <ul>
              {[copy.emptySuggest1, copy.emptySuggest2, copy.emptySuggest3, copy.emptySuggest4, copy.emptySuggest5].map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
            <p className="kb-sec__line">{copy.emptySuggestNote}</p>
          </div>
        </>
      ) : null}
    </div>
  );
}

// ── 자료 상세 패널 ───────────────────────────────────────────────────────────

type Detail = Extract<ReferenceDetailResult, { ok: true }>;

function RefSourcePanel({
  source,
  copy,
  kbCopy,
  fmt,
  limits,
  canManage,
  canReport,
  scopeLabel,
  onClose,
  onChanged,
  onToast,
  onFixAddress,
}: {
  source: ReferenceSource;
  copy: RefCopy;
  kbCopy: KbCopy;
  fmt: Fmt;
  limits: ReferenceLimits;
  canManage: boolean;
  canReport: boolean;
  scopeLabel: string;
  onClose: () => void;
  onChanged: () => void;
  onToast: (message: string, tone?: "ok" | "error") => void;
  onFixAddress: () => void;
}) {
  const [confirm, setConfirm] = useState<"delete" | "fix" | null>(null);
  const panelRef = useAdminPanelA11y<HTMLElement>(onClose, { disabled: confirm !== null });
  const [detail, setDetail] = useState<Detail | "loading" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<"refresh" | "mode" | "delete" | null>(null);
  const [reportFor, setReportFor] = useState<{ chunkId: string | null; page: number | null } | null>(null);
  const [fixing, setFixing] = useState<string | null>(null);

  // 읽은 기록은 상태가 바뀔 때(읽기 끝남 등) 다시 받는다.
  const stamp = `${source.status}|${source.lastTriedAt ?? ""}|${source.openMaskReports}|${attempt}`;
  useEffect(() => {
    let alive = true;
    getReferenceSourceDetail(source.id)
      .then((res) => {
        if (alive) setDetail(res.ok ? res : "error");
      })
      .catch(() => {
        if (alive) setDetail("error");
      });
    return () => {
      alive = false;
    };
  }, [source.id, stamp]);

  const fail = (error: string) => onToast(errorText(copy, failureKey(error), limits), "error");
  const now = new Date();
  const status = refDisplayStatus(source, now);
  const reason = refReason(source.lastErrorKey);
  const failingDays = refFailingDays(source.failSince, now);
  const daysLeft = refDaysUntilDropped(source.failSince, now);

  const refresh = async () => {
    setBusy("refresh");
    const res = await refreshReferenceNow(source.id).catch(() => null);
    setBusy(null);
    if (!res?.ok) return fail(res?.error ?? "failed");
    onToast(copy.toastRefreshStarted);
    onChanged();
  };
  const toggleManual = async () => {
    setBusy("mode");
    const res = await setReferenceRefreshMode(source.id, source.refreshMode === "manual" ? "daily" : "manual").catch(() => null);
    setBusy(null);
    if (!res?.ok) return fail(res?.error ?? "failed");
    haptic("success");
    onChanged();
  };
  const remove = async (thenFix: boolean) => {
    setBusy("delete");
    const res = await deleteReferenceSource(source.id).catch(() => null);
    setBusy(null);
    setConfirm(null);
    if (!res?.ok) return fail(res?.error ?? "failed");
    haptic("success");
    onChanged();
    if (thenFix) onFixAddress();
    else {
      onToast(copy.toastDeleted);
      onClose();
    }
  };

  const isFailing = status === "failed" || status === "dropped";
  const masked = typeof detail === "object" ? detail.masked : [];
  const reports = typeof detail === "object" ? detail.reports : [];

  return (
    <aside className="panel kb-panel" ref={panelRef} tabIndex={-1} aria-label={`${copy.panelKicker} · ${source.title}`}>
      <div className="panel__h">
        <div className="panel__top">
          <span className="panel__kicker">{copy.panelKicker}</span>
          <button type="button" className="panel__x" aria-label={kbCopy.panelClose} onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </div>
        <h2 className="kb-panel__title">{source.title}</h2>
      </div>
      <div className="panel__body">
        <div className="kb-sec">
          <p className="kb-sec__label">{copy.secStatus}</p>
          <p className="kb-ref__state">
            <RefStatus status={status} copy={copy} />
            {status === "failed" && source.lastOkAt && failingDays ? (
              <span>{copy.failedDays.replace("{n}", String(failingDays))}</span>
            ) : null}
          </p>
          {status === "reading" ? <p className="kb-sec__info">{copy.readingBody}</p> : null}
          {status === "read" ? <p className="kb-sec__line">{copy.readBody}</p> : null}
          {status === "changed" ? (
            <p className="kb-sec__info">{copy.changedBody.replace("{time}", kbImportTime(source.contentChangedAt, fmt.localeTag, fmt.timeZone))}</p>
          ) : null}
          {status === "failed" ? (
            <p className="kb-sec__info">
              {source.lastOkAt ? copy.failedKept.replace("{n}", String(daysLeft ?? 0)) : copy.failedNever}
            </p>
          ) : null}
          {status === "dropped" ? <p className="kb-sec__info">{copy.droppedBody}</p> : null}
          {isFailing && reason && reason !== "login" ? (
            <p className="kb-sec__line" data-tone="error">
              {copy.reasons[reason]}
            </p>
          ) : null}
          {isFailing && reason === "login" ? (
            <p className="kb-sec__line" data-tone="error">
              {copy.loginHint}
            </p>
          ) : null}
        </div>

        {canManage ? (
          <div className="kb-sec">
            <div className="kb-ref__acts">
              <button
                type="button"
                className="gm-btn"
                disabled={busy !== null || status === "reading"}
                aria-busy={busy === "refresh"}
                onClick={() => void refresh()}
              >
                {busy === "refresh" ? <span className="kb-imp__spin" aria-hidden="true" /> : null}
                {busy === "refresh" ? copy.refreshing : copy.refreshNow}
              </button>
            </div>
            {source.kind === "link" ? (
              <div className="kb-ref__switch">
                <span>
                  <b>{copy.manualOnly}</b>
                  <span className="kb-sec__line">{copy.manualOnlyHint}</span>
                </span>
                <button
                  type="button"
                  role="switch"
                  className={`switch${source.refreshMode === "manual" ? " on" : ""}`}
                  aria-checked={source.refreshMode === "manual"}
                  aria-label={copy.manualOnly}
                  disabled={busy !== null}
                  onClick={() => void toggleManual()}
                >
                  <span className="switch__k" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <p className="kb-sec__line">{copy.fileNoRefresh}</p>
            )}
          </div>
        ) : null}

        <div className="kb-sec">
          <p className="kb-sec__label">{copy.secDetails}</p>
          <dl className="kb-ref__dl">
            <dt>{copy.infoKind}</dt>
            <dd>{kindLabel(source, copy)}</dd>
            <dt>{copy.infoScope}</dt>
            <dd>{scopeLabel}</dd>
            {source.url ? (
              <>
                <dt>{copy.infoAddress}</dt>
                <dd>
                  <a href={source.url} target="_blank" rel="noopener noreferrer" className="kb-ref__url">
                    {source.url}
                  </a>
                </dd>
              </>
            ) : null}
            {source.kind === "file" && (source.pages || source.bytes) ? (
              <>
                <dt>{copy.infoSize}</dt>
                <dd>
                  {[source.pages ? copy.pages.replace("{n}", String(source.pages)) : null, source.bytes ? copy.sizeMb.replace("{n}", refMb(source.bytes)) : null]
                    .filter(Boolean)
                    .join(" · ")}
                </dd>
              </>
            ) : null}
            <dt>{copy.infoAdded}</dt>
            <dd>{kbImportDay(source.createdAt, fmt.localeTag, fmt.timeZone)}</dd>
            <dt>{copy.infoRead}</dt>
            <dd>{source.lastOkAt ? kbImportTime(source.lastOkAt, fmt.localeTag, fmt.timeZone) : copy.notRead}</dd>
            {source.lastTriedAt && source.lastTriedAt !== source.lastOkAt ? (
              <>
                <dt>{copy.infoTried}</dt>
                <dd>{kbImportTime(source.lastTriedAt, fmt.localeTag, fmt.timeZone)}</dd>
              </>
            ) : null}
          </dl>
        </div>

        {detail === "loading" ? (
          <div className="kb-skel" role="status" aria-live="polite">
            <p className="kb-skel__label">{kbCopy.loading}</p>
          </div>
        ) : detail === "error" ? (
          <div className="kb-sec" role="alert">
            <p className="kb-sec__line" data-tone="error">
              {copy.loadFailed}
            </p>
            <div>
              <button
                type="button"
                className="gm-btn"
                onClick={() => {
                  setDetail("loading");
                  setAttempt((n) => n + 1);
                }}
              >
                {kbCopy.retry}
              </button>
            </div>
          </div>
        ) : (
          <>
            {reports.length > 0 ? (
              <div className="kb-sec">
                <p className="kb-sec__label">
                  {copy.secReports} · {reports.length}
                </p>
                <ul className="kb-ref__list">
                  {reports.map((report) => {
                    const chunk = report.chunkId ? masked.find((c) => c.id === report.chunkId) : undefined;
                    return (
                      <li key={report.id}>
                        <span className="kb-ref__meta">
                          {[report.page ? copy.pageN.replace("{n}", String(report.page)) : null, kbImportTime(report.createdAt, fmt.localeTag, fmt.timeZone)]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                        <span className="kb-ref__note">{report.note || copy.reportNoNote}</span>
                        {canManage ? (
                          fixing === report.id && chunk ? (
                            <RefFixForm
                              copy={copy}
                              kbCopy={kbCopy}
                              initial={chunk.body}
                              onCancel={() => setFixing(null)}
                              onSave={async (body) => {
                                const res = await resolveReferenceMaskReport({ reportId: report.id, status: "fixed", chunkBody: body }).catch(() => null);
                                if (!res?.ok) return fail(res?.error ?? "failed");
                                haptic("success");
                                setFixing(null);
                                onToast(copy.toastResolved);
                                onChanged();
                              }}
                            />
                          ) : (
                            <span className="kb-ref__row-acts">
                              {chunk ? (
                                <button type="button" className="kb-code__btn" onClick={() => setFixing(report.id)}>
                                  {copy.resolveEdit}
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="kb-code__btn"
                                onClick={async () => {
                                  const res = await resolveReferenceMaskReport({ reportId: report.id, status: "dismissed" }).catch(() => null);
                                  if (!res?.ok) return fail(res?.error ?? "failed");
                                  onToast(copy.toastResolved);
                                  onChanged();
                                }}
                              >
                                {copy.resolveDismiss}
                              </button>
                            </span>
                          )
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}

            <div className="kb-sec">
              <p className="kb-sec__label">{copy.secMasked}</p>
              <p className="kb-sec__line">{copy.maskedNote}</p>
              {masked.length === 0 ? (
                <p className="kb-sec__line">{copy.maskedEmpty}</p>
              ) : (
                <ul className="kb-ref__list">
                  {masked.map((chunk) => (
                    <li key={chunk.id}>
                      {chunk.page ? <span className="kb-ref__meta">{copy.pageN.replace("{n}", String(chunk.page))}</span> : null}
                      <p className="kb-ref__q">
                        {refMaskParts(chunk.body).map((part, i) =>
                          part.kind === "mask" ? (
                            <span key={i} className="kb-ref__mask" role="img" aria-label={copy.maskedLabel}>
                              ••••
                            </span>
                          ) : (
                            <span key={i}>{part.text}</span>
                          ),
                        )}
                      </p>
                      {canReport ? (
                        reportFor?.chunkId === chunk.id ? (
                          <RefReportForm
                            copy={copy}
                            kbCopy={kbCopy}
                            onCancel={() => setReportFor(null)}
                            onSend={async (note) => {
                              const res = await reportReferenceMask({ sourceId: source.id, chunkId: chunk.id, page: chunk.page, note }).catch(() => null);
                              if (!res?.ok) return fail(res?.error ?? "failed");
                              haptic("success");
                              setReportFor(null);
                              onToast(copy.toastReported);
                              onChanged();
                            }}
                          />
                        ) : (
                          <button type="button" className="kb-code__btn kb-imp__open" onClick={() => setReportFor({ chunkId: chunk.id, page: chunk.page })}>
                            {copy.report}
                          </button>
                        )
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="kb-sec">
              <p className="kb-sec__label">{copy.secHistory}</p>
              {detail.history.length === 0 ? (
                <p className="kb-sec__line">{copy.historyEmpty}</p>
              ) : (
                <ul className="kb-ref__list">
                  {detail.history.map((h) => {
                    const why = refReason(h.reasonKey);
                    return (
                      <li key={h.id}>
                        <span className="kb-ref__hist">
                          <span data-tone={h.outcome === "failed" ? "error" : undefined}>{copy.historyOutcome[h.outcome]}</span>
                          <span className="kb-ref__meta">
                            {[kbImportTime(h.at, fmt.localeTag, fmt.timeZone), h.trigger ? copy.historyTrigger[h.trigger] : null].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                        {why && h.outcome !== "skipped" ? <span className="kb-sec__line">{copy.reasons[why]}</span> : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </>
        )}
      </div>
      {canManage ? (
        <div className="panel__foot">
          <button type="button" className="gm-btn kb-danger kb-foot__left" disabled={busy !== null} onClick={() => setConfirm("delete")}>
            {copy.delete}
          </button>
          {source.kind === "link" && isFailing ? (
            <button type="button" className="gm-btn" disabled={busy !== null} onClick={() => setConfirm("fix")}>
              {copy.fixAddress}
            </button>
          ) : null}
        </div>
      ) : null}
      {confirm ? (
        <KbConfirm
          title={confirm === "delete" ? copy.deleteTitle.replace("{name}", source.title) : copy.fixTitle}
          body={confirm === "delete" ? copy.deleteBody : copy.fixBody}
          onClose={() => setConfirm(null)}
          actions={[
            { label: kbCopy.cancel, onClick: () => setConfirm(null) },
            {
              label: confirm === "delete" ? copy.deleteConfirm : copy.fixConfirm,
              danger: true,
              disabled: busy !== null,
              onClick: () => void remove(confirm === "fix"),
            },
          ]}
        />
      ) : null}
    </aside>
  );
}

function RefReportForm({
  copy,
  kbCopy,
  onCancel,
  onSend,
}: {
  copy: RefCopy;
  kbCopy: KbCopy;
  onCancel: () => void;
  onSend: (note: string) => Promise<void>;
}) {
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const tooLong = note.length > REF_NOTE_MAX;
  return (
    <div className="kb-ref__form">
      <label className="kb-sec__label" htmlFor="kb-ref-report">
        {copy.reportNote}
      </label>
      <textarea
        id="kb-ref-report"
        className="kb-text"
        rows={3}
        value={note}
        aria-describedby="kb-ref-report-hint"
        onChange={(e) => setNote(e.target.value)}
      />
      <p id="kb-ref-report-hint" className="kb-sec__line" data-tone={tooLong ? "error" : undefined}>
        {tooLong ? copy.errors.note_too_long : copy.reportHint}
      </p>
      <div className="kb-ref__row-acts">
        <button type="button" className="gm-btn" onClick={onCancel}>
          {kbCopy.cancel}
        </button>
        <button
          type="button"
          className="gm-btn gm-btn--primary"
          disabled={sending || tooLong}
          onClick={async () => {
            setSending(true);
            await onSend(note.trim());
            setSending(false);
          }}
        >
          {copy.reportSend}
        </button>
      </div>
    </div>
  );
}

function RefFixForm({
  copy,
  kbCopy,
  initial,
  onCancel,
  onSave,
}: {
  copy: RefCopy;
  kbCopy: KbCopy;
  initial: string;
  onCancel: () => void;
  onSave: (body: string) => Promise<void>;
}) {
  const [body, setBody] = useState(initial);
  const [saving, setSaving] = useState(false);
  return (
    <div className="kb-ref__form">
      <label className="kb-sec__label" htmlFor="kb-ref-fix">
        {copy.resolveBody}
      </label>
      <textarea id="kb-ref-fix" className="kb-text" rows={6} value={body} aria-describedby="kb-ref-fix-hint" onChange={(e) => setBody(e.target.value)} />
      <p id="kb-ref-fix-hint" className="kb-sec__line">
        {copy.resolveBodyHint}
      </p>
      <div className="kb-ref__row-acts">
        <button type="button" className="gm-btn" onClick={onCancel}>
          {kbCopy.cancel}
        </button>
        <button
          type="button"
          className="gm-btn gm-btn--primary"
          disabled={saving || !body.trim()}
          onClick={async () => {
            setSaving(true);
            await onSave(body.trim());
            setSaving(false);
          }}
        >
          {copy.resolveSave}
        </button>
      </div>
    </div>
  );
}

// ── 넣기 패널 ────────────────────────────────────────────────────────────────

function RefAddPanel({
  initial,
  copy,
  kbCopy,
  buildings,
  usage,
  limits,
  onClose,
  onAdded,
}: {
  initial: Extract<RefPanel, { kind: "add" }>;
  copy: RefCopy;
  kbCopy: KbCopy;
  buildings: KbBuilding[];
  usage: ReferenceUsage;
  limits: ReferenceLimits;
  onClose: () => void;
  onAdded: (sourceId: string | null) => void;
}) {
  const panelRef = useAdminPanelA11y<HTMLElement>(onClose);
  const placeLabel = useRoomPlaceLabel();
  const [method, setMethod] = useState<RefMethod>(initial.method);
  const [url, setUrl] = useState(initial.url ?? "");
  const [title, setTitle] = useState(initial.title ?? "");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [scope, setScope] = useState<ScopeValue>(initial.scope ?? { scope: "org", buildingId: "", roomId: "" });
  const [refreshMode, setRefreshMode] = useState<"daily" | "manual">("daily");
  const [error, setError] = useState<RefErrorKey | null>(null);
  const [step, setStep] = useState<"idle" | "uploading" | "saving">("idle");
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const building = buildings.find((b) => b.id === scope.buildingId);
  const scopes: ScopeValue["scope"][] = buildings.length > 0 ? ["org", "building", "room"] : ["org"];

  const pickFile = (next: File | null) => {
    setError(null);
    if (!next) return setFile(null);
    const problem = refCheckFile({ mime: refMimeOf(next), bytes: next.size, usage, limits });
    if (problem) {
      setFile(null);
      return setError(problem);
    }
    setFile(next);
  };

  const scopeProblem = (): RefErrorKey | null => {
    if (scope.scope === "building" && !scope.buildingId) return "building_required";
    if (scope.scope === "room" && !scope.roomId) return "room_required";
    return null;
  };
  const scopeInput = () => ({
    scope: scope.scope,
    buildingId: scope.scope === "org" ? undefined : scope.buildingId || undefined,
    roomId: scope.scope === "room" ? scope.roomId || undefined : undefined,
  });

  /** 파일 · 붙여 넣은 글 — 서버가 자료 줄을 먼저 만들고 준 서명 주소로 올린 뒤 마무리(읽기 시작). */
  const uploadFile = async (raw: File, mime: RefFileMime): Promise<string | null> => {
    // 사진은 다른 업로드처럼 클라이언트에서 줄여 올린다(형식은 그대로 JPEG · PNG).
    const packed = mime === "image/jpeg" || mime === "image/png" ? await compressImageFile(raw).catch(() => raw) : raw;
    const body = refUploadBody(packed, mime, raw.name);
    const recheck = refCheckFile({ mime, bytes: body.size, usage, limits });
    if (recheck) {
      setError(recheck);
      return null;
    }
    const ticket = await createReferenceUploadUrl({
      title: title.trim() || undefined,
      fileName: raw.name,
      mime,
      bytes: body.size,
      ...scopeInput(),
    }).catch(() => null);
    if (!ticket?.ok) {
      setError(failureKey(ticket?.error ?? "failed"));
      return null;
    }
    setStep("uploading");
    const { error: upError } = await getSupabaseBrowserClient()
      .storage.from(ticket.bucket)
      .uploadToSignedUrl(ticket.path, ticket.token, body, { contentType: mime });
    if (upError) {
      // 자료 줄은 processing 으로 남는다 — 지워서 한도를 돌려준다.
      await deleteReferenceSource(ticket.sourceId).catch(() => null);
      setError("upload_failed");
      return null;
    }
    setStep("saving");
    for (let attempt = 0; ; attempt += 1) {
      const done = await finalizeReferenceUpload(ticket.sourceId).catch(() => null);
      const next = refFinalizeNext(done, attempt);
      if (next === "done" || next === "keep") return ticket.sourceId;
      if (next === "retry") continue;
      // 서버가 이미 지운 거절이면 not_found 로 조용히 끝난다.
      await deleteReferenceSource(ticket.sourceId).catch(() => null);
      setError(failureKey(done && !done.ok ? done.error : "failed"));
      return null;
    }
  };

  const submit = async () => {
    setError(null);
    const scopeErr = scopeProblem();
    if (method === "link") {
      const problem = refCheckLink(url, usage, limits);
      if (problem) return setError(problem);
      if (scopeErr) return setError(scopeErr);
      setStep("saving");
      const res = await addReferenceLink({ title: title.trim() || undefined, url: url.trim(), refreshMode, ...scopeInput() }).catch(() => null);
      setStep("idle");
      if (!res?.ok) return setError(failureKey(res?.error ?? "failed"));
      return onAdded(res.sourceId);
    }
    let upload: File;
    let mime: RefFileMime;
    if (method === "file") {
      if (!file) return setError("file_required");
      const fileMime = refMimeOf(file);
      if (!fileMime) return setError("unsupported_type");
      upload = file;
      mime = fileMime;
    } else {
      if (!text.trim()) return setError("text_required");
      upload = new File([text], refTextFileName(title, copy.textDefaultName), { type: "text/plain" });
      mime = "text/plain";
    }
    if (scopeErr) return setError(scopeErr);
    setStep("saving");
    const id = await uploadFile(upload, mime);
    setStep("idle");
    if (id) onAdded(id);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    pickFile(event.dataTransfer.files?.[0] ?? null);
  };

  const sending = step !== "idle";
  const methods: { key: RefMethod; label: string; icon: ReactNode }[] = [
    { key: "link", label: copy.methodLink, icon: <Link2 aria-hidden="true" /> },
    { key: "file", label: copy.methodFile, icon: <FileText aria-hidden="true" /> },
    { key: "text", label: copy.methodText, icon: <Type aria-hidden="true" /> },
  ];

  return (
    <aside className="panel kb-panel" ref={panelRef} tabIndex={-1} aria-label={copy.addTitle}>
      <div className="panel__h">
        <div className="panel__top">
          <span className="panel__kicker">{copy.panelKicker}</span>
          <button type="button" className="panel__x" aria-label={kbCopy.panelClose} onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </div>
        <h2 className="kb-panel__title">{copy.addTitle}</h2>
      </div>
      <div className="panel__body">
        <div className="kb-ref__way" role="group" aria-label={copy.methodAria}>
          {methods.map((m) => (
            <button
              key={m.key}
              type="button"
              aria-pressed={method === m.key}
              disabled={sending}
              onClick={() => {
                setMethod(m.key);
                setError(null);
              }}
            >
              {m.icon}
              {m.label}
            </button>
          ))}
        </div>

        {method === "link" ? (
          <div className="kb-sec">
            <label className="kb-sec__label" htmlFor="kb-ref-url">
              {copy.fieldUrl}
            </label>
            <input
              id="kb-ref-url"
              className="kb-ref__input"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://"
              value={url}
              disabled={sending}
              aria-describedby="kb-ref-url-note"
              onChange={(e) => setUrl(e.target.value)}
            />
            <p id="kb-ref-url-note" className="kb-sec__line">
              {copy.urlNote}
            </p>
          </div>
        ) : method === "file" ? (
          <div className="kb-sec">
            <p className="kb-sec__label">{copy.fieldFile}</p>
            <div
              className="kb-ref__drop"
              data-drag={dragging ? "" : undefined}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            >
              {file ? <span className="kb-ref__file">{file.name}</span> : null}
              <button type="button" className="gm-btn" disabled={sending} onClick={() => fileInput.current?.click()}>
                {file ? copy.changeFile : copy.chooseFile}
              </button>
              {!file ? <span className="kb-sec__line">{copy.dropHint}</span> : null}
              <input
                ref={fileInput}
                type="file"
                hidden
                aria-hidden="true"
                tabIndex={-1}
                accept=".pdf,.docx,.txt,.jpg,.jpeg,.png,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,image/jpeg,image/png"
                onChange={(e) => {
                  pickFile(e.target.files?.[0] ?? null);
                  e.target.value = "";
                }}
              />
            </div>
            <p className="kb-sec__line">
              {copy.fileNote.replace("{pages}", String(limits.fileMaxPages)).replace("{mb}", refMb(limits.fileMaxBytes))}
            </p>
          </div>
        ) : (
          <div className="kb-sec">
            <label className="kb-sec__label" htmlFor="kb-ref-text">
              {copy.fieldText}
            </label>
            <textarea
              id="kb-ref-text"
              className="kb-text"
              rows={8}
              placeholder={copy.textPlaceholder}
              value={text}
              disabled={sending}
              aria-describedby="kb-ref-text-note"
              onChange={(e) => setText(e.target.value)}
            />
            <p id="kb-ref-text-note" className="kb-sec__line">
              {copy.textNote}
            </p>
          </div>
        )}

        <div className="kb-sec">
          <label className="kb-sec__label" htmlFor="kb-ref-title">
            {copy.fieldTitle}
          </label>
          <input
            id="kb-ref-title"
            className="kb-ref__input"
            type="text"
            maxLength={120}
            placeholder={copy.titlePlaceholder}
            value={title}
            disabled={sending}
            aria-describedby="kb-ref-title-hint"
            onChange={(e) => setTitle(e.target.value)}
          />
          <p id="kb-ref-title-hint" className="kb-sec__line">
            {copy.titleHint}
          </p>
        </div>

        <fieldset className="kb-sec kb-ref__fs">
          <legend className="kb-sec__label">{copy.fieldScope}</legend>
          <div className="kb-radio">
            {scopes.map((s) => (
              <label key={s}>
                <input
                  type="radio"
                  name="kb-ref-scope"
                  checked={scope.scope === s}
                  disabled={sending}
                  onChange={() => setScope((prev) => ({ ...prev, scope: s, roomId: s === "room" ? prev.roomId : "" }))}
                />
                {s === "org" ? copy.scopeOrg : s === "building" ? copy.scopeBuilding : copy.scopeRoom}
              </label>
            ))}
          </div>
          {scope.scope !== "org" ? (
            <AdmDropdown
              size="sm"
              ariaLabel={copy.pickBuilding}
              placeholder={copy.pickBuilding}
              value={scope.buildingId}
              onChange={(id) => setScope((prev) => ({ ...prev, buildingId: id, roomId: "" }))}
              options={buildings.map((b) => ({ value: b.id, label: b.name }))}
            />
          ) : null}
          {scope.scope === "room" && building ? (
            <AdmDropdown
              size="sm"
              ariaLabel={copy.pickRoom}
              placeholder={copy.pickRoom}
              value={scope.roomId}
              onChange={(id) => setScope((prev) => ({ ...prev, roomId: id }))}
              options={building.rooms.map((r) => ({ value: r.id, label: placeLabel(r.label) }))}
            />
          ) : null}
        </fieldset>

        {method === "link" ? (
          <fieldset className="kb-sec kb-ref__fs">
            <legend className="kb-sec__label">{copy.fieldRefresh}</legend>
            <div className="kb-radio">
              <label>
                <input type="radio" name="kb-ref-refresh" checked={refreshMode === "daily"} disabled={sending} onChange={() => setRefreshMode("daily")} />
                {copy.refreshDailyLong}
              </label>
              <label>
                <input type="radio" name="kb-ref-refresh" checked={refreshMode === "manual"} disabled={sending} onChange={() => setRefreshMode("manual")} />
                {copy.refreshManualLong}
              </label>
            </div>
          </fieldset>
        ) : null}

        {error ? (
          <p className="kb-sec__line" data-tone="error" role="alert">
            {errorText(copy, error, limits)}
          </p>
        ) : null}
      </div>
      <div className="panel__foot">
        <button type="button" className="gm-btn" disabled={sending} onClick={onClose}>
          {kbCopy.cancel}
        </button>
        <button type="button" className="gm-btn gm-btn--primary" disabled={sending} aria-busy={sending} onClick={() => void submit()}>
          {sending ? <span className="kb-imp__spin" aria-hidden="true" /> : null}
          {step === "uploading" ? copy.uploading : step === "saving" ? copy.submitting : copy.submit}
        </button>
      </div>
    </aside>
  );
}
