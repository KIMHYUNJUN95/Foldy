"use client";

import { FoldyLoader } from "@/components/shared/foldy-loader";

import { ArrowUpRight, Check, Copy } from "lucide-react";
import Link from "next/link";
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { loadActivityDetailExtrasAction } from "@/actions/activity-log";
import { ACTIVITY_FEATURES, activityRowHref } from "@/config/activity-log-features";
import {
  activityExpiresAt,
  activityRetentionYears,
  activityTimeSpan,
  DETAIL_EXTRAS_DEBOUNCE_MS,
  DetailExtrasCache,
  groupedRecordLines,
  groupReservationId,
  isReplyActivityRow,
  needsDetailExtras,
  shouldCacheDetailExtras,
  stayNights,
  type ActivityDetailExtras,
  type ActivityReplyExtras,
  type ActivityReservationExtras,
} from "@/lib/activity-log-detail-model";
import { isBackfilledActivity } from "@/lib/activity-log-model";
import type { ActivityLogRow } from "@/lib/activity-log-query";
import { tpl } from "@/lib/activity-log-ui";
import { localizeRoomPlaceLabel } from "@/lib/room-label-normalization";

import {
  actionText,
  actorText,
  changeParts,
  featureText,
  groupedLineTime,
  longTime,
  retentionDateText,
  spansSeveralDays,
  stayRangeText,
  systemSourceText,
  targetText,
  timeSpanText,
  viaText,
  yuraCardSummary,
  type ActivityView,
} from "./activity-log-format";

const CHANGE_PAGE = 20;

/** 줄 id → 덧붙임(성공한 것만). 화면 사이에서 같이 쓴다 — ↑↓ 로 오가도 다시 묻지 않는다. */
const extrasCache = new DetailExtrasCache<ActivityDetailExtras>(50);

/**
 * 로그 자세히 본문 — PC 오른쪽 패널 · 모바일 칸 · 시트가 같이 쓴다(겉 틀은 각자). 묶음이면 묶음 전체의 바뀐 칸을 보인다.
 * IP · 기기는 서버가 그 회사 어드민 단계에게만 채워 보낸다(`redactActivityRow`) — 비어 있으면 칸 자체를 그리지 않는다.
 */
