#!/usr/bin/env node
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { loadConfig, ensureOutputDir } from "../../../src/config.js";
import {
  connectToList,
  entriesFromPaste,
  entriesFromMustBuy,
  planListAdditions,
  applyListAdditions,
} from "../../../src/anylist.js";
import { loadMustBuy } from "../../../src/must-buy.js";
import { translateNonEnglishItems, toAustralianEnglish } from "../../../src/translate.js";

/**
 * Skill: add-to-anylist
 *
 * Reads a pasted grocery list (Clove style), splits each line into item name
 * and quantity, localizes names to Australian English, and adds them to your
 * AnyList list. Optionally also adds the must-buy products. Skips names that
 * are already unchecked on the list, and unchecks (with the new quantity) any
 * that are crossed off. `--dry-run` reads the list but writes nothing.
 *
 * Usage:
 *   node skills/add-to-anylist/scripts/add-to-anylist.js [file | -] [--must-buy] [--dry-run]
 *
 * Input: the file given, or stdin when the argument is "-", or
 * ANYLIST_ADD_FILE (default ./anylist-add.txt).
 */

export function parseArgs(argv) {
  const opts = { input: null, dryRun: false, mustBuy: false };
  for (const arg of argv) {
    if (arg === "--dry-run" || arg === "-n") opts.dryRun = true;
    else if (arg === "--must-buy") opts.mustBuy = true;
    else if (arg === "-" || !arg.startsWith("-")) opts.input = arg;
    else throw new Error(`Unknown option "${arg}". Use [file | -] [--must-buy] [--dry-run].`);
  }
  return opts;
}

async function readInput(cfg, opts) {
  if (opts.input === "-") {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return { text: Buffer.concat(chunks).toString("utf8"), from: "stdin" };
  }
  const file = opts.input || cfg.anylistAddFile;
  if (!fs.existsSync(file)) {
    if (!opts.input && opts.mustBuy) return { text: "", from: `${file} (missing, must-buy only)` };
    throw new Error(
      `Input file "${file}" not found. Paste your list into it ` +
        `(see anylist-add.example.txt), pass a file path, or pipe it in with "-".`
    );
  }
  return { text: fs.readFileSync(file, "utf8"), from: file };
}

const describe = (e) => `${e.name}${e.quantity ? ` (${e.quantity})` : ""}`;

export async function run(cfg = loadConfig(), opts = {}) {
  const { text, from } = await readInput(cfg, opts);
  console.log(`Reading items from ${from}...`);
  let entries = entriesFromPaste(text);

  // Localize names (Portuguese / US English → Australian English). The
  // quantity is kept as pasted; only the name changes.
  if (cfg.autoTranslate) {
    entries = await translateNonEnglishItems(entries, { log: (msg) => console.log(msg) });
  } else {
    entries = entries.map((e) => ({ ...e, name: toAustralianEnglish(e.name) }));
  }

  if (opts.mustBuy) {
    const mustBuy = entriesFromMustBuy(loadMustBuy(cfg.mustBuyFile));
    console.log(`Adding ${mustBuy.length} must-buy product(s) from ${cfg.mustBuyFile}.`);
    entries = entries.concat(mustBuy);
  }

  if (!entries.length) {
    console.log("Nothing to add.");
    return { entries: [], results: [] };
  }

  const listName = cfg.anylistListName;
  let results;
  if (opts.dryRun) {
    console.log(`\nDRY RUN: nothing is written to AnyList list "${listName}".`);
    let listItems = null;
    if (cfg.anylistEmail && cfg.anylistPassword) {
      const { any, list } = await connectToList(cfg);
      listItems = list.items;
      try {
        any.teardown();
      } catch {
        /* ignore teardown errors */
      }
    } else {
      console.log("(No AnyList credentials, so the list was not read and every item shows as an add.)");
    }
    results = planListAdditions(entries, listItems || []).map((step) => ({ ...step, status: "planned" }));
  } else {
    console.log(`\nWriting to AnyList list "${listName}"...`);
    results = await applyListAdditions(cfg, entries, { log: (msg) => console.log(msg) });
  }

  const labels = {
    add: opts.dryRun ? "would add" : "added",
    uncheck: opts.dryRun ? "would uncheck" : "unchecked",
    skip: "skip, already on the list",
    duplicate: "skip, repeated in the input",
  };
  console.log("\n========== SUMMARY ==========");
  for (const r of results) {
    let line = `  [${labels[r.action]}] ${describe(r.entry)}`;
    if (r.entry.originalName) line += `  (pasted as "${r.entry.originalName}")`;
    if (r.action === "skip" && r.existing?.quantity) line += `  (list has ${r.existing.quantity})`;
    if (r.status === "replaced") line += "  (replaced to set the quantity)";
    if (!opts.dryRun && r.action !== "skip" && r.action !== "duplicate") {
      line += r.verified
        ? "  ✓ verified"
        : `  ✗ read back as ${JSON.stringify(r.readBack)}`;
    }
    console.log(line);
  }
  const count = (a) => results.filter((r) => r.action === a).length;
  console.log(
    `\n${count("add")} to add, ${count("uncheck")} to uncheck, ` +
      `${count("skip") + count("duplicate")} skipped.`
  );
  const unverified = results.filter((r) => !opts.dryRun && r.verified === false);
  if (unverified.length) {
    console.log(`WARNING: ${unverified.length} item(s) did not read back as expected (marked ✗ above).`);
  }

  ensureOutputDir(cfg);
  const payload = {
    ranAt: new Date().toISOString(),
    dryRun: !!opts.dryRun,
    list: listName,
    results: results.map(({ action, status, entry, existing, readBack, verified }) => ({
      action,
      status,
      name: entry.name,
      quantity: entry.quantity || null,
      source: entry.source,
      pasted: entry.originalFull || entry.full,
      existingQuantity: existing ? existing.quantity ?? null : undefined,
      readBack,
      verified,
    })),
  };
  fs.writeFileSync(cfg.anylistAddResultsFile, JSON.stringify(payload, null, 2));
  console.log(`Wrote ${cfg.anylistAddResultsFile}`);
  return payload;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error("Error:", err.message);
    process.exit(1);
  }
  run(loadConfig(), opts)
    .then((payload) => {
      if (payload.results?.some((r) => r.verified === false)) process.exitCode = 2;
    })
    .catch((err) => {
      console.error("\nError:", err.message);
      process.exit(1);
    });
}
