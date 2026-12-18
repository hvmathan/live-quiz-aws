/* Presenter page: pick a quiz, show the QR code, run questions, reveal, leaderboard, podium. */
const app = document.getElementById("app");
const S = { code: null, hostKey: null, st: null, viewKey: null, refs: {}, deadline: 0, deadlineQ: -1, autoRevealed: -1, busy: false, timer: null, shownPlayers: 0 };

function brand(extra) {
  return el("div", { class: "title" }, el("span", { class: "brand" }, "Live ", el("span", {}, "quiz")), extra ? "  ·  " + extra : "");
}

function stage(right, mainKids, footKids) {
  app.replaceChildren(el("div", { class: "stage" },
    el("header", {}, brand(S.st ? S.st.title : "Presenter"), right || el("span")),
    el("main", {}, mainKids),
    el("footer", {}, footKids || []),
    credit()));
}

async function showSetup() {
  S.viewKey = "setup";
  S.st = null;
  let quizzes = [];
  try { quizzes = (await api("/api/quizzes")).quizzes; } catch (e) { toast(e.message); }
  const saved = store("host");
  const resume = saved && Date.now() - saved.at < 12 * 3600 * 1000
    ? el("button", { class: "btn ghost", onclick: () => { S.code = saved.code; S.hostKey = saved.hostKey; begin(); } }, "Resume session " + saved.code)
    : el("span");
  stage(null,
    [el("h1", { text: "Pick a quiz to start" }),
     el("div", { class: "quiz-list" }, quizzes.map((q) =>
       el("button", { class: "quiz-card", onclick: () => create(q.id) }, q.title,
         el("span", { text: q.kind === "survey" ? q.count + " questions · not scored" : q.count + " questions" }))))],
    [resume, el("span", { class: "small", text: "Players join on their phones with the QR code." })]);
}

async function create(quizId) {
  try {
    const r = await api("/api/session", { method: "POST", body: { quizId } });
    S.code = r.code;
    S.hostKey = r.hostKey;
    store("host", { code: r.code, hostKey: r.hostKey, at: Date.now() });
    begin();
  } catch (e) { toast(e.message); }
}

function begin() {
  history.replaceState(null, "", "host.html?c=" + S.code);
  S.viewKey = null;
  S.autoRevealed = -1;
  tick();
  clearInterval(S.timer);
  S.timer = setInterval(tick, 1000);
}

async function tick() {
  try {
    const st = await api("/api/state?code=" + encodeURIComponent(S.code));
    S.st = st;
    if (st.state === "question") {
      const target = performance.now() + st.remainingMs;
      if (st.qIndex !== S.deadlineQ || Math.abs(target - S.deadline) > 900) { S.deadline = target; S.deadlineQ = st.qIndex; }
    }
    render();
    autoReveal();
  } catch (e) {
    if (e.status === 404) {
      clearInterval(S.timer);
      store("host", null);
      toast("That session no longer exists.");
      showSetup();
    }
  }
}

function autoReveal() {
  const st = S.st;
  if (!st || st.state !== "question" || S.autoRevealed === st.qIndex) return;
  const allIn = st.playerCount > 0 && st.answeredCount >= st.playerCount;
  if (st.remainingMs <= 0 || allIn) { S.autoRevealed = st.qIndex; act("reveal"); }
}

async function act(action) {
  if (S.busy) return;
  S.busy = true;
  try {
    await api("/api/host", { method: "POST", body: { code: S.code, hostKey: S.hostKey, action } });
  } catch (e) {
    if (e.status !== 409) toast(e.message);
  } finally {
    S.busy = false;
  }
  await tick();
}

function primary() {
  const st = S.st;
  if (!st) return;
  if (st.state === "lobby") act("start");
  else if (st.state === "question") { S.autoRevealed = st.qIndex; act("reveal"); }
  else if (st.state === "reveal") act(st.kind === "survey" || st.question.type === "scale" ? "next" : "leaderboard");
  else if (st.state === "leaderboard") act("next");
}

