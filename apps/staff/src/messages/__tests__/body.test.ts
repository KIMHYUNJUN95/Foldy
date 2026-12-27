import assert from 'node:assert/strict';
import { test } from 'node:test';

import { messagePlainText, parseMessageBody } from '../body';

const PHOTO = 'https://a0.muscache.com/im/pictures/abc/photo.jpg';

test('글만 있으면 글 한 조각', () => {
  assert.deepEqual(parseMessageBody('hello <b>there</b>'), [{ type: 'text', text: 'hello <b>there</b>' }]);
  assert.deepEqual(parseMessageBody(''), []);
  assert.deepEqual(parseMessageBody(null), []);
});

test('Airbnb 사진 링크는 사진 조각으로 — 주소의 덧붙은 값은 떼고, 사진 옆 빈 줄은 지운다', () => {
  const body = `Look\n<a href="${PHOTO}?aki_policy=large">Image</a>\n`;
  assert.deepEqual(parseMessageBody(body), [
    { type: 'text', text: 'Look' },
    { type: 'image', url: PHOTO, index: 0 },
  ]);
});

test('다른 링크는 이름 + 주소로 — 이름에 주소가 안 보이면 주소를 같이 보여 준다', () => {
  const [link] = parseMessageBody('<a href="https://example.com/a?b=1&amp;c=2">Guide &amp; map</a>');
  assert.deepEqual(link, { type: 'link', href: 'https://example.com/a?b=1&c=2', label: 'Guide & map', host: 'example.com', showHost: true });
  const [bare] = parseMessageBody('<a href="https://www.example.com/x">https://www.example.com/x</a>');
  assert.equal(bare.type === 'link' && bare.label, 'www.example.com');
  assert.equal(bare.type === 'link' && bare.showHost, false);
});

test('글에 적힌 주소가 실제와 통째로 같을 때만 주소를 숨긴다', () => {
  const shows = (label: string, href: string) => {
    const [link] = parseMessageBody(`<a href="${href}">${label}</a>`);
    assert.equal(link.type, 'link', label);
    return link.type === 'link' && link.showHost;
  };
  const same: [string, string][] = [
    ['example.com', 'https://example.com/a'],
    [' Example.com/ ', 'https://www.example.com/a'],
    ['www.example.com', 'https://example.com/a'],
    ['https://example.com:8443/a', 'https://example.com:8443/a'],
  ];
  for (const [label, href] of same) assert.equal(shows(label, href), false, label);
  const differs: [string, string][] = [
    ['booking.com', 'https://booking.co/'],
    ['mybooking.co', 'https://booking.co/'],
    ['booking.com.evil.co', 'https://evil.co/'],
    ['booking.com evil.co', 'https://evil.co/'],
    ['booking.com@evil.co', 'https://evil.co/'],
    ['booking。com evil.co', 'https://evil.co/'],
    ['evil.co-booking.com', 'https://evil.co/'],
    ['bооking.com', 'https://booking.com/'], // о 는 키릴 글자
    ['evil.co에서', 'https://evil.co/'],
    ['evil\u200b.co', 'https://evil.co/'],
    ['\u202etest evil.co', 'https://evil.co/'],
    ['bücher.de', 'https://xn--bcher-kva.de/'],
    ['example.com', 'https://example.com:8443/'],
    ['Guide', 'https://example.com/'],
    // 다른 말이 섞이면 보인다 — 점처럼 보이는 글자는 끝이 없어 하나씩 막지 않는다.
    ['See example.com', 'https://example.com/'],
    ['example.com/a', 'https://example.com/a'],
    ['booking\ufe52com evil.co', 'https://evil.co/'],
    ['booking\u00b7com evil.co', 'https://evil.co/'],
    ['booking\ufe52com', 'https://evil.co/'],
  ];
  for (const [label, href] of differs) assert.equal(shows(label, href), true, JSON.stringify(label));
});

test('글자 차례를 뒤집는 문자만 뺀다 — 글 · 링크 글 모두, 가는 주소는 그대로', () => {
  const flips = '\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069';
  assert.deepEqual(parseMessageBody(`a${flips}b`), [{ type: 'text', text: 'ab' }]);
  assert.deepEqual(parseMessageBody('hi \u202e<a href="https://evil.co/x">moc.gnikoob&#x202e;</a>\u2066!'), [
    { type: 'text', text: 'hi ' },
    { type: 'link', href: 'https://evil.co/x', label: 'moc.gnikoob', host: 'evil.co', showHost: true },
    { type: 'text', text: '!' },
  ]);
  for (const text of ['مرحبا، متى الدخول؟', 'שלום \u200fabc\u200e', '\u061cنعم', '👨\u200d👩\u200d👧']) assert.deepEqual(parseMessageBody(text), [{ type: 'text', text }]);
});

test('http(s) 가 아닌 링크 · 사용자 정보가 든 주소는 글자 그대로 둔다', () => {
  for (const body of ['<a href="javascript:alert(1)">x</a>', '<a href="https://user:pw@example.com/">x</a>', '<a href="mailto:a@b.c">x</a>']) {
    assert.deepEqual(parseMessageBody(body), [{ type: 'text', text: body }]);
  }
});

test('사진 주소처럼 보여도 다른 곳 · 다른 경로면 사진으로 보지 않는다', () => {
  for (const href of ['https://a0.muscache.com.evil.test/im/pictures/x.jpg', 'http://a0.muscache.com/im/pictures/x.jpg', 'https://a0.muscache.com/other/x.jpg', 'https://a0.muscache.com/im/pictures/../x.jpg']) {
    assert.equal(parseMessageBody(`<a href="${href}">Image</a>`).some((segment) => segment.type === 'image'), false, href);
  }
});

test('목록 한 줄용 글 — 사진 수를 따로 센다', () => {
  assert.deepEqual(messagePlainText(`hi <a href="${PHOTO}">Image</a> <a href="https://example.com">site</a>`), { text: 'hi site', imageCount: 1 });
});
