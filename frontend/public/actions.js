// Custody handoffs (recordShipment / confirmReceipt), splitting a batch into
// lots (splitBatch) and recalls (recordRecall). Same pattern as the inspection card in app.js: check the
// call first so a refusal costs nothing, then send it from the wallet.
// Messages stay plain; the transaction link carries the detail.

import {
  createWalletClient,
  custom,
  stringToHex,
  keccak256,
  isAddress,
  BaseError,
  ContractFunctionRevertedError
} from "https://esm.sh/viem@2";
import { abi } from "./abi.js";
import { registryAbi } from "./registryAbi.js";
import { api, fetchSession } from "./session.js";
import { publishEncryptedForm } from "./ipfs.js";
import {
  EXPLORER_BASE,
  REQUIRED_CHAIN_ID,
  beefSupplyChainAddress,
  credentialRegistryAddress,
  chain,
  publicClient,
  isUserRejection
} from "./chain.js";
import { refreshDashboard } from "./dashboard.js";
import { viewBatchControl, loadDirectory } from "./consumer.js";
import { labelSheet } from "./qr.js";
import { batchFromScan, isBatchId, BATCH_ID_HINT } from "./verify-core.js";
import "./workScan.js";

const MAX_LOTS = 20; // BeefSupplyChain.MAX_LOTS
const LOT_COUNT_HINT = `Split into 2 to ${MAX_LOTS} lots.`;

const REVERT_MESSAGES = {
  Unauthorized: "This wallet isn't authorized to do this on the blockchain.",
  BatchNotFound: "No batch found with that ID.",
  NotCurrentHolder: "This batch isn't in your custody.",
  NoPendingShipment: "Nothing has been shipped for this batch.",
  NotPendingReceiver: "This shipment is addressed to a different wallet.",
  ZeroAddress: "Enter the receiving wallet.",
  NotBatchProcessor: "Only the processor that registered this batch can recall it.",
  RecallNotEscalated: "This batch is already recalled at this class or a more serious one.",
  InvalidClassification: "Choose a recall class.",
  EmptyNoticeHash: "The notice couldn't be read. Choose the file again.",
  AlreadySplit: "This batch has been split into lots. Use the lots instead.",
  ShipmentPending: "This batch has a shipment waiting. It can be split once the receiver confirms it.",
  BadLotCount: LOT_COUNT_HINT,
  LotWeightMismatch: "The lot weights must add up to the batch weight.",
  LotNameTooLong: "Use a shorter batch ID so the lot numbers fit.",
  BatchDisposed: "This batch already has a final status, so it can't be moved or changed.",
  InvalidDisposition: "Choose a final status."
};

export const DISPOSITION_TEXT = { 1: "Sold to shoppers", 2: "Served or eaten", 3: "Disposed of" };

const $ = (id) => document.getElementById(id);

function txLink(hash) {
  return Object.assign(document.createElement("a"), {
    href: EXPLORER_BASE + "/tx/" + hash,
    target: "_blank",
    rel: "noopener noreferrer",
    textContent: "View transaction"
  });
}

function explain(error, fallback) {
  const reverted =
    error instanceof BaseError ? error.walk((e) => e instanceof ContractFunctionRevertedError) : null;
  if (reverted) return REVERT_MESSAGES[reverted.data?.errorName] || fallback;
  return error.shortMessage || error.message;
}

async function walletOnDidLab() {
  if (!window.ethereum) throw new Error("No wallet detected.");
  const [account] = await window.ethereum.request({ method: "eth_requestAccounts" });
  const chainId = Number(await window.ethereum.request({ method: "eth_chainId" }));
  if (chainId !== REQUIRED_CHAIN_ID) throw new Error("Switch your wallet to DIDLab.");
  return { account, walletClient: createWalletClient({ chain, transport: custom(window.ethereum) }) };
}

