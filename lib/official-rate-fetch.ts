import { Buffer } from "node:buffer";
import { URL } from "node:url";

export type OfficialRateKind = "commission" | "thirdParty" | "ogl";

export interface OfficialRateSource {
  articleUrl: string;
  kind: OfficialRateKind;
  contentUrl?: string;
}

export interface OfficialRateWorkbook {
  bytes: Uint8Array<ArrayBuffer>;
  fileName: string;
  downloadUrl: string;
  articleUrl: string;
  articleUpdatedAt?: string;
}

const HELP_HOSTS = new Set([
  "global-help.ozonru.cn", "global-help.ozon.com", "global-help.ozon.ru",
  "docs.ozon.ru", "seller.ozon.ru",
]);
const DOWNLOAD_HOSTS = new Set([
  ...HELP_HOSTS, "cdn.ozone.ru", "cdn.ozonru.cn", "st-20.ozonstatic.cn",
]);
const ARTICLE_LIMIT = 4 * 1024 * 1024;
const WORKBOOK_LIMIT = 16 * 1024 * 1024;
const ARTICLE_TIMEOUT_MS = 12_000;
const WORKBOOK_TIMEOUT_MS = 65_000;
const WORKBOOK_SUFFIX = /\.(xlsx|xls|csv)$/i;
const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

