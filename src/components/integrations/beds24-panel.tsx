"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState, useTransition } from "react";

import {
  connectBeds24,
  disconnectBeds24Connection,
  reconnectBeds24,
  setBeds24GuestMessagesFallback,
  type Beds24IntegrationStatusView,
} from "@/actions/beds24-integration";
import { haptic } from "@/lib/haptics";
import { BEDS24_GUEST_SCOPE_LINES, beds24Tone, missingScopeLines, type Beds24ScopeLine } from "@/lib/integrations/status-rules";
import { dotDateOfIso } from "@/lib/users-display";

import { Beds24WebhookSection } from "./beds24-webhook";
import { ConfirmModal, ServiceHead, ToneLabel, useResultToast, type IntegrationsCopy } from "./shared";

/**
 * Beds24 상세(PMS 0-C-3) — PC 오른쪽 패널 · 모바일 상세 화면 공용. 문서 56 「Beds24」.
 * ① 코드 넣기 → ② 확인(빠진 권한 줄만 빨갛게 · 24시간 지남 · 다른 회사 · 일부만 보임) → ③ 끝.
 * 연결 뒤: 연결 표(용도 · 상태) · 보이는 숙소 번호(읽기만) · 「다음 단계에서 숙소 짝짓기」 안내 · 다시 연결(코드만 다시 넣어 이어 붙임) ·
 * 끊기 · 연결 더하기(막음 스위치가 열렸을 때만) · 손님 메시지 연결이 끊기면 「잠깐 기본 연결로 받기」.
 * 연결 표 아래 「실시간 받기」(웹훅 비밀값 · 주소 · 마지막 신호 — beds24-webhook.tsx, 2026-12-07).
 * 숙소 → 건물 짝짓기 · 50박 규칙 · 가져오기 쓰기 · 연결별 사용량은 2차(가짜 버튼 없음).
 */

type Connection = Beds24IntegrationStatusView["connections"][number];
type ConnectOutcome =
  | { kind: "done"; partial: { visible: number; total: number } | null; properties: number; rooms: number }
  | { kind: "missing"; lines: Beds24ScopeLine[] }
  | { kind: "expired" }
  | { kind: "other_org" }
  | { kind: "mismatch" }
  | { kind: "error"; text: string };

function errorOutcome(copy: IntegrationsCopy, error: string, missingScopes?: string[]): ConnectOutcome {
  switch (error) {
    case "missing_scopes":
      return { kind: "missing", lines: missingScopeLines(missingScopes ?? []) };
    case "expired":
      return { kind: "expired" };
    case "other_org":
      return { kind: "other_org" };
    case "account_mismatch":
      return { kind: "mismatch" };
    case "invalid":
      return { kind: "error", text: copy.resultInvalid };
    case "unavailable":
      return { kind: "error", text: copy.resultUnavailable };
    case "disabled":
      return { kind: "error", text: copy.resultDisabled };
    case "already_connected":
      return { kind: "error", text: copy.resultAlreadyConnected };
    case "reservations_first":
      return { kind: "error", text: copy.resultReservationsFirst };
    case "use_env_adopt":
      return { kind: "error", text: copy.resultUseEnvAdopt };
    case "not_found":
      return { kind: "error", text: copy.resultNotFound };
    case "forbidden":
      return { kind: "error", text: copy.resultForbidden };
    default:
      return { kind: "error", text: copy.resultUnavailable };
  }
}

type ActionResult =
  | { ok: true; result: "ok" | "partial_view"; visiblePropertyCount: number; totalPropertyCount: number | null; roomCount: number }
  | { ok: false; error: string; missingScopes?: string[] };

function toOutcome(copy: IntegrationsCopy, result: ActionResult): ConnectOutcome {
  if (!result.ok) return errorOutcome(copy, result.error, result.missingScopes);
  const total = result.totalPropertyCount ?? result.visiblePropertyCount;
  return {
    kind: "done",
    partial: result.result === "partial_view" ? { visible: result.visiblePropertyCount, total } : null,
    properties: result.visiblePropertyCount,
    rooms: result.roomCount,
  };
}

