// 네이티브로 옮긴 화면의 등록표. 여기에 없거나 스위치가 꺼진 화면은 앱 안 웹 화면으로 연다.
// 화면을 더할 때는 아래에 한 줄(id · 여는 주소 · 컴포넌트)을 더한다 — 메뉴 · 탭 · 링크는 모두 core/nativeRoutes.ts 로 이 표를 본다.
//
// 홈(`home`) · 근태 홈(`attendance`) · 오늘 내 방(`my-rooms`) · 청소 현황(`cleaning`) · 업무 요청(`requests`)은 **서버 스위치**로 켠다: `/me` 의 `nativeScreens` 에 있을 때만(`server`). 빌드에는 늘 들어 있다.
// 손님 메시지(`messages`)는 **시험용 스위치**로만 켠다: 빌드할 때 `EXPO_PUBLIC_NATIVE_MESSAGES=1`.
// 스위치를 안 켠 번들(운영 기본)에서는 아래 가지가 통째로 빠져 웹 화면으로 열린다.
// 번들 확인(`npm run check:bundle`)과 `messages/__tests__/switch.test.ts` 가 이 기본값을 고정한다.
import type { ComponentType } from 'react';

import { ATTENDANCE_SCREEN_ID, matchAttendance } from '../core/attendance';
import { CLEANING_BOARD_SCREEN_ID, MY_ROOMS_SCREEN_ID, matchCleaningBoard, matchMyRooms } from '../core/cleaning';
import type { AppMeSuccess } from '../core/contract';
import { HOME_SCREEN_ID, matchHome } from '../core/home';
import type { NavMode } from '../core/layout';
import type { NativeRoute } from '../core/nativeRoutes';
import { REQUESTS_SCREEN_ID, matchRequests } from '../core/requests';
import { MESSAGES_SCREEN_ID, matchMessages } from '../messages/switch';
import type { TabBarSlot } from '../ui/NativeStack';

export type NativeScreenProps = {
  visible: boolean;
  mode: NavMode;
  /**
   * 하단 탭(폰만, 아니면 null). 화면이 자기 첫 화면 아래에 그린다(`ui/NativeStack` 의 `TabRoot`) — 상세가 들어올 때 목록과 함께
   * 밀려 나가고 함께 돌아온다. 네이티브 화면을 보는 동안 앱 틀은 탭을 따로 그리지 않으므로 꼭 그려야 한다.
   */
  tabBar: TabBarSlot;
  /** 폰 · 폴드에서 메뉴 열기(세 줄 단추). */
  onMenu: () => void;
  /** 알림 · 링크 · 메뉴의 주소로 열렸다. `id` = 바로 열 대화, null 이면 목록. `seq` 가 바뀌면 같은 값이라도 다시 따른다. */
  target: { id: string | null; search: string; seq: number } | null;
  /** 폰에서 상세 화면이 하단 탭을 덮고 있는지 — 메뉴 끌어 열기 · 로고 다시 틀기 판정에 쓴다. */
  onTabBar: (hidden: boolean) => void;
  /** 목록 끝에 더 둘 빈자리 — 떠 있는 유라가 마지막 줄의 단추를 가리지 않게(유라가 없으면 0). 스크롤 내용의 아래 여백에 더한다. */
  yuraSpare: number;
  /** 떠 있는 유라가 비킬 자리 — 화면 아래(하단 탭 위)에 붙은 단추 줄의 높이(없으면 0). null 이면 유라를 숨긴다(대화의 답장 칸). */
  onYuraRoom: (taken: number | null) => void;
  /** Android 뒤로 — 화면이 처리했으면 true 를 돌려주는 함수를 맡긴다. */
  registerBack: (handler: (() => boolean) | null) => void;
  /** 하단 탭 다시 누르기 — 안쪽 화면이면 첫 화면으로, 첫 화면이면 맨 위로 가는 함수를 맡긴다. */
  registerRetap: (handler: (() => void) | null) => void;
  /** 상태 줄을 누르면 이 화면이 받는다 — 화면의 주 목록 하나에만 `scrollsToTop` 으로 준다. */
  scrollsToTop: boolean;
  /** 폰 머리의 알림 숫자(웹 화면이 알려 준 값) · 내 이름 첫 글자. */
  notifications: number;
  initial: string;
  /** 이 화면의 탭 줄(예: 메시지 | 피드백) — 서버가 이 사람에게 둘 이상 줄 때만. */
  tabs: readonly { id: string; href: string }[];
  /** 앱의 기존 길로 다른 화면(웹 · 네이티브)을 연다. */
  onOpenHref: (href: string) => void;
  onNotifications: () => void;
  onAccount: () => void;
};

export type NativeScreen = NativeRoute & {
  component: ComponentType<NativeScreenProps>;
  /** 서버가 켜고 끄는 화면이면 `/me` 의 `nativeScreens` 에 실리는 이름. */
  server?: NonNullable<AppMeSuccess['nativeScreens']>[number];
};

export const NATIVE_SCREENS: NativeScreen[] = [
  {
    id: HOME_SCREEN_ID,
    server: 'home',
    match: matchHome,
    // 켜진 사람이 그릴 때만 읽는다 — 이 표만 보는 시험이 react-native 를 부르지 않는다.
    get component(): ComponentType<NativeScreenProps> {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require('../home/HomeScreen').HomeScreen;
    },
  },
  {
    id: ATTENDANCE_SCREEN_ID,
    server: 'attendance',
    match: matchAttendance,
    get component(): ComponentType<NativeScreenProps> {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require('../attendance/AttendanceScreen').AttendanceScreen;
    },
  },
  {
    id: MY_ROOMS_SCREEN_ID,
    server: 'my-rooms',
    match: matchMyRooms,
    get component(): ComponentType<NativeScreenProps> {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require('../cleaning/MyRoomsScreen').MyRoomsScreen;
    },
  },
  {
    // 쿼리가 없는 `/mobile/cleaning` 만 — 메뉴의 「청소」 줄(배정 권한이 있는 사람에게만 온다)이 있을 때 열린다.
    id: CLEANING_BOARD_SCREEN_ID,
    server: 'cleaning',
    match: matchCleaningBoard,
    get component(): ComponentType<NativeScreenProps> {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require('../cleaning/BoardScreen').BoardScreen;
    },
  },
  {
    // 목록과 상세 셋(수리 · 분실물 · 주문) — 읽기만. 새로 쓰기 · 처리 · 삭제 · 내역은 웹 화면이다(`?app=web` 이 붙은 주소도 웹).
    id: REQUESTS_SCREEN_ID,
    server: 'requests',
    match: matchRequests,
    get component(): ComponentType<NativeScreenProps> {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require('../requests/ui/RequestsScreen').RequestsScreen;
    },
  },
];

if (process.env.EXPO_PUBLIC_NATIVE_MESSAGES === '1') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  NATIVE_SCREENS.push({ id: MESSAGES_SCREEN_ID, match: matchMessages, component: require('../messages/ui/MessagesScreen').MessagesScreen });
}