function batchIdFrom(inputId) {
  // A scanned label link that was never tidied still resolves to its ID.
  const name = batchFromScan($(inputId).value);
  if (!isBatchId(name)) {
    throw new Error(BATCH_ID_HINT);
  }
  return { name, id: stringToHex(name, { size: 32 }) };
}

// Simulate, send, wait. Returns true when the change is on chain.
async function send({ account, walletClient, functionName, args, status, done, batchName }) {
  status.textContent = "Checking…";
  const { request } = await publicClient.simulateContract({
    address: beefSupplyChainAddress,
    abi,
    functionName,
    args,
    account
  });
  status.textContent = "Approve in your wallet.";
  const hash = await walletClient.writeContract(request);
  status.textContent = "Recording…";
  const receipt = await publicClient.waitForTransactionReceipt({ hash, confirmations: 1 });
  if (receipt.status !== "success") {
    status.replaceChildren("It couldn't be recorded. ", txLink(hash));
    return false;
  }
  const nodes = [done + " ", txLink(hash)];
  if (batchName) nodes.push(" ", viewBatchControl(batchName));
  status.replaceChildren(...nodes);
  refreshDashboard();
  return true;
}

// --- Custody -------------------------------------------------------------

const custodyStatus = $("custodyStatus");

async function custody(button, run, status = custodyStatus, fallback = "This batch can't be moved right now.") {
  button.disabled = true;
  try {
    await run();
  } catch (error) {
    status.textContent = isUserRejection(error)
      ? "Cancelled. Nothing was recorded."
      : explain(error, fallback);
  } finally {
    button.disabled = false;
  }
}

// --- Transfer addresses ----------------------------------------------------
// Your own wallet is shown in its role (sender or receiver), and the receiver
// can be chosen by business name from the portal directory. Either way, the
// transfer is spelled out in a confirmation before the wallet opens.

const custodyTo = $("custodyTo");
const custodyToPick = $("custodyToPick");
const businessLine = (b) => (b ? [b.name, b.city].filter(Boolean).join(" · ") : "");

async function whoIs(address) {
  const directory = await loadDirectory();
  return directory.get(String(address || "").toLowerCase()) || null;
}

// Only a wallet with a valid CUSTODIAN credential can confirm a delivery,
// so the Ship to list offers just those. The checks run together. If the
// chain can't be reached, offer the whole directory rather than nothing:
// the contract still refuses a receipt from the wrong wallet.
const CUSTODIAN = keccak256(stringToHex("CUSTODIAN"));
async function custodianPartners(directory, me) {
  const others = [...directory.values()].filter((b) => isAddress(b.address) && b.address.toLowerCase() !== me);
  const checks = await Promise.allSettled(
    others.map((b) =>
      publicClient.readContract({
        address: credentialRegistryAddress,
        abi: registryAbi,
        functionName: "isValid",
        args: [b.address, CUSTODIAN]
      })
    )
  );
  const failed = checks.filter((c) => c.status === "rejected");
  if (failed.length) console.error("Credential check failed:", failed[0].reason);
  const partners = failed.length === checks.length ? others : others.filter((_, i) => checks[i].value === true);
  return partners.sort((a, b) => a.name.localeCompare(b.name));
}

// The form fills on load and again on first use after sign-in. The later
// call wins, even when the earlier one's chain checks finish last.
let transferRun = 0;
async function fillTransferAddresses() {
  const run = ++transferRun;
  const [session, directory] = await Promise.all([fetchSession().catch(() => null), loadDirectory()]);
  const me = session?.address ? session.address.toLowerCase() : "";
  const line = $("custodyWallet");
  if (me) {
    const mine = directory.get(me);
    line.textContent = "Your wallet: " + (mine ? businessLine(mine) + " · " : "") + me +
      ". It sends when you ship and receives when you confirm a delivery.";
  }
  line.hidden = !me;
  const partners = await custodianPartners(directory, me);
  if (run !== transferRun) return;
  custodyToPick.replaceChildren(
    new Option(partners.length ? "Choose a business" : "No businesses listed yet", ""),
    ...partners.map((b) => new Option(businessLine(b) + (b.type ? " (" + b.type + ")" : ""), b.address))
  );
  custodyToPick.disabled = !partners.length;
  syncPick();
}

