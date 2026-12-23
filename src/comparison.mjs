// Compact offline single-file comparison report for RoundTrip pipeline adapters.
// renderComparison(report, events) -> standalone HTML string (inline CSS/JS, no remote assets).

import { runtimeLabel } from "./review.mjs";

const ESC = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
const arr = (v) => (Array.isArray(v) ? v : []);

function jsonText(v) {
  try {
    return (
      JSON.stringify(v, (k, x) => (typeof x === "bigint" ? x.toString() : x)) ??
      String(v)
    );
  } catch {
    return String(v);
  }
}

// Keep source strings exact (including 18-digit IDs), and never confuse null
// with an empty string. Values are rendered as text, never coerced to numbers.
function valText(v) {
  if (v === null) return "null";
  if (v === undefined) return "undefined";
  if (v === "") return '"" (empty string)';
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "bigint" || typeof v === "boolean")
    return String(v);
  if (v instanceof Date) return v.toISOString();
  return jsonText(v);
}

function plain(v) {
  if (v == null) return "—";
  if (v === "") return "(empty string)";
  if (typeof v === "string") return v;
  if (typeof v === "object") return jsonText(v);
  return String(v);
}

const num = (v) =>
  (typeof v === "number" && Number.isFinite(v)) || typeof v === "bigint"
    ? String(v)
    : "—";

function tone(v) {
  const s = String(v ?? "").toLowerCase();
  if (["ok", "pass", "clean", "continue"].includes(s)) return "good";
  if (
    [
      "blocked",
      "error",
      "unverified",
      "fail",
      "failed",
      "unconfirmed",
      "investigate",
    ].includes(s)
  )
    return "bad";
  return "neutral";
}

function valHtml(v) {
  const cls =
    v === null || v === undefined
      ? "null"
      : v === ""
        ? "empty"
        : typeof v === "string"
          ? "text"
          : "scalar";
  const kind =
    v === null || v === undefined
      ? "null"
      : v === ""
        ? "empty-string"
        : typeof v;
  return `<code class="val ${cls}" data-kind="${esc(kind)}">${esc(valText(v))}</code>`;
}

