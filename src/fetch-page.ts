import ipaddr from 'ipaddr.js';

export const wechatHost = 'mp.weixin.qq.com';
const maxHtmlBytes = 10 * 1024 * 1024;
const redirects = new Set([301, 302, 303, 307, 308]);

export class ReadError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export function publicUrl(input: string, base?: URL): URL {
  let url: URL;
  try {
    url = new URL(input, base);
  } catch {
    throw new ReadError('INVALID_URL', '请输入有效的公开 HTTP(S) 网页链接。');
  }
  const host = url.hostname;
  const labels = host.split('.');
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
      url.port || labels.length < 2 || labels.some(label => !/^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(label)) ||
      ipaddr.isValid(host) || /\.(localhost|local|internal|test|invalid|onion|arpa)$/i.test(host)) {
    throw new ReadError('INVALID_URL', '仅接受使用默认端口的公开 HTTP(S) 域名链接。');
  }
  url.hash = '';
  return url;
}

async function checkPublicDns(hostname: string, signal: AbortSignal): Promise<void> {
  // Check both record families before each new hostname is fetched.
  const records = (await Promise.all(['A', 'AAAA'].map(async type => {
    const query = new URL('https://cloudflare-dns.com/dns-query');
    query.search = new URLSearchParams({ name: hostname, type }).toString();
    const response = await fetch(query, {
      headers: { accept: 'application/dns-json' }, redirect: 'error', signal,
    });
    if (!response.ok) throw new ReadError('DNS_ERROR', '域名解析服务暂时不可用。');
    const { Status, Answer } = await response.json() as {
      Status: number;
      Answer?: { type: number; data: string }[];
    };
    if (Status !== 0 && Status !== 3) throw new ReadError('DNS_ERROR', '无法解析网页域名。');
    return (Answer ?? []).filter(record => record.type === 1 || record.type === 28);
  }))).flat();
  if (records.length === 0 || records.some(({ data }) =>
    !ipaddr.isValid(data) || ipaddr.process(data).range() !== 'unicast')) {
    throw new ReadError('DNS_ERROR', '网页域名必须解析到公开 IP 地址。');
  }
}

// Browser request headers follow loadchange/wx2md-worker (MIT).
const browserHeaders = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
};

export async function fetchPage(input: string): Promise<{ url: URL; html: string }> {
  let url = publicUrl(input);
  const wechat = url.hostname === wechatHost;
  if (wechat) {
    url.protocol = 'https:';
    if (!/^\/s(?:\/[\w-]+)?\/?$/.test(url.pathname)) {
      throw new ReadError('INVALID_URL', '请输入以 https://mp.weixin.qq.com/s 开头的公众号文章链接。');
    }
    // Keep only the parameters that identify the article.
    const identifiers = new URLSearchParams();
    if (/^\/s\/?$/.test(url.pathname)) {
      for (const key of ['__biz', 'mid', 'idx', 'sn']) {
        const value = url.searchParams.get(key);
        if (value) identifiers.set(key, value);
      }
    }
    url.search = identifiers.toString();
  }

  const signal = AbortSignal.timeout(18_000);
  const checkedHosts = new Set([wechatHost]);
  for (let hop = 0; hop <= 4; hop++) {
    if (!checkedHosts.has(url.hostname)) {
      await checkPublicDns(url.hostname, signal);
      checkedHosts.add(url.hostname);
    }
    const headers = new Headers(browserHeaders);
    if (url.hostname === wechatHost) headers.set('Referer', 'https://mp.weixin.qq.com/');
    const response = await fetch(url, { headers, redirect: 'manual', signal });
    if (redirects.has(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) break;
      url = publicUrl(location, url);
      if (wechat && (url.hostname !== wechatHost || !/^\/s(?:\/|$)/.test(url.pathname))) {
        throw new ReadError('WECHAT_UNAVAILABLE', '微信将链接重定向到验证页或非文章页面。');
      }
      continue;
    }
    if (!response.ok || !response.body ||
        !/^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
      await response.body?.cancel();
      throw new ReadError('UPSTREAM_RESPONSE', `上游未返回可读取的 HTML（HTTP ${response.status}）。`);
    }
    const reader = response.body.getReader();
    const contentType = response.headers.get('content-type') ?? '';
    const encoding = contentType.match(/charset=["']?([\w-]+)/i)?.[1] ?? 'utf-8';
    let decoder: TextDecoder;
    try {
      decoder = new TextDecoder(encoding);
    } catch {
      decoder = new TextDecoder();
    }
    let html = '';
    let bytes = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxHtmlBytes) {
        await reader.cancel();
        throw new ReadError('PAGE_TOO_LARGE', '网页超过 10 MiB 读取上限。');
      }
      html += decoder.decode(value, { stream: true });
    }
    return { url, html: html + decoder.decode() };
  }
  throw new ReadError('UPSTREAM_REDIRECT', '网页重定向过多或缺少目标地址。');
}
