/**
 * AnyList integration via its (unofficial, reverse-engineered) API.
 *
 * Uses the `anylist` package (https://github.com/kevdliu/anylist) to log in
 * with your email/password and read a list's items directly — no browser, no
 * scraping. The encrypted token cache (see `credentialsFile`) means only the
 * first call performs a full login.
 *
 * Items are returned in the same shape as the Clove extractor so the two
 * sources are interchangeable downstream: `{ full, name }` per item. AnyList
 * items are usually just a product name (optionally with a quantity), so:
 *   - `name` is the bare item name (used for preferred-item matching),
 *   - `full` includes the quantity when AnyList has one (e.g. "2 milk"), and
 *   - `category` is the AnyList category the item is filed under (e.g.
 *     "produce", "officeworks"), which the ignore list can match on so a whole
 *     non-grocery aisle can be skipped.
 */
import AnyList from "anylist";
import { parsePastedIngredients, splitAmountFromLine } from "./clove.js";

const normalise = (s) => (s || "").replace(/\s+/g, " ").trim();

/**
 * Log into AnyList and return the client plus the list named by
 * cfg.anylistListName (default "Groceries"). Call `any.teardown()` when done
 * so the process can exit.
 *
 * @param {object} cfg loaded config (needs anylistEmail/Password, list name)
 * @returns {Promise<{any: AnyList, list: object}>}
 */
export async function connectToList(cfg) {
  if (!cfg.anylistEmail || !cfg.anylistPassword) {
    throw new Error(
      "AnyList credentials missing. Set ANYLIST_EMAIL and ANYLIST_PASSWORD in .env."
    );
  }

  const any = new AnyList({
    email: cfg.anylistEmail,
    password: cfg.anylistPassword,
    credentialsFile: cfg.anylistCredentialsFile || undefined,
  });

  try {
    await any.login();
    const list = await loadList(any, cfg.anylistListName);
    return { any, list };
  } catch (err) {
    teardown(any);
    throw err;
  }
}

/** (Re)load every list from the API and return the named one. */
async function loadList(any, listName = "Groceries") {
  await any.getLists();
  const name = listName || "Groceries";
  const list = any.getListByName(name);
  if (!list) {
    const available = (any.lists || []).map((l) => l.name).filter(Boolean);
    throw new Error(
      `AnyList list "${name}" not found.` +
        (available.length ? ` Available lists: ${available.join(", ")}.` : "")
    );
  }
  return list;
}

/** Close the websocket/HTTP client so the process can exit cleanly. */
function teardown(any) {
  try {
    any.teardown();
  } catch {
    /* ignore teardown errors */
  }
}

/**
 * Log into AnyList, read the named list, and return its unchecked items.
 *
 * @param {object} cfg loaded config (needs anylistEmail/Password, list name)
 * @returns {Promise<Array<{full: string, name: string, category: string|null}>>}
 */
export async function fetchItems(cfg) {
  const { any, list } = await connectToList(cfg);

  try {
    const seen = new Set();
    const items = [];
    for (const it of list.items || []) {
      if (it.checked) continue; // skip crossed-off items
      const name = normalise(it.name);
      if (!name) continue;
      const qty = normalise(String(it.quantity ?? ""));
      const full = qty ? `${qty} ${name}` : name;
      const category = normalise(it.categoryMatchId || "").toLowerCase() || null;

      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ full, name, category });
    }

    return items;
  } finally {
    teardown(any);
  }
}

// ---------------------------------------------------------------------------
// Writing to AnyList (used by the add-to-anylist skill)
// ---------------------------------------------------------------------------

// Unit words in a pasted amount rewritten to the short form AnyList shows.
// Mostly Portuguese, so "800 gramas" becomes "800 g".
const AMOUNT_UNIT_MAP = new Map([
  ["grama", "g"], ["gramas", "g"], ["gram", "g"], ["grams", "g"], ["gs", "g"],
  ["quilo", "kg"], ["quilos", "kg"],
  ["xícara", "cup"], ["xicara", "cup"], ["xícaras", "cups"], ["xicaras", "cups"],
  ["copo", "cup"], ["copos", "cups"],
  ["tablespoon", "tbsp"], ["tablespoons", "tbsp"],
  ["teaspoon", "tsp"], ["teaspoons", "tsp"],
]);