function render() {
  const st = S.st;
  const key = st.state + ":" + st.qIndex;
  if (key !== S.viewKey) { S.viewKey = key; S.refs = {}; build(); }
  update();
}

const isLast = () => S.st.qIndex + 1 >= S.st.total;

function build() {
  const st = S.st;
  const q = st.question;
  const R = S.refs;
  const chip = el("div", { class: "code-chip", text: "Code " + S.code });

  if (st.state === "lobby") {
    const base = location.origin + location.pathname.replace(/[^/]*$/, "");
    const url = base + "play.html?c=" + S.code;
    const qr = el("div", { id: "qr" });
    S.shownPlayers = 0;
    stage(chip,
      el("div", { class: "lobby" },
        el("div", { class: "qr-card" }, qr,
          el("div", { class: "join" }, "Scan the code, or go to ", el("strong", { text: location.host }), el("b", { text: S.code }))),
        el("div", {},
          el("h2", {}, (R.count = el("span", { text: "0" })), " joined"),
          (R.chips = el("div", { class: "chips" })))),
      [el("span", { class: "small" }, "Press → or Space for the next step · ",
        el("a", { href: "#", onclick: (e) => { e.preventDefault(); copyHandoff(); } }, "Copy presenter link")),
       el("button", { class: "btn big", onclick: () => act("start") }, "Start")]);
    if (window.QRCode) new QRCode(qr, { text: url, width: 300, height: 300, colorDark: "#17233a", colorLight: "#ffffff", correctLevel: QRCode.CorrectLevel.M });
    else qr.textContent = url;
    return;
  }

  if (st.state === "question") {
    R.timer = el("div", { class: "timer" }, (R.timerNum = el("span", { text: String(q.timeLimit) })));
    stage(R.timer,
      [el("div", { class: "small", style: "font-size:20px;margin-bottom:10px" }, "Question " + (st.qIndex + 1) + " of " + st.total, q.points > 1 ? el("span", { class: "tag-double", text: "Hard · double points" }) : null),
       el("h1", { text: q.text }),
       q.type === "text" ? el("p", { class: "write-prompt", text: "✍  Write your answer on your phone. Names are never shown." })
         : q.type === "scale" ? scaleBars(q, null) : el("div", { class: "opts" }, q.options.map((o, i) => optTile(q, i, null, null)))],
      [(R.answered = el("div", { class: "answered" })), el("button", { class: "btn big", onclick: primary }, "Reveal")]);
    return;
  }

  if (st.state === "reveal" && q.type === "text") {
    stage(chip,
      [el("div", { class: "small", style: "font-size:20px;margin-bottom:10px" }, "Question " + (st.qIndex + 1) + " of " + st.total),
       el("h1", { text: q.text }),
       el("div", { class: "explain", text: st.answeredCount + (st.answeredCount === 1 ? " response" : " responses") + " collected. They go into the report without names. Thank you!" })],
      [el("div", { class: "answered", text: st.answeredCount + " of " + st.playerCount + " answered" }),
       el("button", { class: "btn big", onclick: primary }, isLast() ? "Finish" : "Next question")]);
    return;
  }

  if (st.state === "reveal") {
    const max = Math.max(1, ...st.counts);
    const scale = q.type === "scale";
    const nextLabel = scale || st.kind === "survey" ? (isLast() ? "Finish" : "Next question") : "Leaderboard";
    stage(chip,
      [el("div", { class: "small", style: "font-size:20px;margin-bottom:10px" }, "Question " + (st.qIndex + 1) + " of " + st.total, q.points > 1 ? el("span", { class: "tag-double", text: "Hard · double points" }) : null),
       el("h1", { text: q.text }),
       scale ? scaleBars(q, st.counts) : el("div", { class: "opts" }, q.options.map((o, i) => optTile(q, i, st.counts[i], max))),
       st.explain ? el("div", { class: "explain", text: st.explain }) : null,
       scale ? el("div", { class: "explain", text: averageText(st.counts) }) : null],
      [el("div", { class: "answered", text: st.answeredCount + " of " + st.playerCount + " answered" }),
       el("button", { class: "btn big", onclick: primary }, nextLabel)]);
    // animate fills after paint
    requestAnimationFrame(() => document.querySelectorAll("[data-w]").forEach((n) => { n.style[n.dataset.dim || "width"] = n.dataset.w; }));
    return;
  }

  if (st.state === "leaderboard") {
    stage(chip,
      [el("h1", { text: "Leaderboard" }), board(st.leaderboard)],
      [el("span", { class: "small", text: "Question " + (st.qIndex + 1) + " of " + st.total }),
       el("button", { class: "btn big", onclick: primary }, isLast() ? "Final results" : "Next question")]);
    requestAnimationFrame(() => document.querySelectorAll("[data-w]").forEach((n) => { n.style.width = n.dataset.w; }));
    return;
  }

  // ended
  const footer = [el("button", { class: "btn ghost", onclick: () => { store("host", null); location.href = "host.html"; } }, "New quiz"),
    el("button", { class: "btn big", onclick: download }, "Download results (CSV)")];
  if (st.kind === "survey") {
    footer.splice(1, 0, el("button", { class: "btn ghost", onclick: openReport }, "Open report (PDF)"));
    stage(chip, [el("h1", { text: "Thanks for sharing!" }), el("div", { class: "explain", text: st.playerCount + " people took part. Open the report to save it as a PDF." })], footer);
    return;
  }
  const lb = st.leaderboard || [];
  const order = [1, 0, 2];
  const heights = { 0: 230, 1: 170, 2: 130 };
  const colors = { 0: "var(--o0)", 1: "var(--o2)", 2: "var(--o1)" };
  stage(chip,
    [el("h1", { text: "Final results", style: "text-align:center" }),
     el("div", { class: "podium" }, order.map((i) => lb[i]
       ? el("div", { class: "p" }, el("div", { class: "name", text: lb[i].nickname }), el("div", { class: "pts", text: fmt(lb[i].score) + " pts" }),
           el("div", { class: "block", style: "height:" + heights[i] + "px;background:" + colors[i], text: String(i + 1) }))
       : el("div"))),
     lb.length > 3 ? board(lb.slice(3), 4) : null],
    footer);
  requestAnimationFrame(() => document.querySelectorAll("[data-w]").forEach((n) => { n.style.width = n.dataset.w; }));
}

