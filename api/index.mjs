// Live quiz API: one Lambda behind an API Gateway HTTP API, state in one DynamoDB table.
// Items (pk = "S#<code>"):
//   sk "META"              session: quizId, title, state, qIndex, qStartedAt, hostKey
//   sk "P#<pid>"           player: pid, nickname, score, token, joinedAt
//   sk "A#<qIndex>#<pid>"  answer: pid, qIndex, choice, correct, points, ms (text questions: text, choice null)
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { randomBytes, randomInt } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join as pathJoin, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const TABLE = process.env.TABLE_NAME;
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const HERE = dirname(fileURLToPath(import.meta.url));
const QUIZZES = Object.fromEntries(
  readdirSync(pathJoin(HERE, "quizzes"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const q = JSON.parse(readFileSync(pathJoin(HERE, "quizzes", f), "utf8"));
      return [q.id, q];
    })
);

// Players per session. Set by the MaxPlayers stack parameter (deploy.sh: MAX_PLAYERS=50 ./deploy.sh).
const MAX_PLAYERS = Math.max(2, Number(process.env.MAX_PLAYERS) || 30);
const TTL_DAYS = 14;
const GRACE_MS = 1500;
const TEXT_MAX = 600;
const LETTERS = ["A", "B", "C", "D", "E", "F"];
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const now = () => Date.now();
const ttl = () => Math.floor(Date.now() / 1000) + TTL_DAYS * 86400;
const json = (status, body) => ({
  statusCode: status,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body: JSON.stringify(body),
});
const bad = (message, status = 400) => json(status, { error: message });
const newToken = () => randomBytes(18).toString("hex");
const validCode = (c) => typeof c === "string" && /^[A-Z0-9]{4,8}$/.test(c);
const normCode = (c) => String(c || "").trim().toUpperCase();

function parseBody(event) {
  if (!event.body) return {};
  const raw = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function newCode() {
  let c = "";
  for (let i = 0; i < 5; i++) c += CODE_CHARS[randomInt(CODE_CHARS.length)];
  return c;
}

async function getMeta(code) {
  const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: { pk: "S#" + code, sk: "META" }, ConsistentRead: true }));
  return r.Item || null;
}

async function loadAll(code) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const r = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "pk = :p",
        ExpressionAttributeValues: { ":p": "S#" + code },
        ConsistentRead: true,
        ExclusiveStartKey,
      })
    );
    items.push(...(r.Items || []));
    ExclusiveStartKey = r.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return {
    meta: items.find((i) => i.sk === "META") || null,
    players: items.filter((i) => i.sk.startsWith("P#")),
    answers: items.filter((i) => i.sk.startsWith("A#")),
  };
}

const ranked = (players) =>
  [...players].sort((a, b) => (b.score || 0) - (a.score || 0) || (a.joinedAt || 0) - (b.joinedAt || 0));

// ---------------- handlers ----------------

function listQuizzes() {
  const list = Object.values(QUIZZES)
    .filter((q) => q.enabled !== false)
    .sort((a, b) => (a.order || 99) - (b.order || 99))
    .map((q) => ({ id: q.id, title: q.title, kind: q.kind || "quiz", count: q.questions.length }));
  return json(200, { quizzes: list });
}

async function createSession(b) {
  const quiz = QUIZZES[b.quizId];
  if (!quiz || quiz.enabled === false) return bad("This quiz isn't available yet");
  const hostKey = newToken();
  for (let attempt = 0; attempt < 6; attempt++) {
    const code = newCode();
    try {
      await ddb.send(
        new PutCommand({
          TableName: TABLE,
          Item: {
            pk: "S#" + code, sk: "META", quizId: quiz.id, title: quiz.title, kind: quiz.kind || "quiz",
            state: "lobby", qIndex: -1, qStartedAt: 0, hostKey, createdAt: now(), ttl: ttl(),
          },
          ConditionExpression: "attribute_not_exists(pk)",
        })
      );
      return json(200, { code, hostKey });
    } catch (e) {
      if (e.name !== "ConditionalCheckFailedException") throw e;
    }
  }
  return bad("Could not create a session, try again", 503);
}