/**
 * Tidy a pasted amount for AnyList's quantity field: collapse spaces, shorten
 * unit words ("gramas" → "g"), and turn Portuguese spoon measures into
 * tbsp/tsp ("2 colheres (sopa)" → "2 tbsp", "1 colher (chá)" → "1 tsp").
 */
export function normaliseAmount(amount) {
  let s = normalise(amount);
  if (!s) return "";
  s = s
    .replace(/\bcolher(?:es)?\s*\(sopa\)s?/giu, "tbsp")
    .replace(/\bcolher(?:es)?\s*\((?:chá|cha)\)s?/giu, "tsp");
  return s
    .split(" ")
    .map((tk) => AMOUNT_UNIT_MAP.get(tk.toLowerCase()) || tk)
    .join(" ");
}

/**
 * Turn a pasted grocery list (Clove style) into entries to add to AnyList.
 * Section headers, blank lines, and `#` comments are dropped by the Clove
 * paste parser; each remaining line is split into name and quantity, e.g.
 * "- 80 g baby spinach" → { name: "baby spinach", quantity: "80 g" }.
 * Names are not translated here (see translateNonEnglishItems).
 */
export function entriesFromPaste(text) {
  return parsePastedIngredients(text).map(({ full }) => {
    const { amount, name } = splitAmountFromLine(full);
    return { source: "paste", full, name, quantity: normaliseAmount(amount) };
  });
}

/**
 * Turn must-buy entries (from loadMustBuy) into AnyList entries: the first
 * product before any "||", with its "| n" quantity. A quantity of 1 is left
 * blank so the list does not show a redundant "1".
 */
export function entriesFromMustBuy(mustBuy) {
  return mustBuy.map((m) => ({
    source: "must-buy",
    full: m.name,
    name: m.name,
    quantity: m.quantity > 1 ? String(m.quantity) : "",
  }));
}

const sameName = (a, b) => normalise(a).toLowerCase() === normalise(b).toLowerCase();

/**
 * Decide what to do with each wanted entry against the list's current items,
 * without writing anything. Names are compared case-insensitively.
 *
 *   - "skip":    an unchecked item with that name is already on the list
 *   - "uncheck": only a checked (crossed-off) item exists; it will be
 *                unchecked and given the new quantity
 *   - "add":     nothing with that name exists; a new item is added
 *   - "duplicate": the same name appeared earlier in the input
 *
 * @param {Array<{name: string, quantity?: string}>} entries
 * @param {Array<object>} listItems AnyList Item objects (list.items)
 * @returns {Array<{action: string, entry: object, existing?: object}>}
 */
export function planListAdditions(entries, listItems = []) {
  const seen = new Set();
  return entries.map((entry) => {
    const key = normalise(entry.name).toLowerCase();
    if (seen.has(key)) return { action: "duplicate", entry };
    seen.add(key);
    const matches = listItems.filter((it) => sameName(it.name, entry.name));
    const unchecked = matches.find((it) => !it.checked);
    if (unchecked) return { action: "skip", entry, existing: unchecked };
    if (matches.length) return { action: "uncheck", entry, existing: matches[0] };
    return { action: "add", entry };
  });
}

/**
 * The quantity fields AnyList stored for an item, from the raw response of the
 * last getLists() call. `structured` is `quantityPb.amount` (what new items
 * get and what the library reads first); `legacy` is `deprecatedQuantity`.
 */
function storedQuantity(any, list, itemId) {
  const rawList = (any._userData?.shoppingListsResponse?.newLists || []).find(
    (l) => l.identifier === list.identifier
  );
  const raw = rawList && (rawList.items || []).find((i) => i.identifier === itemId);
  if (!raw) return null;
  return { structured: raw.quantityPb?.amount ?? null, legacy: raw.deprecatedQuantity ?? null };
}

/**
 * True when the item's stored quantity is `wanted`. Checks the structured
 * `quantityPb.amount` field when the raw response is available, since that is
 * the field a legacy-only write leaves behind; otherwise the library getter.
 */
