// 건물 모형의 그림 — 웹 village-model.tsx 와 **같은 계산식**이다. 웹 파일은 웹 React 와 DOM 태그를 써서 앱 번들에 넣을 수 없고, 뽑아 두면
// 갈래마다 획이 수백 개라 파일이 너무 커진다. 대신 `__tests__/village.test.ts` 가 웹 원본을 돌려 모든 갈래의 획을 하나씩 견준다 —
// 웹 그림을 고치면 그 시험이 실패하고, 여기를 같이 고친다. 순수 파일.

export type VillageProps = { house: boolean; floors: number; wide: boolean; variant: number };

type Point = number[];
type Layer =
  | { kind: 'poly'; points: Point[]; fill: string }
  /** `leaf` 는 나뭇잎 색(위에서 아래로 짙어지는 초록). */
  | { kind: 'ellipse'; at: [number, number, number, number]; fill: string }
  /** `trunk` 는 나무 기둥의 높이 — 없으면 꺾은 선. */
  | { kind: 'line'; points: Point[]; trunk?: number; stroke: string; width: number };

/** 바닥 그림자 — 웹은 타원(134 191 89 33, #514083 16%)을 5만큼 흐린다. */
const SHADE = { cx: 134, cy: 191, rx: 89, ry: 33, blur: 5, alpha: 0x28 / 255 };
/** 흐림을 같은 진하기로 나눌 때 각 고리의 자리(정규분포의 등분점). */
const SPREAD = [1.7317, 1.1503, 0.8122, 0.5485, 0.3186, 0.1046, -0.1046, -0.3186, -0.5485, -0.8122, -1.1503, -1.7317];

/**
 * 흐린 그림자를 겹친 타원으로 — react-native-svg 의 흐림 필터는 Android 에서 화면 픽셀 기준이라 모형 크기마다 번짐이 다르고,
 * 건물 수만큼 비트맵을 따로 흐린다. 고리 하나의 진하기는 모두 겹쳤을 때 웹과 같아지는 값이다.
 */
export const SHADOW = {
  cx: SHADE.cx,
  cy: SHADE.cy,
  color: '#514083',
  opacity: 1 - (1 - SHADE.alpha) ** (1 / SPREAD.length),
  rings: SPREAD.map((z): [number, number] => [SHADE.rx + z * SHADE.blur, SHADE.ry + z * SHADE.blur]),
};

/** 그림을 정하는 값으로 다듬는다 — 웹과 같이 층수는 1~12, 변형은 셋. */
function normalize({ house, floors, wide, variant }: VillageProps) {
  const levels = Math.min(12, Math.max(1, Number.isFinite(floors) ? Math.floor(floors) : house ? 2 : 3));
  const style = Number.isFinite(variant) ? Math.abs(Math.trunc(variant)) % 3 : 0;
  return { house, levels, wide, shape: house ? 5 + style : wide ? 4 : levels <= 4 ? 3 : style };
}

function rep(count: number, draw: (index: number) => void) {
  for (let i = 0; i < count; i++) draw(i);
}

