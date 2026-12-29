/**
 * 유라 셀프 체크인 묶음 둘(Y5-9b) — 문서 51c 「Y5-9b 에서 정한 세부」. 읽기만(본인 확인 · 기기 등록 · 통화는 화면에서만).
 *
 * - `checkin`: 도착 · 한 건(`checkin.view`) · 기기 · 건물 설정(`checkin.manage`). 화면이 대시보드에만 있고 관리자 웹 접근도 요구한다.
 * - `checkin_calls`: 지금 울리는 직원 호출(`checkin.call` 만). 호출 띠는 두 화면 모두에 뜨므로 모바일에도 싣되, 모바일에는 갈 화면이 없어 링크를 주지 않는다.
 */
import { hasAdminWebAccess, type Capability } from "@/config/capabilities";
import { isRealIsoDate } from "@/lib/iso-date-param";
import { hasOrganizationContext } from "@/lib/session-context";
import { isUuid } from "../chat/chat-model";
import type { YuraCheckinArrival } from "./checkin-types";
import { propertyInput, refuse, YURA_NAMES_NOTE } from "./core-bundle";
import { YURA_MATERIAL_NOTE } from "./guest-messages-bundle";
import type { YuraBundle, YuraTool, YuraToolContext, YuraToolResult } from "./types";

const NOT_READY_NOTE = "Self check-in is not set up in this system yet, so there is nothing to show. This is not an error; do not say there are 0 arrivals.";
const NEVER_USED_NOTE = "This company has not started using self check-in (no settings, devices or records). For ordinary arrivals use the reservation tools.";
const ARRIVALS_NOTE =
  "Only stays registered for self check-in, not every booking. group: attention = checked in but a person must look (party size differs or a guest needs a staff check) and not yet verified; in_progress = using the tablet now; not_yet = not checked in; done = finished. rosterFilled of rosterCount guests have every required field. leadGuest is the name the lead guest entered; when none was entered yet it is the name on the booking. No rooms means a whole-house booking; roomsOmitted = how many more rooms it has.";
const STAY_NOTE = "missing lists the kinds of fields still empty; the values themselves (passport, address, contact, age) are never available here. needsStaffCheck before check-in is normal, because the face video is taken at the tablet. Verifying a stay is done by a person on the check-in screen.";
const DEVICES_NOTE = "disconnected = no signal for over 15 minutes; never = registered but has not connected yet.";
const SETTINGS_NOTE = "saved false = nothing saved for that building, so the defaults shown are used. fieldRules are the changes from the default required fields. Welcome text, terms, contact details and the staff PIN are only on the screen.";
const CALLS_NOTE = "A call rings for less than a minute, so this may already have changed. Answer it from the call banner on the screen; Yura cannot answer or end calls.";

const compact = <T extends Record<string, unknown>>(row: T) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null && value !== false && value !== "")) as Partial<T>;
const answer = (data: Record<string, unknown>, path: string | null, kind: string, label: string, params?: Record<string, string>): YuraToolResult => ({
  data: { ...data, materialNote: `${YURA_MATERIAL_NOTE} ${YURA_NAMES_NOTE}` },
  evidence: path ? [{ href: path, kind, label, ...(params ? { params } : {}) }] : [],
  ok: true,
});
const plain = (data: Record<string, unknown>): YuraToolResult => ({ data, evidence: [], ok: true });
const notReady = () => plain({ note: NOT_READY_NOTE, notReady: true });

type Input = Record<string, unknown>;
/** 문(화면과 같다) → 모르는 열쇠. */
function gate(input: Input, { session, surface }: YuraToolContext, key: Capability, known: readonly string[]): YuraToolResult | null {
  if (session.supportMode || !hasOrganizationContext(session) || !session.capabilities.includes(key)) return refuse("no_permission");
  if (key !== "checkin.call" && (surface !== "admin" || !hasAdminWebAccess(session))) return refuse("no_permission");
  return Object.keys(input).some((name) => !known.includes(name)) ? refuse("invalid_input") : null;
}
const arrivalOut = ({ expectedGuests, partySize, roomsOmitted, stayId, ...row }: YuraCheckinArrival) => ({ stayId, ...compact(row), ...(roomsOmitted > 0 ? { roomsOmitted } : {}), partySize, ...(expectedGuests !== partySize ? { expectedGuests } : {}) });

