"use client";

import { ChevronDown, ExternalLink, GripVertical, Lock, MapPin, MoreHorizontal, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useOptimistic, useState, useTransition, type KeyboardEvent, type PointerEvent } from "react";

import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { AdminToast, ADMIN_TOAST_ACTION_MS, useAdminToast } from "@/components/admin/shared/admin-toast";
import { haptic } from "@/lib/haptics";
import type { Dictionary, Locale } from "@/lib/i18n";

import {
  applyAutoLinkAction,
  createBuildingAction,
  linkPropertyAction,
  reorderBuildingsAction,
  saveBuildingAction,
  setBuildingArchivedAction,
  type PropertiesActionError,
} from "./actions";
import { GuestLinkSection } from "./guest-link-section";
import {
  BUILDING_CODE_MAX,
  BUILDING_CODE_RE,
  BUILDING_KEY_RE,
  OPERATIONS_SETTINGS_VISIBLE,
  operationsForSave,
  autoLinkPairs,
  isInsideShinjukuMap,
  moveItem,
  parseMapCoordinates,
  planAutoLink,
  suggestBuildingKey,
  type BuildingFormInput,
  type BuildingKind,
  type BuildingOperationsInput,
  type LocaleTriple,
} from "./properties-model";
import { isRoomCodeStyle, type BuildingRecord } from "@/lib/buildings/catalog-model";

/**
 * 설정 › 숙소 정보 › 건물(0-D ④) — 건물 목록(순서 = 캘린더 순서) + 오른쪽 건물 칸 + 연결 안 된 Beds24 숙소 · 보관함.
 * 고치기는 `canEdit`(= `property_info.edit`)일 때만 — 액션이 같은 권한을 다시 본다. 문서: docs/product/05-admin-web-ia.md.
 */
type Copy = Dictionary["admin"]["settings"]["properties"];

export type ConsoleBuilding = BuildingRecord;
/** `externalId` = Beds24 숙소 번호(목록 · 패널에 「#번호」로 보인다 — 같은 이름 숙소를 가려 보게). */
export type ConsoleProperty = { id: string; name: string; externalId: string | null; buildingId: string | null; roomCount: number };

type Selection = { mode: "building"; id: string } | { mode: "new"; fromPropertyId: string | null } | null;

type FormState = BuildingFormInput & { key: string; operations: BuildingOperationsInput };

/** 새 건물의 운영 설정 기본값 — DB 기본값과 같다(아무 규칙 없음). */
const EMPTY_OPERATIONS: BuildingOperationsInput = {
  operationalExcluded: false,
  checkinEnabled: false,
  roomCodeStyle: "raw",
  roomCodePrefix: "",
  payrollSummaryCode: "",
};

const EMPTY_TRIPLE: LocaleTriple = { ko: "", ja: "", en: "" };
const LOCALES = ["ko", "ja", "en"] as const;

function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match));
}

/** 「건물 {b} · 방 {r}」 — 숫자만 굵게. */
function boldFill(template: string, vars: Record<string, number>) {
  return template.split(/(\{\w+\})/).map((part, index) => {
    const name = part.match(/^\{(\w+)\}$/)?.[1];
    return name && name in vars ? <b key={index}>{vars[name]}</b> : <Fragment key={index}>{part}</Fragment>;
  });
}

function displayName(building: Pick<BuildingRecord, "names" | "canonicalName">, locale: Locale): string {
  return building.names[locale]?.trim() || building.names.ko?.trim() || building.names.ja?.trim() || building.names.en?.trim() || building.canonicalName;
}

function formFromBuilding(building: BuildingRecord): FormState {
  const parsed = parseMapCoordinates(building.mapUrl);
  const sameAsLink = parsed && building.location && parsed.lat === building.location.lat && parsed.lng === building.location.lng;
  return {
    key: building.key,
    names: { ko: building.names.ko ?? "", ja: building.names.ja ?? "", en: building.names.en ?? "" },
    kind: building.kind,
    mapUrl: building.mapUrl ?? "",
    // 지도 링크에서 읽히는 좌표면 칸을 비워 둔다(링크가 기준). 직접 넣었던 좌표만 칸에 보인다.
    lat: building.location && !sameAsLink ? String(building.location.lat) : "",
    lng: building.location && !sameAsLink ? String(building.location.lng) : "",
    addresses: { ko: building.address.ko ?? "", ja: building.address.ja ?? "", en: building.address.en ?? "" },
    operations: {
      operationalExcluded: building.operationalExcluded,
      checkinEnabled: building.checkinEnabled,
      roomCodeStyle: building.roomCodeStyle,
      roomCodePrefix: building.roomCodePrefix ?? "",
      payrollSummaryCode: building.payrollSummaryCode ?? "",
    },
  };
}

function emptyForm(kind: BuildingKind = "hotel"): FormState {
  return { key: "", names: { ...EMPTY_TRIPLE }, kind, mapUrl: "", lat: "", lng: "", addresses: { ...EMPTY_TRIPLE }, operations: { ...EMPTY_OPERATIONS } };
}

const formKey = (form: FormState | null) => (form ? JSON.stringify(form) : "");

function errorText(copy: Copy, error: PropertiesActionError): string {
  const map: Record<PropertiesActionError, string> = {
    forbidden: copy.errForbidden,
    invalid: copy.errInvalid,
    invalid_key: copy.errInvalidKey,
    duplicate_key: copy.errDuplicateKey,
    duplicate_name: copy.errDuplicateName,
    not_found: copy.errNotFound,
    stale: copy.errStale,
    save_failed: copy.errSaveFailed,
    name_required: copy.errNameRequired,
    name_long: copy.errNameLong,
    map_url: copy.errMapUrl,
    coords: copy.errCoords,
    address_long: copy.errAddressLong,
    kind: copy.errKind,
    operations: copy.errInvalid,
    room_code_prefix: copy.errRoomCodePrefix,
    payroll_code: copy.errPayrollCode,
  };
  return map[error] ?? copy.errSaveFailed;
}

