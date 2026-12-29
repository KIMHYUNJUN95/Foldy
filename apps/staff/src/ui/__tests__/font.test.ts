import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import test from 'node:test';

import { asStoreApp, withUncompressedFonts } from '../../../app.config.ts';
import { LANGUAGE_NAMES, LOCALES, copyFor, type Locale } from '../../i18n/copy.ts';
import { webCopy } from '../../i18n/webCopy.generated.ts';
import { FONT_FAMILY, NUMBER_FAMILY, fontFamilyFor, numberFamilyFor } from '../font.ts';

const root = new URL('../../../', import.meta.url);
const app = JSON.parse(readFileSync(new URL('app.json', root), 'utf8')).expo;

type AndroidFont = { fontFamily: string; path: string; fontDefinitions: { weight: number }[] };
type FontPlugin = { ios: { fonts: string[] }; android: { fonts: AndroidFont[] } };

function fontPlugin(plugins: unknown): FontPlugin {
  const rows = (plugins as unknown[]).filter((row) => row === 'expo-font' || (Array.isArray(row) && row[0] === 'expo-font'));
  assert.equal(rows.length, 1);
  return (rows[0] as [string, FontPlugin])[1];
}
const plugin = fontPlugin(app.plugins);

/** 글꼴 파일에서 시험에 필요한 것만 읽는다: 이름 · 굵기 · 들어 있는 글자 · 세로 치수. */
function readFont(path: string) {
  const file = readFileSync(new URL(path, root));
  const tables = new Map<string, Buffer>();
  for (let i = 0; i < file.readUInt16BE(4); i += 1) {
    const at = 12 + i * 16;
    const start = file.readUInt32BE(at + 8);
    tables.set(file.toString('latin1', at, at + 4), file.subarray(start, start + file.readUInt32BE(at + 12)));
  }
  const table = (tag: string) => {
    const found = tables.get(tag);
    assert.ok(found, `${path}: ${tag}`);
    return found;
  };

  const names = new Map<number, string>();
  const name = table('name');
  for (let i = 0; i < name.readUInt16BE(2); i += 1) {
    const at = 6 + i * 12;
    const start = name.readUInt16BE(4) + name.readUInt16BE(at + 10);
    names.set(name.readUInt16BE(at + 6), Buffer.from(name.subarray(start, start + name.readUInt16BE(at + 8))).swap16().toString('utf16le'));
  }

  const fvar = table('fvar');
  const axis = fvar.readUInt16BE(4);
  const instances: { weight: number; name: string }[] = [];
  for (let i = 0; i < fvar.readUInt16BE(12); i += 1) {
    const at = axis + fvar.readUInt16BE(8) * fvar.readUInt16BE(10) + i * fvar.readUInt16BE(14);
    instances.push({ weight: fvar.readInt32BE(at + 4) / 65536, name: names.get(fvar.readUInt16BE(at + 8)) ?? '' });
  }

  const cmap = table('cmap');
  const ranges: [number, number][] = [];
  for (let i = 0; i < cmap.readUInt16BE(2); i += 1) {
    const at = cmap.readUInt32BE(4 + i * 8 + 4);
    if (cmap.readUInt16BE(at) !== 12) continue; // 모든 글자가 든 표
    for (let g = 0; g < cmap.readUInt32BE(at + 12); g += 1) ranges.push([cmap.readUInt32BE(at + 16 + g * 12), cmap.readUInt32BE(at + 20 + g * 12)]);
  }

  return {
    names,
    axis: { tag: fvar.toString('latin1', axis, axis + 4), min: fvar.readInt32BE(axis + 4) / 65536, max: fvar.readInt32BE(axis + 12) / 65536 },
    instances,
    vertical: { ascent: table('hhea').readInt16BE(4), descent: table('hhea').readInt16BE(6), unitsPerEm: table('head').readUInt16BE(18) },
    has: (char: string) => ranges.some(([from, to]) => char.codePointAt(0)! >= from && char.codePointAt(0)! <= to),
    missing: (text: string) => [...new Set(text)].filter((char) => char >= ' ' && !ranges.some(([from, to]) => char.codePointAt(0)! >= from && char.codePointAt(0)! <= to)),
  };
}
const fileOf = (locale: Locale) => {
  const found = plugin.android.fonts.find((font) => font.fontFamily === FONT_FAMILY[locale]);
  assert.ok(found, locale);
  return found;
};
const fonts = { ko: readFont(fileOf('ko').path), ja: readFont(fileOf('ja').path), en: readFont(fileOf('en').path) };

