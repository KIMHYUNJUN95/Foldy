// 화면 구조 — 소스 글자로 본다(react-native 를 부르지 않는다). 문 번호가 새지 않는 것 · 바깥 링크의 길 · 시뮬레이터 확인용 이름.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

import { look } from '../../attendance/look.ts';
import { CLEANING_BOARD_SCREEN_ID, MY_ROOMS_SCREEN_ID } from '../../core/cleaning.ts';
import { servedRoutes } from '../../core/nativeRoutes.ts';
import { NATIVE_SCREENS } from '../../shell/nativeScreens.ts';
import { ui } from '../../ui/tokens.ts';
import { brd, shf } from '../look.ts';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const screen = read('MyRoomsScreen.tsx');
const parts = read('ui/parts.tsx');
const store = read('store.ts');
const board = read('BoardScreen.tsx');
const boardParts = read('ui/boardParts.tsx');
const all = [screen, parts, store, read('parse.ts'), read('view.ts'), read('look.ts'), board, boardParts, read('boardStore.ts'), read('boardParse.ts'), read('boardView.ts')];

test('청소 폴더의 모든 파일을 본다', () => {
  const files = [...readdirSync(new URL('..', import.meta.url)), ...readdirSync(new URL('../ui', import.meta.url))].filter((name) => /\.tsx?$/.test(name));
  assert.deepEqual(files.sort(), ['BoardScreen.tsx', 'MyRoomsScreen.tsx', 'boardParse.ts', 'boardParts.tsx', 'boardStore.ts', 'boardView.ts', 'look.ts', 'parse.ts', 'parts.tsx', 'store.ts', 'view.ts']);
});

test('문 번호는 기기에 저장하지 않고 로그에 남기지 않는다', () => {
  for (const source of all) {
    assert.doesNotMatch(source, /AsyncStorage|SecureStore|expo-secure-store|expo-file-system|tokenStore|localStorage|Clipboard/);
    assert.doesNotMatch(source, /console\.|Sentry|logger/);
  }
  // 화면 쪽은 번호를 상태에 따로 담지 않는다 — 스토어의 것만 그린다.
  assert.doesNotMatch(screen, /doorCode/);
  // 부품의 상태는 이름 칸 폭(숫자) 하나뿐이다 — 번호를 담을 상태는 없다.
  assert.equal((parts.match(/useRef/g) ?? []).length, 0);
  assert.deepEqual(parts.match(/useState[^,\n]*/g), ['useState', 'useState(0);']);
  assert.match(parts, /const \[keyWidth, setKeyWidth\] = useState\(0\);/);
});

test('번호는 화면을 떠날 때 · 다른 방으로 갈 때 지운다', () => {
  assert.match(screen, /store\.shown\(visible\)/);
  assert.match(screen, /\(\) => \(\) => store\.shown\(false\)/);
  assert.match(screen, /\(\) => \(\) => store\.closeCode\(\), \[store, shownKey\]/);
});

test('「못 읽었어요」와 「번호 없음」은 다른 글 · 다른 이름이다', () => {
  assert.match(parts, /rooms-code-failed/);
  assert.match(parts, /rooms-code-none/);
  assert.match(parts, /roomsCodeFailed/);
  assert.match(parts, /roomsCodeNone/);
  // 실패에만 「다시」가 있다.
  assert.match(parts, /rooms-code-retry/);
});

test('바깥 링크는 openOutside 로만 연다', () => {
  for (const source of all) assert.doesNotMatch(source, /Linking|WebBrowser|expo-linking/);
  assert.match(screen, /useOpenOutside\(\)/);
  assert.match(screen, /openOutside\(url, 'web'\)/);
});

test('성공 진동은 저장을 확인한 결과에서만 낸다', () => {
  const [before, after] = screen.split("haptic('success')");
  assert.equal(screen.split("haptic('success')").length, 2);
  // 떨어져 나간 것 · 모르는 것 · 실패는 그 앞에서 돌아간다.
  assert.match(before, /outcome\.kind === 'dropped'\) return/);
  assert.match(before, /outcome\.kind === 'unsure'\) \{\n\s+haptic\('error'\);/);
  assert.match(before, /outcome\.kind === 'failed'/);
  assert.ok(after.length > 0);
});

