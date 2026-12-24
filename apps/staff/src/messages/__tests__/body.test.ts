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
