"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";

type Group = {
  active: HTMLFormElement | null;
  release: (form: HTMLFormElement) => void;
};

const CleaningGroup = createContext<Group | null>(null);

/** 서로 다른 방이나 지난 청소의 반대 선택까지 한 번에 하나만 제출한다. */
export function CleaningActionGroup({ children, className }: { children: ReactNode; className?: string }) {
  const lock = useRef<HTMLFormElement | null>(null);
  const [active, setActive] = useState<HTMLFormElement | null>(null);
  const release = useCallback((form: HTMLFormElement) => {
    if (lock.current !== form) return;
    lock.current = null;
    setActive(null);
  }, []);

  return (
    <CleaningGroup.Provider value={{ active, release }}>
      <div
        className={className}
        onSubmit={(event) => {
          const form = event.target;
          // 포털로 열린 수기 입력 등 별도 폼의 제출은 가로채지 않는다.
          if (!(form instanceof HTMLFormElement) || !form.querySelector("[data-cleaning-submit]")) return;
          if (lock.current) {
            event.preventDefault();
            return;
          }
          lock.current = form;
          setActive(form);
        }}
      >
        {children}
      </div>
    </CleaningGroup.Provider>
  );
}

export function CleaningActionButton({ children, className }: { children: ReactNode; className: string }) {
  const { active, release } = useContext(CleaningGroup) ?? {};
  const { pending } = useFormStatus();
  const ref = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const form = ref.current?.form;
    if (!form || active !== form || !release) return;
    // 서버 응답 후 또는 목록 갱신으로 제출한 방이 사라질 때 잠금을 돌려준다.
    if (!pending) release(form);
    else return () => release(form);
  }, [active, pending, release]);

  return (
    <button
      ref={ref}
      type="submit"
      className={className}
      data-cleaning-submit=""
      disabled={pending || Boolean(active)}
      aria-busy={pending}
      style={pending || active ? { opacity: pending ? 0.75 : 0.45, cursor: "wait" } : undefined}
    >
      {children}
    </button>
  );
}
