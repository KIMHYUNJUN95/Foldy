"use client";

// 대화 목록 — 즐겨찾기 · 최근 · 보관함 · 찾기. 고른 줄은 옅은 배경만(왼쪽 막대 없음).
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { YuraConversation, YuraSearchHit } from "@/lib/ai-yura/chat/chat-model";
import { YURA_CHAT_LIMITS } from "@/lib/ai-yura/chat/chat-model";
import type { Locale } from "@/lib/i18n";
import type { YuraChatDictionary } from "@/lib/yura-chat-i18n";
import { formatYuraWhen, groupYuraConversations, splitYuraSnippet } from "@/components/ai/yura-chat/yura-chat-model";
import { YcIcon, YcMenu, type YcMenuItem } from "@/components/ai/yura-chat/yura-chat-bits";

export type YuraListLoad = { status: "idle" | "loading" | "ready" | "error"; items: YuraConversation[]; nextCursor: string | null; more: boolean };

export type YuraSearchState = { status: "idle" | "loading" | "ready" | "error"; query: string; items: YuraSearchHit[] };

export type YuraRowAction = "favorite" | "archive" | "delete";

const Row = memo(function Row({
  item,
  selected,
  renaming,
  locale,
  timeZone,
  t,
  detail,
  onOpen,
  onAction,
  onRenameStart,
  onRenameEnd,
}: {
  item: YuraConversation;
  selected: boolean;
  renaming: boolean;
  locale: Locale;
  timeZone: string;
  t: YuraChatDictionary;
  detail?: ReactNode;
  onOpen: (id: string) => void;
  onAction: (action: YuraRowAction, item: YuraConversation) => void;
  onRenameStart: (id: string) => void;
  onRenameEnd: (item: YuraConversation, title: string | null) => void;
}) {
  const name = item.title.trim() || t.untitled;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const doneRef = useRef(false);

  useEffect(() => {
    if (!renaming) return;
    doneRef.current = false;
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, [renaming]);

  if (renaming) {
    const finish = (title: string | null) => {
      if (doneRef.current) return;
      doneRef.current = true;
      onRenameEnd(item, title);
    };
    return (
      <li className="yc-row" data-renaming="">
        <form
          className="yc-rename"
          onSubmit={(event) => {
            event.preventDefault();
            finish(inputRef.current?.value ?? null);
          }}
        >
          <input
            ref={inputRef}
            className="yc-rename__input"
            defaultValue={item.title}
            maxLength={YURA_CHAT_LIMITS.titleMax}
            aria-label={t.renameLabel}
            enterKeyHint="done"
            onBlur={(event) => finish(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              // 이름 바꾸기만 그만둔다 — 뒤의 시트 · 패널은 닫지 않는다.
              event.stopPropagation();
              event.nativeEvent.stopImmediatePropagation();
              finish(null);
            }}
          />
          <button type="submit" className="yc-rename__save" onPointerDown={(event) => event.preventDefault()}>
            {t.renameSave}
          </button>
        </form>
      </li>
    );
  }

  const items: YcMenuItem[] = [
    { key: "rename", label: t.rename, onSelect: () => onRenameStart(item.id) },
    { key: "favorite", label: item.favoritedAt ? t.favoriteOff : t.favoriteOn, onSelect: () => onAction("favorite", item) },
    { key: "archive", label: item.archivedAt ? t.archiveOff : t.archiveOn, onSelect: () => onAction("archive", item) },
    { danger: true, key: "delete", label: t.remove, onSelect: () => onAction("delete", item) },
  ];

  return (
    <li className="yc-row" data-selected={selected ? "" : undefined}>
      <button type="button" className="yc-row__open" aria-current={selected ? "true" : undefined} onClick={() => onOpen(item.id)}>
        <span className="yc-row__title">
          {item.favoritedAt ? (
            <span className="yc-row__star" role="img" aria-label={t.favoriteMark}>
              <YcIcon.star on />
            </span>
          ) : null}
          <span className="yc-row__name">{name}</span>
        </span>
        {detail}
        <time className="yc-row__when" dateTime={item.lastMessageAt}>
          {formatYuraWhen(item.lastMessageAt, locale, timeZone)}
        </time>
      </button>
      <YcMenu label={t.rowMenu.replace("{name}", name)} items={items} className="yc-icon-btn yc-row__more">
        <YcIcon.more />
      </YcMenu>
    </li>
  );
});

export function YuraList({
  t,
  locale,
  timeZone,
  active,
  archived,
  search,
  showArchive,
  currentId,
  onShowArchive,
  onSearch,
  onOpen,
  onAction,
  onRename,
  onMore,
  onRetry,
  onRetrySearch,
}: {
  t: YuraChatDictionary;
  locale: Locale;
  /** 회사 시간대 — 줄의 시각을 이 시간대로 적는다. */
  timeZone: string;
  active: YuraListLoad;
  archived: YuraListLoad;
  search: YuraSearchState;
  showArchive: boolean;
  currentId: string | null;
  onShowArchive: (show: boolean) => void;
  onSearch: (query: string) => void;
  onOpen: (id: string) => void;
  onAction: (action: YuraRowAction, item: YuraConversation) => void;
  onRename: (item: YuraConversation, title: string) => void;
  onMore: () => void;
  onRetry: () => void;
  onRetrySearch: () => void;
}) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const searching = search.query.trim() !== "";
  const source = showArchive ? archived : active;

  // 줄(memo)에 넘기는 것은 모두 같은 참조로 — 답이 흐르는 동안 목록 줄을 다시 그리지 않는다(부모도 onOpen · onAction · onRename 을 고정한다).
  const onRenameEnd = useCallback(
    (item: YuraConversation, title: string | null) => {
      setRenamingId(null);
      const next = title?.trim();
      if (next && next !== item.title) onRename(item, next);
    },
    [onRename],
  );
  const rowProps = { locale, onAction, timeZone, onOpen, onRenameEnd, onRenameStart: setRenamingId, t };

  const rows = (items: readonly YuraConversation[]) =>
    items.map((item) => (
      <Row key={item.id} item={item} selected={item.id === currentId} renaming={item.id === renamingId} {...rowProps} />
    ));

  let body: ReactNode;
  if (searching) {
    body =
      search.status === "error" ? (
        <div className="yc-list__note">
          <p>{t.loadFailed}</p>
          <button type="button" className="yc-btn" onClick={onRetrySearch}>
            {t.retry}
          </button>
        </div>
      ) : search.status === "ready" && search.items.length === 0 ? (
        <p className="yc-list__note">{t.searchEmpty}</p>
      ) : search.items.length === 0 ? (
        <p className="yc-list__note" role="status">
          {t.loading}
        </p>
      ) : (
        <ul className="yc-rows" data-stale={search.status === "loading" ? "" : undefined}>
          {search.items.map((hit) => {
            const [before, match, after] = splitYuraSnippet(hit.snippet ?? "", search.query);
            return (
              <Row
                key={hit.id}
                item={hit}
                selected={hit.id === currentId}
                renaming={hit.id === renamingId}
                {...rowProps}
                detail={
                  hit.snippet ? (
                    <span className="yc-row__snippet">
                      {before}
                      {match ? <mark>{match}</mark> : null}
                      {after}
                    </span>
                  ) : hit.titleHit ? (
                    <span className="yc-row__snippet">{t.searchTitleHit}</span>
                  ) : null
                }
              />
            );
          })}
        </ul>
      );
  } else if (source.status === "error") {
    body = (
      <div className="yc-list__note">
        <p>{t.loadFailed}</p>
        <button type="button" className="yc-btn" onClick={onRetry}>
          {t.retry}
        </button>
      </div>
    );
  } else if (source.status !== "ready") {
    body = (
      <p className="yc-list__note" role="status">
        {t.loading}
      </p>
    );
  } else if (source.items.length === 0) {
    body = <p className="yc-list__note">{showArchive ? t.archiveEmpty : t.listEmpty}</p>;
  } else {
    const groups = showArchive ? null : groupYuraConversations(source.items);
    body = (
      <>
        {groups ? (
          <>
            {groups.favorites.length > 0 ? (
              <section aria-label={t.sectionFavorites}>
                <h3 className="yc-list__sec">{t.sectionFavorites}</h3>
                <ul className="yc-rows">{rows(groups.favorites)}</ul>
              </section>
            ) : null}
            {groups.recent.length > 0 ? (
              <section aria-label={t.sectionRecent}>
                <h3 className="yc-list__sec">{t.sectionRecent}</h3>
                <ul className="yc-rows">{rows(groups.recent)}</ul>
              </section>
            ) : null}
          </>
        ) : (
          <ul className="yc-rows" aria-label={t.archive}>
            {rows(source.items)}
          </ul>
        )}
        {source.nextCursor ? (
          <div className="yc-list__more">
            <button type="button" className="yc-btn" disabled={source.more} onClick={onMore}>
              {t.loadMore}
            </button>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <nav className="yc-list" aria-label={t.listLabel}>
      <div className="yc-search">
        <YcIcon.search />
        <input
          className="yc-search__input"
          type="search"
          value={search.query}
          maxLength={YURA_CHAT_LIMITS.queryMax}
          placeholder={t.searchPlaceholder}
          aria-label={t.searchLabel}
          enterKeyHint="search"
          autoComplete="off"
          onChange={(event) => onSearch(event.target.value)}
        />
        {search.query ? (
          <button type="button" className="yc-search__clear" aria-label={t.searchClear} onClick={() => onSearch("")}>
            <YcIcon.close />
          </button>
        ) : null}
      </div>
      <div className="yc-list__scroll">
        {searching ? null : showArchive ? (
          <button type="button" className="yc-list__nav" data-back="" onClick={() => onShowArchive(false)}>
            <YcIcon.chevron />
            <span>{t.archiveBack}</span>
          </button>
        ) : null}
        {body}
        {searching || showArchive ? null : (
          <button type="button" className="yc-list__nav" onClick={() => onShowArchive(true)}>
            <YcIcon.archive />
            <span>{t.archive}</span>
            <YcIcon.chevron />
          </button>
        )}
      </div>
    </nav>
  );
}
