"use client";

import { type CSSProperties, useEffect, useId, useRef, useState, useTransition } from "react";
import { Check, ClipboardPaste, Copy, ExternalLink, Link2, Share } from "lucide-react";
import {
  connectBookingHostLink,
  type ConnectBookingHostResult,
  connectRoomOtaLink,
  type ConnectRoomOtaLinkResult,
  loadRoomOtaLinks,
} from "@/actions/ops-ota-links";
import { haptic } from "@/lib/haptics";
import type { Dictionary } from "@/lib/i18n";
import {
  buildOtaReservationUrl,
  detectBookingHostPaste,
  detectPastedOtaLink,
  otaBuildingOfRoomKey,
  type PastedOtaLink,
  type RoomOtaLinks,
} from "@/lib/ops-ota-links-model";
import "./ops-ota-links.css";

/**
 * 판매 캘린더 「OTA 바로가기」 본문 — 모바일 시트 · PC 팝오버가 같이 쓴다(2026-12-03, 시안 K2d3tnEp…).
 *
 * 도메인 계약: docs/product/35-room-links.md → 「판매 캘린더 OTA 바로가기」
 *
 * 열 때 서버 공용 액션(`loadRoomOtaLinks`)으로 이 객실의 링크만 읽는다 — 권한 A(판매 캘린더 + 룸 링크)가 없으면 서버가
 * `forbidden` 을 돌려주고(화면은 애초에 단추를 그리지 않는다), 링크 주소는 그때만 브라우저로 온다.
 * - Airbnb(객실 · 파는 계정) · Booking.com(건물 공통) 두 묶음. 없는 줄 · 빈 묶음은 그리지 않는다.
 * - 손님 페이지: 모바일 = 「보내기」(공유 시트, 없거나 실패하면 복사 + 알림 · 사용자가 닫으면 조용히), PC = 「링크 복사」.
 * - 둘 다 없으면 「복사한 주소 붙여 넣기」 → 채널 · ID 확인 → 「{객실} 에 연결」(공용 액션 저장, 서버 확인 뒤 햅틱).
 *   클립보드를 못 읽으면 입력 칸으로 바꾼다.
 * - Booking.com 묶음에 손님 페이지만 있으면(관리 화면 주소도, 숙소 ID 도 없음) 묶음 안에 「관리 화면 연결」 줄 → 같은 붙여 넣기
 *   UI(`OtaConnect`, `target="booking_host"`)로 관리 화면 주소를 받아 관리 화면만 채운다(`connectBookingHostLink`).
 */
export type OtaCopy = Pick<
  Dictionary["opsAdmin"]["calendar"],
  | "otaShortcut"
  | "otaAirbnb"
  | "otaBookingGroup"
  | "otaOpenHost"
  | "otaOpenExtranet"
  | "otaSendGuest"
  | "otaCopyGuest"
  | "otaCopied"
  | "otaCopyFailed"
  | "otaLoading"
  | "otaLoadFailed"
  | "otaEmpty"
  | "otaPaste"
  | "otaPasteLabel"
  | "otaPasteCheck"
  | "otaDetectedId"
  | "otaDetectedNoId"
  | "otaRetry"
  | "otaConnect"
  | "otaConnected"
  | "otaErrInvalid"
  | "otaErrInsecure"
  | "otaErrNotOta"
  | "otaErrPickAccount"
  | "otaErrConflict"
  | "otaErrSave"
  | "otaOpenReservationAirbnb"
  | "otaOpenReservationBooking"
  | "otaConnectBookingHost"
  | "otaBookingHostHint"
  | "otaBookingHostLabel"
  | "otaErrNotBookingHost"
  | "otaClose"
  | "otaErrStoredGuest"
>;

const CHANNEL_NAME = { airbnb: "Airbnb", booking: "Booking.com" } as const;

type ErrorCode =
  | Extract<ConnectRoomOtaLinkResult, { ok: false }>["error"]
  | Extract<ConnectBookingHostResult, { ok: false }>["error"];

