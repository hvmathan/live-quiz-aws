/* Printable survey report: aggregated and anonymous. Open as report.html?c=CODE#k=PRESENTER_KEY. */
const root = document.getElementById("app");
const code = (new URLSearchParams(location.search).get("c") || "").trim().toUpperCase();
let key = new URLSearchParams(location.hash.slice(1)).get("k");
if (!key) { const saved = store("host"); if (saved && saved.code === code) key = saved.hostKey; }

const pct = (x) => Math.round(x * 100) + "%";
const avgText = (x) => (x === null || x === undefined ? "–" : x.toFixed(1));
const dateText = (ms) => new Date(ms).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
const LIKERT = ["s1", "s2", "s3", "s4", "s5"];

function fail(msg) { root.replaceChildren(el("p", { class: "empty", text: msg })); }

// Diverging stacked bar, centred on the neutral midpoint: 1-2 to the left, 3 straddling the centre, 4-5 to the right.
function divergingRow(q) {
  const n = q.n || 0;
  const shares = q.counts.map((c) => (n ? c / n : 0));
  const leftOfCentre = shares[0] + shares[1] + shares[2] / 2;
  const bar = el("div", { class: "bar", style: `left:${(50 - leftOfCentre * 50).toFixed(2)}%;width:${(shares.reduce((a, b) => a + b, 0) * 50).toFixed(2)}%` },
    shares.map((s, i) => s > 0
      ? el("div", {
          class: "seg " + LIKERT[i], style: `width:${(s / shares.reduce((a, b) => a + b, 0) * 100).toFixed(2)}%;background:var(--d${i + 1})`,
          title: `${q.options[i]}: ${q.counts[i]} of ${n} (${pct(s)})`,
        }, s >= 0.09 ? pct(s) : "")
      : null));
  return [
    el("div", { class: "rowlabel" }, q.short || q.text, el("span", { text: "Average " + avgText(q.avg) + " of 5 · " + n + (n === 1 ? " answer" : " answers") })),
    el("div", { class: "track", role: "img", "aria-label": `${q.short || q.text}: ` + q.options.map((o, i) => `${o}: ${q.counts[i]}`).join(", ") }, bar),
    el("div", { class: "agree" }, el("b", { text: n ? pct(q.agree) : "–" }), el("span", { text: q.compare ? "rated 4–5" : "agree" })),
  ];
}

function chart(rows, endLabels) {
  return el("div", { class: "keep" },
    el("div", { class: "chart" }, rows.flatMap(divergingRow)),
    el("div", { class: "axis" }, el("div"), el("div", { class: "ends" }, el("span", { text: "← " + endLabels[0] }), el("span", { text: endLabels[1] + " →" })), el("div")));
}

function legend(labels) {
  return el("div", { class: "legend" }, labels.map((t, i) => el("span", {}, el("i", { style: `background:var(--d${i + 1})` }), t)));
}