async function join(b) {
  const code = normCode(b.code);
  if (!validCode(code)) return bad("Enter a valid quiz code");
  const nickname = String(b.nickname || "").replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 20);
  if (!nickname) return bad("Enter a nickname");
  const { meta, players } = await loadAll(code);
  if (!meta) return bad("No quiz with that code", 404);
  if (meta.state === "ended") return bad("This quiz has finished", 409);
  if (players.length >= MAX_PLAYERS) return bad("This quiz is full", 409);
  const taken = new Set(players.map((p) => p.nickname.toLowerCase()));
  let name = nickname;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${nickname.slice(0, 17)} ${n}`;
  const pid = randomBytes(6).toString("hex");
  const token = newToken();
  await ddb.send(
    new PutCommand({
      TableName: TABLE,
      Item: { pk: "S#" + code, sk: "P#" + pid, pid, nickname: name, score: 0, token, joinedAt: now(), ttl: ttl() },
    })
  );
  return json(200, { pid, token, nickname: name, code });
}

async function state(qs) {
  const code = normCode(qs.code);
  if (!validCode(code)) return bad("Invalid code");
  const pid = qs.pid ? String(qs.pid) : null;
  const { meta, players, answers } = await loadAll(code);
  if (!meta) return bad("No quiz with that code", 404);
  const quiz = QUIZZES[meta.quizId];
  const total = quiz.questions.length;
  const t = now();
  const sorted = ranked(players);
  const out = {
    code, title: meta.title, kind: meta.kind || "quiz", state: meta.state, qIndex: meta.qIndex, total,
    serverNow: t, playerCount: players.length,
  };
  if (meta.state === "lobby") out.players = players.sort((a, b) => a.joinedAt - b.joinedAt).map((p) => p.nickname);
  if (meta.qIndex >= 0 && meta.state !== "lobby") {
    const q = quiz.questions[meta.qIndex];
    out.question = {
      index: meta.qIndex, type: q.type, text: q.text, options: q.options || null,
      timeLimit: q.timeLimit, scaleLabels: q.scaleLabels || null, points: q.points || 1,
      maxLength: q.type === "text" ? q.maxLength || TEXT_MAX : undefined, placeholder: q.placeholder || undefined,
    };
    const qa = answers.filter((a) => a.qIndex === meta.qIndex);
    out.answeredCount = qa.length;
    if (meta.state === "question") {
      out.remainingMs = Math.max(0, meta.qStartedAt + q.timeLimit * 1000 - t);
    } else {
      out.counts = q.type === "text" ? null : q.options.map((_, i) => qa.filter((a) => a.choice === i).length);
      if (q.type === "choice") out.answer = q.answer;
      out.explain = q.explain || null;
    }
    if (pid) {
      const mine = qa.find((a) => a.pid === pid);
      out.mine = mine
        ? meta.state === "question"
          ? { answered: true, choice: mine.choice }
          : { answered: true, choice: mine.choice, correct: mine.correct, points: mine.points || 0 }
        : null;
    }
  }
  if (meta.state !== "lobby" && meta.state !== "question") {
    out.leaderboard = sorted.slice(0, 10).map((p) => ({ nickname: p.nickname, score: p.score || 0 }));
  }
  if (pid) {
    const idx = sorted.findIndex((p) => p.pid === pid);
    out.me = idx >= 0 ? { nickname: sorted[idx].nickname, score: sorted[idx].score || 0, rank: idx + 1 } : null;
  }
  return json(200, out);
}

async function answer(b) {
  const code = normCode(b.code);
  if (!validCode(code)) return bad("Invalid code");
  const pid = String(b.pid || "");
  const qIndex = b.qIndex;
  let choice = b.choice;
  let text = null;
  const meta = await getMeta(code);
  if (!meta) return bad("No quiz with that code", 404);
  if (meta.state !== "question" || meta.qIndex !== qIndex) return bad("This question is closed", 409);
  const q = QUIZZES[meta.quizId].questions[qIndex];
  if (q.type === "text") {
    text = String(b.text ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, q.maxLength || TEXT_MAX);
    if (!text) return bad("Write a few words first");
    choice = null;
  } else if (!Number.isInteger(choice) || choice < 0 || choice >= q.options.length) return bad("Invalid answer");
  const pr = await ddb.send(new GetCommand({ TableName: TABLE, Key: { pk: "S#" + code, sk: "P#" + pid }, ConsistentRead: true }));
  const player = pr.Item;
  if (!player || player.token !== b.token) return bad("Please join the quiz again", 403);
  const elapsed = now() - meta.qStartedAt;
  const limit = q.timeLimit * 1000;
  if (elapsed > limit + GRACE_MS) return bad("Time's up", 409);
  const correct = q.type === "choice" ? choice === q.answer : null;
  const points = correct ? Math.round((500 + 500 * Math.max(0, 1 - elapsed / limit)) * (q.points || 1)) : 0;
  try {
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: { pk: "S#" + code, sk: `A#${qIndex}#${pid}`, pid, qIndex, choice, correct, points, ms: elapsed, ttl: ttl(), ...(text !== null && { text }) },
        ConditionExpression: "attribute_not_exists(sk)",
      })
    );
  } catch (e) {
    if (e.name === "ConditionalCheckFailedException") return bad("You already answered", 409);
    throw e;
  }
  if (points > 0) {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE, Key: { pk: "S#" + code, sk: "P#" + pid },
        UpdateExpression: "ADD score :p", ExpressionAttributeValues: { ":p": points },
      })
    );
  }
  return json(200, { ok: true });
}

