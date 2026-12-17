# Montra Sky

**Every Montra holder is a star. Find yours.**

[Live site](https://montrasky.pages.dev/) · [Source](https://github.com/ashanomage/montra-sky) · [montramarkets.xyz](https://montramarkets.xyz) · [@MontraXYZ](https://x.com/MontraXYZ)

![Montra Sky](docs/screens/01-intro.jpg)

## What it is

Montra Sky is a 3D star map of every wallet holding a Montra token on Elysium. Each wallet is a star. Each star sits beside the token it holds most. The brighter the star, the more it holds. Launches spiral out from MONTRA at the core, oldest first.

Search a wallet or a token and the camera flies to the star. Open a wallet to see live holdings, trades, realized P/L, linked wallets, the wallets it set up, the launches it created and wallets that hold the same tokens. Open a token to see its holders as a bubble map. Watch the whole sky grow from the first Elysium launch in a 24 second time-lapse.

The map is live. Buys, sells, sends, launches and graduations appear as shooting stars and supernovas, and the burn core at the centre pulses when a new MONTRA buyback lands.

There is no wallet connection and no signature. The site only reads public on-chain data and Montra's public API.

## The experience

| The sky | A wallet | A bubble map |
| --- | --- | --- |
| ![Montra Sky galaxy](docs/screens/02-sky.jpg) | ![Wallet panel](docs/screens/03-wallet.jpg) | ![Bubble map](docs/screens/04-bubble.jpg) |

![Observatory](docs/screens/05-observatory.jpg)

<p align="center"><img src="docs/screens/06-mobile.jpg" width="300" alt="Montra Sky on a phone"></p>

## Launch film

<p align="center"><a href="https://github.com/ashanomage/montra-sky/releases/download/v1.0.0/montra-sky-film-1080p.mp4">Watch the 38 second launch film, 1080p, MP4</a></p>

## Features

- **A star for every holder.** Around 1.2 million wallets, each drawn at the token it holds most, on a four arm spiral ordered by launch time. MONTRA sits in the core and the burn core ring tracks buybacks.
- **Search anything.** Paste a wallet or type a token ticker. The camera flies to the star or token, and a token panel opens for the market.
- **Wallet panel.** Overview, Trades and P/L, Trace and Wallets like it.
  - Live holdings and realized P/L from Montra's public API.
  - Trace reads the on-chain transfer history: transfers in and out, wallets linked by transfers, where the first tokens came from, wallets this wallet set up, launches it created and launch-window buys.
  - Wallets like it ranks other holders by shared holdings, weighted so rare overlaps count more.
  - A star card is drawn on the visitor's device as a PNG to download or post on X.
- **Bubble map.** Pick a token and see its top 200 holders as bubbles. Lines are Elysium token transfers, direct or through one quiet EOA. Clusters are labelled with combined holdings. Creator, early, new and pool wallets are flagged, and you can hide pools, contracts and burn.
- **Observatory.** Brightest stars, a 24 hour whale radar, holder overlap between two communities as a Venn diagram, supernovas for graduated launches and the burn core.
- **Time-lapse.** The whole history in about 24 seconds. Every star lights up in the hour its wallet first touched an Elysium token, while launches per day accumulate.
- **Live sky.** Shooting stars for buys, sells and sends, a live ticker, a galaxy minimap and an astrolabe intro, with a brass observatory instrument look built from veined black marble, brass rulers and registration marks.
- **Phone layout.** The sky, search and panels adapt to a phone, with bloom halved to keep it smooth.

## How it works

```
                 Elysium RPC + Montra API
                            |
                   server/indexer.mjs
             launches, PoolManager swaps, token transfers
                            |
                       sky.db  (SQLite)
                            |
          server/snapshot.mjs -----> data/<ver>/s*.bin
                            |              |
                      server/api.mjs       |
                   wallet trace, bubbles,  |
                   live feed, observatory  |
                            |              |
          Vite + React + three.js frontend |
                            |              |
              Cloudflare Pages (site + /api/img + bundled star set)
```

1. **Index.** `server/indexer.mjs` reads Elysium logs in 10,000 block windows. It finds launches from the factory, finds tokens that traded through the PoolManager Swap events, and then reads those tokens' Transfer logs in batches. It follows the chain head to write the live feed of buys, sells and sends.
2. **Snapshot.** `server/snapshot.mjs` turns the holder index into star chunks for the browser: position, magnitude, flags and the hour a wallet was born. The indexer spawns it every 30 minutes.
3. **Serve.** `server/api.mjs` answers wallet traces, bubble maps, the live feed, observatory lists, holder overlap, similar wallets, search and star address lookups from `sky.db`.
4. **Draw.** The frontend is React, TypeScript, three.js and d3-force. `src/sky/Sky.ts` draws the galaxy with bloom, arm dust, community nebulae, twinkle, diffraction spikes, survival rings and shooting stars. `src/api.ts` reads Montra's public API directly for live holdings, trades, tokens and P/L.
5. **Publish.** Cloudflare Pages serves the static site, the logo proxy at `functions/api/img.ts`, and a star set bundled at deploy time. The live API keeps running behind a small reverse proxy, and a mirror of the app can also be served directly from the host.

## Stack

- React 19, TypeScript and Vite
- three.js for the sky, bloom, dust and shooting stars
- d3-force for the bubble map layout
- Node 24 with the built-in `node:sqlite` module for the indexer, snapshot builder and API
- Cloudflare Pages and one Pages Function for the logo proxy

## Run it locally

```bash
npm install
npm run dev      # http://127.0.0.1:5192
npm run build    # static output in dist
```

The frontend reads the Sky API from `VITE_SKY_API`, which defaults to `http://127.0.0.1:8794` for local work.

```bash
# .env.local
VITE_SKY_API=http://127.0.0.1:8794
```

For a production build behind a reverse proxy:

```bash
VITE_SKY_API=https://sky.example.com/api npm run build
```

The Vite dev server proxies `/data` and `/api/img` to `SKY_MIRROR`, which defaults to `http://127.0.0.1:8794`. Set it to a running Sky host when developing against the full site:

```bash
SKY_MIRROR=https://sky.example.com npm run dev
```

### Run the data server

The server uses Node 24 and the built-in `node:sqlite` module. It has no npm dependencies.

```bash
export SKY_DIR=/opt/montrasky          # database and snapshots
export SKY_WWW=/var/www/montrasky      # static data folder
node server/indexer.mjs                # backfill and follow the chain head
node server/api.mjs                    # JSON API on 127.0.0.1:8794
```

`indexer.mjs` spawns `snapshot.mjs` every 30 minutes and writes the star set to `$SKY_WWW/data/<version>`. The first backfill walks the chain history in 10,000 block windows, so expect it to take hours. The API keeps the previous star sets so old star links still resolve.

Put a reverse proxy in front of the API so `/api/*` reaches port 8794 and `/api/img` reaches the logo proxy. Set `VITE_SKY_API` to that public `/api` URL before building.

## Deploy

The deploy script builds the site, ships the server files to a host over SSH, mirrors the app there, bundles the host's current star set into the Pages build and publishes to Cloudflare Pages.

```bash
SKY_HOST=user@your-server SKY_KEY=~/.ssh/your-key bash scripts/deploy.sh
SKY_HOST=user@your-server SKY_KEY=~/.ssh/your-key bash scripts/deploy.sh main
```

Optional environment variables: `SKY_REMOTE_DIR`, `SKY_REMOTE_WWW`, `SKY_PAGES_PROJECT` and `SKY_DEPLOY_DIR`.

The Pages copy has its star set frozen at deploy time, while the API stays live on the host. The host's own mirror refreshes every 30 minutes.

## Project structure

```
index.html              page shell and social meta
src/
  api.ts                Sky API and Montra API clients
  App.tsx               intro, search, dock and panels
  sky/Sky.ts            the three.js galaxy, stars, dust, bloom and live effects
  ui/WalletPanel.tsx    wallet overview, trades, trace and similar wallets
  ui/Bubblemap.tsx      token bubble map and clusters
  ui/Observatory.tsx    brightest stars, whales, overlap, supernovas and burn core
  ui/TokenPanel.tsx     token market panel
  ui/Timelapse.tsx      the 24 second sky growth
  ui/LiveFeed.tsx       shooting stars ticker
  ui/Search.tsx         wallet and token search
  ui/share.ts           client-side star card renderer
  ui/fx.tsx             marquee, scramble and smaller effects
  style.css             the brass observatory instrument look
public/                 fonts, marks and OG image
functions/api/img.ts    Cloudflare Pages logo proxy
server/
  lib.mjs               RPC, API and SQLite helpers
  indexer.mjs           launch, transfer and live feed indexer
  snapshot.mjs          star chunk builder
  api.mjs               JSON API on port 8794
  deep.mjs              deep history pass for the largest communities
scripts/deploy.sh       SSH mirror plus Cloudflare Pages deploy
docs/DATA.md            data, privacy and limits
docs/screens/           screenshots
```

## Data and privacy

**No wallet connection, no signature, no account and no API key.**

- The frontend reads Montra's public API for live holdings, trades, tokens and P/L, and the Sky API for the indexed star set, traces, bubbles, live feed and observatory.
- Searches and wallet lookups send the public address or query to the Sky API. Nothing is attached to an identity.
- There are no cookies, no analytics and no tracking scripts.
- Every star is a public on-chain wallet. Wallet traces are built from public Transfer logs.
- Wallets are labelled **linked by transfers**, never the same person or same owner. A link is not proof of common control. An address can be a contract, a router or a custodian.
- Native HYPE transfers are not indexed, because the RPC does not expose trace methods. Token transfers, launches and swaps are indexed.
- The star card is rendered on the visitor's device. No image is uploaded to a server.
- The site is not financial advice.

Read the full note in [docs/DATA.md](docs/DATA.md).

## Credits

- Montra name, logo, token data and public API belong to Montra.
- Fonts: Instrument Serif, Inter and JetBrains Mono, under the SIL OFL. Licence files are in `public/fonts`.
- Built with three.js, React, d3-force and Vite.

The code is MIT licensed. Montra brand assets, token data and on-chain data are not.

<img src="docs/author.jpg" width="56" height="56" alt="@ash_anomage">

Built by [@ash_anomage](https://x.com/ash_anomage) for Montra.

Montra Sky is an independent community project and is not an official Montra product unless Montra says so.
