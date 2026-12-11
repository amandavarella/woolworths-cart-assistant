import "dotenv/config";
import fs from "node:fs";
import path from "node:path";

/**
 * Shared configuration for every skill.
 *
 * Each skill script is a standalone Node entry point, so they all load the same
 * environment-driven config from here instead of duplicating the parsing.
 */
export function loadConfig() {
  const outputDir = path.resolve(process.env.OUTPUT_DIR || "./output");
  return {
    profileDir: process.env.PROFILE_DIR || "./.browser-profile",
    headless: String(process.env.HEADLESS || "false").toLowerCase() === "true",
    channel: process.env.BROWSER_CHANNEL || "chrome",
    // How Clove items are collected. The Clove website is no longer live, so
    // the default is "paste": you paste your Clove list into a text file
    // (cloveListFile) and the skill parses it. Set CLOVE_MODE=web to re-enable
    // the (still present) browser scraper.
    cloveMode: (process.env.CLOVE_MODE || "paste").toLowerCase(),
    cloveUrl: process.env.CLOVE_URL || "https://clove.kitchen/groceries",
    // Text file you paste your Clove ingredients into (one per line) when
    // running in the default "paste" mode.
    cloveListFile: process.env.CLOVE_LIST_FILE || "./clove-list.txt",
    // Automatically translate non-English ingredient names (e.g. Portuguese)
    // to English before preferred-item matching and Woolworths search, using
    // a free translation service (no API key). Set to "false" to disable.
    autoTranslate: String(process.env.AUTO_TRANSLATE ?? "true").toLowerCase() !== "false",
    // AnyList is read via its (unofficial) API using email/password — no
    // browser. Credentials come from .env; an encrypted token cache speeds up
    // later logins.
    anylistEmail: process.env.ANYLIST_EMAIL || null,
    anylistPassword: process.env.ANYLIST_PASSWORD || null,
    anylistCredentialsFile: process.env.ANYLIST_CREDENTIALS_FILE || "./.anylist_credentials",
    // Name of the AnyList list to read. Defaults to "Groceries"; override via
    // ANYLIST_LIST_NAME.
    anylistListName: process.env.ANYLIST_LIST_NAME || "Groceries",
    // Default input for the add-to-anylist skill: a pasted grocery list to
    // add to the AnyList list. Git-ignored.
    anylistAddFile: process.env.ANYLIST_ADD_FILE || "./anylist-add.txt",
    wwUrl: process.env.WOOLWORTHS_URL || "https://www.woolworths.com.au",
    // A specific Woolworths order to sync preferred items from. Accepts either
    // a bare order id (ORDER_ID) or a full order URL (ORDER_URL). When neither
    // is set, the sync-preferred-from-order skill uses your latest order.
    orderId:
      process.env.ORDER_ID ||
      (process.env.ORDER_URL && (process.env.ORDER_URL.match(/(\d{5,})/) || [])[1]) ||
      null,
    preferredFile: process.env.PREFERRED_ITEMS_FILE || "./preferred-items.txt",
    // Items to drop from any source (Clove/AnyList) before mapping — never
    // mapped to a product and never added to the cart.
    ignoreFile: process.env.IGNORE_ITEMS_FILE || "./ignore-items.txt",
    // Products added to every shopping plan, whether or not a source lists
    // them. Optional: a missing file means no must-buy items.
    mustBuyFile: process.env.MUST_BUY_ITEMS_FILE || "./must-buy-items.txt",
    maxQty: Number(process.env.MAX_QTY || 12),
    // Guardrail: after adding items, every line in the Woolworths cart (added
    // by this run or not) is lowered to at most this quantity.
    cartMaxQty: Number(process.env.CART_MAX_QTY || 4),
    limit: process.env.LIMIT ? Number(process.env.LIMIT) : null,
    outputDir,
    // Hand-off files shared between skills.
    cloveItemsFile: path.join(outputDir, "clove-items.json"),
    anylistItemsFile: path.join(outputDir, "anylist-items.json"),
    shoppingPlanFile: path.join(outputDir, "shopping-plan.json"),
    resultsFile: path.join(outputDir, "results.json"),
    anylistAddResultsFile: path.join(outputDir, "anylist-add-results.json"),
  };
}

/** Ensure the output directory exists before a skill writes its hand-off file. */
export function ensureOutputDir(cfg) {
  fs.mkdirSync(cfg.outputDir, { recursive: true });
}
