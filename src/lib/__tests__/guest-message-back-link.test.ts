import { beforeEach, expect, it, vi } from "vitest";
import { GuestMessageBackLink } from "@/components/guest-messages/guest-message-back-link";
import { LINK_TARGET_TYPES } from "@/lib/guest-messages/task-link-model";

const { lookup, update, cleanup } = vi.hoisted(() => ({
  lookup: vi.fn(), update: vi.fn(), cleanup: vi.fn(),
}));
vi.mock("@/actions/guest-message-tasks", () => ({ getGuestMessageLinkForTarget: lookup }));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("@/lib/i18n", () => ({ getDictionary: vi.fn() }));
vi.mock("react", () => ({
  useState: () => [null, update],
  useEffect: (start: () => () => void) => cleanup.mockImplementation(start()),
}));

beforeEach(() => { vi.clearAllMocks(); });

it.each(LINK_TARGET_TYPES)("%s 상세에서 대화 링크 요청이 끊기면 링크만 숨긴다", async targetType => {
  lookup.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  expect(GuestMessageBackLink({ targetType, targetId: "id", surface: "mobile", locale: "ko" })).toBeNull();
  await vi.waitFor(() => expect(update).toHaveBeenCalledWith(null));
});

it("이전 상세의 실패가 다음 상세의 링크를 지우지 않는다", async () => {
  lookup.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce({ ok: true, conversationId: "chat", guestName: null });
  const props = { targetType: "task", surface: "admin", locale: "ko" } as const;
  GuestMessageBackLink({ ...props, targetId: "old" });
  cleanup();
  GuestMessageBackLink({ ...props, targetId: "new" });
  await vi.waitFor(() => expect(update).toHaveBeenCalledWith({
    type: "task", id: "new", conversationId: "chat", guestName: null,
  }));
  expect(update).toHaveBeenCalledOnce();
});
