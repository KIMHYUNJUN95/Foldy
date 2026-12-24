"use client";

// 공지 작성 · 수정 — 화이트 리디자인(2026-10-15, 시안 NoticeNew-PC). 모달 대신 목록 자리에 펼치는 작성 화면.
// 왼쪽은 제목 · 본문 · 사진(≤5), 오른쪽은 게시 설정(대상 · 중요 · 고정 · 팝업 + 끝나는 날)과 저장 버튼.
// 사진은 저장할 때 브라우저에서 Storage 로 바로 올리고(Server Action 크기 제한 우회) URL 만 액션에 넘긴다.
// docs/product/11-announcement-workflow.md → Composer / Edit Flow 참고.
import { startTransition, useEffect, useRef, useState, useTransition } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { ChevronLeft, Plus, X } from "lucide-react";
import { AdmDropdown, type AdmOption } from "@/components/admin/shared/adm-dropdown";
import { AdminDatePicker } from "@/components/admin/shared/admin-date-picker";
import {
  cleanupAnnouncementImagePaths,
  countAnnouncementRecipients,
  saveAnnouncementConsole,
} from "@/app/admin/announcements/actions";
import { compressImageFile } from "@/components/announcements/announcement-image-uploader";
import { ORG_TIERS, type OrgTier } from "@/config/capabilities";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";
import { requireStoragePublicObjectUrl } from "@/lib/storage-public-url";
import { RequestImage } from "@/components/request-image";
import { haptic } from "@/lib/haptics";
import {
  pickInitialAnnouncementOrg,
  tokyoDateKey,
  tokyoTimeHm,
} from "@/lib/announcement-display";
import type { AnnouncementWhiteCopy } from "@/lib/announcement-i18n";
import type { AdminAnnouncementVM } from "@/lib/admin-announcements";
import { EMPLOYMENT_TYPES, announcementTargetsEqual } from "@/lib/announcement-target";
import { announcementTargetRule, type TargetLabelCopy } from "@/lib/announcement-target-label";
import type { EmploymentType } from "@/lib/attendance";
import { MultiSelectMenu, type MultiSelectOption } from "@/components/shared/multi-select-menu";
import { SegmentedControl } from "@/components/shared/segmented-control";
import type { AnnCopy } from "./announcements-console-shared";

const BUCKET = "announcement-images";
const MAX_IMAGES = 5;
const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED_TYPES = ["image/gif", "image/jpeg", "image/png", "image/webp"];

type NewImage = { id: string; file: File; previewUrl: string };

function fileExtension(file: File): string {
  const ext = file.name.split(".").pop()?.toLowerCase();
  if (ext && /^[a-z0-9]+$/.test(ext)) return ext;
  return file.type.split("/")[1] ?? "jpg";
}

export type AnnouncementSaveOutcome =
  | { kind: "saved" }
  /** 응답을 못 받았다 — 저장됐을 수도, 안 됐을 수도 있다. */
  | { kind: "unknown" }
  | { kind: "upload_failed" }
  /** 앞선 저장이 아직 도는 중이라 이번 호출은 아무것도 하지 않았다. */
  | { kind: "ignored" }
  /** 서버가 분명히 거절했다. `afterUnknown` = 앞서 응답을 못 받은 저장이 있었다(그 저장이 들어갔을 수 있다). */
  | { kind: "rejected"; error: string; afterUnknown: boolean };

type AnnouncementSaveRunInput = {
  organizationId: string;
  images: readonly { id: string; file: File }[];
  upload: (path: string, file: File) => Promise<string>;
  save: (announcementId: string, uploadedUrls: string[]) => Promise<{ ok: true } | { ok: false; error: string }>;
  cleanup: (announcementId: string, paths: string[]) => void;
};

/**
 * 작성 창 하나의 저장 묶음(2026-12-24) — 공지 id 하나와 「이미 올린 사진」 기억을 창이 열려 있는 동안 들고 있다.
 * - 응답이 사라지면(`save` 가 던짐) `unknown`: 올린 사진을 지우지 않고 기억한다. 다시 누르면 같은 id · 같은 사진 주소로 보낸다
 *   (서버는 같은 id 의 새 공지 요청을 「다시 온 요청」으로 판정한다 — `saveAnnouncementConsole` 의 `isNew`).
 * - 서버가 분명히 거절하면 올린 사진을 정리하고 기억을 비운다 — 지운 주소를 다음에 다시 쓰지 않는다.
 * - 그사이 뺀 사진은 저장이 확인된 뒤에 정리한다(그 전에는 저장된 공지가 쓰고 있을 수 있다).
 * 화면 상태를 만지지 않는 순수한 판정이라 시험은 이 함수로 한다(__tests__/announcement-composer-resend.test.tsx).
 */
