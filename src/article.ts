import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import TurndownService from 'turndown';
import { ReadError, wechatHost } from './fetch-page';

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-',
});

function webLink(value: string | null, base: URL): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value, base);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) {
      return url.href;
    }
  } catch {
    // Malformed attributes are ignored.
  }
  return null;
}

function dateValue(value?: string | null): string | null {
  const text = value?.trim();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const date = /^\d{10}(?:\d{3})?$/.test(text)
    ? new Date(Number(text) * (text.length === 10 ? 1000 : 1))
    : new Date(text);
  return Number.isNaN(date.valueOf()) ? null : date.toISOString();
}

function cleanContent(root: Element, base: URL): void {
  for (const element of root.querySelectorAll('script,style,noscript,template,svg,form,#js_pc_qr_code,#js_article_tags')) {
    element.remove();
  }
  // wx2md-worker restores WeChat's lazy image URLs from data-src (MIT).
  for (const image of root.querySelectorAll('img')) {
    const src = webLink(image.getAttribute('data-src'), base) ??
      webLink(image.getAttribute('data-original'), base) ?? webLink(image.getAttribute('src'), base);
    if (src) image.setAttribute('src', src);
    else image.remove();
  }
  for (const anchor of root.querySelectorAll('a')) {
    const href = webLink(anchor.getAttribute('href'), base);
    if (href) anchor.setAttribute('href', href);
    else anchor.removeAttribute('href');
  }
}

export function extractArticle(html: string, url: URL) {
  const wechat = url.hostname === wechatHost;
  // WeChat often includes several MiB of scripts. Its body is already in HTML.
  const wechatTimestamp = wechat
    ? html.match(/\b(?:var\s+|window\.)(?:ct|create_time)\s*=\s*["']?(\d{10}(?:\d{3})?)\b/)?.[1]
    : undefined;
  const { document } = parseHTML(html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ''));
  const meta = (...keys: string[]) => keys.map(key =>
    document.querySelector('meta[property="' + key + '"],meta[name="' + key + '"]')
      ?.getAttribute('content')?.trim()).find(Boolean);
  const content = wechat ? document.querySelector('#js_content') : null;
  const heading = document.querySelector(wechat ? '#activity-name' : 'article h1,main h1,h1')
    ?.textContent?.trim();
  const title = meta('og:title', 'twitter:title') || heading || document.title.trim();
  const author = meta('author', 'og:article:author', 'article:author') ||
    document.querySelector(wechat ? '#js_name' : '[rel="author"],[itemprop="author"]')?.textContent?.trim();
  const time = document.querySelector(wechat ? '#publish_time' : 'article time[datetime],time[itemprop="datePublished"]');
  const publishedAt = dateValue(meta('article:published_time', 'og:article:published_time', 'datePublished') ||
    wechatTimestamp || time?.getAttribute('datetime') || time?.textContent);

  if (wechat && (!content || !title)) {
    throw new ReadError('WECHAT_UNAVAILABLE', '微信未返回有效正文。文章可能遇到访问验证、账号迁移或已下线。');
  }
  const base = webLink(document.querySelector('base[href]')?.getAttribute('href') ?? null, url);
  const contentBase = base ? new URL(base) : url;
  let articleTitle = title;
  let articleAuthor = author;
  let articleDate = publishedAt;
  let root = content;
  if (!root) {
    // Resolve lazy images before Readability prunes the generic document.
    cleanContent(document.body, contentBase);
    const result = new Readability(document, { charThreshold: 0 }).parse();
    if (!result?.content) throw new ReadError('NO_ARTICLE', '网页没有可提取的文章正文。');
    const fragment = parseHTML('<div id="reader-body">' + result.content + '</div>');
    root = fragment.document.querySelector('#reader-body');
    articleTitle ||= result.title ?? '';
    articleAuthor ||= result.byline?.trim();
    articleDate ||= dateValue(result.publishedTime);
  }
  if (!root) throw new ReadError('NO_ARTICLE', '网页没有可提取的文章正文。');
  cleanContent(root, contentBase);
  const markdown = turndown.turndown(root as HTMLElement).trim();
  if (!markdown || (wechat && !root.querySelector('img[src]') &&
      /^(?:环境异常|请完成安全验证|请在微信客户端打开|内容已删除)/.test(markdown))) {
    throw new ReadError(wechat ? 'WECHAT_UNAVAILABLE' : 'NO_ARTICLE', '网页没有可提取的文章正文。');
  }
  return {
    url: url.href,
    title: articleTitle || url.hostname,
    author: articleAuthor || null,
    publishedAt: articleDate,
    markdown,
  };
}