function quantityStuck(any, list, item, wanted) {
  const want = normalise(wanted || "");
  const stored = storedQuantity(any, list, item.identifier);
  if (stored) return normalise(stored.structured || (want ? "" : stored.legacy || "")) === want;
  return normalise(String(item.quantity ?? "")) === want;
}

/**
 * Add `entries` to the list and verify the result by reading the list back
 * from the API. The plan is made with planListAdditions against the list as
 * it is at write time, so de-duplication uses fresh data.
 *
 * Quantity on an existing item: the library's `item.quantity = x; save()`
 * sends AnyList's legacy "set-list-item-quantity" operation. When the item
 * already carries a structured quantity (`quantityPb.amount`, which newer
 * AnyList clients write and the library reads first), that older value can
 * win on read-back, so the new quantity looks lost. After writing, the list is
 * read again and the raw `quantityPb.amount` is checked. An unchecked item
 * whose quantity did not land there is replaced: the old item is removed and
 * a new one is added with the same name, details, and category, which writes
 * the quantity as `quantityPb.amount` the same way a new item does. An entry
 * with no quantity leaves the existing item's quantity as it was.
 *
 * Each returned result gains `status`: "added", "unchecked", "replaced", or
 * "skipped", and `verified` (true when the read-back matched).
 */
export async function applyListAdditions(cfg, entries, { log = () => {} } = {}) {
  const { any, list } = await connectToList(cfg);
  try {
    const plan = planListAdditions(entries, list.items);
    const results = [];
    for (const step of plan) {
      const { action, entry } = step;
      if (action === "skip" || action === "duplicate") {
        results.push({ ...step, status: "skipped", verified: true });
        continue;
      }
      if (action === "add") {
        const item = any.createItem({ name: entry.name, quantity: entry.quantity || undefined, checked: false });
        await list.addItem(item);
        results.push({ ...step, status: "added", id: item.identifier });
        log(`  + added "${entry.name}"${entry.quantity ? ` (${entry.quantity})` : ""}`);
        continue;
      }
      if (action === "uncheck") {
        const existing = step.existing;
        existing.checked = false;
        if (entry.quantity) existing.quantity = entry.quantity;
        if (existing._fieldsToUpdate?.length) await existing.save();
        results.push({ ...step, status: "unchecked", id: existing.identifier });
        log(`  ~ unchecked "${existing.name}"${entry.quantity ? ` (${entry.quantity})` : ""}`);
      }
    }

    // Read back, and replace any unchecked item whose quantity did not stick.
    let fresh = await loadList(any, cfg.anylistListName);
    let replacedAny = false;
    for (const r of results) {
      if (r.status !== "unchecked" || !r.entry.quantity) continue;
      const current = fresh.getItemById(r.id);
      if (current && quantityStuck(any, fresh, current, r.entry.quantity)) continue;
      const stored = current ? storedQuantity(any, fresh, current.identifier) : null;
      log(
        `  ! "${r.entry.name}" read back with quantity ${JSON.stringify(stored ?? current?.quantity ?? null)}, ` +
          `not "${r.entry.quantity}"; replacing the item so the quantity sticks`
      );
      const replacement = any.createItem({
        name: current?.name || r.entry.name,
        quantity: r.entry.quantity,
        details: current?.details || undefined,
        categoryMatchId: current?.categoryMatchId || undefined,
        checked: false,
      });
      if (current) await fresh.removeItem(current);
      await fresh.addItem(replacement);
      r.status = "replaced";
      r.previousId = r.id;
      r.id = replacement.identifier;
      replacedAny = true;
    }
    if (replacedAny) fresh = await loadList(any, cfg.anylistListName);

    for (const r of results) {
      if (r.status === "skipped") continue;
      const current = fresh.getItemById(r.id);
      r.readBack = current
        ? {
            name: current.name,
            quantity: current.quantity ?? null,
            stored: storedQuantity(any, fresh, current.identifier),
            checked: !!current.checked,
          }
        : null;
      // With no quantity wanted, an unchecked item keeps whatever it had.
      r.verified =
        !!current &&
        !current.checked &&
        (!r.entry.quantity || quantityStuck(any, fresh, current, r.entry.quantity));
    }
    return results;
  } finally {
    teardown(any);
  }
}
