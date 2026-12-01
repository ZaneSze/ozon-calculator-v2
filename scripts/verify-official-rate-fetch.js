const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

// 给网络模块提供 Node 的 Fetch 全局对象，使用注入的响应验证公开获取链路。
const sourcePath = path.join(__dirname, "..", "lib", "official-rate-fetch.ts");
const compiled = ts.transpile(fs.readFileSync(sourcePath, "utf8"), {
  module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2020,
});
const moduleMock = { exports: {} };
vm.runInNewContext(compiled, {
  require, module: moduleMock, exports: moduleMock.exports,
  AbortSignal, URL, fetch,
}, { filename: sourcePath });
const { discoverOfficialRateWorkbook, fetchOfficialRateWorkbook, isOfficialWorkbookBytes } = moduleMock.exports;
const base = "https://global-help.ozonru.cn/zh/commissions/ozon-fees/ogl-rates";
const cdn = "https://cdn.ozone.ru/s3/ozon-disk-api/Partner_Delivery/";
const ogl = cdn + "OGL_ENG_CN_24_08_26_added_Pick-up_1786697358.xlsx";
const commission = cdn + "Tarifs_CN_01_12_2025_1761720496.xlsx";
const commercial = cdn + "China_scoring_OGL_ENG_CN_24_08_2026_1786692022.xlsx";
const link = (text, href) => ({ type: "text", text, marks: [{ type: "link", attrs: { href } }] });
const documentBody = (...content) => JSON.stringify({
  document: {
    updated: "2026-11-24 14:24:42",
    contentJson: JSON.stringify({ type: "doc", content }),
  },
});

async function verify() {
  const article = documentBody(
    link("OGL 费率", ogl),
    link("历史 OGL 费率", cdn + "OGL_old_2026-11-20.xlsx"),
    link("OGL 费率自 2099-01-01 起", cdn + "OGL_2099-01-01.xlsx"),
    link("OGL 费率", "https://not-ozon.example/OGL_2026-11-20.xlsx"),
  );
  assert.equal(discoverOfficialRateWorkbook(article, base, "ogl").href, ogl);
  assert.equal(discoverOfficialRateWorkbook(documentBody(
    link("销售费率", commission),
    link("WHD 销售费率", cdn + "Tarifs_WHD_CN_01_12_2025.xlsx"),
    link("下载类目表", cdn + "China_WHD_06_05_2026_1777031658.xlsx"),
    link("其他服务", cdn + "Services_2026-11-26.xlsx"),
  ), base, "commission").href, commission);
  assert.equal(discoverOfficialRateWorkbook(documentBody(
    link("2026年8月24日起的商业运输方法及OGL服务的条款及关税 (XLSX)", commercial),
    link("费率与时效（2026年11月26日XLSX版）", cdn + "China_Post_26_11_2026_1795681969.xlsx"),
    link("合作伙伴费率", cdn + "Drop_off_China_26_11_2026.xlsx"),
  ), base, "thirdParty").href, commercial);
  assert.throws(() => discoverOfficialRateWorkbook(documentBody(
    link("OGL 费率", cdn + "OGL_China1.xlsx"), link("OGL 费率", cdn + "OGL_China2.xlsx"),
  ), base, "ogl"), /多个同类费率表/);
  assert.throws(() => discoverOfficialRateWorkbook(
    "<a href='" + ogl + "'>历史 OGL 费率</a>", base, "ogl"
  ), /尚未识别/);

  const original = fs.readFileSync(path.join(__dirname, "..", "public", "data", "OGL_2026-08-24.xlsx"));
  assert.equal(isOfficialWorkbookBytes("ogl.xlsx", original), true);
  assert.equal(isOfficialWorkbookBytes("malformed.xlsx", Buffer.from("<html>访问失败</html>")), false);
  assert.equal(isOfficialWorkbookBytes("logistics.csv", Buffer.from("价格,限制\n5,<=60\n")), true);
  assert.equal(isOfficialWorkbookBytes("malformed.csv", Buffer.from("<html>\n失败,登录\n</html>")), false);

  const source = { articleUrl: base, kind: "ogl" };
  let count = 0;
  const workbook = await fetchOfficialRateWorkbook(source, async (url, options) => {
    assert.equal(options.redirect, "manual");
    assert.equal(options.cache, "no-store");
    count++;
    if (count === 1) {
      assert.equal(url.href, base);
      return new Response("", { status: 307, headers: { location: "?__rr=1", "set-cookie": "__Secure-ETC=guest; Path=/" } });
    }
    if (count === 2) {
      assert.equal(options.headers.cookie, "__Secure-ETC=guest");
      return new Response(article, { headers: { "content-type": "application/json" } });
    }
    assert.equal(url.href, ogl);
    assert.equal(options.headers.cookie, undefined);
    return new Response(original, { headers: { "content-type": "application/octet-stream" } });
  });
  assert.equal(count, 3);
  assert.equal(workbook.articleUpdatedAt, "2026-11-24");
  assert.equal(workbook.downloadUrl, ogl);
  assert.equal(workbook.bytes.byteLength, original.byteLength);

  await assert.rejects(fetchOfficialRateWorkbook(source, async () => new Response("", {
    status: 302, headers: { location: "https://global-help.ozonru.cn.example.com/x.xlsx" },
  })), /未授权地址/);
  await assert.rejects(fetchOfficialRateWorkbook(source, async (url) => url.href === base
    ? new Response(article)
    : new Response("<html>登录</html>", { headers: { "content-type": "application/octet-stream" } })), /有效的费率表/);
  await assert.rejects(fetchOfficialRateWorkbook(source, async () => new Response("", {
    headers: { "content-length": "17000000" },
  })), /体积超限/);
  console.log("费率获取验证通过：官方文章筛选、未来及历史排除、三类附件识别、重定向、文件签名和大小保护。");
}

verify().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
