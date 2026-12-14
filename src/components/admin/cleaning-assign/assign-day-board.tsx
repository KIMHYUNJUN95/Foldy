"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { ArrowLeftRight, Check, MoreHorizontal, Phone, Plus, Search, X } from "lucide-react";
import {
  addApplicantForDay,
  addRoomForDay,
  answerTraineeCheck,
  applyDaySuggestions,
  holdRoom,
  loadOpenCountsForMonth,
  reassignRooms,
  releaseHold,
  saveMyMainProperties,
  setDayStartTime,
  type AssignFail,
  type RoomMove,
} from "@/app/admin/cleaning-assign/actions";
import { assignToRoom, unassignFromRoom } from "@/actions/cleaning-assign-room";
import { cancelPersonDay, resolveCancelRequest } from "@/actions/cleaning-assign-shift";
import { AdminDatePicker } from "@/components/admin/shared/admin-date-picker";
import { AdminTimePicker } from "@/components/admin/shared/admin-time-picker";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { AdminToast, useAdminToast } from "@/components/admin/shared/admin-toast";
import { AdminUndoToast } from "@/components/admin/shared/admin-undo-toast";
import type { Dictionary } from "@/lib/i18n";
import { addWarningText, assignFailText, cancelRequestFailText, fill, type CleaningAssignCopy } from "@/lib/cleaning-assign-i18n";
import type { BoardPerson, BoardRoom, DayBoard } from "@/lib/cleaning-assign/data";
import { canAddPerson, canHoldRoom, canRemovePerson, canSwapPerson, carryBadgeDays, directAddWarning, directAddWarnings, isOpenSectionRoom, needMoreCount, sortOpenSection } from "@/lib/cleaning-assign/room-rules";
import { DAILY_CAP, roomWeight } from "@/lib/cleaning-assign/suggest";
import { OverfillConfirm } from "./overfill-confirm";
import { haptic } from "@/lib/haptics";
import { agoText, checkInText, dayLabel, roleLabel, shortDate, timeLabel, timeValue, tokyoTime } from "./format";
import { SwapDialog } from "./swap-dialog";
import "./cleaning-assign.css";

/**
 * 청소 배정 — 하루 보기(PC). 시안 「③ 배정 하루 보기」(https://claude.ai/artifact/Fz6ux5HZDwHtDQ5CmDBV64).
 *
 * 왼쪽 = 그날 청소할 방(미배정 · 밀려 온 방 · 취소된 방이 위, 건물별 목록), 오른쪽 = 신청자 목록(신청 / 배정 전 / 신청 안 함).
 * **넣기 · 빼기(시안 Evr8xV…, 2026-10-23)** — 평소엔 방 안 이름표의 × 로 바로 빼고(5초 「되돌리기」), 빈 방의 「+ 사람」 작은 창에서 넣는다(배정 전이 위).
 * **보통 인원보다 많이 넣으려 하면 확인 창(시안 P297A6…, 2026-10-23)** — 관리자 실수 방지. 넣은 뒤엔 방 줄에 주황 「3/2 · 1명 많음」.
 * **사람을 누르면 고른 상태** — 방 줄 왼쪽에 체크 원, 줄 아무 데나 누르면 그 사람을 넣기 ↔ 빼기(끌기 없이 누르기로 — 키보드 · 한 손 조작).
 * 저장은 방 한 건씩 서버 액션으로. 다른 담당자와 겹치면 「방금 다른 담당자가 바꿨어요」 + 새로 불러오기. 20초마다 새로 불러온다(실시간).
 * docs/product/37-cleaning-shift-assignment.md 「4-2」
 */

type Shared = Dictionary["admin"]["shared"];
type ListTab = "applied" | "waiting" | "none";

type Props = {
  board: DayBoard;
  copy: CleaningAssignCopy;
  locale: string;
  today: string;
  shared: Shared;
  propertyLabels: Record<string, string>;
  roomOptions: { roomKey: string; propertyName: string; label: string }[];
  canCompare: boolean;
  /** 담당 바꾸기 · 넘기기(`cleaning.assign_swap`) — 사람마다 켜 준 사람만. */
  canSwap: boolean;
  /** 재류카드가 만료된 사람(빨간 「재류카드 만료」 칩 — 배정은 막지 않는다, docs/product/41 「만료 표시」). */
  expiredCardUserIds?: string[];
};

const REFRESH_MS = 20_000;

