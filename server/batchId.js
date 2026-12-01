// Batch ID canonical form for Node (server and scripts). Mirrors
// canonicalBatchId / isBatchId in frontend/public/verify-core.js, which is a
// browser ES module this CommonJS code can't require. test/verify-core.test.js
// checks that the two agree (BSC-11).

const DASHES = /[‐-―−﹘﹣－]/g;
const BATCH_ID = /^[A-Z0-9][A-Z0-9-]{0,30}$/;

function canonicalBatchId(text) {
  return String(text ?? "").normalize("NFKC").trim().replace(DASHES, "-").toUpperCase();
}

function isBatchId(name) {
  return BATCH_ID.test(name);
}

// For scripts: the canonical ID, or throw if the input can't be one.
function requireBatchId(text) {
  const name = canonicalBatchId(text);
  if (!isBatchId(name)) {
    throw new Error(`Invalid batch ID ${JSON.stringify(String(text))}: use letters, numbers and hyphens, up to 31 characters.`);
  }
  return name;
}

module.exports = { canonicalBatchId, isBatchId, requireBatchId };