function connectionTone(c: Connection) {
  return c.status === "connected" ? "connected" : c.status === "needs_reconnect" || c.status === "error" ? "reconnect" : "off";
}

export function Beds24Panel({ copy, status }: { copy: IntegrationsCopy; status: Beds24IntegrationStatusView | null }) {
  const router = useRouter();
  const toast = useResultToast();
  const [outcome, setOutcome] = useState<ConnectOutcome | null>(null);
  const [adding, setAdding] = useState(false);

  if (!status) {
    return (
      <div className="itg-detail">
        <Head copy={copy} status={status} />
        <p className="itg-alert">{copy.loadFailed}</p>
      </div>
    );
  }

  const canManage = status.canManage;
  const reservations = status.connections.find((c) => c.purpose === "reservations") ?? null;
  const guest = status.connections.find((c) => c.purpose === "guest_messages") ?? null;
  const guestLost = guest ? guest.status === "needs_reconnect" || guest.status === "error" : false;

  // ③ 끝 — 방금 연결했으면 결과 화면을 먼저(확인을 누르면 연결 표로).
  if (outcome?.kind === "done") {
    return (
      <div className="itg-detail">
        <Head copy={copy} status={status} />
        <Steps copy={copy} step={3} />
        <div className="itg-alert is-ok" role="status">
          <b>{copy.doneTitle}</b>
          <span>{copy.resultOk.replace("{properties}", String(outcome.properties)).replace("{rooms}", String(outcome.rooms))}</span>
          <span>{copy.doneBody}</span>
        </div>
        {outcome.partial ? <PartialNotice copy={copy} visible={outcome.partial.visible} total={outcome.partial.total} /> : null}
        {reservations ? <PropertyList copy={copy} connection={reservations} /> : null}
        <div className="itg-actions">
          <button type="button" className="itg-btn is-pri" onClick={() => setOutcome(null)}>
            {copy.doneAction}
          </button>
        </div>
        {toast.node}
      </div>
    );
  }

  // 아직 예약 연결이 없음 — ① 코드 넣기 / ② 확인.
  if (!reservations) {
    return (
      <div className="itg-detail">
        <Head copy={copy} status={status} />
        <Steps copy={copy} step={outcome ? 2 : 1} />
        {!canManage ? <p className="itg-note">{copy.readOnly}</p> : null}
        {outcome ? (
          <OutcomeBlock copy={copy} outcome={outcome} onReset={() => setOutcome(null)} />
        ) : canManage ? (
          <CodeEntry
            copy={copy}
            headline={copy.codeHeadline}
            howTo={[copy.howTo1, copy.howTo2, copy.howTo3, copy.howTo4]}
            sub={copy.codeFirstMain}
            subNote={copy.codeSubNote}
            submitLabel={copy.codeSubmit}
            onToast={toast.show}
            onSubmit={async (code) => {
              const result = (await connectBeds24({ code, purpose: "reservations" })) as ActionResult;
              const next = toOutcome(copy, result);
              haptic(next.kind === "done" ? "success" : "error");
              setOutcome(next);
              if (next.kind === "done") router.refresh();
            }}
          />
        ) : null}
        <ul className="itg-notes">
          <li>{copy.noteInstant}</li>
          <li>{copy.noteManage}</li>
          <li>{copy.noteSecret}</li>
          <li>{copy.partnerSoon}</li>
        </ul>
        {toast.node}
      </div>
    );
  }

  return (
    <div className="itg-detail">
      <Head copy={copy} status={status} />
      {!canManage ? <p className="itg-note">{copy.readOnly}</p> : null}

      {guestLost || status.guestMessagesFallback ? (
        <FallbackBanner copy={copy} lost={guestLost} active={status.guestMessagesFallback} canManage={canManage} onToast={toast.show} />
      ) : null}

      <section className="itg-sec" aria-label={copy.colConnection}>
        <div className="itg-conns">
          {status.connections.map((c) => (
            <ConnectionRow key={c.id} copy={copy} connection={c} canManage={canManage} hasGuest={Boolean(guest)} onToast={toast.show} />
          ))}
        </div>
      </section>

      {status.webhook ? (
        <Beds24WebhookSection
          copy={copy}
          webhook={status.webhook}
          integrationId={reservations.id}
          canManage={canManage}
          onToast={toast.show}
        />
      ) : null}

      {reservations.partialView && reservations.visiblePropertyCount != null && reservations.totalPropertyCount != null ? (
        <PartialNotice copy={copy} visible={reservations.visiblePropertyCount} total={reservations.totalPropertyCount} />
      ) : null}

      <PropertyList copy={copy} connection={reservations} />

      {canManage && status.guestMessagesConnectEnabled && !guest ? (
        adding ? (
          <AddConnection copy={copy} onCancel={() => setAdding(false)} onDone={() => setAdding(false)} onToast={toast.show} />
        ) : (
          <div className="itg-actions">
            <button type="button" className="itg-btn" onClick={() => setAdding(true)}>
              {copy.addAction}
            </button>
          </div>
        )
      ) : null}

      <p className="itg-note">{copy.partnerSoon}</p>
      {toast.node}
    </div>
  );
}