export function AssignDayBoard({ board, copy, locale, today, shared, propertyLabels, roomOptions, canCompare, canSwap, expiredCardUserIds = [] }: Props) {
  const expiredCards = new Set(expiredCardUserIds);
  const cardChip = (userId: string) =>
    expiredCards.has(userId) ? (
      <small className="cas-idexp" title={copy.cardExpiredHint}>
        {copy.cardExpired}
      </small>
    ) : null;
  const router = useRouter();
  const { toast, showToast, dismiss } = useAdminToast();
  const [pending, startTransition] = useTransition();
  const [pickId, setPickId] = useState<string | null>(null);
  const [tab, setTab] = useState<ListTab>("applied");
  const [query, setQuery] = useState("");
  const [onlyMine, setOnlyMine] = useState(board.mainProperties.length > 0);
  const [menuRoom, setMenuRoom] = useState<string | null>(null);
  const [deferRoom, setDeferRoom] = useState<{ roomKey: string; origin: string; until: string; reason: string } | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [buildingPicker, setBuildingPicker] = useState(false);
  const buildingMenu = useRef<HTMLDivElement>(null);
  // 건물 고르기 — 바깥을 누르거나 Esc 면 닫는다.
  useEffect(() => {
    if (!buildingPicker) return;
    const onDown = (event: PointerEvent) => {
      if (!buildingMenu.current?.contains(event.target as Node)) setBuildingPicker(false);
    };
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setBuildingPicker(false);
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [buildingPicker]);
  const [now, setNow] = useState(() => Date.now());
  const [timeEdit, setTimeEdit] = useState<string | null>(null);
  const [showAllRooms, setShowAllRooms] = useState<Record<string, boolean>>({});
  const [peopleLimit, setPeopleLimit] = useState(40);
  // 담당 바꾸기 — 막대의 「다른 사람과 바꾸기」 → 바꿀 사람 고르기(swapMode) → 교체 창(swapPair). 방 ⋯ 메뉴는 roomSwap 으로 누구에게를 고른다.
  const [swapMode, setSwapMode] = useState(false);
  const [swapPair, setSwapPair] = useState<{ aId: string; bId: string; only?: string[] } | null>(null);
  const [roomSwap, setRoomSwap] = useState<{ roomKey: string; fromId: string } | null>(null);
  // 되돌리기 정보는 원래 날짜를 같이 기억한다 — 토스트가 떠 있는 사이 날짜를 바꿔도 그 날을 고친다(문서 45 A14).
  const [swapUndo, setSwapUndo] = useState<{ stamp: number; message: string; date: string; moves: RoomMove[] } | null>(null);
  const [changedKeys, setChangedKeys] = useState<Set<string>>(new Set());
  // 빈 방 「+ 사람」 작은 창 · 뺀 뒤 5초 「되돌리기」.
  const [seatFor, setSeatFor] = useState<string | null>(null);
  const seatMenu = useRef<HTMLDivElement>(null);
  // 보통 인원(객실 설정, 기본 1명)이 이미 찬 방에 더 넣을 때 — 확인 창.
  const [overfill, setOverfill] = useState<{ room: BoardRoom; userId: string } | null>(null);
  const [seatUndo, setSeatUndo] = useState<{ stamp: number; message: string; date: string; roomKey: string; userId: string } | null>(null);
  useEffect(() => {
    if (!seatFor) return;
    const onDown = (event: PointerEvent) => {
      if (!seatMenu.current?.contains(event.target as Node)) setSeatFor(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [seatFor]);

  const label = (name: string) => propertyLabels[name] ?? name;
  const people = board.people;
  const personById = useMemo(() => new Map(people.map((p) => [p.userId, p])), [people]);
  const picked = pickId ? (personById.get(pickId) ?? null) : null;

  // 실시간 — 화면이 보일 때만 20초마다 새로 불러온다.
  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(Date.now());
      if (document.visibilityState === "visible" && !pending) router.refresh();
    }, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [router, pending]);

  // Esc 는 맨 위 것만 닫는다 — 창 · 작은 창 · 메뉴가 열려 있으면 그것만 닫고, 고른 사람(넣기 모드)은 그대로 둔다(2026-10-23).
  const overlayOpen = Boolean(overfill || seatFor || menuRoom || deferRoom || addOpen || buildingPicker || roomSwap || swapPair);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (!overlayOpen) setPickId(null);
      setMenuRoom(null);
      setDeferRoom(null);
      setSwapMode(false);
      setRoomSwap(null);
      setAddOpen(false);
      setBuildingPicker(false);
      setSeatFor(null);
      setOverfill(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [overlayOpen]);

  function run(task: () => Promise<{ ok: true } | AssignFail>, success?: string, failText: (reason: string, copy: CleaningAssignCopy) => string = assignFailText) {
    startTransition(async () => {
      const result = await task();
      if (result.ok) {
        haptic("success");
        if (success) showToast(success);
      } else {
        haptic("error");
        showToast(failText(result.reason, copy));
      }
      router.refresh();
    });
  }

  // 미루기 · 처리 끝 — 5초 「실행 취소」. 지난 뒤에는 방 줄의 「되돌리기」(둘 다 뺀 배정까지 다시 넣는다).
  const [undo, setUndo] = useState<{ stamp: number; message: string; date: string; roomKey: string; originDate: string } | null>(null);
  function hold(room: { roomKey: string; propertyName: string; roomLabel: string }, input: { originDate: string; kind: "defer" | "resolved"; untilDate?: string; reason?: string }) {
    const name = room.roomLabel === room.propertyName ? label(room.propertyName) : `${label(room.propertyName)} ${room.roomLabel}`;
    const date = board.date;
    startTransition(async () => {
      const result = await holdRoom({ date, roomKey: room.roomKey, ...input });
      if (result.ok) {
        haptic("success");
        setUndo({
          date,
          message: input.kind === "resolved" ? fill(copy.heldResolved, { room: name }) : fill(copy.heldDeferred, { date: shortDate(input.untilDate ?? nextDay(board.date)), room: name }),
          originDate: input.originDate,
          roomKey: room.roomKey,
          stamp: Date.now(),
        });
      } else {
        haptic("error");
        showToast(assignFailText(result.reason, copy));
      }
      router.refresh();
    });
  }

  // 담당 바꾸기 실행 — 바뀐 줄을 잠깐 옅은 보라로 표시 + 5초 「되돌리기」(거꾸로 옮기기).
  function reassign(moves: RoomMove[], message: string) {
    const date = board.date;
    startTransition(async () => {
      const result = await reassignRooms({ date, moves });
      if (result.ok) {
        haptic("success");
        setSwapUndo({ date, message, moves, stamp: Date.now() });
        setChangedKeys(new Set(moves.map((m) => m.roomKey)));
        window.setTimeout(() => setChangedKeys(new Set()), 4000);
      } else {
        haptic("error");
        showToast(assignFailText(result.reason, copy));
      }
      router.refresh();
    });
  }
  function undoReassign(date: string, moves: RoomMove[]) {
    const back = moves.map((m) => ({ fromUserId: m.toUserId, roomKey: m.roomKey, toUserId: m.fromUserId }));
    startTransition(async () => {
      const result = await reassignRooms({ date, moves: back });
      if (result.ok) {
        haptic("success");
        showToast(copy.heldUndone);
      } else {
        haptic("error");
        showToast(assignFailText(result.reason, copy));
      }
      setChangedKeys(new Set());
      router.refresh();
    });
  }
  const openSwap = (aId: string, bId: string, only?: string[]) => {
    setSwapMode(false);
    setRoomSwap(null);
    setMenuRoom(null);
    setSwapPair({ aId, bId, only });
  };

  const visibleProperty = (name: string) => !onlyMine || board.mainProperties.length === 0 || board.mainProperties.includes(name);
  // 제안 넣기 서버 액션에 보내는 범위 — 위 거르기와 같은 값(null = 전 건물). 버튼의 「N개」 = 서버가 넣는 수(문서 45 A12).
  const visibleProperties = onlyMine && board.mainProperties.length > 0 ? board.mainProperties : null;

  const rooms = board.rooms.filter((room) => visibleProperty(room.propertyName));
  const cancelledRooms = rooms.filter((room) => room.cancelled && room.people.length > 0);
  // 정한 날 도착한 · 밀려 온 방이 맨 위(문서 45 R10).
  const openRooms = sortOpenSection(rooms.filter(isOpenSectionRoom));
  const shortKeys = new Set(board.shortRoomKeys);
  // 「N개 남음」은 눈앞 목록(「내 건물」 거르기) 기준(문서 45 L5).
  const shortCount = openRooms.filter((room) => shortKeys.has(room.roomKey)).length;
  const openKeys = new Set(openRooms.map((room) => room.roomKey));
  const restRooms = rooms.filter((room) => !room.cancelled && !openKeys.has(room.roomKey));
  const byBuilding = new Map<string, BoardRoom[]>();
  for (const room of restRooms) byBuilding.set(room.propertyName, [...(byBuilding.get(room.propertyName) ?? []), room]);
  const suggestCount = openRooms.reduce((sum, room) => sum + room.suggested.length, 0);
  // 미배정도 건물별로 나눠 객실 순서대로(board.rooms 가 이미 건물 순서 → 객실 번호 순) — 건물 이름은 묶음 제목에 한 번만.
  const openByBuilding = new Map<string, BoardRoom[]>();
  for (const room of openRooms) openByBuilding.set(room.propertyName, [...(openByBuilding.get(room.propertyName) ?? []), room]);

  const roomTitle = (room: { propertyName: string; roomLabel: string }) => (room.roomLabel === room.propertyName ? label(room.propertyName) : `${label(room.propertyName)} ${room.roomLabel}`);

  // 빼기 — 바로 저장하고 5초 「되돌리기」(다시 넣기). 이름표 × · 고른 상태의 체크 해제가 같이 쓴다.
  function removeSeat(room: BoardRoom, userId: string) {
    const name = personById.get(userId)?.name ?? room.people.find((p) => p.userId === userId)?.name ?? "";
    const date = board.date;
    startTransition(async () => {
      const result = await unassignFromRoom({ date, roomKey: room.roomKey, userId });
      if (result.ok) {
        haptic("light");
        // 청소 중 · 끝난 방은 뺄 수만 있고 다시 넣을 수 없다(문서 45 A2~A4) — 그때는 되돌리기를 내밀지 않는다.
        const message = fill(copy.seatRemoved, { name, room: roomTitle(room) });
        if (canAddPerson(room)) setSeatUndo({ date, message, roomKey: room.roomKey, stamp: Date.now(), userId });
        else showToast(message);
      } else {
        haptic("error");
        showToast(assignFailText(result.reason, copy));
      }
      router.refresh();
    });
  }

  function addSeat(room: BoardRoom, userId: string, confirmed = false) {
    setSeatFor(null);
    // 보통 인원 · 하루 몫을 넘겨도 막지 않고 확인만 받는다(문서 37 4-2-e · 문서 45 L6).
    const warning = directAddWarning({ assignedCount: room.people.length, usualHeadcount: room.usualHeadcount }, personById.get(userId)?.load ?? 0);
    if (!confirmed && (warning.overHeadcount || warning.overCap)) {
      setOverfill({ room, userId });
      return;
    }
    setOverfill(null);
    startTransition(async () => {
      const result = await assignToRoom({ date: board.date, roomKey: room.roomKey, userId });
      if (result.ok) haptic("medium");
      else {
        haptic("error");
        showToast(assignFailText(result.reason, copy));
      }
      router.refresh();
    });
  }

  const overfillDialog = (room: BoardRoom, userId: string) => {
    const usual = Math.max(1, room.usualHeadcount);
    const person = personById.get(userId);
    const total = room.people.length + 1;
    const trainee = Boolean(person?.trainee) || room.people.some((p) => p.trainee);
    const load = person?.load ?? 0;
    const weight = roomWeight(room.usualHeadcount);
    const warning = directAddWarning({ assignedCount: room.people.length, usualHeadcount: room.usualHeadcount }, load);
    const capWords = { cap: DAILY_CAP, load, name: person?.name ?? "", next: load + weight, weight };
    const hints = [...(trainee ? [copy.overTrainee] : []), ...(warning.overHeadcount && warning.overCap ? [fill(copy.capHint, capWords)] : [])];
    return (
      <OverfillConfirm
        copy={copy}
        title={warning.overHeadcount ? fill(copy.overTitle, { n: usual, room: roomTitle(room) }) : fill(copy.capTitle, capWords)}
        body={warning.overHeadcount ? fill(copy.overBody, { n: room.people.length, name: person?.name ?? "", names: room.people.map((p) => p.name).join(" · "), total }) : fill(copy.capBody, capWords)}
        hints={hints}
        confirmLabel={warning.overHeadcount ? fill(copy.overConfirm, { total }) : copy.capConfirm}
        busy={pending}
        onKeep={() => setOverfill(null)}
        onConfirm={() => addSeat(room, userId, true)}
      >
        <div className="cas-over__faces">
          {room.people.map((p) => (
            <span key={p.userId} className="cas-over__face">
              {p.name.slice(0, 1)}
            </span>
          ))}
          <span className="cas-over__face is-new">{person?.name.slice(0, 1)}</span>
          <span className="cas-sp" />
          <b>{fill(copy.overCount, { n: usual, total })}</b>
        </div>
      </OverfillConfirm>
    );
  };

  const toggleRoom = (room: BoardRoom) => {
    if (!picked) return;
    const inRoom = room.people.some((p) => p.userId === picked.userId);
    if (inRoom) removeSeat(room, picked.userId);
    else addSeat(room, picked.userId);
  };

  // 「+ 사람」 작은 창 — 그날 신청한 사람(취소 제외) 중 그 방에 없는 사람, 방이 적은 사람(배정 전)이 위.
  const seatPicker = (room: BoardRoom) => {
    const inRoom = new Set(room.people.map((p) => p.userId));
    const options = people
      .filter((p) => p.applied && !p.cancelled && !inRoom.has(p.userId))
      .sort((a, b) => a.rooms.length - b.rooms.length || a.name.localeCompare(b.name, "ko"));
    const suggested = new Set(room.suggested.map((s) => s.userId));
    return (
      <div className="cas-seatpop" role="dialog" aria-label={fill(copy.seatAddAria, { room: roomTitle(room) })} ref={seatMenu}>
        <span className="cas-seatpop__t">{fill(copy.seatPickerTitle, { room: roomTitle(room) })}</span>
        {options.length === 0 ? <p className="cas-seatpop__none">{copy.seatNoneLeft}</p> : null}
        {options.map((p) => (
          <button key={p.userId} type="button" className="cas-seatpop__row" disabled={pending} onClick={() => addSeat(room, p.userId)}>
            <span className="cas-av" aria-hidden="true">
              {p.name.slice(0, 1)}
            </span>
            <b>{p.name}</b>
            {cardChip(p.userId)}
            {suggested.has(p.userId) ? <small className="is-sug">{copy.suggest}</small> : null}
            <span className={p.rooms.length === 0 ? "is-warn" : ""}>{p.rooms.length === 0 ? copy.seatWaiting : fill(copy.seatRoomsN, { n: p.rooms.length })}</span>
          </button>
        ))}
      </div>
    );
  };

  const roomInfo = (room: BoardRoom) => checkInText(room, copy);

  // 방 ⋯ 메뉴 「담당 바꾸기…」 → 누구에게(서로 바꾸기 · 방 없는 신청자에게 넘기기). 여러 명이 든 방은 먼저 누구 자리인지 고른다.
  const roomSwapPicker = (room: BoardRoom) => {
    if (!roomSwap) return null;
    const inRoom = new Set(room.people.map((p) => p.userId));
    const targets = people.filter((p) => p.applied && !p.cancelled && !inRoom.has(p.userId));
    const roomName = room.roomLabel === room.propertyName ? label(room.propertyName) : `${label(room.propertyName)} ${room.roomLabel}`;
    return (
      <div className="cas-pop is-wide cas-swappick" role="dialog" aria-label={copy.swapMenu} onClick={(event) => event.stopPropagation()}>
        <b className="cas-pop__t">{fill(copy.swapWho, { names: room.people.map((p) => p.name).join(" · "), room: roomName })}</b>
        {room.people.filter((p) => canSwapPerson(room, p.hasRecord)).length > 1 ? (
          <div className="cas-swappick__from" role="radiogroup" aria-label={copy.swapFrom}>
            {room.people.filter((p) => canSwapPerson(room, p.hasRecord)).map((p) => (
              <button key={p.userId} type="button" role="radio" aria-checked={roomSwap.fromId === p.userId} className={roomSwap.fromId === p.userId ? "on" : ""} onClick={() => setRoomSwap({ ...roomSwap, fromId: p.userId })}>
                {p.name}
              </button>
            ))}
          </div>
        ) : null}
        {targets.map((p) => (
          <button key={p.userId} type="button" className="cas-swappick__row" onClick={() => openSwap(roomSwap.fromId, p.userId, [room.roomKey])}>
            <span>
              <b>{p.name}</b>
              <small>{p.rooms.length > 0 ? fill(copy.roomsN, { n: p.rooms.length }) : copy.swapNoneLeft}</small>
            </span>
            <em>{p.rooms.length > 0 ? copy.swapVerb : copy.giveVerb}</em>
          </button>
        ))}
      </div>
    );
  };

  const roomRow = (room: BoardRoom, opts: { open?: boolean; grouped?: boolean } = {}) => {
    const mine = picked ? room.people.some((p) => p.userId === picked.userId) : false;
    const need = needMoreCount(room, room.people.length);
    const origin = room.carriedFrom ?? board.date;
    // 넣기는 대기 방만, 빼기는 기록 없는 사람만(문서 45 표 2) — 판단은 공용 함수 하나.
    const addable = canAddPerson(room);
    const pickedSeat = picked ? room.people.find((p) => p.userId === picked.userId) : undefined;
    const toggleable = Boolean(picked) && (pickedSeat ? canRemovePerson(room, pickedSeat.hasRecord) : addable);
    const canSeat = !picked && addable && room.people.length < Math.max(1, room.usualHeadcount);
    const carryDaysN = carryBadgeDays(room);
    const swappable = canSwap ? room.people.filter((p) => canSwapPerson(room, p.hasRecord)) : [];
    const holdable = canHoldRoom(room);
    // 제안 버튼(「김현준 넣기」)이 있으면 「+」는 아이콘만 — 다른 사람을 고를 때만 연다.
    const iconSeat = canSeat && Boolean(opts.open) && room.suggested.length > 0;
    return (
      <div
        key={room.roomKey}
        className={`cas-room${mine ? " is-mine" : ""}${toggleable ? " is-toggle" : ""}${changedKeys.has(room.roomKey) ? " is-changed" : ""}${room.status !== "pending" ? " is-quiet" : ""}`}
        onClick={toggleable && !pending ? () => toggleRoom(room) : undefined}
      >
        {toggleable ? (
          <button
            type="button"
            role="checkbox"
            aria-checked={mine}
            aria-label={`${roomTitle(room)} — ${mine ? copy.removeHere : copy.seatVerbAdd}`}
            className={`cas-seatcheck${mine ? " is-on" : ""}`}
            disabled={pending}
            onClick={(event) => {
              event.stopPropagation();
              toggleRoom(room);
            }}
          >
            <Check aria-hidden="true" />
          </button>
        ) : null}
        <div className="cas-room__id">
          {opts.open && !opts.grouped ? <span className="cas-room__bld">{label(room.propertyName)}</span> : null}
          <span className="cas-room__no">{room.roomLabel === room.propertyName ? label(room.propertyName) : room.roomLabel}</span>
          {!opts.open ? <span className="cas-room__sub">{roomInfo(room)}</span> : null}
        </div>
        <div className="cas-room__body">
          {carryDaysN ? <span className="cas-tag is-warn">{fill(copy.tagCarry, { n: carryDaysN })}</span> : null}
          {room.source === "extra" ? <span className="cas-tag is-blue">{copy.tagExtra}</span> : null}
          {room.people.length > Math.max(1, room.usualHeadcount) ? (
            <span className="cas-tag is-over">
              {fill(copy.overTag, { have: room.people.length, more: room.people.length - Math.max(1, room.usualHeadcount), need: Math.max(1, room.usualHeadcount) })}
            </span>
          ) : room.usualHeadcount > 1 ? (
            <span className="cas-tag">
              {need > 0 ? fill(copy.tagBig, { have: room.people.length, more: need, need: room.usualHeadcount }) : copy.bigRoom}
            </span>
          ) : null}
          {room.deferredUntil ? <span className="cas-tag is-warn">{fill(copy.deferredTo, { date: shortDate(room.deferredUntil) })}</span> : null}
          {room.status === "progress" ? (
            <span className="cas-tag is-pri">{room.partial ? fill(copy.statusPartial, room.partial) : copy.statusProgress}</span>
          ) : null}
          {room.status === "done" ? <span className="cas-tag">{room.resolvedHold ? copy.tagResolved : copy.statusDone}</span> : null}
          {opts.open ? (() => { const noteText = [roomInfo(room), room.note, room.holdReason].filter(Boolean).join(" · "); return <span className="cas-room__note" title={noteText}>{noteText}</span>; })() : null}
          {room.people.map((p) =>
            !picked && canRemovePerson(room, p.hasRecord) ? (
              // 이름표 — 마우스를 올리면 ×, 누르면 바로 빠지고 5초 「되돌리기」.
              <span key={p.userId} className="cas-token" title={p.by ? `${p.by} · ${tokyoTime(p.at, true)}` : undefined}>
                <span className="cas-av" aria-hidden="true">
                  {p.name.slice(0, 1)}
                </span>
                {p.name}
                {p.trainee ? <small>{fill(copy.traineeShort, { n: personById.get(p.userId)?.traineeCount ?? "" })}</small> : null}
                {cardChip(p.userId)}
                <button type="button" className="cas-token__x" aria-label={fill(copy.seatRemoveAria, { name: p.name, room: roomTitle(room) })} disabled={pending} onClick={() => removeSeat(room, p.userId)}>
                  <X aria-hidden="true" />
                </button>
              </span>
            ) : (
              <span key={p.userId} className={`cas-chip${picked?.userId === p.userId ? " is-picked" : ""}`} title={p.by ? `${p.by} · ${tokyoTime(p.at, true)}` : undefined}>
                {p.name}
                {p.trainee ? <small>{fill(copy.traineeShort, { n: personById.get(p.userId)?.traineeCount ?? "" })}</small> : null}
                {cardChip(p.userId)}
              </span>
            ),
          )}
        </div>
        <div className="cas-room__act" onClick={(event) => event.stopPropagation()}>
          {room.usualHeadcount > 1 && room.people.length > 0 ? <span className="cas-room__count">{`${room.people.length}/${room.usualHeadcount}`}</span> : null}
          {toggleable ? <span className={`cas-room__verb${mine ? " is-on" : ""}`}>{mine ? copy.removeHere : copy.seatVerbAdd}</span> : null}
          {!picked && opts.open && room.suggested.length > 0 ? (
            <>
              <span className="cas-room__hint">{copy.suggest}</span>
              <button
                type="button"
                className="cas-btn is-soft"
                disabled={pending}
                onClick={() => run(() => assignToRoom({ date: board.date, roomKey: room.roomKey, userId: room.suggested[0].userId }))}
              >
                {fill(copy.put, { name: room.suggested[0].name })}
              </button>
            </>
          ) : null}
          {canSeat ? (
            <span className="cas-seat">
              <button
                type="button"
                className={`cas-seatbtn${iconSeat ? " is-icon" : room.people.length > 0 ? " is-more" : ""}`}
                aria-expanded={seatFor === room.roomKey}
                aria-haspopup="dialog"
                aria-label={fill(copy.seatAddAria, { room: roomTitle(room) })}
                onClick={() => setSeatFor(seatFor === room.roomKey ? null : room.roomKey)}
              >
                <Plus aria-hidden="true" />
                {iconSeat ? null : room.people.length > 0 ? copy.seatAddMore : copy.seatAdd}
              </button>
              {seatFor === room.roomKey ? seatPicker(room) : null}
            </span>
          ) : null}
          {room.deferredUntil || room.resolvedHold ? (
            <button type="button" className="cas-btn is-ghost" disabled={pending} onClick={() => run(() => releaseHold({ date: board.date, originDate: origin, roomKey: room.roomKey }))}>
              {copy.undoHold}
            </button>
          ) : holdable || swappable.length > 0 ? (
            <div className="cas-menu">
              <button type="button" className="cas-icon" aria-label={copy.moreActions} aria-expanded={menuRoom === room.roomKey} onClick={() => setMenuRoom(menuRoom === room.roomKey ? null : room.roomKey)}>
                <MoreHorizontal aria-hidden="true" />
              </button>
              {menuRoom === room.roomKey ? (
                <div className="cas-pop" role="menu">
                  {swappable.length > 0 ? (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        className="is-swap"
                        onClick={(event) => {
                          event.stopPropagation();
                          setRoomSwap({ fromId: swappable[0].userId, roomKey: room.roomKey });
                        }}
                      >
                        <ArrowLeftRight aria-hidden="true" />
                        {copy.swapMenu}
                      </button>
                      {holdable ? <span className="cas-pop__sep" /> : null}
                    </>
                  ) : null}
                  {holdable ? (
                    <>
                      <button type="button" role="menuitem" onClick={() => setDeferRoom({ origin, reason: "", roomKey: room.roomKey, until: nextDay(board.date) })}>
                        {copy.deferNextDay}
                      </button>
                      <button type="button" role="menuitem" onClick={() => setDeferRoom({ origin, reason: "", roomKey: room.roomKey, until: "" })}>
                        {copy.deferPick}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuRoom(null);
                          hold(room, { kind: "resolved", originDate: origin });
                        }}
                      >
                        {copy.resolve}
                      </button>
                    </>
                  ) : null}
                </div>
              ) : null}
              {menuRoom === room.roomKey && roomSwap?.roomKey === room.roomKey ? roomSwapPicker(room) : null}
            </div>
          ) : null}
        </div>
      </div>
    );
  };

  // ── 사람 목록 ──
  const applied = people.filter((p) => p.applied && !p.cancelled);
  const waiting = applied.filter((p) => p.rooms.length === 0);
  // 「미신청」은 서버(src/lib/cleaning-assign/data.ts)가 정한 값만 쓴다 — 여기서 역할 · 팀을 다시 보지 않는다(0-J J3c).
  const notApplied = people.filter((p) => p.notApplied);
  const q = query.trim().toLowerCase();
  const matches = (p: BoardPerson) => !q || p.name.toLowerCase().includes(q) || p.phone.replace(/\D/g, "").endsWith(q.replace(/\D/g, "") || "_");
  const list =
    tab === "none"
      ? notApplied.filter(matches).sort((a, b) => (b.lastWorked ?? "").localeCompare(a.lastWorked ?? "") || a.name.localeCompare(b.name, locale))
      : (tab === "waiting" ? waiting : [...applied, ...people.filter((p) => p.cancelled)])
          .filter(matches)
          .sort((a, b) => Number(a.rooms.length > 0 || a.cancelled) - Number(b.rooms.length > 0 || b.cancelled) || a.name.localeCompare(b.name, locale));
  const suggestFor = new Map<string, string>();
  for (const room of openRooms) for (const s of room.suggested) if (!suggestFor.has(s.userId)) suggestFor.set(s.userId, `${label(room.propertyName)} ${room.roomLabel}`);

  const personSub = (p: BoardPerson) => {
    if (p.cancelled) return p.rooms.length > 0 ? fill(copy.statePersonCancelledKept, { n: p.rooms.length }) : copy.statePersonCancelled;
    if (p.rooms.length === 0) return suggestFor.has(p.userId) ? fill(copy.stateWaitingSuggest, { room: suggestFor.get(p.userId)! }) : copy.stateWaiting;
    const rooms = p.rooms.map((r) => `${label(r.propertyName)} ${r.roomLabel}${r.withOthers > 0 ? ` ${fill(copy.withOthers, { n: r.withOthers + 1 })}` : ""}`).join(" · ");
    return fill(copy.stateAssigned, { n: p.rooms.length, rooms });
  };

  const stats = [
    { label: copy.statRooms, n: board.counts.rooms, unit: copy.unitRoom, warn: false },
    { label: copy.statOpen, n: board.counts.open, unit: copy.unitRoom, warn: board.counts.open > 0 },
    { label: copy.statApplied, n: board.counts.applied, unit: copy.unitPerson, warn: false },
    { label: copy.statAssigned, n: board.counts.assigned, unit: copy.unitPerson, warn: false },
    { label: copy.statWaiting, n: board.counts.waiting, unit: copy.unitPerson, warn: board.counts.waiting > 0 },
  ];

  const mineList = board.mainProperties.map(label).join(" · ");

  return (
    <div className="cas" onClick={() => { if (menuRoom) setMenuRoom(null); if (roomSwap) setRoomSwap(null); }}>
      <div className="cas-bar">
        <div className="cas-seg" role="tablist" aria-label={copy.title}>
          <span role="tab" aria-selected="true" className="on">
            {copy.viewDay}
          </span>
          <Link role="tab" aria-selected="false" href={`/admin/cleaning-assign?view=month&ym=${board.date.slice(0, 7)}`}>
            {copy.viewMonth}
          </Link>
        </div>
        <AdminDatePicker
          date={board.date}
          todayDate={today}
          localeTag={locale}
          basePath="/admin/cleaning-assign"
          allowFuture
          loadMarks={loadOpenMarks}
          markLabel={copy.calendarOpenMark}
          labels={{
            nextDay: shared.dateNextDay,
            nextMonth: shared.dateNextMonth,
            open: shared.dateSelect,
            pastTag: shared.datePastTag,
            prevDay: shared.datePrevDay,
            prevMonth: shared.datePrevMonth,
            today: shared.dateToday,
            todayTag: shared.dateTodayTag,
          }}
        />
        <span className="cas-live">
          <i aria-hidden="true" />
          {board.lastChange ? fill(copy.live, { ago: agoText(board.lastChange.at, now, copy), name: board.lastChange.name }) : copy.liveNone}
        </span>
        <div className="cas-bar__acts">
        <div className="cas-menu" ref={buildingMenu}>
          <button type="button" className="cas-btn is-ghost" aria-expanded={buildingPicker} onClick={() => setBuildingPicker(!buildingPicker)}>
            {onlyMine && board.mainProperties.length > 0 ? fill(copy.myBuildings, { list: mineList }) : copy.allBuildings} ⌄
          </button>
          {buildingPicker ? (
            <BuildingPicker
              copy={copy}
              all={Object.keys(propertyLabels)}
              label={label}
              initial={board.mainProperties}
              onlyMine={onlyMine}
              onShowAll={() => {
                setOnlyMine(false);
                setBuildingPicker(false);
              }}
              onSave={(list) => {
                setBuildingPicker(false);
                setOnlyMine(list.length > 0);
                run(() => saveMyMainProperties({ properties: list }), copy.saved);
              }}
            />
          ) : null}
        </div>
        <button type="button" className="cas-btn is-ghost" onClick={() => setAddOpen(true)}>
          {copy.addRoom}
        </button>
        <button
          type="button"
          className="cas-btn is-soft"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const result = await applyDaySuggestions({ date: board.date, onlyFixed: true, properties: visibleProperties });
              showToast(result.ok ? (result.added > 0 ? fill(copy.added, { n: result.added }) : copy.nothingToAdd) : copy.failed);
              router.refresh();
            })
          }
        >
          {copy.fixedFirst}
        </button>
        <Link className="cas-btn is-ghost" href="/admin/cleaning-assign/settings">
          {copy.settingsLink}
        </Link>
        {canCompare ? (
          <Link className="cas-btn is-ghost" href={`/admin/cleaning-assign/compare?ym=${board.date.slice(0, 7)}`}>
            {copy.compareLink}
          </Link>
        ) : null}
        </div>
      </div>

      <div className="cas-stats">
        {stats.map((s) => (
          <div key={s.label}>
            <span>{s.label}</span>
            <b className={s.warn ? "is-warn" : ""}>
              {s.n}
              <small>{s.unit}</small>
            </b>
          </div>
        ))}
      </div>

      <div className="cas-grid">
        <section className="cas-rooms" aria-label={copy.statRooms}>
          {picked ? (
            <div className="cas-pickbar" role="status">
              {swapMode ? (
                <span>
                  <b>{fill(copy.swapPickTarget, { name: picked.name })}</b> {copy.swapTargetHint}
                </span>
              ) : (
                <span>{fill(copy.pickBanner, { n: picked.rooms.length, name: picked.name })}</span>
              )}
              <span className="cas-sp" />
              {canSwap && !swapMode && picked.rooms.length > 0 ? (
                <button type="button" className="cas-btn is-pri cas-swapbtn" onClick={() => setSwapMode(true)}>
                  <ArrowLeftRight aria-hidden="true" />
                  {copy.swapWith}
                </button>
              ) : null}
              <button
                type="button"
                className="cas-btn is-ghost"
                onClick={() => {
                  if (swapMode) setSwapMode(false);
                  else setPickId(null);
                }}
              >
                {swapMode ? copy.swapCancel : copy.pickClear}
              </button>
            </div>
          ) : null}

          <div className="cas-h">
            <h2>{copy.openTitle}</h2>
            <span className={openRooms.length ? "is-warn" : ""}>{openRooms.length}</span>
            {shortCount > 0 ? <span className="is-warn">{fill(copy.suggestShort, { n: shortCount })}</span> : null}
            <span className="cas-sp" />
            {suggestCount > 0 && !picked ? (
              <button
                type="button"
                className="cas-btn is-pri"
                disabled={pending}
                onClick={() =>
                  startTransition(async () => {
                    const result = await applyDaySuggestions({ date: board.date, properties: visibleProperties });
                    showToast(result.ok ? (result.added > 0 ? fill(copy.added, { n: result.added }) : copy.nothingToAdd) : copy.failed);
                    router.refresh();
                  })
                }
              >
                {fill(copy.applyAll, { n: suggestCount })}
              </button>
            ) : null}
          </div>
          {openRooms.length === 0 && cancelledRooms.length === 0 ? <p className="cas-empty">{board.rooms.length === 0 ? copy.noRooms : copy.noOpen}</p> : null}
          {[...openByBuilding.entries()].map(([name, list]) => (
            <div key={name} className="cas-bld is-open">
              <div className="cas-h is-sub">
                <h3>{label(name)}</h3>
                <span>{list.length}</span>
              </div>
              {list.map((room) => roomRow(room, { grouped: true, open: true }))}
            </div>
          ))}

          {cancelledRooms.map((room) => (
            <div key={room.roomKey} className="cas-room is-cancelled">
              <div className="cas-room__id">
                <span className="cas-room__bld">{label(room.propertyName)}</span>
                <span className="cas-room__no">{room.roomLabel === room.propertyName ? label(room.propertyName) : room.roomLabel}</span>
              </div>
              <div className="cas-room__body">
                <span className="cas-tag is-danger">{copy.tagCancelled}</span>
                <span className="cas-room__note">{fill(copy.cancelledBody, { names: room.people.map((p) => p.name).join(" · ") })}</span>
              </div>
              <div className="cas-room__act is-stack">
                {room.people.map((p) => (
                  <div key={p.userId} className="cas-room__pair">
                    {/* 예약 취소된 방 — 기록 없는 사람만 뺀다(문서 45 A6). */}
                    {canRemovePerson(room, p.hasRecord) ? (
                      <button
                        type="button"
                        className="cas-btn is-gray"
                        disabled={pending}
                        onClick={() => {
                          setPickId(p.userId);
                          run(() => unassignFromRoom({ date: board.date, roomKey: room.roomKey, userId: p.userId }));
                        }}
                      >
                        {`${p.name} · ${copy.attachElsewhere}`}
                      </button>
                    ) : (
                      <span className="cas-room__note">{`${p.name} · ${copy.boardHasRecordTag}`}</span>
                    )}
                    <button type="button" className="cas-btn is-danger-text" disabled={pending} onClick={() => run(() => cancelPersonDay({ date: board.date, userId: p.userId }))}>
                      {copy.cancelDay}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))}

          {[...byBuilding.entries()].map(([name, list]) => {
            const limit = showAllRooms[name] ? list.length : 12;
            return (
              <div key={name} className="cas-bld">
                <div className="cas-h">
                  <h2>{label(name)}</h2>
                  <span>{list.length}</span>
                </div>
                {list.slice(0, limit).map((room) => roomRow(room))}
                {list.length > limit ? (
                  <button type="button" className="cas-more" onClick={() => setShowAllRooms({ ...showAllRooms, [name]: true })}>
                    {fill(copy.roomsMore, { n: list.length - limit, name: label(name) })}
                  </button>
                ) : null}
              </div>
            );
          })}
        </section>

        <aside className="cas-people" aria-label={copy.applicants}>
          <div className="cas-h">
            <h2>{copy.applicants}</h2>
            <span>{fill(copy.applicantsSub, { applied: applied.length, none: notApplied.length, total: applied.length + notApplied.length })}</span>
          </div>
          <div className="cas-ptabs">
            <div role="tablist" aria-label={copy.applicants}>
              {(
                [
                  ["applied", fill(copy.tabApplied, { n: applied.length })],
                  ["waiting", fill(copy.tabWaiting, { n: waiting.length })],
                  ["none", fill(copy.tabNone, { n: notApplied.length })],
                ] as const
              ).map(([key, text]) => (
                <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? "on" : ""} onClick={() => setTab(key)}>
                  {text}
                </button>
              ))}
            </div>
            <label className="cas-search">
              <Search aria-hidden="true" />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={copy.searchName} aria-label={copy.searchName} />
            </label>
          </div>
          {tab === "none" ? <p className="cas-hint">{fill(copy.noneHint, { date: dayLabel(board.date, locale) })}</p> : null}
          {list.slice(0, peopleLimit).map((p) =>
            tab === "none" ? (
              <div key={p.userId} className="cas-person">
                <div className="cas-person__main">
                  <span className="cas-person__name">
                    {p.name}
                    <small className="is-muted">{roleLabel(p.role, copy, p.isDeveloper)}</small>
                    {cardChip(p.userId)}
                    {p.priority ? <small>{copy.prio}</small> : null}
                  </span>
                  <span className="cas-person__sub">{p.lastWorked ? fill(copy.lastWorked, { date: shortDate(p.lastWorked), n: p.monthDays }) : copy.neverWorked}</span>
                </div>
                {p.phone ? (
                  <a className="cas-phone" href={`tel:${p.phone.replace(/[^\d+]/g, "")}`}>
                    <Phone aria-hidden="true" />
                    {p.phone}
                  </a>
                ) : null}
                <button type="button" className="cas-btn is-soft" disabled={pending} onClick={() => run(() => addApplicantForDay({ date: board.date, userId: p.userId }), copy.done)}>
                  {copy.putInstead}
                </button>
              </div>
            ) : (
              // 줄 어디를 눌러도 고르지만 버튼 역할은 이름 칸 하나 — 줄 전체를 버튼으로 두면 안의 「취소 받아 주기」 등이 버튼 속 버튼이 된다.
              <div
                key={p.userId}
                className={`cas-person is-pickable${pickId === p.userId ? " is-picked" : ""}${p.cancelled ? " is-quiet" : ""}`}
                onClick={() => {
                  if (p.cancelled) return;
                  if (swapMode && picked && p.userId !== picked.userId) openSwap(picked.userId, p.userId);
                  else setPickId(pickId === p.userId ? null : p.userId);
                }}
              >
                <div className="cas-person__main">
                  <button
                    type="button"
                    className="cas-person__pick"
                    aria-pressed={pickId === p.userId}
                    disabled={p.cancelled}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (swapMode && picked && p.userId !== picked.userId) openSwap(picked.userId, p.userId);
                      else setPickId(pickId === p.userId ? null : p.userId);
                    }}
                  >
                  <span className="cas-person__name">
                    {p.name}
                    {cardChip(p.userId)}
                    {p.priority ? <small>{copy.prio}</small> : null}
                    {p.trainee ? <small title={fill(copy.traineeBuildings, { list: Object.entries(p.traineeByProperty).map(([k, v]) => `${label(k)} ${v}`).join(" · ") })}>{fill(copy.traineeNth, { n: p.traineeCount + (p.rooms.length > 0 ? 0 : 1) })}</small> : null}
                    {p.fixed.slice(0, 1).map((f) => (
                      <small key={f.propertyName} className="is-muted">{`${label(f.propertyName)} ${fill(copy.tierBadge, { n: f.tier })}`}</small>
                    ))}
                    {p.source === "admin" ? <small className="is-muted">{copy.byAdmin}</small> : null}
                  </span>
                  <span className={`cas-person__sub${p.rooms.length === 0 && !p.cancelled ? " is-warn" : ""}`}>{personSub(p)}</span>
                  </button>
                  {p.cancelRequested ? (
                    // 요청 줄(시안 8siDG3… A안, 2026-10-23) — 상자 없이 점 + 한 줄, 아래 알약 칩 둘. 빨강은 이 줄에만.
                    <span className="cas-person__req is-red" onClick={(event) => event.stopPropagation()}>
                      <span className="cas-person__reqline">
                        <i aria-hidden="true" />
                        <b>{copy.cancelRequest}</b>
                        {p.cancelRequestNote ? <span>{p.cancelRequestNote}</span> : null}
                      </span>
                      <span className="cas-person__reqacts">
                        <button type="button" className="cas-reqbtn is-red" disabled={pending} onClick={() => run(() => resolveCancelRequest({ accept: true, date: board.date, userId: p.userId }), undefined, cancelRequestFailText)}>
                          {copy.cancelRequestAccept}
                        </button>
                        <button type="button" className="cas-reqbtn" disabled={pending} onClick={() => run(() => resolveCancelRequest({ accept: false, date: board.date, userId: p.userId }), undefined, cancelRequestFailText)}>
                          {copy.cancelRequestReject}
                        </button>
                      </span>
                    </span>
                  ) : null}
                  {p.traineeAsk ? (
                    <span className="cas-person__req is-amber" onClick={(event) => event.stopPropagation()}>
                      <span className="cas-person__reqline">
                        <i aria-hidden="true" />
                        <b>{copy.traineeAsk}</b>
                      </span>
                      <span className="cas-person__reqacts">
                        <button type="button" className="cas-reqbtn is-pri" disabled={pending} onClick={() => run(() => answerTraineeCheck({ currentCount: p.traineeCount, done: true, userId: p.userId }))}>
                          {copy.traineeDone}
                        </button>
                        <button type="button" className="cas-reqbtn" disabled={pending} onClick={() => run(() => answerTraineeCheck({ currentCount: p.traineeCount, done: false, userId: p.userId }))}>
                          {copy.traineeKeep}
                        </button>
                      </span>
                    </span>
                  ) : null}
                </div>
                {swapMode && picked && p.userId !== picked.userId && !p.cancelled ? (
                  <button type="button" className={`cas-btn is-tiny ${p.rooms.length > 0 ? "is-line" : "is-soft"}`} onClick={(event) => { event.stopPropagation(); openSwap(picked.userId, p.userId); }}>
                    {p.rooms.length > 0 ? copy.swapBtn : copy.giveBtn}
                  </button>
                ) : null}
                <div className="cas-person__time" onClick={(event) => event.stopPropagation()}>
                  {timeEdit === p.userId ? (
                    <div className="cas-timeedit">
                      <AdminTimePicker
                        value={timeValue(p.startMinutes)}
                        ariaLabel={copy.startTime}
                        onChange={(value) => {
                          setTimeEdit(null);
                          run(() => setDayStartTime({ date: board.date, time: value, userId: p.userId }));
                        }}
                      />
                      <button type="button" className="cas-btn is-ghost" onClick={() => { setTimeEdit(null); run(() => setDayStartTime({ date: board.date, time: null, userId: p.userId })); }}>
                        {copy.startTimeReset}
                      </button>
                    </div>
                  ) : (
                    <button type="button" className={`cas-time${p.startException ? " is-ex" : ""}`} aria-label={`${copy.startTime} ${timeLabel(p.startMinutes)}`} onClick={() => setTimeEdit(p.userId)}>
                      {timeLabel(p.startMinutes)}
                    </button>
                  )}
                  {!p.cancelled && p.applied ? (
                    <button type="button" className="cas-quietdanger" disabled={pending} onClick={() => run(() => cancelPersonDay({ date: board.date, userId: p.userId }))}>
                      {copy.cancelDay}
                    </button>
                  ) : null}
                  {p.cancelled ? (
                    // 취소한 일정 되돌리기 — 「대신 넣기」와 같은 서버 액션(취소된 신청을 살린다).
                    <button type="button" className="cas-btn is-soft is-tiny" disabled={pending} onClick={() => run(() => addApplicantForDay({ date: board.date, userId: p.userId }), copy.done)}>
                      {copy.restoreDay}
                    </button>
                  ) : null}
                </div>
              </div>
            ),
          )}
          {list.length > peopleLimit ? (
            <button type="button" className="cas-more" onClick={() => setPeopleLimit(peopleLimit + 40)}>
              {fill(copy.more, { n: list.length - peopleLimit })}
            </button>
          ) : null}
        </aside>
      </div>

      {overfill ? overfillDialog(overfill.room, overfill.userId) : null}

      {deferRoom ? (
        <>
          <div className="modal-scrim on" onClick={() => setDeferRoom(null)} />
          <div className="modal on cas-modal" role="dialog" aria-modal="true" aria-labelledby="cas-defer-t">
            <h3 id="cas-defer-t">{deferRoom.until && deferRoom.until === nextDay(board.date) ? copy.deferNextDay : copy.deferPick}</h3>
            {deferRoom.until !== nextDay(board.date) ? (
              <label className="cas-field">
                <span>{copy.deferUntilLabel}</span>
                <AdminDatePicker
                  value={deferRoom.until}
                  min={nextDay(board.date)}
                  onChange={(value) => setDeferRoom({ ...deferRoom, until: value })}
                  labels={{ nextMonth: shared.dateNextMonth, prevMonth: shared.datePrevMonth, today: shared.dateToday }}
                  localeTag={locale}
                  ariaLabel={copy.deferUntilLabel}
                />
              </label>
            ) : null}
            <label className="cas-field">
              <span>{copy.reasonPlaceholder}</span>
              <input value={deferRoom.reason} maxLength={120} onChange={(event) => setDeferRoom({ ...deferRoom, reason: event.target.value })} />
            </label>
            <div className="cas-modal__f">
              <button type="button" className="cas-btn is-gray" onClick={() => setDeferRoom(null)}>
                {copy.cancel}
              </button>
              <button
                type="button"
                className="cas-btn is-pri"
                disabled={pending || !deferRoom.until}
                onClick={() => {
                  const target = deferRoom;
                  const room = board.rooms.find((item) => item.roomKey === target.roomKey);
                  setDeferRoom(null);
                  setMenuRoom(null);
                  if (room) hold(room, { kind: "defer", originDate: target.origin, reason: target.reason, untilDate: target.until });
                }}
              >
                {copy.confirm}
              </button>
            </div>
          </div>
        </>
      ) : null}

      {addOpen ? (
        <AddRoomDialog
          copy={copy}
          date={board.date}
          locale={locale}
          label={label}
          roomOptions={roomOptions.filter((option) => !board.addBlockedRoomKeys.includes(option.roomKey))}
          usualByRoomKey={board.usualByRoomKey}
          boardRooms={board.rooms}
          people={applied.concat(notApplied)}
          busy={pending}
          onClose={() => setAddOpen(false)}
          onSubmit={(input) => {
            setAddOpen(false);
            run(() => addRoomForDay({ date: board.date, ...input }), copy.done);
          }}
        />
      ) : null}

      {swapPair && personById.get(swapPair.aId) && personById.get(swapPair.bId) ? (
        <SwapDialog
          copy={copy}
          date={board.date}
          locale={locale}
          a={personById.get(swapPair.aId)!}
          b={personById.get(swapPair.bId)!}
          rooms={board.rooms}
          initial={swapPair.only}
          label={label}
          busy={pending}
          onClose={() => setSwapPair(null)}
          onSubmit={(moves) => {
            const a = personById.get(swapPair.aId)!;
            const b = personById.get(swapPair.bId)!;
            setSwapPair(null);
            setPickId(null);
            const oneWay = moves.every((m) => m.fromUserId === a.userId);
            reassign(moves, fill(oneWay && b.rooms.length === 0 ? copy.giveDone : copy.swapDone, { a: a.name, b: b.name, n: moves.length }));
          }}
        />
      ) : null}

      {toast ? <AdminToast message={toast.message} onDismiss={dismiss} /> : null}
      {seatUndo && !toast && !undo && !swapUndo ? (
        <AdminUndoToast
          stamp={seatUndo.stamp}
          message={seatUndo.message}
          undoLabel={copy.undoHold}
          pending={pending}
          onExpire={() => setSeatUndo(null)}
          onUndo={() => {
            const target = seatUndo;
            setSeatUndo(null);
            run(() => assignToRoom({ date: target.date, roomKey: target.roomKey, userId: target.userId }), copy.heldUndone);
          }}
        />
      ) : null}
      {swapUndo && !toast && !undo ? (
        <AdminUndoToast
          stamp={swapUndo.stamp}
          message={swapUndo.message}
          undoLabel={copy.undoHold}
          pending={pending}
          onExpire={() => setSwapUndo(null)}
          onUndo={() => {
            const target = swapUndo;
            setSwapUndo(null);
            undoReassign(target.date, target.moves);
          }}
        />
      ) : null}
      {undo && !toast ? (
        <AdminUndoToast
          stamp={undo.stamp}
          message={undo.message}
          undoLabel={copy.undoHold}
          pending={pending}
          onExpire={() => setUndo(null)}
          onUndo={() => {
            const target = undo;
            setUndo(null);
            run(() => releaseHold({ date: target.date, originDate: target.originDate, roomKey: target.roomKey }), copy.heldUndone);
          }}
        />
      ) : null}
    </div>
  );
}

