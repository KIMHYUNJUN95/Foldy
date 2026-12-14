"use client";

import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { AppMode } from "@/config/routes";
import { hasAdminWebAccess } from "@/config/capabilities";
import type { AppSession } from "@/lib/session";
import type { WorldClockZoneLabel } from "@/lib/world-clock";

/**
 * 회사 시간대(`organizations.timezone`) + 보는 사람 언어의 이름 — 루트 레이아웃이 서버에서 읽어 넘긴다(2026-12-14).
 * 읽지 못하면 null — 도쿄로 몰래 떨어지지 않는다(받는 쪽이 그리지 않는다).
 */
export type OrgClock = { timeZone: string; label: WorldClockZoneLabel };

type SessionContextValue = {
  canAccessAdmin: boolean;
  canSwitchMode: boolean;
  mode: AppMode;
  session: AppSession | null;
  orgClock: OrgClock | null;
  setMode: (mode: AppMode) => void;
};

const SessionContext = createContext<SessionContextValue | null>(null);

type SessionProviderProps = {
  children: ReactNode;
  initialSession: AppSession | null;
  orgClock?: OrgClock | null;
};

export function SessionProvider({
  children,
  initialSession,
  orgClock = null,
}: SessionProviderProps) {
  const [mode, setModeState] = useState<AppMode>(
    initialSession?.user.preferredMode ?? "mobile",
  );

  const value = useMemo<SessionContextValue>(() => {
    // 관리자 웹 · 모드 전환 = 권한 키 `admin_web.access`(2026-10-21) — 관리자 웹에 못 들어가면 전환할 곳도 없다.
    const canAccessAdmin = hasAdminWebAccess(initialSession);
    const canSwitchMode = canAccessAdmin;

    return {
      canAccessAdmin,
      canSwitchMode,
      mode,
      session: initialSession,
      orgClock,
      setMode(nextMode) {
        if (nextMode === "admin" && !canAccessAdmin) {
          return;
        }

        if (nextMode === "mobile" && !canSwitchMode) {
          return;
        }

        setModeState(nextMode);
      },
    };
  }, [initialSession, mode, orgClock]);

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession() {
  const context = useContext(SessionContext);

  if (!context) {
    throw new Error("useSession must be used within SessionProvider");
  }

  return context;
}