function render(r) {
  document.title = `${r.title} – ${dateText(r.createdAt)}`;
  const scales = r.questions.filter((q) => q.type === "scale");
  const texts = r.questions.filter((q) => q.type === "text");
  const cmp = r.comparison;
  const before = cmp ? r.questions[cmp.before] : null;
  const after = cmp ? r.questions[cmp.after] : null;
  const statements = scales.filter((q) => !q.compare);
  // The third headline tile: the statement marked "headline": true in the quiz JSON, else the last one.
  const featured = statements.find((q) => q.headline) || statements[statements.length - 1];
  const responses = texts.flatMap((q) => q.responses || []);

  const kids = [
    el("header", { class: "top" },
      el("p", { class: "eyebrow", text: "Survey report" }),
      el("h1", { text: r.title }),
      r.subtitle ? el("p", { class: "subtitle", text: r.subtitle }) : null,
      el("p", { class: "meta", text: `${dateText(r.createdAt)} · ${r.respondents} ${r.respondents === 1 ? "respondent" : "respondents"} · collected live in the room, anonymous` })),
  ];

  if (!r.respondents) { kids.push(el("p", { class: "empty", text: "No answers yet. Run the survey, then open this report again." })); root.replaceChildren(...kids); return; }

  // Headline figures
  const tiles = [];
  if (before && after) {
    tiles.push(el("div", { class: "kpi" }, el("div", { class: "label", text: "Confidence" }),
      el("div", { class: "value" }, avgText(before.avg), el("span", { class: "arrow", text: "→" }), avgText(after.avg)),
      el("div", { class: "note", text: cmp.meanShift !== null ? `Average out of 5, before → now (${cmp.meanShift >= 0 ? "+" : ""}${cmp.meanShift.toFixed(1)} per person)` : "Average out of 5, before → now" })));
    tiles.push(el("div", { class: "kpi" }, el("div", { class: "label", text: "Feel more confident than before" }),
      el("div", { class: "value", text: cmp.pairs ? pct(cmp.up / cmp.pairs) : "–" }),
      el("div", { class: "note", text: `${cmp.up} of ${cmp.pairs} people rated themselves higher now` })));
  }
  if (featured) {
    tiles.push(el("div", { class: "kpi" }, el("div", { class: "label", text: featured.short || featured.text }),
      el("div", { class: "value", text: featured.n ? pct(featured.agree) : "–" }),
      el("div", { class: "note", text: "agree or strongly agree" })));
  }
  if (tiles.length) kids.push(el("div", { class: "kpis" }, tiles));

  if (before && after) {
    kids.push(el("section", { class: "keep" },
      el("h2", { text: "Confidence, before and now" }),
      el("p", { class: "lead", text: "Each person rated their confidence before and now, on a scale of 1 (not at all) to 5 (very confident)." }),
      chart([before, after], ["less confident", "more confident"]),
      legend(["1 · Not at all", "2", "3 · Neutral", "4", "5 · Very confident"]),
      el("div", { class: "shift" },
        el("span", { class: "pill" }, el("b", { text: String(cmp.up) }), " more confident"),
        el("span", { class: "pill" }, el("b", { text: String(cmp.same) }), " about the same"),
        el("span", { class: "pill" }, el("b", { text: String(cmp.down) }), " less confident"))));
  }

  if (statements.length) {
    kids.push(el("section", { class: "keep" },
      el("h2", { text: "Understanding and taking part" }),
      el("p", { class: "lead", text: "How strongly people agree with each statement, from 1 (strongly disagree) to 5 (strongly agree). The right-hand figure is the share who chose 4 or 5." }),
      chart(statements, ["disagree", "agree"]),
      legend(["1 · Strongly disagree", "2", "3 · Neutral", "4", "5 · Strongly agree"])));
  }

  if (responses.length) {
    kids.push(el("section", { class: responses.length > 4 ? "newpage" : "" },
      el("h2", { text: "In their own words" }),
      el("p", { class: "lead", text: `${texts[0].text} ${responses.length} ${responses.length === 1 ? "response" : "responses"}, shown without names.` }),
      el("div", { class: "quotes" }, responses.map((t) => el("blockquote", { class: "quote", text: t })))));
  }

  kids.push(el("section", { class: "keep" },
    el("h2", { text: "The numbers" }),
    el("table", {},
      el("thead", {}, el("tr", {}, el("th", { text: "Question" }), ["1", "2", "3", "4", "5"].map((h) => el("th", { text: h })), el("th", { text: "Answers" }), el("th", { text: "Average" }), el("th", { text: "4–5" }))),
      el("tbody", {}, scales.map((q) => el("tr", {},
        el("td", { text: q.short || q.text }), q.counts.map((c) => el("td", { text: String(c) })),
        el("td", { text: String(q.n) }), el("td", { text: avgText(q.avg) }), el("td", { text: q.n ? pct(q.agree) : "–" }))))),
    el("p", { class: "method", text: `Method: a live, anonymous pulse survey run in the session on phones (QR code). ${r.joined} people joined and ${r.respondents} answered at least one question. Confidence "before" was rated in hindsight, in the same sitting as "now", so the shift reflects how people see their own progress. Percentages are rounded.` })));

  kids.push(el("footer", { class: "foot" }, el("span", { text: r.title + " · " + dateText(r.createdAt) }), el("span", { text: "Created with ♥ by Harsha" })));
  root.replaceChildren(...kids);
}

(async () => {
  if (!code || !key) return fail("This report needs the presenter link. Open it from the presenter screen (Open report).");
  try { render(await api("/api/report?code=" + encodeURIComponent(code) + "&key=" + encodeURIComponent(key))); }
  catch (e) { fail(e.status === 403 ? "This link doesn't have access to the report." : e.message); }
})();