// The picker follows the wallet field, so a pasted address shows its business.
function syncPick() {
  const typed = custodyTo.value.trim().toLowerCase();
  const match = [...custodyToPick.options].find((o) => o.value && o.value.toLowerCase() === typed);
  custodyToPick.value = match ? match.value : "";
}

custodyToPick.addEventListener("change", () => {
  if (custodyToPick.value) custodyTo.value = custodyToPick.value;
});
custodyTo.addEventListener("input", syncPick);
// Signing in happens after load, so fill in the wallet when the form is used.
$("custodySection").addEventListener("focusin", () => {
  if ($("custodyWallet").hidden) fillTransferAddresses();
});
fillTransferAddresses();

$("recordShipment").onclick = () =>
  custody($("recordShipment"), async () => {
    const batch = batchIdFrom("custodyBatchId");
    const to = custodyTo.value.trim();
    if (!isAddress(to)) throw new Error("Choose a business, or enter the receiving wallet (0x followed by 40 characters).");
    const wallet = await walletOnDidLab();
    if (to.toLowerCase() === wallet.account.toLowerCase()) {
      throw new Error("Enter the wallet you're shipping to, not your own.");
    }
    const [from, receiver] = await Promise.all([whoIs(wallet.account), whoIs(to)]);
    const ok = confirm(
      "Ship " + batch.name + "?\n\n" +
      "From your wallet: " + (businessLine(from) || "You") + "\n" + wallet.account.toLowerCase() + "\n\n" +
      "To: " + (businessLine(receiver) || "A wallet not in the directory") + "\n" + to.toLowerCase() + "\n\n" +
      "Check the receiving wallet. The batch stays yours until they confirm."
    );
    if (!ok) {
      custodyStatus.textContent = "Cancelled. Nothing was recorded.";
      return;
    }
    await send({
      ...wallet,
      functionName: "recordShipment",
      args: [batch.id, to],
      status: custodyStatus,
      batchName: batch.name,
      done: "Shipment recorded: " + batch.name + ". It stays in your custody until the receiver confirms."
    });
  });

$("confirmReceipt").onclick = () =>
  custody($("confirmReceipt"), async () => {
    const batch = batchIdFrom("receiveBatchId");
    const wallet = await walletOnDidLab();
    const me = await whoIs(wallet.account);
    const ok = confirm(
      "Confirm you received " + batch.name + "?\n\n" +
      "Into your wallet: " + (businessLine(me) || "You") + "\n" + wallet.account.toLowerCase() + "\n\n" +
      "The batch moves into your custody."
    );
    if (!ok) {
      custodyStatus.textContent = "Cancelled. Nothing was recorded.";
      return;
    }
    await send({
      ...wallet,
      functionName: "confirmReceipt",
      args: [batch.id],
      status: custodyStatus,
      batchName: batch.name,
      done: "Received: " + batch.name + " is now in your custody."
    });
  });

$("recordDisposition").onclick = () =>
  custody($("recordDisposition"), async () => {
    const batch = batchIdFrom("closeBatchId");
    const kind = Number($("dispositionKind").value);
    if (!DISPOSITION_TEXT[kind]) throw new Error("Choose a final status.");
    if (!confirm("Record " + batch.name + " as \"" + DISPOSITION_TEXT[kind] + "\"? This can't be undone, and the batch can't be shipped or split afterward.")) return;
    const wallet = await walletOnDidLab();
    await send({
      ...wallet,
      functionName: "recordDisposition",
      args: [batch.id, kind],
      status: custodyStatus,
      batchName: batch.name,
      done: "Final status recorded: " + batch.name + " · " + DISPOSITION_TEXT[kind] + "."
    });
  });

