import { describe, expect, it } from "vitest";
import { inviteDaysLeft, inviteDaysLeftText, inviteState, splitInvitesByState } from "@/lib/invite-list";

const base = { is_active: true, used_count: 0, max_uses: 5, expires_at: null as string | null };
const NOW = Date.parse("2026-12-01T03:00:00Z");

describe("inviteState", () => {
  it("꺼 둠 > 다 씀 > 만료 > 쓰는 중", () => {
    expect(inviteState({ ...base, is_active: false, used_count: 5 }, NOW)).toBe("off");
    expect(inviteState({ ...base, used_count: 5 }, NOW)).toBe("used");
    expect(inviteState({ ...base, expires_at: "2026-11-30T00:00:00Z" }, NOW)).toBe("expired");
    expect(inviteState({ ...base, expires_at: "2026-12-05T00:00:00Z" }, NOW)).toBe("live");
    expect(inviteState(base, NOW)).toBe("live");
  });
});

describe("splitInvitesByState", () => {
  it("쓰는 중과 끝남을 나누고 순서를 지킨다", () => {
    const rows = [
      { id: "a", state: "off" as const },
      { id: "b", state: "live" as const },
      { id: "c", state: "expired" as const },
      { id: "d", state: "live" as const },
    ];
    const { live, ended } = splitInvitesByState(rows);
    expect(live.map((r) => r.id)).toEqual(["b", "d"]);
    expect(ended.map((r) => r.id)).toEqual(["a", "c"]);
  });
  it("끝난 코드가 0개면 ended 가 비어 있다", () => {
    expect(splitInvitesByState([{ state: "live" as const }]).ended).toEqual([]);
    expect(splitInvitesByState([]).live).toEqual([]);
  });
});

describe("inviteDaysLeft", () => {
  it("기한이 없으면 null", () => {
    expect(inviteDaysLeft(null, "2026-12-01")).toBeNull();
  });
  it("도쿄 날짜로 센다 — UTC 14:59 는 도쿄 23:59(같은 날), 15:00 은 다음 날", () => {
    expect(inviteDaysLeft("2026-12-01T14:59:00Z", "2026-12-01")).toBe(0);
    expect(inviteDaysLeft("2026-12-01T15:00:00Z", "2026-12-01")).toBe(1);
  });
  it("월 경계와 먼 기한", () => {
    expect(inviteDaysLeft("2026-12-31T00:00:00Z", "2026-11-30")).toBe(31);
  });
  it("지난 기한은 0 으로 막는다", () => {
    expect(inviteDaysLeft("2026-11-20T00:00:00Z", "2026-12-01")).toBe(0);
  });
});

describe("inviteDaysLeftText", () => {
  const copy = { daysLeft: "{n} day left|{n} days left", today: "Until today" };
  it("0 · 1 · 여러 날", () => {
    expect(inviteDaysLeftText(0, copy)).toBe("Until today");
    expect(inviteDaysLeftText(1, copy)).toBe("1 day left");
    expect(inviteDaysLeftText(6, copy)).toBe("6 days left");
  });
});
