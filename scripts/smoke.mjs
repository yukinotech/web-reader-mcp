import assert from 'node:assert/strict';
import server from '../dist/server/index.js';

const cases = [
  ['3R1ylE5MpL4x6W1k7zrdHA', '这件事，张佳怡同学坚持了8年', '张佳怡', 5000, 8, true],
  ['MhzcF7u_p3UHZ9qR6hptww', '关注社融总量趋势而非信贷-2月金融数据点评', '欢迎分享、点赞和在看', 9000, 50, false],
  ['TzWmFVVrXFjgtAJ5kPeRzQ', '青年科技创新服务中心 招新开始啦！', '策划 | 学生融媒体中心', 1500, 5, false],
  ['j8q018Lck1TWHO3NxQDiJQ', '黄铁军：大模型时代，AI生态何以“根深叶茂”', '黄铁军', 5000, 8, true],
];

for (const [slug, title, text, minLength, minImages, hasLinks] of cases) {
  const url = 'https://mp.weixin.qq.com/s/' + slug;
  const response = await server.fetch(new Request('https://reader.example/mcp', {
    method: 'POST',
    body: JSON.stringify({
      jsonrpc: '2.0', id: slug, method: 'tools/call',
      params: { name: 'read_webpage', arguments: { url } },
    }),
  }));
  const { result } = await response.json();
  assert.equal(result.isError, undefined, result.content[0].text);
  const { title: actual, author, publishedAt, markdown } = result.structuredContent;
  assert.equal(actual, title);
  assert.ok(author);
  assert.ok(publishedAt);
  assert.ok(markdown.includes(text));
  const images = markdown.match(/!\[[^\]]*\]\(https?:\/\//g)?.length ?? 0;
  const links = markdown.match(/(?<!!)\[[^\]]*\]\(https?:\/\//g)?.length ?? 0;
  assert.ok(markdown.length >= minLength && images >= minImages && (!hasLinks || links > 0));
  console.log(JSON.stringify({ url, title, author, publishedAt, characters: markdown.length, images, links }));
}
