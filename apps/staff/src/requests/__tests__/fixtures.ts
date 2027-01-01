// 시험에서만 쓰는 「업무 요청」 응답 — 진짜 자료가 아니다.
import type { AppLostItemDetail, AppMaintenanceDetail, AppOrderDetail, AppRequestKind, AppRequestRow } from '../../core/contract.ts';

export const ORG = 'org-1';
export const OWNER = `${ORG}:u1`;
export const NOW = '2027-01-02T03:00:00.000Z';
export const MINE = `organization_id=eq.${ORG}`;
export const ID_A = '11111111-1111-4111-8111-111111111111';
export const ID_B = '22222222-2222-4222-8222-222222222222';
export const ID_C = '33333333-3333-4333-8333-333333333333';

let seq = 0;
export function row(kind: AppRequestKind, patch: Partial<AppRequestRow> = {}): AppRequestRow {
  seq += 1;
  return {
    id: `row-${seq}`,
    kind,
    title: `T${seq}`,
    meta: ['A', 'B'],
    tabMeta: ['C'],
    status: 'open',
    statusLabel: 'Open',
    tone: 'open',
    done: false,
    active: true,
    urgentLabel: null,
    dateLabel: '1/2',
    time: NOW,
    mine: false,
    canDelete: false,
    buildingKey: null,
    tabGroup: kind === 'maintenance' ? 'open' : 'active',
    allOrder: seq,
    tabOrder: seq,
    ...patch,
  };
}

export const LABELS = {
  tabs: { all: 'All', maintenance: 'Repair', lost: 'Lost', orders: 'Orders' },
  groups: { all: { open: 'Open', done: 'Done' }, lost: { active: 'Keeping', closed: 'Closed' }, orders: { active: 'Active', deliv: 'Arriving', past: 'Past' } },
};

const part = (rows: AppRequestRow[], truncated = false) => ({ status: rows.length ? 'ok' : 'empty', ...(rows.length ? { data: { rows, truncated } } : {}) });

export function listResponse(patch: { maintenance?: unknown; lost?: unknown; orders?: unknown; live?: unknown; filter?: unknown } = {}, rows: { maintenance?: AppRequestRow[]; lost?: AppRequestRow[]; orders?: AppRequestRow[] } = {}) {
  return {
    ok: true,
    serverNow: NOW,
    today: '2027-01-02',
    filter: { preset: 'all', startDate: null, endDate: null },
    can: { handleMaintenance: false, handleLostFound: false, processOrders: false, deleteAny: false },
    buildings: [{ key: 'b1', label: 'B1' }],
    labels: LABELS,
    maintenance: part(rows.maintenance ?? [row('maintenance')]),
    lost: part(rows.lost ?? [row('lost')]),
    orders: part(rows.orders ?? [row('order')]),
    live: { sources: [{ table: 'maintenance_reports', filter: MINE }, { table: 'lost_items', filter: MINE }] },
    ...patch,
  };
}

const CAN = { handle: false, delete: false };
const BASIS = { status: 'open', updatedAt: NOW };

export function maintenanceDetail(patch: Partial<AppMaintenanceDetail> = {}): AppMaintenanceDetail {
  return {
    id: ID_A, kind: 'maintenance', title: 'Leak', status: 'open', statusLabel: 'Open', tone: 'open', terminal: false, priority: 'normal', priorityLabel: 'Normal', urgent: false,
    categoryLabel: 'Water', fromCleaningLabel: null, roomLabel: '101', buildingLabel: 'B1', reporterName: 'Kim', createdAt: NOW, createdLabel: '1/2 12:00', guestName: null,
    description: 'Drip', photos: ['o/m/1.jpg', 'o/m/2.jpg'], completed: null, adminNote: null, resolutionMemo: null, resolutionPhotos: ['o/m/r.jpg'], mine: true, can: CAN, basis: BASIS,
    ...patch,
  };
}

export function lostDetail(patch: Partial<AppLostItemDetail> = {}): AppLostItemDetail {
  return {
    id: ID_B, kind: 'lost', title: 'Wallet', status: 'stored', statusLabel: 'Keeping', tone: 'open', terminal: false, flagLabel: null, categoryLabel: 'Wallet', fromCleaningLabel: null,
    roomLabel: '101', buildingLabel: 'B1', reporterName: 'Kim', foundAt: NOW, foundLabel: '1/2', photos: ['o/l/1.jpg'],
    clock: { dueDate: '2027-02-01', daysLeft: 30, storedDays: 0, isDueSoon: false, isExpired: false, isExtended: false, headLabel: 'Auto', dueLabel: 'D-30', storedLabel: 'Day 0', percent: 10 },
    memo: null, guestName: null, holdReason: null, handled: null, handlingPhotos: [], editableMemo: '', nextStatuses: [], mine: false, can: CAN, basis: BASIS,
    ...patch,
  };
}

export function orderDetail(patch: Partial<AppOrderDetail> = {}): AppOrderDetail {
  return {
    id: ID_C, kind: 'order', title: 'Towels', status: 'requested', statusLabel: 'Requested', tone: 'open', closed: false, urgentLabel: null,
    progress: { steps: [{ status: 'requested', label: 'Requested' }, { status: 'approved', label: 'Approved' }], current: 0 },
    delivery: { start: null, end: null, label: 'TBD', daysLeft: null, relativeLabel: null }, placeLabel: 'B1', reporterName: 'Kim', createdAt: NOW, createdLabel: '1/2',
    reason: null, adminMemo: null, itemCountLabel: '1', items: [{ id: 'i1', name: 'Towel', quantity: '3', memo: '', link: { url: 'https://example.test/x', host: 'example.test' }, photos: ['o/o/1.jpg'] }],
    mine: false, can: CAN, basis: BASIS,
    ...patch,
  };
}

export const detailResponse = (data: unknown) => ({ ok: true, serverNow: NOW, detail: { status: 'ok', data } });
export const missingResponse = { ok: true, serverNow: NOW, detail: { status: 'not_found' } };
export const photosResponse = (paths: string[], expiresInSeconds = 300) => ({ ok: true, urls: paths.map((path) => ({ path, url: `https://photos.example.test/${encodeURIComponent(path)}?sig=1` })), expiresInSeconds });
