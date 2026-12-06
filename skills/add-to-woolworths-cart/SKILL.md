---
name: add-to-woolworths-cart
description: Add a Woolworths shopping plan to your online Woolworths cart. Searches for each planned product, adds the best grocery match (food plus everyday consumables like personal care and cleaning), and estimates quantities from the original amounts. Use as the final step of the grocery pipeline, after map-preferred-items has produced output/shopping-plan.json. Requires a logged-in Woolworths session.
---

# Add To Woolworths Cart

Read the shopping plan and fill your Woolworths cart. For each item it searches Woolworths, picks the best **grocery** match (food plus everyday consumables — personal care, toiletries, health, and cleaning products), clicks Add (the button label; the aria-label is still "Add <product> to cart"), and raises the quantity to the amount estimated from the source line.

## What it does

1. Reads `output/shopping-plan.json` (produced by `map-preferred-items`).
2. Launches a persistent browser and ensures you are logged into Woolworths (if not, opens a visible window on the Woolworths sign-in page and polls until you log in; the session is reused afterwards). Login counts only when Woolworths reports a signed-in, non-guest shopper. No terminal Enter press is required. If login is not confirmed, the skill stops and does not add anything to the cart. If a delivery address and time screen is blocking the page, it chooses Sunday, Afternoon, and the 4:00pm to 7:00pm window, then continues. An already chosen window is left alone when that screen is not open.
3. For each plan entry:
   - Searches Woolworths for `term`.
   - Chooses the best match. `preferred` entries bias toward the exact product name; only non-consumable hard goods (kitchen tools/gadgets and hard kitchenware, electronics, clothing, toys, stationery, garden, pet gear) are filtered out — produce, food and drink, and everyday consumables (personal care, toiletries, cleaning) are all eligible.
   - **Third-party marketplace listings are always excluded.** Any result whose tile shows a "Sold by &lt;seller&gt;" label (Woolworths Everyday Market, fulfilled by a third-party seller) is never chosen. If every result for a term is a marketplace listing, the item is reported as `UNAVAILABLE` rather than adding a wrong product.
   - **`strict` preferred items** (marked `| strict` in `preferred-items.txt`) are the exception: only the exact preferred product name is acceptable. If it's not among the search results, the item is reported as `UNAVAILABLE` and nothing is added — no substitute is ever added for these.
   - **Preparation state and protein are never substituted.** A substitute may differ in brand or size, but a result in a state the ingredient rules out (cooked when raw was asked for, or beef when chicken was asked for) is dropped before scoring. If that leaves no results, the item is reported as `UNAVAILABLE` rather than filled with the wrong preparation. Attributes such as `deveined` or `tail off` instead rank matching results higher without excluding the rest. The state comes from the ingredient's own wording, falling back to the preferred product's name where the ingredient is silent.
   - **Must-buy entries with fallbacks** (`alternatives` in the plan) try each product in order, matching the exact name, and add the first one found. If none is found the item is `UNAVAILABLE`.
   - Adds it to the cart, then estimates quantity (a must-buy entry uses its own `quantity` instead) (e.g. `6 roma tomatoes` → 6 when sold per piece; `1 tbsp sumac` → 1 jar) and bumps the quantity, capped by `MAX_QTY`.
4. **Cart quantity guardrail.** Reviews every line in the Woolworths cart, including items that were already there or were added from the Clove app, and lowers any quantity above `CART_MAX_QTY` (default 4) to that limit. It re-reads the cart to confirm each change and lists every line it lowered, or could not lower. This runs even if adding stopped partway. It exists because a recipe typo ("60 pkts spinach" instead of "1 pkt 60g") once filled the cart with 36 packs, the Woolworths per-item limit.
5. Reads the trolley total and writes a results report.

Nothing is checked out — it only fills the cart for you to review and order.

## Usage

```bash
node skills/add-to-woolworths-cart/scripts/add-to-woolworths-cart.js
```

To run only the guardrail on the current cart:

```bash
node skills/add-to-woolworths-cart/scripts/cap-cart-quantities.js
```

## Input

- `output/shopping-plan.json` — must exist first (run `map-preferred-items`).

## Output

- **Results report**: `output/results.json` — per-item status (`ADDED` / `NO_RESULTS` / `ADD_FAILED` / `UNAVAILABLE`), chosen product, confidence, desired vs reached quantity, the guardrail outcome (`capReview`: lines checked, lowered, and failed), plus a trolley summary.
- **Chat/console**: a summary with counts and any low-confidence matches to review.

## Configuration

Reads from `.env`: `WOOLWORTHS_URL`, `PROFILE_DIR`, `HEADLESS`, `BROWSER_CHANNEL`, `MAX_QTY`, `CART_MAX_QTY`, `OUTPUT_DIR`.

## Notes

- Run **non-headless** (`HEADLESS=false`). Woolworths blocks headless Chrome ("Access Denied"); the skill stops with that message and adds nothing.
- Items are added only after a logged-in session is confirmed. If the login wait ends without one, the skill stops and the cart is left unchanged.
- Quantity estimation is best-effort and reported per item — review `output/results.json` and adjust in your cart as needed.
- Low-confidence and `very-low` matches are flagged so you can double-check the chosen product.
- `UNAVAILABLE` items are listed separately in the summary — a `strict` preferred product wasn't found, every result was in the wrong preparation state or protein (e.g. only cooked prawns when raw were asked for, or only beef stock when chicken was), or every result was a third-party "Sold by" marketplace listing. Nothing is substituted in these cases; the summary notes how many results were skipped and why.
