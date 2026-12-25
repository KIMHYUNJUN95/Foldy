"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  getAutoReplyView,
  saveAutoReplyBuilding,
  saveAutoReplyConditions,
  saveAutoReplyHandoffWords,
  setAutoReplyPaused,
  setAutoReplyStaffOnlyTopic,
  setAutoReplyTopicMode,
  startAutoReply,
} from "@/actions/ai-auto-reply";
import { signAiConsents } from "@/actions/ai-setup";
import { AI_SETTINGS_PATH } from "@/components/admin/ai-setup/ai-pause";
import { ADMIN_TOAST_ERROR_MS, AdminToast, useAdminToast } from "@/components/admin/shared/admin-toast";
import type {
  AutoReplyBuildingInput,
  AutoReplyConditions,
  AutoReplyError,
  AutoReplyMode,
  AutoReplyPreset,
  AutoReplyResult,
  AutoReplyView,
} from "@/lib/ai/auto-reply-types";
import type { AiAutoReplyCopy } from "@/lib/ai-auto-reply-i18n";
import type { Locale } from "@/lib/i18n";
import { BuildingPanel, StaffPanel, TimePanel } from "./auto-reply-panels";
import { ComparisonsView, type ViewLangOption } from "./auto-reply-compare";
import { BuildingsView, ConditionsView, KB_PATH, StartScreen, TopicModeSelect, TopicsView } from "./auto-reply-sections";
import { AutoSendConsentDialog } from "./auto-send-consent";
import {
  AUTO_REPLY_TABS,
  buildingInput,
  changedPatch,
  compareFromQuery,
  compareHref,
  compareLinkId,
  createLatestSaver,
  fill,
  hasOwnWait,
  headTitle,
  isEmptyPatch,
  modeButtonId,
  patchJob,
  tabFromQuery,
  tabHref,
  withBuilding,
  withConditions,
  withStaffOnly,
  withTopicMode,
  withoutStopped,
  type AutoReplyTab,
  type CompareTarget,
} from "./auto-reply-view";

/** `token` — 열 때마다 새 번호. 저장 응답은 「그 저장을 한 패널」이 아직 열려 있을 때만 닫는다. */
type Panel = ({ kind: "building"; id: string } | { kind: "time" } | { kind: "staff" }) & { token: number };
type PanelTarget = { kind: "building"; id: string } | { kind: "time" } | { kind: "staff" };

/** 화면의 한 칸을 읽고 쓰는 방법 — 낙관적 표시 · 서버 확정값 반영 · 되돌리기가 같은 길을 쓴다. */
type Lens<V> = { read: (view: AutoReplyView) => V; write: (view: AutoReplyView, value: V) => AutoReplyView };

/** 서버와 화면이 어긋났다는 뜻의 실패 — 전체를 다시 받아 맞춘다. */
const STALE_ERRORS: readonly AutoReplyError[] = ["ai_off", "not_started", "not_ready", "consent_required", "not_found", "forbidden"];

/**
 * AI 응대 관리 › 자동 응답(PC) — docs/product/51d.
 * 고르면 바로 저장한다: 먼저 화면에 그리고, 같은 칸의 저장은 한 줄로 세워(`createLatestSaver`) 마지막 값만 남긴다.
 * 마지막 저장이 실패하면 서버가 마지막으로 확인해 준 값(`confirmed`)으로 되돌리고 알린다.
 */