function errorText(copy: OtaCopy, code: ErrorCode): string {
  switch (code) {
    case "empty":
    case "invalid":
    case "host_invalid":
    case "guest_invalid":
      return copy.otaErrInvalid;
    case "insecure":
    case "host_insecure":
    case "guest_insecure":
      return copy.otaErrInsecure;
    case "not_ota":
    case "host_channel":
    case "guest_channel":
      return copy.otaErrNotOta;
    case "pick_account":
      return copy.otaErrPickAccount;
    case "not_booking_host":
      return copy.otaErrNotBookingHost;
    case "stored_guest_invalid":
      return copy.otaErrStoredGuest;
    case "conflict":
      return copy.otaErrConflict;
    default:
      return copy.otaErrSave;
  }
}

type LoadState = { status: "loading" } | { status: "failed" } | { status: "ready"; links: RoomOtaLinks };

export function OpsOtaLinksBody({
  copy,
  guestAction,
  onNotice,
  roomKey,
  roomLabel,
  size,
}: {
  copy: OtaCopy;
  /** 모바일 = 공유 시트로 보내기, PC = 링크 복사. */
  guestAction: "share" | "copy";
  /** 모바일 알림(탭 바 위 알약). 없으면 줄 안에서 「복사했어요」로 바꿔 보인다. */
  onNotice?: (text: string, tone: "done" | "info") => void;
  roomKey: string;
  /** 보는 사람 언어로 바꾼 객실 · 건물 이름 — 「{room} 에 연결」에 쓴다. */
  roomLabel: string;
  /** 줄 높이 — 시트 56px · 팝오버 40px(터치 기기는 CSS 가 48px 로). */
  size: "sheet" | "popover";
}) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [reload, setReload] = useState(0);
  // 줄 안 복사 결과(알림 함수가 없는 PC 팝오버) — 성공 「복사했어요」 · 실패 「복사하지 못했어요」를 같은 자리에.
  const [copied, setCopied] = useState<{ key: string; failed: boolean } | null>(null);
  // Booking.com 「관리 화면 연결」 붙여 넣기 칸이 열려 있나.
  const [hostConnectOpen, setHostConnectOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    void loadRoomOtaLinks({ roomKey })
      .then((result) => {
        if (!alive) return;
        setState(result.ok ? { links: result.links, status: "ready" } : { status: "failed" });
      })
      // 던져도(2026-12-07) 「불러오는 중」에 멈추지 않게 — 실패로.
      .catch(() => {
        if (alive) setState({ status: "failed" });
      });
    return () => {
      alive = false;
    };
  }, [roomKey, reload]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), copied.failed ? 2400 : 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copyLink = async (key: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      if (onNotice) onNotice(copy.otaCopied, "done");
      else setCopied({ failed: false, key });
    } catch {
      if (onNotice) onNotice(copy.otaCopyFailed, "info");
      else setCopied({ failed: true, key });
    }
  };

  const sendGuest = async (key: string, url: string) => {
    if (guestAction === "share" && typeof navigator.share === "function") {
      try {
        await navigator.share({ url });
        return;
      } catch (error) {
        // 사용자가 공유 시트를 닫은 것 — 아무것도 하지 않는다.
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }
    await copyLink(key, url);
  };

  if (state.status === "loading") {
    return (
      <div className={`ota ota--${size}`}>
        <p className="ota__note" role="status">
          {copy.otaLoading}
        </p>
      </div>
    );
  }
  if (state.status === "failed") {
    return (
      <div className={`ota ota--${size}`}>
        <p className="ota__note" role="alert">
          {copy.otaLoadFailed}
        </p>
        <button className="ota__retry" onClick={() => {
          setState({ status: "loading" });
          setReload((n) => n + 1);
        }} type="button">
          {copy.otaRetry}
        </button>
      </div>
    );
  }

  const { links } = state;
  if (!links.airbnb && !links.booking) {
    return (
      <div className={`ota ota--${size}`}>
        <OtaConnect
          copy={copy}
          onConflict={() => {
            // 그 사이 누가 먼저 연결했다 — 다시 읽어 실제 링크를 보여 준다.
            onNotice?.(copy.otaErrConflict, "info");
            setState({ status: "loading" });
            setReload((n) => n + 1);
          }}
          onConnected={(next) => {
            haptic("success");
            onNotice?.(copy.otaConnected, "done");
            setState({ links: next, status: "ready" });
          }}
          roomKey={roomKey}
          roomLabel={roomLabel}
        />
      </div>
    );
  }

  const reloadLinks = () => {
    setHostConnectOpen(false);
    setState({ status: "loading" });
    setReload((n) => n + 1);
  };

  const guestLabel = guestAction === "share" ? copy.otaSendGuest : copy.otaCopyGuest;
  const GuestIcon = guestAction === "share" ? Share : Copy;
  const groups = [
    links.airbnb && { dot: "airbnb", key: "airbnb", link: links.airbnb, open: copy.otaOpenHost, title: copy.otaAirbnb },
    links.booking && { dot: "booking", key: "booking", link: links.booking, open: copy.otaOpenExtranet, title: copy.otaBookingGroup },
  ].filter((group): group is Exclude<typeof group, null | false> => Boolean(group));

  return (
    <div className={`ota ota--${size}`}>
      {groups.map((group) => (
        <section aria-label={group.title} className="ota__group" key={group.key}>
          <h3 className="ota__head">
            <i aria-hidden="true" className={`ota__dot is-${group.dot}`} />
            {group.title}
          </h3>
          <ul className="ota__rows">
            {group.key === "booking" && links.canConnectBookingHost ? (
              hostConnectOpen ? (
                <li>
                  <OtaConnect
                    copy={copy}
                    onCancel={() => setHostConnectOpen(false)}
                    onConflict={() => {
                      // 그 사이 누가 관리 화면을 먼저 연결했거나 줄을 고쳤다 — 다시 읽는다.
                      onNotice?.(copy.otaErrConflict, "info");
                      reloadLinks();
                    }}
                    onConnected={(next) => {
                      haptic("success");
                      onNotice?.(copy.otaConnected, "done");
                      setHostConnectOpen(false);
                      setState({ links: next, status: "ready" });
                    }}
                    roomKey={roomKey}
                    roomLabel={roomLabel}
                    target="booking_host"
                  />
                </li>
              ) : (
                <li>
                  <button className="ota__row" onClick={() => setHostConnectOpen(true)} type="button">
                    <Link2 aria-hidden="true" className="ota__ico" size={18} />
                    <span>{copy.otaConnectBookingHost}</span>
                  </button>
                </li>
              )
            ) : null}
            {group.link.hostUrl ? (
              <li>
                <a className="ota__row" href={group.link.hostUrl} rel="noopener noreferrer" target="_blank">
                  <ExternalLink aria-hidden="true" className="ota__ico" size={18} />
                  <span>{group.open}</span>
                </a>
              </li>
            ) : null}
            {group.link.guestUrl ? (
              <li>
                <button
                  className="ota__row"
                  onClick={() => void sendGuest(`${group.key}:guest`, group.link.guestUrl as string)}
                  type="button"
                >
                  {copied?.key === `${group.key}:guest` && !copied.failed ? (
                    <Check aria-hidden="true" className="ota__ico is-done" size={18} />
                  ) : (
                    <GuestIcon aria-hidden="true" className="ota__ico" size={18} />
                  )}
                  <span aria-live="polite" className={copied?.key === `${group.key}:guest` && copied.failed ? "is-failed" : undefined}>
                    {copied?.key === `${group.key}:guest` ? (copied.failed ? copy.otaCopyFailed : copy.otaCopied) : guestLabel}
                  </span>
                </button>
              </li>
            ) : null}
          </ul>
        </section>
      ))}
    </div>
  );
}

