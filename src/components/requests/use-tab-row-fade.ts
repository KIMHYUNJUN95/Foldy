"use client";

import { watchMobileTabs } from "@/components/shared/watch-mobile-tabs";

import { useEffect, type RefObject } from "react";

export function useTabRowFade(ref: RefObject<HTMLElement | null>) {
  useEffect(() => watchMobileTabs(ref.current), [ref]);
}
