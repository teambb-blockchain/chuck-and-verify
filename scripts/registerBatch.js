
const hre = require("hardhat");
const { requireBatchId } = require("../server/batchId");

const SUPPLY_CHAIN_ADDRESS =
  "0x246aBEd6468b50AC58CE056E126810433AaBAbc9";

async function main() {
  const [wallet] = await hre.ethers.getSigners();
  const network = await hre.ethers.provider.getNetwork();

  if (network.chainId !== 252501n) {
    throw new Error("Wrong network. Expected DIDLab 252501.");
  }

  const supplyChain = await hre.ethers.getContractAt(
    "BeefSupplyChain",
    SUPPLY_CHAIN_ADDRESS
  );

  const batchId = hre.ethers.encodeBytes32String(requireBatchId("BEEF-001"));
  const weightLbs = 500;
  // Use-by date: USE_BY_DAYS from now (default 14). Fresh beef is usually
  // days to a few weeks; the contract caps it at two years.
  const useByDays = Number(process.env.USE_BY_DAYS || 14);
  const useBy = Math.floor(Date.now() / 1000) + Math.round(useByDays * 86400);

  console.log("Registering batch: BEEF-001");
  console.log("Processor:", wallet.address);
  console.log("Weight:", weightLbs, "lbs");
  console.log("Use by:", new Date(useBy * 1000).toISOString().slice(0, 10));

  // Check whether the batch already exists.
  try {
    const existing = await supplyChain.getBatch(batchId);
    console.log("Batch already registered.");
    console.log("Existing weight:", existing.weightLbs.toString());
    return;
  } catch (error) {
    // Only proceed if the contract reports BatchNotFound.
    const data =
      error.data ||
      error.error?.data ||
      error.info?.error?.data;

    if (!data) throw error;

    const decoded = supplyChain.interface.parseError(data);

    if (!decoded || decoded.name !== "BatchNotFound") {
      throw error;
    }
  }

  // Submit the transaction.
  const tx = await supplyChain["registerBatch(bytes32,uint256,uint64)"](batchId, weightLbs, useBy);
  console.log("Registration TX:", tx.hash);

  const receipt = await tx.wait();

  if (receipt.status !== 1) {
    throw new Error("Batch registration failed.");
  }

  console.log("Transaction confirmed in block:", receipt.blockNumber);

  // Read the batch directly from the blockchain.
  const batch = await supplyChain.getBatch(batchId);

  console.log("Batch ID: BEEF-001");
  console.log("Weight:", batch.weightLbs.toString(), "lbs");
  console.log("Current holder:", batch.currentHolder);
  console.log("Inspected:", batch.inspected);
  console.log("Recalled:", batch.recalled);
  console.log("Batch registration completed successfully!");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
