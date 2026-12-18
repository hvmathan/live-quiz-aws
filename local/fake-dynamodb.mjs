// In-memory stand-in for the two AWS SDK packages the API imports, for local runs only.
// It supports just what api/index.mjs uses: Get, Put, Update (SET / ADD) and Query on pk,
// with the two condition forms it needs. State is lost when the server stops.
const items = new Map(); // "pk|sk" -> item
const keyOf = (k) => k.pk + "|" + k.sk;
const clone = (o) => (o === undefined ? undefined : structuredClone(o));

function conditionFailed() {
  const e = new Error("The conditional request failed");
  e.name = "ConditionalCheckFailedException";
  return e;
}

function check(expr, current, names = {}, values = {}) {
  if (!expr) return;
  const notExists = /^attribute_not_exists\(\w+\)$/.test(expr.trim());
  if (notExists) { if (current) throw conditionFailed(); return; }
  const m = expr.trim().match(/^(#?\w+)\s*=\s*(:\w+)$/);
  if (!m) throw new Error("fake-dynamodb: unsupported condition " + expr);
  const attr = names[m[1]] || m[1];
  if (!current || current[attr] !== values[m[2]]) throw conditionFailed();
}

function applyUpdate(item, expr, names = {}, values = {}) {
  const set = expr.match(/SET\s+(.+?)(?=\s+ADD\s|$)/);
  const add = expr.match(/ADD\s+(.+?)(?=\s+SET\s|$)/);
  if (set) for (const part of set[1].split(",")) {
    const [k, v] = part.split("=").map((s) => s.trim());
    item[names[k] || k] = clone(values[v]);
  }
  if (add) for (const part of add[1].split(",")) {
    const [k, v] = part.trim().split(/\s+/);
    const attr = names[k] || k;
    item[attr] = (item[attr] || 0) + values[v];
  }
}

class Command { constructor(input) { this.input = input; } }
export class GetCommand extends Command {}
export class PutCommand extends Command {}
export class UpdateCommand extends Command {}
export class QueryCommand extends Command {}

export class DynamoDBClient { constructor() {} }
export class DynamoDBDocumentClient {
  static from() { return new DynamoDBDocumentClient(); }
  async send(cmd) {
    const i = cmd.input;
    if (cmd instanceof GetCommand) return { Item: clone(items.get(keyOf(i.Key))) };
    if (cmd instanceof PutCommand) {
      check(i.ConditionExpression, items.get(keyOf(i.Item)), i.ExpressionAttributeNames, i.ExpressionAttributeValues);
      items.set(keyOf(i.Item), clone(i.Item));
      return {};
    }
    if (cmd instanceof UpdateCommand) {
      const k = keyOf(i.Key);
      const current = items.get(k);
      check(i.ConditionExpression, current, i.ExpressionAttributeNames, i.ExpressionAttributeValues);
      const next = current ? clone(current) : { ...i.Key };
      applyUpdate(next, i.UpdateExpression, i.ExpressionAttributeNames, i.ExpressionAttributeValues);
      items.set(k, next);
      return {};
    }
    if (cmd instanceof QueryCommand) {
      const pk = i.ExpressionAttributeValues[":p"];
      const found = [...items.values()].filter((it) => it.pk === pk).sort((a, b) => (a.sk < b.sk ? -1 : a.sk > b.sk ? 1 : 0));
      return { Items: found.map(clone) };
    }
    throw new Error("fake-dynamodb: unsupported command");
  }
}
