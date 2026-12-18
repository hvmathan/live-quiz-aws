// Loaded with `node --import ./local/register.mjs`: sends every "@aws-sdk/..." import to the in-memory fake.
import { register } from "node:module";

const hooks = `
const FAKE = ${JSON.stringify(new URL("./fake-dynamodb.mjs", import.meta.url).href)};
export async function resolve(specifier, context, next) {
  if (specifier.startsWith("@aws-sdk/")) return { url: FAKE, shortCircuit: true };
  return next(specifier, context);
}`;
register("data:text/javascript," + encodeURIComponent(hooks));