/** 날짜 고르기 달력의 날짜별 미배정 수 — 실패하면 숫자 없이 둔다. */
async function loadOpenMarks(monthKey: string): Promise<Record<string, number>> {
  const result = await loadOpenCountsForMonth({ ym: monthKey });
  return result.ok ? result.counts : {};
}

function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function BuildingPicker({
  copy,
  all,
  label,
  initial,
  onlyMine,
  onShowAll,
  onSave,
}: {
  copy: CleaningAssignCopy;
  all: string[];
  label: (name: string) => string;
  initial: string[];
  onlyMine: boolean;
  onShowAll: () => void;
  onSave: (list: string[]) => void;
}) {
  const [chosen, setChosen] = useState<string[]>(initial);
  return (
    <div className="cas-pop is-wide" role="dialog" aria-label={copy.pickBuildings} onClick={(event) => event.stopPropagation()}>
      <b className="cas-pop__t">{copy.pickBuildings}</b>
      {all.map((name) => (
        <label key={name} className="cas-check">
          <input type="checkbox" checked={chosen.includes(name)} onChange={(event) => setChosen(event.target.checked ? [...chosen, name] : chosen.filter((n) => n !== name))} />
          {label(name)}
        </label>
      ))}
      <div className="cas-pop__f">
        {onlyMine ? (
          <button type="button" className="cas-btn is-ghost" onClick={onShowAll}>
            {copy.allBuildings}
          </button>
        ) : null}
        <button type="button" className="cas-btn is-pri" onClick={() => onSave(chosen)}>
          {copy.saveBuildings}
        </button>
      </div>
    </div>
  );
}