// --- Split into lots ------------------------------------------------------

const splitStatus = $("splitStatus");
const splitEqual = $("splitEqual");
const splitCount = $("splitCount");
const splitWeights = $("splitWeights");
const splitLabels = $("splitLabels");

// Lot names mirror the contract's: "<batch>-L1" … "<batch>-Ln".
const lotName = (batchName, n) => batchName + "-L" + n;

// Whole pounds, with any remainder spread a pound at a time over the first
// lots: 1000 lbs into 3 lots is 334, 333, 333.
function equalWeights(total, n) {
  const base = total / BigInt(n);
  const extra = total % BigInt(n);
  return Array.from({ length: n }, (_, i) => base + (BigInt(i) < extra ? 1n : 0n));
}

const lotCount = () => Number(splitCount.value);
const validCount = (n) => Number.isInteger(n) && n >= 2 && n <= MAX_LOTS;
const typedWeights = () => splitWeights.value.split(",").map((w) => w.trim()).filter(Boolean);

// A batch's weight never changes, so each one is read once.
const batchWeights = new Map();
async function batchWeight(batch) {
  if (!batchWeights.has(batch.id)) {
    const [, weight] = await publicClient.readContract({
      address: beefSupplyChainAddress,
      abi,
      functionName: "getBatch",
      args: [batch.id]
    });
    batchWeights.set(batch.id, weight);
  }
  return batchWeights.get(batch.id);
}

// Equal weights: the lot count is yours and the weights box shows the
// result. Otherwise the weights are yours and the count follows them.
let previewRun = 0;
async function refreshSplitForm() {
  const equal = splitEqual.checked;
  splitWeights.disabled = equal;
  splitCount.disabled = !equal;
  $("splitWeightsHint").textContent = equal
    ? "Worked out from the batch weight. Clear Equal weights to set each lot yourself."
    : "Enter one weight per lot. They must add up to the batch weight.";
  if (!equal) {
    const n = typedWeights().length;
    if (n) splitCount.value = n;
    return;
  }
  const run = ++previewRun;
  let preview = "";
  try {
    const total = await batchWeight(batchIdFrom("splitBatchId"));
    const n = lotCount();
    if (validCount(n) && total >= BigInt(n)) preview = equalWeights(total, n).join(", ");
  } catch {
    // No batch ID yet, or no such batch: leave the box empty.
  }
  if (run === previewRun) splitWeights.value = preview;
}

let idTimer;
$("splitBatchId").addEventListener("input", () => {
  clearTimeout(idTimer);
  idTimer = setTimeout(refreshSplitForm, 300);
});
splitCount.addEventListener("input", refreshSplitForm);
splitEqual.addEventListener("change", refreshSplitForm);
splitWeights.addEventListener("input", refreshSplitForm);
// The dashboard's Split button fills in the batch ID without an input event.
$("splitSection").addEventListener("focusin", (e) => {
  if (e.target === splitCount) refreshSplitForm();
});