/** 상세 머리 — 상태는 목록 줄과 같은 규칙(beds24Tone), 자세히는 예약 연결 날짜. 못 읽었으면 둘째 줄 없음(아래 경고가 알린다). */
function Head({ copy, status }: { copy: IntegrationsCopy; status: Beds24IntegrationStatusView | null }) {
  const reservations = status?.connections.find((c) => c.purpose === "reservations") ?? null;
  return (
    <ServiceHead
      kind="beds24"
      name={copy.beds24Name}
      tone={status ? beds24Tone(status.connections) : null}
      detail={reservations?.connectedAt ? copy.connectedOn.replace("{date}", dotDateOfIso(reservations.connectedAt)) : null}
      copy={copy}
    />
  );
}

function Steps({ copy, step }: { copy: IntegrationsCopy; step: 1 | 2 | 3 }) {
  const labels = [copy.stepCode, copy.stepCheck, copy.stepDone];
  return (
    <ol className="itg-steps">
      {labels.map((label, index) => {
        const n = index + 1;
        const state = n === step ? "on" : n < step ? "done" : "";
        return (
          <li key={label} className={state || undefined} aria-current={n === step ? "step" : undefined}>
            <i>{n}</i>
            {label}
          </li>
        );
      })}
    </ol>
  );
}

