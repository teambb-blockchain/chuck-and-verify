// Batch ID canonical form for the dashboard. Mirrors canonicalBatchId /
// isBatchId in frontend/public/verify-core.js (BSC-11); this app is built
// from its own root and can't import that file. test/verify-core.test.js
// checks the copies agree. No imports, so the test can load it directly.

const DASHES = /[‐-―−﹘﹣－]/g;
const BATCH_ID = /^[A-Z0-9][A-Z0-9-]{0,30}$/;

export const BATCH_ID_HINT = "Batch IDs use letters, numbers and hyphens, up to 31 characters.";

export function canonicalBatchId(text) {
  return String(text ?? "").normalize("NFKC").trim().replace(DASHES, "-").toUpperCase();
}

export function isBatchId(name) {
  return BATCH_ID.test(name);
}

// The canonical ID from a form field, or throw with the hint.
export function requireBatchId(text) {
  const name = canonicalBatchId(text);
  if (!isBatchId(name)) throw new Error(BATCH_ID_HINT);
  return name;
}
