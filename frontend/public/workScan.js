// QR lookup for the Batch ID fields under Your work (inspect, move, split,
// recall). Two ways in, both ending with just the batch ID in the field:
//
// - The camera button opens the same scanner as the shopper lookup page
//   (scan.js). It shows only where the browser can reach a camera.
// - A handheld scanner types the label's link into the field and presses
//   Enter. The link is read back to the ID (batchFromScan) on Enter, paste,
//   and when the field loses focus. Not on every keystroke: the link is still
//   arriving one character at a time.

import { batchFromScan } from "./verify-core.js";
import { canScan, openScanner } from "./scan.js";

// Where each form's messages go, and which control comes next once the ID
// is in (the same next stops the dashboard's row buttons use).
const FIELDS = {
  inspectBatchId: { status: "inspectStatus", next: "inspectResult" },
  custodyBatchId: { status: "custodyStatus", next: "custodyTo" },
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

function tidy(input) {
  const id = batchFromScan(input.value);
  if (id !== input.value.trim()) fill(input, id);
}

for (const [inputId, { status, next }] of Object.entries(FIELDS)) {
  const input = $(inputId);
  if (!input) continue;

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
