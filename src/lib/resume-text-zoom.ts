// 첫 화면에서는 즉시 읽고, 복귀 시에는 첫 화면을 그린 다음 최신 설정만 읽는다.
export function scheduleTextZoom(sync: (current: () => boolean) => Promise<void>) {
  let revision = 0;
  let frame: number | undefined;
  let disposed = false;
  let reading = false;
  let queued = false;
  const read = async () => {
    if (disposed) return;
    if (reading) {
      queued = true;
      return;
    }
    const ticket = revision;
    reading = true;
    try {
      await sync(() => !disposed && ticket === revision);
    } finally {
      reading = false;
      if (queued && frame === undefined) {
        queued = false;
        void read();
      }
    }
  };
  void read();
  return {
    resume() {
      if (disposed) return;
      revision++;
      queued = false;
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          frame = undefined;
          void read();
        });
      });
    },
    dispose() {
      disposed = true;
      if (frame !== undefined) cancelAnimationFrame(frame);
    },
  };
}
