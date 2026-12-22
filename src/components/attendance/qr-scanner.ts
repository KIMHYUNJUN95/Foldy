// 미리보기는 원본으로 유지하고 판독용 캔버스만 축소한다.
export function scanDimensions(width: number, height: number) {
  const scale = Math.min(1, 640 / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))] as const;
}

export function startQrScanner(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  onCode: (code: string) => void,
  onError: () => void,
) {
  let active = true;
  let lastTime = -1;
  let useCenter = false;
  let timer: ReturnType<typeof setTimeout>;
  let worker: Worker | null = null;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const schedule = () => { timer = setTimeout(scan, 100); };

  function receive(code: string | null) {
    if (!active) return;
    if (code && !document.hidden) onCode(code);
    else {
      useCenter = !code && !useCenter;
      schedule();
    }
  }

  // 워커를 로드할 수 없는 WebView에서는 다음 프레임부터 로컬 판독으로 전환한다.
  function fallback() {
    if (!active || !worker) return;
    clearTimeout(timer);
    worker.terminate();
    worker = null;
    lastTime = -1;
    schedule();
  }

  async function scan() {
    if (!active) return;
    const { videoWidth, videoHeight, currentTime } = video;
    if (document.hidden || video.readyState < 2 || !videoWidth || !videoHeight || currentTime === lastTime) {
      schedule();
      return;
    }
    lastTime = currentTime;
    if (!ctx) return onError();
    try {
      const [w, h] = scanDimensions(videoWidth, videoHeight);
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      // 멀리 있는 작은 QR은 전체 화면 축소 시 흐려질 수 있다.
      // 실패하면 같은 크기의 캔버스로 다음 프레임 중앙을 원본 해상도로 읽는다.
      if (useCenter && (w < videoWidth || h < videoHeight)) {
        const x = Math.floor((videoWidth - w) / 2);
        const y = Math.floor((videoHeight - h) / 2);
        ctx.drawImage(video, x, y, w, h, 0, 0, w, h);
      } else {
        ctx.drawImage(video, 0, 0, w, h);
      }
      const image = ctx.getImageData(0, 0, w, h);
      if (worker) {
        // 응답 전에는 다음 프레임을 예약하지 않아 느린 기기에서도 작업이 쌓이지 않는다.
        timer = setTimeout(fallback, 2000);
        worker.postMessage(image, [image.data.buffer]);
      } else {
        const { default: decode } = await import("jsqr");
        if (active) receive(decode(image.data, w, h, { inversionAttempts: "dontInvert" })?.data ?? null);
      }
    } catch {
      if (worker) fallback();
      else if (active) onError();
    }
  }

  try {
    const decoder = new Worker(new URL("./qr-scanner.worker.ts", import.meta.url), { type: "module" });
    worker = decoder;
    decoder.onmessage = ({ data }: MessageEvent<string | null>) => {
      if (!active || worker !== decoder) return;
      clearTimeout(timer);
      receive(data);
    };
    decoder.onerror = decoder.onmessageerror = fallback;
  } catch {
    worker = null;
  }
  timer = setTimeout(scan, 0);
  return () => {
    active = false;
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
  };
}