const RUN = {
  async checkin_arrivals(input, ctx, loaders) {
    const refused = gate(input, ctx, "checkin.view", ["date", "property"]);
    if (refused) return refused;
    const { date } = input;
    const property = propertyInput(input.property);
    if (property === null || (date !== undefined && !(typeof date === "string" && isRealIsoDate(date)))) return refuse("invalid_input");
    const found = await loaders.checkinArrivals(ctx.session, { ...(typeof date === "string" ? { date } : {}), ...(property ? { property } : {}) });
    if (!found.ok) return refuse(found.error);
    if (found.state === "not_ready") return notReady();
    if (found.state === "property_not_found") return plain({ namesNote: YURA_NAMES_NOTE, properties: found.properties, propertyNotFound: true });
    if (found.neverUsed) return answer({ note: NEVER_USED_NOTE, notUsed: true }, "/admin/checkin", "checkin", found.date);
    return answer(
      {
        date: found.date,
        ...(found.property ? { property: found.property } : {}),
        summary: found.summary,
        material: found.arrivals.map(arrivalOut),
        ...(found.arrivalsOmitted > 0 ? { arrivalsOmitted: found.arrivalsOmitted } : {}),
        note: ARRIVALS_NOTE,
        timeZone: found.timeZone,
      },
      "/admin/checkin",
      "checkin",
      found.date,
      { date: found.date },
    );
  },

  async checkin_stay(input, ctx, loaders) {
    const refused = gate(input, ctx, "checkin.view", ["stayId"]);
    if (refused) return refused;
    if (!isUuid(input.stayId)) return refuse("invalid_input");
    const found = await loaders.checkinStay(ctx.session, input.stayId);
    if (!found.ok) return refuse(found.error);
    if (found.state === "not_ready") return notReady();
    if (found.state === "stay_not_found") return refuse("not_found");
    return answer(
      { material: arrivalOut(found.arrival), guests: found.guests.map((guest) => ({ ...compact({ child: guest.child, representative: guest.representative }), missing: guest.missing, needsStaffCheck: guest.needsStaffCheck })), note: `${ARRIVALS_NOTE} ${STAY_NOTE}`, timeZone: found.timeZone },
      "/admin/checkin",
      "checkin",
      found.arrival.checkInDate,
      { date: found.arrival.checkInDate },
    );
  },

  async checkin_devices(input, ctx, loaders) {
    const refused = gate(input, ctx, "checkin.manage", ["property"]);
    if (refused) return refused;
    const property = propertyInput(input.property);
    if (property === null) return refuse("invalid_input");
    const found = await loaders.checkinDevices(ctx.session, property);
    if (!found.ok) return refuse(found.error);
    if (found.state === "not_ready") return notReady();
    if (found.state === "property_not_found") return plain({ namesNote: YURA_NAMES_NOTE, properties: found.properties, propertyNotFound: true });
    return answer(
      { summary: found.summary, material: found.devices.map(compact), ...(found.devicesOmitted > 0 ? { devicesOmitted: found.devicesOmitted } : {}), note: found.summary.total === 0 ? "No check-in device is registered." : DEVICES_NOTE, timeZone: found.timeZone },
      "/admin/checkin/devices",
      "checkin_devices",
      ctx.today,
    );
  },

  async checkin_settings(input, ctx, loaders) {
    const refused = gate(input, ctx, "checkin.manage", ["property"]);
    if (refused) return refused;
    const property = propertyInput(input.property);
    if (property === null) return refuse("invalid_input");
    const found = await loaders.checkinSettings(ctx.session, property);
    if (!found.ok) return refuse(found.error);
    if (found.state === "not_ready") return notReady();
    if (found.state === "property_not_found") return plain({ namesNote: YURA_NAMES_NOTE, properties: found.properties, propertyNotFound: true });
    return answer(
      { material: found.properties, ...(found.propertiesOmitted > 0 ? { propertiesOmitted: found.propertiesOmitted } : {}), note: found.properties.length === 0 ? "The company has no building that can use self check-in." : SETTINGS_NOTE, timeZone: found.timeZone },
      "/admin/checkin/settings",
      "checkin_settings",
      ctx.today,
    );
  },

  async ringing_staff_calls(input, ctx, loaders) {
    const refused = gate(input, ctx, "checkin.call", []);
    if (refused) return refused;
    const found = await loaders.ringingStaffCalls(ctx.session);
    if (!found.ok) return refuse(found.error);
    if (found.state === "not_ready") return notReady();
    // 호출 권한만으로는 체크인 화면에 못 들어간다.
    const opens = ctx.surface === "admin" && hasAdminWebAccess(ctx.session) && ctx.session.capabilities.includes("checkin.view");
    return answer({ ringing: found.calls.length, material: found.calls.map(compact), note: CALLS_NOTE, timeZone: found.timeZone }, opens ? "/admin/checkin" : null, "checkin", ctx.today);
  },
} satisfies Record<string, YuraTool["run"]>;

const READ = { guard: "loader", outside: "none", permissionSource: "db", risk: "read", secretOutput: false } as const;
const PROPERTY = { description: "Building name as the person said it. Omit for every building.", type: "string" };
const input_schema = (properties: Record<string, unknown>, required: string[] = []) => ({ additionalProperties: false as const, properties, ...(required.length > 0 ? { required } : {}), type: "object" as const });

