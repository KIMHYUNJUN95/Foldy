// 서버 시계 — 경과 시간의 기준. 기기 시계(벽시계)는 틀릴 수 있고 보는 중에 바뀔 수도 있어, 단조 시계에 서버와의 차이를 더해 센다. 순수 로직.

type Deps = {
  /** 멈추거나 뒤로 가지 않는 시계(ms). */
  mono: () => number;
  /** 기기 시계(ms). */
  wall: () => number;
  /** 단조 시계가 기기가 자는 동안에도 가는가 — iOS 는 가고 Android 는 멈춘다. */
  monoCountsSleep: boolean;
};

export function createServerClock({ mono, wall, monoCountsSleep }: Deps) {
  const startMono = mono();
  const startWall = wall();
  /** 단조 시계가 세지 못한 시간. */
  let slept = 0;
  let away: { mono: number; wall: number } | null = null;
  let offset: number | null = null;

  const device = () => startWall + mono() - startMono + slept;

  /** 뒤로 간 뒤 단조 시계가 세지 못한 시간을 기기 시계로 채운다(Android). 기기 시계를 뒤로 돌렸으면 채우지 않는다. */
  function fill() {
    if (away && !monoCountsSleep) slept += Math.max(0, wall() - away.wall - (mono() - away.mono));
  }

  return {
    device,
    /** 서버의 지금(ms). 아직 못 읽었으면 기기 시계다. */
    now: () => device() + (offset ?? 0),
    /**
     * 서버가 `serverMs` 를 적은 것은 보낸 때와 받은 때 사이다. 앞의 차이가 그 범위 안이면 그대로 둔다 — 다시 읽을 때마다
     * 흔들리면 초가 뒤로 간다. 벗어났으면 가까운 끝으로만 옮긴다.
     *
     * 뒤에 있는 동안 온 답은 쓰지 않는다(돌아오면 다시 읽는다). 첫 답만은 받는다 — 다시 읽지 못하면 기준이 아예 없다. 그때는 잔 시간을
     * 먼저 채우고, 범위가 잔 시간만큼 넓을 수 있어 가운데 대신 기기 시계에 가까운 쪽으로 둔다.
     */
    sync(sentAt: number, serverMs: number) {
      if (!Number.isFinite(serverMs) || (away && offset !== null)) return;
      if (away) {
        fill();
        away = { mono: mono(), wall: wall() };
      }
      const least = serverMs - device();
      const most = serverMs - sentAt;
      offset = offset === null && !away ? (least + most) / 2 : Math.min(most, Math.max(least, offset ?? 0));
    },
    /** 앱이 뒤로 갔다 — 기기는 그동안에만 잔다. */
    paused() {
      away ??= { mono: mono(), wall: wall() };
    },
    /** 돌아왔다. 다시 읽기가 실패해도 맞게 잔 시간을 채운다. */
    resumed() {
      fill();
      away = null;
    },
  };
}

export type ServerClock = ReturnType<typeof createServerClock>;
