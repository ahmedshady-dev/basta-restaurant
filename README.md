# Basta — a restaurant site with a real back end

A small restaurant site that actually works end to end: the menu comes out of a
database, an order you place is priced and saved on the server, a table booking
is checked against the bookings already in that slot, and the restaurant side
lists both as they come in. People sign in: the owner, the staff, and the
customers, each seeing what belongs to them.

Built to learn how a front end, a back end and a database fit together, so the
three are kept deliberately separate and small enough to read.

- **Front end** — plain HTML, CSS and JavaScript. No framework, no build step.
- **Back end** — Node and Express.
- **Database** — SQLite, one file, through `better-sqlite3`.

The restaurant, its address, its phone number and the demo owner account are
invented. Everything else is real: the code runs, the database is written to,
and the tests pass. A real owner address is supplied at deploy time through the
`OWNER_EMAILS` environment variable and is never committed.

## Run it

You need Node 18.17 or newer.

```bash
npm install
npm start
```

Then open **http://localhost:3000**.

The first start creates `data/restaurant.db`, makes the tables, fills the menu
and makes the owner account. The owner's addresses come from the
**`OWNER_EMAILS`** environment variable, never from a file in the repository,
and the owner's password is printed **once**, in the terminal, and never shown
again. Write it down:

```
Owner account made just now (write this down, it is not shown again):
email      you@example.com
password   <twelve random characters>
```

This repository ships with a made-up owner, `owner@basta.demo`, in
`config/owner.json`, so a clone runs without anybody's real address in it. To
run the restaurant as yourself, set your own address at deploy time:

```bash
OWNER_EMAILS=you@yourdomain.com OWNER_PASSWORD='choose one' npm start
```

Sign in at **http://localhost:3000/account.html** with that email, then change
the password from the account page. Any account whose address is in
`OWNER_EMAILS` (or in the owner config file) is the owner, so the address is the
thing that decides.

