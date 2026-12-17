"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import {
  getKnowledgeImportJob,
  getKnowledgeImportStatus,
  listKnowledgeImportJobs,
  runBeds24ImportNow,
} from "@/actions/knowledge-import";
import { rowActivateProps } from "@/components/admin/shared/row-activate";
import { useAdminPanelA11y } from "@/components/admin/shared/use-admin-panel-a11y";
import { adminLocaleTag } from "@/lib/admin-export-meta";
import type { KbImportJob, KbImportJobItem, KbImportStatus } from "@/lib/ai/kb-types";
import { haptic } from "@/lib/haptics";
import type { Dictionary, Locale } from "@/lib/i18n";
import {
  KB_IMPORT_POLL_MS,
  groupJobItems,
  kbImportButton,
  kbImportTime,
  kbJobErrorKey,
  kbJobStartLabel,
  kbJobTone,
  kbRunErrorToast,
  kbRunSucceeded,
  kbWatchStep,
  knownKey,
  type KbRunToast,
} from "./kb-import-view";

type KbCopy = Dictionary["knowledgeBase"];

type Fmt = { localeTag: string; timeZone: string | null };

/** 「지금 가져오기」 알림 — 화면(콘솔)이 토스트 · 다시 받기를 한다. `finished` = 실행이 끝남(표 · 후보를 다시 받음). */
export type KbImportNotice = { message: string; created: number; tone: "ok" | "error"; finished: boolean };

type ImportFetch = Awaited<ReturnType<typeof fetchImport>>;

function fetchImport() {
  return Promise.all([getKnowledgeImportStatus(), listKnowledgeImportJobs()]);
}

function toastMessage(toast: KbRunToast, copy: KbCopy): string {
  switch (toast.kind) {
    case "created":
      return copy.importToastCreated.replace("{n}", String(toast.n));
    case "nothing_new":
      return copy.importToastNothing;
    case "needs_consent":
      return copy.importNeedsConsent;
    case "job_error":
      return copy.importJobErrors[toast.key];
    case "import_error":
      return copy.importErrors[toast.key];
    default:
      return copy.errors[toast.key];
  }
}

/**
 * 「지금 가져오기」로 시작한 실행 지켜보기 — 콘솔이 들고 있어 보기를 바꿔도 끝 처리(토스트 · 다시 받기)가 남는다.
 * 다시 읽기는 늘 하나: 「가져오기」 보기가 떠 있으면(`delegated`) 그 보기가 읽고 `report` 로 넘기고, 아니면 여기서 읽는다.
 */
