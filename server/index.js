'use strict';

/* Start the server.
 *
 *   npm start                      -> http://localhost:3000
 *   PORT=8080 npm start            -> another port
 *   ADMIN_KEY=secret npm start     -> the key the admin page needs
 *   DB_PATH=/tmp/test.db npm start -> another database file
 *
 * On first start it creates the database, its tables and the menu, so there is
 * nothing to set up by hand. */

const path = require('node:path');
const { openDatabase, seed } = require('./db');
const { createApp } = require('./app');

const root = path.join(__dirname, '..');
const dbPath = process.env.DB_PATH || path.join(root, 'data', 'restaurant.db');
const port = Number(process.env.PORT || 3000);
const adminKey = process.env.ADMIN_KEY || 'admin';

const db = openDatabase(dbPath);
const seeded = seed(db);

const app = createApp({ db, adminKey, publicDir: path.join(root, 'public') });

const server = app.listen(port, () => {
    console.log('');
    console.log('  Basta is running');
    console.log(`  site       http://localhost:${port}`);
    console.log(`  admin      http://localhost:${port}/admin.html`);
    console.log(`  database   ${dbPath}${seeded.seeded ? ' (created and seeded)' : ''}`);
    console.log(`  menu       ${seeded.dishes} dishes`);
    if (adminKey === 'admin') {
        console.log('  admin key  "admin" — the default. Set ADMIN_KEY before anyone else can reach this.');
    } else {
        console.log('  admin key  set from ADMIN_KEY');
    }
    console.log('');
});

function shutdown() {
    server.close(() => {
        db.close();
        process.exit(0);
    });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
