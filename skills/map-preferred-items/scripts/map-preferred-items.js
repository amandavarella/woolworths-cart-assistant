#!/usr/bin/env node
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { loadConfig, ensureOutputDir } from "../../../src/config.js";
import { loadPreferred, matchPreferred, isStrongMatch, loadIgnore, ignoreReason } from "../../../src/preferences.js";
import { loadMustBuy, mustBuyPlanEntry } from "../../../src/must-buy.js";

/**
 * Skill: map-preferred-items
 *
 * Pure local logic — no browser. Reads every available item-source hand-off
 * file (Clove and/or AnyList), maps each ingredient to your preferred
 * Woolworths product (or marks it for a generic fallback search), merges and
 * de-duplicates the sources, adds the must-buy items, and writes a single
 * shopping plan for the cart skill to execute.
 */
export async function run(cfg = loadConfig()) {
  ensureOutputDir(cfg);

  // Item sources, in priority order. The first source to resolve a given
  // product "wins" when de-duplicating across lists.
  const sources = [
    { source: "clove", file: cfg.cloveItemsFile },
    { source: "anylist", file: cfg.anylistItemsFile },
  ].filter((s) => fs.existsSync(s.file));

  // Products added to every plan regardless of the sources above.
  const mustBuy = loadMustBuy(cfg.mustBuyFile);

  if (!sources.length && !mustBuy.length) {
    throw new Error(
      `No item sources found. Run get-clove-items and/or get-anylist-items first ` +
        `(expected ${cfg.cloveItemsFile} or ${cfg.anylistItemsFile}), ` +
        `or list must-buy items in ${cfg.mustBuyFile}.`
    );
  }

  const preferred = loadPreferred(cfg.preferredFile);
  console.log(`Loaded ${preferred.length} preferred items from ${cfg.preferredFile}`);

  const ignore = loadIgnore(cfg.ignoreFile);
  const ignoreRules = ignore.names.length + ignore.categories.length;
  if (ignoreRules) {
    console.log(
      `Loaded ${ignoreRules} ignore rule(s) from ${cfg.ignoreFile} ` +
        `(${ignore.names.length} item(s), ${ignore.categories.length} category(ies))`
    );
  }

  const plan = [];
  const ignored = [];
  const seen = new Set(); // de-dupe identical search targets across sources

  // Must-buy items go in first so they win over a duplicate from AnyList or
  // Clove. If a list item was matched to the wrong product, fixing it by hand
  // in the plan then cannot remove the must-buy product with it.
  if (mustBuy.length) {
    console.log(`\nAdding ${mustBuy.length} must-buy item(s) from ${cfg.mustBuyFile}...`);
    for (const item of mustBuy) {
      const { entry, missing } = mustBuyPlanEntry(item, preferred);
      for (const n of missing) {
        console.log(`  ! "${n}" is not in ${cfg.preferredFile}; using that name anyway`);
      }
      const names = [entry.exactName, ...(entry.alternatives || [])];
      if (names.some((n) => seen.has(`preferred|${n.toLowerCase()}`))) {
        console.log(`  • "${entry.exactName}" → listed twice in must-buy, skipping duplicate`);
        continue;
      }
      for (const n of names) seen.add(`preferred|${n.toLowerCase()}`);
      const fallback = entry.alternatives ? `, else ${entry.alternatives.join(", else ")}` : "";
      console.log(`  • must-buy: ${entry.exactName}${fallback} ×${entry.quantity}${entry.strict ? " (exact match only)" : ""}`);
      plan.push(entry);
    }
  }

  for (const { source, file } of sources) {
    const { items } = JSON.parse(fs.readFileSync(file, "utf8"));
    console.log(`\nMapping ${items.length} item(s) from ${source}...`);

    for (const it of items) {
      const reason = ignoreReason(it, ignore);
      if (reason) {
        const why =
          reason.kind === "category"
            ? `in ignored category "${reason.category}"`
            : `on ignore list ("${reason.entry}")`;
        console.log(`  • "${it.name}" → ${why}, skipping`);
        ignored.push({
          source,
          name: it.name,
          ingredient: it.full,
          reason: reason.kind,
          rule: reason.entry,
        });
        continue;
      }
      const match = matchPreferred(it.name, preferred);
      const strong = isStrongMatch(match, it.name);
      const entry = {
        source,
        ingredient: it.full,
        name: it.name,
        mode: strong ? "preferred" : "fallback",
        term: strong ? match.product : it.name,
        exactName: strong ? match.product : null,
        strict: strong ? !!match.strict : false,
      };

      // De-dupe so the same product from two lists isn't added twice.
      const dedupeKey = `${entry.mode}|${(entry.exactName || entry.term).toLowerCase()}`;
      if (seen.has(dedupeKey)) {
        const already = plan.find(
          (p) => `${p.mode}|${(p.exactName || p.term).toLowerCase()}` === dedupeKey ||
            (p.alternatives || []).some((n) => `preferred|${n.toLowerCase()}` === dedupeKey)
        );
        const by = already && already.source === "must-buy" ? "a must-buy item" : "already planned";
        console.log(`  • "${it.name}" → ${by} (${entry.term}), skipping duplicate`);
        continue;
      }
      seen.add(dedupeKey);

      console.log(
        strong
          ? `  • "${it.name}" → preferred: ${match.product}${match.strict ? " (strict — exact match only)" : ""}`
          : `  • "${it.name}" → no preferred match, will search generically`
      );
      plan.push(entry);
    }
  }

  const sourceNames = [...sources.map((s) => s.source), ...(mustBuy.length ? ["must-buy"] : [])];
  const payload = {
    mappedAt: new Date().toISOString(),
    sources: sourceNames,
    count: plan.length,
    ignoredCount: ignored.length,
    ignored,
    plan,
  };
  fs.writeFileSync(cfg.shoppingPlanFile, JSON.stringify(payload, null, 2));
  console.log(
    `\nWrote shopping plan (${plan.length} item(s) from ${sourceNames.join(" + ")}) to ${cfg.shoppingPlanFile}`
  );
  if (ignored.length) {
    console.log(`Ignored ${ignored.length} item(s): ${ignored.map((i) => i.name).join(", ")}`);
  }

  return payload;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run().catch((err) => {
    console.error("\nError:", err.message);
    process.exit(1);
  });
}