function CodeEntry({
  copy,
  headline,
  howTo,
  sub,
  subNote,
  scopeLines,
  submitLabel,
  onSubmit,
  onCancel,
  onToast,
}: {
  copy: IntegrationsCopy;
  headline: string | null;
  howTo: string[];
  sub?: string;
  subNote?: string;
  scopeLines?: readonly Beds24ScopeLine[];
  submitLabel: string;
  onSubmit: (code: string) => Promise<void>;
  onCancel?: () => void;
  /** 액션이 던지면(네트워크 · 서버 오류) 결과 한 줄 — 넣은 코드는 그대로 둔다(다시 누르면 된다). */
  onToast: (text: string, bad?: boolean) => void;
}) {
  const [code, setCode] = useState("");
  const [pending, startTransition] = useTransition();
  return (
    <section className="itg-sec">
      {headline ? <h3>{headline}</h3> : null}
      {sub ? <p>{subNote ? `${sub} — ${subNote}` : sub}</p> : null}
      <ol className="itg-howto">
        {howTo.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ol>
      {scopeLines ? (
        <ul className="itg-scopes">
          {scopeLines.map((line) => (
            <li key={line}>
              {copy.scopes[line]} <code>{line}</code>
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className="itg-sec"
        onSubmit={(event) => {
          event.preventDefault();
          const value = code.trim();
          if (!value) return;
          startTransition(async () => {
            try {
              await onSubmit(value);
              setCode("");
            } catch {
              haptic("error");
              onToast(copy.resultUnavailable, true);
            }
          });
        }}
      >
        <label className="itg-field">
          <span>{copy.codeField}</span>
          <input
            type="text"
            className="mono"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={500}
          />
        </label>
        <div className="itg-actions">
          {onCancel ? (
            <button type="button" className="itg-btn" onClick={onCancel} disabled={pending}>
              {copy.cancel}
            </button>
          ) : null}
          <button type="submit" className="itg-btn is-pri" disabled={pending || !code.trim()}>
            {pending ? copy.codeChecking : submitLabel}
          </button>
        </div>
      </form>
    </section>
  );
}

function OutcomeBlock({ copy, outcome, onReset }: { copy: IntegrationsCopy; outcome: Exclude<ConnectOutcome, { kind: "done" }>; onReset: () => void }) {
  const again = (
    <div className="itg-actions">
      <button type="button" className="itg-btn is-pri" onClick={onReset}>
        {copy.newCode}
      </button>
    </div>
  );
  if (outcome.kind === "missing") {
    return (
      <div className="itg-alert" role="alert">
        <b>{copy.resultMissingTitle.replace("{n}", String(outcome.lines.length))}</b>
        <ul className="itg-scopes">
          {outcome.lines.map((line) => (
            <li key={line} className="is-bad">
              {copy.scopes[line]} <code>{line}</code>
            </li>
          ))}
        </ul>
        <span>{copy.resultMissingBody}</span>
        {again}
      </div>
    );
  }
  if (outcome.kind === "expired") {
    return (
      <div className="itg-alert" role="alert">
        <b>{copy.resultExpiredTitle}</b>
        <span>{copy.resultExpiredBody}</span>
        {again}
      </div>
    );
  }
  if (outcome.kind === "other_org") {
    return (
      <div className="itg-alert" role="alert">
        <b>{copy.resultOtherOrgTitle}</b>
        <span>{copy.resultOtherOrgBody}</span>
        <span>{copy.resultOtherOrgPrivacy}</span>
        {again}
      </div>
    );
  }
  if (outcome.kind === "mismatch") {
    return (
      <div className="itg-alert" role="alert">
        <b>{copy.resultMismatchTitle}</b>
        <span>{copy.resultMismatchBody}</span>
        {again}
      </div>
    );
  }
  return (
    <div className="itg-alert" role="alert">
      <span>{outcome.text}</span>
      {again}
    </div>
  );
}

function PartialNotice({ copy, visible, total }: { copy: IntegrationsCopy; visible: number; total: number }) {
  return (
    <div className="itg-alert is-info" role="status">
      <b>{copy.resultPartialTitle.replace("{visible}", String(visible)).replace("{total}", String(total))}</b>
      <span>{copy.resultPartialBody.replace("{total}", String(total))}</span>
    </div>
  );
}

function PropertyList({ copy, connection }: { copy: IntegrationsCopy; connection: Connection }) {
  if (connection.propertyIds.length === 0) return null;
  return (
    <section className="itg-sec" aria-labelledby="itg-beds24-props">
      <h3 id="itg-beds24-props">{copy.visibleTitle}</h3>
      <ul className="itg-props">
        {connection.propertyIds.map((id) => (
          <li key={id}>{copy.propertyId.replace("{id}", id)}</li>
        ))}
      </ul>
      <p>{copy.mappingLater}</p>
    </section>
  );
}

function ConnectionRow({
  copy,
  connection,
  canManage,
  hasGuest,
  onToast,
}: {
  copy: IntegrationsCopy;
  connection: Connection;
  canManage: boolean;
  hasGuest: boolean;
  onToast: (text: string, bad?: boolean) => void;
}) {
  const router = useRouter();
  const [reconnecting, setReconnecting] = useState(false);
  const [outcome, setOutcome] = useState<ConnectOutcome | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const closeConfirm = useCallback(() => setConfirmOpen(false), []);
  const isReservations = connection.purpose === "reservations";
  // hasGuest = 끊기지 않은 손님 메시지 연결이 있다(목록은 끊긴 줄을 빼고 온다).
  const blockedByGuest = isReservations && hasGuest;
  const title = isReservations ? `${copy.purposeReservations} · ${copy.accountMain}` : `${copy.purposeGuest} · ${copy.accountSub}`;
  const meta = [
    connection.connectedAt ? copy.connectedOn.replace("{date}", dotDateOfIso(connection.connectedAt)) : null,
    isReservations && connection.visiblePropertyCount != null && connection.roomCount != null
      ? copy.resultOk.replace("{properties}", String(connection.visiblePropertyCount)).replace("{rooms}", String(connection.roomCount))
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const disconnect = () => {
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof disconnectBeds24Connection>>;
      try {
        result = await disconnectBeds24Connection({ integrationId: connection.id });
      } catch {
        setConfirmOpen(false);
        haptic("error");
        onToast(copy.resultUnavailable, true);
        return;
      }
      setConfirmOpen(false);
      if (result.ok) {
        haptic("success");
        onToast(copy.disconnectDone);
        router.refresh();
      } else {
        haptic("error");
        onToast(result.error === "guest_messages_first" ? copy.disconnectGuestFirst : errorOutcomeText(copy, result.error), true);
      }
    });
  };

  return (
    <div className="itg-conn">
      <span className="itg-conn__t">
        <b>{title}</b>
        {meta ? <span>{meta}</span> : null}
      </span>
      <ToneLabel tone={connectionTone(connection)} copy={copy} />

      {canManage ? (
        <div className="itg-actions">
          {reconnecting ? null : (
            <button type="button" className={`itg-btn is-sm${connection.status === "connected" ? "" : " is-pri"}`} onClick={() => { setOutcome(null); setReconnecting(true); }}>
              {copy.reconnectAction}
            </button>
          )}
          <button type="button" className="itg-btn is-sm is-quiet" onClick={() => setConfirmOpen(true)} disabled={pending}>
            {copy.disconnectAction}
          </button>
        </div>
      ) : null}

      {reconnecting ? (
        <div style={{ gridColumn: "1 / -1" }}>
          {outcome && outcome.kind !== "done" ? (
            <OutcomeBlock copy={copy} outcome={outcome} onReset={() => setOutcome(null)} />
          ) : (
            <CodeEntry
              copy={copy}
              headline={null}
              howTo={[copy.reconnectHint]}
              submitLabel={copy.reconnectAction}
              onCancel={() => setReconnecting(false)}
              onToast={onToast}
              onSubmit={async (code) => {
                const result = (await reconnectBeds24({ integrationId: connection.id, code })) as ActionResult;
                const next = toOutcome(copy, result);
                if (next.kind === "done") {
                  haptic("success");
                  onToast(copy.saved);
                  setReconnecting(false);
                  router.refresh();
                } else {
                  haptic("error");
                  setOutcome(next);
                }
              }}
            />
          )}
        </div>
      ) : null}

      {blockedByGuest ? (
        // 손님 메시지 연결이 살아 있으면 메인은 끊을 수 없다(서버도 guest_messages_first 로 막는다) — 까닭만 알리고 닫기 하나.
        <ConfirmModal open={confirmOpen} title={copy.disconnectBlockedTitle} body={copy.disconnectBlockedBody} cancelLabel={copy.close} onCancel={closeConfirm} />
      ) : (
        <ConfirmModal
          open={confirmOpen}
          title={copy.disconnectTitle}
          body={copy.disconnectBody}
          cancelLabel={copy.cancel}
          okLabel={copy.disconnectAction}
          danger
          pending={pending}
          onCancel={closeConfirm}
          onConfirm={disconnect}
        />
      )}
    </div>
  );
}

function errorOutcomeText(copy: IntegrationsCopy, error: string): string {
  const outcome = errorOutcome(copy, error);
  return outcome.kind === "error" ? outcome.text : copy.resultUnavailable;
}

function FallbackBanner({
  copy,
  lost,
  active,
  canManage,
  onToast,
}: {
  copy: IntegrationsCopy;
  lost: boolean;
  active: boolean;
  canManage: boolean;
  onToast: (text: string, bad?: boolean) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const toggle = (enabled: boolean) => {
    startTransition(async () => {
      try {
        const result = await setBeds24GuestMessagesFallback(enabled);
        if (result.ok) {
          haptic("success");
          onToast(copy.saved);
          router.refresh();
        } else {
          haptic("error");
          onToast(result.error === "forbidden" ? copy.resultForbidden : copy.resultUnavailable, true);
        }
      } catch {
        haptic("error");
        onToast(copy.resultUnavailable, true);
      }
    });
  };
  if (active) {
    return (
      <div className="itg-alert is-info" role="status">
        <b>{copy.fallbackActive}</b>
        <span>{copy.fallbackNote}</span>
        {canManage ? (
          <div className="itg-actions">
            <button type="button" className="itg-btn is-sm" onClick={() => toggle(false)} disabled={pending}>
              {copy.fallbackOff}
            </button>
          </div>
        ) : null}
      </div>
    );
  }
  if (!lost) return null;
  return (
    <div className="itg-alert" role="status">
      <b>{copy.guestLostTitle}</b>
      <span>{copy.guestLostBody}</span>
      <span>
        <strong>{copy.fallbackQuestion}</strong> {copy.fallbackBody}
      </span>
      {canManage ? (
        <div className="itg-actions">
          <button type="button" className="itg-btn is-sm is-pri" onClick={() => toggle(true)} disabled={pending}>
            {copy.fallbackOn}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function AddConnection({
  copy,
  onCancel,
  onDone,
  onToast,
}: {
  copy: IntegrationsCopy;
  onCancel: () => void;
  onDone: () => void;
  onToast: (text: string, bad?: boolean) => void;
}) {
  const router = useRouter();
  const [outcome, setOutcome] = useState<ConnectOutcome | null>(null);
  return (
    <section className="itg-sec" aria-labelledby="itg-beds24-add">
      <h3 id="itg-beds24-add">{copy.addTitle}</h3>
      <div className="itg-cards" role="radiogroup" aria-labelledby="itg-beds24-add">
        <button type="button" className="itg-card on" role="radio" aria-checked="true">
          <b>{copy.purposeGuest}</b>
          <span>{copy.addGuestDesc}</span>
        </button>
        <button type="button" className="itg-card" role="radio" aria-checked="false" disabled>
          <b>{copy.purposeReservations}</b>
          <span>{copy.addReservationsDesc}</span>
          <em>{copy.addCurrent}</em>
        </button>
      </div>
      {outcome && outcome.kind !== "done" ? (
        <OutcomeBlock copy={copy} outcome={outcome} onReset={() => setOutcome(null)} />
      ) : (
        <CodeEntry
          copy={copy}
          headline={null}
          howTo={[copy.addHow1, copy.addHow2, copy.addHow3]}
          scopeLines={BEDS24_GUEST_SCOPE_LINES}
          submitLabel={copy.addSubmit}
          onCancel={onCancel}
          onToast={onToast}
          onSubmit={async (code) => {
            const result = (await connectBeds24({ code, purpose: "guest_messages" })) as ActionResult;
            const next = toOutcome(copy, result);
            if (next.kind === "done") {
              haptic("success");
              onToast(copy.saved);
              onDone();
              router.refresh();
            } else {
              haptic("error");
              setOutcome(next);
            }
          }}
        />
      )}
    </section>
  );
}
