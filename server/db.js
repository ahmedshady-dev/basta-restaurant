'use strict';

/* The database: one SQLite file, created and seeded on first start.
 *
 * Money is stored in piastres (1 EGP = 100 piastres) as an integer. Storing
 * money as a float is how totals end up off by a piastre after a few
 * multiplications, so every price and every total here is an integer and only
 * the browser formats it for display.
 */

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS categories (
    id       INTEGER PRIMARY KEY,
    name     TEXT    NOT NULL,
    slug     TEXT    NOT NULL UNIQUE,
    position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS dishes (
    id          INTEGER PRIMARY KEY,
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    name        TEXT    NOT NULL,
    description TEXT    NOT NULL,
    price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
    image       TEXT    NOT NULL DEFAULT '',
    vegetarian  INTEGER NOT NULL DEFAULT 0,
    available   INTEGER NOT NULL DEFAULT 1,
    position    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY,
    name          TEXT    NOT NULL,
    email         TEXT    NOT NULL UNIQUE,
    phone         TEXT    UNIQUE,
    role          TEXT    NOT NULL DEFAULT 'customer' CHECK (role IN ('owner', 'staff', 'customer')),
    password_hash TEXT    NOT NULL,
    password_salt TEXT    NOT NULL,
    active        INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT    PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT    NOT NULL,
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS orders (
    id            INTEGER PRIMARY KEY,
    reference     TEXT    NOT NULL UNIQUE,
    customer_name TEXT    NOT NULL,
    phone         TEXT    NOT NULL,
    note          TEXT    NOT NULL DEFAULT '',
    total_cents   INTEGER NOT NULL CHECK (total_cents >= 0),
    status        TEXT    NOT NULL DEFAULT 'new',
    user_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS order_items (
    id               INTEGER PRIMARY KEY,
    order_id         INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    dish_id          INTEGER NOT NULL REFERENCES dishes(id),
    name             TEXT    NOT NULL,
    unit_price_cents INTEGER NOT NULL,
    quantity         INTEGER NOT NULL CHECK (quantity > 0)
);

CREATE TABLE IF NOT EXISTS reservations (
    id         INTEGER PRIMARY KEY,
    reference  TEXT    NOT NULL UNIQUE,
    name       TEXT    NOT NULL,
    phone      TEXT    NOT NULL,
    date       TEXT    NOT NULL,
    time       TEXT    NOT NULL,
    party_size INTEGER NOT NULL CHECK (party_size BETWEEN 1 AND 20),
    note       TEXT    NOT NULL DEFAULT '',
    status     TEXT    NOT NULL DEFAULT 'booked',
    user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_dishes_category ON dishes(category_id);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_reservations_slot ON reservations(date, time);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_reservations_user ON reservations(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
`;

/* The menu the restaurant starts with. Prices are in piastres. */
const SEED_MENU = [
    {
        name: 'Mezze & starters',
        slug: 'mezze',
        dishes: [
            { name: "Ta'meya", description: 'Four fava-bean patties, crisp outside, green inside, with tahini.', price: 4500, vegetarian: 1, image: 'tameya.jpg' },
            { name: 'Baba ghanoush', description: 'Smoked aubergine mashed with tahini, lemon and olive oil. Served with baladi bread.', price: 5500, vegetarian: 1 , image: 'baba-ghanoush.jpg' },
            { name: 'Lentil soup', description: 'Red lentils cooked down with onion and cumin, finished with lemon.', price: 4000, vegetarian: 1 , image: 'lentil-soup.jpg' },
            { name: 'Cheese sambousek', description: 'Three fried pastry parcels filled with salty white cheese and mint.', price: 5000, vegetarian: 1 , image: 'sambousek.jpg' }
        ]
    },
    {
        name: 'From the grill',
        slug: 'grill',
        dishes: [
            { name: 'Hawawshi', description: 'Minced beef, onion and chilli baked inside baladi bread until the crust crackles.', price: 9500 , image: 'hawawshi.jpg' },
            { name: 'Kofta', description: 'Charcoal-grilled minced beef skewers with parsley and onion, served with rice.', price: 14000 , image: 'kofta.jpg' },
            { name: 'Half grilled chicken', description: 'Marinated in garlic and lemon, grilled over charcoal, with garlic sauce.', price: 16500 , image: 'grilled-chicken.jpg' },
            { name: 'Mixed grill', description: 'Kofta, shish tawook and lamb chops on one plate, with rice and salad.', price: 29000 , image: 'mixed-grill.jpg' }
        ]
    },
    {
        name: 'House classics',
        slug: 'classics',
        dishes: [
            { name: 'Koshary', description: 'Rice, lentils and pasta under spiced tomato sauce, chickpeas and crisp onions.', price: 8500, vegetarian: 1 , image: 'koshary.jpg' },
            { name: 'Molokhia', description: 'Jute-leaf stew with garlic and coriander, served with rice and chicken.', price: 13000 , image: '' },
            { name: 'Fattah', description: 'Layers of rice, toasted bread and beef in a garlicky tomato and vinegar sauce.', price: 17500 , image: 'fattah.jpg' },
            { name: 'Bamia', description: 'Okra stewed with tomato and lamb, served with rice.', price: 14500 , image: 'bamia.jpg' }
        ]
    },
    {
        name: 'Desserts',
        slug: 'desserts',
        dishes: [
            { name: 'Om Ali', description: 'Baked pastry with milk, nuts and raisins, served hot in its dish.', price: 7000, vegetarian: 1 , image: 'om-ali.jpg' },
            { name: 'Basbousa', description: 'Semolina cake soaked in syrup, with a spoon of cream on the side.', price: 5000, vegetarian: 1 , image: 'basbousa.jpg' },
            { name: 'Rice pudding', description: 'Cold, thick and dusted with cinnamon.', price: 4500, vegetarian: 1 , image: 'rice-pudding.jpg' }
        ]
    },
    {
        name: 'Drinks',
        slug: 'drinks',
        dishes: [
            { name: 'Karkade', description: 'Hibiscus tea, hot or iced, sweetened to taste.', price: 2500, vegetarian: 1 , image: 'karkade.jpg' },
            { name: 'Fresh mint tea', description: 'Black tea with a handful of fresh mint.', price: 2000, vegetarian: 1 , image: 'mint-tea.jpg' },
            { name: 'Turkish coffee', description: 'Ground fine, cooked on the flame, served with sugar or without.', price: 3000, vegetarian: 1 , image: 'turkish-coffee.jpg' },
            { name: 'Sugarcane juice', description: 'Pressed to order, served cold with a slice of lemon.', price: 3500, vegetarian: 1 , image: 'sugarcane-juice.jpg' }
        ]
    }
];

/** Open (or create) the database file and make sure the tables exist. */
function openDatabase(file) {
    if (file !== ':memory:') {
        fs.mkdirSync(path.dirname(file), { recursive: true });
    }
    const db = new Database(file);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.exec(SCHEMA);

    /* A database created before the photos existed has no `image` column.
       Adding it here means an old data/restaurant.db keeps working. */
    const columns = db.prepare('PRAGMA table_info(dishes)').all().map((column) => column.name);
    if (!columns.includes('image')) {
        db.exec("ALTER TABLE dishes ADD COLUMN image TEXT NOT NULL DEFAULT ''");
    }

    /* A database made before email sign-in has users keyed by phone only.
       SQLite cannot drop NOT NULL in place, so that table is rebuilt once with
       the new shape and every existing account keeps its id, so its orders and
       bookings stay attached. The old phone becomes a placeholder address that
       its owner can replace on the account page. */
    const userColumns = db.prepare('PRAGMA table_info(users)').all().map((column) => column.name);
    if (!userColumns.includes('email')) {
        db.pragma('foreign_keys = OFF');
        db.exec(`
            BEGIN;
            CREATE TABLE users_new (
                id            INTEGER PRIMARY KEY,
                name          TEXT    NOT NULL,
                email         TEXT    NOT NULL UNIQUE,
                phone         TEXT    UNIQUE,
                role          TEXT    NOT NULL DEFAULT 'customer' CHECK (role IN ('owner', 'staff', 'customer')),
                password_hash TEXT    NOT NULL,
                password_salt TEXT    NOT NULL,
                active        INTEGER NOT NULL DEFAULT 1,
                created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
            );
            INSERT INTO users_new (id, name, email, phone, role, password_hash, password_salt, active, created_at)
            SELECT id, name, lower(phone) || '@phone.local', phone, role, password_hash, password_salt, active, created_at
            FROM users;
            DROP TABLE users;
            ALTER TABLE users_new RENAME TO users;
            COMMIT;
        `);
        db.pragma('foreign_keys = ON');
    }

    /* A database made before accounts existed has no owner on its orders or
       bookings. The tables above are created if missing; these two columns
       have to be added to a table that already exists. */
    for (const table of ['orders', 'reservations']) {
        const names = db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name);
        if (!names.includes('user_id')) {
            db.exec(`ALTER TABLE ${table} ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE SET NULL`);
        }
    }

    return db;
}

/** Fill an empty database with the menu. Safe to call on every start. */
function seed(db) {
    const existing = db.prepare('SELECT COUNT(*) AS count FROM dishes').get();
    if (existing.count > 0) return { seeded: false, dishes: existing.count };

    const insertCategory = db.prepare(
        'INSERT INTO categories (name, slug, position) VALUES (?, ?, ?)'
    );
    const insertDish = db.prepare(
        `INSERT INTO dishes (category_id, name, description, price_cents, vegetarian, position, image)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    const run = db.transaction(() => {
        SEED_MENU.forEach((category, categoryIndex) => {
            const { lastInsertRowid } = insertCategory.run(category.name, category.slug, categoryIndex);
            category.dishes.forEach((dish, dishIndex) => {
                insertDish.run(lastInsertRowid, dish.name, dish.description, dish.price,
                               dish.vegetarian || 0, dishIndex, dish.image || '');
            });
        });
    });
    run();

    const count = db.prepare('SELECT COUNT(*) AS count FROM dishes').get();
    return { seeded: true, dishes: count.count };
}

module.exports = { openDatabase, seed, SCHEMA, SEED_MENU };