export function ActivityLogDetail({
  row,
  groupRows,
  view,
  surface,
  titleId,
}: {
  row: ActivityLogRow;
  /** 묶음의 모든 줄(묶음이 아니면 [row]). */
  groupRows: readonly ActivityLogRow[];
  view: ActivityView;
  surface: "admin" | "mobile";
  titleId?: string;
}) {
  const { d } = view;
  const changes = groupRows.flatMap((item) => item.changes ?? []);
  const [shown, setShown] = useState(CHANGE_PAGE);
  const href = activityRowHref(row, surface, { salesCalendar: view.salesCalendar });
  const failed = row.result === "failed";
  const hasNetwork = Boolean(row.ip || row.user_agent);
  const backfilled = isBackfilledActivity(row.metadata);
  const visible = changes.slice(0, shown);
  const rest = changes.length - visible.length;
  const groupReservation = groupReservationId(groupRows.length > 0 ? groupRows : [row]);
  const isReservation = row.feature === "reservations";
  // 묶음에 서로 다른 예약이 섞이면 예약 묶음 · 판매 캘린더 링크를 그리지 않는다(첫 줄 예약이 전체를 대표하는 것처럼 보이지 않게).
  const mixedReservations = isReservation && groupReservation === "mixed";
  // 보낸 답장 — 묶음에 (성공한) 답장 줄이 딱 하나일 때만 그린다. 여러 개면 「묶인 기록」 목록만. 덧붙임은 그 줄 기준으로 묻는다
  // (묶음은 같은 사람 · 같은 한 일이라 역할도 같다).
  const replyRows = (groupRows.length > 0 ? groupRows : [row]).filter(isReplyActivityRow);
  const replyRow = replyRows.length === 1 ? replyRows[0] : null;
  const extrasRow = replyRow ?? row;
  const extrasId = extrasRow.id;
  const needsExtras = needsDetailExtras(extrasRow, groupReservation);
  const [extras, setExtras] = useState<ActivityDetailExtras | null | "failed">(() => extrasCache.get(extrasId) ?? null);
  const [groupOpen, setGroupOpen] = useState(false);
  const span = activityTimeSpan(groupRows.length > 0 ? groupRows : [row]);
  const expiresAt = activityExpiresAt(row);
  const source = systemSourceText(row, d);
  const grouped = groupRows.length > 1 ? groupedRecordLines(groupRows, groupOpen) : null;
  const severalDays = grouped ? spansSeveralDays(groupRows, view.timeZone) : false;
  const actorRole = extras && extras !== "failed" ? extras.actorRole : null;
  const actorName = actorText(row, d);
  const via = viaText(row, d);
  const yuraCard = yuraCardSummary(row, view);
  const salesLink = isReservation && view.salesCalendar && href;
  const shownHref = mixedReservations ? null : href;

  // 자세히는 줄마다 다시 그려진다(key = 줄 id). ↑↓ 로 빨리 넘길 때 요청이 쌓이지 않게 잠깐(200ms) 기다렸다 묻고, 결과는 줄 id 로
  // 기억한다. 역할도 예약도 필요 없는 줄(시스템 · 예약 아님 · 섞인 예약)은 묻지 않는다. 실패하면 덧붙임 없이 그대로.
  // 같은 줄 안에서 묻는 id 가 바뀌면(묶음이 늘어 답장 줄이 정해지는 등) 앞 결과를 그대로 두지 않는다 — 기억이 있으면 그것, 없으면
  // 자리 표시부터. 답장이 아직 바뀔 수 있는 결과(보낸 상태 아님 · 못 찾음)는 기억하지 않는다(`shouldCacheDetailExtras`).
  const [shownExtrasId, setShownExtrasId] = useState(extrasId);
  if (shownExtrasId !== extrasId) {
    setShownExtrasId(extrasId);
    setExtras(extrasCache.get(extrasId) ?? null);
  }

  useEffect(() => {
    if (!needsExtras || extrasCache.get(extrasId)) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      loadActivityDetailExtrasAction(extrasId)
        .then((result) => {
          if (result.ok && shouldCacheDetailExtras(result.extras)) extrasCache.set(extrasId, result.extras);
          if (!cancelled) setExtras(result.ok ? result.extras : "failed");
        })
        .catch(() => {
          if (!cancelled) setExtras("failed");
        });
    }, DETAIL_EXTRAS_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [extrasId, needsExtras]);

  return (
    <div className="alg-d">
      <h2 className="alg-d__title" id={titleId}>
        {actionText(row, d)}
        {groupRows.length > 1 ? ` · ${tpl(d.groupCount, { count: groupRows.length })}` : ""}
      </h2>
      <p className="alg-d__sub">
        <span className="alg-d__num">{span ? timeSpanText(span, view) : longTime(row.created_at, view)}</span> ·{" "}
        {actorRole ? tpl(d.detail.actorWithRole, { name: actorName, role: actorRole }) : actorName}
        {via ? ` · ${via}` : null}
        {failed ? <span className="alg-d__fail"> · {d.results.failed}</span> : null}
        {backfilled ? <span className="alg-d__bf"> · {d.ui.backfilled}</span> : null}
      </p>

      {isReservation && !mixedReservations ? (
        <ReservationBundle data={extras === null ? "loading" : extras === "failed" ? null : extras.reservation} view={view} />
      ) : null}

      {replyRow ? (
        // 키가 없으면(손님 메시지 권한 없음) 블록 자체를 그리지 않는다.
        <ReplyBundle data={extras === null ? "loading" : extras === "failed" ? null : (extras.reply ?? null)} surface={surface} view={view} />
      ) : null}

      <section className="alg-d__sec">
        <h3>{d.detail.record}</h3>
        <dl className="alg-d__kv">
          <dt>{d.cols.feature}</dt>
          <dd>{featureText(row.feature, d)}</dd>
          <dt>{d.cols.target}</dt>
          <dd>{targetText(row, view)}</dd>
          {source ? (
            <>
              <dt>{d.detail.sentFrom}</dt>
              <dd>{source}</dd>
            </>
          ) : null}
          <dt>{d.cols.result}</dt>
          <dd className={failed ? "alg-d__fail" : undefined}>{failed ? d.results.failed : d.results.succeeded}</dd>
          {failed && row.error_code ? (
            <>
              <dt>{d.ui.errorCode}</dt>
              <dd className="alg-d__mono">{row.error_code}</dd>
            </>
          ) : null}
          {expiresAt ? (
            <>
              <dt>{d.detail.retention}</dt>
              <dd className="alg-d__num">
                {tpl(d.detail.retentionUntil, { date: retentionDateText(expiresAt, view) })} ·{" "}
                {tpl(d.detail.retentionYears, { years: activityRetentionYears(row.retention_class) })}
              </dd>
            </>
          ) : null}
        </dl>
      </section>

      {grouped ? (
        <section className="alg-d__sec">
          <h3>{tpl(d.detail.groupedRecords, { count: groupRows.length })}</h3>
          <ul className="alg-d__grp">
            {grouped.visible.map((item) => (
              <li key={item.id}>
                <time dateTime={item.created_at}>{groupedLineTime(item.created_at, view, severalDays)}</time>
                <span>{groupedLineText(item, view)}</span>
              </li>
            ))}
          </ul>
          {grouped.rest > 0 ? (
            <button className="alg-d__showmore" onClick={() => setGroupOpen(true)} type="button">
              {tpl(d.detail.groupedMore, { count: grouped.rest })}
            </button>
          ) : null}
        </section>
      ) : null}

      <section className="alg-d__sec">
        <h3>
          {d.ui.detailChanges}
          {changes.length > CHANGE_PAGE ? ` · ${tpl(d.ui.changesOf, { shown: visible.length, count: changes.length })}` : ""}
        </h3>
        {changes.length === 0 ? (
          <p className="alg-d__note">{d.noChanges}</p>
        ) : (
          <ul className="alg-d__chg">
            {visible.map((change, index) => {
              const parts = changeParts(change, view, row.feature);
              return (
                <li key={index}>
                  {parts.subject ? <span className="alg-d__subj">{parts.subject}</span> : null}
                  <span className="alg-d__vals">
                    <span className="alg-d__field">{parts.field}</span>
                    <span className="alg-d__before">
                      <span className="sr-only">{d.before} </span>
                      {parts.before}
                    </span>
                    <span aria-hidden="true" className="alg-arrow">
                      →
                    </span>
                    <span className="alg-d__after">
                      <span className="sr-only">{d.after} </span>
                      {parts.after}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {rest > 0 ? (
          <button className="alg-d__showmore" onClick={() => setShown((n) => n + CHANGE_PAGE)} type="button">
            {tpl(d.ui.showMore, { count: Math.min(rest, CHANGE_PAGE) })}
          </button>
        ) : null}
      </section>

      {yuraCard ? (
        <section className="alg-d__sec">
          <h3>{d.yura.card}</h3>
          <dl className="alg-d__kv">
            {yuraCard.fields.map((field, index) => (
              <Fragment key={index}>
                <dt>{field.label}</dt>
                <dd>{field.value}</dd>
              </Fragment>
            ))}
            <dt>{d.yura.cardShown}</dt>
            <dd className="alg-d__num">{yuraCard.proposedAt}</dd>
          </dl>
          <p className="alg-d__note">{d.yura.cardNote}</p>
        </section>
      ) : null}

      {shownHref ? (
        <section className="alg-d__sec">
          <h3>{d.ui.detailRelated}</h3>
          <Link className="alg-d__link" href={shownHref}>
            {salesLink ? d.detail.openSalesCalendar : d.related}
            <ArrowUpRight aria-hidden="true" />
          </Link>
        </section>
      ) : null}

      {hasNetwork ? (
        <section className="alg-d__sec">
          <h3>{d.ui.detailDevice}</h3>
          <dl className="alg-d__kv">
            {row.ip ? (
              <>
                <dt>{d.cols.ip}</dt>
                <dd className="alg-d__mono">{row.ip}</dd>
              </>
            ) : null}
            {row.user_agent ? (
              <>
                <dt>{d.cols.device}</dt>
                <dd className="alg-d__mono">{row.user_agent}</dd>
              </>
            ) : null}
          </dl>
          <p className="alg-d__note">{d.ui.networkNote}</p>
        </section>
      ) : null}

      <p className="alg-d__foot">{d.ui.immutableNote}</p>
    </div>
  );
}

/** 묶인 기록 한 줄 — 첫 바뀐 칸(대상 · 칸 이름), 없으면 대상, 그래도 없으면 한 일. */
function groupedLineText(row: ActivityLogRow, view: ActivityView): string {
  const first = row.changes?.[0];
  if (first) {
    const parts = changeParts(first, view, row.feature);
    return parts.subject ? `${parts.subject} · ${parts.field}` : parts.field;
  }
  return targetText(row, view) || actionText(row, view.d);
}

function moneyText(amount: number, view: ActivityView): string {
  if (!view.currencyCode) return new Intl.NumberFormat(view.localeTag).format(amount);
  try {
    return new Intl.NumberFormat(view.localeTag, { style: "currency", currency: view.currencyCode, currencyDisplay: "narrowSymbol" }).format(amount);
  } catch {
    return new Intl.NumberFormat(view.localeTag).format(amount);
  }
}

function ReservationBundle({ data, view }: { data: ActivityReservationExtras | null | "loading"; view: ActivityView }) {
  const { d } = view;
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );
  if (data === null) return null;
  if (data === "loading") {
    return (
      <div aria-label={d.detail.reservationLoading} className="alg-rv" role="group">
        <FoldyLoader />
      </div>
    );
  }
  if (data.state === "missing") {
    return (
      <div className="alg-rv">
        <p className="alg-rv__missing">{d.detail.reservationMissing}</p>
      </div>
    );
  }
  const statusLabel = view.statusLabels[data.status] ?? d.detail.statusUnknown;
  const nights = stayNights(data.checkIn, data.checkOut);
  const copy = () => {
    void navigator.clipboard?.writeText(data.number).then(
      () => {
        setCopied(true);
        if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
        copyTimer.current = window.setTimeout(() => setCopied(false), 1600);
      },
      () => undefined,
    );
  };
  const hasGuest = data.guestName !== undefined;
  const counts = [
    typeof data.adults === "number" ? tpl(d.detail.adults, { count: data.adults }) : null,
    typeof data.children === "number" && data.children > 0 ? tpl(d.detail.children, { count: data.children }) : null,
  ].filter((part): part is string => Boolean(part));
  return (
    <div className="alg-rv">
      <div className="alg-rv__head">
        <div className="alg-rv__id">
          <span className={`alg-rv__ch is-${data.channelKey}`}>{data.channelName ?? d.detail.channelDirect}</span>
          <span className="alg-rv__num">{data.number}</span>
        </div>
        <button
          aria-label={copied ? d.detail.copied : d.detail.copyNumber}
          className={`alg-rv__copy${copied ? " is-done" : ""}`}
          onClick={copy}
          type="button"
        >
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        </button>
      </div>
      <span className={`alg-rv__badge${data.status === "cancelled" ? " is-cancelled" : ""}`}>
        {tpl(d.detail.nowStatus, { status: statusLabel })}
      </span>
      <dl className="alg-d__kv">
        {hasGuest ? (
          <>
            <dt>{d.detail.guest}</dt>
            <dd>
              <span className="alg-rv__guest">{data.guestName || "—"}</span>
              {counts.length > 0 ? <span className="alg-rv__sm"> · {counts.join(" · ")}</span> : null}
            </dd>
          </>
        ) : null}
        <dt>{d.detail.room}</dt>
        <dd>{localizeRoomPlaceLabel(data.roomLabel, view.buildingLabels)}</dd>
        <dt>{d.detail.stay}</dt>
        <dd>
          {stayRangeText(data.checkIn, data.checkOut, view)}
          {nights ? (
            <span className="alg-rv__nights"> · {nights === 1 ? d.detail.nightsOne : tpl(d.detail.nights, { count: nights })}</span>
          ) : null}
        </dd>
        {data.amount !== undefined ? (
          <>
            <dt>{d.detail.amount}</dt>
            <dd>{typeof data.amount === "number" ? moneyText(data.amount, view) : "—"}</dd>
          </>
        ) : null}
        {data.beds24Id ? (
          <>
            <dt>{d.detail.beds24Number}</dt>
            <dd className="alg-rv__sm">{data.beds24Id}</dd>
          </>
        ) : null}
      </dl>
    </div>
  );
}

const REPLY_CLAMP_LINES = 4;

/** 「대화 열기」 주소 — 기능 설정(`ACTIVITY_FEATURES.guest_messages`)의 경로에 대화를 붙인다(PC 는 ?c=, 모바일은 /<id>). */
function replyConversationHref(surface: "admin" | "mobile", conversationId: string): string {
  const feature = ACTIVITY_FEATURES.guest_messages;
  const id = encodeURIComponent(conversationId);
  if (surface === "mobile" && feature.mobileHref) return `${feature.mobileHref}/${id}`;
  return `${feature.href}?c=${id}`;
}

/** 보낸 답장 — 손님이 받은 글(4줄까지, 더 보기) · 번역이면 원문 펼치기 · 사진 수 · 보낸 상태 · 시각 · 대화 열기. */
function ReplyBundle({
  data,
  view,
  surface,
}: {
  data: ActivityReplyExtras | null | "loading";
  view: ActivityView;
  surface: "admin" | "mobile";
}) {
  const { d } = view;
  const textRef = useRef<HTMLParagraphElement | null>(null);
  const baseId = useId();
  const textId = `${baseId}-text`;
  const originalId = `${baseId}-orig`;
  const originalLabelId = `${baseId}-orig-label`;
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const text = data && data !== "loading" && data.state === "found" ? data.text : "";

  // 4줄을 넘는지 — 접힌 상태에서 잰다(펼친 뒤에는 그대로 둔다). 글자 크기 · 폭이 바뀌면 다시 잰다.
  useLayoutEffect(() => {
    const node = textRef.current;
    if (!node || expanded) return;
    const measure = () => setOverflows(node.scrollHeight - node.clientHeight > 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [text, expanded]);

  if (data === null) return null;
  if (data === "loading") {
    return (
      <div aria-label={d.detail.replyLoading} className="alg-rv alg-rp" role="group">
        <FoldyLoader />
      </div>
    );
  }
  if (data.state === "missing") {
    return (
      <section aria-label={d.detail.reply} className="alg-rv alg-rp">
        <p className="alg-rv__missing">{d.detail.replyMissing}</p>
      </section>
    );
  }
  const channel =
    data.channel === "direct" ? d.detail.channelDirect : data.channel === "other" ? d.detail.replyChannelOther : d.detail.replyChannelNames[data.channel];
  const statusText =
    data.status === "sent"
      ? d.detail.replySent
      : data.status === "waiting"
        ? d.detail.replyWaiting
        : data.status === "uncertain"
          ? d.detail.replyUncertain
          : d.detail.replyFailed;
  const photosText = data.photos > 0 ? (data.photos === 1 ? d.detail.replyPhotosOne : tpl(d.detail.replyPhotos, { count: data.photos })) : null;
  const conversationHref = replyConversationHref(surface, data.conversationId);
  return (
    <section aria-label={d.detail.reply} className="alg-rv alg-rp">
      <div className="alg-rp__head">
        <h3 className="alg-rp__title">{d.detail.reply}</h3>
        <span className={`alg-rp__state is-${data.status}`}>{statusText}</span>
      </div>
      <p className="alg-rp__sub">
        <span className={`alg-rp__ch is-${data.channel}`}>{channel}</span>
        {" · "}
        <time className="alg-d__num" dateTime={data.at}>
          {longTime(data.at, view)}
        </time>
      </p>
      {data.text ? (
        <>
          <p className={`alg-rp__msg${expanded ? " is-open" : ""}`} id={textId} ref={textRef} style={{ ["--alg-rp-lines" as string]: REPLY_CLAMP_LINES }}>
            {data.text}
          </p>
          {overflows || expanded ? (
            <button aria-controls={textId} aria-expanded={expanded} className="alg-rp__toggle" onClick={() => setExpanded((open) => !open)} type="button">
              {expanded ? d.detail.replyLess : d.detail.replyMore}
            </button>
          ) : null}
        </>
      ) : (
        <p className="alg-rp__msg is-empty">{d.detail.replyPhotoOnly}</p>
      )}
      {data.original ? (
        <div className="alg-rp__orig">
          <div className="alg-rp__origbar">
            <span className="alg-rp__note" id={originalLabelId}>
              {d.detail.replyTranslated}
            </span>
            <button aria-controls={originalId} aria-expanded={showOriginal} className="alg-rp__toggle" onClick={() => setShowOriginal((open) => !open)} type="button">
              {showOriginal ? d.detail.replyHideOriginal : d.detail.replyShowOriginal}
            </button>
          </div>
          <p aria-labelledby={originalLabelId} className="alg-rp__msg is-original is-open" hidden={!showOriginal} id={originalId}>
            {data.original}
          </p>
        </div>
      ) : null}
      {photosText || data.truncated ? (
        <p className="alg-rp__meta">{[photosText, data.truncated ? d.detail.replyTruncated : null].filter(Boolean).join(" · ")}</p>
      ) : null}
      <Link className="alg-d__link alg-rp__open" href={conversationHref}>
        {d.detail.openConversation}
        <ArrowUpRight aria-hidden="true" />
      </Link>
    </section>
  );
}