/** 웹이 그리는 획 그대로, 그리는 순서로. */
export function villageLayers(props: VillageProps): { viewBox: string; layers: Layer[] } {
  const { house, levels: F, wide, shape: i } = normalize(props);
  const B = [48, 48, 54, 56, 92, 58, 56, 60][i];
  const D = [40, 45, 38, 44, 42, 46, 49, 43][i];
  const Z = Math.min((house ? 117 : 133) / F, house ? 23 : wide ? 21 : F <= 4 ? 19 : 14);
  const A = F * Z;
  const pt = (x: number, y: number, z: number): Point => [130 + x + y, 181 + (x - y) * 0.425 - z];
  const q = (x: number, y: number, z: number) => pt(x - B / 2, y - D / 2, z);
  const layers: Layer[] = [];
  const poly = (points: Point[], fill: string) => void layers.push({ kind: 'poly', points, fill });
  const ell = (cx: number, cy: number, rx: number, ry: number, fill: string) => void layers.push({ kind: 'ellipse', at: [cx, cy, rx, ry], fill });
  const top = (x: number, y: number, z: number, a: number, b: number, c: string) => poly([q(x, y, z), q(x + a, y, z), q(x + a, y + b, z), q(x, y + b, z)], c);
  function wall(x: number, y: number, z: number, a: number, h: number, c: string, side = false) {
    const X = side ? x : x + a;
    const Y = side ? y + a : y;
    poly([q(x, y, z), q(X, Y, z), q(X, Y, z + h), q(x, y, z + h)], c);
  }
  function box(x: number, y: number, z: number, a: number, b: number, h: number, c = '#fdfcff', f = '#e6e4f4', v = '#b7b2d4') {
    wall(x, y, z, a, h, f);
    wall(x + a, y, z, b, h, v, true);
    top(x, y, z + h, a, b, c);
  }
  const ground = (x: number, y: number, z: number, a: number, b: number, c: string) => top(x + B / 2, y + D / 2, z, a, b, c);
  function tree(x: number, y: number, h: number) {
    const [a, b] = pt(x, y, 0);
    ell(a + 4, b, 10, 3, '#73749133');
    layers.push({ kind: 'line', points: [[a, b]], trunk: h, stroke: '#948779', width: 2 });
    ell(a, b - h * 0.8, h * 0.38, h * 0.63, 'leaf');
    ell(a - 2, b - h * 0.96, h * 0.22, h * 0.32, '#ffffff22');
  }

  box(B / 2 - 51, D / 2 - 51, -6, 102, 102, 6, '#fff', '#dfdaef', '#c7c0e0');
  ground(-48, -48, 0, 96, 96, '#f3f1fa');
  ground(-47, 29, 0, 92, 17, '#dbe9e2');
  ground(34, -44, 0, 12, 78, '#d8ebe0');
  ground(-47, -45, 0, 18, 40, '#e2eee6');
  ground(-46, -41, 0, 91, 5, '#fff');
  rep(4, (j) => ground(-7, -48 + j * 6, 0.2, 14, 4, '#fff'));
  tree(11, 38, 29);
  tree(28, 36, 22);
  poly([q(0, 0, 0), q(B, 0, 0), q(B + 18, 10, 0), q(B + 18, D, 0), q(0, D, 0)], '#54487824');
  box(0, 0, 0, B, D, A, '#fafaff', '#fbfaff', '#d2cfe7');
  for (let level = 0; level < F; level++) {
    const z = level * Z;
    const win = Z * 0.53;
    const n = house ? 2 : i === 4 ? 6 : i === 2 ? 4 : 3;
    wall(0, 0, z, B, 1.5, '#e4e1f2');
    wall(B, 0, z, D, 1.5, '#b4afcf', true);
    for (let a = 0; a < n; a++) {
      const u = B / n;
      const x = a * u + u * 0.18;
      const b = u * 0.64;
      const door = level === 0 && a === Math.floor(n / 2);
      const y = door ? 0 : z + Z * 0.23;
      const h = door ? Z * 0.8 : win;
      wall(x, 0, y, b, h, door ? '#645d89' : '#9a99bc');
      wall(x + 0.8, 0, y + 0.4, b - 1.5, h - 1.4, door ? '#77709f' : (level + a + i) % 7 === 0 ? '#ffdfaa' : '#c0c7e4');
      wall(x + b / 2, 0, y, 0.8, h, '#fefeff');
      if (door) {
        box(x - 1, -4, 0, b + 2, 4, 1);
        box(x - 2, -5, h + 1, b + 4, 5, 1.5, '#c7b6f7', '#8a70d4');
      }
    }
    rep(3, (j) => {
      wall(B, 5 + j * D * 0.3, z + Z * 0.22, D * 0.16, win, '#8888ae', true);
      wall(B, 5 + j * D * 0.3, z + Z * 0.23, D * 0.14, win - 1, '#abb2d4', true);
    });
    if (level && (!house || i === 6)) {
      box(1, -4, z, B - 2, 4, 1.3);
      wall(1, -4, z + 1, B - 2, 3, '#a59cce99');
      wall(1, -4, z + 4, B - 2, 0.7, '#fff');
      rep(6, (j) => wall(1 + (j * (B - 3)) / 5, -4, z + 1, 0.6, 3, '#fafaff'));
    }
  }
  if (!house) {
    box(-1, -1, A, B + 2, D + 2, 2);
    top(3, 3, A + 2, B - 6, D - 6, '#e6e4f2');
    box(6, 10, A + 2, 14, 13, 7);
    box(B - 17, D - 14, A + 2, 11, 8, 4);
    top(B - 16, D - 13, A + 6, 9, 6, '#aaa5ca');
    wall(B - 5, 0, 0, 5, A, '#b4a4ec');
    wall(B - 5, 0, A - Z, 5, Z, '#8055e7');
  } else {
    const x = i === 6 ? B * 0.36 : B / 2;
    const h = i === 5 ? 22 : i === 6 ? 18 : 25;
    const c = ['#8472c3', '#727b9e', '#9384c7'][i - 5];
    poly([q(0, 0, A), q(x, 0, A + h), q(B, 0, A)], '#faf9ff');
    wall(x - 3, 0, A + 3, 6, 5, '#aba4c5');
    poly([q(-4, -4, A - 2), q(x, -4, A + h + 1), q(x, D + 4, A + h + 1), q(-4, D + 4, A - 2)], '#c5b9ef');
    poly([q(x, -4, A + h + 1), q(B + 4, -4, A - 2), q(B + 4, D + 4, A - 2), q(x, D + 4, A + h + 1)], c);
    rep(10, (j) => {
      const y = (j * (D + 8)) / 10 - 4;
      poly([q(x, y, A + h + 1), q(B + 4, y, A - 2), q(B + 4, y + 0.7, A - 2), q(x, y + 0.7, A + h + 1)], '#ffffff36');
    });
    layers.push({ kind: 'line', points: [q(-4, -4, A - 2), q(x, -4, A + h + 1), q(B + 4, -4, A - 2)], stroke: '#64588f', width: 2.3 });
    box(x + 6, D - 12, A + h - 13, 6, 6, 18);
    box(x + 5, D - 13, A + h + 5, 8, 8, 2);
    rep(4, (j) => box(-14 + j * 6, -39, 0, 4, 2, 7));
    box(-15, -39, 6, 24, 2, 1.3);
  }
  tree(-35, -24, 26);
  tree(-33, -34, 16);
  tree(37, -13, 18);
  tree(39, -26, 12);
  return { viewBox: A <= 70 ? '0 54 260 186' : '0 0 260 240', layers };
}

