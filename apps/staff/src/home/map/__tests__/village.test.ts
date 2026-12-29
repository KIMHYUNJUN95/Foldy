import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SHADOW, villageLayers, villagePicture, type Mark, type VillageProps } from '../village';
import { webVillage, type Node } from './webMap';

/** 그림이 달라지는 모든 갈래 — 층수는 1~12 로 묶이고, 변형은 셋. 이상한 값도 넣는다. */
const MODELS: VillageProps[] = [true, false].flatMap((house) =>
  [true, false].flatMap((wide) => [Number.NaN, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 40].flatMap((floors) => [0, 1, 2, -1, Number.NaN].map((variant) => ({ house, wide, floors, variant })))),
);
const name = (model: VillageProps) => JSON.stringify(Object.values(model).map(String));

/** 웹 그림의 요소 → 앱의 층과 같은 모양. */
function webLayer({ type, props }: Node) {
  if (type === 'polygon') return { points: props.points, fill: props.fill };
  if (type === 'ellipse') return { ellipse: [props.cx, props.cy, props.rx, props.ry], fill: String(props.fill).startsWith('url(#leaf') ? 'leaf' : props.fill };
  if (type === 'path') return { d: props.d, stroke: props.stroke, width: Number(props.strokeWidth) };
  return { line: props.points, stroke: props.stroke, width: Number(props.strokeWidth) };
}

function appLayer(layer: ReturnType<typeof villageLayers>['layers'][number]) {
  if (layer.kind === 'poly') return { points: layer.points.join(' '), fill: layer.fill };
  if (layer.kind === 'ellipse') return { ellipse: layer.at, fill: layer.fill };
  if (layer.trunk) return { d: `M${layer.points[0].join(' ')}v-${layer.trunk}`, stroke: layer.stroke, width: layer.width };
  return { line: layer.points.join(' '), stroke: layer.stroke, width: layer.width };
}

test('건물 모형이 웹 그림과 한 획도 다르지 않다 — 집 · 층수 · 넓은 모양 · 변형 모두', () => {
  for (const model of MODELS) {
    const svg = webVillage(model);
    const [, body] = svg.props.children as [Node, Node];
    const [, layers] = body.props.children as [Node, Node[]];
    const mine = villageLayers(model);
    assert.equal(mine.viewBox, svg.props.viewBox, name(model));
    assert.deepEqual(mine.layers.map(appLayer), layers.map(webLayer), name(model));
  }
});

test('그림자 · 나뭇잎 색이 웹과 같은 값에서 나온다', () => {
  const [defs, body] = webVillage(MODELS[0]).props.children as [Node, Node];
  const ellipse = (body.props.children as Node[])[0].props.children as Node;
  assert.deepEqual([ellipse.props.cx, ellipse.props.cy, ellipse.props.rx, ellipse.props.ry, ellipse.props.fill], [134, 191, 89, 33, '#51408328']);
  const [leaf, blur] = defs.props.children as [Node, Node];
  assert.equal((blur.props.children as Node).props.stdDeviation, '5');
  assert.deepEqual((leaf.props.children as Node[]).map(({ props }) => [Number(props.offset ?? 0), props.stopColor]), [[0, '#d4ead7'], [0.52, '#a4cdb9'], [1, '#72a99a']]);

  // 흐린 가장자리: 안쪽은 원래 진하기, 가장자리에서 절반, 두 배 떨어진 곳(10)에서는 거의 0.
  const at = (x: number) => 1 - SHADOW.rings.reduce((clear, [rx]) => clear * (x <= rx ? 1 - SHADOW.opacity : 1), 1);
  const full = 0x28 / 255;
  assert.ok(Math.abs(at(70) - full) < 0.002);
  assert.ok(Math.abs(at(89) - full / 2) < 0.01);
  assert.ok(Math.abs(at(84) - full * 0.841) < 0.012);
  assert.ok(Math.abs(at(94) - full * 0.159) < 0.012);
  assert.equal(at(99), 0);
});

const alpha = (color: string) => (color.length === 9 ? parseInt(color.slice(7), 16) / 255 : 1);
const inside = (contour: number[][], x: number, y: number) => {
  let turns = 0;
  contour.forEach(([x1, y1], i) => {
    const [x2, y2] = contour[(i + 1) % contour.length];
    const side = (x2 - x1) * (y - y1) - (x - x1) * (y2 - y1);
    if (y1 <= y && y2 > y && side > 0) turns += 1;
    else if (y1 > y && y2 <= y && side < 0) turns -= 1;
  });
  return turns;
};
const contours = (mark: Mark) => (mark.d ?? '').split('z').filter(Boolean).map((part) => part.slice(1).split('L').map((point) => point.split(' ').map(Number)));

test('획을 묶어도 보이는 색이 같다 — 화면에 만드는 요소만 줄어든다', () => {
  const seen = new Set<unknown>();
  let most = 0;
  for (const model of MODELS) {
    const picture = villagePicture(model);
    if (seen.has(picture)) continue;
    seen.add(picture);
    most = Math.max(most, picture.marks.length);
    const polys = villageLayers(model).layers.filter((layer) => layer.kind === 'poly');
    const filled = picture.marks.filter((mark) => mark.d && mark.fill).map((mark) => ({ fill: mark.fill!, shapes: contours(mark) }));
    // 위에서부터 보이는 색(비치는 색은 겹친 수까지).
    const visible = (fills: string[]) => fills.slice(Math.max(0, fills.findLastIndex((fill) => alpha(fill) === 1))).join();
    const before = (x: number, y: number) => visible(polys.filter(({ points }) => inside(points, x, y) !== 0).map(({ fill }) => fill));
    for (let x = 31.137; x < 232; x += 4.71) {
      for (let y = 20.219; y < 232; y += 4.37) {
        const was = before(x, y);
        const now = visible(filled.filter(({ shapes }) => shapes.reduce((sum, shape) => sum + inside(shape, x, y), 0) !== 0).map(({ fill }) => fill));
        // 획의 경계 바로 위(0.002)는 소수점 셋째 자리에서 끊은 만큼 다를 수 있다.
        if (was !== now && before(x, y - 0.002) === was && before(x, y + 0.002) === was) assert.fail(`${name(model)} (${x}, ${y}): ${was} → ${now}`);
      }
    }
  }
  assert.ok(seen.size > 70);
  assert.ok(most <= 80, `요소 ${most}개`);
});

test('같은 모형은 한 번만 계산한다', () => {
  const model = { house: false, floors: 8, wide: false, variant: 1 };
  assert.equal(villagePicture(model), villagePicture({ ...model, variant: 4 }));
});