function optTile(q, i, count, max) {
  const revealed = count !== null && count !== undefined;
  const isCorrect = revealed && q.type === "choice" && S.st.answer === i;
  const cls = "opt" + (revealed && q.type === "choice" ? (isCorrect ? " correct" : " dim") : "");
  return el("div", { class: cls, style: "background:" + OPTION_COLORS[i % OPTION_COLORS.length] },
    revealed ? el("div", { class: "fill", "data-w": Math.round((count / max) * 100) + "%" }) : null,
    el("span", { class: "letter" }, el("span", { text: LETTERS[i] })),
    el("span", { class: "label", text: q.options[i] }),
    revealed ? el("span", { class: "count", text: String(count) }) : null);
}

function scaleBars(q, counts) {
  const max = counts ? Math.max(1, ...counts) : 1;
  return el("div", {},
    el("div", { class: "stage-scale" }, q.options.map((o, i) =>
      el("div", { class: "col" },
        counts ? el("div", { class: "n", text: String(counts[i]) }) : null,
        el("div", { class: "bar", style: "height:6px;opacity:" + (0.55 + i * 0.11), "data-w": counts ? Math.round((counts[i] / max) * 230 + 6) + "px" : null, "data-dim": "height" }),
        el("div", { class: "lbl", text: o })))),
    q.scaleLabels ? el("div", { class: "scale-labels", style: "font-size:18px;margin-top:10px" }, el("span", { text: q.scaleLabels[0] }), el("span", { text: q.scaleLabels[1] })) : null);
}