const CSS = `
:root{--forest:#143d2b;--forest-2:#1e5a40;--ink:#1c2b23;--muted:#5b6b62;--line:#d7e2db;--mint:#e6f4ec;--mint-2:#c9e8d7;--coral:#df7358;--coral-soft:#fceee9;--paper:#f8fbf9;--white:#fff;}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--white);color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;}
.page{max-width:1060px;margin:0 auto;padding:24px 20px 36px;}
.top{border-bottom:1px solid var(--line);padding-bottom:18px;}
.brandbar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;}
.brand{display:flex;align-items:center;gap:9px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--forest);font-size:.86rem;}
.mark{width:14px;height:14px;display:inline-block;border:2px solid var(--forest);background:linear-gradient(135deg,var(--mint) 50%,var(--coral) 50%);}
.btn{appearance:none;border:1px solid var(--forest);background:var(--forest);color:#fff;border-radius:7px;padding:8px 12px;font-weight:600;font-size:.82rem;line-height:1;font-family:inherit;cursor:pointer;}
.btn:hover{background:var(--forest-2)}
.btn:focus-visible,.pipe:focus-visible,.tab:focus-visible{outline:2px solid var(--coral);outline-offset:2px;}
.statusrow{display:flex;flex-wrap:wrap;gap:7px;margin:14px 0 4px;}
.pill{display:inline-flex;align-items:center;border:1px solid var(--line);border-radius:999px;padding:4px 10px;font-size:.76rem;font-weight:600;letter-spacing:.02em;background:var(--paper);color:var(--muted);}
.pill.good{background:var(--mint);border-color:var(--mint-2);color:var(--forest);}
.pill.bad{background:var(--coral-soft);border-color:#f0c3b5;color:#8b3422;}
h1{font-family:Georgia,"Times New Roman",serif;font-weight:600;font-size:clamp(2.05rem,5vw,3.35rem);line-height:1.04;letter-spacing:-.025em;color:var(--forest);margin:12px 0 8px;}
.lede{max-width:680px;color:var(--muted);margin:0 0 8px;font-size:.98rem;}
.runline{margin:0;font-size:.82rem;color:var(--muted);}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;}
.runline code{color:var(--forest);background:var(--mint);padding:1px 5px;border-radius:4px;}
main{padding-top:4px;}
.pipes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:18px 0 14px;align-items:stretch;}
.pipe{appearance:none;display:flex;flex-direction:column;gap:4px;width:100%;text-align:left;background:#fff;border:1px solid var(--line);border-radius:10px;padding:13px 14px;font:inherit;color:inherit;cursor:pointer;transition:border-color .15s,background .15s;}
.pipe:hover{border-color:var(--forest-2);}
.pipe.on{background:var(--mint);border-color:var(--forest);box-shadow:inset 0 0 0 1px var(--forest);}
.pipe-label{font-family:Georgia,"Times New Roman",serif;font-size:1.08rem;font-weight:600;color:var(--forest);line-height:1.2;}
.pipe-id{font-size:.7rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin-bottom:4px;}
.stat{display:flex;justify-content:space-between;align-items:baseline;gap:8px;border-top:1px solid var(--line);padding-top:6px;margin-top:4px;font-size:.82rem;}
.stat .k{color:var(--muted);}
.stat .v{font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap;}
.stat .before{color:#a13b1f}.pipe:only-child{grid-column:1/-1}.stat{font-size:.9rem}
.stat .after{color:var(--forest);}
.card{background:#fff;border:1px solid var(--line);border-radius:11px;padding:15px 17px;margin:14px 0;}
.card h2{font-family:Georgia,"Times New Roman",serif;font-size:1.15rem;font-weight:600;color:var(--forest);margin:0 0 8px;}
.example{border-left:4px solid var(--coral);}
.example-head h2{margin-bottom:3px;}
.sub{color:var(--muted);font-size:.83rem;margin:0 0 12px;}
.ex-list{display:grid;gap:10px;}
.ex{border:1px solid var(--line);border-radius:9px;padding:11px 12px;background:var(--paper);}
.ex-head{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:9px;font-size:.76rem;color:var(--muted);}
.field{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-weight:700;color:var(--forest);background:var(--mint);border:1px solid var(--mint-2);border-radius:4px;padding:2px 6px;}
.code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;}
.ex-cols{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;}
.ex-cols.two{grid-template-columns:repeat(2,minmax(0,1fr));}
.ex-cell{min-width:0;border-top:1px solid var(--line);padding-top:7px;}
.lbl{display:block;font-size:.68rem;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:var(--muted);margin-bottom:5px;}
.val{display:block;margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.84rem;line-height:1.4;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;background:#fff;border:1px solid var(--line);border-radius:6px;padding:7px 8px;color:var(--ink);}
.val.null{background:var(--coral-soft);border-color:#f0c3b5;color:#8b3422;font-weight:700;}
.val.empty{background:var(--mint);border-color:var(--mint-2);color:var(--forest);font-weight:700;}
.repaired .val{border-color:var(--mint-2);background:var(--mint);}
.note{font-size:.79rem;color:var(--muted);margin:10px 0 0;}
.tabbar{display:flex;flex-wrap:wrap;gap:6px;align-items:flex-end;border-bottom:1px solid var(--line);margin-bottom:12px;}
.tab{appearance:none;border:1px solid var(--line);border-bottom:0;border-radius:8px 8px 0 0;background:var(--paper);color:var(--muted);padding:9px 13px;font-weight:600;font-size:.86rem;line-height:1;font-family:inherit;cursor:pointer;display:inline-flex;align-items:center;gap:6px;}
.tab:hover{color:var(--forest);}
.tab.on{background:var(--forest);border-color:var(--forest);color:#fff;}
.tab .count{display:inline-block;min-width:1.35em;text-align:center;border-radius:999px;padding:2px 6px;background:var(--mint);color:var(--forest);font-size:.72rem;font-weight:700;font-variant-numeric:tabular-nums;}
.tab.on .count{background:var(--coral);color:#fff;}
.panel[hidden]{display:none;}
.tablewrap{max-height:330px;overflow:auto;border:1px solid var(--line);border-radius:8px;background:#fff;}
.tablewrap.short{max-height:220px;}
table{width:100%;border-collapse:collapse;font-size:.82rem;}
th{position:sticky;top:0;z-index:1;background:var(--mint);color:var(--forest);text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);font-size:.7rem;letter-spacing:.07em;text-transform:uppercase;white-space:nowrap;}
td{padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top;}
tbody tr:last-child td{border-bottom:0;}
td.num{font-variant-numeric:tabular-nums;white-space:nowrap;}
td.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.8rem;overflow-wrap:anywhere;}
.findings td .val{display:inline;border:0;border-radius:0;padding:0;background:transparent;min-height:0;font-size:.8rem;}
.findings td .val.null{color:#8b3422;font-weight:700;}
.findings td .val.empty{color:var(--forest);font-weight:700;}
.empty{color:var(--muted);margin:4px 0;}
.empty-row td{text-align:center;color:var(--muted);padding:18px 10px;}
.grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin:14px 0;}
.grid2 .card{margin:0;}
.metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;}
.metric{border:1px solid var(--line);border-radius:8px;padding:8px 10px;background:var(--paper);}
.metric .k{display:block;font-size:.69rem;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);}
.metric .v{display:block;font-size:1rem;font-weight:700;color:var(--forest);font-variant-numeric:tabular-nums;}
.notes{margin:0;padding-left:18px;}
.notes li{margin:0 0 6px;}
table.kv td{padding:6px 10px;}
table.kv td:first-child{width:30%;color:var(--forest);font-weight:700;}
.foot{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;border-top:1px solid var(--line);margin-top:20px;padding-top:12px;font-size:.76rem;color:var(--muted);}
.foot code{color:var(--forest);}
summary,.card,.foot{overflow-wrap:anywhere;min-width:0;}
.morning .tablewrap.short{max-height:390px;}
.morning{border-left:4px solid var(--forest);}
.morning .lead{max-width:680px;margin:0 0 10px;}
.morning .action{margin:0 0 10px;font-size:.92rem;}
.morning details{margin:10px 0 0;}
.morning details>summary{cursor:pointer;font-weight:600;color:var(--forest);font-size:.9rem;}
.hourly-note{font-size:.79rem;color:var(--muted);margin:8px 0 0;}
tr.totals td{background:var(--paper);font-weight:700;}
@media (max-width:700px){.page{padding:18px 14px 28px}.pipes{grid-template-columns:1fr;gap:7px}.pipe{display:grid;grid-template-columns:1fr auto;align-items:center;column-gap:16px;row-gap:5px;padding:10px 12px}.pipe .stat{gap:10px;font-size:.8rem;padding:0;margin:0;border:0}.pipe-label{font-size:.97rem}.pipe .pipe-id{font-size:.62rem;letter-spacing:.03em;margin:0}.tabbar .tab{padding:8px 6px;font-size:.76rem}.ex .val{font-size:.88rem}.ex-cols,.ex-cols.two,.grid2{grid-template-columns:1fr}.statusrow{gap:5px}}
@media print{.btn{display:none}.tablewrap{max-height:none;overflow:visible}}
`;

