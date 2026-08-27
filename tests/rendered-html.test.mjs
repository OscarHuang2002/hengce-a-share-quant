import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the A-share research workspace", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /衡策/);
  assert.match(html, /A 股量化研究与风险过滤系统/);
  assert.match(html, /市场状态模型/);
  assert.match(html, /T\+1 观察池/);
  assert.match(html, /V2\.1 研究工作台版/);
  assert.match(html, /免费接口/);
  assert.match(html, /生成今日报告/);
  assert.doesNotMatch(html, /codex-preview|react-loading-skeleton/i);

  const source = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.match(source, /excludeFromWatchlist/);
  assert.match(source, /保存修改/);
  assert.match(source, /按当前参数运行/);
  assert.match(source, /综合评分下限/);
  assert.match(source, /导出 Markdown/);
});