export function createAnnouncementSaveSession(
  announcementId: string,
  makeKey: () => string = () => crypto.randomUUID(),
) {
  const uploaded = new Map<string, { path: string; url: string }>();
  let unknown = false;
  let running = false;

  async function attempt(input: AnnouncementSaveRunInput): Promise<AnnouncementSaveOutcome> {
    const cleanup = (paths: string[]) => {
      if (paths.length > 0) input.cleanup(announcementId, paths);
    };
    const fresh: string[] = [];
    try {
      for (const image of input.images) {
        if (uploaded.has(image.id)) continue;
        const path = `${input.organizationId}/${announcementId}/${makeKey()}.${fileExtension(image.file)}`;
        const url = await input.upload(path, image.file);
        uploaded.set(image.id, { path, url });
        fresh.push(image.id);
      }
    } catch {
      // 이번에 올린 것만 지운다 — 앞서 응답을 못 받은 저장이 쓴 사진은 건드리지 않는다.
      cleanup(fresh.map((id) => uploaded.get(id)!.path));
      for (const id of fresh) uploaded.delete(id);
      return { kind: "upload_failed" };
    }

    const sent = input.images.map((image) => uploaded.get(image.id)!);
    let result: { ok: true } | { ok: false; error: string };
    try {
      result = await input.save(
        announcementId,
        sent.map((entry) => entry.url),
      );
    } catch (error) {
      // 서버 액션이 redirect 하면 Next 가 이동용 오류로 거절한다(server-action-reducer) — 삼키면 이동이 막히니 다시 던진다.
      unstable_rethrow(error);
      unknown = true;
      return { kind: "unknown" };
    }

    const afterUnknown = unknown;
    unknown = false;
    const sentPaths = new Set(sent.map((entry) => entry.path));
    const all = [...uploaded.values()].map((entry) => entry.path);
    uploaded.clear();
    if (result.ok) {
      cleanup(all.filter((path) => !sentPaths.has(path)));
      return { kind: "saved" };
    }
    // 저장이 안 됐으면 올린 사진은 어디서도 가리키지 않는다 — 지운다(2026-11-12). 앞선 저장이 들어가 쓰고 있는 사진이
    // 섞여 있으면 서버(`cleanupAnnouncementImagePaths`)가 요청을 통째로 거절해 아무것도 지우지 않는다.
    cleanup(all);
    return { kind: "rejected", error: result.error, afterUnknown };
  }

  return {
    announcementId,
    resultUnknown: () => unknown,
    async run(input: AnnouncementSaveRunInput): Promise<AnnouncementSaveOutcome> {
      // 한 번에 하나만 — 겹치면 같은 사진을 두 번 올리거나 기억이 엇갈린다.
      if (running) return { kind: "ignored" };
      running = true;
      try {
        return await attempt(input);
      } finally {
        running = false;
      }
    },
  };
}

