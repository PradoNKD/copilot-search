import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { renderMarkdown } from "../public/markdown.js";

test("keeps numbered items separated by blank lines in one list", () => {
  assert.equal(
    renderMarkdown("1. Um\n\n2. Dois\n\n3. Três"),
    "<ol><li>Um</li><li>Dois</li><li>Três</li></ol>",
  );
});

test("continues the numbering after a paragraph between items", () => {
  assert.equal(
    renderMarkdown("1. Um\n\nDetalhe\n\n2. Dois"),
    '<ol><li>Um</li></ol><p>Detalhe</p><ol start="2"><li>Dois</li></ol>',
  );
});

test("does not apply emphasis inside inline code or link addresses", () => {
  assert.equal(
    renderMarkdown("**forte** `a*b*c` *leve*"),
    "<p><strong>forte</strong> <code>a*b*c</code> <em>leve</em></p>",
  );
  assert.match(
    renderMarkdown("[doc](https://example.com/a*b*c)"),
    /<a href="https:\/\/example\.com\/a\*b\*c" [^>]+>doc<\/a>/,
  );
});

test("escapes HTML and ignores unsafe links", () => {
  const html = renderMarkdown('<img src=x onerror="alert(1)"> `<b>` [x](javascript:alert(1))');
  assert.doesNotMatch(html, /<img|<b>|<a /);
  assert.match(html, /&lt;img/);
});

test("places the search form in the landing area on first load", async () => {
  const page = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(page, /id="initialSearch">\s*<form[^>]*id="searchForm"/);
});