export function useKbImportWatch({
  copy,
  delegated,
  onNotice,
}: {
  copy: KbCopy;
  delegated: boolean;
  onNotice: (notice: KbImportNotice) => void;
}) {
  const [watching, setWatching] = useState<string | null>(null);
  const watchRef = useRef<string | null>(null);
  const latest = useRef({ copy, onNotice });
  useEffect(() => {
    latest.current = { copy, onNotice };
  });
  const report = useCallback((statusRunning: boolean, jobs: readonly KbImportJob[]) => {
    const id = watchRef.current;
    if (!id) return;
    const step = kbWatchStep(id, statusRunning, jobs);
    if (step.kind === "wait") return;
    watchRef.current = null;
    setWatching(null);
    const { copy: c, onNotice: notify } = latest.current;
    if (step.kind === "stopped") {
      notify({ message: c.importToastCheck, created: 0, tone: "ok", finished: true });
      return;
    }
    if (kbRunSucceeded(step.toast)) haptic("success");
    notify({
      message: toastMessage(step.toast, c),
      created: step.toast.kind === "created" ? step.toast.n : 0,
      tone: step.toast.kind === "job_error" ? "error" : "ok",
      finished: true,
    });
  }, []);
  const start = useCallback((jobId: string) => {
    watchRef.current = jobId;
    setWatching(jobId);
  }, []);

  // 「가져오기」 보기가 없을 때만 여기서 다시 읽는다 — 응답 뒤 다음 요청(쌓이지 않음), 끝나거나 떠나면 멈춤.
  useEffect(() => {
    if (!watching || delegated) return;
    let stopped = false;
    let timer: number | undefined;
    const next = () => {
      timer = window.setTimeout(() => {
        fetchImport()
          .then(([s, j]) => {
            if (!stopped && s.ok && j.ok) report(s.status.running, j.jobs);
          })
          .catch(() => undefined)
          .then(() => {
            if (!stopped) next();
          });
      }, KB_IMPORT_POLL_MS);
    };
    next();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [watching, delegated, report]);

  return { watching: watching !== null, start, report };
}

/**
 * 「가져오기」 보기(E1) — 마지막 실행 · 매일 06:00 안내 · 도는 중 · 「지금 가져오기」 · 실행 기록. docs/product/51a §10-12.
 * 버튼은 관리 권한(`status.canRun`)일 때만 — 매니저 · 지원 보기는 읽기만.
 */
export function KbImportView({
  copy,
  locale,
  timeZone,
  activeJobId,
  onOpenJob,
  onNotice,
  watching,
  onStarted,
  onWatchResult,
}: {
  copy: KbCopy;
  locale: Locale;
  timeZone: string | null;
  activeJobId: string | null;
  onOpenJob: (jobId: string) => void;
  onNotice: (notice: KbImportNotice) => void;
  /** 콘솔이 지켜보는 실행이 있음(`useKbImportWatch`). */
  watching: boolean;
  onStarted: (jobId: string) => void;
  /** 다시 읽은 상태를 지켜보기에 넘긴다(보기가 떠 있는 동안 다시 읽기는 이 보기 하나). */
  onWatchResult: (statusRunning: boolean, jobs: readonly KbImportJob[]) => void;
}) {
  const [status, setStatus] = useState<KbImportStatus | null>(null);
  const [jobs, setJobs] = useState<KbImportJob[] | null>(null);
  const [load, setLoad] = useState<"loading" | "ready" | "error">("loading");
  const [sending, setSending] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const fmt: Fmt = { localeTag: adminLocaleTag(locale), timeZone };
  const latest = useRef(onWatchResult);
  useEffect(() => {
    latest.current = onWatchResult;
  });

  // 늦게 온 응답이 새 상태를 덮지 않게 — 마지막 요청의 답만 쓴다.
  const seq = useRef(0);
  const settle = useCallback((my: number, res: ImportFetch | null) => {
    if (my !== seq.current) return;
    if (!res || !res[0].ok || !res[1].ok) {
      setLoad("error");
      return;
    }
    const [s, j] = res;
    setStatus(s.status);
    setJobs(j.jobs);
    setNow(new Date());
    setLoad("ready");
    latest.current(s.status.running, j.jobs);
  }, []);
  const request = useCallback(() => {
    const my = ++seq.current;
    return fetchImport().then(
      (res) => settle(my, res),
      () => settle(my, null),
    );
  }, [settle]);

  useEffect(() => {
    void request();
  }, [request]);

  // 도는 중(매일 실행 · 직접 실행)에만 다시 묻는다 — 응답이 온 뒤에 다음 요청(느린 응답이 쌓이지 않게).
  const polling = load === "ready" && (Boolean(status?.running) || watching);
  useEffect(() => {
    if (!polling) return;
    let stopped = false;
    let timer: number | undefined;
    const next = () => {
      timer = window.setTimeout(() => {
        void request().then(() => {
          if (!stopped) next();
        });
      }, KB_IMPORT_POLL_MS);
    };
    next();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [polling, request]);

  // 보기를 다시 볼 때(창 초점 · 탭이 보임) 다시 읽는다 — 보는 사이 시작한 06:00 실행도 잡는다.
  useEffect(() => {
    const onBack = () => {
      if (document.visibilityState === "visible") void request();
    };
    window.addEventListener("focus", onBack);
    document.addEventListener("visibilitychange", onBack);
    return () => {
      window.removeEventListener("focus", onBack);
      document.removeEventListener("visibilitychange", onBack);
    };
  }, [request]);

  // 쿨다운이 끝나는 때 버튼을 다시 켠다.
  const cooldownUntil = status?.cooldownUntil ?? null;
  useEffect(() => {
    if (!cooldownUntil) return;
    const wait = Date.parse(cooldownUntil) - Date.now();
    if (!(wait > 0)) return;
    const timer = window.setTimeout(() => setNow(new Date()), Math.min(wait + 500, 2_147_000_000));
    return () => window.clearTimeout(timer);
  }, [cooldownUntil]);

  const reload = () => {
    setLoad("loading");
    void request();
  };

  const runNow = async () => {
    setSending(true);
    haptic("light");
    let result: Awaited<ReturnType<typeof runBeds24ImportNow>> | null = null;
    try {
      result = await runBeds24ImportNow();
    } catch {
      result = null;
    } finally {
      setSending(false);
    }
    if (!result || !result.ok) {
      const toast = kbRunErrorToast(result ? result.error : "failed", Boolean(result?.needsConsent));
      const retryAt = result && !result.ok ? result.retryAt : undefined;
      const time = toast.kind === "import_error" && toast.key === "cooldown" && retryAt ? kbImportTime(retryAt, fmt.localeTag, fmt.timeZone, false) : "—";
      onNotice({
        message: time !== "—" ? copy.importCooldown.replace("{time}", time) : toastMessage(toast, copy),
        created: 0,
        tone: "error",
        finished: false,
      });
      void request();
      return;
    }
    onStarted(result.jobId);
    onNotice({ message: copy.importToastStarted, created: 0, tone: "ok", finished: false });
    void request();
  };

  if (load === "loading" && !status) {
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
  if (load === "error" || !status || !jobs) {
    return (
      <div className="kb-status" data-tone="error" role="alert">
        <p className="kb-status__title">{copy.errorTitle}</p>
        <p className="kb-status__body">{copy.importLoadFailed}</p>
        <div className="kb-status__actions">
          <button type="button" className="gm-btn gm-btn--lg" onClick={() => void reload()}>
            {copy.retry}
          </button>
        </div>
      </div>
    );
  }

  const button = kbImportButton(status, now, sending || watching);
  const last = status.lastJob;

  return (
    <div className="kb-imp">
      <section className="kb-imp__top" aria-label={copy.importLast}>
        <div className="kb-imp__lead">
          <p className="kb-sec__label">{copy.importLast}</p>
          {last ? (
            <>
              <p className="kb-imp__last">
                <JobTone job={last} copy={copy} />
                <span>
                  {kbJobStartLabel(last, fmt.localeTag, fmt.timeZone)} · {copy.importTrigger[last.trigger]}
                </span>
              </p>
              <p className="kb-imp__counts">
                <JobCounts job={last} copy={copy} />
              </p>
              <JobError job={last} copy={copy} />
            </>
          ) : (
            <>
              <p className="kb-imp__last">{copy.importNever}</p>
              <p className="kb-sec__line">{copy.importNeverHint}</p>
            </>
          )}
        </div>
        <div className="kb-imp__act">
          {button.kind === "hidden" || button.kind === "consent" ? null : (
            <button
              type="button"
              className="gm-btn gm-btn--primary gm-btn--lg"
              disabled={button.kind !== "ready"}
              aria-busy={button.kind === "running"}
              onClick={() => void runNow()}
            >
              {button.kind === "running" ? (
                <>
                  <span className="kb-imp__spin" aria-hidden="true" />
                  {copy.importRunning}
                </>
              ) : (
                copy.importRunNow
              )}
            </button>
          )}
          {button.kind === "cooldown" ? (
            <p className="kb-sec__line" role="status">
              {kbImportTime(button.retryAt, fmt.localeTag, fmt.timeZone, false) === "—"
                ? copy.importErrors.cooldown
                : copy.importCooldown.replace("{time}", kbImportTime(button.retryAt, fmt.localeTag, fmt.timeZone, false))}
            </p>
          ) : null}
          {button.kind === "consent" ? (
            <p className="kb-sec__line" role="status">
              {button.staff ? copy.importConsentStaff : copy.importNeedsConsent}
            </p>
          ) : null}
          {button.kind === "hidden" ? <p className="kb-sec__line">{copy.importAdminOnly}</p> : null}
        </div>
      </section>

      <ul className="kb-imp__notes">
        <li>{copy.importAuto}</li>
        <li>{copy.importPastNote}</li>
        <li>
          {copy.importCaps
            .replace("{perRun}", String(status.caps.maxCandidatesPerRun))
            .replace("{pending}", String(status.caps.maxPending))}
        </li>
      </ul>

      <section aria-label={copy.importHistory}>
        <h3 className="kb-group__head">{copy.importHistory}</h3>
        {jobs.length === 0 ? (
          <p className="kb-status">{copy.importHistoryEmpty}</p>
        ) : (
          <div className="kb-scroll">
            <table className="kb-table kb-jobs">
              <thead>
                <tr>
                  <th scope="col">{copy.importColStarted}</th>
                  <th scope="col">{copy.importColTrigger}</th>
                  <th scope="col">{copy.importColResult}</th>
                  <th scope="col" className="kb-num">{copy.importCountCreated}</th>
                  <th scope="col" className="kb-num">{copy.importCountSkipped}</th>
                  <th scope="col" className="kb-num">{copy.importCountFailed}</th>
                  <th scope="col" className="kb-num">{copy.importCountDeferred}</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr
                    key={job.id}
                    className="kb-jobs__row"
                    aria-selected={activeJobId === job.id}
                    onClick={() => onOpenJob(job.id)}
                    {...rowActivateProps(() => onOpenJob(job.id))}
                  >
                    <td>{kbJobStartLabel(job, fmt.localeTag, fmt.timeZone)}</td>
                    <td>
                      {copy.importTrigger[job.trigger]}
                      {job.trigger === "daily" && job.attempt > 1 ? ` · ${copy.importAttempt.replace("{n}", String(job.attempt))}` : ""}
                    </td>
                    <td>
                      <JobTone job={job} copy={copy} />
                    </td>
                    <td className="kb-num">{job.created}</td>
                    <td className="kb-num">{job.skipped}</td>
                    <td className="kb-num" data-tone={job.failed > 0 ? "error" : undefined}>{job.failed}</td>
                    <td className="kb-num">{job.deferred}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function JobTone({ job, copy }: { job: KbImportJob; copy: KbCopy }) {
  const tone = kbJobTone(job);
  return (
    <span className="kb-imp__tone" data-tone={tone}>
      {tone === "running" ? <span className="kb-imp__spin" aria-hidden="true" /> : null}
      {copy.importTone[tone]}
    </span>
  );
}

function JobCounts({ job, copy }: { job: KbImportJob; copy: KbCopy }) {
  return (
    <>
      {[
        `${copy.importCountCreated} ${job.created}`,
        `${copy.importCountSkipped} ${job.skipped}`,
        `${copy.importCountFailed} ${job.failed}`,
        `${copy.importCountDeferred} ${job.deferred}`,
      ].join(" · ")}
    </>
  );
}

function JobError({ job, copy }: { job: KbImportJob; copy: KbCopy }) {
  const key = kbJobErrorKey(job.errorCode);
  if (!key) return null;
  return (
    <p className="kb-sec__line" data-tone={job.status === "done" ? undefined : "error"}>
      {copy.importJobErrors[key]}
    </p>
  );
}

/** 실행 하나의 항목 — 공용 오른쪽 패널. 이유 · 다른 방법은 사전 키로만. */
export function KbJobPanel({
  jobId,
  copy,
  locale,
  timeZone,
  buildingName,
  canOpenCandidate,
  onOpenCandidate,
  onClose,
}: {
  jobId: string;
  copy: KbCopy;
  locale: Locale;
  timeZone: string | null;
  buildingName: (id: string) => string;
  canOpenCandidate: (id: string) => boolean;
  onOpenCandidate: (id: string) => void;
  onClose: () => void;
}) {
  const panelRef = useAdminPanelA11y<HTMLElement>(onClose);
  const [state, setState] = useState<{ job: KbImportJob; items: KbImportJobItem[] } | "loading" | "error">("loading");
  const localeTag = adminLocaleTag(locale);

  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    getKnowledgeImportJob(jobId)
      .then((res) => {
        if (alive) setState(res.ok ? { job: res.job, items: res.items } : "error");
      })
      .catch(() => {
        if (alive) setState("error");
      });
    return () => {
      alive = false;
    };
  }, [jobId, attempt]);

  const title = typeof state === "object" ? kbJobStartLabel(state.job, localeTag, timeZone) : copy.importHistory;

  const itemTitle = (item: KbImportJobItem): string => {
    if (item.sourceKind !== "beds24_property_texts" || !item.field) return copy.importSource[item.sourceKind];
    const fieldKey = knownKey(item.field, copy.importFields);
    const field = fieldKey ? copy.importFields[fieldKey] : copy.importFieldUnknown;
    const building = item.buildingId ? buildingName(item.buildingId) || copy.importNoBuilding : copy.importNoBuilding;
    return [field, building, item.lang ? item.lang.toUpperCase() : null].filter(Boolean).join(" · ");
  };

  return (
    <aside className="panel kb-panel" ref={panelRef} tabIndex={-1} aria-label={`${copy.importHistory} · ${title}`}>
      <div className="panel__h">
        <div className="panel__top">
          <span className="panel__kicker">{copy.importHistory}</span>
          <button type="button" className="panel__x" aria-label={copy.panelClose} onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </div>
        <h2 className="kb-panel__title">{title}</h2>
      </div>
      <div className="panel__body">
        {state === "loading" ? (
          <div className="kb-skel" role="status" aria-live="polite">
            <p className="kb-skel__label">{copy.loading}</p>
          </div>
        ) : state === "error" ? (
          <div className="kb-sec" role="alert">
            <p className="kb-sec__line" data-tone="error">
              {copy.importLoadFailed}
            </p>
            <div>
              <button
                type="button"
                className="gm-btn"
                onClick={() => {
                  setState("loading");
                  setAttempt((n) => n + 1);
                }}
              >
                {copy.retry}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="kb-sec">
              <p className="kb-imp__last">
                <JobTone job={state.job} copy={copy} />
                <span>
                  {copy.importTrigger[state.job.trigger]}
                  {state.job.trigger === "daily" && state.job.attempt > 1
                    ? ` · ${copy.importAttempt.replace("{n}", String(state.job.attempt))}`
                    : ""}
                </span>
              </p>
              <p className="kb-sec__line">
                <JobCounts job={state.job} copy={copy} />
              </p>
              <JobError job={state.job} copy={copy} />
            </div>
            {state.items.length === 0 ? (
              <p className="kb-sec__line">{copy.importItemsEmpty}</p>
            ) : (
              groupJobItems(state.items).map((group) => (
                <div className="kb-sec" key={group.outcome}>
                  <p className="kb-sec__label">
                    {copy.importOutcome[group.outcome]} · {group.items.length}
                  </p>
                  <ul className="kb-imp__items">
                    {group.items.map((item) => {
                      const reason = knownKey(item.reasonKey, copy.importReasons);
                      const alt = knownKey(item.altKey, copy.importAlts);
                      const openable = item.candidateId && canOpenCandidate(item.candidateId) ? item.candidateId : null;
                      return (
                        <li key={item.id}>
                          <span className="kb-imp__item">{itemTitle(item)}</span>
                          {reason ? (
                            <span className="kb-sec__line" data-tone={item.outcome === "failed" ? "error" : undefined}>
                              {copy.importReasons[reason]}
                            </span>
                          ) : null}
                          {alt ? <span className="kb-sec__line">{copy.importAlts[alt]}</span> : null}
                          {openable ? (
                            <button type="button" className="kb-code__btn kb-imp__open" onClick={() => onOpenCandidate(openable)}>
                              {copy.importOpenQueue}
                            </button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))
            )}
          </>
        )}
      </div>
    </aside>
  );
}
