import { useEffect, useRef, useState } from 'react';
import { Linking } from 'react-native';

import { buildDraft, parseRunUrl, type RunConfig } from './parseRunUrl';

/**
 * 측정용 자동 조작(시험 도구). 손을 대지 않고 시뮬레이터 녹화를 분석할 수 있게,
 * `foldy-staff-pilot://run?...` 주소로 열렸을 때만 입력칸을 n 번 열고 닫는다.
 *
 * 이 파일의 타이머는 「시험 순서」를 만드는 것일 뿐 화면 동작을 고치는 데 쓰지 않는다.
 *
 * 빌드(번들) 때 EXPO_PUBLIC_PILOT_SELF_DRIVE=1 을 준 경우에만 켜진다. 없으면 주소 리스너도 돌지 않고,
 * 어떤 주소로 열어도 자동 조작 · 초록 표시 · busy 는 동작하지 않는다. 켠 빌드에서도 그 주소를 받기 전에는
 * 주소를 기다리는 리스너 하나 말고 아무것도 돌지 않는다.
 */
export const SELF_DRIVE_ENABLED = process.env.EXPO_PUBLIC_PILOT_SELF_DRIVE === '1';

export type SelfDriveTargets = {
  focusInput: () => void;
  blurInput: () => void;
  setDraft: (text: string) => void;
  scrollToEnd: () => void;
  scrollToOld: () => void;
};

/** 초안 · 스크롤 위치를 바꾼 뒤 첫 열기까지 기다리는 시간(녹화에서 시작점을 찾기 쉽게). */
const SETTLE_MS = 1200;

export function useSelfDrive(targets: SelfDriveTargets): { measuring: boolean; busy: boolean } {
  const [run, setRun] = useState<{ config: RunConfig; serial: number } | null>(null);
  const targetsRef = useRef(targets);
  useEffect(() => {
    targetsRef.current = targets;
  });

  useEffect(() => {
    if (!SELF_DRIVE_ENABLED) return undefined;
    let alive = true;
    let serial = 0;
    const accept = (url: string | null | undefined) => {
      const config = parseRunUrl(url);
      if (alive && config) {
        serial += 1;
        setRun({ config, serial });
      }
    };
    Linking.getInitialURL().then(accept, () => undefined);
    const subscription = Linking.addEventListener('url', (event) => accept(event.url));
    return () => {
      alive = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (!run) return undefined;
    const { config } = run;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      });

    (async () => {
      const drive = () => targetsRef.current;
      drive().blurInput();
      drive().setDraft(buildDraft(config.lines));
      await wait(SETTLE_MS);
      if (cancelled) return;
      if (config.at === 'old') drive().scrollToOld();
      else drive().scrollToEnd();
      await wait(SETTLE_MS);

      console.log(`[pilot-run] start ${JSON.stringify(config)}`);
      for (let cycle = 1; cycle <= config.n; cycle += 1) {
        if (cancelled) return;
        drive().focusInput();
        await wait(config.holdMs);
        if (cancelled) return;
        drive().blurInput();
        await wait(config.holdMs);
      }
      if (!cancelled) console.log('[pilot-run] done');
    })();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [run]);

  return { measuring: run !== null, busy: run?.config.busy ?? false };
}