export function PropertiesConsole({
  copy,
  locale,
  canEdit,
  editorRoles,
  buildings,
  properties,
  initialKey,
  guestLinks,
  checkinBaseUrl,
  canRegenerateLink,
}: {
  copy: Copy;
  locale: Locale;
  canEdit: boolean;
  /** 보기 전용 안내에 넣을 「고칠 수 있는 역할」 이름(서버가 역할 정책에서 만든다). */
  editorRoles: string;
  buildings: ConsoleBuilding[];
  properties: ConsoleProperty[];
  initialKey: string | null;
  /** 건물 id → 손님 체크인 링크 id. 못 읽었으면 빈 객체(링크 구역을 그리지 않는다). */
  guestLinks: Record<string, string>;
  /** 체크인 앱 주소(서버 env `CHECKIN_APP_URL`). 없으면 경로만 보여 준다. */
  checkinBaseUrl: string | null;
  /** 링크 다시 만들기 = 어드민 단계만(액션이 다시 본다). */
  canRegenerateLink: boolean;
}) {
  const active = useMemo(() => buildings.filter((b) => b.status === "active").sort((a, b) => a.sortOrder - b.sortOrder), [buildings]);
  const archived = useMemo(() => buildings.filter((b) => b.status === "archived"), [buildings]);
  const byId = useMemo(() => new Map(buildings.map((b) => [b.id, b] as const)), [buildings]);
  const propsByBuilding = useMemo(() => {
    const map = new Map<string, ConsoleProperty[]>();
    for (const property of properties) {
      if (!property.buildingId) continue;
      map.set(property.buildingId, [...(map.get(property.buildingId) ?? []), property]);
    }
    return map;
  }, [properties]);
  const unlinked = useMemo(() => properties.filter((p) => !p.buildingId), [properties]);
  const roomsOf = (id: string) => (propsByBuilding.get(id) ?? []).reduce((sum, p) => sum + p.roomCount, 0);

  const serverOrder = useMemo(() => active.map((b) => b.id), [active]);
  const [order, setOptimisticOrder] = useOptimistic(serverOrder);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const { toast, showToast, showActionToast, dismiss: dismissToast, setPaused: setToastPaused } = useAdminToast();
  const [modalHost, setModalHost] = useState<HTMLDivElement | null>(null);
  /** 그사이 누가 순서 · 연결을 바꿨다 — 화면을 고치지 않고 다시 불러오기를 권한다(서버가 `stale` 로 알려 준다). */
  function askReload() {
    showActionToast(copy.staleToast, { label: copy.reload, onAction: () => router.refresh() }, ADMIN_TOAST_ACTION_MS);
  }

  const [selection, setSelection] = useState<Selection>(() => {
    const found = (initialKey && buildings.find((b) => b.key === initialKey)) || active[0];
    return found ? { mode: "building", id: found.id } : null;
  });
  const selectedBuilding = selection?.mode === "building" ? (byId.get(selection.id) ?? null) : null;

  const [form, setForm] = useState<FormState | null>(() => (selectedBuilding ? formFromBuilding(selectedBuilding) : null));
  const [baseline, setBaseline] = useState(() => formKey(form));
  const dirty = canEdit && form !== null && formKey(form) !== baseline;

  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<"all" | BuildingKind>("all");
  const [unlinkedOpen, setUnlinkedOpen] = useState(() => active.length === 0 && unlinked.length > 0);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [preview, setPreview] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [leave, setLeave] = useState<{ run: () => void } | null>(null);
  const [leaveShown, setLeaveShown] = useState(false);
  const [showEmpty, setShowEmpty] = useState(buildings.length === 0 && properties.length === 0);
  const [announce, setAnnounce] = useState("");

  // 고친 내용이 있으면 창 닫기 · 새로 고침 전에 묻는다.
  useEffect(() => {
    if (!dirty) return;
    const onBefore = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBefore);
    return () => window.removeEventListener("beforeunload", onBefore);
  }, [dirty]);

  // 나가기 확인 창 — 열릴 때 한 프레임 뒤 `.on`(등장 전환), Esc 로 닫기.
  useEffect(() => {
    if (!leave) return;
    haptic("light");
    const raf = requestAnimationFrame(() => setLeaveShown(true));
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setLeave(null);
        setLeaveShown(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [leave]);

  // ⋯ 메뉴 — 바깥 누르기 · Esc 로 닫기.
  useEffect(() => {
    if (!menuFor) return;
    const onDown = (event: globalThis.PointerEvent) => {
      if (!(event.target as HTMLElement | null)?.closest?.("[data-pp-menu]")) setMenuFor(null);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setMenuFor(null);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuFor]);

  function writeUrl(key: string | null) {
    const url = new URL(window.location.href);
    if (key) url.searchParams.set("b", key);
    else url.searchParams.delete("b");
    window.history.replaceState(window.history.state, "", url);
  }

  /** 고친 내용이 있으면 먼저 묻고, 아니면 바로 한다. */
  function guard(run: () => void) {
    if (dirty) setLeave({ run });
    else run();
  }

  function openBuilding(building: BuildingRecord) {
    guard(() => {
      const next = formFromBuilding(building);
      setSelection({ mode: "building", id: building.id });
      setForm(next);
      setBaseline(formKey(next));
      setStatus("idle");
      setError(null);
      setPreview(false);
      writeUrl(building.key);
    });
  }

  function openNew(fromProperty: ConsoleProperty | null) {
    if (!canEdit) return;
    guard(() => {
      const next = emptyForm();
      if (fromProperty) {
        next.names.en = fromProperty.name.slice(0, 120);
        next.key = suggestBuildingKey({ en: fromProperty.name }, new Set(buildings.map((b) => b.key)));
      }
      setShowEmpty(false);
      setSelection({ mode: "new", fromPropertyId: fromProperty?.id ?? null });
      setForm(next);
      setBaseline(formKey(emptyForm()));
      setStatus("idle");
      setError(null);
      writeUrl(null);
    });
  }

  function patchForm(patch: Partial<FormState>) {
    setForm((current) => (current ? { ...current, ...patch } : current));
    setStatus("idle");
    setError(null);
  }

  // ── 순서 ──────────────────────────────────────────────
  function commitOrder(next: string[]) {
    if (!canEdit || next.join() === order.join()) return;
    setListError(null);
    startTransition(async () => {
      setOptimisticOrder(next);
      // 내가 본 순서(id → sort_order)를 같이 보낸다 — 서버가 지금 DB 와 다르면 `stale` 로 돌려준다.
      const seen = active.map((b) => ({ id: b.id, sortOrder: b.sortOrder }));
      const result = await reorderBuildingsAction({ ids: next, seen });
      if (result.ok) haptic("success");
      else if (result.error === "stale") askReload();
      else setListError(errorText(copy, result.error));
    });
  }

  function moveBy(id: string, to: "up" | "down" | "top") {
    const from = order.indexOf(id);
    if (from === -1) return;
    const target = to === "top" ? 0 : to === "up" ? from - 1 : from + 1;
    const next = moveItem(order, from, target);
    commitOrder(next);
    setMenuFor(null);
    setAnnounce(fill(copy.calendarPos, { n: next.indexOf(id) + 1 }));
  }

  // 끌기 — 손잡이에서 포인터를 잡고(pointer capture) 줄 높이만큼 움직일 때마다 자리 바꿈 미리 보기.
  const [drag, setDrag] = useState<{ id: string; from: number; startY: number; dy: number; over: number; rowH: number } | null>(null);
  const dragEnabled = canEdit && kindFilter === "all" && !pending;

  function onGripDown(event: PointerEvent<HTMLButtonElement>, id: string) {
    if (!dragEnabled || event.button !== 0 || drag) return;
    const row = event.currentTarget.closest<HTMLElement>("[data-pp-row]");
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ id, from: order.indexOf(id), startY: event.clientY, dy: 0, over: order.indexOf(id), rowH: row?.offsetHeight || 52 });
  }
  function onGripMove(event: PointerEvent<HTMLButtonElement>) {
    if (!drag) return;
    const dy = event.clientY - drag.startY;
    const over = Math.max(0, Math.min(order.length - 1, drag.from + Math.round(dy / drag.rowH)));
    setDrag({ ...drag, dy, over });
  }
  function onGripUp(event: PointerEvent<HTMLButtonElement>) {
    if (!drag) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    const { from, over } = drag;
    setDrag(null);
    if (over !== from) {
      commitOrder(moveItem(order, from, over));
      setAnnounce(fill(copy.calendarPos, { n: over + 1 }));
    }
  }
  function onGripKey(event: KeyboardEvent<HTMLButtonElement>, id: string) {
    if (!dragEnabled) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      moveBy(id, event.key === "ArrowUp" ? "up" : "down");
    }
  }
  function shiftFor(index: number): number {
    if (!drag || index === drag.from) return 0;
    if (drag.from < drag.over && index > drag.from && index <= drag.over) return -drag.rowH;
    if (drag.over < drag.from && index >= drag.over && index < drag.from) return drag.rowH;
    return 0;
  }

  // ── 저장 · 만들기 · 보관 · 붙이기 ───────────────────────────
  const parsedCoords = form ? parseMapCoordinates(form.mapUrl) : null;
  const manualCoords = Boolean(form && ((form.mapUrl.trim() && !parsedCoords) || (!form.mapUrl.trim() && (form.lat || form.lng))));
  const effectiveCoords = (() => {
    if (!form) return null;
    if (manualCoords) {
      const lat = Number(form.lat);
      const lng = Number(form.lng);
      return form.lat.trim() && form.lng.trim() && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
    }
    return parsedCoords;
  })();
  const mapUrlBad = Boolean(form?.mapUrl.trim() && !/^https:\/\/\S+$/.test(form.mapUrl.trim()));
  const keyBad = Boolean(selection?.mode === "new" && form?.key && !BUILDING_KEY_RE.test(form.key));
  const prefixText = form?.operations.roomCodePrefix.trim() ?? "";
  const prefixBad = Boolean(OPERATIONS_SETTINGS_VISIBLE && form && form.operations.roomCodeStyle !== "raw" && prefixText && !BUILDING_CODE_RE.test(prefixText));
  const payrollText = form?.operations.payrollSummaryCode.trim() ?? "";
  const payrollBad = Boolean(OPERATIONS_SETTINGS_VISIBLE && payrollText && !BUILDING_CODE_RE.test(payrollText));

  function payload(current: FormState): BuildingFormInput {
    return {
      names: current.names,
      kind: current.kind,
      mapUrl: current.mapUrl,
      lat: manualCoords ? current.lat : "",
      lng: manualCoords ? current.lng : "",
      addresses: current.addresses,
      operations: operationsForSave(current.operations),
    };
  }

  function patchOperations(patch: Partial<BuildingOperationsInput>) {
    if (!form) return;
    patchForm({ operations: { ...form.operations, ...patch } });
  }

  function save() {
    if (!form || !canEdit || !selection) return;
    const snapshot = form;
    setStatus("saving");
    setError(null);
    startTransition(async () => {
      if (selection.mode === "building") {
        const result = await saveBuildingAction({ id: selection.id, form: payload(snapshot) });
        if (!result.ok) {
          setStatus("idle");
          setError(errorText(copy, result.error));
          return;
        }
        setBaseline(formKey(snapshot));
        setStatus("saved");
        haptic("success");
        return;
      }
      const result = await createBuildingAction({ key: snapshot.key, form: payload(snapshot), fromPropertyId: selection.fromPropertyId });
      if (!result.ok) {
        setStatus("idle");
        setError(errorText(copy, result.error));
        return;
      }
      haptic("success");
      setStatus("saved");
      setBaseline(formKey(snapshot));
      // 건물은 만들어졌고 Beds24 숙소 연결만 실패 — 저장 실패와 따로 알린다(연결 안 된 숙소에서 다시 연결).
      if (result.linkFailed) {
        setListError(copy.linkFailed);
        setUnlinkedOpen(true);
      }
      setPendingKey(result.key);
      writeUrl(result.key);
    });
  }

  // 새로 만든 건물은 서버가 목록을 다시 보내 준 뒤에 고른다(id 를 그때 안다).
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [handledKey, setHandledKey] = useState<string | null>(null);
  if (pendingKey && pendingKey !== handledKey) {
    const created = buildings.find((b) => b.key === pendingKey);
    if (created) {
      const next = formFromBuilding(created);
      setHandledKey(pendingKey);
      setPendingKey(null);
      setSelection({ mode: "building", id: created.id });
      setForm(next);
      setBaseline(formKey(next));
    }
  }

  function setArchived(building: BuildingRecord, archivedNext: boolean) {
    if (!canEdit) return;
    setMenuFor(null);
    setListError(null);
    setError(null);
    startTransition(async () => {
      const result = await setBuildingArchivedAction({ id: building.id, archived: archivedNext });
      if (!result.ok) {
        const text = errorText(copy, result.error);
        setListError(text);
        setError(text);
        return;
      }
      haptic("success");
      if (archivedNext) setArchivedOpen(true);
    });
  }

  function link(propertyId: string, buildingId: string) {
    if (!canEdit || !buildingId) return;
    setListError(null);
    startTransition(async () => {
      const result = await linkPropertyAction({ propertyId, buildingId });
      if (!result.ok) setListError(errorText(copy, result.error));
      else haptic("success");
    });
  }

  const autoPlan = useMemo(() => planAutoLink(unlinked, active), [unlinked, active]);
  const autoPairs = useMemo(() => autoLinkPairs(autoPlan), [autoPlan]);

  function applyAuto() {
    if (!canEdit || autoPairs.length === 0) return;
    setListError(null);
    startTransition(async () => {
      const planned = autoPairs.length;
      const result = await applyAutoLinkAction({ pairs: autoPairs });
      if (!result.ok) {
        setListError(errorText(copy, result.error));
        return;
      }
      haptic("success");
      setPreview(false);
      // 서버는 실제로 바뀐 줄 수를 돌려준다 — 그사이 누가 먼저 연결한 숙소는 건너뛴다.
      if (result.linked < planned) setListError(fill(copy.autoLinkPartial, { n: result.linked }));
    });
  }

  // ── 그리기 ────────────────────────────────────────────
  const kindLabel = (kind: BuildingKind) => (kind === "house" ? copy.kindHouse : copy.kindHotel);
  const kindOptions = [
    { value: "hotel", label: copy.kindHotel },
    { value: "house", label: copy.kindHouse },
  ];
  const roomCodeStyleOptions = [
    { value: "raw", label: copy.roomCodeRaw },
    { value: "digits", label: copy.roomCodeDigits },
    { value: "first_digit", label: copy.roomCodeFirstDigit },
  ];
  const roomCodeStyleLabel = (style: BuildingRecord["roomCodeStyle"]) =>
    roomCodeStyleOptions.find((option) => option.value === style)?.label ?? copy.roomCodeRaw;
  const activeOptions = order.map((id) => byId.get(id)).filter((b): b is BuildingRecord => Boolean(b)).map((b) => ({ value: b.id, label: displayName(b, locale) }));
  const totalRooms = active.reduce((sum, b) => sum + roomsOf(b.id), 0);
  const ordered = order.map((id) => byId.get(id)).filter((b): b is BuildingRecord => Boolean(b));
  const visible = kindFilter === "all" ? ordered : ordered.filter((b) => b.kind === kindFilter);

  if (showEmpty) {
    return (
      <section className="pp-empty" aria-labelledby="pp-empty-title">
        <h2 id="pp-empty-title">{copy.emptyTitle}</h2>
        <p>{copy.emptyBody}</p>
        <div className="pp-empty__acts">
          <Link className="stw-btn is-pri" href="/admin/settings/integrations">
            {copy.emptyConnect}
          </Link>
          {canEdit ? (
            <button type="button" className="stw-btn is-gray" onClick={() => openNew(null)}>
              {copy.emptyManual}
            </button>
          ) : null}
        </div>
        <ol className="pp-steps">
          {[
            [copy.step1Title, copy.step1Body],
            [copy.step2Title, copy.step2Body],
            [copy.step3Title, copy.step3Body],
          ].map(([title, body], index) => (
            <li key={title}>
              <span className="pp-steps__n">{index + 1}</span>
              <span>
                <b>{title}</b>
                <span>{body}</span>
              </span>
            </li>
          ))}
        </ol>
        {!canEdit ? <p className="pp-note">{fill(copy.readOnlyRoles, { roles: editorRoles })}</p> : null}
      </section>
    );
  }

  const panelKey = selection ? (selection.mode === "building" ? selection.id : `new:${selection.fromPropertyId ?? ""}`) : "none";
  const fromProperty = selection?.mode === "new" && selection.fromPropertyId ? properties.find((p) => p.id === selection.fromPropertyId) : null;

  return (
    <>
      <div className="stw-bar pp-bar">
        <span className="stw-sum pp-sum">{boldFill(copy.summary, { b: active.length, r: totalRooms })}</span>
        <span className="stw-bar__r pp-bar__r">
        <AdmDropdown
          size="sm"
          value={kindFilter}
          onChange={(value) => setKindFilter(value as "all" | BuildingKind)}
          ariaLabel={copy.allKinds}
          options={[{ value: "all", label: copy.allKinds }, ...kindOptions]}
        />
        {canEdit ? (
          <button type="button" className="stw-chip is-pri" onClick={() => openNew(null)}>
            <Plus aria-hidden="true" />
            {copy.addBuilding}
          </button>
        ) : null}
        </span>
      </div>

      <div className="pp-split">
        <div className="pp-left">
          <div className="pp-head" aria-hidden="true">
            <span />
            <span>{copy.colOrder}</span>
            <span>{copy.colBuilding}</span>
            <span>{copy.colBeds24}</span>
          </div>
          {listError ? (
            <p className="stw-err pp-list-err" role="alert">
              {listError}
            </p>
          ) : null}
          <ul className={`pp-list${drag ? " is-dragging" : ""}`} aria-label={copy.subTabBuildings}>
            {visible.length === 0 ? <li className="pp-list__empty">{active.length === 0 ? copy.selectPrompt : copy.filterEmpty}</li> : null}
            {visible.map((building) => {
              const index = order.indexOf(building.id);
              const linked = propsByBuilding.get(building.id) ?? [];
              const lifted = drag?.id === building.id;
              const shift = shiftFor(index);
              const on = selection?.mode === "building" && selection.id === building.id;
              return (
                <li
                  key={building.id}
                  data-pp-row
                  className={`pp-row${on ? " on" : ""}${lifted ? " is-lifted" : ""}${menuFor === building.id ? " is-menu" : ""}`}
                  style={lifted ? { transform: `translateY(${drag.dy}px) scale(1.02)` } : shift ? { transform: `translateY(${shift}px)` } : undefined}
                >
                  {canEdit ? (
                    <button
                      type="button"
                      className="pp-grip"
                      aria-label={fill(copy.gripLabel, { name: displayName(building, locale) })}
                      aria-disabled={!dragEnabled}
                      data-swipe-back="off"
                      onPointerDown={(event) => onGripDown(event, building.id)}
                      onPointerMove={onGripMove}
                      onPointerUp={onGripUp}
                      onPointerCancel={onGripUp}
                      onKeyDown={(event) => onGripKey(event, building.id)}
                    >
                      <GripVertical aria-hidden="true" />
                    </button>
                  ) : (
                    <span />
                  )}
                  <span className="pp-row__n">{index + 1}</span>
                  <button type="button" className="pp-row__main" aria-current={on ? "true" : undefined} onClick={() => openBuilding(building)}>
                    <span className="pp-row__name">{displayName(building, locale)}</span>
                    <span className="pp-row__sub">
                      {kindLabel(building.kind)} · {fill(copy.rooms, { n: roomsOf(building.id) })}
                    </span>
                  </button>
                  <span className="pp-row__b24">
                    {linked.length === 0 ? (
                      <span className="pp-dim">{copy.beds24None}</span>
                    ) : (
                      <>
                        <span className="pp-row__b24n">{linked[0].name}</span>
                        {linked[0].externalId ? <span className="pp-dim pp-row__b24id">#{linked[0].externalId}</span> : null}
                        {linked.length > 1 ? <span className="pp-dim">{fill(copy.beds24More, { n: linked.length - 1 })}</span> : null}
                      </>
                    )}
                  </span>
                  {canEdit ? (
                    <span className="pp-menu" data-pp-menu>
                      <button
                        type="button"
                        className="stw-icon"
                        aria-label={copy.menuLabel}
                        aria-haspopup="menu"
                        aria-expanded={menuFor === building.id}
                        onClick={() => setMenuFor(menuFor === building.id ? null : building.id)}
                      >
                        <MoreHorizontal aria-hidden="true" />
                      </button>
                      {menuFor === building.id ? (
                        <div className="pp-menu__pop" role="menu">
                          <button type="button" role="menuitem" disabled={index === 0} onClick={() => moveBy(building.id, "up")}>
                            {copy.moveUp}
                          </button>
                          <button type="button" role="menuitem" disabled={index === order.length - 1} onClick={() => moveBy(building.id, "down")}>
                            {copy.moveDown}
                          </button>
                          <button type="button" role="menuitem" disabled={index === 0} onClick={() => moveBy(building.id, "top")}>
                            {copy.moveTop}
                          </button>
                          <hr />
                          <button type="button" role="menuitem" onClick={() => setArchived(building, true)}>
                            {copy.archive}
                          </button>
                        </div>
                      ) : null}
                    </span>
                  ) : (
                    <span />
                  )}
                </li>
              );
            })}
            {selection?.mode === "new" ? (
              <li className="pp-row on is-new">
                <span />
                <span className="pp-row__n">{active.length + 1}</span>
                <span className="pp-row__main">
                  <span className="pp-row__name">{form?.names[locale]?.trim() || copy.newRow}</span>
                  <span className="pp-row__sub">{copy.newRow}</span>
                </span>
                <span />
                <span />
              </li>
            ) : null}
          </ul>
          <p className="pp-sr" aria-live="polite">
            {announce}
          </p>

          {unlinked.length > 0 ? (
            <section className="pp-fold">
              <div className="pp-fold__hd">
                <button type="button" className="pp-fold__btn" aria-expanded={unlinkedOpen} onClick={() => setUnlinkedOpen(!unlinkedOpen)}>
                  <ChevronDown aria-hidden="true" className={unlinkedOpen ? "is-open" : undefined} />
                  {fill(copy.unlinkedTitle, { n: unlinked.length })}
                </button>
                {canEdit && active.length > 0 ? (
                  <button
                    type="button"
                    className="stw-btn is-text is-violet"
                    onClick={() => {
                      setUnlinkedOpen(true);
                      setPreview(true);
                    }}
                  >
                    {copy.autoLink}
                  </button>
                ) : null}
              </div>
              {unlinkedOpen ? (
                <>
                  {preview ? (
                    <div className="pp-preview" role="region" aria-label={copy.autoPreviewTitle}>
                      <p className="pp-preview__t">
                        <b>{copy.autoPreviewTitle}</b> · {copy.autoPreviewSub}
                      </p>
                      <ul>
                        {autoPlan.map((line) => {
                          const target = line.buildingId ? byId.get(line.buildingId) : null;
                          return (
                            <li key={line.propertyId}>
                              <span className="pp-ell">{line.propertyName}</span>
                              <span aria-hidden="true">›</span>
                              {target ? <b className="pp-ell">{displayName(target, locale)}</b> : <span className="pp-dim">{copy.autoNoMatch}</span>}
                            </li>
                          );
                        })}
                      </ul>
                      {autoPairs.length === 0 ? <p className="pp-dim pp-preview__none">{copy.autoNothing}</p> : null}
                      <div className="pp-preview__f">
                        <button type="button" className="stw-btn is-gray" onClick={() => setPreview(false)}>
                          {copy.cancel}
                        </button>
                        <button type="button" className="stw-btn is-pri" disabled={autoPairs.length === 0 || pending} onClick={applyAuto}>
                          {fill(copy.autoApply, { n: autoPairs.length })}
                        </button>
                      </div>
                    </div>
                  ) : null}
                  <ul className="pp-fold__list">
                    {unlinked.map((property) => (
                      <li key={property.id} className="pp-urow">
                        <span className="pp-urow__name">
                          <span className="pp-ell">{property.name}</span>
                          <span className="pp-dim">{fill(copy.rooms, { n: property.roomCount })}</span>
                        </span>
                        {canEdit ? (
                          <span className="pp-urow__acts">
                            {activeOptions.length > 0 ? (
                              <AdmDropdown
                                size="sm"
                                value=""
                                placeholder={copy.attachPlaceholder}
                                ariaLabel={`${property.name} · ${copy.attachPlaceholder}`}
                                options={activeOptions}
                                disabled={pending}
                                onChange={(value) => link(property.id, value)}
                              />
                            ) : null}
                            <button type="button" className="stw-chip" onClick={() => openNew(property)}>
                              {copy.makeBuilding}
                            </button>
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </section>
          ) : null}

          {archived.length > 0 ? (
            <section className="pp-fold is-plain">
              <div className="pp-fold__hd">
                <button type="button" className="pp-fold__btn" aria-expanded={archivedOpen} onClick={() => setArchivedOpen(!archivedOpen)}>
                  <ChevronDown aria-hidden="true" className={archivedOpen ? "is-open" : undefined} />
                  {fill(copy.archivedTitle, { n: archived.length })}
                </button>
              </div>
              {archivedOpen ? (
                <ul className="pp-fold__list">
                  {archived.map((building) => {
                    const on = selection?.mode === "building" && selection.id === building.id;
                    return (
                      <li key={building.id} className={`pp-urow is-click${on ? " on" : ""}`}>
                        <button type="button" className="pp-urow__name" aria-current={on ? "true" : undefined} onClick={() => openBuilding(building)}>
                          <span className="pp-ell">{displayName(building, locale)}</span>
                          <span className="pp-dim">{kindLabel(building.kind)}</span>
                        </button>
                        {canEdit ? (
                          <button type="button" className="stw-btn is-text is-violet" disabled={pending} onClick={() => setArchived(building, false)}>
                            {copy.restore}
                          </button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </section>
          ) : null}
        </div>

        <aside className="pp-panel" aria-live="off">
          {!selection || !form ? (
            <p className="pp-panel__empty">{copy.selectPrompt}</p>
          ) : (
            <div key={panelKey} className="pp-panel__in">
              <div className="stw-hd">
                <h2>{selection.mode === "new" ? copy.newTitle : selectedBuilding ? displayName(selectedBuilding, locale) : ""}</h2>
                <span className="stw-meta">
                  {selection.mode === "new" ? (
                    <span>{fromProperty ? fill(copy.fromBeds24Meta, { name: fromProperty.name }) : fill(copy.newMeta, { n: active.length + 1 })}</span>
                  ) : selectedBuilding ? (
                    <>
                      <span>{kindLabel(selectedBuilding.kind)}</span>
                      <span>{fill(copy.rooms, { n: roomsOf(selectedBuilding.id) })}</span>
                      <span>
                        {selectedBuilding.status === "archived" ? copy.archivedMeta : fill(copy.calendarPos, { n: order.indexOf(selectedBuilding.id) + 1 })}
                      </span>
                    </>
                  ) : null}
                </span>
              </div>

              {!canEdit && selectedBuilding ? (
                <>
                  <p className="pp-note pp-note--lock">
                    <Lock aria-hidden="true" />
                    <span>{fill(copy.readOnlyRoles, { roles: editorRoles })}</span>
                  </p>
                  <dl className="pp-ro">
                    <div className="pp-ro__grid">
                      {LOCALES.map((loc) => (
                        <div key={loc}>
                          <dt>{loc === "ko" ? copy.nameKo : loc === "ja" ? copy.nameJa : copy.nameEn}</dt>
                          <dd lang={loc}>{selectedBuilding.names[loc]?.trim() || <span className="pp-dim">{copy.emptyValue}</span>}</dd>
                        </div>
                      ))}
                      <div>
                        <dt>{copy.kind}</dt>
                        <dd>{kindLabel(selectedBuilding.kind)}</dd>
                      </div>
                      <div className="pp-ro__wide">
                        <dt>{copy.mapLink}</dt>
                        <dd>
                          {selectedBuilding.mapUrl && /^https:\/\//.test(selectedBuilding.mapUrl) ? (
                            <a className="pp-ro__map" href={selectedBuilding.mapUrl} target="_blank" rel="noopener noreferrer">
                              {copy.openMap}
                              <ExternalLink aria-hidden="true" />
                            </a>
                          ) : (
                            <span className="pp-dim">{copy.emptyValue}</span>
                          )}
                        </dd>
                      </div>
                    </div>
                    <div>
                      <dt>{copy.address}</dt>
                      <dd>
                        {(() => {
                          const primary = selectedBuilding.address[locale]?.trim() || LOCALES.map((loc) => selectedBuilding.address[loc]?.trim()).find(Boolean) || "";
                          const others = LOCALES.map((loc) => selectedBuilding.address[loc]?.trim() ?? "").filter((text) => text && text !== primary);
                          if (!primary) return <span className="pp-dim">{copy.emptyValue}</span>;
                          return (
                            <>
                              <span className="pp-ro__addr">{primary}</span>
                              {others.length > 0 ? <span className="pp-ro__alt">{others.join(" · ")}</span> : null}
                            </>
                          );
                        })()}
                      </dd>
                    </div>
                    {OPERATIONS_SETTINGS_VISIBLE ? (
                    <div className="pp-ro__grid">
                      <div>
                        <dt>{copy.opsExcluded}</dt>
                        <dd>{selectedBuilding.operationalExcluded ? copy.opsOn : copy.opsOff}</dd>
                      </div>
                      <div>
                        <dt>{copy.checkinEnabled}</dt>
                        <dd>{selectedBuilding.checkinEnabled ? copy.opsOn : copy.opsOff}</dd>
                      </div>
                      <div>
                        <dt>{copy.payrollCode}</dt>
                        <dd>{selectedBuilding.payrollSummaryCode ?? <span className="pp-dim">{copy.emptyValue}</span>}</dd>
                      </div>
                      <div className="pp-ro__wide">
                        <dt>{copy.roomCodeStyle}</dt>
                        <dd>
                          {roomCodeStyleLabel(selectedBuilding.roomCodeStyle)}
                          {selectedBuilding.roomCodeStyle !== "raw" && selectedBuilding.roomCodePrefix ? (
                            <span className="pp-dim"> · {selectedBuilding.roomCodePrefix}</span>
                          ) : null}
                        </dd>
                      </div>
                    </div>
                    ) : null}
                    <div>
                      <dt>{copy.linkedTitle}</dt>
                      <dd>
                        {(propsByBuilding.get(selectedBuilding.id) ?? []).length === 0 ? (
                          <span className="pp-dim">{copy.linkedNone}</span>
                        ) : (
                          <ul className="pp-ro__linked">
                            {(propsByBuilding.get(selectedBuilding.id) ?? []).map((property) => (
                              <li key={property.id}>
                                {property.name}
                                <span className="pp-dim">
                                  {property.externalId ? ` #${property.externalId}` : ""} · {fill(copy.rooms, { n: property.roomCount })}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </dd>
                    </div>
                  </dl>
                  <p className="pp-lock">
                    <Lock aria-hidden="true" />
                    {copy.key} <code>{selectedBuilding.key}</code> · {copy.canonical} <span>{selectedBuilding.canonicalName}</span>
                  </p>
                </>
              ) : (
                <>
              {fromProperty ? <p className="stw-hint">{copy.fromBeds24Hint}</p> : null}

              <fieldset className="pp-sec" disabled={!canEdit}>
                <legend>{copy.name}</legend>
                <div className="pp-three">
                  {LOCALES.map((loc) => (
                    <label key={loc} className="stw-nf">
                      <span>{loc === "ko" ? copy.nameKo : loc === "ja" ? copy.nameJa : copy.nameEn}</span>
                      <input
                        value={form.names[loc]}
                        maxLength={120}
                        lang={loc}
                        onChange={(event) => patchForm({ names: { ...form.names, [loc]: event.target.value } })}
                      />
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset className="pp-sec" disabled={!canEdit}>
                <div className="pp-kindmap">
                  <div className="stw-nf is-dd">
                    <span>{copy.kind}</span>
                    <AdmDropdown
                      value={form.kind}
                      options={kindOptions}
                      ariaLabel={copy.kind}
                      disabled={!canEdit}
                      onChange={(value) => patchForm({ kind: value === "house" ? "house" : "hotel" })}
                    />
                  </div>
                  <label className={`stw-nf${mapUrlBad ? " is-bad" : ""}`}>
                    <span>{copy.mapLink}</span>
                    <input
                      type="url"
                      inputMode="url"
                      spellCheck={false}
                      autoComplete="off"
                      maxLength={2048}
                      placeholder={copy.mapPlaceholder}
                      value={form.mapUrl}
                      onChange={(event) => patchForm({ mapUrl: event.target.value })}
                    />
                  </label>
                </div>
                {mapUrlBad ? <p className="stw-err">{copy.errMapUrl}</p> : null}
                {!manualCoords && parsedCoords ? (
                  <p className="pp-coords">
                    <MapPin aria-hidden="true" />
                    {fill(copy.coords, { lat: parsedCoords.lat.toFixed(5), lng: parsedCoords.lng.toFixed(5) })}
                  </p>
                ) : null}
                {manualCoords ? (
                  <>
                    <p className="stw-hint">{copy.coordsManual}</p>
                    <div className="stw-two">
                      <label className="stw-nf">
                        <span>{copy.lat}</span>
                        <input className="mono" inputMode="decimal" spellCheck={false} value={form.lat} onChange={(event) => patchForm({ lat: event.target.value })} />
                      </label>
                      <label className="stw-nf">
                        <span>{copy.lng}</span>
                        <input className="mono" inputMode="decimal" spellCheck={false} value={form.lng} onChange={(event) => patchForm({ lng: event.target.value })} />
                      </label>
                    </div>
                  </>
                ) : null}
                {effectiveCoords && !isInsideShinjukuMap(effectiveCoords.lat, effectiveCoords.lng) ? <p className="pp-note">{copy.outsideMap}</p> : null}
              </fieldset>

              {selection.mode === "building" ? (
                <fieldset className="pp-sec" disabled={!canEdit}>
                  <legend>{copy.address}</legend>
                  <div className="pp-stack">
                    {LOCALES.map((loc) => (
                      <label key={loc} className="stw-nf">
                        <span>{loc === "ko" ? copy.nameKo : loc === "ja" ? copy.nameJa : copy.nameEn}</span>
                        <input
                          value={form.addresses[loc]}
                          maxLength={500}
                          lang={loc}
                          onChange={(event) => patchForm({ addresses: { ...form.addresses, [loc]: event.target.value } })}
                        />
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : (
                <fieldset className="pp-sec" disabled={!canEdit}>
                  <label className={`stw-nf${keyBad ? " is-bad" : ""}`}>
                    <span>{copy.key}</span>
                    <input
                      className="mono"
                      spellCheck={false}
                      autoComplete="off"
                      autoCapitalize="none"
                      maxLength={40}
                      placeholder={copy.keyPlaceholder}
                      value={form.key}
                      onChange={(event) => patchForm({ key: event.target.value })}
                    />
                  </label>
                  <p className={keyBad ? "stw-err" : "stw-hint"}>{keyBad ? copy.errInvalidKey : copy.keyHint}</p>
                </fieldset>
              )}

              {OPERATIONS_SETTINGS_VISIBLE && selection.mode === "building" ? (
                <fieldset className="pp-sec" disabled={!canEdit}>
                  <legend>{copy.opsTitle}</legend>
                  <div className="pp-toggles">
                    {(
                      [
                        ["operationalExcluded", copy.opsExcluded, copy.opsExcludedHint],
                        ["checkinEnabled", copy.checkinEnabled, copy.checkinEnabledHint],
                      ] as const
                    ).map(([field, label, hint]) => {
                      const on = form.operations[field];
                      return (
                        <div key={field} className="pp-toggle">
                          <div className="pp-toggle__text">
                            <span id={`pp-ops-${field}`}>{label}</span>
                            <small id={`pp-ops-${field}-hint`}>{hint}</small>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={on}
                            aria-labelledby={`pp-ops-${field}`}
                            aria-describedby={`pp-ops-${field}-hint`}
                            className={`switch${on ? " on" : ""}`}
                            disabled={!canEdit}
                            onClick={() => patchOperations({ [field]: !on })}
                          >
                            <span className="switch__k" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                  <div className="stw-two">
                    <div className="stw-nf is-dd">
                      <span>{copy.roomCodeStyle}</span>
                      <AdmDropdown
                        value={form.operations.roomCodeStyle}
                        options={roomCodeStyleOptions}
                        ariaLabel={copy.roomCodeStyle}
                        disabled={!canEdit}
                        onChange={(value) => patchOperations({ roomCodeStyle: isRoomCodeStyle(value) ? value : "raw" })}
                      />
                    </div>
                    {form.operations.roomCodeStyle !== "raw" ? (
                      <label className={`stw-nf${prefixBad ? " is-bad" : ""}`}>
                        <span>{copy.roomCodePrefix}</span>
                        <input
                          className="mono"
                          spellCheck={false}
                          autoComplete="off"
                          autoCapitalize="characters"
                          maxLength={BUILDING_CODE_MAX}
                          value={form.operations.roomCodePrefix}
                          onChange={(event) => patchOperations({ roomCodePrefix: event.target.value })}
                        />
                      </label>
                    ) : null}
                  </div>
                  {form.operations.roomCodeStyle !== "raw" ? (
                    <p className={prefixBad ? "stw-err" : "stw-hint"}>{prefixBad ? copy.errRoomCodePrefix : copy.roomCodeHint}</p>
                  ) : null}
                  <label className={`stw-nf${payrollBad ? " is-bad" : ""}`}>
                    <span>{copy.payrollCode}</span>
                    <input
                      className="mono"
                      spellCheck={false}
                      autoComplete="off"
                      autoCapitalize="characters"
                      maxLength={BUILDING_CODE_MAX}
                      value={form.operations.payrollSummaryCode}
                      onChange={(event) => patchOperations({ payrollSummaryCode: event.target.value })}
                    />
                  </label>
                  <p className={payrollBad ? "stw-err" : "stw-hint"}>{payrollBad ? copy.errPayrollCode : copy.payrollCodeHint}</p>
                </fieldset>
              ) : null}

              {selection.mode === "building" && selectedBuilding ? (
                <section className="pp-sec">
                  <h3>{copy.linkedTitle}</h3>
                  {(propsByBuilding.get(selectedBuilding.id) ?? []).length === 0 ? (
                    <p className="pp-dim pp-linked__none">{copy.linkedNone}</p>
                  ) : (
                    <ul className="pp-linked">
                      {(propsByBuilding.get(selectedBuilding.id) ?? []).map((property) => (
                        <li key={property.id}>
                          <span className="pp-ell">
                            {property.name}
                            {property.externalId ? <span className="pp-dim pp-linked__id">#{property.externalId}</span> : null}
                          </span>
                          <span className="pp-dim">{fill(copy.rooms, { n: property.roomCount })}</span>
                          {canEdit && activeOptions.length > 1 ? (
                            <AdmDropdown
                              size="sm"
                              value=""
                              placeholder={copy.moveTo}
                              ariaLabel={`${property.name} · ${copy.moveTo}`}
                              options={activeOptions.filter((option) => option.value !== selectedBuilding.id)}
                              disabled={pending}
                              onChange={(value) => link(property.id, value)}
                            />
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="pp-lock">
                    <Lock aria-hidden="true" />
                    {copy.lockTitle} · {copy.key} <code>{selectedBuilding.key}</code> · {copy.canonical} <span>{selectedBuilding.canonicalName}</span>
                  </p>
                </section>
              ) : null}

                </>
              )}
              {selection.mode === "building" && selectedBuilding && guestLinks[selectedBuilding.id] ? (
                <GuestLinkSection
                  key={selectedBuilding.id}
                  copy={copy}
                  buildingId={selectedBuilding.id}
                  guestLinkId={guestLinks[selectedBuilding.id]}
                  baseUrl={checkinBaseUrl}
                  checkinEnabled={selectedBuilding.checkinEnabled && selectedBuilding.status === "active"}
                  canRegenerate={canRegenerateLink}
                  modalHost={modalHost}
                  onToast={(message) => showToast(message)}
                />
              ) : null}
              {error ? (
                <p className="stw-err" role="alert">
                  {error}
                </p>
              ) : null}

              {canEdit ? (
                <div className="stw-foot pp-foot">
                  {selection.mode === "building" && selectedBuilding ? (
                    <button
                      type="button"
                      className="stw-btn is-text is-soft"
                      disabled={pending}
                      onClick={() => setArchived(selectedBuilding, selectedBuilding.status === "active")}
                    >
                      {selectedBuilding.status === "active" ? copy.archive : copy.restore}
                    </button>
                  ) : (
                    <button type="button" className="stw-btn is-text is-soft" onClick={() => guard(() => {
                      const first = ordered[0];
                      if (first) {
                        const next = formFromBuilding(first);
                        setSelection({ mode: "building", id: first.id });
                        setForm(next);
                        setBaseline(formKey(next));
                        writeUrl(first.key);
                      } else {
                        setSelection(null);
                        setForm(null);
                        setBaseline("");
                        setShowEmpty(buildings.length === 0 && properties.length === 0);
                      }
                      setError(null);
                    })}>
                      {copy.cancel}
                    </button>
                  )}
                  <span className="pp-status" aria-live="polite">
                    {status === "saving" ? copy.saving : status === "saved" && !dirty ? copy.saved : ""}
                  </span>
                  <button
                    type="button"
                    className="stw-btn is-pri"
                    disabled={pending || mapUrlBad || keyBad || prefixBad || payrollBad || (selection.mode === "building" ? !dirty : !form.key)}
                    aria-busy={status === "saving"}
                    onClick={save}
                  >
                    {selection.mode === "new" ? copy.create : copy.save}
                  </button>
                </div>
              ) : null}
            </div>
          )}
        </aside>
      </div>

      {leave ? (
        <>
          <div
            className={`modal-scrim stw-scrim${leaveShown ? " on" : ""}`}
            onClick={() => {
              setLeave(null);
              setLeaveShown(false);
            }}
          />
          <div className={`modal stw-modal${leaveShown ? " on" : ""}`} role="alertdialog" aria-modal="true" aria-labelledby="pp-leave-title">
            <h2 id="pp-leave-title">{copy.leaveTitle}</h2>
            <p>{copy.leaveBody}</p>
            <div className="stw-modal__f">
              <button
                type="button"
                className="stw-btn is-gray"
                onClick={() => {
                  const run = leave.run;
                  setLeave(null);
                  setLeaveShown(false);
                  setBaseline(formKey(form));
                  run();
                }}
              >
                {copy.leaveDiscard}
              </button>
              <button
                type="button"
                className="stw-btn is-pri"
                autoFocus
                onClick={() => {
                  setLeave(null);
                  setLeaveShown(false);
                }}
              >
                {copy.leaveKeep}
              </button>
            </div>
          </div>
        </>
      ) : null}

      <div ref={setModalHost} />
      {toast ? <AdminToast message={toast.message} action={toast.action} onDismiss={dismissToast} onPauseChange={setToastPaused} /> : null}
    </>
  );
}