function averageText(counts) {
  const n = counts.reduce((a, b) => a + b, 0);
  if (!n) return "No answers yet.";
  const avg = counts.reduce((a, c, i) => a + c * (i + 1), 0) / n;
  return "Average " + avg.toFixed(1) + " out of 5, from " + n + (n === 1 ? " answer" : " answers");
}

function board(rows, startRank) {
  const top = Math.max(1, ...rows.map((r) => r.score));
  const first = startRank || 1;
  return el("div", { class: "board" }, rows.map((r, i) =>
    el("div", { class: "row" },
      el("div", { class: "barfill", style: "width:0", "data-w": Math.round((r.score / top) * 100) + "%" }),
      el("span", { class: "rank", text: "#" + (first + i) }),
      el("span", { text: r.nickname }),
      el("span", { class: "score", text: fmt(r.score) }))));
}

function update() {
  const st = S.st;
  const R = S.refs;
  if (st.state === "lobby" && R.count) {
    R.count.textContent = String(st.playerCount);
    const names = st.players || [];
    for (let i = S.shownPlayers; i < names.length; i++) R.chips.append(el("span", { class: "chip", text: names[i] }));
    S.shownPlayers = names.length;
  }
  if (st.state === "question" && R.answered) {
    R.answered.textContent = st.answeredCount + " of " + st.playerCount + " answered";
  }
}

async function copyHandoff() {
  const link = location.origin + location.pathname + "?c=" + S.code + "#k=" + S.hostKey;
  try { await navigator.clipboard.writeText(link); toast("Presenter link copied. Keep it private: it controls the quiz."); }
  catch (_) { prompt("Presenter link (keep it private):", link); }
}

function openReport() {
  const base = location.origin + location.pathname.replace(/[^/]*$/, "");
  window.open(base + "report.html?c=" + encodeURIComponent(S.code) + "#k=" + encodeURIComponent(S.hostKey), "_blank", "noopener");
}

async function download() {
  try {
    const res = await fetch(API + "/api/export?code=" + encodeURIComponent(S.code) + "&key=" + encodeURIComponent(S.hostKey), { cache: "no-store" });
    if (!res.ok) throw new Error("Download failed (" + res.status + ")");
    const blob = await res.blob();
    const a = el("a", { href: URL.createObjectURL(blob), download: "quiz-" + S.code + ".csv" });
    document.body.append(a);
    a.click();
    a.remove();
  } catch (e) { toast(e.message); }
}

function frame() {
  const st = S.st;
  if (st && st.state === "question" && S.refs.timer && st.question) {
    const rem = Math.max(0, S.deadline - performance.now());
    S.refs.timerNum.textContent = String(Math.ceil(rem / 1000));
    S.refs.timer.style.setProperty("--p", Math.min(100, (rem / (st.question.timeLimit * 1000)) * 100) + "%");
    if (rem <= 0 && S.autoRevealed !== st.qIndex) { S.autoRevealed = st.qIndex; act("reveal"); }
  }
  requestAnimationFrame(frame);
}

document.addEventListener("keydown", (e) => {
  if (S.viewKey === "setup" || e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
  if (["ArrowRight", "PageDown", " ", "Enter"].includes(e.key)) { e.preventDefault(); primary(); }
});

const startCode = (new URLSearchParams(location.search).get("c") || "").toUpperCase();
// Presenter hand-off link: host.html?c=CODE#k=KEY opens the same session on another device.
const handoff = new URLSearchParams(location.hash.slice(1)).get("k");
if (startCode && handoff) {
  store("host", { code: startCode, hostKey: handoff, at: Date.now() });
  history.replaceState(null, "", "host.html?c=" + startCode);
}
const saved = store("host");
if (startCode && saved && saved.code === startCode) { S.code = startCode; S.hostKey = saved.hostKey; begin(); }
else showSetup();
requestAnimationFrame(frame);
