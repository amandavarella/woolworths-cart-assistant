import fs from "node:fs";

/**
 * Must-buy items: products added to every shopping plan, whether or not they
 * appear on AnyList or Clove.
 *
 * File format (one entry per line, `#` comments and blank lines ignored):
 *
 *   <exact preferred product name> [| <quantity>]
 *
 * The name should be written exactly as it appears in preferred-items.txt.
 * The quantity is a positive whole number and defaults to 1.
 */

/** Parse one must-buy line into { name, quantity }, or null if it is empty. */
export function parseMustBuyLine(line) {
  const t = line.trim();
  if (!t || t.startsWith("#")) return null;
  const [rawName, rawQty] = t.split("|").map((s) => s.trim());
  if (!rawName) return null;
  let quantity = 1;
  if (rawQty) {
    const n = Number(rawQty);
    if (!Number.isInteger(n) || n < 1) {
      throw new Error(`Invalid quantity "${rawQty}" for must-buy item "${rawName}" (use a whole number of 1 or more).`);
    }
    quantity = n;
  }
  return { name: rawName, quantity };
}

/**
 * Load the must-buy list. A missing file is not an error: the feature is
 * optional, so an empty list is returned. Duplicate names (case-insensitive)
 * keep the first entry.
 */
export function loadMustBuy(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return [];
  const seen = new Set();
  const items = [];
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const parsed = parseMustBuyLine(line);
    if (!parsed) continue;
    const key = parsed.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(parsed);
  }
  return items;
}

/**
 * Turn a must-buy entry into a shopping-plan entry in `preferred` mode.
 *
 * `preferredList` is the output of loadPreferred(). The entry takes the
 * preferred line's exact spelling and its `strict` flag when the name is found
 * there; `inPreferred` reports whether it was.
 *
 * The cart skill estimates quantity from the `ingredient` text, so a quantity
 * above 1 is written as "<n> packets <product>", which it reads as n packs.
 * The explicit `quantity` field carries the same number for anything that
 * reads it directly.
 */
export function mustBuyPlanEntry(item, preferredList = []) {
  const match = preferredList.find((p) => p.name.toLowerCase() === item.name.toLowerCase());
  const product = match ? match.name : item.name;
  return {
    entry: {
      source: "must-buy",
      ingredient: item.quantity > 1 ? `${item.quantity} packets ${product}` : product,
      name: product,
      mode: "preferred",
      term: product,
      exactName: product,
      strict: match ? !!match.strict : false,
      quantity: item.quantity,
    },
    inPreferred: !!match,
  };
}