const CLIENT = `
(() => {
  const dataEl = document.getElementById("report-data");
  let report = {};
  if (dataEl) {
    try { report = JSON.parse(dataEl.textContent || "{}"); } catch (e) { report = {}; }
  }
  const arr = (v) => (Array.isArray(v) ? v : []);
  const pipes = arr(report && report.pipelines);
  const valText = (v) => {
    if (v === null) return "null";
    if (v === undefined) return "undefined";
    if (v === "") return '"" (empty string)';
    if (typeof v === "string") return v;
    if (typeof v === "number" || typeof v === "bigint" || typeof v === "boolean") return String(v);
    if (v instanceof Date) return v.toISOString();
    try { return JSON.stringify(v, (k, x) => (typeof x === "bigint" ? x.toString() : x)) || String(v); } catch (e) { return String(v); }
  };
  const plainText = (v) => {
    if (v == null) return "—";
    if (v === "") return "(empty string)";
    if (typeof v === "string") return v;
    if (typeof v === "object") {
      try { return JSON.stringify(v, (k, x) => (typeof x === "bigint" ? x.toString() : x)) || String(v); } catch (e) { return String(v); }
    }
    return String(v);
  };
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const valNode = (v) => {
    const k = v === null || v === undefined ? "null" : v === "" ? "empty" : typeof v === "string" ? "text" : "scalar";
    const kind = v === null || v === undefined ? "null" : v === "" ? "empty-string" : typeof v;
    const c = el("code", "val " + k, valText(v));
    c.dataset.kind = kind;
    return c;
  };
  const firstFinding = (p, field) => {
    const before = arr(p && p.before && p.before.findings);
    const after = arr(p && p.after && p.after.findings);
    return before.find((f) => f && f.field === field) || after.find((f) => f && f.field === field) || null;
  };
  const examplesFor = (p) => {
    const id = String((p && p.id) || "").toLowerCase();
    if (id === "pandas") {
      const out = [];
      const zip = firstFinding(p, "zip");
      const note = firstFinding(p, "note");
      if (zip) out.push(["zip", zip]);
      if (note) out.push(["note", note]);
      if (out.length) return out;
    }
    if ((id === "exceljs" || id === "json") && firstFinding(p, "order_id")) {
      const f = firstFinding(p, "order_id");
      return f ? [["order_id", f]] : [];
    }
    const f = firstFinding(p, "order_id") || arr(p && p.before && p.before.findings)[0] || arr(p && p.after && p.after.findings)[0] || null;
    return f ? [[String(f.field || "field"), f]] : [];
  };
  const renderExample = (p) => {
    const host = document.getElementById("ex-list");
    const title = document.getElementById("ex-title");
    const note = document.getElementById("ex-note");
    if (title) title.textContent = String((p && (p.label || p.id)) || "Pipeline");
    const after = arr(p && p.after && p.after.findings);
    const clean = after.length === 0;
    const examples = examplesFor(p);
    if (host) {
      host.textContent = "";
      if (!examples.length) {
        host.append(el("p", "empty", "No matching discrepancy recorded for this pipeline."));
      } else {
        examples.forEach(([field, f]) => {
          const card = el("article", "ex");
          const head = el("div", "ex-head");
          head.append(el("span", "field", String(field)));
          head.append(el("span", "row", "row " + plainText(f && f.row)));
          head.append(el("span", "code", plainText(f && f.code)));
          card.append(head);
          const cols = el("div", "ex-cols" + (clean ? "" : " two"));
          const cell = (label, v, extra) => {
            const d = el("div", "ex-cell" + (extra ? " " + extra : ""));
            d.append(el("span", "lbl", label));
            d.append(valNode(v));
            return d;
          };
          cols.append(cell("Original", f && f.expected));
          cols.append(cell("Changed output", f && f.actual));
          if (clean) cols.append(cell("Repaired text", f && f.expected, "repaired"));
          card.append(cols);
          host.append(card);
        });
      }
    }
    if (note) note.textContent = clean
      ? "All fields match the source. The all-text control checks that amounts stay numeric."
      : after.length + " finding" + (after.length === 1 ? "" : "s") + " remain. Inspect the remaining differences before using this output.";
  };
  const renderFindings = (p) => {
    const sets = {
      baseline: arr(p && p.before && p.before.findings),
      remaining: arr(p && p.after && p.after.findings),
      control: arr(p && p.control)
    };
    ["baseline", "remaining", "control"].forEach((name) => {
      const findings = sets[name];
      const count = document.querySelector('[data-count="' + name + '"]');
      if (count) count.textContent = String(findings.length);
      const body = document.querySelector('[data-body="' + name + '"]');
      if (!body) return;
      body.textContent = "";
      if (!findings.length) {
        const tr = el("tr", "empty-row");
        const td = el("td", "empty", "No findings.");
        td.colSpan = 5;
        tr.append(td);
        body.append(tr);
        return;
      }
      findings.forEach((f) => {
        const tr = el("tr");
        tr.append(el("td", "num", plainText(f && f.row)));
        tr.append(el("td", "mono", plainText(f && f.field)));
        tr.append(el("td", "mono", plainText(f && f.code)));
        const te = el("td");
        te.append(valNode(f && f.expected));
        tr.append(te);
        const ta = el("td");
        ta.append(valNode(f && f.actual));
        tr.append(ta);
        body.append(tr);
      });
    });
  };
  const pipeBtns = Array.from(document.querySelectorAll("[data-pipeline]"));
  const tabs = Array.from(document.querySelectorAll("[data-tab]"));
  const panels = Array.from(document.querySelectorAll("[data-panel]"));
  const selectPipe = (idx) => {
    if (!pipes[idx]) return;
    pipeBtns.forEach((b) => {
      const on = Number(b.dataset.index) === idx;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    renderExample(pipes[idx]);
    renderFindings(pipes[idx]);
    activateTab("baseline");
  };
  const activateTab = (name) => {
    tabs.forEach((t) => {
      const on = t.dataset.tab === name;
      t.classList.toggle("on", on);
      t.setAttribute("aria-selected", on ? "true" : "false");
      t.tabIndex = on ? 0 : -1;
    });
    panels.forEach((panel) => { panel.hidden = panel.dataset.panel !== name; });
  };
  pipeBtns.forEach((b) => {
    b.addEventListener("click", () => selectPipe(Number(b.dataset.index)));
    b.addEventListener("keydown", (e) => {
      const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"];
      if (!keys.includes(e.key)) return;
      e.preventDefault();
      const count = pipeBtns.length;
      let next = Number(b.dataset.index);
      if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (next - 1 + count) % count;
      else if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (next + 1) % count;
      else if (e.key === "Home") next = 0;
      else next = count - 1;
      pipeBtns[next].focus();
      selectPipe(next);
    });
  });
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => activateTab(t.dataset.tab));
    t.addEventListener("keydown", (e) => {
      const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
      if (!keys.includes(e.key)) return;
      e.preventDefault();
      let next = i;
      if (e.key === "ArrowLeft") next = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === "ArrowRight") next = (i + 1) % tabs.length;
      else if (e.key === "Home") next = 0;
      else next = tabs.length - 1;
      tabs[next].focus();
      activateTab(tabs[next].dataset.tab);
    });
  });
  const dl = document.getElementById("download-json");
  if (dl) {
    dl.addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = String((report && report.runId) || "roundtrip-report").replace(/[^A-Za-z0-9._-]+/g, "-") + ".json";
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    });
  }
  if (pipes.length && pipeBtns.length) selectPipe(0);
})();
`;

