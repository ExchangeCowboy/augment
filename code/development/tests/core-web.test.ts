import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Agent } from "../../app/agent.ts";
import { Tools } from "../../app/tools.ts";
import type { Action, Entry, Event, Provider } from "../../app/types.ts";
import { loadConfig, parseConfig, TOOL_NAMES } from "../../app/config.ts";
import { parseSearchResults, webSearch, type SearchFetch } from "../../mods/web/tools/web_search/web-search.ts";
import { DEFAULT_SEARCH_SETTINGS } from "../../app/config.ts";
import { RememberStore } from "../../mods/remember/store.ts";
import { extractPage, webRead } from "../../mods/web/tools/web_read/web-read.ts";
import { DEFAULT_WEB_READ_SETTINGS } from "../../app/config.ts";
import {fixture} from './core-fixture.ts';

test("remember retrieves previous evidence independently of cwd and denies retired public tools",async()=>{
 const f=await fixture();try{const tools=new Tools({skills:f.skills,cwd:tmpdir()});const store=new RememberStore(f.root);await store.save('old',[{role:'assistant',content:'We chose local transcripts.'}]);await tools.execute('load-skill',{name:'remember-use'});const result=await tools.execute('remember',{action:'search',query:'transcripts'});assert.equal(result.ok,true);assert.match(JSON.stringify(result),/local transcripts/);for(const name of ['recall','memory_indexer','search_memories','search_history','update_memory']){assert.ok(!tools.specs().some(v=>v.name===name));assert.equal((await tools.execute(name,{})).ok,false);}}finally{await f.cleanup();}
});

test("page reading settings validate limits and preserve defaults", () => {
  assert.deepEqual(parseConfig({ web_read: {} }).web_read, DEFAULT_WEB_READ_SETTINGS);
  assert.equal(parseConfig({ web_read: { max_characters: 500 } }).web_read?.max_characters, 500);
  for (const web_read of [null, [], { other: true }, { toString: 1 }, { timeout_ms: 60001 }, { max_bytes: 0 }, { max_bytes: 5000001 }, { max_characters: 50001 }, { link_limit: 101 }, { timeout_ms: 0.5 }, { link_limit: "30" }]) assert.throws(() => parseConfig({ web_read }));
});

const articleHtml = `<html><head><title>Fixture guide</title></head><body><nav>MENU NOISE</nav><article><h1>Fixture guide</h1>
${Array.from({ length: 6 }, (_, i) => `<p>Section ${i}. This guide explains the concrete steps for installing and using a useful application, with examples and detailed explanations. <a href="/docs/${i}">Documentation ${i}</a></p>`).join('')}
<pre>first line\n  second line</pre><script>globalThis.augmentPageScriptRan = true</script><aside>AD NOISE</aside><footer>FOOTER NOISE</footer></article></body></html>`;

test("page extraction removes noise, preserves blocks, resolves and bounds content links", () => {
  const page = extractPage(articleHtml, "https://example.com/guide", 2);
  assert.equal(page.extraction, "readability");
  assert.equal(page.title, "Fixture guide");
  assert.match(page.text, /Section 0/);
  assert.match(page.text, /first line\n  second line/);
  assert.doesNotMatch(page.text, /MENU NOISE|AD NOISE|FOOTER NOISE|augmentPageScriptRan/);
  assert.equal(page.links.length, 2);
  assert.equal(page.links[0]?.url, "https://example.com/docs/0");
  assert.equal(page.links_truncated, true);
  const fallback = extractPage('<title>Short page</title><main><p>Hello &amp; welcome.</p><a href="javascript:alert(1)">Bad link</a></main>', "https://example.com/", 30);
  assert.match(fallback.text, /Hello & welcome/);
  assert.equal(fallback.links.length, 0);
});

test("page reading follows bounded redirects, rejects unsafe URLs, and continues bounded text", async () => {
  let calls = 0;
  const request: typeof fetch = async (url, options) => {
    calls++;
    assert.equal(options?.redirect, "manual");
    if (String(url) === "https://example.com/start") return new Response(null, { status: 302, headers: { location: "/final" } });
    return htmlResponse(articleHtml);
  };
  const settings = { ...DEFAULT_WEB_READ_SETTINGS, max_characters: 100 };
  const first = await webRead("https://example.com/start", settings, request);
  assert.equal(first.ok, true);
  const data = first.data as { text: string; url: string; truncated: boolean; next_offset: number };
  assert.equal(data.url, "https://example.com/final");
  assert.equal(data.text.length, 100);
  assert.equal(data.truncated, true);
  const second = await webRead(data.url, settings, request, data.next_offset);
  assert.equal(second.ok, true);
  assert.equal((second.data as { offset: number }).offset, 100);
  assert.equal(calls, 3);
  for (const url of ["file:///secret", "ftp://example.com/", "https://user:password@example.com/", "not a url", "https://example.com/" + "a".repeat(4096)]) assert.equal((await webRead(url, settings, request)).ok, false);
  assert.equal(calls, 3);
  assert.match((await webRead("https://example.com/", settings, async () => new Response(null, { status: 302, headers: { location: "file:///secret" } }))).error!, /HTTP or HTTPS/);
  assert.match((await webRead("https://example.com/", settings, async () => new Response(null, { status: 302, headers: { location: "/loop" } }))).error!, /redirect limit/);
  assert.equal((await webRead(data.url, settings, request, 99999)).ok, false);
});

