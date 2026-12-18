# Basta — a restaurant site with a real back end

A small restaurant site that actually works end to end: the menu comes out of a
database, an order you place is priced and saved on the server, a table booking
is checked against the bookings already in that slot, and a staff page lists
both.

Built to learn how a front end, a back end and a database fit together, so the
three are kept deliberately separate and small enough to read.

- **Front end** — plain HTML, CSS and JavaScript. No framework, no build step.
- **Back end** — Node and Express.
- **Database** — SQLite, one file, through `better-sqlite3`.

The restaurant, its address and its phone number are invented. Everything else
is real: the code runs, the database is written to, and the tests pass.

## Run it

You need Node 18.17 or newer.

```bash
npm install
npm start
```

Then open **http://localhost:3000**.

The first start creates `data/restaurant.db`, makes the tables and fills the
menu, so there is nothing to set up by hand. The staff page is at
**http://localhost:3000/admin.html** and asks for the admin key, which is
`admin` unless you set one:

```bash
ADMIN_KEY=something-long npm start
```

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `3000` | Port the server listens on |
| `ADMIN_KEY` | `admin` | Key the staff page sends to `/api/admin/*` |
| `DB_PATH` | `data/restaurant.db` | Where the SQLite file lives |

Other commands:

```bash
npm test        # 14 API tests, against a temporary database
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
- **Staff page.** `/admin.html` lists every order and booking and lets you move
  an order between `new`, `preparing`, `done` and `cancelled`.

## The API

| Method | Path | What it does |
| --- | --- | --- |
| `GET` | `/api/menu` | Categories with their dishes |
| `GET` | `/api/health` | Dish and order counts, for a quick check |
| `POST` | `/api/orders` | Place an order |
| `GET` | `/api/orders/:reference` | Look an order up by its code |
| `POST` | `/api/reservations` | Book a table |
| `GET` | `/api/reservations/:reference` | Look a booking up by its code |
| `GET` | `/api/admin/orders` | All orders (needs `x-admin-key`) |
| `PATCH` | `/api/admin/orders/:id` | Change an order's status |
| `GET` | `/api/admin/reservations` | All bookings (needs `x-admin-key`) |
| `PATCH` | `/api/admin/reservations/:id` | Change a booking's status |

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

- No customer accounts: an order is found by its code, not by signing in.
- The admin key is one shared secret, not a user system. Fine for a demo, not
  for a real restaurant.
- No payments. The order is a request; payment happens at the table.
- No rate limiting, so a script could place orders in a loop.
- One process and one SQLite file: simple, but not built for traffic.