function sourceFiles(dir: URL): URL[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === '__tests__') return [];
    if (entry.isDirectory()) return sourceFiles(new URL(`${entry.name}/`, dir));
    return /\.tsx?$/.test(entry.name) ? [new URL(entry.name, dir)] : [];
  });
}

test('일본어 화면만 일본 글꼴, 가변 굵기를 못 그리는 옛 Android 는 기기 글꼴', () => {
  assert.equal(fontFamilyFor('ko', 'ios', '18.0'), 'Foldy Sans KR');
  assert.equal(fontFamilyFor('en', 'ios', '18.0'), 'Foldy Sans KR');
  assert.equal(fontFamilyFor('ja', 'ios', '18.0'), 'Foldy Sans JP');
  assert.equal(fontFamilyFor('ja', 'android', 26), 'Foldy Sans JP');
  assert.equal(fontFamilyFor('ja', 'android', 25), undefined);
});

test('두 기기에 같은 파일을 심고, 앱이 부르는 이름이 파일 안의 이름과 같다', () => {
  assert.deepEqual([...plugin.ios.fonts].sort(), plugin.android.fonts.map((font) => font.path).sort());
  assert.deepEqual(plugin.android.fonts.map((font) => font.fontFamily).sort(), [...new Set<string>(Object.values(FONT_FAMILY)), NUMBER_FAMILY].sort());
  for (const locale of LOCALES) {
    assert.ok(existsSync(new URL(fileOf(locale).path, root)));
    assert.equal(fonts[locale].names.get(1), FONT_FAMILY[locale]);
    // 이름 예약(OFL): 바꾼 글꼴은 원본 이름을 쓰지 않는다.
    for (const id of [1, 4, 6]) assert.doesNotMatch(fonts[locale].names.get(id) ?? '', /source|noto|geist/i);
  }
});

test('흐르는 시각의 숫자 글꼴 — 웹의 Geist Mono 와 같은 모양 · 같은 세로 치수, 이름은 바꿨다', () => {
  const file = plugin.android.fonts.find((font) => font.fontFamily === NUMBER_FAMILY);
  assert.ok(file);
  assert.deepEqual(file.fontDefinitions.map((row) => row.weight), [400, 500, 600, 700]);
  const font = readFont(file.path);
  assert.deepEqual(font.missing('0123456789: -—'), []);
  assert.deepEqual(font.vertical, fonts.ko.vertical);
  assert.equal(font.names.get(1), NUMBER_FAMILY);
  assert.deepEqual(font.instances.map(({ name }) => name), ['Regular', 'Medium', 'SemiBold', 'Bold'].map((style) => `FoldyMono-${style}`));
  for (const id of [1, 4, 6]) assert.doesNotMatch(font.names.get(id) ?? '', /source|noto|geist/i);
  assert.equal(numberFamilyFor('ios', '18.0'), NUMBER_FAMILY);
  assert.equal(numberFamilyFor('android', 25), undefined);
});

test('화면이 쓰는 굵기가 모두 글꼴 안에 있고 Android 에도 등록된다', () => {
  const used = new Set(sourceFiles(new URL('src/', root)).flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/fontWeight: '(\w+)'/g)].map((match) => Number(match[1]))));
  assert.ok(used.has(500) && used.has(600) && used.has(700));
  for (const locale of LOCALES) {
    const { axis, instances } = fonts[locale];
    const ps = FONT_FAMILY[locale].replaceAll(' ', '');
    assert.deepEqual(axis, { tag: 'wght', min: 400, max: 700 });
    // iOS 는 이 PostScript 이름이 붙은 굵기 가운데 가장 가까운 것을 고른다.
    assert.deepEqual(instances, [
      { weight: 400, name: `${ps}-Regular` },
      { weight: 500, name: `${ps}-Medium` },
      { weight: 600, name: `${ps}-SemiBold` },
      { weight: 700, name: `${ps}-Bold` },
    ]);
    const declared = fileOf(locale).fontDefinitions.map((row) => row.weight);
    assert.deepEqual(declared, [400, 500, 600, 700]);
    for (const weight of used) assert.ok(declared.includes(weight), String(weight));
  }
});