**A real address is supplied at deploy time, never committed.** `config/owner.json`
is in a public repository: anything written into it is public the moment it is
pushed, and it stays in the git history even after it is removed. Set
`OWNER_EMAILS` in the environment where the app runs (a shell export, a systemd
unit, a host's dashboard), or point `OWNER_CONFIG` at a file outside the
repository and keep that file out of version control.

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `3000` | Port the server listens on |
| `OWNER_CONFIG` | `config/owner.json` | A JSON file with the owner's name and email. This repo ships a made-up one, `owner@basta.demo` |
| `OWNER_EMAILS` | — | The owner's real addresses, comma-separated, set at deploy time. Never commit one |
| `OWNER_PASSWORD` | generated | Owner's password on first start, printed once |
| `ADMIN_KEY` | generated | Second door for `/api/admin/*`, see below |
| `DB_PATH` | `data/restaurant.db` | Where the SQLite file lives |

If `config/owner.json` is missing, or holds no address, and no owner exists
yet, the first account to sign up becomes the owner, so a fresh clone is never
locked out. That is also how a deploy with only `OWNER_EMAILS` starts clean.

There is no default admin key. If `ADMIN_KEY` is not set, one is generated on
first start and kept in `data/admin-key.txt` (mode 600, and `data/` is in
`.gitignore`), so it survives a restart without ever living in the code.

Other commands:

```bash
npm test        # 27 API tests, against a temporary database
npm run seed    # wipe the menu, orders and bookings, refill the menu (asks first)
npm run preview # build a static copy of the interface in preview/
```

## What you can do on the site

- **Browse the menu.** Every dish, price and description is fetched from
  `GET /api/menu`, which reads the `dishes` table. Nothing is hard-coded in the
  page.
- **Build an order.** Add dishes, change quantities, then give a name and a
  phone. The browser sends dish ids and quantities only; the server looks up
  each price, adds up the total and saves the order and its lines in one
  transaction. You get back a code like `BK-HLPUG`.
- **Book a table.** Pick a date, a half-hour slot and how many people. The
  server refuses a slot that is already full and gives you a code like
  `TB-7Q3EN`.
- **Sign in.** People sign in with an **email** and a password; a phone number
  is an optional contact detail on the account, not the key. `/account.html`
  signs a customer in or makes them an account, and
  shows their own orders and bookings. Anyone who signs up from that form is a
  customer; staff and owner accounts are made by the owner, and an address in
  `OWNER_EMAILS` (or in the owner config file) is always the owner.
- **Order as a customer.** The order is saved against the account, so it appears
  in "your orders" and in the restaurant's queue at the same time.
- **The restaurant side.** `/admin.html` lists every order and booking and lets
  you move an order between `new`, `preparing`, `done` and `cancelled`. Staff
  see the queues; the owner also sees the day's figures and the people list.

## The API

| Method | Path | What it does |
| --- | --- | --- |
| `GET` | `/api/menu` | Categories with their dishes |
| `GET` | `/api/health` | Dish and order counts, for a quick check |
| `POST` | `/api/orders` | Place an order |
| `GET` | `/api/orders/:reference` | Look an order up by its code |
| `POST` | `/api/reservations` | Book a table |
| `GET` | `/api/reservations/:reference` | Look a booking up by its code |
| `POST` | `/api/auth/register` | Make a customer account and sign in |
| `POST` | `/api/auth/login` | Sign in with email and password |
| `POST` | `/api/auth/logout` | End the session |
| `GET` | `/api/auth/me` | Who is signed in, or `null` |
| `POST` | `/api/auth/password` | Change your own password |
| `GET` | `/api/account/orders` | Your own orders |
| `GET` | `/api/account/reservations` | Your own bookings |
| `GET` | `/api/admin/orders` | All orders (staff or owner) |
| `PATCH` | `/api/admin/orders/:id` | Change an order's status |
| `GET` | `/api/admin/reservations` | All bookings (staff or owner) |
| `PATCH` | `/api/admin/reservations/:id` | Change a booking's status |
| `GET` | `/api/admin/summary` | Today's orders and takings (owner) |
| `GET` | `/api/admin/users` | Every account, with order counts (owner) |
| `POST` | `/api/admin/staff` | Make a staff account (owner) |
| `PATCH` | `/api/admin/users/:id` | Switch an account on or off (owner) |

## Accounts and roles

Three roles, and the server decides what each one may do on every request. The
browser never decides anything: it sends a session cookie and the server looks
up who that is.

| | Customer | Staff | Owner |
| --- | --- | --- | --- |
| Order and book | yes | yes | yes |
| See their own orders | yes | yes | yes |
| See every order and booking | no | yes | yes |
| Change an order's status | no | yes | yes |
| Today's figures | no | no | yes |
| The people list, adding staff, switching accounts off | no | no | yes |

How it works, in three lines:

- **Passwords** are never stored. `scrypt` with a random 16-byte salt, and the
  hash is compared in constant time.
- **Sessions** are a random 32-byte token in an `HttpOnly`, `SameSite=Lax`
  cookie. The database keeps only its SHA-256, so a copy of the database is not
  a set of live logins.
- **The owner is an address.** `OWNER_EMAILS` carries the real one, set at
  deploy time; `config/owner.json` only ships a made-up demo address. An account
  with one of those addresses is the owner, even if its row in the database says
  otherwise, so nobody can be locked out by a stray update.
- **The admin key** still works and counts as the owner, for the restaurant's
  own machines. It is optional and has no default: without `ADMIN_KEY` the
  server generates one and keeps it in `data/admin-key.txt`.

An order in, and the answer:

```bash
curl -X POST http://localhost:3000/api/orders \
  -H 'Content-Type: application/json' \
  -d '{"customer":{"name":"Ahmed Shady","phone":"01012384503"},
       "note":"extra tahini",
       "items":[{"dishId":1,"quantity":2},{"dishId":9,"quantity":1}]}'
```

```json
{"order":{"id":1,"reference":"BK-HLPUG","status":"new","totalCents":17500,
          "items":[{"dishId":1,"name":"Ta'meya","unitPriceCents":4500,"quantity":2},
                   {"dishId":9,"name":"Koshary","unitPriceCents":8500,"quantity":1}]}}
```

Errors come back with a code and a message a page can show as it is:

```json
{"error":{"code":"slot_full","message":"That time is fully booked. Please pick another."}}
```

## How it is put together

```
server/db.js       the schema, the seed menu, opening the database file
server/app.js      every route, and the rules that go with them
server/index.js    starts the server
server/seed.js     refills the menu from the command line
public/index.html  the site
public/admin.html  the staff page
public/app.js      menu, cart and checkout
public/booking.js  the booking form
public/admin.js    the staff tables
public/shared.js   the fetch helper and the money formatter
scripts/           the static preview builder
tests/api.test.js  the API tests
```

Four decisions worth knowing about:

**Money is an integer.** Prices are stored in piastres (1 EGP = 100 piastres)
and only divided by 100 when they are printed. Floats and money do not mix.

**The server does not trust the browser.** A request may say a dish costs one
piastre; the server looks the price up in its own table and uses that. The test
suite checks this on purpose.

**One transaction per order.** The order row and its lines are written together,
so a half-written order cannot exist if something fails in the middle.

**The rules live next to the data.** The half-hour booking slots, the 24-guest
capacity per slot and the "no dish that is not on the menu" rule are all in
`server/app.js`, where the database is, not in the page.

## Tests

```bash
npm test
```

Thirteen tests run against a temporary database: the menu shape, an order being
priced by the server, a price in the request being ignored, duplicate dishes
merging, unknown dishes and bad quantities being refused, a full booking slot
being refused, a bad date or a time in the past being refused, the admin key
being required, and the pages being served.

## The static preview

`npm run preview` builds `preview/`: a copy of the interface with `menu.json`
exported from the real database and a small script that answers the API calls in
the page. It exists so the interface can be shown on a host that only serves
files. It is not a second version of the app: orders and bookings there are not
saved anywhere.

## Localhost, and letting other people in

`npm start` serves the site on `localhost`, which means this computer only.
Nobody else can open it, because there is no address on the internet pointing at
your machine.

To let anyone open it you need a host that runs Node and keeps the SQLite file
between restarts. The usual free options are Render, Railway, Fly.io and
Cloudflare (with D1 instead of SQLite), and each needs an account first. One
thing to watch: on hosts with an ephemeral filesystem, a SQLite file is lost when
the service restarts or redeploys, so the orders would disappear. Hosts with a
persistent volume, or a managed database, keep them.

## Photographs

The food photographs come from [Wikimedia Commons](https://commons.wikimedia.org). They are
downloaded into `public/images/`, cropped to 4:3 and resized to 720x540 (the hero to
1600x900) so the page stays quick, and they are not hotlinked. Every one is under a free
licence that allows reuse with attribution; the credits are below and in `credits.json`.

| File | Dish | Photographer | Licence | Source |
| --- | --- | --- | --- | --- |
| `public/images/hero.jpg` | Hero photograph | Abdulsalam Al Dabbagh | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Iraqi_Mixed_Grill_Platter_with_Traditional_Accompaniments.jpg) |
| `public/images/tameya.jpg` | Ta'meya | Bahnfrend | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:4pcs_Falafel,_Petra_Restaurant,_2026_(01).jpg) |
| `public/images/baba-ghanoush.jpg` | Baba ghanoush | MartinSamarov | CC BY 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:%D0%88%D0%BE%D1%80%D0%B4%D0%B0%D0%BD%D1%81%D0%BA%D0%B8_%D0%9C%D1%83%D1%82%D0%B0%D0%B1%D0%B0%D0%BB_(01).jpg) |
| `public/images/lentil-soup.jpg` | Lentil soup | Whoisjohngalt | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Bowl_of_lentil_soup_with_green_and_red_lentils.jpg) |
| `public/images/sambousek.jpg` | Cheese sambousek | Obada jazmawi | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Uncooked_fatayer_on_a_platter.jpg) |
| `public/images/hawawshi.jpg` | Hawawshi | DaliaElshafie8 | CC BY 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:20220426_150438_Original.jpg) |
| `public/images/kofta.jpg` | Kofta | Turnopoems | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Koftet-el-hati.jpg) |
| `public/images/grilled-chicken.jpg` | Half grilled chicken | OneTrueKingLives | CC0 | [Commons](https://commons.wikimedia.org/wiki/File:Charcoal_Chicken.jpg) |
| `public/images/mixed-grill.jpg` | Mixed grill | Abdulsalam Al Dabbagh | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Iraqi_Mixed_Grill_Platter_with_Traditional_Accompaniments.jpg) |
| `public/images/koshary.jpg` | Koshary | Dina Said | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Egyptian_food_Koshary.jpg) |
| `public/images/fattah.jpg` | Fattah | روتانا | CC BY 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Hummus_Fatteh_with_Meat.jpg) |
| `public/images/bamia.jpg` | Bamia | Linason Blessing | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Okra_soup_with_stew.jpg) |
| `public/images/om-ali.jpg` | Om Ali | Reem Al-Kashif | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Om_Ali_Dessert.jpg) |
| `public/images/basbousa.jpg` | Basbousa | Biser Todorov | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Revane.jpg) |
| `public/images/rice-pudding.jpg` | Rice pudding | stu_spivack | CC BY-SA 2.0 | [Commons](https://commons.wikimedia.org/wiki/File:Rice_pudding_bowl.jpg) |
| `public/images/karkade.jpg` | Karkade | claralieu | CC BY 2.0 | [Commons](https://commons.wikimedia.org/wiki/File:A_glass_of_hibiscus_tea_01.jpg) |
| `public/images/mint-tea.jpg` | Fresh mint tea | Сок Сыр Чай | CC0 | [Commons](https://commons.wikimedia.org/wiki/File:Mint-tea.jpg) |
| `public/images/turkish-coffee.jpg` | Turkish coffee | Leeturtle | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:A_cup_of_Turkish_coffee.jpg) |
| `public/images/sugarcane-juice.jpg` | Sugarcane juice | Fgnievinski | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Glass_of_sugarcane_juice.jpg) |

If you swap a photo, update this table too: the licence has to travel with the picture.

## What it does not do

- No email verification: an address is taken at face value, so nobody proves
  they own it, and there is no "forgot my password" mail.
- The admin key is one shared secret, not a user system. Fine for a demo, not
  for a real restaurant.
- No payments. The order is a request; payment happens at the table.
- No rate limiting, so a script could place orders in a loop.
- One process and one SQLite file: simple, but not built for traffic.