export function AutoReplyConsole({
  copy,
  locale,
  initialView,
  viewLangOptions,
  supportMode,
}: {
  copy: AiAutoReplyCopy;
  locale: Locale;
  initialView: AutoReplyView;
  viewLangOptions: ViewLangOption[];
  supportMode: boolean;
}) {
  const [view, setView] = useState(initialView);
  // 보기는 주소가 정한다 — 새로 고침 · 뒤로 · 앞으로 · 위 탭 링크 · 대화를 보고 돌아오기까지 따로 맞출 것이 없다.
  // 이 화면이 바꾸는 주소(history.pushState · replaceState)도 라우터가 알려 준다.
  const query = useSearchParams();
  const tab = tabFromQuery(query.get("view") ?? undefined);
  const compare = compareFromQuery(query.get("topic"), query.get("show"));
  /** 이 화면에서 비교 보기를 열었나 — 그러면 「주제」는 브라우저의 뒤로와 같다(기록이 쌓이지 않게). */
  const compareOpened = useRef(false);
  /** 비교 보기에서 돌아오면 초점을 돌려줄 주제. */
  const compareLeft = useRef<string | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const panelToken = useRef(0);
  const [starting, setStarting] = useState(false);
  const [staffPending, setStaffPending] = useState<Record<string, boolean>>({});
  /** 자동 발송 동의 창 — 닫혀도 다음에 열 때까지 남겨 둔다(사라지는 움직임). 열려 있는지는 `consentOpen` 의 번호로 안다. */
  const [consent, setConsent] = useState<{ topicKey: string; token: number } | null>(null);
  const consentToken = useRef(0);
  const consentOpen = useRef<number | null>(null);
  // 화면을 떠나는 것도 창을 닫은 것이다 — 창의 close 이벤트가 오지 않아 여기서 지운다.
  useEffect(
    () => () => {
      consentOpen.current = null;
    },
    [],
  );
  // 「오늘 멈췄어요」의 오늘 — 화면을 켜 둔 채 날이 바뀌어도 맞게.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const { toast, showToast, dismiss, setPaused } = useAdminToast();

  const comparing = compare?.topicKey ?? null;
  useEffect(() => {
    if (comparing) {
      compareLeft.current = comparing;
      return;
    }
    if (compareLeft.current) document.getElementById(compareLinkId(compareLeft.current))?.focus();
    compareLeft.current = null;
    compareOpened.current = false;
  }, [comparing]);

  // 이벤트 처리 안에서만 읽고 쓴다 — 연달아 누른 두 번째 클릭이 첫 번째의 낙관적 값을 보고 다음 값을 계산하게.
  const latest = useRef(initialView);
  const confirmed = useRef(initialView);
  const [saver] = useState(createLatestSaver);
  const refreshSeq = useRef(0);
  const refreshWanted = useRef(false);
  // 저장은 끝났지만 아직 서버 값으로 다시 그리지 못한 「항상 직원」 스위치 — 다시 받기에 성공해야 지운다.
  const staffSaved = useRef(new Set<string>());

  function openPanel(target: PanelTarget) {
    setPanel({ ...target, token: ++panelToken.current });
  }

  /** 그 저장을 한 패널이 아직 열려 있을 때만 닫는다 — 그새 연 다른 건물 · 다른 패널은 그대로 둔다. */
  function closePanel(token: number) {
    setPanel((current) => (current?.token === token ? null : current));
  }

  function apply(change: (current: AutoReplyView) => AutoReplyView) {
    latest.current = change(latest.current);
    setView(latest.current);
  }

  function showError(error: AutoReplyError | null) {
    showToast(copy.errors[error ?? "failed"], false, ADMIN_TOAST_ERROR_MS);
  }

  /** 전체 다시 받기 — 저장이 도는 동안 받은 값은 낙관적 표시를 덮을 수 있어, 저장이 다 끝난 뒤에만 반영한다. */
  async function refresh() {
    if (!saver.idle()) {
      refreshWanted.current = true;
      return;
    }
    refreshWanted.current = false;
    const seq = ++refreshSeq.current;
    const result = await getAutoReplyView().catch(() => null);
    if (seq !== refreshSeq.current) return;
    if (!saver.idle()) {
      refreshWanted.current = true;
      return;
    }
    if (!result?.ok) return;
    confirmed.current = result.view;
    latest.current = result.view;
    setView(result.view);
    const settled = [...staffSaved.current];
    staffSaved.current.clear();
    if (settled.length > 0) setStaffPending((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !settled.includes(key))));
  }

  /** 저장 한 줄이 끝난 뒤 — 미뤄 둔 다시 받기를 한다. */
  function afterSettle(last: boolean) {
    if (last && refreshWanted.current) void refresh();
  }

  function commit<V, R extends object>(
    key: string,
    lens: Lens<V>,
    value: V,
    send: () => Promise<AutoReplyResult<R>>,
    options: {
      fromResult?: (result: R) => V;
      okToast?: string;
      errorText?: (error: AutoReplyError) => string | null;
      /** 저장된 뒤 화면에 더할 것 — 서버가 확인한 값에도 같이 넣는다. */
      onOk?: (view: AutoReplyView) => AutoReplyView;
      /** 실패를 다른 곳에 알린다(동의 창). true 면 알림을 띄우지 않는다. */
      onFail?: (error: AutoReplyError) => boolean;
      done?: (error: AutoReplyError | null) => void;
    } = {},
  ) {
    apply((current) => lens.write(current, value));
    saver.save<AutoReplyResult<R>>(key, {
      send,
      settle(result, last) {
        if (result?.ok) {
          const settled = options.fromResult ? options.fromResult(result) : value;
          confirmed.current = lens.write(confirmed.current, settled);
          if (options.onOk) {
            confirmed.current = options.onOk(confirmed.current);
            apply(options.onOk);
          }
          if (last) {
            if (options.fromResult) apply((current) => lens.write(current, settled));
            if (options.okToast) showToast(options.okToast);
          }
        } else if (last) {
          apply((current) => lens.write(current, lens.read(confirmed.current)));
          const text = result ? options.errorText?.(result.error) : null;
          if (options.onFail?.(result ? result.error : "failed")) {
            // 부른 쪽이 알렸다.
          } else if (text) showToast(text, false, ADMIN_TOAST_ERROR_MS);
          else showError(result ? result.error : null);
          if (result && STALE_ERRORS.includes(result.error)) refreshWanted.current = true;
        }
        options.done?.(result?.ok ? null : (result?.error ?? "failed"));
        afterSettle(last);
      },
    });
  }

  /**
   * 바뀐 칸만 저장 — 같은 칸 묶음(key)에 줄 서 있는 patch 는 합쳐서 보낸다.
   * 실패하면 알리고, 줄의 끝에서 서버 값을 다시 받아 맞춘다(앞선 patch 만 실패해도 화면과 서버가 어긋나니까).
   */
  function commitPatch<P extends object>(
    key: string,
    patch: P,
    io: { write: (view: AutoReplyView, patch: P) => AutoReplyView; restore: (view: AutoReplyView, from: AutoReplyView) => AutoReplyView; send: (patch: P) => Promise<AutoReplyResult> },
    done?: (ok: boolean) => void,
  ) {
    apply((current) => io.write(current, patch));
    saver.save(
      key,
      patchJob<P, AutoReplyResult>(patch, done ? [done] : [], {
        send: io.send,
        settle(sent, result, last) {
          if (result?.ok) {
            confirmed.current = io.write(confirmed.current, sent);
          } else {
            if (last) apply((current) => io.restore(current, confirmed.current));
            showError(result ? result.error : null);
            refreshWanted.current = true;
          }
          afterSettle(last);
          return Boolean(result?.ok);
        },
      }),
    );
  }

  function setAgreed(autoSendAgreed: boolean) {
    confirmed.current = { ...confirmed.current, autoSendAgreed };
    apply((current) => ({ ...current, autoSendAgreed }));
  }

  function openConsent(topicKey: string) {
    const token = ++consentToken.current;
    consentOpen.current = token;
    setConsent({ topicKey, token });
  }

  function closeConsent(topicKey: string, token: number) {
    if (consentOpen.current === token) consentOpen.current = null;
    document.getElementById(modeButtonId(topicKey))?.focus();
  }

  /** 주제 방식 메뉴 — 자동 발송은 회사가 한 번 동의한 뒤에만 켠다(서버도 다시 막는다). */
  function pickTopicMode(topicKey: string, mode: AutoReplyMode) {
    if (mode === "auto" && !latest.current.autoSendAgreed) openConsent(topicKey);
    else setTopicMode(topicKey, mode);
  }

  /**
   * 「동의하고 켜기」 — 서명 → 켜기. 서명만 됐으면 다시 눌러도 켜기만 한다. 돌려주는 글은 창 안에 적을 이유.
   * 서명을 기다리는 사이 **그 창**이 닫혔으면(Esc · 다시 열기 · 화면 떠남) 켜지 않는다 — 그 뒤에 고른 방식을 덮지 않게.
   */
  async function agreeAndTurnOn(topicKey: string, token: number): Promise<string | null> {
    if (!latest.current.autoSendAgreed) {
      const signed = await signAiConsents(["auto_send_terms"]).catch(() => null);
      if (!signed?.ok) {
        const text = signed?.error === "forbidden" ? copy.errors.forbidden : copy.errors.failed;
        if (consentOpen.current !== token) showToast(text, false, ADMIN_TOAST_ERROR_MS);
        return text;
      }
      // 켠 뒤(켜지 않으면 바로) 새로 받는다 — 서명 전에 떠난 「다시 받기」가 늦게 와도 버려져 동의 전으로 되돌리지 않는다.
      refreshWanted.current = true;
      setAgreed(true);
      if (consentOpen.current !== token) {
        void refresh();
        return null;
      }
    }
    const error = await new Promise<AutoReplyError | null>((resolve) => setTopicMode(topicKey, "auto", { token, resolve }));
    return error && copy.errors[error];
  }

  /** `fromConsent` = 동의 창에서 켜는 중 — 창이 열려 있으면 실패를 창 안에만 알린다. */
  function setTopicMode(topicKey: string, mode: AutoReplyMode, fromConsent?: { token: number; resolve: (error: AutoReplyError | null) => void }) {
    const lens: Lens<AutoReplyMode> = {
      read: (current) => current.topics.find((topic) => topic.key === topicKey)?.mode ?? "off",
      write: (current, value) => withTopicMode(current, topicKey, value),
    };
    commit(`topic:${topicKey}`, lens, mode, () => setAutoReplyTopicMode(topicKey, mode), {
      // 자동 발송 기준 문구는 「직원 확인 후 발송」 거절에 맞지 않는다.
      errorText: (error) => (error === "not_ready" && mode === "confirm" ? copy.topics.confirmRejected : null),
      onOk: (current) => withoutStopped(current, topicKey),
      onFail(error) {
        // 그새 다른 사람이 동의를 거뒀다 — 다음에는 다시 묻는다.
        if (error === "consent_required") setAgreed(false);
        if (fromConsent) return consentOpen.current === fromConsent.token;
        if (error !== "consent_required" || consentOpen.current !== null) return false;
        openConsent(topicKey);
        return true;
      },
      done: fromConsent?.resolve,
    });
  }

  /** `done(ok)` 는 저장을 부탁한 곳마다 한 번 불린다. 바뀐 칸이 없으면 보내지 않는다. */
  function saveBuilding(buildingId: string, patch: Partial<AutoReplyBuildingInput>, done?: (ok: boolean) => void) {
    const building = latest.current.buildings.find((item) => item.id === buildingId);
    const changed = building ? changedPatch(buildingInput(building), patch) : {};
    if (isEmptyPatch(changed)) {
      done?.(Boolean(building));
      return;
    }
    commitPatch(
      `building:${buildingId}`,
      changed,
      {
        write: (current, next) => withBuilding(current, buildingId, next),
        restore: (current, from) => {
          const saved = from.buildings.find((item) => item.id === buildingId);
          return saved ? withBuilding(current, buildingId, buildingInput(saved)) : current;
        },
        send: (next) => saveAutoReplyBuilding(buildingId, next),
      },
      done,
    );
  }

  function patchBuilding(buildingId: string, patch: (input: AutoReplyBuildingInput) => Partial<AutoReplyBuildingInput>) {
    const building = latest.current.buildings.find((item) => item.id === buildingId);
    if (building) saveBuilding(buildingId, patch(buildingInput(building)));
  }

  function patchConditions(patch: (current: AutoReplyConditions) => Partial<AutoReplyConditions>, done?: (ok: boolean) => void) {
    const changed = changedPatch(latest.current.conditions, patch(latest.current.conditions));
    if (isEmptyPatch(changed)) {
      done?.(true);
      return;
    }
    commitPatch(
      "conditions",
      changed,
      { write: withConditions, restore: (current, from) => withConditions(current, from.conditions), send: saveAutoReplyConditions },
      done,
    );
  }

  /** 패널의 「저장」 — 성공하면 알리고 그 패널만 닫는다. 실패하면 패널과 초안이 남는다. */
  function panelDone(token: number, done: (ok: boolean) => void) {
    return (ok: boolean) => {
      done(ok);
      if (!ok) return;
      showToast(copy.toast.saved);
      closePanel(token);
    };
  }

  function saveWords(words: string[]) {
    const lens: Lens<string[]> = { read: (current) => current.handoffWords, write: (current, handoffWords) => ({ ...current, handoffWords }) };
    commit("words", lens, words, () => saveAutoReplyHandoffWords(words), { fromResult: (result) => result.words });
  }

  function setPausedAll(paused: boolean) {
    const lens: Lens<string | null> = { read: (current) => current.pausedAt, write: (current, pausedAt) => ({ ...current, pausedAt }) };
    commit("pause", lens, paused ? new Date().toISOString() : null, () => setAutoReplyPaused(paused), {
      fromResult: (result) => result.pausedAt,
      okToast: paused ? copy.toast.paused : copy.toast.resumed,
    });
  }

  // 주제 묶음이 바뀌는 일이라(직원 전용 ↔ 원래 상태) 추측해 그리지 않는다 — 스위치만 먼저 움직이고 목록은 서버 값으로.
  function setStaffOnly(topicKey: string, staffOnly: boolean) {
    staffSaved.current.delete(topicKey);
    setStaffPending((current) => ({ ...current, [topicKey]: staffOnly }));
    saver.save<AutoReplyResult>(`staff:${topicKey}`, {
      send: () => setAutoReplyStaffOnlyTopic(topicKey, staffOnly),
      settle(result, last) {
        if (!last) return;
        if (result?.ok) {
          // 스위치는 다시 받기에 성공할 때까지 저장된 값을 든다(그 전에 옛 값으로 돌아가 보이지 않게).
          staffSaved.current.add(topicKey);
          if (staffOnly) {
            confirmed.current = withStaffOnly(confirmed.current, topicKey);
            apply((current) => withStaffOnly(current, topicKey));
          }
        } else {
          showError(result ? result.error : null);
          setStaffPending((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== topicKey)));
        }
        void refresh();
      },
    });
  }

  async function start(preset: AutoReplyPreset) {
    setStarting(true);
    const result = await startAutoReply(preset).catch(() => null);
    setStarting(false);
    if (!result?.ok) {
      showError(result ? result.error : null);
      // 그새 회사 AI 가 꺼졌거나 권한이 바뀐 것 — 시작 화면도 그 상태로 다시 그린다.
      if (result && STALE_ERRORS.includes(result.error)) void refresh();
      return;
    }
    confirmed.current = result.view;
    latest.current = result.view;
    setView(result.view);
    showToast(copy.toast.started);
  }

  function changeTab(next: AutoReplyTab) {
    setPanel(null);
    // 새로 고쳐도 같은 보기가 열리게 주소만 바꾼다(다시 불러오지 않는다).
    window.history.replaceState(null, "", tabHref(next));
  }

  function openCompare(topicKey: string) {
    const target: CompareTarget = { topicKey, filter: "different" };
    compareOpened.current = true;
    setPanel(null);
    window.history.pushState(null, "", compareHref(target));
  }

  function changeCompareFilter(target: CompareTarget) {
    window.history.replaceState(null, "", compareHref(target));
  }

  function closeCompare() {
    if (compareOpened.current) {
      window.history.back();
      return;
    }
    // 주소로 바로 연 화면 — 뒤로 가면 다른 곳이다.
    window.history.replaceState(null, "", tabHref("topics"));
  }

  const toastNode = toast ? <AdminToast message={toast.message} action={toast.action} onDismiss={dismiss} onPauseChange={setPaused} /> : null;

  if (!view.startedAt) {
    return (
      <>
        <StartScreen copy={copy} aiOn={view.aiOn} canManage={view.canManage} supportMode={supportMode} starting={starting} onStart={(preset) => void start(preset)} />
        {toastNode}
      </>
    );
  }

  const editable = view.canManage && view.aiOn && !supportMode;
  const paused = view.pausedAt !== null;
  const canPause = view.canPause && !supportMode;
  const h = copy.head;
  const openBuilding = panel?.kind === "building" ? view.buildings.find((building) => building.id === panel.id) : undefined;
  const token = panel?.token ?? 0;
  const close = () => setPanel(null);

  const consentNode = consent ? (
    <AutoSendConsentDialog
      key={consent.token}
      topicName={view.topics.find((topic) => topic.key === consent.topicKey)?.name ?? ""}
      waitMinutes={view.conditions.waitMinutes}
      ownWaits={hasOwnWait(view)}
      copy={copy.consent}
      onAgree={() => agreeAndTurnOn(consent.topicKey, consent.token)}
      onClose={() => closeConsent(consent.topicKey, consent.token)}
    />
  ) : null;

  const comparedTopic = compare ? view.topics.find((topic) => topic.key === compare.topicKey) : undefined;
  if (compare && comparedTopic) {
    return (
      <>
        <ComparisonsView
          key={comparedTopic.key}
          topic={comparedTopic}
          view={view}
          copy={copy}
          locale={locale}
          filter={compare.filter}
          viewLangOptions={viewLangOptions}
          fixHref={canPause ? KB_PATH : null}
          // 항상 직원 · 답변 없는 주제는 고를 방식이 없다(주제 목록과 같다).
          modeSelect={
            comparedTopic.state === "staff_only" || comparedTopic.state === "no_answer" ? null : (
              <TopicModeSelect topic={comparedTopic} view={view} copy={copy} editable={editable} onMode={pickTopicMode} />
            )
          }
          onFilter={(filter) => changeCompareFilter({ topicKey: comparedTopic.key, filter })}
          onBack={closeCompare}
        />
        {consentNode}
        {toastNode}
      </>
    );
  }

  return (
    <div className="ar">
      <header className="ar-head">
        <div className="ar-head__text">
          <h2>{headTitle(view, h)}</h2>
          <p>{paused ? h.pausedBody : fill(h.today, { answered: view.today.answered, handedOff: view.today.handedOff })}</p>
          {!view.aiOn ? (
            <p className="ar-head__warn">
              {h.aiOff}{" "}
              <Link className="ar-link" href={AI_SETTINGS_PATH}>
                {h.aiOffLink}
              </Link>
            </p>
          ) : !view.canManage ? (
            <p>{h.readOnly}</p>
          ) : null}
        </div>
        {paused ? (
          editable ? (
            <button type="button" className="gm-btn gm-btn--primary ar-head__btn" onClick={() => setPausedAll(false)}>
              {h.resume}
            </button>
          ) : null
        ) : canPause ? (
          <button type="button" className="gm-btn ar-head__btn" onClick={() => setPausedAll(true)}>
            {h.pauseAll}
          </button>
        ) : null}
      </header>

      <div className="kb-views" role="group" aria-label={copy.views.aria}>
        {AUTO_REPLY_TABS.map((value) => (
          <button type="button" key={value} className="kb-view" aria-pressed={tab === value} onClick={() => changeTab(value)}>
            {copy.views[value]}
          </button>
        ))}
      </div>

      {tab === "topics" ? (
        <TopicsView
          view={view}
          copy={copy}
          locale={locale}
          now={now}
          // 답변 쓰기 = `guest_messages.reply`(canDoKbAction "write") — 「모두 멈추기」와 같은 권한이다.
          canFix={canPause}
          editable={editable}
          onMode={pickTopicMode}
          onCompare={openCompare}
          onOpenStaff={() => openPanel({ kind: "staff" })}
        />
      ) : tab === "buildings" ? (
        <BuildingsView
          view={view}
          copy={copy}
          editable={editable}
          selectedId={openBuilding?.id ?? null}
          onPatch={patchBuilding}
          onOpen={(id) => openPanel({ kind: "building", id })}
        />
      ) : (
        <ConditionsView
          view={view}
          copy={copy}
          editable={editable}
          timePanelOpen={panel?.kind === "time"}
          onConditions={patchConditions}
          onWords={saveWords}
          onOpenTime={() => openPanel({ kind: "time" })}
        />
      )}

      {openBuilding ? (
        <BuildingPanel
          key={token}
          building={openBuilding}
          topics={view.topics}
          company={view.conditions}
          copy={copy}
          editable={editable}
          onSave={(patch, done) => saveBuilding(openBuilding.id, patch, panelDone(token, done))}
          onClose={close}
        />
      ) : null}
      {panel?.kind === "time" ? (
        <TimePanel
          key={token}
          schedule={view.conditions.schedule}
          timezone={view.timezone}
          locale={locale}
          copy={copy}
          editable={editable}
          onSave={(schedule, done) => patchConditions(() => ({ schedule }), panelDone(token, done))}
          onClose={close}
        />
      ) : null}
      {panel?.kind === "staff" ? (
        <StaffPanel topics={view.topics} pending={staffPending} copy={copy} editable={editable} onToggle={setStaffOnly} onClose={close} />
      ) : null}
      {consentNode}
      {toastNode}
    </div>
  );
}
