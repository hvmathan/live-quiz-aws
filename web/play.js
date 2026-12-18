/* Player page: join with a code + nickname, answer on the phone, see results. */
const app = document.getElementById("app");
const params = new URLSearchParams(location.search);
const code = (params.get("c") || "").trim().toUpperCase();
// Rejoin link: play.html?c=CODE#p=PID.TOKEN restores a player on another browser.
const rejoin = new URLSearchParams(location.hash.slice(1)).get("p");
if (code && rejoin && rejoin.includes(".")) {
  const [pid, token] = rejoin.split(".");
  store("player:" + code, { pid, token, nickname: "", code });
  history.replaceState(null, "", "play.html?c=" + code);
}
let me = code ? store("player:" + code) : null;
let st = null;
let viewKey = null;
let deadline = 0;
let deadlineQ = -1;
let pollTimer = null;
const localAnswer = {};
const refs = {};

function shell(...content) {
  app.replaceChildren(
    el("div", { class: "player" },
      el("header", {},
        el("div", { class: "brand" }, "Live ", el("span", {}, "quiz")),
        el("div", { class: "who", text: me ? me.nickname : "" })),
      el("main", {}, ...content),
      credit())
  );
}

function showCodeEntry(msg) {
  viewKey = "code";
  const input = el("input", { class: "field code", maxlength: "8", autocomplete: "off", autocapitalize: "characters", placeholder: "CODE", "aria-label": "Quiz code" });
  const go = () => {
    const c = input.value.trim().toUpperCase();
    if (c) location.href = "play.html?c=" + encodeURIComponent(c);
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  shell(el("div", { class: "panel stack center" },
    el("h1", { class: "big-title", text: "Join a quiz" }),
    el("p", { class: "sub", text: msg || "Enter the code shown on the screen." }),
    input,
    el("button", { class: "btn big", onclick: go }, "Join")));
  input.focus();
}

function showNameEntry(msg) {
  viewKey = "name";
  const input = el("input", { class: "field", maxlength: "20", autocomplete: "nickname", placeholder: "Your nickname", "aria-label": "Nickname" });
  const btn = el("button", { class: "btn big" }, "Let's go");
  const go = async () => {
    const nickname = input.value.trim();
    if (!nickname) { input.focus(); return; }
    btn.disabled = true;
    try {
      const r = await api("/api/join", { method: "POST", body: { code, nickname } });
      me = r;
      store("player:" + code, r);
      startPolling();
    } catch (e) {
      btn.disabled = false;
      if (e.status === 404) showCodeEntry(e.message);
      else toast(e.message);
    }
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  btn.addEventListener("click", go);
  shell(el("div", { class: "panel stack center" },
    el("p", { class: "small", text: "Quiz " + code }),
    el("h1", { class: "big-title", text: "Pick a nickname" }),
    el("p", { class: "sub", text: msg || "It shows on the leaderboard." }),
    input, btn));
  input.focus();
  // Surveys: say up front that any nickname works and the report doesn't show names.
  api("/api/state?code=" + encodeURIComponent(code)).then((s) => {
    if (s && s.kind === "survey" && !msg) {
      const sub = app.querySelector(".sub");
      if (sub) sub.textContent = "Any nickname works. Your answers are anonymous: the report never shows names.";
    }
  }).catch(() => {});
}

function startPolling() {
  poll();
  clearInterval(pollTimer);
  pollTimer = setInterval(poll, 1500);
}

async function poll() {
  if (!me) return;
  try {
    const s = await api("/api/state?code=" + encodeURIComponent(code) + "&pid=" + encodeURIComponent(me.pid));
    if (!s.me) {
      clearInterval(pollTimer);
      store("player:" + code, null);
      me = null;
      showNameEntry("Please join again.");
      return;
    }
    st = s;
    if (me.nickname !== s.me.nickname) { me.nickname = s.me.nickname; store("player:" + code, me); viewKey = null; }
    if (s.state === "question") {
      const target = performance.now() + s.remainingMs;
      if (s.qIndex !== deadlineQ || Math.abs(target - deadline) > 900) { deadline = target; deadlineQ = s.qIndex; }
    }
    render();
  } catch (e) {
    if (e.status === 404) {
      clearInterval(pollTimer);
      store("player:" + code, null);
      me = null;
      showCodeEntry("That quiz isn't running any more.");
    }
  }
}

const hasAnswered = () => localAnswer[st.qIndex] !== undefined || !!st.mine;
const myChoice = () => (localAnswer[st.qIndex] !== undefined ? localAnswer[st.qIndex] : st.mine ? st.mine.choice : null);

function keyFor() {
  if (!st) return "loading";
  if (st.state === "lobby") return "lobby";
  if (st.state === "question") {
    const phase = hasAnswered() ? "a" : performance.now() >= deadline ? "t" : "n";
    return "q:" + st.qIndex + ":" + phase;
  }
  if (st.state === "reveal" || st.state === "leaderboard") return "r:" + st.qIndex;
  return "ended";
}

function render() {
  const k = keyFor();
  if (k !== viewKey) { viewKey = k; build(k); }
  if (refs.count) refs.count.textContent = st.playerCount + (st.playerCount === 1 ? " player" : " players") + " in";
}

function optionTile(q, i, dim) {
  return el("div", { class: "answer" + (dim ? " dim" : ""), style: "background:" + OPTION_COLORS[i % OPTION_COLORS.length] },
    el("span", { class: "letter", text: q.type === "scale" ? q.options[i] : LETTERS[i] }),
    q.type === "scale" ? null : el("span", { text: q.options[i] }));
}

function statRow() {
  return el("div", { class: "stat-row" },
    el("div", {}, el("b", { text: fmt(st.me.score) }), el("span", { text: "points" })),
    el("div", {}, el("b", { text: "#" + st.me.rank }), el("span", { text: "of " + st.playerCount })));
}

function build(k) {
  for (const key of Object.keys(refs)) delete refs[key];
  const q = st && st.question;
  if (k === "loading") { shell(el("p", { class: "center sub", text: "Connecting…" })); return; }
  if (k === "lobby") {
    refs.count = el("p", { class: "small" });
    shell(el("div", { class: "panel center stack" },
      el("div", { class: "pulse" }),
      el("h1", { class: "big-title", text: "You're in!" }),
      el("p", { class: "sub", text: "Waiting for the host to start. Keep this page open." }),
      refs.count));
    return;
  }
  if (k.startsWith("q:")) {
    const phase = k.split(":")[2];
    const top = el("div", { class: "stack" },
      el("p", { class: "small" }, "Question " + (st.qIndex + 1) + " of " + st.total, q.points > 1 ? el("span", { class: "tag-double", text: "Double points" }) : null),
      refs.bar = el("div", { class: "timerbar" }, el("div", {})),
      el("p", { class: "qtext", text: q.text }));
    if (phase === "n") {
      let buttons;
      if (q.type === "text") {
        const max = q.maxLength || 600;
        const box = el("textarea", { class: "field textans", rows: "5", maxlength: String(max), placeholder: q.placeholder || "Type your answer", "aria-label": "Your answer" });
        const left = el("span", { class: "small", text: max + " characters left" });
        const send = el("button", { class: "btn big", disabled: true }, "Send");
        box.addEventListener("input", () => { left.textContent = (max - box.value.length) + " characters left"; send.disabled = !box.value.trim(); });
        send.addEventListener("click", () => { if (box.value.trim()) submit({ text: box.value.trim() }); });
        buttons = el("div", { class: "stack" }, box, el("div", { class: "text-actions" }, left, send));
        shell(top, buttons);
        box.focus();
        return;
      }
      if (q.type === "scale") {
        buttons = el("div", { class: "stack" },
          el("div", { class: "scale" }, q.options.map((o, i) =>
            el("button", { class: "answer", style: "background:" + OPTION_COLORS[0] + ";opacity:" + (0.55 + i * 0.11), onclick: () => submit({ choice: i }) }, o))),
          q.scaleLabels ? el("div", { class: "scale-labels" }, el("span", { text: q.scaleLabels[0] }), el("span", { text: q.scaleLabels[1] })) : null);
      } else {
        buttons = el("div", { class: "answers" }, q.options.map((o, i) =>
          el("button", { class: "answer", style: "background:" + OPTION_COLORS[i % OPTION_COLORS.length], onclick: () => submit({ choice: i }) },
            el("span", { class: "letter", text: LETTERS[i] }), el("span", { text: o }))));
      }
      shell(top, buttons);
    } else if (phase === "a") {
      shell(top, el("div", { class: "panel center stack" },
        el("p", { class: "sub", text: q.type === "text" ? "Thanks, your answer is in" : "Answer locked in" }),
        q.type === "text" ? null : optionTile(q, myChoice(), false),
        el("p", { class: "small", text: "Waiting for everyone else…" })));
    } else {
      shell(top, el("div", { class: "panel center stack" },
        el("div", { class: "result-badge neutral", text: "⏱" }),
        el("h1", { class: "big-title", text: "Time's up" }),
        el("p", { class: "sub", text: "Get ready for the next one." })));
    }
    return;
  }
  if (k.startsWith("r:")) {
    const parts = [];
    if (q.type === "scale" || st.kind === "survey") {
      parts.push(el("div", { class: "result-badge neutral", text: "✓" }), el("h1", { class: "big-title", text: st.mine ? "Thanks!" : "No answer" }),
        el("p", { class: "sub", text: q.type === "text" ? "Your answer goes into the report, without your name." : "Look at the screen to see how the room answered." }));
    } else if (!st.mine) {
      parts.push(el("div", { class: "result-badge bad", text: "–" }), el("h1", { class: "big-title", text: "No answer" }),
        el("p", { class: "sub", text: "The answer was " + LETTERS[st.answer] + ": " + q.options[st.answer] }));
    } else if (st.mine.correct) {
      parts.push(el("div", { class: "result-badge good", text: "✓" }), el("h1", { class: "big-title", text: "Correct!" }),
        el("p", { class: "sub", text: "+" + fmt(st.mine.points) + " points" }));
    } else {
      parts.push(el("div", { class: "result-badge bad", text: "✗" }), el("h1", { class: "big-title", text: "Not quite" }),
        el("p", { class: "sub", text: "The answer was " + LETTERS[st.answer] + ": " + q.options[st.answer] }));
    }
    if (st.explain) parts.push(el("p", { class: "small", text: st.explain }));
    if (st.kind !== "survey") parts.push(statRow());
    shell(el("div", { class: "panel center stack" }, parts));
    return;
  }
  // ended
  if (st.kind === "survey") {
    shell(el("div", { class: "panel center stack" },
      el("div", { class: "result-badge neutral", text: "✓" }),
      el("h1", { class: "big-title", text: "Thanks for sharing!" }),
      el("p", { class: "sub", text: "You can close this page." })));
  } else {
    shell(el("div", { class: "panel center stack" },
      el("div", { class: "result-badge good", text: st.me.rank <= 3 ? "🏆" : "★" }),
      el("h1", { class: "big-title", text: "That's a wrap!" }),
      el("p", { class: "sub", text: "Final results" }),
      statRow(),
      el("p", { class: "small", text: "You can close this page." })));
  }
}

async function submit(payload) {
  const qi = st.qIndex;
  if (localAnswer[qi] !== undefined) return;
  localAnswer[qi] = payload.choice !== undefined ? payload.choice : -1;
  render();
  try {
    await api("/api/answer", { method: "POST", body: { code, pid: me.pid, token: me.token, qIndex: qi, ...payload } });
  } catch (e) {
    if (!/already/i.test(e.message)) {
      delete localAnswer[qi];
      toast(e.message);
      render();
    }
  }
}

function frame() {
  if (st && st.state === "question" && refs.bar && st.question) {
    const rem = Math.max(0, deadline - performance.now());
    const pct = Math.min(100, (rem / (st.question.timeLimit * 1000)) * 100);
    refs.bar.firstChild.style.width = pct + "%";
    if (rem <= 0 && viewKey && viewKey.endsWith(":n")) render();
  }
  requestAnimationFrame(frame);
}

document.addEventListener("visibilitychange", () => { if (!document.hidden && me) poll(); });

if (!code) showCodeEntry();
else if (!me) showNameEntry();
else { shell(el("p", { class: "center sub", text: "Connecting…" })); startPolling(); }
requestAnimationFrame(frame);