function firstFinding(p, field) {
  const before = arr(p?.before?.findings);
  const after = arr(p?.after?.findings);
  return (
    before.find((f) => f && f.field === field) ||
    after.find((f) => f && f.field === field) ||
    null
  );
}

function exampleFindings(p) {
  const id = String(p?.id ?? "").toLowerCase();
  if (id === "pandas") {
    const out = [];
    const zip = firstFinding(p, "zip");
    const note = firstFinding(p, "note");
    if (zip) out.push(["zip", zip]);
    if (note) out.push(["note", note]);
    if (out.length) return out;
  }
  if ((id === "exceljs" || id === "json") && firstFinding(p, "order_id")) {
    const f = firstFinding(p, "order_id");
    return f ? [["order_id", f]] : [];
  }
  const f =
    firstFinding(p, "order_id") ||
    arr(p?.before?.findings)[0] ||
    arr(p?.after?.findings)[0] ||
    null;
  return f ? [[String(f.field ?? "field"), f]] : [];
}

function pipelineButton(p, i, on) {
  const before = p?.before ?? {};
  const after = p?.after ?? {};
  const rawId = p?.id == null ? "" : String(p.id);
  const label = plain(p?.label ?? p?.id ?? "Pipeline");
  const bFind = arr(before.findings).length;
  const aFind = arr(after.findings).length;
  return `<button type="button" class="pipe${on ? " on" : ""}" data-pipeline="${esc(rawId)}" data-index="${i}" aria-pressed="${on ? "true" : "false"}" aria-controls="example">
    <span class="pipe-label">${esc(label)}</span>
    <span class="pipe-id">${esc({ exceljs: "CSV → XLSX", json: "Integer precision", pandas: "Type inference" }[rawId] ?? rawId)}</span>
    <span class="stat"><span class="k">Findings</span><span class="v"><span class="before">${esc(num(bFind))}</span> → <span class="after">${esc(num(aFind))}</span></span></span>
    <span class="stat"><span class="k">Unique IDs</span><span class="v"><span class="before">${esc(num(before.distinctIds))}</span> → <span class="after">${esc(num(after.distinctIds))}</span></span></span>
  </button>`;
}

