# Do two decimals preserve a UK retailer’s unit prices?

This offline RoundTrip case study tests **candidate** JSON exports against the public UCI Online Retail workbook. It does not describe an export observed at the retailer. A changed number is not evidence of money lost or even of a billing error.

## Reproduce

Use Node.js 24 or later with the repository’s existing dependencies installed. Keep the data outside the checkout. For one-time acquisition, in an empty private directory, download the [official ZIP](https://archive.ics.uci.edu/static/public/352/online+retail.zip) and verify it **before** extraction:

```sh
curl -fL https://archive.ics.uci.edu/static/public/352/online+retail.zip -o retail.zip &&
printf '%s  retail.zip\n' f5385cbb54bbebf7196389109c6b0621faab0c304e3702548165e71c84aede8b | shasum -a 256 -c - &&
unzip retail.zip 'Online Retail.xlsx'
```

Do not open and resave the workbook. Back at the repository root, offline, substitute the extracted file’s location:

```sh
node --test test/retail.test.mjs
node examples/retail.mjs '/path/to/Online Retail.xlsx'
```

The CLI verifies the same compressed bytes it streams: 23,715,344 bytes, SHA-256 `43465a06f2ccf7c8b5bd2892bc7defb52f97487934fe93b16ae4c3936424676d`. It requires one worksheet, D1 `Quantity`, F1 `UnitPrice`, and 541,909 consecutive data rows with finite numbers. Verification, structure or repair failure means a nonzero exit and no receipt.

## Read the receipt

Omega runs two local steps without a model or provider. The first streams rows through ExcelJS and runs `auditTable` twice per batch of up to 4,096 rows. Both policies retain worksheet position and quantity. The baseline applies `Number(price.toFixed(2))` **per unit** before JSON serialization; the repair passes the original JavaScript number directly through `JSON.stringify` and `JSON.parse`. Equality is against the parsed number, not the original decimal spelling, display style or exact decimal arithmetic.

The second step receives only the aggregate and up to eight numeric witnesses. Workflow checkpoints use fresh private temporary storage removed on exit through `finally`. Standard output is one JSON receipt. `differences` counts changed cells; `affectedRows` counts distinct worksheet rows. Witness positions include the header as row 1. A price of GBP 0.001, for example, would read back as zero under the baseline. Counts and examples come from the run, not that illustration.

Any baseline change triggers escalation. Even a clean preserving export is for human review only. No totals, currency rules, accounting treatment or financial impact are inferred. This is not accounting advice.

## Data attribution

Chen, D. (2015). Online Retail [Dataset]. UCI Machine Learning Repository. https://doi.org/10.24432/C5BW33

The dataset is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), separate from the repository’s MIT code license. Changes for this study: select two numeric columns, add worksheet positions, simulate rounding and JSON read-back, and summarize discrepancies with limited excerpts. The workbook is not distributed here.