test("page reading handles plain text, HTTP errors, unsupported content, challenges and byte caps", async () => {
  const plain = await webRead("https://example.com/", undefined, async () => new Response("Useful text", { headers: { "content-type": "text/plain" } }));
  assert.equal(plain.ok, true);
  assert.equal((plain.data as { text: string }).text, "Useful text");
  for (const status of [202, 401, 403, 429, 500]) assert.match((await webRead("https://example.com/", undefined, async () => htmlResponse("blocked", status))).error!, new RegExp(String(status)));
  for (const response of [new Response("pdf", { headers: { "content-type": "application/pdf" } }), htmlResponse('<title>Just a moment...</title><p>Checking your browser</p>'), htmlResponse('<main>Enable JavaScript to continue</main>'), htmlResponse('<script>document.write("Content")</script>'), htmlResponse("")]) assert.equal((await webRead("https://example.com/", undefined, async () => response)).ok, false);
  assert.match((await webRead("https://example.com/", { ...DEFAULT_WEB_READ_SETTINGS, max_bytes: 10 }, async () => htmlResponse(articleHtml))).error!, /byte limit/);
  assert.match((await webRead("https://example.com/", undefined, async () => { throw new Error("Network unavailable"); })).error!, /Network unavailable/);
  const unicode = await webRead("https://example.com/", { ...DEFAULT_WEB_READ_SETTINGS, max_characters: 3 }, async () => new Response("ab😀cd", { headers: { "content-type": "text/plain" } }));
  assert.equal((unicode.data as { text: string }).text, "ab");
});

test("page timeout covers connection and streamed body", async () => {
  const settings = { ...DEFAULT_WEB_READ_SETTINGS, timeout_ms: 10 };
  const waiting: typeof fetch = async (_, options) => new Promise((_, reject) => { options!.signal!.addEventListener("abort", () => reject(new Error("Aborted")), { once: true }); });
  assert.match((await webRead("https://example.com/", settings, waiting)).error!, /timed out/);
  const streaming: typeof fetch = async (_, options) => new Response(new ReadableStream({ start(controller) { options!.signal!.addEventListener("abort", () => controller.error(new Error("Aborted")), { once: true }); } }), { headers: { "content-type": "text/html" } });
  assert.match((await webRead("https://example.com/", settings, streaming)).error!, /timed out/);
});

test("page dispatch returns evidence to the model and enforces arguments and disable switch", async () => {
  const f = await fixture();
  try {
    let calls = 0;
    const request: typeof fetch = async () => { calls++; return htmlResponse(articleHtml); };
    const tools = new Tools({ skills: f.skills, cwd: f.root, webReadFetch: request });
    assert.ok(tools.specs().some(tool => tool.name === "web_read"));
    let decisions = 0;
    const provider: Provider = { async next(input) {
      if (decisions++ === 0) return { kind: "tool", tool: "load-skill", arguments: {name:"web-research"} };
      if (decisions === 2) return { kind: "tool", tool: "web_read", arguments: { url: "https://example.com/" } };
      assert.match(JSON.stringify(input.history), /Section 0/);
      return { kind: "reply", message: "Read the source." };
    } };
    assert.equal(await new Agent({ provider, tools, personality: "Test." }).run("Read"), "Read the source.");
    for (const args of [{ url: "https://example.com/", offset: -1 }, { url: "https://example.com/", offset: "0" }, { url: "https://example.com/", offset: null }, { url: "https://example.com/", extra: true }, { url: "" }]) assert.equal((await tools.execute("web_read", args)).ok, false);
    const disabled = new Tools({ skills: f.skills, cwd: f.root, settings: { web_read: false }, webReadFetch: request });
    assert.ok(!disabled.specs().some(tool => tool.name === "web_read"));
    assert.equal((await disabled.execute("web_read", { url: "https://example.com/" })).ok, false);
    assert.equal(calls, 1);
  } finally { await f.cleanup(); }
});

const searchHtml = `<html><div class="result result--ad"><a class="result__a" href="https://ads.example/">Ad</a></div>
<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2F%3Fa%3D1%26b%3D2&amp;rut=x">Example &amp; <b>docs</b></a><a class="result__snippet">Useful <b>reference</b> &quot;here&quot;.</a></div>
<div class="result"><a class="result__a" href="https://example.com/?a=1&amp;b=2">Duplicate</a></div>
<div class="result"><a class="result__a" href="javascript:alert(1)">Bad URL</a></div>
<div class="result"><a class="result__a" href="https://other.example/">Other result</a><div class="result__snippet">Second source.</div></div></html>`;

const htmlResponse = (html = searchHtml, status = 200) => new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8" } });