function AddRoomDialog({
  copy,
  date,
  locale,
  label,
  roomOptions,
  usualByRoomKey,
  boardRooms,
  people,
  busy,
  onClose,
  onSubmit,
}: {
  copy: CleaningAssignCopy;
  date: string;
  locale: string;
  label: (name: string) => string;
  roomOptions: { roomKey: string; propertyName: string; label: string }[];
  usualByRoomKey: Record<string, number>;
  boardRooms: BoardRoom[];
  people: BoardPerson[];
  busy: boolean;
  onClose: () => void;
  onSubmit: (input: { roomKey: string; note: string; userIds: string[] }) => void;
}) {
  const buildings = [...new Set(roomOptions.map((option) => option.propertyName))];
  const [building, setBuilding] = useState(buildings[0] ?? "");
  const [roomKey, setRoomKey] = useState("");
  const [note, setNote] = useState("");
  const [userIds, setUserIds] = useState<string[]>([]);
  // 보통 인원 · 하루 몫을 넘으면 막지 않고 확인 창을 띄운다(문서 45 L6).
  const [confirming, setConfirming] = useState(false);
  const usual = usualByRoomKey[roomKey] ?? 1;
  const warning = directAddWarnings(
    { assignedCount: boardRooms.find((room) => room.roomKey === roomKey)?.people.length ?? 0, usualHeadcount: usual },
    people.filter((p) => userIds.includes(p.userId)).map((p) => ({ load: p.load, name: p.name })),
  );
  const pickedOption = roomOptions.find((option) => option.roomKey === roomKey);
  const warningText = addWarningText(copy, warning, { room: pickedOption ? `${label(pickedOption.propertyName)} ${pickedOption.label}` : "", usual });
  const submit = () => onSubmit({ note, roomKey, userIds });
  // 방 번호 순(7, 8, 3 … 처럼 섞여 오던 것 — 숫자는 숫자 크기대로).
  const rooms = roomOptions
    .filter((option) => option.propertyName === building)
    .sort((a, b) => a.label.localeCompare(b.label, "ko", { numeric: true }));
  return (
    <>
      <div className="modal-scrim on" onClick={onClose} />
      <div className="modal on cas-modal" role="dialog" aria-modal="true" aria-labelledby="cas-add-t">
        <div>
          <h3 id="cas-add-t">{copy.addRoomTitle}</h3>
          <p className="cas-modal__sub">{fill(copy.addRoomSub, { date: dayLabel(date, locale) })}</p>
        </div>
        <label className="cas-field">
          <span>{copy.building}</span>
          <AdmDropdown
            value={building}
            ariaLabel={copy.building}
            onChange={(value) => {
              setBuilding(value);
              setRoomKey("");
            }}
            options={buildings.map((name) => ({ label: label(name), value: name }))}
          />
        </label>
        <label className="cas-field">
          <span>{copy.room}</span>
          <AdmDropdown value={roomKey} ariaLabel={copy.room} onChange={setRoomKey} options={rooms.map((option) => ({ label: option.label, value: option.roomKey }))} searchable keepFirst={false} searchPlaceholder={copy.room} noResultLabel={copy.searchNone} />
        </label>
        <label className="cas-field">
          <span>{copy.memoOptional}</span>
          <input value={note} maxLength={60} onChange={(event) => setNote(event.target.value)} />
        </label>
        <div className="cas-field">
          <span>{copy.peopleOptional}</span>
          <div className="cas-chips">
            {userIds.map((id) => (
              <button
                key={id}
                type="button"
                className="cas-chip is-x"
                aria-label={copy.removePerson.replace("{name}", people.find((p) => p.userId === id)?.name ?? "")}
                onClick={() => setUserIds(userIds.filter((u) => u !== id))}
              >
                {people.find((p) => p.userId === id)?.name}
                <X aria-hidden="true" size={12} strokeWidth={2.2} style={{ marginLeft: 4 }} />
              </button>
            ))}
          </div>
          <AdmDropdown
            value=""
            ariaLabel={copy.peopleOptional}
            placeholder={copy.searchName}
            searchable
            keepFirst={false}
            searchPlaceholder={copy.searchName}
            noResultLabel={copy.searchNone}
            onChange={(value) => {
              if (!value || userIds.includes(value)) return;
              setUserIds([...userIds, value]);
            }}
            options={people.filter((p) => !userIds.includes(p.userId)).map((p) => ({ label: p.name, value: p.userId }))}
          />
        </div>
        <div className="cas-modal__f">
          <button type="button" className="cas-btn is-gray" onClick={onClose}>
            {copy.cancel}
          </button>
          <button
            type="button"
            className="cas-btn is-pri"
            disabled={busy || !roomKey}
            onClick={() => {
              if (warning.overHeadcount || warning.overCapNames.length > 0) setConfirming(true);
              else submit();
            }}
          >
            {userIds.length > 0 ? copy.addAndPut : copy.addOnly}
          </button>
        </div>
      </div>
      {confirming ? (
        <OverfillConfirm copy={copy} title={warningText.title} body={warningText.body} hints={warningText.hint ? [warningText.hint] : []} confirmLabel={warningText.confirm} busy={busy} onKeep={() => setConfirming(false)} onConfirm={submit} />
      ) : null}
    </>
  );
}
