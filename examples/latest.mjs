// Rebuild the published December 23 issue from the original machine report.
// The editorial layout and subsequent human-facing insert are versioned separately.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { edition } from "./press/edition.mjs";
import { printEdition } from "./press/print.mjs";

const archive = new URL("../evidence/night-1d40d65/", import.meta.url);
const output = new URL("../runs/latest/", import.meta.url);
const read = (file) => readFileSync(new URL(file, archive));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const insert = (part) =>
  readFileSync(
    new URL("./press/supplement-" + part + ".html", import.meta.url),
    "utf8",
  ).trimEnd();

function validate(original, recheck) {
  assert.equal(
    digest(recheck),
    "3b801359a8f6d4c954c767df85d01a3fc4e25169c17d82b923b661010040a3c9",
  );
  const review = JSON.parse(recheck);
  for (const [file, expected] of Object.entries(review.evidence)) {
    const name = file === "morning.html" ? "original.html" : file;
    assert.equal(digest(read(name)), expected, name);
  }
  assert.equal(review.reviewRecord.runId, original.runId);
  assert.equal(review.reviewRecord.sourceSha256, digest(read("report.json")));
  assert.equal(original.verdict, "blocked");
  assert.equal(review.retrospectiveDecision.verdict, "needs_review");
  assert.deepEqual(
    review.reviewerResponses.map((r) => r.answer),
    ["CONTINUE", "CONTINUE", "INSPECT_POLICY"],
  );
}

function addInsert(page) {
  return page
    .replace(
      "<footer>live Omega",
      "<footer>Original overnight record · live Omega",
    )
    .replace("</head>", insert("style") + "</head>")
    .replace("<main>", '<main id="top">')
    .replace(
      'before release.</p>\n<div class="lead-grid">',
      'before release. <a class="updateLink" href="#supplement">Read the supplement ↓</a></p>\n<div class="lead-grid">',
    )
    .replace(
      '<section class="sheet sources">',
      insert("body") + '\n<section class="sheet sources">',
    );
}

const report = JSON.parse(read("report.json"));
validate(report, read("recheck.json"));
const html = edition(read("original.html").toString(), report);
const page = printEdition(html, report).replace(
  "</nav>",
  '<a href="original.html">Original morning report</a><a href="original.csv" download>Sample CSV</a><a href="proposed-policy.json">Proposed types</a><a href="../post/9f4edb5/">Previous edition</a></nav>',
);
const published = addInsert(page);
assert.equal(
  digest(published),
  "abcb79395a72f5606665fc79231af9217309e986a6f8bcc125306211d302740e",
);
mkdirSync(output, { recursive: true });
for (const name of [
  "original.html",
  "original.csv",
  "run.json",
  "report.json",
  "events.jsonl.gz",
  "proposed-policy.json",
  "recheck.json",
]) {
  writeFileSync(new URL(name, output), read(name));
}
// Only externalize the PDF and archive navigation in the local copy.
const local = published
  .replaceAll(
    'href="morning.pdf"',
    'href="https://xuefeng-zhu.github.io/RoundTrip/1d40d65/morning.pdf"',
  )
  .replace(
    'href="../post/9f4edb5/"',
    'href="https://xuefeng-zhu.github.io/RoundTrip/post/9f4edb5/"',
  );
writeFileSync(new URL("index.html", output), local);
console.log(
  "Verified published issue and supplement. Open runs/latest/index.html",
);