test("search settings validate and preserve enabled defaults", () => {
  assert.deepEqual(parseConfig({ search: {} }).search, DEFAULT_SEARCH_SETTINGS);
  assert.deepEqual(parseConfig({ search: { result_limit: 2, timeout_ms: 1000 } }).search, { ...DEFAULT_SEARCH_SETTINGS, result_limit: 2, timeout_ms: 1000 });
  for (const search of [null, [], { provider: "brave" }, { result_limit: 0 }, { result_limit: 11 }, { result_limit: 1.5 }, { timeout_ms: 0 }, { timeout_ms: 60001 }, { timeout_ms: "15000" }, { other: true }, { toString: true }]) {
    assert.throws(() => parseConfig({ search }));
  }
});

test("DDG parsing decodes markup and destination links, excludes ads, and deduplicates", () => {
  assert.deepEqual(parseSearchResults(searchHtml, 5), [
    { title: "Example & docs", url: "https://example.com/?a=1&b=2", snippet: 'Useful reference "here".' },
    { title: "Other result", url: "https://other.example/", snippet: "Second source." },
  ]);
  assert.equal(parseSearchResults(searchHtml, 1).length, 1);
  assert.deepEqual(parseSearchResults('<div class="no-results">No results found.</div>', 5), []);
  assert.throws(() => parseSearchResults('<form id="challenge-form"></form>', 5), /challenge/);
  assert.throws(() => parseSearchResults('<form id="anomaly-form"></form>', 5), /challenge/);
  assert.throws(() => parseSearchResults('<html>Unexpected page</html>', 5), /unrecognized/);
});

test("search dispatch passes evidence back to the model and enforces permissions and arguments", async () => {
  const f = await fixture();
  try {
    let requests = 0;
    const request: SearchFetch = async (url, options) => {
      requests++;
      assert.equal(new URL(String(url)).searchParams.get("q"), "test & query");
      assert.ok(options?.signal);
      return htmlResponse();
    };
    const tools = new Tools({ skills: f.skills, cwd: f.root, searchFetch: request });
    assert.ok(tools.specs().some(tool => tool.name === "web_search"));
    let decisions = 0;
    const provider: Provider = { async next(input) {
      if (decisions++ === 0) return { kind: "tool", tool: "load-skill", arguments: {name:"web-research"} };
      if (decisions === 2) return { kind: "tool", tool: "web_search", arguments: { query: "test & query" } };
      const evidence = JSON.parse(input.history.at(-1)!.content);
      assert.equal(evidence.ok, true);
      assert.equal(evidence.data.results[0].url, "https://example.com/?a=1&b=2");
      return { kind: "reply", message: "Found a source." };
    } };
    assert.equal(await new Agent({ provider, tools, personality: "Test." }).run("Search"), "Found a source.");
    for (const args of [{}, { query: "" }, { query: 1 }, { query: "x", other: true }, { query: "x".repeat(501) }]) {
      assert.equal((await tools.execute("web_search", args)).ok, false);
    }
    const disabled = new Tools({ skills: f.skills, cwd: f.root, settings: { web_search: false }, searchFetch: request });
    assert.ok(!disabled.specs().some(tool => tool.name === "web_search"));
    assert.equal((await disabled.execute("web_search", { query: "test" })).ok, false);
    assert.equal(requests, 1);
  } finally { await f.cleanup(); }
});

test("search distinguishes HTTP failures, challenges, no results, malformed content, and size limits", async () => {
  for (const status of [202, 403, 429, 500]) {
    const result = await webSearch("test", undefined, async () => htmlResponse("blocked", status));
    assert.equal(result.ok, false);
    assert.match(result.error!, new RegExp(String(status)));
  }
  for (const response of [htmlResponse('<div class="anomaly-modal">Challenge</div>'), htmlResponse("bad page"), htmlResponse("x".repeat(1_000_001)), new Response("{}", { headers: { "content-type": "application/json" } })]) {
    assert.equal((await webSearch("test", undefined, async () => response)).ok, false);
  }
  assert.equal((await webSearch("test", undefined, async () => htmlResponse('<div class="no-results">No results.</div>'))).ok, true);
  assert.match((await webSearch("test", undefined, async () => { throw new Error("Network unavailable"); })).error!, /Network unavailable/);
});

test("search timeout covers connection and streamed response body", async () => {
  const settings = { ...DEFAULT_SEARCH_SETTINGS, timeout_ms: 10 };
  const waiting: SearchFetch = async (_, options) => new Promise((_, reject) => {
    options!.signal!.addEventListener("abort", () => reject(new Error("Aborted")), { once: true });
  });
  assert.match((await webSearch("test", settings, waiting)).error!, /timed out/);
  const streaming: SearchFetch = async (_, options) => new Response(new ReadableStream({
    start(controller) { options!.signal!.addEventListener("abort", () => controller.error(new Error("Aborted")), { once: true }); },
  }), { headers: { "content-type": "text/html" } });
  assert.match((await webSearch("test", settings, streaming)).error!, /timed out/);
});
