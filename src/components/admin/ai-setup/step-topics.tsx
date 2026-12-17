"use client";

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { createDefaultKnowledgeTopics, createKnowledgeItem, getKnowledgeItem, listKnowledgeBase, updateKnowledgeItem } from "@/actions/knowledge-base";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import type { KbGrid, KbItemDetail, KbItemInput, KbItemPatch, KbSaveResult } from "@/lib/ai/kb-types";
import { AI_SETUP_TOPIC_KEYS } from "@/lib/ai/setup-types";
import { LinkButton, Note, StepFrame, languageName, type AiSetupStepContext } from "./ai-setup-parts";
import { clearedTopics, copyTopics, draftBase, draftIsStale, draftKey, filledTopics, orgColumn, topicCell } from "./ai-setup-view";

export type TopicDrafts = Readonly<Record<string, string>>;

const omit = <T,>(map: Readonly<Record<string, T>>, ids: readonly string[]): Record<string, T> =>
  Object.fromEntries(Object.entries(map).filter(([k]) => !ids.includes(k)));

export function StepTopics({
  ctx,
  topicNames,
  initialGrid,
  drafts,
  onDrafts,
  bases,
  onBases,
}: {
  ctx: AiSetupStepContext;
  topicNames: Readonly<Record<string, string>>;
  initialGrid: KbGrid | null;
  /** 저장 전 글 — 단계를 오가도 남는다. */
  drafts: TopicDrafts;
  onDrafts: Dispatch<SetStateAction<TopicDrafts>>;
  /** 적기 시작할 때 저장돼 있던 판(draftBase) — 그사이 바뀌었으면 덮지 않고 고르게 한다. */
  bases: TopicDrafts;
  onBases: Dispatch<SetStateAction<TopicDrafts>>;
}) {
  const { copy, readOnly } = ctx;
  const c = copy.topics;
  const [grid, setGrid] = useState<KbGrid | null>(initialGrid);
  const [failed, setFailed] = useState(false);
  const [details, setDetails] = useState<Readonly<Record<string, KbItemDetail>>>({});
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [active, setActive] = useState(initialGrid?.buildings[0]?.id ?? orgColumn);
  const [copying, setCopying] = useState(false);
  const [target, setTarget] = useState("");
  // 글을 못 읽은 항목 id — 칸마다 오류 + 다시 시도.
  const [unread, setUnread] = useState<readonly string[]>([]);
  // 저장된 답을 비운 채 저장하려 한 칸.
  const [cleared, setCleared] = useState<readonly string[]>([]);
  const [focusId, setFocusId] = useState<{ key: string } | null>(null);
  const alive = useRef(true);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    const result = await listKnowledgeBase().catch(() => null);
    if (!alive.current || mine !== seq.current) return null;
    setFailed(!result?.ok);
    if (!result?.ok) return null;
    setGrid(result.grid);
    return result.grid;
  }, []);

  useEffect(() => {
    alive.current = true;
    // 3단계에서 승인하고 온 답이 있을 수 있어 열 때마다 새로 읽는다.
    const mine = ++seq.current;
    void listKnowledgeBase()
      .catch(() => null)
      .then((result) => {
        if (!alive.current || mine !== seq.current) return;
        setFailed(!result?.ok);
        if (result?.ok) setGrid(result.grid);
      });
    return () => {
      alive.current = false;
    };
  }, []);

  const columns = grid?.buildings.length ? grid.buildings.map((b) => ({ id: b.id, name: b.name })) : [{ id: orgColumn, name: c.org }];
  const current = columns.some((b) => b.id === active) ? active : columns[0].id;
  const baseLang = grid?.baseLang ?? "en";

  // 칸을 바꾼 화면이 그려진 뒤 초점을 옮긴다.
  useEffect(() => {
    const field = focusId ? document.getElementById(`as-topic-${focusId.key}`) : null;
    field?.focus({ preventScroll: true });
    // 칸만이 아니라 아래 까닭까지 버튼 줄에 가리지 않게 가운데로.
    if (field) field.closest(".as-topic")?.scrollIntoView({ block: "center" });
  }, [focusId]);

  /** 목록보다 글을 나중에 읽었으면 그 판이 지금 판이다. */
  const now = <T extends { id: string; version: number }>(item: T | null) =>
    item ? { id: item.id, version: Math.max(item.version, details[item.id]?.version ?? 0) } : null;
  const isRead = (item: { id: string; version: number }) => (details[item.id]?.version ?? -1) >= item.version;

  // 지금 보는 건물의 저장된 글만 읽는다.
  const wanted = grid
    ? AI_SETUP_TOPIC_KEYS.flatMap((key) => {
        const cell = topicCell(grid.items, key, current);
        const item = cell.item ?? cell.org;
        return item && !isRead(item) && !unread.includes(item.id) ? [`${item.id}:${item.version}`] : [];
      }).join(",")
    : "";
  useEffect(() => {
    if (!wanted) return;
    let on = true;
    const ids = wanted.split(",").map((w) => w.split(":")[0]);
    void Promise.all(ids.map((id) => getKnowledgeItem(id).catch(() => null))).then((results) => {
      if (!on) return;
      const missed = ids.filter((_, i) => !results[i]?.ok);
      if (missed.length) setUnread((prev) => [...new Set([...prev, ...missed])]);
      setDetails((prev) => ({ ...prev, ...Object.fromEntries(results.flatMap((r) => (r?.ok ? [[r.item.id, r.item] as const] : []))) }));
    });
    return () => {
      on = false;
    };
  }, [wanted]);

  const bodyOf = (detail: KbItemDetail | undefined) => (detail?.texts.find((t) => t.lang === baseLang) ?? detail?.texts[0])?.body ?? "";
  const savedBody = (buildingId: string, key: string) => {
    const item = grid ? topicCell(grid.items, key, buildingId).item : null;
    return item ? bodyOf(details[item.id]) : "";
  };
  const dirty = Object.entries(drafts).filter(([, text]) => text.trim());
  const filled = grid ? filledTopics(grid, current, drafts) : 0;
  const total = AI_SETUP_TOPIC_KEYS.length;

  const ownItem = (key: string) => (grid ? topicCell(grid.items, key, current).item : null);
  const copyReady = AI_SETUP_TOPIC_KEYS.every((key) => {
    const item = ownItem(key);
    return !item || drafts[draftKey(current, key)] !== undefined || isRead(item);
  });

  function drop(id: string) {
    setErrors((prev) => omit(prev, [id]));
    setCleared((prev) => prev.filter((k) => k !== id));
    onDrafts((prev) => omit(prev, [id]));
    onBases((prev) => omit(prev, [id]));
  }

  function edit(key: string, text: string) {
    const id = draftKey(current, key);
    const base = bases[id] ?? draftBase(now(ownItem(key)));
    // 바뀐 글이 있으면 저장된 글과 같게 적어도 고르기 전에는 내 글로 둔다.
    if (text === savedBody(current, key) && !draftIsStale(base, now(ownItem(key)))) return drop(id);
    setErrors((prev) => omit(prev, [id]));
    setCleared((prev) => prev.filter((k) => k !== id));
    onBases((prev) => ({ ...prev, [id]: base }));
    onDrafts((prev) => ({ ...prev, [id]: text }));
  }

  /** 저장된 글과 내 글 중 하나를 고른다. */
  function choose(key: string, mine: boolean) {
    const id = draftKey(current, key);
    if (mine) onBases((prev) => ({ ...prev, [id]: draftBase(now(ownItem(key))) }));
    else drop(id);
    setFocusId({ key });
  }

  /** 막힌 칸 가운데 화면에서 맨 앞 칸으로 간다. */
  function goTo(ids: readonly string[]) {
    const cells = columns.flatMap((b) => AI_SETUP_TOPIC_KEYS.map((key) => ({ b: b.id, key })));
    const first = cells.find((cell) => ids.includes(draftKey(cell.b, cell.key)));
    if (!first) return;
    setActive(first.b);
    setCopying(false);
    setFocusId({ key: first.key });
  }

  async function saveOne(g: KbGrid, buildingId: string, key: string, text: string): Promise<KbSaveResult | null> {
    const item = topicCell(g.items, key, buildingId).item;
    if (!item) {
      const org = buildingId === orgColumn;
      return createKnowledgeItem({
        topicKey: key,
        scope: org ? "org" : "building",
        buildingId: org ? null : buildingId,
        texts: [{ lang: g.baseLang, body: text }],
        validFrom: null,
        validUntil: null,
        replacesItemId: null,
      } satisfies KbItemInput);
    }
    const detail = isRead(item) ? details[item.id] : await getKnowledgeItem(item.id).then((r) => (r.ok ? r.item : null));
    if (!detail) return null;
    // 확인한 뒤 또 바뀌었으면 덮지 않는다.
    if (draftIsStale(bases[draftKey(buildingId, key)] ?? "", detail)) return { ok: false, error: "stale" };
    // 기계 번역 글은 새 글로 다시 만들도록 빼고, 사람이 적은 다른 언어 글은 지킨다.
    const others = detail.texts.filter((t) => t.lang !== g.baseLang && !t.machineTranslated).map((t) => ({ lang: t.lang, body: t.body }));
    return updateKnowledgeItem({
      id: item.id,
      expectedVersion: detail.version,
      validFrom: detail.validFrom,
      validUntil: detail.validUntil,
      texts: [{ lang: g.baseLang, body: text }, ...others],
    } satisfies KbItemPatch);
  }

  async function save() {
    // 적는 동안 다른 사람이 고쳤을 수 있어 먼저 새로 읽고 맞춰 본다.
    const fresh = await reload();
    if (!fresh) return ctx.toast(c.loadFailed, "error");
    const itemOf = (g: KbGrid, id: string) => {
      const [buildingId, key] = id.split("|");
      return now(topicCell(g.items, key, buildingId).item);
    };
    const blank = clearedTopics(fresh, drafts);
    const stale = dirty.map(([id]) => id).filter((id) => draftIsStale(bases[id] ?? "", itemOf(fresh, id)));
    setCleared(blank);
    if (blank.length || stale.length) {
      goTo([...blank, ...stale]);
      return ctx.toast(stale.length ? c.chooseFirst : c.cleared, "error");
    }
    let latest = fresh;
    if (dirty.length && AI_SETUP_TOPIC_KEYS.some((k) => !fresh.topics.some((t) => t.key === k))) {
      const made = await createDefaultKnowledgeTopics().catch(() => null);
      if (made?.ok) latest = { ...fresh, topics: made.topics };
    }
    const bad: Record<string, string> = {};
    const raced: string[] = [];
    const done: string[] = [];
    for (const [id, text] of dirty) {
      const [buildingId, key] = id.split("|");
      const result = await saveOne(latest, buildingId, key, text.trim()).catch(() => null);
      if (result?.ok) done.push(id);
      else {
        const error = result && !result.ok ? result.error : "failed";
        if (error === "stale" || error === "conflict") raced.push(id);
        bad[id] = error === "secret_like" ? c.secretLike : c.rowFailed;
      }
    }
    if (done.length) {
      onDrafts((prev) => omit(prev, done));
      onBases((prev) => omit(prev, done));
    }
    const failedIds = Object.keys(bad);
    if (!failedIds.length) {
      onDrafts({});
      onBases({});
      return ctx.advance(4, "saved");
    }
    const after = await reload();
    // 다시 읽어 바뀐 글이 보이면 고르기 안내가 뜬다 — 그때는 「저장하지 못했어요」를 겹쳐 쓰지 않는다.
    const choosing = raced.filter((id) => after && draftIsStale(bases[id] ?? "", itemOf(after, id)));
    // 다시 읽어도 빈칸이면 아직 시작 전인 답이 자리를 잡고 있다 — 여기서는 고칠 수 없다.
    const scheduled = raced.filter((id) => after && !choosing.includes(id) && !itemOf(after, id));
    for (const id of scheduled) bad[id] = c.scheduled;
    setErrors(omit(bad, choosing));
    goTo(failedIds);
    ctx.toast(choosing.length === failedIds.length ? c.chooseFirst : scheduled.length === failedIds.length ? c.scheduled : c.someFailed.replace("{n}", String(failedIds.length)), "error");
  }

  function copyTo() {
    if (!grid || !target || !copyReady) return;
    const from = Object.fromEntries(AI_SETUP_TOPIC_KEYS.map((k) => [k, drafts[draftKey(current, k)] ?? savedBody(current, k)]));
    const extra = copyTopics(grid, from, target, drafts);
    const n = Object.keys(extra).length;
    onDrafts((prev) => ({ ...prev, ...extra }));
    onBases((prev) => ({ ...prev, ...Object.fromEntries(Object.keys(extra).map((id) => [id, draftBase(null)])) }));
    ctx.toast(n ? c.copied.replace("{n}", String(n)) : c.copiedNone);
    setCopying(false);
    if (n) setActive(target);
    setTarget("");
  }

  const busy = ctx.saving;
  return (
    <StepFrame
      ctx={ctx}
      step={4}
      title={c.h}
      lead={grid && !grid.buildings.length ? c.leadOrg : c.lead.replace("{n}", String(total))}
      hint={grid ? (filled < total ? c.left.replace("{n}", String(total - filled)) : c.allDone) : null}
      skipLabel={Object.keys(drafts).length ? null : c.skip}
      primary={{ label: copy.next, onClick: () => void ctx.run(save), disabled: !grid }}
    >
      {!grid ? (
        failed ? (
          <Note title={c.loadFailed} error>
            <button type="button" className="gm-btn" onClick={() => void reload()}>
              {copy.retry}
            </button>
          </Note>
        ) : (
          <p className="as__muted" role="status">
            {copy.loading}
          </p>
        )
      ) : (
        <div className="as-topics">
          <nav className="as-blds" aria-label={c.buildingsAria}>
            {columns.map((b) => (
              <button
                key={b.id}
                type="button"
                aria-current={b.id === current ? "true" : undefined}
                onClick={() => {
                  setActive(b.id);
                  setCopying(false);
                }}
              >
                <span>{b.name}</span>
                <span>{c.count.replace("{n}", String(filledTopics(grid, b.id, drafts))).replace("{total}", String(total))}</span>
              </button>
            ))}
          </nav>
          <section aria-labelledby="as-topics-h">
            <div className="as-topics__head">
              <h2 id="as-topics-h">{columns.find((b) => b.id === current)?.name}</h2>
              <span className="as-langs">
                {grid.pendingCount > 0 ? (
                  <LinkButton href="/admin/ai-replies?view=queue" newTab>
                    {c.pending.replace("{n}", String(grid.pendingCount))}
                  </LinkButton>
                ) : null}
                {!readOnly && columns.length > 1 && !copying ? (
                  <button type="button" className="gm-btn" disabled={busy || !copyReady} title={copyReady ? undefined : c.copyWait} onClick={() => setCopying(true)}>
                    {c.copyFrom}
                  </button>
                ) : null}
              </span>
            </div>
            {copying ? (
              <div className="as-copy">
                {/* 긴 건물 이름은 버튼에서 줄어든다 — 올리면 전체가 보이게. */}
                <span title={columns.find((b) => b.id === target)?.name}>
                  <AdmDropdown
                    ariaLabel={c.copyTo}
                    placeholder={c.copyTo}
                    value={target}
                    searchable={columns.length > 8}
                    options={columns.filter((b) => b.id !== current).map((b) => ({ value: b.id, label: b.name }))}
                    onChange={setTarget}
                  />
                </span>
                <button type="button" className="gm-btn gm-btn--primary" disabled={!target || busy || !copyReady} onClick={copyTo}>
                  {c.copyDo}
                </button>
                <button type="button" className="gm-btn gm-btn--ghost" onClick={() => setCopying(false)}>
                  {c.cancel}
                </button>
                <p className="as__sub">{copyReady ? c.copyHelp : c.copyWait}</p>
              </div>
            ) : null}
            <div style={{ marginTop: 8 }}>
              {AI_SETUP_TOPIC_KEYS.map((key) => {
                const id = draftKey(current, key);
                const cell = topicCell(grid.items, key, current);
                const draft = drafts[id];
                const orgText = !cell.item && cell.org ? bodyOf(details[cell.org.id]) : "";
                const shown = cell.item ?? cell.org;
                const missed = Boolean(shown && !isRead(shown) && unread.includes(shown.id));
                const loading = Boolean(cell.item && !isRead(cell.item) && draft === undefined);
                const stale = Boolean(draft?.trim()) && draftIsStale(bases[id] ?? "", now(cell.item));
                const blank = cleared.includes(id) && cell.item !== null && !draft?.trim();
                const problem = stale ? (cell.item ? c.conflict : c.conflictGone) : blank ? c.cleared : missed ? c.cellFailed : errors[id];
                const source = cell.item?.source;
                const meta =
                  draft?.trim() ? c.srcDraft
                  : cell.item ? (source === "beds24_import" ? c.srcBeds24 : source === "past_conversation" ? c.srcPast : c.srcManual)
                  : cell.org ? c.srcOrg
                  : c.empty;
                const field = `as-topic-${key}`;
                return (
                  <div key={key} className="as-topic">
                    <label className="as-topic__label" htmlFor={field}>
                      {topicNames[key] ?? key}
                    </label>
                    <div>
                      <textarea
                        id={field}
                        className="as-text"
                        rows={2}
                        maxLength={2000}
                        value={draft ?? savedBody(current, key)}
                        placeholder={loading ? (missed ? "" : copy.loading) : orgText || (key === "wifi" ? c.phWifi : c.ph)}
                        readOnly={readOnly || loading || busy}
                        aria-invalid={stale || blank || errors[id] ? true : undefined}
                        aria-describedby={`${field}-meta`}
                        onChange={(e) => edit(key, e.target.value)}
                      />
                      <p id={`${field}-meta`} className={problem ? "as-error" : "as-topic__meta"} role={problem ? "alert" : undefined}>
                        {problem ?? meta}
                      </p>
                      {stale ? (
                        <div className="as-conflict">
                          {cell.item ? (
                            <>
                              <p className="as__sub">{c.conflictSaved}</p>
                              <p className="as-conflict__saved">{isRead(cell.item) ? savedBody(current, key) : missed ? c.cellFailed : copy.loading}</p>
                            </>
                          ) : null}
                          <div className="as-conflict__foot">
                            <button type="button" className="gm-btn" disabled={busy || readOnly} onClick={() => choose(key, false)}>
                              {cell.item ? c.useSaved : c.useSavedGone}
                            </button>
                            <button type="button" className="gm-btn" disabled={busy || readOnly || Boolean(cell.item && !isRead(cell.item))} onClick={() => choose(key, true)}>
                              {c.useMine}
                            </button>
                          </div>
                        </div>
                      ) : null}
                      {blank ? (
                        <div className="as-conflict__foot">
                          <button
                            type="button"
                            className="gm-btn"
                            disabled={busy}
                            onClick={() => {
                              drop(id);
                              setFocusId({ key });
                            }}
                          >
                            {c.restore}
                          </button>
                          <LinkButton href="/admin/ai-replies" newTab>
                            {c.clearedLink}
                          </LinkButton>
                        </div>
                      ) : null}
                      {!stale && !blank && errors[id] === c.scheduled ? (
                        <div className="as-conflict__foot">
                          <LinkButton href="/admin/ai-replies" newTab>
                            {c.clearedLink}
                          </LinkButton>
                        </div>
                      ) : null}
                      {missed ? (
                        <div className="as-conflict__foot">
                          <button
                            type="button"
                            className="gm-btn"
                            disabled={busy}
                            onClick={() => {
                              setUnread((prev) => prev.filter((k) => k !== shown?.id));
                              void reload();
                            }}
                          >
                            {copy.retry}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
            {readOnly ? null : <p className="as__sub">{c.note.replace("{lang}", languageName(baseLang, ctx.localeTag))}</p>}
          </section>
        </div>
      )}
    </StepFrame>
  );
}