async function hostAction(b) {
  const code = normCode(b.code);
  if (!validCode(code)) return bad("Invalid code");
  const meta = await getMeta(code);
  if (!meta) return bad("No quiz with that code", 404);
  if (!b.hostKey || b.hostKey !== meta.hostKey) return bad("Not the presenter of this quiz", 403);
  const total = QUIZZES[meta.quizId].questions.length;
  let upd;
  switch (b.action) {
    case "start":
      if (meta.state !== "lobby") return bad("Already started", 409);
      upd = { state: "question", qIndex: 0, qStartedAt: now() };
      break;
    case "reveal":
      if (meta.state !== "question") return bad("Nothing to reveal", 409);
      upd = { state: "reveal" };
      break;
    case "leaderboard":
      if (meta.state !== "reveal") return bad("Reveal the answer first", 409);
      upd = { state: "leaderboard" };
      break;
    case "next":
      if (meta.state !== "reveal" && meta.state !== "leaderboard") return bad("Reveal the answer first", 409);
      upd = meta.qIndex + 1 >= total ? { state: "ended" } : { state: "question", qIndex: meta.qIndex + 1, qStartedAt: now() };
      break;
    case "end":
      upd = { state: "ended" };
      break;
    default:
      return bad("Unknown action");
  }
  const names = {}, values = { ":old": meta.state };
  const sets = Object.entries(upd).map(([k, v], i) => {
    names["#k" + i] = k;
    values[":v" + i] = v;
    return `#k${i} = :v${i}`;
  });
  names["#st"] = "state";
  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE, Key: { pk: "S#" + code, sk: "META" },
        UpdateExpression: "SET " + sets.join(", "),
        ConditionExpression: "#st = :old",
        ExpressionAttributeNames: names, ExpressionAttributeValues: values,
      })
    );
  } catch (e) {
    if (e.name === "ConditionalCheckFailedException") return bad("The quiz moved on already", 409);
    throw e;
  }
  return json(200, { ok: true, ...upd });
}

