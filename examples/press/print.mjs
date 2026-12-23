import fs from "node:fs";
import assert from "node:assert/strict";
import { newspaper } from "./press.mjs";
const input = (f) => fs.readFileSync(new URL(f, import.meta.url));
const url = (f, mime) =>
  "data:" + mime + ";base64," + input(f).toString("base64");
const font = (name, format, weights) =>
  "@font-face{font-family:" +
  name +
  ";src:url(" +
  url(name + "." + format, "font/" + format) +
  ') format("' +
  format +
  '");font-weight:' +
  weights +
  ";font-display:swap}";
const styles =
  font("Chomsky", "woff2", 400) + font("Newsreader", "woff", "200 800");
const licenses = ["Chomsky", "Newsreader"]
  .map(
    (name) =>
      name +
      "\n" +
      input(name + ".txt")
        .toString()
        .replace(/\r/g, "")
        .split("\n")
        .map((line) => line.trimEnd())
        .join("\n")
        .replace(/--/g, "—")
        .trim(),
  )
  .join("\n\n");
const art = url("press.svg", "image/svg+xml");
export function printEdition(html, r) {
  const raw = newspaper(html, r);
  const page = raw
    .replace("<style>", "<style>" + styles + "\n")
    .replace('src="press.png"', 'src="' + art + '"')
    .replace("</head>", "<!--\n" + licenses + "\n-->\n</head>");
  assert.ok(page.includes(art) && page.includes(styles));
  assert.equal(page.match(/data-pipeline="/g)?.length, 7);
  assert.equal(page.match(/<details/g)?.length, 1);
  assert.ok(page.includes(r.runId) && page.includes(r.gate.analysisId));
  return page;
}
