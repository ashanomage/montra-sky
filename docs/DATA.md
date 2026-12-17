# Data, privacy and limits

Montra Sky is a read-only map of public on-chain activity. There is no wallet connection, no signature, no account and no API key.

## What the site reads

| Source | Used for |
| --- | --- |
| `https://api.montramarkets.xyz` | live holdings, swaps, token details and P/L for a wallet |
| Elysium RPC | launches, PoolManager swaps and token Transfer logs for the indexer |
| Sky API | the indexed star set, wallet traces, bubble maps, live feed, observatory, search and similar wallets |

All requests are reads. The frontend calls Montra's public API directly for live wallet data, and the Sky API for the indexed map.

## What is stored

| Place | What |
| --- | --- |
| Browser | Nothing. No cookie, no `localStorage`, no `sessionStorage`, no analytics. |
| Sky server | `sky.db`, a SQLite index of public token launches, swaps, balances and transfers, plus star snaps and the live feed. It holds public addresses and public on-chain facts only. |
| Host | Standard request logs may exist under the host's own policy. The app does not write IP addresses to its database. |

The repository does not include `sky.db`, star snapshots or any API data. It includes the code and the screenshots only.

## How wallets are linked

Wallet traces and bubble maps are built from public Elysium Transfer logs.

- A link means two wallets sent tokens to each other directly, or through one quiet EOA. It is labelled **linked by transfers**.
- A link is never proof that two wallets share an owner. A wallet can be a person, a contract, a router, a custodian or a market maker.
- EIP-7702 delegated wallets (code starting `0xef0100`) are treated as wallets, not contracts.
- Native HYPE transfers are not indexed. The Montra RPC does not expose trace methods, and free explorers do not cover chain 99901. Token transfers, launches and swaps are indexed.
- Holder overlap and similar-wallet scores are holding overlaps, not identity signals.

## Indexer coverage

The indexer reads the chain in 10,000 block windows.

- Launches come from the Elysium factory logs.
- Tokens that traded are found from PoolManager Swap events, then their Transfer logs are read in batches.
- Big communities are checked every window so wallet-to-wallet sends of major tokens are not missed.
- A first backfill walks history backwards from the chain head and can take hours. The live feed follows the head for buys, sells and sends.
- The star set on Cloudflare Pages is frozen at deploy time. The host's own copy refreshes every 30 minutes, and the API keeps old star sets so older star links still resolve.

## What is not stored or done

- No wallet connection, signature or transaction.
- No account, email or name.
- No cookies, analytics or third-party trackers.
- No IP address written to the app database.
- No API key.
- No image upload. Star cards are drawn on the visitor's device.

## If Montra asks where the data is stored

> Montra Sky is a read-only explorer of public on-chain data. The browser reads Montra's public API for live holdings and trades. A small indexer on our host reads public Elysium logs (launches, swaps and token transfers) into a SQLite database of public addresses and writes the star map files. We do not store accounts, emails, cookies, analytics or IP addresses, and the repository contains no database or user data. Wallet links are on-chain transfer links and are never presented as proof of common ownership.

## Limits

The map is a visualization, not accounting software or financial advice. Indexer coverage, RPC rate limits and transfer heuristics can miss or misclassify activity. Always check the underlying transaction on-chain.