const csvCell = (v) => {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function exportCsv(qs) {
  const code = normCode(qs.code);
  if (!validCode(code)) return bad("Invalid code");
  const { meta, players, answers } = await loadAll(code);
  if (!meta) return bad("No quiz with that code", 404);
  if (!qs.key || qs.key !== meta.hostKey) return bad("Not the presenter of this quiz", 403);
  const quiz = QUIZZES[meta.quizId];
  const rows = [["Rank", "Nickname", "Score", ...quiz.questions.map((_, i) => `Q${i + 1}`)]];
  ranked(players).forEach((p, idx) => {
    rows.push([
      idx + 1, p.nickname, p.score || 0,
      ...quiz.questions.map((q, i) => {
        const a = answers.find((x) => x.pid === p.pid && x.qIndex === i);
        if (!a) return "";
        if (q.type === "text") return a.text || "";
        return q.type === "scale" ? q.options[a.choice] : `${LETTERS[a.choice]}${a.correct ? " (correct)" : ""}`;
      }),
    ]);
  });
  rows.push([]);
  rows.push(["Question", "Text", "Correct answer"]);
  quiz.questions.forEach((q, i) => rows.push([`Q${i + 1}`, q.text, q.type === "choice" ? `${LETTERS[q.answer]}: ${q.options[q.answer]}` : `(${q.type})`]));
  const body = "﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
  return {
    statusCode: 200,
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="quiz-${code}.csv"`, "cache-control": "no-store" },
    body,
  };
}

// Aggregated, anonymous results for the printable report: no nicknames, no per-person rows.
async function report(qs) {
  const code = normCode(qs.code);
  if (!validCode(code)) return bad("Invalid code");
  const { meta, players, answers } = await loadAll(code);
  if (!meta) return bad("No quiz with that code", 404);
  if (!qs.key || qs.key !== meta.hostKey) return bad("Not the presenter of this quiz", 403);
  const quiz = QUIZZES[meta.quizId];
  const questions = quiz.questions.map((q, i) => {
    const qa = answers.filter((a) => a.qIndex === i);
    const base = { index: i, type: q.type, text: q.text, short: q.short || null, headline: q.headline === true, n: qa.length };
    if (q.type === "text") {
      return { ...base, responses: qa.map((a) => a.text).filter(Boolean).sort((x, y) => y.length - x.length || x.localeCompare(y)) };
    }
    const counts = q.options.map((_, k) => qa.filter((a) => a.choice === k).length);
    const out = { ...base, options: q.options, scaleLabels: q.scaleLabels || null, counts, compare: q.compare || null };
    if (q.type === "scale" && qa.length) {
      out.avg = qa.reduce((s, a) => s + a.choice + 1, 0) / qa.length;
      out.agree = qa.filter((a) => a.choice >= q.options.length - 2).length / qa.length;
    }
    if (q.type === "choice") out.answer = q.answer;
    return out;
  });
  let comparison = null;
  const bi = quiz.questions.findIndex((q) => q.compare === "before");
  const ai = quiz.questions.findIndex((q) => q.compare === "after");
  if (bi >= 0 && ai >= 0) {
    const pairs = [];
    for (const p of players) {
      const b = answers.find((a) => a.pid === p.pid && a.qIndex === bi);
      const a = answers.find((x) => x.pid === p.pid && x.qIndex === ai);
      if (b && a) pairs.push(a.choice - b.choice);
    }
    comparison = {
      before: bi, after: ai, pairs: pairs.length,
      up: pairs.filter((d) => d > 0).length, same: pairs.filter((d) => d === 0).length, down: pairs.filter((d) => d < 0).length,
      meanShift: pairs.length ? pairs.reduce((s, d) => s + d, 0) / pairs.length : null,
    };
  }
  const respondents = new Set(answers.map((a) => a.pid)).size;
  return json(200, {
    code, quizId: quiz.id, title: quiz.reportTitle || meta.title, subtitle: quiz.reportSubtitle || null,
    createdAt: meta.createdAt, state: meta.state, joined: players.length, respondents, questions, comparison,
  });
}

export const handler = async (event) => {
  const method = event.requestContext?.http?.method || "GET";
  const path = (event.rawPath || "/").replace(/\/+$/, "") || "/";
  const qs = event.queryStringParameters || {};
  if (method === "OPTIONS") return { statusCode: 204, headers: { "cache-control": "max-age=600" }, body: "" };
  try {
    if (method === "GET" && path === "/api/quizzes") return listQuizzes();
    if (method === "GET" && path === "/api/state") return await state(qs);
    if (method === "GET" && path === "/api/export") return await exportCsv(qs);
    if (method === "GET" && path === "/api/report") return await report(qs);
    if (method === "POST") {
      const b = parseBody(event);
      if (b === null) return bad("Invalid JSON");
      if (path === "/api/session") return await createSession(b);
      if (path === "/api/join") return await join(b);
      if (path === "/api/answer") return await answer(b);
      if (path === "/api/host") return await hostAction(b);
    }
    return bad("Not found", 404);
  } catch (e) {
    console.error(e);
    return bad("Server error", 500);
  }
};