export function AnnouncementComposer({
  item,
  w,
  t,
  localeTag,
  labelCopy,
  organizations,
  currentOrgId,
  teams,
  teamsOrganizationId,
  onClose,
  onSaved,
}: {
  /** 없으면 새 공지. */
  item: AdminAnnouncementVM | null;
  w: AnnouncementWhiteCopy;
  t: AnnCopy;
  localeTag: string;
  /** 대상 규칙 문장 · 칸 이름 글자(공지 사전 + 기본 팀 이름). */
  labelCopy: TargetLabelCopy;
  organizations: { id: string; name: string }[];
  /** 지금 보고 있는 조직(플랫폼 관리자는 null) — 새 공지의 처음 조직. */
  currentOrgId: string | null;
  /** 지금 회사의 팀(이름은 보는 사람 언어) — 팀 칸 메뉴. */
  teams: { id: string; label: string }[];
  /** `teams` 가 속한 회사. 다른 회사를 고르면 팀 칸을 막는다. */
  teamsOrganizationId: string | null;
  onClose: () => void;
  onSaved: (published: boolean) => void;
}) {
  const isNew = item === null;
  // 새 공지의 id 는 작성 창이 열릴 때 한 번만 만든다 — 응답이 사라져 다시 눌러도 같은 공지로 간다(2026-12-24).
  const [saveSession] = useState(() => createAnnouncementSaveSession(item?.id ?? crypto.randomUUID()));
  // 저장 응답을 못 받은 상태 — 저장됐을 수도 있다. 회사를 못 바꾸게 하고(사진 경로 · id 가 그 회사 것), 나가면 목록을 새로 읽는다.
  const [resultUnknown, setResultUnknown] = useState(false);
  const router = useRouter();
  // 게시 중인 공지를 고칠 때는 게시 상태 그대로 「저장」만 — 초안으로 내리는 건 패널의 「초안으로」가 맡는다.
  const editingLive = item?.status === "published";
  // 새 공지는 지금 보고 있는 조직에서 시작한다. 지금 조직이 없으면(플랫폼 관리자) 비워 두고 고르게 한다(2026-11-20).
  const [org, setOrg] = useState(() => item?.organizationId ?? pickInitialAnnouncementOrg(organizations, currentOrgId));
  const [title, setTitle] = useState(item?.title ?? "");
  const [body, setBody] = useState(item?.content ?? "");
  const [scope, setScope] = useState<"everyone" | "roles">(item?.targetScope ?? "everyone");
  // J5 ⑤ — 단계 · 고용 형태 · 팀 세 칸. 칸 안은 「또는」, 칸끼리는 「이면서」(빈 칸 = 상관없음).
  const [tiers, setTiers] = useState<OrgTier[]>(item?.targetTiers ?? []);
  const [employmentTypes, setEmploymentTypes] = useState<EmploymentType[]>(item?.targetEmploymentTypes ?? []);
  const [teamIds, setTeamIds] = useState<string[]>(item?.targetTeamIds ?? []);
  const [important, setImportant] = useState(item?.isImportant ?? false);
  const [pinned, setPinned] = useState(item?.isPinned ?? false);
  const [popup, setPopup] = useState(item?.popup ?? false);
  // `popup_until` 은 UTC 시각으로 저장되고, 화면은 도쿄 날짜를 고친다. 시각은 원래 값(없으면 23:59)을 지킨다.
  const [popupDate, setPopupDate] = useState(() => tokyoDateKey(item?.popupUntil ?? null));
  const popupTime = tokyoTimeHm(item?.popupUntil ?? null) || "23:59";
  const [existingImages, setExistingImages] = useState<string[]>(item?.images ?? []);
  const [newImages, setNewImages] = useState<NewImage[]>([]);
  const [error, setError] = useState<string | null>(null);
  // 칸 하나의 문제면 그 칸 바로 아래에 보여 주고 칸을 빨갛게 — 화면 맨 아래 한 줄은 놓치기 쉬웠다(2026-11-20).
  const [errorField, setErrorField] = useState<"org" | "title" | "body" | null>(null);
  const fail = (message: string, field: "org" | "title" | "body" | null = null) => {
    setErrorField(message ? field : null);
    setError(message || null);
  };
  const clearError = () => fail("");
  const [savingAs, setSavingAs] = useState<"draft" | "published" | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [pending, startServerTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [leaving, setLeaving] = useState(false);
  const busy = pending || uploading;
  const photosBusy = busy || compressing;
  const totalImages = existingImages.length + newImages.length;
  // 처음 값에서 하나라도 바뀌었으면 나갈 때 묻는다.
  const dirty =
    title !== (item?.title ?? "") ||
    body !== (item?.content ?? "") ||
    compressing || newImages.length > 0 ||
    existingImages.length !== (item?.images.length ?? 0) ||
    scope !== (item?.targetScope ?? "everyone") ||
    tiers.join() !== (item?.targetTiers ?? []).join() ||
    employmentTypes.join() !== (item?.targetEmploymentTypes ?? []).join() ||
    teamIds.join() !== (item?.targetTeamIds ?? []).join() ||
    important !== (item?.isImportant ?? false) ||
    pinned !== (item?.isPinned ?? false) ||
    popup !== (item?.popup ?? false) ||
    popupDate !== tokyoDateKey(item?.popupUntil ?? null);

  useEffect(() => {
    if (!dirty || savingAs) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty, savingAs]);

  // 저장됐는지 모르는 채로 나가면 목록을 새로 읽는다 — 저장된 공지가 있으면 바로 보이게.
  const close = () => {
    if (resultUnknown) router.refresh();
    onClose();
  };
  const leave = () => (dirty || resultUnknown ? setLeaving(true) : close());

  useEffect(() => {
    if (isNew) titleRef.current?.focus();
  }, [isNew]);

  // 미리보기 주소는 화면을 떠날 때 돌려준다.
  const previews = useRef(new Set<string>());
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const urls = previews.current;
    return () => {
      mounted.current = false;
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  // 팀 칸 메뉴 — 지금 회사의 팀 + 이 공지에 이미 걸린 지워진 팀(다시 고를 수 없어 「빼기」만). 다른 회사를 고르면 팀 칸을 막는다.
  const teamsUsable = org !== "" && org === teamsOrganizationId;
  // 이미 뺀 지워진 팀은 메뉴에서도 없앤다(다시 고를 수 없으니 남겨 둘 까닭이 없다). 이름 없는 id 도 「(삭제된 팀)」 줄로 들어온다.
  const deletedTeams = (item?.targetTeams ?? []).filter((team) => team.deleted && teamIds.includes(team.id));
  const teamOptions: MultiSelectOption[] = teamsUsable
    ? [
        ...teams.map((team) => ({ value: team.id, label: team.label })),
        // 태그는 붙이지 않는다 — 줄 이름이 이미 「(삭제됨) 이름」 · 「(삭제된 팀)」이라 같은 말이 두 번 된다.
        ...deletedTeams.map((team) => ({ value: team.id, label: team.label, removeOnly: true })),
      ]
    : [];
  const pickedTeamIds = teamsUsable ? teamIds.filter((id) => teamOptions.some((o) => o.value === id)) : [];
  const pickedTeams = pickedTeamIds.map((id) => {
    const option = teamOptions.find((o) => o.value === id)!;
    return { id, label: option.label, deleted: Boolean(option.removeOnly) };
  });
  const hasDeletedPicked = pickedTeams.some((team) => team.deleted);
  const tierOptions: MultiSelectOption[] = ORG_TIERS.map((tier) => ({ value: tier, label: tier === "admin" ? w.oTierAdmin : tier === "manager" ? w.oTierManager : w.oTierStaff }));
  const empOptions: MultiSelectOption[] = EMPLOYMENT_TYPES.map((type) => ({ value: type, label: type === "hourly" ? w.oEmpHourly : w.oEmpSalaried }));
  const nothingPicked = scope === "roles" && tiers.length === 0 && employmentTypes.length === 0 && pickedTeamIds.length === 0;
  const rule = scope === "roles" ? announcementTargetRule({ tiers, employmentTypes }, pickedTeams, labelCopy) : "";

  // 「n명에게 보내요」 — 서버(RPC count_announcement_recipients)가 센다. 250ms 묶어 한 번, 늦게 온 옛 답은 버린다.
  // 쓴 사람은 뺀다(수정이면 원래 쓴 사람, 새 공지면 나) — 게시 뒤 패널 분모(targetTotal)와 같은 규칙.
  const [count, setCount] = useState<{ key: string; value: number | null; failed: boolean } | null>(null);
  const countSeq = useRef(0);
  const countKey = nothingPicked || !org ? "" : [org, scope, tiers.join(), employmentTypes.join(), pickedTeamIds.join()].join("|");
  useEffect(() => {
    if (!countKey) return;
    const seq = ++countSeq.current;
    const timer = window.setTimeout(() => {
      void countAnnouncementRecipients({
        organizationId: org,
        targetScope: scope,
        targetTiers: scope === "roles" ? tiers : [],
        targetEmploymentTypes: scope === "roles" ? employmentTypes : [],
        targetTeamIds: scope === "roles" ? pickedTeamIds : [],
        announcementId: item?.id ?? null,
      })
        .then((result) => {
          if (seq !== countSeq.current) return;
          setCount(result.ok ? { key: countKey, value: result.count, failed: false } : { key: countKey, value: null, failed: true });
        })
        .catch(() => {
          if (seq === countSeq.current) setCount({ key: countKey, value: null, failed: true });
        });
    }, 250);
    return () => window.clearTimeout(timer);
    // countKey 가 세 칸 · 회사 · 범위를 모두 담는다 — 배열 자체를 넣으면 매번 다시 센다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countKey]);
  const countFresh = count !== null && count.key === countKey;
  const zeroRecipients = countFresh && count.value === 0;
  // 바뀌는 동안은 옛 숫자를 흐리게 둔다(빈 줄로 깜빡이지 않게).
  const countText = nothingPicked
    ? w.tgtNeedOne
    : countFresh && count.failed
      ? w.tgtCountFail
      : zeroRecipients
        ? w.tgtZero
        : count?.value != null
          ? (count.value === 1 ? w.tgtCountOne : w.tgtCount).replace("{n}", String(count.value))
          : "\u00a0";
  // 보내기를 막는 경우 — 고른 칸 없음(단추 아래에도 같은 글자) · 받을 사람 0명(안내는 수 줄에 한 번만) ·
  // 수가 아직 새 조건을 못 따라옴(흐린 옛 숫자) · 세기 실패. 서버도 게시 때 다시 세어 0명 · 실패면 거절한다.
  // 회사를 아직 안 골랐으면(countKey 빈 값) 막지 않는다 — 누르면 「회사를 골라 주세요」가 그 칸에 뜬다.
  const countPending = countKey !== "" && (!countFresh || count.failed);
  // 게시 중 공지를 대상 그대로 고치면(본문 · 제목만) 서버가 다시 세지 않는다 — 여기서도 0명 · 세는 중으로 막지 않는다(J5 ⑤ 고치기 2).
  const keepsLiveTarget =
    editingLive &&
    item != null &&
    announcementTargetsEqual(
      { scope, tiers, employmentTypes, teamIds: scope === "roles" ? pickedTeamIds : [] },
      { scope: item.targetScope, tiers: item.targetTiers, employmentTypes: item.targetEmploymentTypes, teamIds: item.targetTeamIds },
    );
  const publishBlocked = nothingPicked || (!keepsLiveTarget && (zeroRecipients || countPending));

  const orgOptions: AdmOption[] = organizations.map((o) => ({ value: o.id, label: o.name }));

  async function handlePick(event: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (photosBusy || picked.length === 0) return;
    if (picked.some((f) => !ALLOWED_TYPES.includes(f.type))) return fail(t.fImgBadType);
    if (totalImages + picked.length > MAX_IMAGES) return fail(t.fImgTooMany);
    if (picked.some((f) => f.size > MAX_BYTES)) return fail(t.fImgTooLarge);
    clearError();
    setCompressing(true);
    try {
      const files = await Promise.all(picked.map((file) => compressImageFile(file)));
      if (!mounted.current) return;
      const items = files.map((file) => {
        const previewUrl = URL.createObjectURL(file);
        previews.current.add(previewUrl);
        return { id: crypto.randomUUID(), file, previewUrl };
      });
      setNewImages((prev) => [...prev, ...items]);
    } catch {
      if (mounted.current) fail(t.fImgBadType);
    } finally {
      if (mounted.current) setCompressing(false);
    }
  }

  function removeNew(id: string) {
    const target = newImages.find((image) => image.id === id);
    if (target && previews.current.delete(target.previewUrl)) URL.revokeObjectURL(target.previewUrl);
    setNewImages((prev) => prev.filter((image) => image.id !== id));
  }

  async function submit(status: "draft" | "published") {
    if (photosBusy) return;
    const trimmedTitle = title.trim();
    const trimmedBody = body.trim();
    if (isNew && !org) return fail(t.vOrgRequired, "org");
    if (!trimmedTitle) {
      titleRef.current?.focus();
      return fail(t.vTitleRequired, "title");
    }
    if (!trimmedBody) {
      bodyRef.current?.focus();
      return fail(t.vBodyRequired, "body");
    }
    if (nothingPicked) return fail(w.tgtNeedOne);
    clearError();
    setSavingAs(status);

    const targetOrg = item?.organizationId ?? org;
    // 고른 값은 도쿄 날짜라 +09:00 을 붙여 보낸다(붙이지 않으면 서버 시간대로 읽혀 9시간 밀린다).
    const popupUntil = popup && popupDate ? `${popupDate}T${popupTime}:00+09:00` : null;
    if (newImages.length > 0) setUploading(true);

    startServerTransition(async () => {
      const outcome = await saveSession.run({
        organizationId: targetOrg,
        images: newImages,
        upload: async (path, file) => {
          // 저장용 표준 주소를 올리기 전에 만든다(기준 주소가 없으면 올리지 않고 실패, PMS 0-F). 버킷은 비공개 — 화면은 requestImageSrc() 가 /api/announcement-images 로 연다.
          const url = requireStoragePublicObjectUrl(BUCKET, path);
          const { error: uploadError } = await getSupabaseBrowserClient()
            .storage.from(BUCKET)
            .upload(path, file, { contentType: file.type, upsert: false });
          if (uploadError) throw uploadError;
          return url;
        },
        save: (announcementId, uploadedUrls) => {
          setUploading(false);
          return saveAnnouncementConsole({
            announcementId,
            isNew,
            organizationId: targetOrg,
            title: trimmedTitle,
            content: trimmedBody,
            status,
            targetScope: scope,
            targetTiers: scope === "roles" ? tiers : [],
            targetEmploymentTypes: scope === "roles" ? employmentTypes : [],
            targetTeamIds: scope === "roles" ? pickedTeamIds : [],
            // 사용자가 직접 뺀 원래 팀 — 서버는 이 밖에서 사라진 원래 팀이 있으면 거절한다(몰래 대상이 넓어지지 않게).
            removedTargetTeamIds: (item?.targetTeamIds ?? []).filter((id) => !teamIds.includes(id)),
            imageUrls: [...existingImages, ...uploadedUrls],
            isImportant: important,
            isPinned: pinned,
            showPopup: popup,
            popupUntil,
            expectedUpdatedAt: item?.updatedAt ?? null,
          });
        },
        cleanup: (announcementId, paths) => {
          startTransition(async () => {
            await cleanupAnnouncementImagePaths(announcementId, paths);
          });
        },
      });
      if (outcome.kind === "ignored") return;
      setUploading(false);
      setSavingAs(null);
      setResultUnknown(saveSession.resultUnknown());
      if (outcome.kind === "saved") {
        haptic("success");
        onSaved(status === "published");
        return;
      }
      haptic("error");
      if (outcome.kind === "unknown") {
        // 응답이 사라졌다 — 저장됐을 수도 있다. 글 · 사진 · 대상은 그대로 두고, 다시 누르면 같은 공지로 이어서 저장된다(2026-12-24).
        fail(w.vSaveUnknown);
      } else if (outcome.kind === "upload_failed") {
        fail(t.errProcess);
      } else {
        fail(
          outcome.error === "conflict"
            ? outcome.afterUnknown
              ? w.vSavedMaybe
              : t.errConflict
            : outcome.error === "invalid_target"
              ? w.vTargetInvalid
              : outcome.error === "no_recipients"
                ? w.vNoRecipients
                : outcome.error === "count_failed"
                  ? w.vCountFailed
                  : t.errProcess,
        );
      }
    });
  }

  const sw = (on: boolean, label: string, sub: string, onToggle: () => void) => (
    <div className="anw-swrow">
      <span className="anw-swrow__t">
        <b>{label}</b>
        <span>{sub}</span>
      </span>
      <button type="button" role="switch" aria-checked={on} aria-label={label} className={`anw-sw${on ? " on" : ""}`} onClick={onToggle} disabled={busy}>
        <i />
      </button>
    </div>
  );

  const busyLabel = compressing ? w.preparingPhotos : uploading ? w.uploading : w.saving;
  const fieldError = (field: "org" | "title" | "body") =>
    error && errorField === field ? (
      <span className="anw-err" id={`anw-err-${field}`} role="alert">
        {error}
      </span>
    ) : null;

  return (
    <div className="anw-cmp">
      <div className="anw-cmp__main">
        <button type="button" className="anw-back" onClick={leave} disabled={busy}>
          <ChevronLeft aria-hidden="true" />
          {w.back}
        </button>
        <h2 className="anw-cmp__t">{isNew ? w.newTitle : w.editTitle}</h2>

        {isNew && organizations.length > 1 ? (
          <div className="anw-cmp__org">
            <span className="anw-k">{w.org}</span>
            <AdmDropdown
              options={orgOptions}
              value={org}
              onChange={(next) => {
                setOrg(next);
                if (errorField === "org") clearError();
              }}
              ariaLabel={w.org}
              ariaDescribedBy={errorField === "org" ? "anw-err-org" : undefined}
              disabled={busy || resultUnknown}
            />
            {fieldError("org")}
          </div>
        ) : null}

        <label className="anw-nf">
          <span>{w.fTitle}</span>
          <input
            ref={titleRef}
            name="title"
            autoComplete="off"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              if (errorField === "title") clearError();
            }}
            placeholder={w.fTitlePh}
            maxLength={200}
            disabled={busy}
            aria-invalid={errorField === "title" || undefined}
            aria-describedby={errorField === "title" ? "anw-err-title" : undefined}
          />
        </label>
        {fieldError("title")}
        <label className="anw-nf">
          <span>{w.fBody}</span>
          <textarea
            ref={bodyRef}
            name="body"
            rows={13}
            maxLength={10000}
            value={body}
            onChange={(event) => {
              setBody(event.target.value);
              if (errorField === "body") clearError();
            }}
            placeholder={w.fBodyPh}
            disabled={busy}
            aria-invalid={errorField === "body" || undefined}
            aria-describedby={errorField === "body" ? "anw-err-body" : undefined}
          />
        </label>
        {fieldError("body")}

        <div className="anw-photos">
          {existingImages.map((url) => (
            <div className="anw-pic" key={url}>
              <RequestImage alt="" src={url} fill sizes="96px" />
              <button type="button" className="anw-pic__x" onClick={() => setExistingImages((prev) => prev.filter((u) => u !== url))} aria-label={w.photoRemove} disabled={busy}>
                <X aria-hidden="true" />
              </button>
            </div>
          ))}
          {newImages.map((image) => (
            <div className="anw-pic" key={image.id}>
              {/* eslint-disable-next-line @next/next/no-img-element -- 아직 올리지 않은 로컬 미리보기(blob:) */}
              <img alt="" src={image.previewUrl} />
              <button type="button" className="anw-pic__x" onClick={() => removeNew(image.id)} aria-label={w.photoRemove} disabled={busy}>
                <X aria-hidden="true" />
              </button>
            </div>
          ))}
          {totalImages < MAX_IMAGES ? (
            <button type="button" className="anw-pic is-add" onClick={() => fileRef.current?.click()} aria-label={w.photoAdd} disabled={photosBusy}>
              <Plus aria-hidden="true" />
            </button>
          ) : null}
          <span className="anw-photos__n num">{w.photoCount.replace("{n}", String(totalImages))}</span>
          <input ref={fileRef} type="file" accept="image/gif,image/jpeg,image/png,image/webp" multiple disabled={photosBusy} className="sr-only" onChange={handlePick} tabIndex={-1} aria-hidden="true" />
        </div>

        {error && !errorField ? (
          <p className="anw-err" role="alert">
            {error}
          </p>
        ) : null}
      </div>

      <aside className="anw-cmp__side" aria-label={w.settings}>
        <h3>{w.settings}</h3>
        <div className="anw-field">
          <span className="anw-k" id="anw-target-k">{w.target}</span>
          <SegmentedControl
            options={[
              { value: "everyone", label: w.scopeEveryone },
              { value: "roles", label: w.scopePick },
            ]}
            value={scope}
            onChange={setScope}
            fullWidth
            disabled={busy}
            aria-labelledby="anw-target-k"
          />
          {scope === "roles" ? (
            <div className="anw-tgt">
              <div className="anw-tgt__row">
                <span>{w.tgtTier}</span>
                <MultiSelectMenu options={tierOptions} value={tiers} onChange={(next) => setTiers(next as OrgTier[])} emptyLabel={w.tgtAny} joiner={labelCopy.tgtListJoin} ariaLabel={w.tgtTier} disabled={busy} />
              </div>
              <div className="anw-tgt__row">
                <span>{w.tgtEmp}</span>
                <MultiSelectMenu options={empOptions} value={employmentTypes} onChange={(next) => setEmploymentTypes(next as EmploymentType[])} emptyLabel={w.tgtAny} joiner={labelCopy.tgtListJoin} ariaLabel={w.tgtEmp} disabled={busy} />
              </div>
              {/* 경고는 팀 칸 **위** — 팀 메뉴는 아래로 열려 칸 아래 글자를 덮는다(J5 ⑤ 고치기, en 1280 에서 확인). */}
              {hasDeletedPicked ? <p className="anw-tgt__warn">{w.tgtDeletedWarn}</p> : null}
              <div className="anw-tgt__row">
                <span>{w.tgtTeam}</span>
                <MultiSelectMenu
                  options={teamOptions}
                  value={pickedTeamIds}
                  onChange={setTeamIds}
                  emptyLabel={w.tgtAny}
                  joiner={labelCopy.tgtListJoin}
                  removeLabel={w.tgtRemove}
                  ariaLabel={w.tgtTeam}
                  disabled={busy || teamOptions.length === 0}
                  disabledLabel={teamOptions.length === 0 ? w.tgtNoTeams : undefined}
                />
              </div>
              <p className="anw-tgt__rule">{nothingPicked ? w.tgtAllHint : rule}</p>
            </div>
          ) : null}
          {/* 받는 사람 수 — 바뀌는 동안 옛 숫자를 흐리게 두고, 새 숫자가 오면 바꿔 읽어 준다. */}
          <span className={`anw-soft num anw-tgt__count${countFresh || nothingPicked ? "" : " is-stale"}`} aria-live="polite">
            {countText}
          </span>
        </div>

        <div className="anw-sws">
          {sw(important, w.fImportant, w.fImportantSub, () => setImportant((v) => !v))}
          {sw(pinned, w.fPinned, w.fPinnedSub, () => setPinned((v) => !v))}
          {sw(popup, w.fPopup, w.fPopupSub, () => setPopup((v) => !v))}
          {popup ? (
            <div className="anw-until">
              <span>{w.fPopupEnd}</span>
              {/* 콘솔 공용 날짜 고르기만 쓴다 — 브라우저 기본 달력(<input type="date">) 금지(CLAUDE.md §4a). */}
              <AdminDatePicker
                value={popupDate}
                onChange={setPopupDate}
                localeTag={localeTag}
                ariaLabel={w.fPopupEnd}
                placeholder={w.fPopupEndPh}
                labels={{ prevMonth: t.datePickerPrevMonth, nextMonth: t.datePickerNextMonth, today: t.datePickerToday }}
              />
            </div>
          ) : null}
        </div>

        <div className="anw-cmp__foot">
          <span className="anw-soft" aria-live="polite">
            {photosBusy ? busyLabel : nothingPicked ? w.tgtNeedOne : w.publishHint}
          </span>
          {editingLive ? (
            <div className="anw-two">
              <button type="button" className="anw-btn is-gray" onClick={leave} disabled={busy}>
                {w.cancel}
              </button>
              <button type="button" className="anw-btn is-pri" onClick={() => submit("published")} disabled={photosBusy || publishBlocked} aria-busy={savingAs === "published"}>
                {w.save}
              </button>
            </div>
          ) : (
            <div className="anw-two">
              <button type="button" className="anw-btn is-gray" onClick={() => submit("draft")} disabled={photosBusy} aria-busy={savingAs === "draft"}>
                {w.saveDraft}
              </button>
              <button type="button" className="anw-btn is-pri" onClick={() => submit("published")} disabled={photosBusy || publishBlocked} aria-busy={savingAs === "published"}>
                {w.publish}
              </button>
            </div>
          )}
        </div>
      </aside>

      {leaving ? <LeaveConfirm w={w} onStay={() => setLeaving(false)} onLeave={close} /> : null}
    </div>
  );
}

function LeaveConfirm({ w, onStay, onLeave }: { w: AnnouncementWhiteCopy; onStay: () => void; onLeave: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onStay();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onStay]);
  return (
    <>
      <div className="modal-scrim on anw-scrim" onClick={onStay} />
      <div className="modal on anw-modal" role="alertdialog" aria-modal="true" aria-labelledby="anw-leave-t" aria-describedby="anw-leave-b">
        <div className="anw-modal__h">
          <h2 id="anw-leave-t">{w.leaveT}</h2>
        </div>
        <p id="anw-leave-b" className="anw-modal__b">
          {w.leaveS}
        </p>
        <div className="anw-modal__f">
          {/* 첫 초점은 「그대로 두기」 — 실수로 쓴 내용을 버리지 않게. */}
          <button type="button" className="anw-btn is-gray" onClick={onStay} autoFocus>
            {w.keep}
          </button>
          <button type="button" className="anw-btn is-danger" onClick={onLeave}>
            {w.leaveBtn}
          </button>
        </div>
      </div>
    </>
  );
}
