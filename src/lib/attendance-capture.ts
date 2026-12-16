// 권한 요청 자체는 취소할 수 없어 화면을 떠난 뒤 받은 스트림도 직접 닫는다.
export function startCaptureAttempt<T>(gps: Promise<T>, update: (value: T) => void) {
  let active = true;
  let stream: MediaStream | null = null;
  gps.then(value => { if (active) update(value); });
  return {
    gps,
    async open(request: () => Promise<MediaStream>, play: (media: MediaStream) => Promise<void>, scan: () => void) {
      const media = await request();
      if (!active) {
        media.getTracks().forEach(track => track.stop());
        return;
      }
      stream = media;
      await play(media);
      if (active) scan();
    },
    stop() {
      active = false;
      stream?.getTracks().forEach(track => track.stop());
      stream = null;
    },
  };
}
