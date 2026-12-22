import { afterEach, expect, it, vi } from "vitest";
import { queuePhoto } from "@/lib/photo-queue";
import { usePhotoSelection, compressImageFile } from "@/components/announcements/announcement-image-uploader";

const cleanup: Array<() => void> = [];
vi.mock("react", async load => ({
  ...await load<typeof import("react")>(),
  useState: (v: unknown) => [v, vi.fn()],
  useRef: (current: unknown) => ({ current }),
  useCallback: (fn: unknown) => fn,
  useEffect: (fn: () => () => void) => cleanup.push(fn()),
}));
afterEach(() => {
  cleanup.splice(0).forEach(fn => fn());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("실패 뒤에도 한 번에 한 장씩 처리한다", async () => {
  const calls: string[] = [];
  const first = queuePhoto(async () => {
    calls.push("start");
    await Promise.resolve();
    calls.push("end");
    throw Error("decode");
  });
  const second = queuePhoto(async () => calls.push("next"));
  await expect(first).rejects.toThrow("decode");
  await second;
  expect(calls).toEqual(["start", "end", "next"]);
});

it("추가 처리 중 지운 사진을 복원하지 않고 연속 선택을 보존한다", async () => {
  const onBusy = vi.fn();
  const onChange = vi.fn();
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  const selection = usePhotoSelection({
    maxImages: 5, errorTypeInvalid: "type", errorCountExceeded: "count", errorSizeExceeded: "size", onChange, onBusy,
  });
  const pick = (name: string) => selection.handlePickChange({
    target: { files: [new File([], name, { type: "image/gif" })] },
  } as unknown as React.ChangeEvent<HTMLInputElement>);
  await pick("A");
  const old = selection.itemsRef.current[0];
  const pending = [pick("B"), pick("C")];
  selection.removeItem(old.id);
  expect(revoke).toHaveBeenCalledWith(old.previewUrl);
  expect(onBusy).toHaveBeenLastCalledWith(true);
  await Promise.all(pending);
  expect(onBusy).toHaveBeenLastCalledWith(false);
  expect(selection.itemsRef.current.map(p => p.file.name)).toEqual(["B", "C"]);
  expect(onChange).toHaveBeenLastCalledWith(selection.itemsRef.current);
  cleanup.splice(0).forEach(fn => fn());
  expect(revoke).toHaveBeenCalledTimes(3);
});

it("그리기 실패에도 비트맵을 닫는다", async () => {
  const close = vi.fn();
  vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close }));
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({
    drawImage: () => { throw Error("draw"); },
  }) }) });
  await expect(compressImageFile(new File([], "x.png", { type: "image/png" }))).rejects.toThrow("draw");
  expect(close).toHaveBeenCalledOnce();
});

it("첫 원본이 깨졌으면 나머지 원본을 열지 않고 제출 잠금을 푼다", async () => {
  const decode = vi.fn().mockRejectedValue(Error("decode"));
  vi.stubGlobal("createImageBitmap", decode);
  vi.stubGlobal("document", { createElement: () => ({}) });
  const onBusy = vi.fn();
  const selection = usePhotoSelection({
    maxImages: 5, errorTypeInvalid: "type", errorCountExceeded: "count", errorSizeExceeded: "size", onBusy,
  });
  const files = ["a", "b"].map(name => new File([], name, { type: "image/png" }));
  await selection.handlePickChange({ target: { files } } as unknown as React.ChangeEvent<HTMLInputElement>);
  expect(decode).toHaveBeenCalledTimes(1);
  expect(onBusy.mock.calls).toEqual([[true], [false]]);
  expect(selection.itemsRef.current).toEqual([]);
});