/** 화면에 만들 요소 하나 — `ellipse` 는 타원, 나머지는 `d`. */
export type Mark = { d?: string; ellipse?: [number, number, number, number]; fill?: string; stroke?: string; width?: number };
export type VillagePicture = { viewBox: string; ratio: number; marks: Mark[] };

/** 이 방향에서 보면 둘 사이에 틈이 있는가 — 맞닿은 것은 겹친 것이 아니다. */
function gap(a: Point[], b: Point[], [dx, dy]: Point): boolean {
  const reach = (points: Point[]) => {
    const spots = points.map(([x, y]) => x * dx + y * dy);
    return [Math.min(...spots), Math.max(...spots)];
  };
  const [fromA, toA] = reach(a);
  const [fromB, toB] = reach(b);
  return toA <= fromB + 1e-6 || toB <= fromA + 1e-6;
}
type Shape = { points: Point[]; left: number; top: number; right: number; bottom: number };
function shapeOf(points: Point[]): Shape {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return { points, left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}
const boxesApart = (a: Shape, b: Shape) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
/** 겹치지 않는 것이 확실한가 — 감싸는 네모가 떨어졌거나, 두 도형의 변 가운데 하나로 갈라지면 그렇다. */
const apart = (one: Shape, other: Shape) => boxesApart(one, other) || split(one.points, other.points);
const split = (a: Point[], b: Point[]) =>
  [a, b].some((shape) =>
    shape.some(([x, y], index) => {
      const [nextX, nextY] = shape[(index + 1) % shape.length];
      return gap(a, b, [nextY - y, x - nextX]);
    }),
  );
/** 획이 차지하는 자리 — 타원과 선은 감싸는 네모로 본다. */
function outline(layer: Layer): Point[] {
  if (layer.kind === 'poly') return layer.points;
  const box = (left: number, top: number, right: number, bottom: number): Point[] => [[left, top], [right, top], [right, bottom], [left, bottom]];
  if (layer.kind === 'ellipse') {
    const [cx, cy, rx, ry] = layer.at;
    return box(cx - rx, cy - ry, cx + rx, cy + ry);
  }
  const xs = layer.points.map(([x]) => x);
  const ys = layer.points.map(([, y]) => y);
  return box(Math.min(...xs) - layer.width, Math.min(...ys) - (layer.trunk ?? 0) - layer.width, Math.max(...xs) + layer.width, Math.max(...ys) + layer.width);
}

const short = (value: number) => String(Math.round(value * 1000) / 1000);
const line = (points: Point[]) => `M${points.map(([x, y]) => `${short(x)} ${short(y)}`).join('L')}`;
/** 도는 방향을 하나로 — 한 경로 안에서 겹친 도형이 서로를 지우지 않는다. */
function contour(points: Point[]): string {
  const area = points.reduce((sum, [x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length];
    return sum + x * nextY - nextX * y;
  }, 0);
  return `${line(area < 0 ? [...points].reverse() : points)}z`;
}

/**
 * 획 수백 개를 같은 색끼리 한 경로로 묶는다 — 건물 30개를 그려도 요소가 적다. 사이에 그린 다른 획과 겹치지 않을 때만 앞으로
 * 당기므로 겹치는 순서는 그대로다. 비치는 색은 제 무리와도 겹치지 않아야 한다(겹친 곳이 더 진해지는 것이 사라진다).
 */
function bundle(layers: Layer[]): Mark[] {
  const groups: { fill: string | null; shapes: Shape[]; mark: Mark }[] = [];
  for (const layer of layers) {
    const shape = shapeOf(outline(layer));
    if (layer.kind !== 'poly') {
      const mark: Mark =
        layer.kind === 'ellipse'
          ? { ellipse: layer.at, fill: layer.fill }
          : { d: layer.trunk ? `${line(layer.points)}v-${layer.trunk}` : line(layer.points), stroke: layer.stroke, width: layer.width };
      groups.push({ fill: null, shapes: [shape], mark });
      continue;
    }
    const clear = layer.fill.length < 9;
    let home: (typeof groups)[number] | null = null;
    for (let index = groups.length - 1; index >= 0; index -= 1) {
      const group = groups[index];
      if (group.fill === layer.fill && clear) {
        home = group;
        break;
      }
      const free = group.shapes.every((other) => apart(shape, other));
      if (group.fill === layer.fill && free) {
        home = group;
        break;
      }
      if (!free) break;
    }
    const d = contour(layer.points);
    if (home) {
      home.shapes.push(shape);
      home.mark.d += d;
    } else groups.push({ fill: layer.fill, shapes: [shape], mark: { d, fill: layer.fill } });
  }
  return groups.map(({ mark }) => mark);
}

const pictures = new Map<string, VillagePicture>();

/** 그릴 준비가 된 그림. 모형의 갈래는 정해져 있어(회사 · 건물과 상관없다) 한 번 만든 것을 다시 쓴다. */
export function villagePicture(props: VillageProps): VillagePicture {
  const { house, levels, shape } = normalize(props);
  const key = `${house}/${levels}/${shape}`;
  let picture = pictures.get(key);
  if (!picture) {
    const { viewBox, layers } = villageLayers(props);
    const [, , width, height] = viewBox.split(' ').map(Number);
    picture = { viewBox, ratio: width / height, marks: bundle(layers) };
    pictures.set(key, picture);
  }
  return picture;
}
