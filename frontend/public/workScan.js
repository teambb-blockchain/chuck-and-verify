// QR lookup for the Batch ID fields under Your work (inspect, ship, receive,
// close, split, recall). Each field is a dropdown of the batches eligible for
// that step, and a scan picks one. Two ways in:
//
// - The camera button opens the same scanner as the shopper lookup page
//   (scan.js). It shows only where the browser can reach a camera.
// - A handheld scanner types the label's link into the focused field and
//   presses Enter (listenForScanner). The link is read back to the ID
//   (batchFromScan).
// A scanned batch that isn't in the list says so instead of being picked.

import { batchFromScan } from "./verify-core.js";
import { canScan, openScanner } from "./scan.js";

// Where each form's messages go, and which control comes next once the ID
// is in (the same next stops the dashboard's row buttons use).
const FIELDS = {
  inspectBatchId: { status: "inspectStatus", next: "inspectResult" },
  custodyBatchId: { status: "custodyStatus", next: "custodyTo" },
  receiveBatchId: { status: "custodyStatus", next: "confirmReceipt" },
  closeBatchId: { status: "custodyStatus", next: "dispositionKind" },
  splitBatchId: { status: "splitStatus", next: "splitCount" },
  recallBatchId: { status: "recallStatus", next: "recallClass" }
};

const $ = (id) => document.getElementById(id);

// Put the ID in the field and tell listeners (the split form previews lot
// weights from the batch ID on input).
function fill(input, id) {
  if (input instanceof HTMLSelectElement) {
    const available = [...input.options].some(
      option => option.value === id && id !== ""
    );

    if (!available) {
      const report = $(FIELDS[input.id]?.status);
      if (report) {
        report.textContent =
          "This batch is not eligible for this action.";
      }
      return false;
    }
  }

  input.value = id;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
}

// A handheld scanner is a keyboard: it types the label's link, fast, then
// presses Enter. A dropdown can't hold typed text, so collect the keys and,
// on Enter, pick the batch the link names. The browser's own type-to-find
// may move the selection meanwhile; a failed scan puts it back. Slow typing
// is a person using type-to-find, which is left alone.
const SCAN_GAP_MS = 50; // scanners send keys a few ms apart; people don't
function listenForScanner(select) {
  let typed = "";
  let last = 0;
  let fast = true;
  let before = "";
  select.addEventListener("keydown", (event) => {
    const now = event.timeStamp;
    if (event.key === "Enter") {
      const scanned = typed;
      const wasFast = fast && scanned.length >= 4;
      typed = "";
      if (!scanned) return;
      const id = batchFromScan(scanned);
      const listed = [...select.options].some((o) => o.value && o.value === id);
      if (!listed && !wasFast) return;
      event.preventDefault();
      if (!fill(select, id)) {
        select.value = before;
        return;
      }
      const report = $(FIELDS[select.id]?.status);
      if (report) report.textContent = "";
      ($(FIELDS[select.id]?.next) || select).focus();
      return;
    }
    if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
    if (!typed || now - last > 1000) {
      typed = "";
      fast = true;
      before = select.value;
    } else if (now - last > SCAN_GAP_MS) {
      fast = false;
    }
    typed += event.key;
    last = now;
  });
}

function tidy(input) {
  const id = batchFromScan(input.value);
  if (id !== input.value.trim()) fill(input, id);
}

for (const [inputId, { status, next }] of Object.entries(FIELDS)) {
  const input = $(inputId);
  if (!input) continue;

  if (input instanceof HTMLSelectElement) listenForScanner(input);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") tidy(input);
  });
  input.addEventListener("change", () => tidy(input));
  // Let the paste land first, then tidy what's there.
  input.addEventListener("paste", () => setTimeout(() => tidy(input)));

  const button = document.querySelector(`.id-scan-btn[data-scan-for="${inputId}"]`);
  if (!button || !canScan()) continue;
  button.hidden = false;
  button.addEventListener("click", () => {
    const report = $(status);
    if (report) report.textContent = "";
    openScanner({
      onResult: (id) => {
        if (fill(input, id)) {
          ($(next) || input).focus();
        } else {
          input.focus();
        }
      },
      onError: (message) => {
        if (report) report.textContent = message;
        button.focus();
      }
    });
  });
}
