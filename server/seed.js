'use strict';

/* Rebuild the menu from the seed in server/db.js.
 *
 *   npm run seed
 *
 * This deletes the menu and every order and booking that pointed at it, which
 * is what you want on a demo database and not on a real one. It asks first. */

const path = require('node:path');
const readline = require('node:readline/promises');
const { openDatabase, seed } = require('./db');

async function main() {
    const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'restaurant.db');
    const db = openDatabase(dbPath);

    const counts = {
        orders: db.prepare('SELECT COUNT(*) AS count FROM orders').get().count,
        reservations: db.prepare('SELECT COUNT(*) AS count FROM reservations').get().count
    };

    console.log(`database: ${dbPath}`);
    console.log(`this will delete ${counts.orders} order(s) and ${counts.reservations} booking(s), then refill the menu.`);

    const answer = await readline
        .createInterface({ input: process.stdin, output: process.stdout })
        .question('type "yes" to continue: ');

    if (answer.trim().toLowerCase() !== 'yes') {
        console.log('nothing changed.');
        db.close();
        return;
    }

    db.transaction(() => {
        db.exec('DELETE FROM order_items; DELETE FROM orders; DELETE FROM reservations; DELETE FROM dishes; DELETE FROM categories;');
    })();

    const result = seed(db);
    console.log(`done: ${result.dishes} dishes seeded.`);
    db.close();
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