function exampleMarkup(p) {
  const after = arr(p?.after?.findings);
  const clean = after.length === 0;
  const examples = exampleFindings(p);
  const label = plain(p?.label ?? p?.id ?? "Pipeline");
  const cards = examples.length
    ? examples
        .map(([field, f]) => {
          const cells = [
            `<div class="ex-cell"><span class="lbl">Original</span>${valHtml(f?.expected)}</div>`,
            `<div class="ex-cell"><span class="lbl">Changed output</span>${valHtml(f?.actual)}</div>`,
          ];
          if (clean)
            cells.push(
              `<div class="ex-cell repaired"><span class="lbl">Repaired text</span>${valHtml(f?.expected)}</div>`,
            );
          return `<article class="ex"><div class="ex-head"><span class="field">${esc(field)}</span><span class="row">row ${esc(plain(f?.row))}</span><span class="code">${esc(plain(f?.code))}</span></div><div class="ex-cols${clean ? "" : " two"}">${cells.join("")}</div></article>`;
        })
        .join("")
    : `<p class="empty">No matching discrepancy recorded for this pipeline.</p>`;
  const note = clean
    ? "All fields match the source. The all-text control checks that amounts stay numeric."
    : `${after.length} finding${after.length === 1 ? "" : "s"} remain. Inspect the remaining differences before using this output.`;
  return `<div class="example-head"><h2><span id="ex-title">${esc(label)}</span></h2><p class="sub">Compare the original value with the baseline and verified output.</p></div><div id="ex-list" class="ex-list">${cards}</div><p id="ex-note" class="note">${esc(note)}</p>`;
}

