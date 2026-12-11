---
name: add-to-anylist
description: Add a pasted grocery list (Clove style, may be in Portuguese or US English) to your AnyList list via the AnyList API, with each line split into item name and quantity and names localized to Australian English. Optionally also adds the must-buy products. Skips items already on the list and unchecks crossed-off ones. Use when the user pastes a shopping list and wants it on AnyList. Supports --dry-run. Requires ANYLIST_EMAIL and ANYLIST_PASSWORD in .env.
---

# Add to AnyList

Take a pasted grocery list and add each item to your AnyList list (`ANYLIST_LIST_NAME`, default **Groceries**). This is the reverse of `get-anylist-items`: it writes to AnyList instead of reading from it. It talks to the AnyList API directly through the [`anylist`](https://github.com/kevdliu/anylist) package (no browser).

## What it does

1. Reads the list from one of these inputs (first match wins):
   - a file path argument: `add-to-anylist.js my-list.txt`
   - stdin, when the argument is `-`: `pbpaste | node ... -`
   - the default file `ANYLIST_ADD_FILE` (default `./anylist-add.txt`, git-ignored; copy `anylist-add.example.txt` to start)
2. Parses it with the Clove paste parser (`src/clove.js`): blank lines, `#` comments, a leading `- `, and Clove section headers ("Fruit and Vegetables", "Herbs and Spices", "Others", ...) are dropped, and repeated lines are kept once.
3. Splits each line into **name** and **quantity**: `- 1 bunch kale` becomes `kale` with quantity `1 bunch`; `- 1 ½ lemon` becomes `lemon` / `1 ½`; `- 4 skinless salmon fillets` becomes `skinless salmon fillets` / `4`. Unit words are tidied: `gramas` becomes `g`, `xícara` becomes `cup`, `2 colheres (sopa)` becomes `2 tbsp`.
4. Localizes names to Australian English with `src/translate.js` (glossary first, then machine translation unless `AUTO_TRANSLATE=false`): `800 gramas abóbora de pescoço` becomes `butternut pumpkin` / `800 g`, `cilantro` becomes `coriander`. Only the name changes; the quantity is kept.
5. With `--must-buy`, also adds every product in `must-buy-items.txt` (parsed by `src/must-buy.js`): the first product before any `||`, with the `| n` quantity (a quantity of 1 is left blank).
6. Compares each name (case-insensitive) with the items already on the list:
   - **unchecked item with that name exists**: skipped and reported, including the quantity on the list;
   - **only a checked (crossed-off) one exists**: it is unchecked and given the new quantity;
   - **nothing matches**: a new item is added with the quantity;
   - **the same name appears twice in the input**: the second is skipped.
7. Reads the list back from the API and checks each added or unchecked item (see "Quantity on existing items" below), then prints a summary with `✓ verified` or `✗` and the read-back value for each.
8. Writes a report to `output/anylist-add-results.json`.

With `--dry-run`, steps 1 to 6 run (the list is read, so the skip/uncheck/add decisions are real), but nothing is written to AnyList. Without credentials, a dry run still parses and translates, and shows every item as an add.

## Usage

```bash
# Default file (anylist-add.txt)
npm run add-anylist -- --dry-run
npm run add-anylist

# A specific file, plus the must-buy products
node skills/add-to-anylist/scripts/add-to-anylist.js my-list.txt --must-buy --dry-run

# From the clipboard
pbpaste | node skills/add-to-anylist/scripts/add-to-anylist.js - --dry-run
```

Always run with `--dry-run` first and show the user the summary before writing, since the list is shared and in use.

The script exits with code 2 when a write did not read back as expected.

## Quantity on existing items

The library's `item.quantity = x; await item.save()` sends AnyList's legacy `set-list-item-quantity` operation. The `anylist` Item reads its quantity as `quantityPb.amount ?? deprecatedQuantity ?? quantity`, and new items are written with `quantityPb.amount`. A read of the real list showed items whose `quantityPb.amount` and `deprecatedQuantity` differ (for example `4` and `2`), which fits the legacy operation updating only `deprecatedQuantity` while an older `quantityPb.amount` wins on read-back.

So the skill does this for a checked item that needs a quantity:

1. Uncheck it and set the quantity in place.
2. Read the list again and look at the raw `quantityPb.amount` for that item.
3. If it is not the new quantity, remove the old item and add a new one with the same name, details, and category, so the quantity is written as `quantityPb.amount` the same way a new item is. The summary marks these as "replaced to set the quantity".
4. Read the list once more and verify every write.

An entry without a quantity that unchecks an existing item leaves that item's quantity as it was.

## Output

`output/anylist-add-results.json`:

```json
{
  "ranAt": "2026-12-11T06:48:00.000Z",
  "dryRun": false,
  "list": "Groceries",
  "results": [
    { "action": "add", "status": "added", "name": "butternut pumpkin", "quantity": "800 g",
      "source": "paste", "pasted": "800 gramas abóbora de pescoço",
      "readBack": { "name": "butternut pumpkin", "quantity": "800 g",
                    "stored": { "structured": "800 g", "legacy": null }, "checked": false },
      "verified": true }
  ]
}
```

`action` is `add`, `uncheck`, `skip`, or `duplicate`. `status` is `planned` (dry run), `added`, `unchecked`, `replaced`, or `skipped`.

## Configuration

| Variable | Default | Description |
|----------|---------|-------------|
| `ANYLIST_EMAIL` / `ANYLIST_PASSWORD` | _(required to read or write)_ | AnyList account |
| `ANYLIST_LIST_NAME` | `Groceries` | List to add to |
| `ANYLIST_ADD_FILE` | `./anylist-add.txt` | Default input file (git-ignored) |
| `MUST_BUY_ITEMS_FILE` | `./must-buy-items.txt` | Used with `--must-buy` |
| `AUTO_TRANSLATE` | `true` | Machine-translate non-English names; the Australian-English glossary always runs |
| `OUTPUT_DIR` | `./output` | Where the report is written |

## Notes

- This uses an unofficial API and may break if AnyList changes it.
- Names are matched exactly (ignoring case and spacing), so `kale` does not match `Organic Kale`.
- Must-buy names are Woolworths product names (for example `a2 Milk Full Cream Milk 3L`) and are added as written, without translation.