test('구역마다 못 읽음을 따로 그린다', () => {
  for (const id of ['rooms-day-error', 'rooms-stale-error', 'rooms-unsure', 'rooms-not-fresh', 'rooms-empty', 'rooms-denied', 'rooms-loading']) assert.ok(screen.includes(id), id);
  assert.match(screen, /data\.day\.status !== 'ok'/);
  assert.match(screen, /data\?\.stale\.status === 'error'/);
});

test('시뮬레이터에서 찾을 이름이 있다', () => {
  for (const id of ['rooms-screen', 'rooms-progress', 'rooms-mates', 'rooms-tomorrow', 'rooms-other', 'rooms-go-shift']) assert.ok(screen.includes(id), id);
  for (const id of ['rooms-card', 'rooms-start', 'rooms-finish', 'rooms-timer', 'rooms-code-show', 'rooms-code-value', 'rooms-code-hide', 'rooms-map', 'rooms-record', 'rooms-lost', 'rooms-issue', 'rooms-stale', 'rooms-stale-cleaned', 'rooms-stale-not'])
    assert.ok(parts.includes(id), id);
});

test('도쿄 · 날짜 계산 · 박아 둔 문구가 없다', () => {
  for (const source of [screen, parts, board, boardParts]) {
    assert.doesNotMatch(source, /Asia\/Tokyo|toLocale|Intl\.|new Date\(/);
    // 보이는 글은 모두 문구 묶음에서 온다 — JSX 안에 한글 · 일본어 글자가 없다(주석 제외).
    const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert.doesNotMatch(code, /[가-힣ぁ-んァ-ヶ]/);
  }
});

test('선택 줄은 옅은 바탕만 — 왼쪽 막대가 없다', () => {
  assert.doesNotMatch(parts + screen + board + boardParts, /borderLeft/);
});

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

test('이 화면에서 쓰는 글자와 바탕은 대비 4.5:1 이상', () => {
  const pairs: [string, string][] = [
    [shf.ink, shf.white],
    [shf.body, shf.white],
    [shf.muted, shf.white],
    [shf.primary, shf.white],
    [shf.live, shf.white],
    [shf.warnInk, shf.white],
    [look.failInk, shf.white],
    [shf.white, shf.primary],
    [shf.white, shf.inkButton],
    [shf.body, shf.grayButton],
    [shf.ink, shf.quick],
    [shf.offInk, shf.piece],
    [shf.offInk, shf.skipFill],
    [shf.muted, shf.pane],
    [shf.ink, shf.pane],
    [shf.live, shf.pane],
    [shf.muted, shf.picked],
    [shf.primary, shf.picked],
    [shf.ink, shf.picked],
    [shf.muted, ui.pressFill],
    [shf.primary, ui.pressFill],
    ['#ffffff', '#26232f'],
    [brd.who, shf.white],
    [brd.who, shf.picked],
    [brd.offInk, brd.offFill],
    [shf.live, shf.picked],
    [shf.warnInk, shf.picked],
    [shf.ink, shf.quick],
    ['#cdbcff', '#26232f'],
  ];
  for (const [text, fill] of pairs) assert.ok(contrast(text, fill) >= 4.5, `${text} on ${fill} = ${contrast(text, fill).toFixed(2)}`);
});

test('모양은 웹 그대로 — 제목 · 단추 자리 · 순서 · 토스트 자리', () => {
  // 제목은 메뉴 이름(당일 배정 객실), 날짜는 그 위.
  assert.match(screen, /const title = navLabel\(locale, MY_ROOMS_SCREEN_ID\)/);
  assert.doesNotMatch(screen, /todayTitle/);
  assert.ok(screen.indexOf('data.todayLabel') < screen.indexOf('{title}'), '날짜가 제목 위');
  // 하단 고정 단추는 폰만(방 이름 포함) · 스크롤의 형제라 목록이 비치지 않는다. 폴드는 내용 안 · 태블릿은 오른쪽 칸.
  assert.match(screen, /const cta = phone && ready && current && hands \? current : null/);
  assert.match(screen, /<RoomAction room=\{cta\} wide withRoom /);
  assert.ok(screen.indexOf('testID="rooms-cta"') > screen.lastIndexOf('</ScrollView>'), '하단 단추는 스크롤 밖');
  assert.match(screen, /paddingBottom: tabBar \? PLUS_RISE \+ 8 : 12 \+ insets\.bottom/);
  assert.match(screen, /variant="inline" action=\{!phone\}/);
  assert.match(screen, /variant="pane" action /);
  assert.match(screen, /<Toast toast=\{toast\} onDone=\{clearToast\} bottom=\{underToast\} \/>/);
  // 폰 · 폴드의 목록 줄은 누르는 곳이 아니다 — 고르기는 태블릿 목록에만.
  assert.equal(screen.split('onPress={() => pick(room)}').length - 1, 1);
  // 방 안의 순서: 이름 → 시간(바로가기) → 사실 줄 → 지도 → 단추.
  const inline = parts.slice(parts.lastIndexOf('<View testID="rooms-card">'));
  const order = ['{name}', '{timer}', '{facts}', '{map}', '{button}'].map((mark) => inline.indexOf(mark));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.ok(order.every((at) => at > 0));
  assert.match(parts, />Google Maps</);
  assert.doesNotMatch(parts, /MapPin/);
  // 시간 · 방 번호는 앱 글꼴 + 같은 폭 숫자(고정폭 글꼴 아님).
  assert.doesNotMatch(parts, /\snumbers[\s>=]/);
  assert.match(parts, /timerText: \{ fontSize: 34, lineHeight: 41, fontWeight: '600', color: shf\.live, \.\.\.NUMBERS \}/);
  assert.match(parts, /name: \{ fontSize: 56, lineHeight: 64, fontWeight: '700'/);
  // 끝내기는 짙은 남색 알약.
  assert.match(parts, /testID="rooms-finish" tone="ink"/);
  assert.match(parts, /pill: \{ minHeight: 50, paddingHorizontal: 28, paddingVertical: 8, borderRadius: 999/);
  // 「번호 보기」는 어느 방인지 읽어 준다.
  assert.match(parts, /accessibilityLabel=\{fill\(t\.roomsCodeShowFor, \{ room: room\.roomName \}\)\}/);
});

test('등록표 — 서버가 `my-rooms` 를 줄 때만 켜진다', () => {
  const on = (served: string[] | undefined) => servedRoutes(NATIVE_SCREENS, served).some((route) => route.id === MY_ROOMS_SCREEN_ID);
  assert.equal(on(undefined), false);
  assert.equal(on(['home', 'attendance']), false);
  assert.equal(on(['my-rooms']), true);
});

test('끊긴 채 쓴 뒤: 안내는 하나, 방 목록은 남고, 모르는 동안 단추를 잠그고 상태를 단정하지 않는다', () => {
  // 안내 둘은 `noticeOf` 하나로 고른다 — 함께 뜨지 않는다.
  assert.match(screen, /const notice = noticeOf\(state\)/);
  assert.match(screen, /notice === 'unsure' \?[\s\S]{0,40}testID="rooms-unsure"/);
  assert.match(screen, /notice === 'notFresh' \?[\s\S]{0,200}testID="rooms-not-fresh"/);
  assert.doesNotMatch(screen, /state\.unsure \? <Unread/);
  // 모르는 채로 끝났는데 화면에 안내가 없으면(세션 확인으로 비워짐) 토스트로 말한다.
  assert.match(screen, /if \(!store\.getState\(\)\.unsure\) say\(t\.roomsUnsureTitle\)/);
  // 잠금 — 시작 · 끝내기 · 지난 기록 닫기.
  assert.match(screen, /const locked = state\.unsure !== null/);
  assert.equal(screen.split('locked={locked}').length - 1, 2);
  assert.match(parts, /const busy = sending !== null \|\| locked/);
  assert.equal(parts.split('const busy = sending !== null || locked').length - 1, 2);
  // 확인 못 한 방은 「대기」「청소 중」 대신 「확인 중」 — 시간도 세지 않는다.
  assert.match(screen, /room\.roomKey === state\.unsettled/);
  assert.match(parts, /const state = checking \?\? stateText\(room, c\)/);
  assert.match(parts, /const live = !checking && /);
  assert.equal(read('../i18n/copy.ts').split('roomsChecking:').length - 1, 3);
});

test('좌우 여백은 홈 · 근태와 같은 20 — 하단 단추 줄도, 머리 줄 간격도 근태와 같다', () => {
  const attendance = read('../attendance/AttendanceScreen.tsx');
  assert.match(attendance, /contentPhone: \{ paddingTop: PHONE_TOP, paddingHorizontal: 20 \}/);
  assert.match(attendance, /greet: \{ marginTop: 2, marginBottom: 6 \}/);
  assert.match(screen, /contentPhone: \{ paddingTop: PHONE_TOP, paddingHorizontal: SIDE, paddingBottom: 24 \}/);
  assert.match(screen, /const PHONE_TOP = 20;/);
  assert.match(screen, /const SIDE = 20;/);
  assert.match(screen, /cta: \{ paddingTop: 10, paddingHorizontal: SIDE,/);
  assert.match(screen, /titles: \{ marginTop: 2, marginBottom: 6, gap: 2 \}/);
});

test('정보 줄 이름 칸은 가장 긴 이름에 맞춘다 — 꺾이지 않고 값의 시작점은 줄끼리 같다', () => {
  assert.match(parts, /factKey: \{ minWidth: 88, /);
  assert.doesNotMatch(parts, /factKey: \{ width: 88/);
  assert.match(parts, /setKeyWidth\(\(before\) => Math\.max\(before, Math\.ceil\(width\)\)\)/);
  assert.match(parts, /keyWidth > 0 && \{ width: keyWidth \}/);
});

test('태블릿 오른쪽 상자는 내용 높이만큼 — 단추는 지도 줄 아래, 길면 상자 안에서 스크롤', () => {
  assert.doesNotMatch(parts, /styles\.spacer/);
  assert.match(parts, /\{map\}\n\s+\{button\}/);
  assert.match(screen, /<View style=\{\[styles\.paneSlot, /);
  assert.match(screen, /pane: \{ flexGrow: 0, /);
  assert.doesNotMatch(screen, /paneContent: \{ flexGrow: 1/);
});

test('현황판: 등록표 — 서버가 `cleaning` 을 줄 때만 켜지고, 쿼리 없는 주소만 맡는다', () => {
  const on = (served: string[] | undefined) => servedRoutes(NATIVE_SCREENS, served).some((route) => route.id === CLEANING_BOARD_SCREEN_ID);
  assert.equal(on(undefined), false);
  assert.equal(on(['home', 'my-rooms']), false);
  assert.equal(on(['cleaning']), true);
  const route = NATIVE_SCREENS.find((item) => item.id === CLEANING_BOARD_SCREEN_ID);
  assert.equal(route?.server, 'cleaning');
  assert.equal(Boolean(route?.match('/mobile/cleaning', '')), true);
  assert.equal(Boolean(route?.match('/mobile/cleaning', '?date=2027-03-04')), false);
  assert.equal(Boolean(route?.match('/mobile/cleaning/records', '')), false);
});

test('현황판: 시뮬레이터에서 찾을 이름이 있다 · 구역마다 못 읽음을 따로 그린다', () => {
  for (const id of ['board-screen', 'board-denied', 'board-failed', 'board-live', 'board-loading', 'board-not-fresh', 'board-rooms-error', 'board-people-error', 'board-empty', 'board-empty-filter', 'board-list', 'board-records', 'board-work', 'board-pane-empty', 'board-undo'])
    assert.ok(board.includes(id), id);
  for (const id of ['board-summary', 'board-filters', 'board-filter-${filter}', 'board-row-${row.roomKey}', 'board-put-${row.roomKey}', 'board-group-${group.buildingKey}', 'board-person-${person.userId}', 'board-more', 'board-others', 'board-save', 'board-assign'])
    assert.ok(boardParts.includes(id), id);
});

test('현황판: 성공 진동은 서버가 저장을 확인한 결과에서만 · 되돌리기는 가벼운 진동', () => {
  const [before, after] = board.split("haptic('success')");
  assert.equal(board.split("haptic('success')").length, 2);
  assert.match(before, /end\.kind === 'dropped'\) return/);
  assert.match(before, /if \(end\.kind !== 'done'\) \{\n\s+haptic\('error'\);[\s\S]{0,400}return;\n\s+\}\n\s+if \(undoing\) haptic\('light'\);\n\s+else $/);
  assert.ok(after.length > 0);
  // 부품은 진동을 내지 않는다 — 결과를 아는 화면만 낸다.
  assert.doesNotMatch(boardParts, /haptic\(/);
  // 되돌리기 단추는 되돌릴 수 있는 결과에만, 되돌린 결과에는 다시 붙이지 않는다.
  assert.match(board, /say\(endText\(end, c, t\), !undoing && end\.canUndo \? undoOf\(end\) : undefined\);/);
  // 다른 방을 저장하는 중에 되돌리기를 눌렀다 — 말없이 버리지 않고, 안내와 함께 되돌리기를 다시 내놓는다.
  assert.match(board, /if \(store\.writing\(\)\) \{\n\s+say\(t\.boardSaving, undoOf\(end\)\);\n\s+return;\n\s+\}\n\s+void store\.save\(\{ roomKey: end\.roomKey, add: end\.removed, remove: end\.added \}\)\.then\(\(back\) => settle\(back, true\)\);/);
  // 되돌리기가 「모름」으로 끝나도 그사이 연 다른 방의 시트 · 칸은 닫지 않는다(그 방이면 잠겨서 스스로 닫힌다).
  assert.match(board, /if \(end\.kind === 'unsure' && !undoing\) close\(\);/);
});

test('현황판: 두 번 누르기를 막고, 저장하는 동안 시트를 잠근다 · 화면을 떠나면 듣기를 멈춘다', () => {
  assert.match(board, /store\.writing\(\)/);
  assert.match(board, /locked=\{state\.saving !== null\}/);
  assert.match(board, /store\.shown\(visible\)/);
  assert.match(board, /\(\) => \(\) => store\.shown\(false\)/);
  // 바깥(웹) 화면은 셸의 길로만 연다.
  assert.match(board, /onOpenHref\(CLEANING_RECORDS_HREF\)/);
  assert.match(board, /onOpenHref\(OLD_WORK_LIST_HREF\)/);
});

test('현황판: 줄 · 사람 · 거르기는 화면 낭독기에 역할과 상태를 말한다', () => {
  assert.match(boardParts, /accessibilityRole="checkbox"/);
  assert.match(boardParts, /accessibilityState=\{\{[^}]*checked/);
  assert.match(boardParts, /accessibilityRole="tab"/);
  assert.match(boardParts, /accessibilityState=\{\{[^}]*selected/);
  assert.match(boardParts, /t\.boardPutFor|c\.boardPutFor/);
});

test('현황판: 되돌리기가 끝나도 그사이 연 시트를 닫지 않고, 시트가 스스로 닫히면 고른 방을 비운다 · 저장 중에는 다른 방 단추도 잠근다', () => {
  assert.match(board, /if \(!tablet && !undoing\) close\(\);/);
  assert.match(board, /const closed = \(\) => \{\n\s+setSheetRow\(null\);\n\s+setPicked\(null\);\n\s+\};/);
  assert.match(board, /onClosed=\{closed\}/);
  // 다른 방을 저장하는 중이면 이 방의 저장 단추 · 사람 줄도 잠근다(말없이 버려지지 않게).
  assert.equal(board.split('busy={state.saving !== null}').length - 1, 2);
  assert.match(boardParts, /const locked = saving \|\| busy;/);
  assert.match(boardParts, /disabled=\{!dirty \|\| locked\}/);
  assert.match(boardParts, /accessibilityState=\{\{ disabled: !dirty \|\| locked, busy: locked \}\}/);
  assert.match(boardParts, /locked \? t\.boardSaving : /);
});