function findingsTable(name, findings) {
  const rows = findings.length
    ? findings
        .map(
          (f) =>
            `<tr><td class="num">${esc(plain(f?.row))}</td><td class="mono">${esc(plain(f?.field))}</td><td class="mono">${esc(plain(f?.code))}</td><td>${valHtml(f?.expected)}</td><td>${valHtml(f?.actual)}</td></tr>`,
        )
        .join("")
    : `<tr class="empty-row"><td class="empty" colspan="5">No findings.</td></tr>`;
  return `<div class="tablewrap"><table class="findings"><thead><tr><th>Row</th><th>Field</th><th>Code</th><th>Expected</th><th>Actual</th></tr></thead><tbody data-body="${name}">${rows}</tbody></table></div>`;
}

function tabsMarkup(p) {
  const defs = [
    ["baseline", "Baseline", arr(p?.before?.findings)],
    ["remaining", "Remaining", arr(p?.after?.findings)],
    ["control", "All-text control", arr(p?.control)],
  ];
  const tabs = defs
    .map(
      ([key, label, findings], i) =>
        `<button type="button" class="tab${i === 0 ? " on" : ""}" role="tab" id="tab-${key}" aria-controls="panel-${key}" aria-selected="${i === 0 ? "true" : "false"}" tabindex="${i === 0 ? "0" : "-1"}" data-tab="${key}">${label} <span class="count" data-count="${key}">${esc(num(findings.length))}</span></button>`,
    )
    .join("");
  const panels = defs
    .map(
      ([key, , findings], i) =>
        `<div class="panel" id="panel-${key}" role="tabpanel" aria-labelledby="tab-${key}" data-panel="${key}"${i === 0 ? "" : " hidden"}>${findingsTable(key, findings)}</div>`,
    )
    .join("");
  return `<div class="tabbar" role="tablist" aria-label="Pipeline findings">${tabs}</div>${panels}`;
}

function shiftMarkup(shift) {
  if (!shift || typeof shift !== "object")
    return `<p class="empty">No shift sweep recorded.</p>`;
  const elapsed = Number.isFinite(shift.elapsedMs)
    ? new Date(shift.elapsedMs).toISOString().slice(11, 19)
    : "—";
  const items = [
    ["Orders", num(shift.orders)],
    ["Batches", num(shift.batches)],
    ["Remaining", num(shift.remaining)],
    ["Elapsed", elapsed],
  ];
  return `<div class="metrics">${items
    .map(
      ([k, v]) =>
        `<div class="metric"><span class="k">${k}</span><span class="v">${esc(v)}</span></div>`,
    )
    .join(
      "",
    )}</div><div class="tablewrap"><table><thead><tr><th>Pipeline</th><th>Baseline findings</th><th>Lost IDs</th><th>Remaining</th></tr></thead><tbody>${Object.entries(
    shift.perAdapter ?? {},
  )
    .map(
      ([id, m]) =>
        `<tr><td>${esc(id)}</td><td>${num(m.baselineFindings)}</td><td>${num(m.losses)}</td><td>${num(m.remaining)}</td></tr>`,
    )
    .join("")}</tbody></table></div>`;
}

// ------------------------------------------------------------ morning report

function durationText(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 60000) return (ms / 1000).toFixed(1) + "s";
  const minutes = Math.floor(ms / 60000);
  const h = Math.floor(minutes / 60);
  return h > 0 ? `${h}h ${minutes % 60}m` : `${minutes}m`;
}

function reviewCounts(reviews) {
  const counts = { CONTINUE: 0, INVESTIGATE: 0, UNCONFIRMED: 0 };
  for (const review of reviews)
    if (Object.hasOwn(counts, review?.review)) counts[review.review] += 1;
  return counts;
}

function morningLead(shift, sampleOrders) {
  const duration = durationText(shift.elapsedMs);
  const sampled =
    sampleOrders > 0
      ? ` The examples below use a separate ${sampleOrders}-order sample.`
      : "";
  const orders =
    shift.orders?.toLocaleString("en-US") ?? "an unknown number of";
  const timing = duration ? ` in ${duration}` : "";
  const result =
    shift.remaining === 0
      ? "No discrepancies remained after repair."
      : `Remaining discrepancies after repair · ${num(shift.remaining)}`;
  return `The sweep checked ${orders} synthetic orders${timing}. Each order counts once across pipelines. ${result}${sampled}`;
}

function nextActionText(verdict) {
  if (verdict === "blocked")
    return "Approval blocked. Check the reviewer notes and the Sonar result before using these exports.";
  if (verdict === "needs_review")
    return "Review the proposed column types and compare the outputs with the original file before approval.";
  return "Review the outputs manually. No verdict was recorded.";
}

