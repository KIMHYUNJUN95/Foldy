import { afterEach, expect, it, vi } from "vitest";
import { AnnouncementImageUploader, type PreviewItem } from "@/components/announcements/announcement-image-uploader";
import { usePhotoUpload } from "@/components/requests/photo-upload-progress";
import { removeRequestImages, uploadRequestImageOne } from "@/components/requests/request-image-upload";

const stateOverrides: unknown[] = [];
const cleanup: Array<() => void> = [];
vi.mock("react", async (load) => ({
  ...await load<typeof import("react")>(),
  useRef: (current: unknown) => ({ current }),
  useCallback: (fn: unknown) => fn,
  useState: (value: unknown) => [stateOverrides.length ? stateOverrides.shift() : value, vi.fn()],
  useImperativeHandle: vi.fn(),
  useEffect: (fn: () => void | (() => void)) => {
    const dispose = fn();
    if (dispose) cleanup.push(dispose);
  },
}));
vi.mock("@/components/requests/request-image-upload", () => ({
  uploadRequestImageOne: vi.fn(),
  removeRequestImages: vi.fn(async () => {}),
}));

afterEach(() => {
  stateOverrides.length = 0;
  cleanup.splice(0).forEach(fn => fn());
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const items: PreviewItem[] = ["a", "b", "c"].map(id => ({
  id, file: new File([], id + ".gif", { type: "image/gif" }), previewUrl: id,
}));

it("다른 사진이 전송 중이면 재진입하지 않고 끝난 뒤 실패한 사진만 재시도한다", async () => {
  const upload = vi.mocked(uploadRequestImageOne);
  const pending = Promise.withResolvers<{ path: string; url: string }>();
  upload.mockRejectedValueOnce(Error()).mockReturnValueOnce(pending.promise).mockResolvedValue({ path: "a", url: "A" });
  const photos = usePhotoUpload("org", "order-images");
  const pair = items.slice(0, 2);
  const first = photos.run(pair);
  await Promise.resolve();
  const retry = photos.run(pair);
  pending.resolve({ path: "b", url: "B" });
  expect(await first).toBeNull();
  expect(await retry).toBeNull();
  expect(await photos.run(pair)).toEqual(["A", "B"]);
  expect(upload.mock.calls.map(([arg]) => arg.item.id)).toEqual(["a", "b", "a"]);
});

it("포기한 전송은 늦게 온 파일도 지우고 나머지 사진을 올리지 않는다", async () => {
  vi.mocked(uploadRequestImageOne).mockImplementation(async ({ item }) => ({ path: item.id, url: item.id }));
  const photos = usePhotoUpload("org", "lost-items");
  const first = photos.run(items);
  photos.abandon();
  expect(await first).toBeNull();
  expect(uploadRequestImageOne).toHaveBeenCalledTimes(2);
  expect(vi.mocked(removeRequestImages).mock.calls.flatMap(([paths]) => paths).sort()).toEqual(["a", "b"]);
});

function picker() {
  const { render } = AnnouncementImageUploader as unknown as {
    render: (props: object, ref: null) => { props: { children: { props: { onChange: (e: object) => Promise<void> } }[] } };
  };
  const input = render({ variant: "white", maxImages: 2 }, null).props.children.find(child => child?.props?.onChange)!;
  return (...files: File[]) => input.props.onChange({ target: { files } });
}

it("압축 중 추가 선택도 사진 한도를 지키고 미리 보기를 해제한다", async () => {
  const create = vi.spyOn(URL, "createObjectURL");
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  const pick = picker();
  await Promise.all([pick(items[0].file, items[1].file), pick(items[2].file)]);
  expect(create).toHaveBeenCalledTimes(2);
  cleanup.splice(0).forEach(fn => fn());
  expect(revoke).toHaveBeenCalledTimes(2);
});

it("일부 압축 실패 또는 창 닫기 뒤 미리보기를 만들지 않는다", async () => {
  const create = vi.spyOn(URL, "createObjectURL");
  vi.stubGlobal("createImageBitmap", async () => { throw Error(); });
  const pick = picker();
  await pick(items[0].file, new File([], "bad.png", { type: "image/png" }));
  const pending = pick(items[0].file);
  cleanup.splice(0).forEach(fn => fn());
  await pending;
  expect(create).not.toHaveBeenCalled();
});

it.each(["white", "default"])("%s 업로더는 압축 중이거나 사진이 있을 때만 임시 사진을 표시한다", variant => {
  const { render } = AnnouncementImageUploader as unknown as {
    render: (props: object, ref: null) => { props: { "data-photo-draft"?: string } };
  };
  const marker = (selected: PreviewItem[], compressing: boolean) => {
    stateOverrides.push(selected, null, compressing);
    return render({ variant }, null).props["data-photo-draft"];
  };
  expect(marker([], false)).toBeUndefined();
  expect(marker([], true)).toBe("true");
  expect(marker(items, false)).toBe("true");
  expect(marker([], false)).toBeUndefined();
});
