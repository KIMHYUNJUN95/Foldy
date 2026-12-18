"use client";

import { createContext } from "react";

// 계정 설정은 빠른 실행을 거치지 않고 현재 셸의 탭 편집기를 연다.
export const BottomTabEditContext = createContext<(() => void) | undefined>(undefined);