function checksPills(counts, total) {
  const pill = (label, n, good) =>
    `<span class="pill ${n > 0 ? (good ? "good" : "bad") : ""}">${esc(label)} · ${esc(num(n))}</span>`;
  return [
    `<span class="pill">Hourly checks · ${esc(num(total))}</span>`,
    pill("UNCONFIRMED", counts.UNCONFIRMED, false),
    pill("INVESTIGATE", counts.INVESTIGATE, false),
    pill("CONTINUE", counts.CONTINUE, true),
  ].join("");
}

// Compact per-hour table: cumulative totals at each check, the recorded
// action, its reason when one exists, and the end-of-shift sweep totals.
function hourlyTableMarkup(reviews, shift) {
  const rows = reviews.length
    ? reviews
        .map(
          (s) =>
            `<tr><td class="num">${esc(num(s?.hour))}</td><td class="num">${esc(s?.orders?.toLocaleString("en-US") ?? "—")}</td><td class="num">${esc(s?.losses?.toLocaleString("en-US") ?? "—")}</td><td class="num">${esc(num(s?.remaining))}</td><td><span class="pill ${tone(s?.review)}">${esc(plain(s?.review))}</span></td><td class="mono">${esc(plain(s?.reason))}</td></tr>`,
        )
        .join("")
    : `<tr class="empty-row"><td class="empty" colspan="6">No hourly checks recorded.</td></tr>`;
  const totals = `<tr class="totals"><td>Totals</td><td class="num">${esc(num(shift?.orders))}</td><td class="num">${esc(num(shift?.losses))}</td><td class="num">${esc(num(shift?.remaining))}</td><td colspan="2" class="mono">${reviews.length} check${reviews.length === 1 ? "" : "s"}</td></tr>`;
  return `<p class="hourly-note">Counts are cumulative. Baseline ID losses add up across pipelines. Remaining counts only repaired discrepancies.</p><div class="tablewrap short"><table><thead><tr><th scope="col">Hour</th><th scope="col">Orders</th><th scope="col">Baseline ID losses</th><th scope="col">Remaining</th><th scope="col">Action</th><th scope="col">Reason</th></tr></thead><tbody>${rows}${totals}</tbody></table></div>`;
}

function runDetailsMarkup(r) {
  const gate = r.gate && typeof r.gate === "object" ? r.gate : {};
  const rows = [
    ["Revision", r.revision == null ? "not recorded" : plain(r.revision)],
    [
      "Gate analysis ID",
      gate.analysisId == null ? "not recorded" : plain(gate.analysisId),
    ],
  ];
  if (gate.status != null) rows.push(["Sonar gate status", plain(gate.status)]);
  return `<div class="tablewrap short"><table class="kv"><tbody>${rows
    .map(
      ([k, v]) =>
        `<tr><td class="mono">${esc(k)}</td><td class="mono">${esc(v)}</td></tr>`,
    )
    .join("")}</tbody></table></div>`;
}

// Honest morning report for long (shift) runs only; demo reports have no
// shift object and never render this section.
function morningMarkup(r) {
  const shift = r.shift && typeof r.shift === "object" ? r.shift : null;
  if (!shift) return "";
  const reviews = arr(r.hourlyReviews);
  const counts = reviewCounts(reviews);
  const sampleOrders = arr(r.pipelines)[0]?.before?.orders;
  const noChecks = reviews.length === 0;
  return `<section class="card morning" aria-label="Morning report">
    <h2>Morning report</h2>
    <p class="lead">${esc(morningLead(shift, sampleOrders))}</p>
    <p class="action"><strong>Next action ·</strong> ${esc(nextActionText(plain(r.verdict)))}</p>
    <div class="statusrow" aria-label="Hourly check counts">${checksPills(counts, reviews.length)}</div>
    ${noChecks ? `<p class="hourly-note">No hourly checks were recorded for this shift.</p>` : ""}
    <details><summary>Per-hour checks (${esc(num(reviews.length))})</summary>${hourlyTableMarkup(reviews, shift)}</details>
    <details><summary>Run details</summary>${runDetailsMarkup(r)}</details>
  </section>`;
}

function notesMarkup(notes) {
  const list = arr(notes).map((n) => plain(n));
  if (!list.length) return `<p class="empty">No reviewer notes.</p>`;
  return `<ul class="notes">${list.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`;
}

