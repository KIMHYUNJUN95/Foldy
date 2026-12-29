// 시험 전용 — 웹의 건물 지도 카드(원본 tsx)를 그대로 돌려 앱과 견준다. 브라우저도 React 도 쓰지 않는다: tsx 를 그때 JS 로 바꾸고,
// 훅은 처음 값을 돌려주는 흉내로 넣어 나온 그림(요소 나무)만 읽는다.
import { readFileSync } from 'node:fs';

import ts from 'typescript';

import type { AppHomeBuildingMapSuccess } from '../../../core/contract';
import type { Locale } from '../../../i18n/copy';

type Props = Record<string, unknown>;
export type Node = { type: unknown; props: Props };
type Component = (props: Props) => unknown;

const src = (path: string) => new URL(`../../../../../../src/${path}`, import.meta.url);
const web = (path: string) => import(src(path).href) as Promise<Record<string, unknown>>;
const Fragment = Symbol('fragment');
const jsx = (type: unknown, props: Props): Node => ({ type, props });
const jsxRuntime = { jsx, jsxs: jsx, Fragment };

function run(path: string, modules: Record<string, unknown>): Record<string, unknown> {
  const { outputText } = ts.transpileModule(readFileSync(src(path), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const exports: Record<string, unknown> = {};
  const load = (name: string) => {
    if (name.endsWith('.css')) return {};
    if (!(name in modules)) throw new Error(`웹 지도가 새 모듈을 쓴다: ${name}`);
    return modules[name];
  };
  new Function('exports', 'require', outputText)(exports, load);
  return exports;
}

const { VillageModel } = run('components/admin/village-model.tsx', {
  react: { memo: (component: unknown) => component, useId: () => '' },
  'react/jsx-runtime': jsxRuntime,
}) as { VillageModel: Component };

/** 웹 건물 모형의 요소 나무. */
export const webVillage = (props: { house: boolean; floors: number; wide: boolean; variant: number }) => VillageModel(props) as Node;

const { getMapTerms } = await web('lib/dashboard-map-terms.ts');
const { dictionaries } = (await web('lib/i18n.ts')) as { dictionaries: Record<Locale, { admin: { console: Props }; mobile: { calendarW: Record<string, string> } }> };

/** 웹 카드의 `useState` 순서. 웹이 상태를 더하면 아래 시험이 바로 틀어진다. */
const STATES = ['compact', 'filter', 'visible', 'selected', 'expanded', 'prev', 'pulses', 'fresh', 'nowAt'] as const;
type States = Partial<Record<(typeof STATES)[number], unknown>>;

export type WebCard = { tree: Node[]; set: Partial<Record<(typeof STATES)[number], unknown>> };

export function webCard(locale: Locale, map: AppHomeBuildingMapSuccess, states: States = {}): WebCard {
  const records = new Map(map.buildings.map((b) => [b.property, { kind: b.house ? 'house' : 'building', mapStyle: { floors: b.floors ?? undefined, mapLabel: b.shortLabel, size: [b.wide ? 2 : 1, 1] } }]));
  const set: WebCard['set'] = {};
  let turn = 0;
  const react = {
    memo: (component: unknown) => component,
    useEffect: () => {},
    useMemo: (make: () => unknown) => make(),
    useRef: (current: unknown) => ({ current }),
    useState(initial: unknown) {
      const name = STATES[turn++];
      const value = name in states ? states[name] : typeof initial === 'function' ? initial() : initial;
      return [value, (next: unknown) => void (set[name] = next)];
    },
  };
  const { DashboardBuildingMap } = run('components/admin/dashboard-building-map.tsx', {
    react,
    'react/jsx-runtime': jsxRuntime,
    'next/link': { default: 'a', __esModule: true },
    'lucide-react': { ChevronRight: () => null },
    './village-model': { VillageModel: 'village' },
    '@/lib/dashboard-map-terms': { getMapTerms },
    '@/components/shared/building-names': { useBuildingCatalog: () => ({ lookup: (property: string) => records.get(property) }) },
  }) as { DashboardBuildingMap: Component };
  const { admin, mobile } = dictionaries[locale];
  // 웹 화면이 받는 모양 — 소식의 방은 `room` 이다(앱은 「건물 방」을 한 글자로 받는다).
  const data = {
    buildings: map.buildings,
    feed: map.feed.map(({ place, timeLabel: _time, ...item }) => {
      const short = records.get(item.property)?.mapStyle.mapLabel ?? '';
      return { ...item, room: place === short ? item.property : place.slice(short.length + 1) };
    }),
  };
  const drawn = DashboardBuildingMap({ mobile: true, data, locale, c: admin.console, mapCopy: { emptyN: mobile.calendarW.mapEmptyN, full: mobile.calendarW.mapFull } });
  return { tree: expand(drawn), set };
}

/** 부품을 모두 펼쳐 태그만 남긴다. */
function expand(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(expand);
  if (typeof value === 'string' || typeof value === 'number') return [{ type: 'text', props: { value: String(value) } }];
  if (typeof value !== 'object' || value === null) return [];
  const { type, props } = value as Node;
  if (typeof type === 'function') return expand((type as Component)(props));
  if (type === Fragment) return expand(props.children);
  return [{ type, props: { ...props, children: expand(props.children) } }];
}

const kids = (node: Node) => (node.props.children as Node[] | undefined) ?? [];
export const textOf = (node: Node): string => (node.type === 'text' ? String(node.props.value) : kids(node).map(textOf).join(''));

/** class 에 이 이름이 있는(또는 태그가 같은) 요소를 그린 순서로. */
export function find(nodes: Node[], name: string): Node[] {
  return nodes.flatMap((node) => {
    const hit = node.type === name || String(node.props.className ?? '').split(' ').includes(name);
    return [...(hit ? [node] : []), ...find(kids(node), name)];
  });
}
