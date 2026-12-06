import fs from "node:fs";

/**
 * Must-buy items: products added to every shopping plan, whether or not they
 * appear on AnyList or Clove.
 *
 * File format (one entry per line, `#` comments and blank lines ignored):
 *
 *   <exact product name> [|| <fallback product name> ...] [| <quantity>]
 *
 * The name should be written exactly as it appears in preferred-items.txt.
 * Fallbacks separated by `||` are tried in order when the first product is not
 * available, for example:
 *
 *   Organic Strawberry Punnet 250g || Strawberries Punnet 250g | 2
 *
 * The quantity is a positive whole number and defaults to 1.
 */

/**
 * Parse one must-buy line into { name, alternatives, quantity }, or null if it
 * is empty. `name` is the first choice; `alternatives` are the fallbacks.
 */
export function parseMustBuyLine(line) {
  const t = line.trim();
  if (!t || t.startsWith("#")) return null;
  // The quantity is the part after the last single "|" (not part of "||").
  const qtyMatch = t.match(/(?<!\|)\|(?!\|)([^|]*)$/);
  const namesPart = qtyMatch ? t.slice(0, qtyMatch.index) : t;
  const rawQty = qtyMatch ? qtyMatch[1].trim() : "";
  const names = namesPart.split("||").map((s) => s.trim()).filter(Boolean);
  if (!names.length) return null;
  const [rawName, ...alternatives] = names;
  let quantity = 1;
  if (rawQty) {
    const n = Number(rawQty);
    if (!Number.isInteger(n) || n < 1) {
      throw new Error(`Invalid quantity "${rawQty}" for must-buy item "${rawName}" (use a whole number of 1 or more).`);
    }
    quantity = n;
  }
  return { name: rawName, alternatives, quantity };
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
 * `quantity` is used as-is by the cart skill (still capped by MAX_QTY and the
 * CART_MAX_QTY guardrail). With fallbacks, `alternatives` lists the products to
 * try in order when `exactName` is not available.
 */
export function mustBuyPlanEntry(item, preferredList = []) {
  const find = (n) => preferredList.find((p) => p.name.toLowerCase() === n.toLowerCase());
  const match = find(item.name);
  const product = match ? match.name : item.name;
  const alternatives = (item.alternatives || []).map((n) => (find(n) ? find(n).name : n));
  return {
    entry: {
      source: "must-buy",
      ingredient: product,
      name: product,
      mode: "preferred",
      term: product,
      exactName: product,
      // With fallbacks, each product is matched exactly so a fallback is used
      // instead of a loose substitute for the first choice.
      strict: alternatives.length ? true : match ? !!match.strict : false,
      ...(alternatives.length ? { alternatives } : {}),
      quantity: item.quantity,
    },
    inPreferred: !!match,
    missing: [item.name, ...(item.alternatives || [])].filter((n) => !find(n)),
  };
}
