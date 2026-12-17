"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { requestOpsAccess, startOpsSupportView } from "@/app/ops/console-actions";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { opsErrorText, useOpsToast, type OpsOrgOption } from "@/components/ops/ops-console-parts";
import { useMinuteNow } from "@/components/shared/use-minute-now";
import type { OpsConsoleCopy } from "@/components/ops/ops-shell";
import { ResultToast } from "@/components/service-pause/ops-service-pause-console";
import {
  OPS_ACCESS_HOURS_DEFAULT,
  OPS_ACCESS_HOURS_MAX,
  OPS_ACCESS_HOURS_MIN,
  OPS_ACCESS_REASON_MAX,
  canStartSupportView,
  opsAccessEndsAt,
  opsAccessStatus,
  opsLocaleTag,
  type OpsAccessGrantRow,
  type OpsLocale,
} from "@/lib/ops-console";
import { formatZonedClock, type SupportAccessStatus } from "@/lib/support-access";

const STATUS_TONE: Record<SupportAccessStatus, string> = { requested: "warn", approved: "done", denied: "danger", expired: "muted", revoked: "muted" };

/** 비상 접근 — 요청 보내기(회사 · 이유 · 1~24시간) + 내 요청 표. 시각은 운영자 기기 시간대(붙은 뒤에만 그림). */
export function OpsAccessConsole({
  copy,
  locale,
  organizations,
  grants,
}: {
  copy: OpsConsoleCopy;
  locale: OpsLocale;
  organizations: OpsOrgOption[];
  grants: OpsAccessGrantRow[] | null;
}) {
  const router = useRouter();
  const minute = useMinuteNow();
  const hydrated = minute !== null;
  const now = minute?.getTime() ?? 0;
  const [orgId, setOrgId] = useState("");
  const [reason, setReason] = useState("");
  const [hours, setHours] = useState(OPS_ACCESS_HOURS_DEFAULT);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { toast, show, dismiss } = useOpsToast();

  const deviceZone = hydrated ? Intl.DateTimeFormat().resolvedOptions().timeZone : "";
  const clock = (value: string | number | null) =>
    hydrated && value !== null ? (formatZonedClock(typeof value === "number" ? new Date(value).toISOString() : value, deviceZone, opsLocaleTag(locale), now) ?? copy.none) : copy.none;
  const orgName = organizations.find((o) => o.id === orgId)?.name ?? "";

  const submit = () => {
    setError(null);
    startTransition(async () => {
      const result = await requestOpsAccess(orgId, reason, hours);
      if (result.ok) {
        show(copy.accessSentToast.replace("{company}", orgName));
        setReason("");
        setHours(OPS_ACCESS_HOURS_DEFAULT);
        router.refresh();
      } else {
        setError(opsErrorText(copy, result.error));
      }
    });
  };

  const view = (row: OpsAccessGrantRow) => {
    setOpening(row.grant_id);
    startTransition(async () => {
      const result = await startOpsSupportView(row.organization_id, row.grant_id);
      if (result.ok) {
        // 지원 보기 쿠키를 서버 세션이 처음부터 다시 읽도록 통째로 이동(클라이언트 이동은 예전 RSC 캐시를 쓸 수 있음).
        window.location.assign(new URL("/admin", window.location.origin).href);
        return;
      }
      setOpening(null);
      show(opsErrorText(copy, result.error));
      router.refresh();
    });
  };

  return (
    <div className="opc" lang={locale}>
      <section className="opc__sec">
        <p className="opc__lede">{copy.accessHelp}</p>
        <form
          className="opc__form"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="opc__lang">
            <span className="opc__label">{copy.accessCompanyLabel}</span>
            <AdmDropdown
              ariaLabel={copy.accessCompanyLabel}
              noResultLabel={copy.noCompanyMatch}
              onChange={setOrgId}
              options={organizations.map((o) => ({ value: o.id, label: o.name }))}
              placeholder={copy.pickCompany}
              searchable
              searchPlaceholder={copy.pickCompany}
              value={orgId}
              wide
            />
          </div>
          <label className="opc__lang">
            <span className="opc__label">{copy.accessReasonLabel}</span>
            <textarea
              className="opc__textarea"
              maxLength={OPS_ACCESS_REASON_MAX}
              onChange={(e) => setReason(e.target.value)}
              placeholder={copy.accessReasonPlaceholder}
              value={reason}
            />
            <span className="opc__hint">{copy.accessReasonCount.replace("{count}", String(reason.length)).replace("{max}", String(OPS_ACCESS_REASON_MAX))}</span>
          </label>
          <div className="opc__lang">
            <span className="opc__label">{copy.accessHoursLabel}</span>
            <div className="opc__hours">
              <input
                aria-label={copy.accessHoursLabel}
                max={OPS_ACCESS_HOURS_MAX}
                min={OPS_ACCESS_HOURS_MIN}
                onChange={(e) => setHours(Number(e.target.value))}
                step={1}
                type="range"
                value={hours}
              />
              <output>{copy.accessHoursValue.replace("{hours}", String(hours))}</output>
            </div>
            <span className="opc__hint">{copy.accessHoursHint}</span>
          </div>
          {error ? (
            <p className="opc__err" role="alert">
              {error}
            </p>
          ) : null}
          <div className="opc__row">
            <button className="btn btn--pri" disabled={pending || !orgId || reason.trim() === ""} type="submit">
              {copy.accessSubmit}
            </button>
          </div>
        </form>
      </section>

      <section className="opc__sec">
        <h2 className="opc__h2">{copy.myRequestsTitle}</h2>
        <p className="opc__note">{copy.deviceTimeNote}</p>
        {grants === null ? (
          <p className="opc__err">{copy.loadFailed}</p>
        ) : grants.length === 0 ? (
          <p className="opc__empty">{copy.accessEmpty}</p>
        ) : (
          <table className="qtbl qtbl--static">
            <thead>
              <tr>
                <th>{copy.colCompany}</th>
                <th>{copy.colReason}</th>
                <th>{copy.colStatus}</th>
                <th>{copy.colEnds}</th>
                <th>{copy.colView}</th>
              </tr>
            </thead>
            <tbody>
              {grants.map((row) => {
                // 브라우저 시각을 알기 전에는 DB 가 본 상태 그대로(시간 끝남 포함) — 지난 요청이 잠깐 「승인 대기」로 보이지 않게.
                const shown = row.display_status;
                const status = hydrated
                  ? opsAccessStatus(row, now)
                  : shown === "approved" || shown === "revoked" || shown === "denied" || shown === "expired"
                    ? shown
                    : "requested";
                return (
                  <tr key={row.grant_id}>
                    <td className="opc__strong wrap">
                      {row.organization_name}
                      <span className="sub">{copy.requestedLine.replace("{time}", clock(row.requested_at))}</span>
                    </td>
                    <td className="wrap">
                      {row.reason}
                      {row.decision_note ? <span className="sub">{copy.decisionNote.replace("{note}", row.decision_note)}</span> : null}
                    </td>
                    <td>
                      <span className={`pill pill--${STATUS_TONE[status]}`}>{copy.accessStatus[status]}</span>
                      {row.decided_at && status !== "requested" && status !== "denied" ? (
                        <span className="sub">{copy.approvedLine.replace("{time}", clock(row.decided_at))}</span>
                      ) : null}
                    </td>
                    <td className="muted">{clock(opsAccessEndsAt(row))}</td>
                    <td>
                      {hydrated && canStartSupportView(row, now) ? (
                        <button className="btn btn--pri btn--sm" disabled={pending} onClick={() => view(row)} type="button">
                          {opening === row.grant_id ? copy.viewStarting : copy.viewAction}
                        </button>
                      ) : (
                        <span className="muted">{copy.none}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {toast ? <ResultToast key={toast.id} onDismiss={dismiss} text={toast.text} /> : null}
    </div>
  );
}
