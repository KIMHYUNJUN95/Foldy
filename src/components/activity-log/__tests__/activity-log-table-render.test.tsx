import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ActivityLogTable, ActivityRow } from "@/components/activity-log/activity-log-table";
import type { ActivityView } from "@/components/activity-log/activity-log-format";
import { groupActivityRows } from "@/lib/activity-log-model";
import type { ActivityLogRow } from "@/lib/activity-log-query";
import { buildActivityDisplayRows } from "@/lib/activity-log-ui";
import { getDictionary } from "@/lib/i18n";

function makeRow(id: string, createdAt: string, field: string): ActivityLogRow {
  return {
    id,
    created_at: createdAt,
    actor_kind: "user",
    actor_user_id: "u1",
    actor_name: "Kim",
    system_source: null,
    feature: "reservations",
    action: "reservation.update",
    target_type: "reservation",
    target_id: null,
    target_label: "HM123",
    changes: [{ field, before: "a", after: "b" }],
    summary: null,
    result: "succeeded",
    error_code: null,
    group_key: "g1",
    required_capability: null,
    retention_class: "default",
    metadata: {},
    ip: null,
    user_agent: null,
  };
}

const rows = [
  makeRow("r1", "2026-12-08T05:00:03Z", "status"),
  makeRow("r2", "2026-12-08T05:00:02Z", "notes"),
  makeRow("r3", "2026-12-08T05:00:01Z", "guest_name"),
];
const groups = groupActivityRows(rows);

function viewFor(locale: "ko" | "ja" | "en"): ActivityView {
  return {
    d: getDictionary(locale).activityLog,
    buildingLabels: {},
    localeTag: locale,
    timeZone: "Asia/Tokyo",
    currencyCode: "JPY",
    statusLabels: {},
    salesCalendar: false,
  };
}

function render(locale: "ko" | "ja" | "en", expanded: ReadonlySet<string>, embedded = false) {
  const displayRows = buildActivityDisplayRows(groups, expanded, (iso) => iso.slice(0, 10));
  return renderToStaticMarkup(
    <ActivityLogTable
      activeId="r1"
      displayRows={displayRows}
      embedded={embedded}
      expanded={expanded}
      groups={groups}
      onNav={() => {}}
      onToggle={() => {}}
      open={false}
      userId="u1"
      view={viewFor(locale)}
    />,
  );
}

describe("ActivityLogTable rows", () => {
  it("줄은 memo 로 감싸 ↑↓ 때 고른 줄만 다시 그린다", () => {
    expect((ActivityRow as unknown as { $$typeof: symbol }).$$typeof).toBe(Symbol.for("react.memo"));
  });

  it("날짜 줄 · 접힌 대표 줄 · 고른 줄 표시", () => {
    const html = render("ko", new Set());
    expect(html).toContain('class="alg-day"');
    expect(html.match(/class="alg-row/g)).toHaveLength(1);
    expect(html).toContain('id="alg-r-r1"');
    expect(html).toMatch(/aria-selected="true"[^>]*data-active="true"/);
    expect(html).toContain('aria-expanded="false"');
    // 접힌 대표 줄의 「바뀐 내용」은 묶음 전체(3칸)를 센다.
    expect(html).toContain('<span class="alg-more">+');
  });

  it("펼치면 자식 줄 · 대표 줄은 자기 칸만", () => {
    const html = render("en", new Set([groups[0].key]));
    expect(html.match(/class="alg-row alg-row--child"/g)).toHaveLength(2);
    expect(html).toContain('aria-expanded="true"');
    expect(html).not.toContain('class="alg-more"');
  });

  it("폴드(embedded)는 줄인 열 + 대상 보조 줄", () => {
    const html = render("ja", new Set(), true);
    expect(html).toContain('class="alg-sub"');
    expect(html).not.toContain('class="alg-rs"');
    expect(html).not.toContain('data-col="feature"');
  });
});

describe("「유라로」 표시(57 §9)", () => {
  const yuraRow = { ...makeRow("y1", "2026-12-29T12:56:12Z", "status"), group_key: null, via: "yura" as const };
  const draw = (row: ActivityLogRow, embedded = false) =>
    renderToStaticMarkup(
      <ActivityLogTable
        activeId={null}
        displayRows={buildActivityDisplayRows(groupActivityRows([row]), new Set(), (iso) => iso.slice(0, 10))}
        embedded={embedded}
        expanded={new Set()}
        groups={groupActivityRows([row])}
        onNav={() => {}}
        onToggle={() => {}}
        open={false}
        userId="u1"
        view={viewFor("ko")}
      />,
    );

  it("PC 는 이름 옆, 폴드는 이름 아래 — 사람은 그대로다", () => {
    expect(draw(yuraRow)).toContain('Kim<span class="alg-via"> · 유라로</span>');
    expect(draw(yuraRow, true)).toContain('<span class="alg-sub">유라로</span>');
  });

  it("되돌리기는 「유라로 되돌림」, 화면에서 한 일에는 표시가 없다", () => {
    expect(draw({ ...yuraRow, via: "yura_undo" })).toContain("유라로 되돌림");
    expect(draw({ ...yuraRow, via: null })).not.toContain("유라");
  });
});
