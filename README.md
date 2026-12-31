# Lees & Leaf API

Backend for the [Lees & Leaf storefront](../leesandleef-ui). It serves the catalog, prices carts on the server, runs customer accounts, takes orders and card payments through Stripe, sends order emails, and records newsletter signups and cellar visit requests.

Fastify 5, Zod 4, PostgreSQL with Drizzle ORM, Stripe, Resend, TypeScript, yarn 4.

## Getting started

```sh
yarn
docker compose up -d            # optional: Postgres 17 on localhost:5433
yarn db:migrate
yarn db:seed                    # loads the storefront content and the HARVEST10 promo
yarn dev                        # http://localhost:3000, docs at /docs
```

The API and the database commands need `secrets/config.json` first: see [Config](#config).

## Dev container

The repo has a dev container (`.devcontainer/`) with Node 22, Yarn 4.10.3 (from `packageManager`, through Corepack), the GitHub CLI and the Biome extension. In VS Code, run **Dev Containers: Reopen in Container** with Docker running. The first start installs the packages into a Docker volume, so the container's Linux `node_modules` never mixes with your Mac's, and applies the migrations.

The container comes with its own Postgres 17, the `db` service from `docker-compose.yml`, which `databaseUrl` in the development config points to. The first start decrypts that config into `secrets/config.json` if you don't have one. That database starts empty: run `yarn db:seed` once for the catalog. Your database on the Mac isn't touched. Inside the container, `yarn dev` serves the API on port 3000, published to your Mac, so the storefront (and its own dev container, through `host.docker.internal:3000`) and `stripe listen --forward-to localhost:3000/webhooks/stripe` reach it as usual. Stop the API on your Mac first: both would listen on port 3000.

The container also has `sops`, `age` and the SOPS extension, and mounts your age key from `~/.config/sops/age` read-only. Create the key before the first start: decrypting the config needs it.

## Config

The app reads its settings only from `secrets/config.json`, never from `.env` files or environment variables. That file is a decrypted copy of one of two committed files, encrypted with [SOPS](https://github.com/getsops/sops) and [age](https://github.com/FiloSottile/age):

| File                                  | What it is                         | In git                    |
| ------------------------------------- | ---------------------------------- | ------------------------- |
| `secrets/config.development.enc.json` | development values, encrypted      | yes                       |
| `secrets/config.production.enc.json`  | production values, encrypted       | yes                       |
| `secrets/config.json`                 | the decrypted values the app reads | no, local to each machine |

Create `secrets/config.json`, and run this again after every change to the encrypted file, then restart the API:

```sh
sops decrypt --output-type json --output secrets/config.json secrets/config.development.enc.json
```

`databaseUrl` in the development file is the dev container's database (`db:5432`). To run the API directly on your Mac, change it in your local `secrets/config.json` to `localhost:5433` (the `docker compose` database) or your own Postgres.

### Your age key

Create it once, on your Mac, before building the dev container (the container mounts it):

```sh
brew install sops age
mkdir -p ~/.config/sops/age && age-keygen -pq=false -o ~/.config/sops/age/keys.txt && chmod 600 ~/.config/sops/age/keys.txt
```

Back up `keys.txt` somewhere safe: without a key, the files can't be decrypted. To use `sops` on the Mac itself, also set `SOPS_AGE_KEY_FILE=~/.config/sops/age/keys.txt` in your shell profile, because SOPS looks in `~/Library/Application Support/sops/age` there.

To give someone access, add their public key (`age1…`) to the rules in `.sops.yaml`, separated by a comma, then run `sops updatekeys <file>` for each file and commit the result.

### Editing

```sh
EDITOR="code --wait" sops edit secrets/config.development.enc.json
```

The SOPS extension (`signageos.signageos-vscode-sops`) edits the files in VS Code too; leave `sops.defaults.ageKeyFile` empty. Don't type into the encrypted file itself. While a file is open, the extension keeps a plaintext copy in `secrets/.decrypted~*`; git ignores it, and everything else in `secrets/` that isn't `*.enc.*`. SOPS leaves empty values as they are and encrypts all others. Decrypt again afterwards, as above.

### Settings

| Key                   | What it is                                                                                             | Default                                 | Required               |
| --------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------- | ---------------------- |
| `nodeEnv`             | `development`, `test` or `production`; production turns on secure cookies and requires the Stripe keys | `development`                           | set it in production   |
| `databaseUrl`         | Postgres connection string                                                                             |                                         | yes                    |
| `jwtSecret`           | signs the login token; 32+ random characters (`openssl rand -base64 48`)                               |                                         | yes                    |
| `cookieSecret`        | signs the cart and sign-in cookies; 32+ random characters, different from `jwtSecret`                  |                                         | yes                    |
| `host`                | address the API listens on                                                                             | `0.0.0.0`                               | no                     |
| `port`                | port the API listens on                                                                                | `3000`                                  | no                     |
| `corsOrigin`          | storefront origins, comma-separated                                                                    | `http://localhost:5173`                 | set it in production   |
| `stripeSecretKey`     | Stripe key (`sk_…`); without it, card payments are faked and succeed                                   |                                         | in production          |
| `stripeWebhookSecret` | signing secret of the Stripe webhook (`whsec_…`)                                                       |                                         | with `stripeSecretKey` |
| `resendApiKey`        | Resend key (`re_…`); without it, no emails are sent                                                    |                                         | no                     |
| `emailFrom`           | sender, at a domain verified in Resend                                                                 | `Lees & Leaf <orders@leesandleaf.test>` | with `resendApiKey`    |
| `emailReplyTo`        | reply address                                                                                          |                                         | no                     |
| `turnstileSecretKey`  | [human check](#human-check-cloudflare-turnstile); off without it                                       |                                         | no                     |
| `googleClientId`      | [Google sign-in](#google-sign-in); off without it                                                      |                                         | no                     |
| `googleClientSecret`  | from the same OAuth client                                                                             |                                         | with `googleClientId`  |
| `googleRedirectUri`   | the callback as the browser sees it                                                                    |                                         | with `googleClientId`  |
| `appUrl`              | storefront origin to send the customer back to                                                         |                                         | with `googleClientId`  |

### CI and production

CI writes its own `secrets/config.json` with test values, so it never needs a key.

Production runs on [Render](https://render.com), with its database on [Neon](https://neon.com). On every deploy, `scripts/render-build.sh` downloads a pinned `sops`, checks its SHA-256, decrypts `secrets/config.production.enc.json` into `secrets/config.json`, builds the API and applies new migrations. The old version keeps running until the build succeeds, so migrations must also work with the previous version.

Render decrypts with its own age key, used nowhere else. Its public key is the second one in the first rule of `.sops.yaml`, so it can't open the development file. After changing that rule, run `sops updatekeys secrets/config.production.enc.json`.

| Render setting    | Value                                                                               |
| ----------------- | ----------------------------------------------------------------------------------- |
| Region            | Frankfurt, like the Neon project                                                    |
| Build command     | `./scripts/render-build.sh`                                                         |
| Start command     | `node dist/server.js`                                                               |
| Health check path | `/health`                                                                           |
| Auto-deploy       | after CI checks pass                                                                |
| `SOPS_AGE_KEY`    | the deploy key's `AGE-SECRET-KEY-…` line, as a secret                               |
| `NODE_VERSION`    | `22`                                                                                |
| `PORT`            | the `port` in the production config (`3000`), so Render knows where the API listens |

To release, merge into `main`. A settings change is released the same way: edit the encrypted file, commit and merge.

## Commands

```sh
yarn dev            # watch mode
yarn build          # compile to dist/
yarn start          # run dist/server.js
yarn typecheck
yarn test           # Vitest; the checkout test also runs when databaseUrl is set
yarn check          # Biome (check:fix to format)
yarn db:generate    # new migration from src/db/schema.ts changes
yarn db:migrate
yarn db:seed        # replaces catalog content, keeps accounts and orders
yarn db:studio      # Drizzle Studio
```

## CI

GitHub Actions runs on every pull request and push to `main`:

- `.github/workflows/ci.yml`: Biome and typecheck; tests against a fresh Postgres 17 after checking that `src/db/schema.ts` has no changes without a migration, migrating and seeding; build.
- `.github/workflows/claude-code-review.yml`: Claude reviews each non-draft PR following `.claude/agents/code-reviewer.md` and comments on it. Needs the `CLAUDE_CODE_OAUTH_TOKEN` repository secret.
- `.github/workflows/claude.yml`: a repo owner, member or collaborator who mentions `@claude` in a PR comment or review gets an answer from Claude, which can only read the code and the PR. Uses the same secret.
- `.github/dependabot.yml`: weekly grouped updates for npm packages and GitHub Actions.

## Endpoints

Everything sits under `/api/v1`, except `/health` and `/webhooks/stripe`. Interactive docs are at `/docs` (OpenAPI JSON at `/docs/json`). Pictures are served from `/assets/...`, and image fields in responses hold those paths.

| Method       | Path                              |                                                                                                            |
| ------------ | --------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| GET          | `/site`                           | Shop details (address, hours, ship countries, next box cutoff)                                             |
| GET          | `/wines`                          | `{ data, meta }`: wines, filtered and sorted, with filter counts (see Catalog filters)                     |
| GET          | `/wines/:id`                      |                                                                                                            |
| GET          | `/oils`                           | `{ data, meta }`: olive oils and tasting sets, with counts per intensity (see Catalog filters)             |
| GET          | `/oils/:id`                       | An oil by its id or by one of its size ids, with all its `sizes`                                           |
| GET          | `/club-plans`                     |                                                                                                            |
| GET          | `/growers`, `/growers/:id`        |                                                                                                            |
| POST         | `/growers/:id/visits`             | `{ name, email, date, guests, notes? }`                                                                    |
| GET          | `/articles`, `/articles/:slug`    | Journal (article bodies stay in the UI)                                                                    |
| GET          | `/search?q=`                      | `{ wines, oils, growers }`                                                                                 |
| GET          | `/quiz`                           | `{ questions, profiles }`                                                                                  |
| POST         | `/quiz/recommendations`           | `{ answers: number[] }` → `{ top, profile, wines }`                                                        |
| GET          | `/cart`                           | Priced cart: `{ lines, saved, promo, giftNote, totals }`                                                   |
| GET          | `/cart/shipping-options`          | Standard, Saturday and pickup: each option's `price` and the cart's `total` with it                        |
| POST         | `/cart/lines`                     | `{ id, qty?, option? }`: id of a wine vintage, oil size, tasting set or plan; option is the club frequency |
| PATCH        | `/cart/lines/:key`                | `{ qty }`                                                                                                  |
| DELETE       | `/cart/lines/:key`                |                                                                                                            |
| POST         | `/cart/lines/:key/save-for-later` |                                                                                                            |
| POST         | `/cart/saved/:key/move-to-cart`   |                                                                                                            |
| DELETE       | `/cart/saved/:key`                |                                                                                                            |
| PUT / DELETE | `/cart/promo`                     | `{ code }`, 422 if the code is unknown                                                                     |
| PUT          | `/cart/gift-note`                 | `{ note }` (`null` clears it)                                                                              |
| DELETE       | `/cart`                           | Empties the cart, keeps saved items                                                                        |
| POST         | `/auth/signup`                    | `{ email, password, firstName, lastName, phone?, turnstileToken? }`, logs in, 409 if the email is taken    |
| POST         | `/auth/login`, `/auth/logout`     | `{ email, password, turnstileToken? }` / nothing                                                           |
| GET          | `/auth/providers`                 | `{ google }`: which sign-in buttons work                                                                   |
| GET          | `/auth/google`                    | `?returnTo=/path`: redirects to Google (see Google sign-in), 404 if not set up                             |
| GET          | `/auth/google/callback`           | Google comes back here; sets the session and redirects to the storefront                                   |
| GET          | `/auth/session`                   | the logged-in account or `null`, never 401: use it to check the login state                                |
| GET / PATCH  | `/account` 🔒                     | `{ firstName?, lastName?, phone?, address? }`                                                              |
| POST         | `/orders` 🔒                      | `{ details, ship, address?, pay }` → `{ order, payment }` (see Payments)                                   |
| GET          | `/orders` 🔒                      | Your orders, newest first                                                                                  |
| GET          | `/orders/:id` 🔒                  | One of your orders; re-checks a pending card payment                                                       |
| POST         | `/orders/:id/payment` 🔒          | Pay one of your unpaid orders → `{ order, payment }` (see Payments)                                        |
| POST         | `/orders/:id/cancel` 🔒           | Cancel one of your unpaid orders → the order                                                               |
| POST         | `/newsletter`                     | `{ email, source? }`                                                                                       |

## Catalog filters

Both answer `{ data, meta }`. Without parameters, `data` holds everything (unlisted wines flagged with `unlisted: true`, tasting sets with a `set` field). Every parameter narrows the list, and they combine with AND. List parameters take repeated values or commas (`region=Istria&region=Dalmatia` or `region=Istria,Dalmatia`). Booleans are `true` or `false`.

- `/wines`: `type`, `growerId`, `q` (text in name, grower, grape or region), `region`, `grape` (matches the start of the grape, so `Malvazija` finds `Malvazija Istarska`), `priceMin`, `priceMax`, `maxSo2` (mg/L), `so2Added=false` (zero added SO₂), `vegan`, `amphora`, `magnum`, `inStock`, `listed=true` (hide unlisted wines), `sort` (`newest`, `price-asc`, `price-desc`, `left`; default `newest`, latest `releaseDate` first). Price, stock and their filters use each wine's default vintage.
- `/oils`: `growerId`, `level` (`Delicate`, `Medium`, `Robust`), `set=false` (hide tasting sets).

The shop's wine page is `/wines?listed=true&…` and its oil page `/oils?set=false&…`. Text matching ignores case but not accents.

`meta` carries what the filter controls show, so a page needs one request. Each count applies every filter except its own, so it tells how many results that choice would give:

- `/wines`: `total` (wines in `data`), `types` (every type, with every filter but `type`), `regions` (regions that have wines, with every filter but `region`), `price` (`{ min, max }` with every filter but price, or `null`).
- `/oils`: `total`, `levels` (every intensity, with every filter but `level`).

## Wine vintages

Wines live in two tables. `wine_styles` holds what every vintage of a wine shares (name without the year, grower, grape, type, SO₂, tasting notes, `detail`, and `releaseDate`, an ISO timestamp). `wines` holds the products you can buy, one row per vintage, each with its own id, name with the year, stored price, optional stock (`left`) and pre-order month (`preOrder`), and `isDefault` for the vintage shown first (`teran-crvena-zemlja-2022`, `teran-crvena-zemlja-2023`). Each wine in a response lists them in `vintages`: `[{ id, vintage, name, price, left?, preOrder?, isDefault }]`. Add a vintage to the cart by its id; adding the plain wine id answers 422 with the vintage ids to choose from. `/wines/:id` accepts the wine id or any of its vintage ids. A wine without a vintage has one entry with `vintage: null` and the wine's own id (`prosek-strpljenje`). Magnums are a flag on the style (`magnum`), not products: there is no magnum price or stock yet.

## Olive oil sizes

Olive oils live in two tables. `oil_styles` holds what all sizes of an oil share (name, grower, cultivar, intensity, tasting notes, `detail`, and `releaseDate`, an ISO timestamp; lists show the newest first). `oils` holds the products you can buy, one row per size, each with its own id, stored price and optional stock (`left`) (`istarska-bjelica-250`, `istarska-bjelica-500`, `istarska-bjelica-3000`). Each oil in a response lists them in `sizes`, smallest first: `[{ id, size, label, name, price, left? }]`. Add a size to the cart by its id; adding the plain oil id answers 422 with the size ids to choose from. `/oils/:id` accepts the oil id or any of its size ids and returns the same oil, so a size's page can offer the other sizes. An oil in a response has no `price` or `left` of its own: those live only on its sizes. A tasting set has one entry in `sizes`, with `size: null` and the set's own id (`oil-tasting-set`).

Content responses use the same shape as the UI's `src/data/` types (minus `path`, which the UI's `src/lib/` adds), so the access layer can swap its imports for fetches.

## Cart

The cart lives only in an httpOnly `cart` cookie, signed with `cookieSecret` so it can't be edited, and holds the lines, saved items, promo code, gift note and a pending card order. Nothing about it is stored in the database, and it isn't tied to an account, so it stays in one browser. It holds at most 20 different items per list. The frontend must call the API with `credentials: 'include'`. CORS allows the origins in `corsOrigin` (comma-separated) with credentials. In development, Vite on `localhost:5173` and the API on `localhost:3000` count as the same site, so the cookie works; in production, serve both from the same site (for example `/api` behind the same domain).

Every cart response is priced on the server with the shop rules from `src/lib/pricing.ts`: −10% on 6+ wine bottles, promo codes from the `promo_codes` table applied to goods after that discount, free EU shipping from €120 of goods (otherwise €9.90), Club plans excluded from discounts and shipping, one Club plan per cart, at most 24 of a product. Line keys are `id` or `id@option`.

The age check only applies to wine: `totals.ageCheck` is `true` when the cart holds a wine or a Club plan. Then `POST /orders` needs `details.age: true`, otherwise it answers 422 "You must confirm you are 18 or older" with `issues: [{ path: "/details/age", message }]`, the same shape as a 400, so the form can show it on the checkbox. Standard delivery then reads "adult signature". An oil-only cart needs no confirmation, and standard delivery reads "no signature needed". Signup has no age check.

Orders re-price the cart in the same transaction, so clients can't change totals.

## Accounts

Browsing and the cart are public; checking out needs an account (🔒 in the table). `POST /auth/signup` and `/auth/login` set an httpOnly `session` cookie holding a JWT signed with `jwtSecret`, valid for 30 days; `/auth/logout` clears it. Passwords are hashed with scrypt.

The request schemas follow the storefront's form rules, with the lengths and patterns in `config/constants.ts`:

- **Password** (signup and login): 8–50 characters with a lowercase letter, an uppercase letter, a number and a special character, and no spaces. Each missing rule comes back as its own message: "Add a lowercase letter", "Add an uppercase letter", "Add a number", "Add a special character", "Remove the spaces".
- **First and last name** (signup, `PATCH /account`, order details): trimmed, 1–50 characters, starting with a letter and then only letters, spaces, hyphens, apostrophes and dots ("Use letters, spaces, hyphens and apostrophes only").
- **Phone** (signup, account, order): empty, or a complete international number with `+` and the country code, checked with libphonenumber-js. Numbers are stored in international format, such as `+380 91 234 5678`.

Protected routes answer 401 without a valid session. To find out whether someone is logged in, call `GET /auth/session`: it answers 200 with the account, or with `null` (clearing a stale cookie), so pages don't log a 401 on every load. The order email always goes to the account email, and each order saves its name, phone and delivery address back to the account to prefill the next checkout.

### Google sign-in

"Continue with Google" is a plain link to `GET /api/v1/auth/google?returnTo=/checkout`; the API runs the whole OAuth flow and the storefront never sees a Google token or the client secret.

1. `/auth/google` keeps a random `state` and the `returnTo` path in a signed, httpOnly `oauth_state` cookie for 10 minutes, and redirects to Google. `returnTo` must start with a single `/`; anything else becomes `/account`.
2. Google sends the customer back to `/auth/google/callback`. The API checks `state` against the cookie and clears it, exchanges the code, and verifies the ID token's signature, audience, issuer and expiry, and that Google has verified the email.
3. The account is found by Google id, else created with the Google name, no phone and no password. If an account with a password already has that email, Google is not linked to it, because password signup doesn't prove anyone owns the email: whoever made it could otherwise keep a way into the account the Google user goes on to fill. The callback then redirects to `appUrl/login?authError=google_password&returnTo=…`, so the storefront can ask the customer to log in with their password. The API sets the same `session` cookie as `/auth/login` and redirects to `appUrl` + `returnTo`.

If anything else goes wrong (the customer cancels, the state doesn't match, the cookie expired, Google refuses the code), the callback redirects to `appUrl/login?authError=google&returnTo=…` instead of showing an error. `GET /auth/providers` answers `{ google: true }` only when Google is configured, so the storefront can hide the button. An account created with Google has no password: `/auth/login` answers it with the usual 401, and `/auth/signup` with its email answers 409 "This email signs in with Google".

Set it up in the [Google Cloud console](https://console.cloud.google.com/apis/credentials): configure the OAuth consent screen (scopes `openid`, `email`, `profile`), then **Create credentials → OAuth client ID → Web application**, and add the callback under **Authorized redirect URIs**. Then set:

| Variable             | Development                                         | Production                                  |
| -------------------- | --------------------------------------------------- | ------------------------------------------- |
| `googleClientId`     | from the OAuth client                               | from the OAuth client                       |
| `googleClientSecret` | from the OAuth client                               | from the OAuth client                       |
| `googleRedirectUri`  | `http://localhost:5173/api/v1/auth/google/callback` | API origin + `/api/v1/auth/google/callback` |
| `appUrl`             | `http://localhost:5173`                             | the storefront origin                       |

In development the callback goes through the storefront's `/api` proxy, so the `session` cookie lands on the storefront's origin like every other API call. Leave `googleClientId` empty to turn Google sign-in off.

### Human check (Cloudflare Turnstile)

`POST /auth/login` and `POST /auth/signup` take an optional `turnstileToken`, the token the [Turnstile](https://developers.cloudflare.com/turnstile/) widget gives the storefront's form. With `turnstileSecretKey` set, the API confirms it with Cloudflare's `siteverify` (sending the token and the customer's IP, with a 5-second timeout) before it looks at the email or password, so bots calling the API directly are stopped too:

- a missing, invalid, expired or already used token answers **403** "We couldn't confirm you're a person. Try again.";
- if Cloudflare can't be reached or answers with an error, the API answers **503** "Try again in a moment." instead of letting the request through.

The storefront can show both messages as they are. Leave `turnstileSecretKey` empty to turn the check off (local development and tests). Google sign-in and `/newsletter` don't use it. Turnstile is free: create a widget under **Turnstile** in the Cloudflare dashboard; its site key goes to the storefront and its secret key here. For trying it out, Cloudflare has test secrets:

| `turnstileSecretKey`                  | Every token                  |
| ------------------------------------- | ---------------------------- |
| `1x0000000000000000000000000000000AA` | passes                       |
| `2x0000000000000000000000000000000AA` | fails (403)                  |
| `3x0000000000000000000000000000000AA` | counts as already used (403) |

Behind a proxy or load balancer, set Fastify's `trustProxy` so the IP sent to Cloudflare is the customer's, not the proxy's.

## Payments

`POST /orders` stores the order and answers with the order and what the customer should do next:

- **Card or Apple / Google Pay** (`pay: 'card' | 'wallet'`): the order is `pending_payment` and `payment` is `{ method: 'stripe', clientSecret }`. The storefront uses Stripe's deferred Payment Element: it mounts without a secret and passes `clientSecret` to `stripe.confirmPayment()`, which offers cards and wallets by itself. The cart stays as it is until payment succeeds, so a declined card loses nothing. When Stripe sends `payment_intent.succeeded` to the webhook, the API checks the amount, marks the order `paid` and sends the confirmation email. The cart cookie remembers the pending order, so the next cart request from that browser empties it. After `confirmPayment()` the frontend can call `GET /orders/:id`, which also asks Stripe directly in case the webhook hasn't arrived yet.
- **No Stripe keys** (development): card orders are paid on the spot and `payment` is `{ method: 'none' }`.

Unpaid card orders stay payable, and nothing cancels or expires them by itself:

- **Same checkout again:** when the cart cookie points to the customer's `pending_payment` order and `POST /orders` asks for exactly the same lines, details, delivery, address and total, it returns that order and its payment instead of creating a new one. It asks Stripe first: if the order was paid in the meantime, the cart empties and the request answers 409 "Your cart is empty". If anything differs, it creates a new order and leaves the old one payable.
- **`POST /orders/:id/payment`** pays an older unpaid order at the total the customer accepted, without re-pricing, and answers like `POST /orders`. It checks with Stripe first and answers 409 "This order is already paid" or "This order is cancelled" when it can't be paid. If an item is sold out (`left`), it answers 409 "<item> is no longer available" and leaves the order as it is. It reuses the order's Stripe payment, or starts a new one when Stripe has cancelled it. Paying the cart's own pending order empties the cart once it's paid; paying any other order leaves the cart alone.
- **`POST /orders/:id/cancel`** cancels an unpaid order: it cancels the Stripe payment so it can't be charged later, marks the order `cancelled`, and if it was the cart's pending order, the cart becomes a normal cart again with its lines. It answers 409 when the order is already paid or cancelled, or when the payment is still processing.
- Both answer 404 for orders of other accounts. A `payment_intent.canceled` webhook doesn't cancel the order: a new payment can still be started for it.

Statuses: `pending_payment`, `paid`, `shipped`, `cancelled`. There is no bank transfer: `pay` is `card` or `wallet`. The confirmation email is sent once per order, even when Stripe retries a webhook.

To set up Stripe, put the test keys (`stripeSecretKey`, `stripeWebhookSecret`) in `secrets/config.development.enc.json`, decrypt it again, and in development forward events with the Stripe CLI:

```sh
stripe listen --forward-to localhost:3000/webhooks/stripe   # prints the whsec_ secret
```

In production, add a webhook endpoint at `https://<api-host>/webhooks/stripe` for `payment_intent.succeeded`, `payment_intent.payment_failed` and `payment_intent.canceled` in the Stripe dashboard.

## Email

With `resendApiKey` set, emails go through [Resend](https://resend.com) from `emailFrom` (a domain verified in Resend). Without it, nothing is sent: in development the whole email is written to the server log, and in any other `nodeEnv` the log only gets its subject, never the recipient or the text. Customers then get no confirmation, so set the key before taking real orders.

## Layout

A request goes route → controller → service → repository, with Zod DTOs describing what goes in and out.

```
src/
  server.ts            starts the server: reads the settings, picks adapters, listens
  app.ts               buildApp(): registers plugins and routes (tests use it too)
  config/              settings.ts (validated settings), configFile.ts (reads secrets/config.json), constants.ts (shop rules)
  routes/              URL tree: one index.ts per path, mapping methods to controllers
    api/<resource>/      site, wines, oils, club-plans, growers, articles, search, quiz, cart, auth, account, orders, newsletter
    webhooks/stripe/     raw-body webhook endpoint
    health/
  controllers/         HTTP layer: read the request, call a service, shape the reply
  dto/                 Zod schemas per route: params, query, body, responses (also feed /docs)
  services/            use cases and business rules; take the database or Deps, know nothing about HTTP
  repositories/        Drizzle queries, one file per table or aggregate
  adapters/            outside services behind an interface: payments (Stripe, fake), email (Resend, log), sign-in (Google), human check (Turnstile, off)
  plugins/             Fastify plugins: dependencies, error handler, CORS, cookies, JWT auth, static assets, Swagger
  lib/                 domain logic without I/O: pricing, cart options, search, quiz scoring, order view, email templates
  utils/               generic helpers: errors, money, HTML escaping, null stripping
  types/               domain, account, cart, order, dependency and Fastify types
  db/                  Drizzle schema, client, migration runner, seed (seed/data is the storefront content)
secrets/               encrypted settings (SOPS), plus the local config.json
scripts/               the Render build
drizzle/               SQL migrations
public/assets/         pictures served at /assets
test/                  Vitest
```

To add an endpoint, add a schema to `dto/`, a function to `services/` (and to `repositories/` if it needs a new query), a handler to `controllers/`, then wire it in `routes/api/<resource>/index.ts`. Controllers are typed from the DTO with `Request<typeof schema>` and `Reply<typeof schema>` from `types/http.ts`.
