import { memo, useId, type ReactElement } from "react";

type Props = { house: boolean; floors: number; wide: boolean; variant: number };

function rep(count: number, draw: (index: number) => void) {
  for (let i = 0; i < count; i++) draw(i);
}

// 좌표를 화면으로 투영하고 뒤쪽 조경부터 앞쪽 나무까지 차례로 그린다.
export const VillageModel = memo(function VillageModel({ house, floors, wide, variant }: Props) {
  const id = useId();
  const F = Math.min(12, Math.max(1, Number.isFinite(floors) ? Math.floor(floors) : house ? 2 : 3));
  const style = Number.isFinite(variant) ? Math.abs(Math.trunc(variant)) % 3 : 0;
  const i = house ? 5 + style : wide ? 4 : F <= 4 ? 3 : style;
  const B = [48, 48, 54, 56, 92, 58, 56, 60][i],
    D = [40, 45, 38, 44, 42, 46, 49, 43][i];
  const Z = Math.min((house ? 117 : 133) / F, house ? 23 : wide ? 21 : F <= 4 ? 19 : 14),
    A = F * Z;
  const pt = (x: number, y: number, z: number) => [130 + x + y, 181 + (x - y) * 0.425 - z],
    q = (x: number, y: number, z: number) => pt(x - B / 2, y - D / 2, z);
  const layers: ReactElement[] = [];
  function poly(points: number[][], fill: string) {
    layers.push(<polygon key={layers.length} points={points.join(" ")} fill={fill} />);
  }
  function ell(cx: number, cy: number, rx: number, ry: number, fill: string) {
    layers.push(<ellipse key={layers.length} cx={cx} cy={cy} rx={rx} ry={ry} fill={fill} />);
  }
  const top = (x: number, y: number, z: number, a: number, b: number, c: string) =>
    poly([q(x, y, z), q(x + a, y, z), q(x + a, y + b, z), q(x, y + b, z)], c);
  function wall(x: number, y: number, z: number, a: number, h: number, c: string, side = false) {
    const X = side ? x : x + a,
      Y = side ? y + a : y;
    poly([q(x, y, z), q(X, Y, z), q(X, Y, z + h), q(x, y, z + h)], c);
  }
  function box(
    x: number,
    y: number,
    z: number,
    a: number,
    b: number,
    h: number,
    c = "#fdfcff",
    f = "#e6e4f4",
    v = "#b7b2d4",
  ) {
    wall(x, y, z, a, h, f);
    wall(x + a, y, z, b, h, v, true);
    top(x, y, z + h, a, b, c);
  }
  const ground = (x: number, y: number, z: number, a: number, b: number, c: string) =>
    top(x + B / 2, y + D / 2, z, a, b, c);
  function tree(x: number, y: number, h: number) {
    const [a, b] = pt(x, y, 0);
    ell(a + 4, b, 10, 3, "#73749133");
    layers.push(<path key={layers.length} d={`M${a} ${b}v-${h}`} stroke="#948779" strokeWidth="2" />);
    ell(a, b - h * 0.8, h * 0.38, h * 0.63, `url(#leaf${id})`);
    ell(a - 2, b - h * 0.96, h * 0.22, h * 0.32, "#ffffff22");
  }
  box(B / 2 - 51, D / 2 - 51, -6, 102, 102, 6, "#fff", "#dfdaef", "#c7c0e0");
  ground(-48, -48, 0, 96, 96, "#f3f1fa");
  ground(-47, 29, 0, 92, 17, "#dbe9e2");
  ground(34, -44, 0, 12, 78, "#d8ebe0");
  ground(-47, -45, 0, 18, 40, "#e2eee6");
  ground(-46, -41, 0, 91, 5, "#fff");
  rep(4, (j) => ground(-7, -48 + j * 6, 0.2, 14, 4, "#fff"));
  tree(11, 38, 29);
  tree(28, 36, 22);
  poly([q(0, 0, 0), q(B, 0, 0), q(B + 18, 10, 0), q(B + 18, D, 0), q(0, D, 0)], "#54487824");
  box(0, 0, 0, B, D, A, "#fafaff", "#fbfaff", "#d2cfe7");
  for (let level = 0; level < F; level++) {
    const z = level * Z,
      win = Z * 0.53,
      n = house ? 2 : i === 4 ? 6 : i === 2 ? 4 : 3;
    wall(0, 0, z, B, 1.5, "#e4e1f2");
    wall(B, 0, z, D, 1.5, "#b4afcf", true);
    for (let a = 0; a < n; a++) {
      const u = B / n,
        x = a * u + u * 0.18,
        b = u * 0.64,
        door = level === 0 && a === Math.floor(n / 2),
        y = door ? 0 : z + Z * 0.23,
        h = door ? Z * 0.8 : win;
      wall(x, 0, y, b, h, door ? "#645d89" : "#9a99bc");
      wall(x + 0.8, 0, y + 0.4, b - 1.5, h - 1.4, door ? "#77709f" : (level + a + i) % 7 === 0 ? "#ffdfaa" : "#c0c7e4");
      wall(x + b / 2, 0, y, 0.8, h, "#fefeff");
      if (door) {
        box(x - 1, -4, 0, b + 2, 4, 1);
        box(x - 2, -5, h + 1, b + 4, 5, 1.5, "#c7b6f7", "#8a70d4");
      }
    }
    rep(3, (j) => {
      wall(B, 5 + j * D * 0.3, z + Z * 0.22, D * 0.16, win, "#8888ae", true);
      wall(B, 5 + j * D * 0.3, z + Z * 0.23, D * 0.14, win - 1, "#abb2d4", true);
    });
    if (level && (!house || i === 6)) {
      box(1, -4, z, B - 2, 4, 1.3);
      wall(1, -4, z + 1, B - 2, 3, "#a59cce99");
      wall(1, -4, z + 4, B - 2, 0.7, "#fff");
      rep(6, (j) => wall(1 + (j * (B - 3)) / 5, -4, z + 1, 0.6, 3, "#fafaff"));
    }
  }
  if (!house) {
    box(-1, -1, A, B + 2, D + 2, 2);
    top(3, 3, A + 2, B - 6, D - 6, "#e6e4f2");
    box(6, 10, A + 2, 14, 13, 7);
    box(B - 17, D - 14, A + 2, 11, 8, 4);
    top(B - 16, D - 13, A + 6, 9, 6, "#aaa5ca");
    wall(B - 5, 0, 0, 5, A, "#b4a4ec");
    wall(B - 5, 0, A - Z, 5, Z, "#8055e7");
  } else {
    const x = i === 6 ? B * 0.36 : B / 2,
      h = i === 5 ? 22 : i === 6 ? 18 : 25,
      c = ["#8472c3", "#727b9e", "#9384c7"][i - 5];
    poly([q(0, 0, A), q(x, 0, A + h), q(B, 0, A)], "#faf9ff");
    wall(x - 3, 0, A + 3, 6, 5, "#aba4c5");
    poly([q(-4, -4, A - 2), q(x, -4, A + h + 1), q(x, D + 4, A + h + 1), q(-4, D + 4, A - 2)], "#c5b9ef");
    poly([q(x, -4, A + h + 1), q(B + 4, -4, A - 2), q(B + 4, D + 4, A - 2), q(x, D + 4, A + h + 1)], c);
    rep(10, (j) => {
      const y = (j * (D + 8)) / 10 - 4;
      poly([q(x, y, A + h + 1), q(B + 4, y, A - 2), q(B + 4, y + 0.7, A - 2), q(x, y + 0.7, A + h + 1)], "#ffffff36");
    });
    layers.push(
      <polyline
        key={layers.length}
        points={[q(-4, -4, A - 2), q(x, -4, A + h + 1), q(B + 4, -4, A - 2)].join(" ")}
        stroke="#64588f"
        strokeWidth="2.3"
        fill="none"
      />,
    );
    box(x + 6, D - 12, A + h - 13, 6, 6, 18);
    box(x + 5, D - 13, A + h + 5, 8, 8, 2);
    rep(4, (j) => box(-14 + j * 6, -39, 0, 4, 2, 7));
    box(-15, -39, 6, 24, 2, 1.3);
  }

  tree(-35, -24, 26);
  tree(-33, -34, 16);
  tree(37, -13, 18);
  tree(39, -26, 12);
  return (
    <svg
      className="village-model"
      data-kind={house ? "house" : "building"}
      aria-hidden="true"
      viewBox={A <= 70 ? "0 54 260 186" : "0 0 260 240"}
    >
      <defs>
        <linearGradient id={`leaf${id}`} x2="1" y2=".4">
          <stop stopColor="#d4ead7" />
          <stop offset=".52" stopColor="#a4cdb9" />
          <stop offset="1" stopColor="#72a99a" />
        </linearGradient>
        <filter id={`blur${id}`} x="-50%" y="-100%" width="200%" height="300%">
          <feGaussianBlur stdDeviation="5" />
        </filter>
      </defs>
      <g>
        <g filter={`url(#blur${id})`}>
          <ellipse cx={134} cy={191} rx={89} ry={33} fill="#51408328" />
        </g>
        {layers}
      </g>
    </svg>
  );
});
