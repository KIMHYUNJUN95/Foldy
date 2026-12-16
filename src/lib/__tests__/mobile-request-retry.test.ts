import { expect, it, vi } from "vitest";
import { redirect } from "next/navigation";
import { submitRequest } from "@/components/requests/submit-request";

it("연결 실패만 처리하고 같은 요청으로 다시 보낼 수 있다", async () => {
  const failure = vi.fn();
  const form = new FormData();
  form.set("id", "same-id");
  const save = vi.fn().mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(undefined);
  await submitRequest(save, form, failure);
  expect(failure).toHaveBeenCalledOnce();
  const retry = failure.mock.calls[0][0];
  expect(retry).toBe(form);
  await submitRequest(save, retry, failure);
  expect(failure).toHaveBeenCalledOnce();
  expect(save.mock.calls[1][0]).toBe(form);
});

it("로그인 및 완료 화면 이동은 가로채지 않는다", async () => {
  const failure = vi.fn();
  await expect(submitRequest(async () => redirect("/auth/login"), new FormData(), failure)).rejects.toThrow("NEXT_REDIRECT");
  expect(failure).not.toHaveBeenCalled();
});
