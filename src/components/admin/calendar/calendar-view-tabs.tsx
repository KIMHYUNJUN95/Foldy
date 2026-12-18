"use client";

import type { KeyboardEvent } from "react";

type ViewMode = "month" | "today" | "rooms" | "info";

type CalendarViewTabsProps = {
  tabs: readonly { key: ViewMode; label: string }[];
  activeView: ViewMode;
  label: string;
  onSelect: (key: ViewMode) => void;
};

export function CalendarViewTabs({ tabs, activeView, label, onSelect }: CalendarViewTabsProps) {
  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    let next: number;
    switch (event.key) {
      case "ArrowLeft":
        next = (index + tabs.length - 1) % tabs.length;
        break;
      case "ArrowRight":
        next = (index + 1) % tabs.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = tabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
    if (tabs[next].key !== activeView) onSelect(tabs[next].key);
  }

  return (
    <div className="lviews" role="tablist" aria-label={label} style={{ margin: 0 }}>
      {tabs.map((tab, index) => (
        <button
          aria-controls="calendar-view-panel"
          aria-selected={activeView === tab.key}
          className={activeView === tab.key ? "on" : ""}
          id={`calendar-tab-${tab.key}`}
          key={tab.key}
          onClick={() => onSelect(tab.key)}
          onKeyDown={(event) => move(event, index)}
          role="tab"
          tabIndex={activeView === tab.key ? 0 : -1}
          type="button"
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}