$("splitBatch").onclick = () =>
  custody(
    $("splitBatch"),
    async () => {
      const batch = batchIdFrom("splitBatchId");
      const equal = splitEqual.checked;
      const parts = typedWeights();
      const n = equal ? lotCount() : parts.length;
      if (!validCount(n)) throw new Error(LOT_COUNT_HINT);
      if (!equal && parts.some((w) => !/^[1-9]\d*$/.test(w))) {
        throw new Error("Enter a whole-number weight for each lot, separated by commas.");
      }
      if (new TextEncoder().encode(lotName(batch.name, n)).length > 31) {
        throw new Error(REVERT_MESSAGES.LotNameTooLong);
      }
      // Say what's wrong with the weights before the wallet is involved.
      const total = await batchWeight(batch);
      if (equal && total < BigInt(n)) {
        throw new Error(`${batch.name} weighs ${total} lbs, too little for ${n} lots.`);
      }
      const weights = equal ? equalWeights(total, n) : parts.map(BigInt);
      const sum = weights.reduce((a, b) => a + b, 0n);
      if (sum !== total) {
        throw new Error(`The lots add up to ${sum} lbs, but ${batch.name} weighs ${total} lbs.`);
      }
      const wallet = await walletOnDidLab();
      splitLabels.hidden = true;
      splitLabels.replaceChildren();
      const ok = await send({
        ...wallet,
        functionName: "splitBatch",
        args: [batch.id, weights],
        status: splitStatus,
        batchName: batch.name,
        done: `Split ${batch.name} into ${weights.length} lots: ${lotName(batch.name, 1)} to ${lotName(batch.name, weights.length)}.`
      });
      // Each new lot has its own ID, so it gets its own label. The old
      // label still opens the parent batch, which now lists its lots.
      if (ok) {
        const lots = weights.map((_, i) => lotName(batch.name, i + 1));
        splitLabels.replaceChildren(
          labelSheet(lots, { note: "Print a new label for each lot. The old label still opens " + batch.name + "." })
        );
        splitLabels.hidden = false;
      }
    },
    splitStatus,
    "This batch can't be split right now."
  );

// --- Recall --------------------------------------------------------------

const recallStatus = $("recallStatus");
const recallButton = $("recordRecall");
let preparedNotice = null;

recallButton.onclick = async () => {
  recallButton.disabled = true;
  let published = false;
  try {
    const batch = batchIdFrom("recallBatchId");
    const classification = Number($("recallClass").value);
    const picked = $("recallNoticeFile").files?.[0];
    if (!picked) throw new Error("Choose the recall notice (PDF).");
    if (!(picked.type === "application/pdf" || picked.name.toLowerCase().endsWith(".pdf"))) {
      throw new Error("The recall notice needs to be a PDF.");
    }
    const wallet = await walletOnDidLab();

    // Check with a placeholder fingerprint first: who may recall, and
    // whether the class escalates, don't depend on the notice.
    recallStatus.textContent = "Checking…";
    await publicClient.simulateContract({
      address: beefSupplyChainAddress,
      abi,
      functionName: "recordRecall",
      args: [batch.id, "0x" + "11".repeat(32), classification],
      account: wallet.account
    });

    const key = wallet.account.toLowerCase() + ":" + picked.name + ":" + picked.lastModified + ":" + picked.size;
    let bundle = preparedNotice?.key === key ? preparedNotice.bundle : null;
    if (!bundle) {
      bundle = await publishEncryptedForm({
        file: picked,
        account: wallet.account,
        onStatus: (text) => {
          recallStatus.textContent = text.startsWith("Sign to encrypt")
            ? "Approve in your wallet to secure the notice (no fee)."
            : text.startsWith("Sign to publish")
              ? "Approve in your wallet to upload the notice (no fee)."
              : "Uploading the notice…";
        },
        signMessage: (message) => wallet.walletClient.signMessage({ account: wallet.account, message })
      });
      preparedNotice = { key, bundle };
    }
    published = true;

    const ok = await send({
      ...wallet,
      functionName: "recordRecall",
      args: [batch.id, "0x" + bundle.ciphertextSha256, classification],
      status: recallStatus,
      batchName: batch.name,
      done: "Recall recorded: " + batch.name + ", Class " + ["I", "II", "III"][classification - 1] + "."
    });
    if (ok) {
      preparedNotice = null;
      api("/api/documents", {
        method: "POST",
        body: JSON.stringify({ kind: "recall", batchId: batch.name, bundle })
      })
        .then(refreshDashboard)
        .catch(() => {});
    }
  } catch (error) {
    if (isUserRejection(error)) {
      recallStatus.textContent = published
        ? "Cancelled. Your notice is uploaded; click Recall batch to finish."
        : "Cancelled. Nothing was recorded.";
    } else {
      recallStatus.textContent = explain(error, "This batch can't be recalled.");
    }
  } finally {
    recallButton.disabled = false;
  }
};