export const YURA_CHECKIN_BUNDLE: YuraBundle = {
  allCapability: ["admin_web.access"],
  anyCapability: ["checkin.view", "checkin.manage"],
  defaultLevel: "read",
  key: "checkin",
  keywords: {
    en: ["self check-in", "self check in", "self-check-in", "check-in tablet", "check-in device", "kiosk", "tablet connect", "tablet online", "tablet offline", "tablet battery", "tablets connect", "without passport", "passport missing", "missing passport", "no passport", "submitted a passport", "submitted their passport", "need staff check", "needs staff check", "haven't checked in", "not checked in", "pre-registered", "pre-registration", "guest register", "identity check"],
    ja: ["セルフチェックイン", "タブレット", "チェックイン端末", "チェックイン機", "事前登録", "本人確認", "宿泊者名簿", "パスポート未", "パスポートを出していない", "パスポートがまだ", "スタッフ確認", "スタッフの確認", "チェックインしていない", "未チェックイン"],
    ko: ["셀프 체크인", "셀프체크인", "태블릿", "체크인 기기", "키오스크", "사전 등록", "본인 확인", "숙박자 명부", "여권 안 낸", "여권 안 냈", "여권 미제출", "여권 없는 손님", "여권 빠진", "여권 사진", "직원 확인이 필요", "직원 확인 필요", "직원 확인해야", "아직 체크인 안", "체크인 안 한", "체크인 안 했"],
  },
  screens: ["/admin/checkin", "/admin/checkin/devices", "/admin/checkin/settings"],
  summary: "Self check-in: that day's self check-in progress, what a stay still lacks, tablet connection, building settings",
  surfaces: ["admin"],
  tools: [
    {
      ...READ,
      action: "src/actions/checkin/stays.ts#getCheckinArrivals",
      capability: ["checkin.view"],
      description: "Self check-in progress for one arrival date: counts and each stay's state, building, rooms, lead guest, party size, and whether staff must look. For ordinary arrival and departure counts use today_arrivals_departures instead.",
      input_schema: input_schema({ date: { description: "Arrival date. Default: today, by the same date as the check-in screen (Japan time, whatever the company time zone).", pattern: "^\\d{4}-\\d{2}-\\d{2}$", type: "string" }, property: PROPERTY }),
      name: "checkin_arrivals",
      run: RUN.checkin_arrivals,
    },
    {
      ...READ,
      action: "src/actions/checkin/stays.ts#getCheckinStayDetail",
      limitHandled: "본체를 부르지 않는다 — 여권 번호 · 주소 · 연락처 · 나이 · 성별은 비어 있는 사람의 번호만 읽고, 서류는 종류만 읽는다(값 · 파일은 고르지 않음)",
      secretOutput: true,
      capability: ["checkin.view"],
      description: "One self check-in stay: its state and, for each guest, which kinds of fields are still missing and whether staff must check. No guest details.",
      input_schema: input_schema({ stayId: { description: "stayId from checkin_arrivals.", type: "string" } }, ["stayId"]),
      name: "checkin_stay",
      run: RUN.checkin_stay,
    },
    {
      ...READ,
      action: "src/actions/checkin/devices.ts#listCheckinDevices",
      capability: ["checkin.manage"],
      description: "Registered check-in tablets: building, connected or not, last signal, battery.",
      input_schema: input_schema({ property: PROPERTY }),
      name: "checkin_devices",
      run: RUN.checkin_devices,
    },
    {
      ...READ,
      action: "src/actions/checkin/settings.ts#getCheckinPropertySettings",
      capability: ["checkin.manage"],
      description: "Self check-in settings per building: languages, required-field changes, time limits, passport autofill, staff calls on or off, whether a staff PIN is set.",
      input_schema: input_schema({ property: PROPERTY }),
      name: "checkin_settings",
      run: RUN.checkin_settings,
    },
  ],
};

export const YURA_CHECKIN_CALLS_BUNDLE: YuraBundle = {
  anyCapability: ["checkin.call"],
  defaultLevel: "read",
  key: "checkin_calls",
  keywords: {
    en: ["staff call", "calling staff", "ringing", "tablet call"],
    ja: ["スタッフ呼び出し", "スタッフ呼出", "スタッフコール", "呼び出しが鳴", "呼び出し中", "呼出中"],
    ko: ["직원 호출", "호출 울", "울리는 호출", "호출 왔", "호출 온", "호출 있"],
  },
  screens: ["/admin/checkin"],
  summary: "Staff calls ringing right now from self check-in tablets",
  surfaces: ["admin", "mobile"],
  tools: [
    {
      ...READ,
      action: "src/actions/checkin/calls.ts#getRingingStaffCalls",
      capability: ["checkin.call"],
      description: "Staff calls from check-in tablets that are ringing at this moment: building, device, guest language, and which step the guest is on. Past calls are not available.",
      input_schema: input_schema({}),
      name: "ringing_staff_calls",
      run: RUN.ringing_staff_calls,
    },
  ],
};
