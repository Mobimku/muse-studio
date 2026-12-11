// Usage: node scripts/gen-token.mjs <account-name>
// Prints a new random token (give it to that Muse account once) and its sha256
// hash entry to merge into the ACCOUNT_TOKEN_HASHES secret. Only hashes are stored.
import { randomBytes, createHash } from "node:crypto";

const account = process.argv[2];
if (!account) {
  console.error("Usage: node scripts/gen-token.mjs <account-name>");
  process.exit(1);
}
const token = "sm_" + randomBytes(32).toString("base64url");
const hash = createHash("sha256").update(token).digest("hex");
console.log(`account: ${account}`);
console.log(`token (show once, do not commit): ${token}`);
console.log(`hash entry: ${JSON.stringify({ [hash]: account })}`);