function allowedUrl(href: string, hosts: Set<string>, base?: URL) {
  try {
    const url = new URL(href, base);
    if (url.protocol !== "https:" || url.username || url.password || url.port || !hosts.has(url.hostname)) return null;
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

function decodeHtml(s: string) {
  return s.replace(/&(?:amp|quot|apos|#x?[0-9a-f]+);/gi, (match) => {
    if (match === "&amp;") return "&";
    if (match === "&quot;") return '"';
    if (match === "&apos;") return "'";
    const isHex = /^&#x/i.test(match);
    const code = Number.parseInt(match.slice(isHex ? 3 : 2, -1), isHex ? 16 : 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

type Link = { href: string; label: string };

function findLinks(content: string, links: Link[], label = "") {
  const text = decodeHtml(content);
  for (const [, quoted, single, body] of text.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>([\s\S]*?)<\/a>/gi)) {
    links.push({ href: quoted ?? single, label: body.replace(/<[^>]*>/g, " ") || label });
  }
  for (const [, title, rawHref] of text.matchAll(/\[([^\]]{0,240})\]\(<?([^\s)>]+)>?\)/g)) links.push({ href: rawHref, label: title });
  for (const [href] of text.matchAll(/https?:\/\/[^\s"'<>\\]+?\.(?:xlsx|xls|csv)(?:\?[^\s"'<>\\),;]*)?/gi)) {
    links.push({ href, label });
  }
  if (/^(?:https:\/\/|\/)[^\s]+$/i.test(text)) links.push({ href: text, label });
}

function collectLinks(content: string): Link[] {
  const links: Link[] = [];
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    findLinks(content, links);
    return links;
  }
  // 帮助中心把文章正文序列化为 contentJson；这里只读取当前文章的正文。
  if (json && typeof json === "object" && "document" in json) {
    const document = (json as { document?: { contentJson?: unknown } }).document;
    if (typeof document?.contentJson === "string") return collectLinks(document.contentJson);
  }
  const walk = (value: unknown, label: string, depth = 0) => {
    if (depth > 35) return;
    if (typeof value === "string") findLinks(value, links, label);
    else if (Array.isArray(value)) value.forEach((item) => walk(item, label, depth + 1));
    else if (value !== null && typeof value === "object") {
      const node = value as Record<string, unknown>;
      const attributes = node.attrs && typeof node.attrs === "object" ? node.attrs as Record<string, unknown> : {};
      const title = [node.title, node.name, node.label, node.text, node.fileName, node.filename, attributes.title, attributes.text, attributes.label]
        .filter((part): part is string => typeof part === "string" && part.length < 255)
        .join(" ").trim();
      Object.values(node).forEach((item) => walk(item, title || label, depth + 1));
    }
  };
  walk(json, "");
  return links;
}

function safeDecode(value: string) {
  try { return decodeURIComponent(value); } catch { return value; }
}

function candidateRank(url: URL, label: string, kind: OfficialRateKind) {
  const filename = safeDecode(url.pathname).toLowerCase();
  const title = label.toLowerCase();
  if (/(?:previous|historical|deprecated|archive|архив|以前|过往|旧版|历史|模板|template|шаблон)/i.test(title + " " + filename)) return 0;
  // 学习资料、路由和其它国家的表格不参与自动更新。
  if (/(?:routing|路由|инструкц|instruction|example|示例|turkey|türkiye|土耳其|kazakhstan|哈萨克斯坦)/i.test(title + " " + filename)) return 0;
  const ogl = /(?:\bogl\b|\bogl_|_ogl\b|官方物流|自提点)/i;
  const thirdParty = /(?:third[ -_]party|partner[ -_]delivery|rfbs|3pl|partners?|тариф|物流|运费)/i;
  const commission = /(?:commissions?|tarifs?|fee[s_-]|佣金|类目|销售费率|стоимость продажи|вознаграждени)/i;
  const all = filename + " " + title;
  if (kind === "thirdParty") {
    if (/(?:hong[ _-]?kong|香港|china[ _-]?post|中国邮政|drop[ _-]?off|揽收站)/i.test(all)) return 0;
    // 商业运输主表可同时含 rFBS 和 OGL，而各邮政、揽收站是不同附件。
    const commercial = /(?:china[-_ ]scoring|commercial[ _-](?:delivery|shipping)|商业运输方法|商业物流费率)/i;
    return commercial.test(all) && thirdParty.test(all) ? 20 + Number(commercial.test(title)) : 0;
  }
  const match = kind === "ogl" ? ogl : commission;
  if (kind === "commission" && ogl.test(all)) return 0;
  if (kind === "commission" && /(?:^|[^a-z0-9])(?:whd|services?)(?:[^a-z0-9]|$)|仓储|附加服务/i.test(all)) return 0;
  if (!match.test(all)) return 0;
  return Number(match.test(filename)) * 4 + Number(match.test(title)) * 6
    + Number(/(?:china|[ _.-]chn[ _.-]|中国|китай)/i.test(all)) * 2;
}

function mentionedDate(label: string) {
  const ymd = label.match(/(?:^|[^\d])(20\d{2})[-_.\/年](\d{1,2})[-_.\/月](\d{1,2})(?=[^\d]|$)/);
  const dmy = label.match(/(?:^|[^\d])(\d{1,2})[-_.\/](\d{1,2})[-_.\/](20\d{2}|\d{2})(?=[^\d]|$)/);
  const date = ymd ? [Number(ymd[1]), Number(ymd[2]), Number(ymd[3])]
    : dmy ? [Number(dmy[3]) + (dmy[3].length === 2 ? 2000 : 0), Number(dmy[2]), Number(dmy[1])] : null;
  if (!date) return 0;
  const [year, month, day] = date;
  return month >= 1 && month <= 12 && day >= 1 && day <= 31 ? year * 10000 + month * 100 + day : 0;
}

/** 发现当前官方文章实际列出的表格，绝不回退到应用内的旧附件。 */
export function discoverOfficialRateWorkbook(content: string, articleUrl: string, kind: OfficialRateKind): URL {
  const article = allowedUrl(articleUrl, HELP_HOSTS);
  if (!article) throw new Error("官方费率文章地址无效");
  const today = Number(new Date().toISOString().slice(0, 10).replace(/-/g, ""));
  const byUrl = new Map<string, { url: URL; labels: Set<string> }>();
  for (const { href, label } of collectLinks(content)) {
    const url = allowedUrl(href, DOWNLOAD_HOSTS, article);
    if (!url || !WORKBOOK_SUFFIX.test(url.pathname)) continue;
    const existing = byUrl.get(url.href) ?? { url, labels: new Set<string>() };
    if (label.trim()) existing.labels.add(label.trim());
    byUrl.set(url.href, existing);
  }
  const sorted = [...byUrl.values()].flatMap(({ url, labels }) => {
    // 结构化链接的文字优于重复扫描得到的裸链接，避免历史或未来费率重新进入候选。
    const options = [...(labels.size ? labels : [""])].map((label) => ({
      url, rank: candidateRank(url, label, kind),
      release: mentionedDate(label) || mentionedDate(safeDecode(url.pathname)),
    })).filter((candidate) => candidate.rank > 0 && candidate.release <= today);
    return options.sort((a, b) => b.release - a.release || b.rank - a.rank).slice(0, 1);
  }).sort((a, b) => b.release - a.release || b.rank - a.rank);
  if (!sorted.length) throw new Error("官方文章尚未识别到可下载的费率表");
  if (sorted.length > 1 && sorted[0].release === sorted[1].release && sorted[0].rank === sorted[1].rank) {
    throw new Error("官方文章包含多个同类费率表，无法确认应采用哪一个");
  }
  return sorted[0].url;
}

interface RequestState {
  cookies: Map<string, string>;
  request: typeof fetch;
  signal: AbortSignal;
}

async function fetchAllowed(url: URL, hosts: Set<string>, state: RequestState, accept: string) {
  for (let redirects = 0; redirects <= 5; redirects++) {
    const cookie = state.cookies.get(url.hostname);
    const response = await state.request(url, {
      redirect: "manual",
      cache: "no-store",
      signal: state.signal,
      headers: { accept, ...(cookie ? { cookie } : {}) },
    });
    // 公共帮助页面正常重定向时会发放访客 cookie，严格限同一帮助站点。
    if (HELP_HOSTS.has(url.hostname)) {
      for (const item of response.headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""]) {
        const visitor = /^(__Secure-ETC=[\w.-]+);/i.exec(item)?.[1];
        if (visitor) state.cookies.set(url.hostname, visitor);
      }
    }
    if (!REDIRECT_CODES.has(response.status)) {
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`官方站点返回 HTTP ${response.status}`);
      }
      return { url, response };
    }
    const location = response.headers.get("location");
    const next = location ? allowedUrl(location, hosts, url) : null;
    await response.body?.cancel();
    if (!next) throw new Error("官方站点跳转到未授权地址");
    url = next;
  }
  throw new Error("官方站点重定向次数超限");
}

async function readLimited(response: Response, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new Error("官方文件体积超限");
  }
  if (!response.body) throw new Error("官方站点未返回文件内容");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error("官方文件体积超限");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (!size) throw new Error("官方站点返回了空文件");
  const data = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
  return data;
}