function policyMarkup(policy) {
  const entries =
    policy && typeof policy === "object" && !Array.isArray(policy)
      ? Object.entries(policy)
      : [];
  if (!entries.length) return `<p class="empty">No policy recorded.</p>`;
  return `<div class="tablewrap short"><table class="kv"><tbody>${entries
    .map(
      ([k, v]) =>
        `<tr><td class="mono">${esc(k)}</td><td class="mono">${esc(plain(v))}</td></tr>`,
    )
    .join("")}</tbody></table></div>`;
}

export function renderComparison(report, events) {
  const r = report && typeof report === "object" ? report : {};
  const pipelines = arr(r.pipelines);
  const selected = pipelines[0] || null;
  const runId = plain(r.runId);
  const mode = runtimeLabel(r, plain(r.mode));
  const gateStatus = plain(
    r.gate?.status ?? (typeof r.gate === "string" ? r.gate : "UNCHECKED"),
  );
  const verdict = plain(r.verdict);
  const source = r.source == null ? "" : plain(r.source);
  const buttons = pipelines.length
    ? pipelines.map((p, i) => pipelineButton(p, i, i === 0)).join("")
    : `<p class="empty">No pipeline data recorded.</p>`;
  let embedded;
  try {
    embedded =
      JSON.stringify(r, (k, v) => (typeof v === "bigint" ? v.toString() : v)) ??
      "{}";
  } catch {
    embedded = "{}";
  }
  embedded = embedded
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(pipelines.length === 1 ? selected.label + " audit" : "One file, three pipelines")} · RoundTrip</title>
<style>${CSS}</style>
</head>
<body>
<div class="page">
  <header class="top">
    <div class="brandbar">
      <div class="brand"><span class="mark" aria-hidden="true"></span><span>RoundTrip</span></div>
      <button type="button" class="btn" id="download-json">Download JSON</button>
    </div>
    <div class="statusrow" aria-label="Run status">
      <span class="pill ${tone(mode)}" data-status="mode">${esc(mode)}</span>
      <span class="pill ${tone(gateStatus)}" data-status="sonar">Sonar · ${esc(gateStatus)}</span>
      <span class="pill ${tone(verdict)}" data-status="verdict">${esc(verdict.replaceAll("_", " "))}</span>
    </div>
    <h1>${esc(pipelines.length === 1 ? selected.label + " audit" : "One file, three pipelines")}</h1>
    <p class="lede">${pipelines.length === 1 ? "Each exported value is checked against the original CSV." : "Choose a pipeline to see what changed and how the repair held up."}</p>
    <p class="runline">${esc(num(selected?.before?.orders))} orders · ${esc(source)} · ${pipelines.reduce((n, p) => n + p.before.findings.length, 0)} baseline findings · ${pipelines.reduce((n, p) => n + p.after.findings.length, 0)} remaining</p>
  </header>
  <main>
    ${r.shift ? morningMarkup(r) : ""}
    <section class="pipes" aria-label="Pipelines">${buttons}</section>
    <section class="card example" id="example" aria-live="polite">${selected ? exampleMarkup(selected) : `<p class="empty">No pipeline data recorded.</p>`}</section>
    <section class="card findings-card" aria-label="Findings">
      ${tabsMarkup(selected)}
    </section>
    ${r.shift ? `<section class="card"><h2>Shift totals</h2>${shiftMarkup(r.shift)}</section>` : ""}
    <div class="grid2">
      <section class="card">
        <h2>Scout diagnosis</h2>
        <p>${esc(r.diagnosis?.notes?.join(" ") ?? r.diagnosis)}</p>
      </section>
      <section class="card">
        <h2>Reviewer notes</h2>
        ${notesMarkup(r.review?.notes)}
      </section>
    </div>
    <section class="card">
      <h2>Policy</h2>
      ${policyMarkup(r.policy)}
    </section>
    <details class="card"><summary>Workflow log · ${esc(r.revision ?? "Local build")}</summary>
      <div class="tablewrap"><table><thead><tr><th>UTC time</th><th>Event</th><th>Step or seed</th></tr></thead><tbody>
      ${arr(events)
        .map(
          (e) =>
            `<tr><td>${esc(e.ts)}</td><td>${esc(e.type)}</td><td>${esc(e.step ?? e.seed ?? "")}</td></tr>`,
        )
        .join("")}
      </tbody></table></div>
    </details>
    <footer class="foot">
      <span>RoundTrip · No merge performed</span>
      <span>Run <code>${esc(runId)}</code></span>
    </footer>
  </main>
</div>
<script type="application/json" id="report-data">${embedded}</script>
<script>${CLIENT}</script>
</body>
</html>`;
}