/**
 * 복사한 주소로 바로 연결(룸 링크 화면에 가지 않고).
 * - `target="any"`(기본) — 링크가 하나도 없을 때. Airbnb · Booking.com 어느 주소든 받는다(`connectRoomOtaLink`).
 * - `target="booking_host"` — Booking.com 묶음의 「관리 화면 연결」. 숙소 ID 가 있는 관리 화면 주소만 받고
 *   (`detectBookingHostPaste`, 서버가 다시 검증) 관리 화면만 채운다(`connectBookingHostLink`). 「닫기」로 접는다.
 */
function OtaConnect({
  copy,
  onCancel,
  onConflict,
  onConnected,
  roomKey,
  roomLabel,
  target = "any",
}: {
  copy: OtaCopy;
  /** `booking_host` 칸을 접는다. */
  onCancel?: () => void;
  /** 그 사이 다른 사람이 먼저 연결했다(`conflict`) — 부모가 다시 읽는다. */
  onConflict: () => void;
  onConnected: (links: RoomOtaLinks) => void;
  roomKey: string;
  roomLabel: string;
  target?: "any" | "booking_host";
}) {
  const hostOnly = target === "booking_host";
  const [mode, setMode] = useState<"idle" | "input">("idle");
  const [text, setText] = useState("");
  const [detected, setDetected] = useState<PastedOtaLink | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const inputId = useId();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const check = (value: string) => {
    const result = hostOnly ? detectBookingHostPaste(value) : detectPastedOtaLink(value);
    if (result.ok) {
      setDetected(result.link);
      setError(null);
    } else {
      setDetected(null);
      setError(errorText(copy, result.error));
    }
  };

  const paste = async () => {
    setError(null);
    try {
      if (typeof navigator.clipboard?.readText !== "function") throw new Error("unsupported");
      const value = await navigator.clipboard.readText();
      setText(value);
      check(value);
    } catch {
      // 클립보드를 못 읽는 브라우저 · 거절 — 입력 칸으로.
      setMode("input");
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  };

  const reset = () => {
    setDetected(null);
    setError(null);
    setText("");
    setMode("idle");
  };

  const connect = () => {
    if (!detected) return;
    startTransition(async () => {
      const input = { roomKey, text: detected.url };
      const result = hostOnly ? await connectBookingHostLink(input) : await connectRoomOtaLink(input);
      if (result.ok) onConnected(result.links);
      else if (result.error === "conflict") onConflict();
      else setError(errorText(copy, result.error));
    });
  };

  if (detected) {
    return (
      <div className="ota__connect">
        <div className="ota__found">
          <i aria-hidden="true" className={`ota__dot is-${detected.channel}`} />
          <span>
            {detected.id
              ? copy.otaDetectedId.replace("{channel}", CHANNEL_NAME[detected.channel]).replace("{id}", detected.id)
              : copy.otaDetectedNoId.replace("{channel}", CHANNEL_NAME[detected.channel])}
          </span>
          <button className="ota__again" disabled={pending} onClick={reset} type="button">
            {copy.otaRetry}
          </button>
        </div>
        {error ? (
          <p className="ota__error" role="alert">
            {error}
          </p>
        ) : null}
        <button className="ota__primary" disabled={pending} onClick={connect} type="button">
          {hostOnly ? copy.otaConnectBookingHost : copy.otaConnect.replace("{room}", roomLabel)}
        </button>
        {onCancel ? (
          <button className="ota__close" disabled={pending} onClick={onCancel} type="button">
            {copy.otaClose}
          </button>
        ) : null}
      </div>
    );
  }

  const inputLabel = hostOnly ? copy.otaBookingHostLabel : copy.otaPasteLabel;
  return (
    <div className="ota__connect">
      <p className="ota__empty">{hostOnly ? copy.otaBookingHostHint : copy.otaEmpty}</p>
      {mode === "input" ? (
        <form
          className="ota__form"
          onSubmit={(event) => {
            event.preventDefault();
            check(text);
          }}
        >
          <label className="sr-only" htmlFor={inputId}>
            {inputLabel}
          </label>
          <input
            aria-describedby={error ? errorId : undefined}
            aria-invalid={error ? true : undefined}
            autoCapitalize="off"
            autoComplete="off"
            className="ota__input"
            id={inputId}
            inputMode="url"
            onChange={(event) => setText(event.target.value)}
            placeholder={inputLabel}
            ref={inputRef}
            spellCheck={false}
            type="url"
            value={text}
          />
          <button className="ota__primary" type="submit">
            {copy.otaPasteCheck}
          </button>
        </form>
      ) : (
        <button className="ota__primary" onClick={() => void paste()} type="button">
          <ClipboardPaste aria-hidden="true" size={18} />
          {copy.otaPaste}
        </button>
      )}
      {error ? (
        <p className="ota__error" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
      {onCancel ? (
        <button className="ota__close" onClick={onCancel} type="button">
          {copy.otaClose}
        </button>
      ) : null}
    </div>
  );
}

/**
 * 예약 상세의 「Airbnb에서 이 예약 열기」 · 「Booking.com에서 이 예약 열기」 — 새 탭. 주소를 만들 수 없으면(수기 예약 ·
 * 예약번호 없음 · Booking.com 숙소 ID 모름 · 권한 A 없음 = `hotelIds` 없음) 아무것도 그리지 않는다.
 */
export function OpsOtaReservationLink({
  channel,
  className,
  copy,
  hotelIds,
  propertyName,
  reference,
  roomKey,
}: {
  channel: string | null | undefined;
  className: string;
  copy: Pick<OtaCopy, "otaOpenReservationAirbnb" | "otaOpenReservationBooking">;
  /** 페이지가 권한 A 를 통과했을 때만 오는 값(`OpsOtaCalendarPayload.bookingHotelIds`). 없으면 버튼 없음. */
  hotelIds: Record<string, string> | null | undefined;
  propertyName: string | null | undefined;
  reference: string | null | undefined;
  /** 행 키(`건물::객실`) — 숙소 ID 는 이 건물 이름으로 먼저 찾는다. */
  roomKey: string | null | undefined;
}) {
  if (!hotelIds) return null;
  const building = roomKey ? otaBuildingOfRoomKey(roomKey) : null;
  const url = buildOtaReservationUrl({
    channel,
    hotelId: (building ? hotelIds[building] : null) ?? (propertyName ? hotelIds[propertyName] : null),
    reference,
  });
  if (!url) return null;
  return (
    <a className={className} href={url} rel="noopener noreferrer" target="_blank">
      <ExternalLink aria-hidden="true" size={16} />
      <span>{channel === "airbnb" ? copy.otaOpenReservationAirbnb : copy.otaOpenReservationBooking}</span>
    </a>
  );
}

/**
 * PC 객실 이름 팝오버(320px) — 이름 칸에 붙어 열린다. Esc · 바깥 클릭으로 닫고, 닫으면 이름 칸으로 초점을 돌린다.
 * 화면 아래 · 오른쪽이 모자라면 위 · 왼쪽으로 뒤집는다(트리거 쪽에서 커지도록 `--ota-origin` 도 같이).
 */
export function OpsOtaPopover({
  anchor,
  copy,
  onClose,
  roomKey,
  roomLabel,
}: {
  anchor: HTMLElement;
  copy: OtaCopy;
  onClose: () => void;
  roomKey: string;
  roomLabel: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [place] = useState(() => {
    const rect = anchor.getBoundingClientRect();
    const width = 320;
    const below = window.innerHeight - rect.bottom;
    const up = below < 260 && rect.top > below;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    // 시작 위치에서 화면 끝까지 남은 높이(위아래 8px 여유, 420px 상한) — 넘치면 팝오버 안에서 스크롤한다.
    const room = up ? rect.top - 4 - 8 : window.innerHeight - (rect.bottom + 4) - 8;
    return {
      left,
      maxHeight: Math.max(0, Math.min(420, room)),
      origin: `${up ? "bottom" : "top"} ${left < rect.left - 4 ? "right" : "left"}`,
      top: up ? undefined : rect.bottom + 4,
      bottom: up ? window.innerHeight - rect.top + 4 : undefined,
    };
  });

  useEffect(() => {
    const node = ref.current;
    node?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
        anchor.focus();
      }
    };
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (node?.contains(target) || anchor.contains(target)) return;
      onClose();
    };
    // 자리는 연 순간의 객실 이름 칸 기준(`position: fixed`) — 표 · 창이 움직이면 엉뚱한 곳에 떠 있지 않게 닫는다.
    // 팝오버 안 스크롤은 그대로 둔다.
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && node?.contains(event.target)) return;
      onClose();
    };
    const onResize = () => onClose();
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    // 열린 사이 그 줄이 사라졌으면(건물 필터 · 다시 그리기) 바로 닫는다.
    if (!anchor.isConnected) onClose();
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [anchor, onClose]);

  return (
    <div
      aria-labelledby={titleId}
      className="ota-pop"
      ref={ref}
      role="dialog"
      style={{
        "--ota-origin": place.origin,
        bottom: place.bottom,
        left: place.left,
        maxHeight: place.maxHeight,
        top: place.top,
      } as CSSProperties}
      tabIndex={-1}
    >
      <p className="ota-pop__title" id={titleId}>
        {roomLabel}
      </p>
      <OpsOtaLinksBody copy={copy} guestAction="copy" roomKey={roomKey} roomLabel={roomLabel} size="popover" />
    </div>
  );
}
