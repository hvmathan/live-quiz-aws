// End-to-end test of a survey with a free-text question, and the anonymous report.
// Usage: node test/survey.mjs <API_URL> [quizId]   (prints the presenter report link at the end)
const API = (process.argv[2] || "").replace(/\/$/, "");
const QUIZ = process.argv[3] || "pulse";
if (!API) { console.error("Usage: node test/survey.mjs <API_URL> [quizId]"); process.exit(2); }

let failures = 0;
const check = (cond, msg) => { console.log((cond ? "  ok   " : "  FAIL ") + msg); if (!cond) failures++; };
async function call(path, body) {
  const res = await fetch(API + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

const s = await call("/api/session", { quizId: QUIZ });
check(s.status === 200, "create survey session " + s.data.code);
const { code, hostKey } = s.data;

// before, after, then the four statements; the free-text answer comes last.
const people = [
  ["TestA", [1, 3, 3, 4, 4, 4], "Test answer one."],
  ["TestB", [2, 4, 4, 4, 5, 5], "Test answer two, a little longer than the first."],
  ["TestC", [3, 3, 3, 3, 4, 3], null],
];
const players = [];
for (const [name] of people) players.push((await call("/api/join", { code, nickname: name })).data);
check(players.every((p) => p.pid), "3 players joined");

const host = (action) => call("/api/host", { code, hostKey, action });
check((await host("start")).status === 200, "start");
let st = (await call("/api/state?code=" + code)).data;
const total = st.total;
for (let qi = 0; qi < total; qi++) {
  st = (await call("/api/state?code=" + code + "&pid=" + players[0].pid)).data;
  const q = st.question;
  for (let i = 0; i < players.length; i++) {
    const [, scores, text] = people[i];
    if (q.type === "text") {
      if (!text) continue;
      const r = await call("/api/answer", { code, pid: players[i].pid, token: players[i].token, qIndex: qi, text });
      check(r.status === 200, `text answer from player ${i + 1}`);
    } else {
      const r = await call("/api/answer", { code, pid: players[i].pid, token: players[i].token, qIndex: qi, choice: scores[qi] - 1 });
      if (r.status !== 200) check(false, `Q${qi + 1} answer ${r.status} ${JSON.stringify(r.data)}`);
    }
  }
  if (q.type === "text") {
    const empty = await call("/api/answer", { code, pid: players[2].pid, token: players[2].token, qIndex: qi, text: "   " });
    check(empty.status === 400, "an empty text answer is rejected");
    const mine = (await call("/api/state?code=" + code + "&pid=" + players[0].pid)).data;
    check(mine.mine && mine.mine.answered === true, "player sees their text answer is in");
    check(q.maxLength === 600, "text question carries its max length");
  }
  check((await host("reveal")).status === 200, `reveal Q${qi + 1} (${q.type})`);
  st = (await call("/api/state?code=" + code)).data;
  if (q.type === "text") check(st.counts === null && !JSON.stringify(st).includes("Test answer"), "the text answers are never sent to the presenter screen");
  check((await host("next")).status === 200, `next after Q${qi + 1}`);
}
st = (await call("/api/state?code=" + code)).data;
check(st.state === "ended", "survey ended");

const bad = await call("/api/report?code=" + code + "&key=nope");
check(bad.status === 403, "the report needs the presenter key");
const rep = await call("/api/report?code=" + code + "&key=" + hostKey);
check(rep.status === 200, "report loads");
const r = rep.data;
const raw = JSON.stringify(r);
check(!/TestA|TestB|TestC|"pid"|token/.test(raw), "the report holds no nicknames, ids or tokens");
check(r.respondents === 3 && r.joined === 3, "3 respondents");
check(r.comparison && r.comparison.pairs === 3 && r.comparison.up === 2 && r.comparison.same === 1 && Math.abs(r.comparison.meanShift - 4 / 3) < 1e-9,
  "before/after: 2 up, 1 same, mean shift +1.33");
check(Math.abs(r.questions[0].avg - 2) < 1e-9 && Math.abs(r.questions[1].avg - 10 / 3) < 1e-9, "averages 2.0 -> 3.3");
check(Math.abs(r.questions[5].agree - 2 / 3) < 1e-9, "agree share = 4 or 5 (2 of 3)");
const t = r.questions.find((q) => q.type === "text");
check(t && t.responses.length === 2 && t.responses[0].startsWith("Test answer two"), "2 text responses, longest first");

const csv = await (await fetch(API + "/api/export?code=" + code + "&key=" + hostKey)).text();
check(csv.includes("Test answer one."), "the CSV export includes the text answers");

console.log("\nReport: <SiteUrl>/report.html?c=" + code + "#k=" + hostKey);
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