test('글자는 AppText, 입력칸은 AppTextInput 으로만 — react-native 것을 바로 쓰지 않는다', () => {
  for (const file of sourceFiles(new URL('src/', root))) {
    const code = readFileSync(file, 'utf8');
    if (file.pathname.endsWith('/ui/AppText.tsx')) {
      const tag = /<TextInput\s[\s\S]*?\/>/.exec(code)?.[0] ?? '';
      // 앱 글꼴 · 보라 커서 · Android 가로에서 화면을 덮는 시스템 입력창 끄기. 끄기는 부른 쪽이 되돌릴 수 없게 맨 뒤에.
      assert.match(tag, /\{\.\.\.inputTint\}[\s\S]*\{\.\.\.props\}[\s\S]*disableFullscreenUI\s[\s\S]*style=\{\[font, style\]\}/);
      continue;
    }
    assert.doesNotMatch(code, /import \{[^}]*(?<!type )\b(Text|TextInput)\b[^}]*\} from 'react-native'/, file.pathname);
    assert.doesNotMatch(code, /<TextInput\b|\bAnimated\.Text(Input)?\b|import \* as \w+ from 'react-native'|require\('react-native'\)/, file.pathname);
    // Android 는 입력칸의 그림자를 바꿀 때 안쪽 여백을 기본값으로 되돌린다 — 포커스 모양은 바깥 상자에.
    for (const [tag] of code.matchAll(/<AppTextInput\s[\s\S]*?\/>/g)) assert.doesNotMatch(tag, /style=.*focused/i, `${file.pathname} 포커스 모양`);
  }
});

test('앱 문구의 글자가 그 언어의 글꼴에 모두 들어 있다', () => {
  for (const locale of LOCALES) {
    const text = JSON.stringify([copyFor(locale), webCopy[locale], Object.values(LANGUAGE_NAMES)]);
    assert.deepEqual(fonts[locale].missing(text), [], locale);
  }
});

test('한글 전체 · 자주 쓰는 한자가 들어 있고, 이모지는 비워 두어 기기 것이 나온다', () => {
  for (let code = 0xac00; code <= 0xd7a3; code += 1) assert.ok(fonts.ko.has(String.fromCodePoint(code)));
  for (const locale of LOCALES) {
    assert.deepEqual(fonts[locale].missing('가나 ぁんァヶー 直前清掃込畑働髙﨑'), []);
    for (const emoji of ['⭐', '✅', '⏰', '😀', '👍']) assert.equal(fonts[locale].has(emoji), false, emoji);
    // 웹에서 줄의 기준이 되는 Geist 와 같은 세로 치수 — 글자가 줄 가운데에 오는 자리가 같다.
    assert.deepEqual(fonts[locale].vertical, { ascent: 1005, descent: -295, unitsPerEm: 1000 });
  }
});

test('글꼴을 모두 합쳐 15MB 이하, 원본 라이선스가 함께 있다', () => {
  assert.ok(plugin.ios.fonts.reduce((sum, path) => sum + statSync(new URL(path, root)).size, 0) <= 15_000_000);
  for (const name of ['Geist', 'NotoSansKR', 'NotoSansJP']) {
    assert.match(readFileSync(new URL(`assets/fonts/OFL-${name}.txt`, root), 'utf8'), /SIL OPEN FONT LICENSE Version 1\.1/);
  }
});

test('정식 앱에도 개발용과 같은 글꼴이 들어간다', () => {
  assert.deepEqual(fontPlugin(asStoreApp(app, { buildNumber: 1 }).plugins), plugin);
});

test('Android 글꼴은 압축하지 않는다 — 두 번 돌려도 한 번만, 틀이 바뀌면 멈춘다', () => {
  const gradle = "android {\n    androidResources {\n        ignoreAssetsPattern '!.svn'\n    }\n}";
  const out = withUncompressedFonts(gradle);
  assert.match(out, /androidResources \{\n\s+noCompress\.add\('ttf'\)\n/);
  assert.equal(withUncompressedFonts(out), out);
  assert.throws(() => withUncompressedFonts('android {}'), /모양이 바뀌어/);
});
