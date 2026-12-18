// End-to-end test against the deployed API: one presenter, three players, a full game.
// Usage: node test/e2e.mjs <API_URL> [quizId]
const API = (process.argv[2] || "").replace(/\/$/, "");
const QUIZ = process.argv[3] || "aws-basics";
if (!API) { console.error("Usage: node test/e2e.mjs <API_URL> [quizId]"); process.exit(2); }

let failures = 0;
const check = (cond, msg) => { console.log((cond ? "  ok   " : "  FAIL ") + msg); if (!cond) failures++; };
async function call(path, body) {
  const res = await fetch(API + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

const pre = await fetch(API + "/api/join", { method: "OPTIONS", headers: { Origin: "https://example.cloudfront.net", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" } });
check(pre.status >= 200 && pre.status < 300 && pre.headers.get("access-control-allow-origin"), "CORS preflight for POST is allowed (" + pre.status + ")");

const quizzes = await call("/api/quizzes");
check(quizzes.status === 200 && quizzes.data.quizzes.length >= 1, "list quizzes (" + (quizzes.data.quizzes || []).map((q) => q.id).join(", ") + ")");

const disabled = await call("/api/session", { quizId: "not-a-quiz" });
if (!quizzes.data.quizzes.some((q) => q.id === "not-a-quiz")) check(disabled.status === 400, "an unknown quiz can't be started");

const s = await call("/api/session", { quizId: QUIZ });
check(s.status === 200 && /^[A-Z0-9]{5}$/.test(s.data.code), "create session " + s.data.code);
const { code, hostKey } = s.data;

const players = [];
for (const name of ["Ada", "Grace", "Ada"]) {
  const j = await call("/api/join", { code, nickname: name });
  check(j.status === 200, "join " + name + " -> " + j.data.nickname);
  players.push(j.data);
}
check(players[2].nickname === "Ada 2", "duplicate nickname gets a suffix");
const badJoin = await call("/api/join", { code: "ZZZZZ", nickname: "x" });
check(badJoin.status === 404, "join with a wrong code is rejected");

let st = (await call("/api/state?code=" + code)).data;
check(st.state === "lobby" && st.playerCount === 3 && st.players.length === 3, "lobby shows 3 players");

const wrongHost = await call("/api/host", { code, hostKey: "nope", action: "start" });
check(wrongHost.status === 403, "start with the wrong presenter key is rejected");
check((await call("/api/host", { code, hostKey, action: "start" })).status === 200, "start");

st = (await call("/api/state?code=" + code + "&pid=" + players[0].pid)).data;
check(st.state === "question" && st.qIndex === 0 && st.answer === undefined, "question 0 open, answer hidden");
check(st.remainingMs > 0, "timer running (" + st.remainingMs + " ms left)");

// We don't know the key from the client side; read it after reveal. Answer 0,1,1.
const a1 = await call("/api/answer", { code, pid: players[0].pid, token: players[0].token, qIndex: 0, choice: 1 });
const a2 = await call("/api/answer", { code, pid: players[1].pid, token: players[1].token, qIndex: 0, choice: 0 });
const a3 = await call("/api/answer", { code, pid: players[2].pid, token: players[2].token, qIndex: 0, choice: 1 });
check(a1.status === 200 && a2.status === 200 && a3.status === 200, "three answers accepted");
const dup = await call("/api/answer", { code, pid: players[0].pid, token: players[0].token, qIndex: 0, choice: 2 });
check(dup.status === 409, "second answer from the same player is rejected");
const forged = await call("/api/answer", { code, pid: players[1].pid, token: "bad", qIndex: 0, choice: 1 });
check(forged.status === 403 || forged.status === 409, "answer with a wrong token is rejected");

st = (await call("/api/state?code=" + code)).data;
check(st.answeredCount === 3, "answered count = 3");

check((await call("/api/host", { code, hostKey, action: "reveal" })).status === 200, "reveal");
const late = await call("/api/answer", { code, pid: players[1].pid, token: players[1].token, qIndex: 0, choice: 1 });
check(late.status === 409, "answers after reveal are rejected");
st = (await call("/api/state?code=" + code + "&pid=" + players[0].pid)).data;
check(Array.isArray(st.counts) && st.counts.reduce((a, b) => a + b, 0) === 3, "reveal shows the answer split " + JSON.stringify(st.counts));
if (st.kind === "survey") {
  check(st.answer === undefined && st.mine && st.mine.correct === null && st.mine.points === 0, "survey: no correct answer, no points");
} else {
  check(typeof st.answer === "number", "correct answer revealed (" + st.answer + ")");
  check(st.mine && typeof st.mine.correct === "boolean", "player sees own result (correct=" + (st.mine && st.mine.correct) + ", +" + (st.mine && st.mine.points) + ")");
}
if (st.answer === 1) check(st.mine.points >= 500 && st.me.score === st.mine.points, "speed points scored (" + st.mine.points + ")");

check((await call("/api/host", { code, hostKey, action: "leaderboard" })).status === 200, "leaderboard");
st = (await call("/api/state?code=" + code)).data;
check(st.leaderboard.length === 3 && st.leaderboard[0].score >= st.leaderboard[2].score, "leaderboard sorted");

// Walk through the rest without answers.
let steps = 0;
while (st.state !== "ended" && steps < 40) {
  const action = st.state === "question" ? "reveal" : "next";
  const r = await call("/api/host", { code, hostKey, action });
  if (r.status !== 200) { check(false, "host " + action + " -> " + r.status + " " + JSON.stringify(r.data)); break; }
  st = (await call("/api/state?code=" + code)).data;
  steps++;
}
check(st.state === "ended", "quiz ends after the last question (" + st.total + " questions)");

const exp = await fetch(API + "/api/export?code=" + code + "&key=" + hostKey);
const csv = await exp.text();
check(exp.status === 200 && csv.includes("Nickname") && csv.includes("Grace"), "CSV export (" + csv.split("\n").length + " lines)");
const expBad = await fetch(API + "/api/export?code=" + code + "&key=nope");
check(expBad.status === 403, "CSV export needs the presenter key");

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
