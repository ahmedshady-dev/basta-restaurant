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
    vegetarian  INTEGER NOT NULL DEFAULT 0,
    available   INTEGER NOT NULL DEFAULT 1,
    position    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS orders (
    id            INTEGER PRIMARY KEY,
    reference     TEXT    NOT NULL UNIQUE,
    customer_name TEXT    NOT NULL,
    phone         TEXT    NOT NULL,
    note          TEXT    NOT NULL DEFAULT '',
    total_cents   INTEGER NOT NULL CHECK (total_cents >= 0),
    status        TEXT    NOT NULL DEFAULT 'new',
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
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_dishes_category ON dishes(category_id);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_reservations_slot ON reservations(date, time);
`;

/* The menu the restaurant starts with. Prices are in piastres. */
const SEED_MENU = [
    {
        name: 'Mezze & starters',
        slug: 'mezze',
        dishes: [
            { name: "Ta'meya", description: 'Four fava-bean patties, crisp outside, green inside, with tahini.', price: 4500, vegetarian: 1 },
            { name: 'Baba ghanoush', description: 'Smoked aubergine mashed with tahini, lemon and olive oil. Served with baladi bread.', price: 5500, vegetarian: 1 },
            { name: 'Lentil soup', description: 'Red lentils cooked down with onion and cumin, finished with lemon.', price: 4000, vegetarian: 1 },
            { name: 'Cheese sambousek', description: 'Three fried pastry parcels filled with salty white cheese and mint.', price: 5000, vegetarian: 1 }
        ]
    },
    {
        name: 'From the grill',
        slug: 'grill',
        dishes: [
            { name: 'Hawawshi', description: 'Minced beef, onion and chilli baked inside baladi bread until the crust crackles.', price: 9500 },
            { name: 'Kofta', description: 'Charcoal-grilled minced beef skewers with parsley and onion, served with rice.', price: 14000 },
            { name: 'Half grilled chicken', description: 'Marinated in garlic and lemon, grilled over charcoal, with garlic sauce.', price: 16500 },
            { name: 'Mixed grill', description: 'Kofta, shish tawook and lamb chops on one plate, with rice and salad.', price: 29000 }
        ]
    },
    {
        name: 'House classics',
        slug: 'classics',
        dishes: [
            { name: 'Koshary', description: 'Rice, lentils and pasta under spiced tomato sauce, chickpeas and crisp onions.', price: 8500, vegetarian: 1 },
            { name: 'Molokhia', description: 'Jute-leaf stew with garlic and coriander, served with rice and chicken.', price: 13000 },
            { name: 'Fattah', description: 'Layers of rice, toasted bread and beef in a garlicky tomato and vinegar sauce.', price: 17500 },
            { name: 'Bamia', description: 'Okra stewed with tomato and lamb, served with rice.', price: 14500 }
        ]
    },
    {
        name: 'Desserts',
        slug: 'desserts',
        dishes: [
            { name: 'Om Ali', description: 'Baked pastry with milk, nuts and raisins, served hot in its dish.', price: 7000, vegetarian: 1 },
            { name: 'Basbousa', description: 'Semolina cake soaked in syrup, with a spoon of cream on the side.', price: 5000, vegetarian: 1 },
            { name: 'Rice pudding', description: 'Cold, thick and dusted with cinnamon.', price: 4500, vegetarian: 1 }
        ]
    },
    {
        name: 'Drinks',
        slug: 'drinks',
        dishes: [
            { name: 'Karkade', description: 'Hibiscus tea, hot or iced, sweetened to taste.', price: 2500, vegetarian: 1 },
            { name: 'Fresh mint tea', description: 'Black tea with a handful of fresh mint.', price: 2000, vegetarian: 1 },
            { name: 'Turkish coffee', description: 'Ground fine, cooked on the flame, served with sugar or without.', price: 3000, vegetarian: 1 },
            { name: 'Sugarcane juice', description: 'Pressed to order, served cold with a slice of lemon.', price: 3500, vegetarian: 1 }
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
        `INSERT INTO dishes (category_id, name, description, price_cents, vegetarian, position)
         VALUES (?, ?, ?, ?, ?, ?)`
    );

    const run = db.transaction(() => {
        SEED_MENU.forEach((category, categoryIndex) => {
            const { lastInsertRowid } = insertCategory.run(category.name, category.slug, categoryIndex);
            category.dishes.forEach((dish, dishIndex) => {
                insertDish.run(lastInsertRowid, dish.name, dish.description, dish.price, dish.vegetarian || 0, dishIndex);
            });
        });
    });
    run();

    const count = db.prepare('SELECT COUNT(*) AS count FROM dishes').get();
    return { seeded: true, dishes: count.count };
}

module.exports = { openDatabase, seed, SCHEMA, SEED_MENU };