export function isOfficialWorkbookBytes(fileName: string, bytes: Uint8Array) {
  const ext = WORKBOOK_SUFFIX.exec(fileName)?.[1].toLowerCase();
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (ext === "xlsx") {
    return data.subarray(0, 4).toString("hex") === "504b0304"
      && data.includes("[Content_Types].xml") && data.includes("xl/workbook.xml");
  }
  if (ext === "xls") return data.subarray(0, 8).toString("hex") === "d0cf11e0a1b11ae1";
  if (ext === "csv") {
    const head = data.subarray(0, 4096).toString("utf8").trimStart();
    return !/^(?:<|\{|\[)/.test(head) && !/[\0\uFFFD]/.test(head) && /[,;\t]/.test(head.split(/\r?\n/)[0]) && /\r?\n/.test(head);
  }
  return false;
}

export async function fetchOfficialRateWorkbook(source: OfficialRateSource, request = fetch): Promise<OfficialRateWorkbook> {
  const article = allowedUrl(source.articleUrl, HELP_HOSTS);
  const content = article ? allowedUrl(source.contentUrl ?? article.href, HELP_HOSTS, article) : null;
  if (!article || !content) throw new Error("官方费率来源地址无效");
  const state = { cookies: new Map<string, string>(), request, signal: AbortSignal.timeout(ARTICLE_TIMEOUT_MS) };
  const document = await fetchAllowed(content, HELP_HOSTS, state, "application/json,text/html");
  const body = Buffer.from(await readLimited(document.response, ARTICLE_LIMIT)).toString("utf8");
  let metadata: { updated?: unknown; url?: unknown } | undefined;
  try {
    metadata = JSON.parse(body)?.document;
  } catch { /* 直接使用 HTML 的帮助页没有结构化更新时间。 */ }
  const normalizePath = (path: string) => path.replace(/^\/(?:zh|en|ru)\//, "/").replace(/\/+$/, "");
  if (typeof metadata?.url === "string") {
    const reported = allowedUrl(metadata.url, HELP_HOSTS, article);
    if (!reported || normalizePath(reported.pathname) !== normalizePath(article.pathname)) {
      throw new Error("官方站点返回了另一篇文章，费率未更新");
    }
  }
  const articleUpdatedAt = typeof metadata?.updated === "string" && /^20\d{2}-\d{2}-\d{2}/.test(metadata.updated)
    ? metadata.updated.slice(0, 10) : undefined;
  const workbook = discoverOfficialRateWorkbook(body, article.href, source.kind);
  // 下载独立计时；中国佣金工作簿超过 1 MB，弱网络下正文和表格不能共用短超时。
  const downloadState = { ...state, signal: AbortSignal.timeout(WORKBOOK_TIMEOUT_MS) };
  const downloaded = await fetchAllowed(workbook, DOWNLOAD_HOSTS, downloadState, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/octet-stream,text/csv");
  const fileName = safeDecode(workbook.pathname.split("/").pop() || "").replace(/[/\\\r\n\u0000-\u001F]/g, "_");
  const type = downloaded.response.headers.get("content-type") ?? "";
  if (/text\/html|application\/json/i.test(type)) {
    await downloaded.response.body?.cancel();
    throw new Error("官方下载返回网页或错误消息，费率未更新");
  }
  const bytes = await readLimited(downloaded.response, WORKBOOK_LIMIT);
  if (!isOfficialWorkbookBytes(fileName, bytes)) throw new Error("官方下载内容不是有效的费率表文件");
  return { bytes, fileName, downloadUrl: downloaded.url.href, articleUrl: article.href, articleUpdatedAt };
}
