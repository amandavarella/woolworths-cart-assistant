#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import { loadConfig } from "../../../src/config.js";
import { launchBrowser, ensureLoggedIn } from "../../../src/browser.js";
import {
  WOOLWORTHS_LOGIN_URL,
  isWoolworthsLoggedIn,
  capTrolleyQuantities,
} from "../../../src/woolworths.js";

/** Print the outcome of a cart quantity review. */
export function reportCap(review) {
  if (!review) return;
  console.log(`\nCart quantity guardrail (max ${review.maxPerItem} per item):`);
  if (review.error) {
    console.log(`  ⚠ Could not review the cart: ${review.error}. Check quantities by hand before ordering.`);
    return;
  }
  if (!review.capped.length && !review.failed.length) {
    console.log(`  ✓ All ${review.checked} cart line(s) are within the limit.`);
  }
  for (const c of review.capped) console.log(`  ↓ ${c.name}: ${c.from} → ${c.to}`);
  for (const f of review.failed) {
    console.log(`  ⚠ ${f.name}: still ${f.to ?? f.from}, could not lower it. Fix it in the cart before ordering.`);
  }
}

/**
 * Run the cart quantity guardrail on its own: every line in the Woolworths
 * cart is lowered to at most CART_MAX_QTY.
 */
export async function run(cfg = loadConfig()) {
  const context = await launchBrowser(cfg);
  try {
    const page = await context.newPage();
    await ensureLoggedIn(page, {
      url: cfg.wwUrl,
      name: "Woolworths",
      isLoggedIn: isWoolworthsLoggedIn,
      loginUrl: WOOLWORTHS_LOGIN_URL,
      headless: cfg.headless,
    });
    const review = await capTrolleyQuantities(page, cfg.cartMaxQty);
    reportCap(review);
    return review;
  } finally {
    await context.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run().catch((err) => {
    console.error("\nError:", err.message);
    process.exit(1);
  });
}
