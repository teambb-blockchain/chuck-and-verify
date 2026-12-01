import { Contract, encodeBytes32String } from "ethers";
import { provider } from "./blockchain";

// Every BeefSupplyChain deployment, newest first; the first is the one this
// app writes to. Mirrors BEEF_SUPPLY_CHAINS in frontend/public/chain.js
// (test/verify-core.test.js checks they match). After a redeploy, add the new
// contract at the top in both places.
export const DEPLOYMENTS = Object.freeze([
  { version: 5, address: "0x246aBEd6468b50AC58CE056E126810433AaBAbc9" },
  { version: 4, address: "0x7b9D401F1D62193b59e7b3d1C6dC6A5b7c7A4a49" },
  { version: 3, address: "0x35c56b125da5d3e8CBFbB0e3f87cEC8CCD96b3e0" },
  { version: 2, address: "0x903359014d55A25ED1d4a8DCA6740dd30A90448a" },
  { version: 1, address: "0x20bA1c398CD59b05dA4427162bdA7F26d5AB802e" },
]);

const GET_BATCH = [
  "function getBatch(bytes32 batchId) view returns (address, uint256, address, address, bool, bool, bytes32, bool, bytes32, uint8)",
  "error BatchNotFound()",
];

const isNotFound = (error) =>
  error?.revert?.name === "BatchNotFound" || /BatchNotFound/.test(String(error?.shortMessage || error?.message || ""));

// The newest earlier contract that already used this ID, or null. Each
// redeploy starts empty, so the current contract would accept a reused ID as
// a second batch under the same name (BSC-12). A failed read throws: a reuse
// can't be ruled out.
export async function earlierUseOf(name) {
  const id = encodeBytes32String(name);
  for (const { version, address } of DEPLOYMENTS.slice(1)) {
    try {
      await new Contract(address, GET_BATCH, provider).getBatch(id);
      return version;
    } catch (error) {
      if (!isNotFound(error)) throw new Error("Couldn't check earlier records for this batch ID. Try again.");
    }
  }
  return null;
}

export function earlierUseMessage(name, version) {
  return `${name} was already used for a batch in an earlier version of Chuck and Verify (version ${version}). Choose another batch ID.`;
}
