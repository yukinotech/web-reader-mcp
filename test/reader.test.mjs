import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import server from '../dist/server/index.js';

async function rpc(method, params) {
  const response = await server.fetch(new Request('https://reader.example/mcp', {
    method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }));
  return response.json();
}

function read(url) {
  return rpc('tools/call', { name: 'read_webpage', arguments: { url } });
}

test('Sites discovery and tool metadata', async () => {
  const { result } = await rpc('server/discover');
  assert.deepEqual(result.supportedVersions, ['2026-07-28']);
  const { result: list } = await rpc('tools/list');
  assert.equal(list.tools[0].name, 'read_webpage');
  assert.equal(list.tools[0].annotations.readOnlyHint, true);
});

test('WeChat keeps the end of the body, lazy images, and links', async () => {
  const fetch = mock.method(globalThis, 'fetch', () => new Response(
    '<html><head><meta name="author" content="原作者"><meta property="og:title" content="测试标题"></head>' +
    '<body><script>var ct = "1707130234";</script><div id="js_content" style="visibility:hidden">' +
    '<p>第一段</p><a href="/s/another">相关阅读</a>' +
    '<img src="data:image/gif;base64,AAA" data-src="//mmbiz.qpic.cn/photo"><p>最后一段</p>' +
    '</div><p>页脚</p></body></html>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  ));
  try {
    const { result } = await read('https://mp.weixin.qq.com/s/example?sessionid=private');
    assert.equal(result.structuredContent.title, '测试标题');
    assert.equal(result.structuredContent.author, '原作者');
    assert.equal(result.structuredContent.publishedAt, '2024-02-05T10:50:34.000Z');
    assert.match(result.structuredContent.markdown, /第一段/);
    assert.match(result.structuredContent.markdown, /\[相关阅读\]\(https:\/\/mp\.weixin\.qq\.com\/s\/another\)/);
    assert.match(result.structuredContent.markdown, /!\[\]\(https:\/\/mmbiz\.qpic\.cn\/photo\)/);
    assert.match(result.structuredContent.markdown, /最后一段$/);
    assert.equal(String(fetch.mock.calls[0].arguments[0]), 'https://mp.weixin.qq.com/s/example');
  } finally {
    fetch.mock.restore();
  }
});

test('HTTP 200 verification pages fail the tool call', async () => {
  const fetch = mock.method(globalThis, 'fetch', () => new Response(
    '<html><title>访问验证</title><body>请完成安全验证</body></html>',
    { headers: { 'Content-Type': 'text/html' } },
  ));
  try {
    const { result } = await read('https://mp.weixin.qq.com/s/example');
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /^WECHAT_UNAVAILABLE/);
  } finally {
    fetch.mock.restore();
  }
});

test('local URLs are rejected before the fetch', async () => {
  for (const url of ['http://127.0.0.1', 'http://[::1]', 'http://app.internal', 'https://example.com:8080/']) {
    const { result } = await read(url);
    assert.match(result.content[0].text, /^INVALID_URL/);
  }
});
