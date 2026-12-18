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

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { openDatabase, seed } = require('./db');
const auth = require('./auth');
const { createApp } = require('./app');

const root = path.join(__dirname, '..');
const dbPath = process.env.DB_PATH || path.join(root, 'data', 'restaurant.db');
const port = Number(process.env.PORT || 3000);

/* The admin key is a second door for the restaurant's own machines. There is
   no default: it comes from ADMIN_KEY, or it is generated once and kept in
   data/admin-key.txt so it survives a restart. */
function resolveAdminKey() {
    if (process.env.ADMIN_KEY) return { key: process.env.ADMIN_KEY, from: 'ADMIN_KEY' };

    const file = path.join(path.dirname(dbPath), 'admin-key.txt');
    try {
        const stored = fs.readFileSync(file, 'utf8').trim();
        if (stored) return { key: stored, from: 'data/admin-key.txt' };
    } catch (error) {
        /* no file yet: make one below */
    }

    const key = crypto.randomBytes(12).toString('hex');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${key}\n`, { mode: 0o600 });
    return { key, from: 'generated, saved in data/admin-key.txt' };
}

const db = openDatabase(dbPath);
const seeded = seed(db);
const adminKey = resolveAdminKey();

/* The restaurant needs an owner before anyone can sign in. It is made once,
   from OWNER_PHONE and OWNER_PASSWORD, or with a generated password that is
   printed here and nowhere else. */
let ownerCreated = null;
if (!db.prepare("SELECT id FROM users WHERE role = 'owner' LIMIT 1").get()) {
    const phone = process.env.OWNER_PHONE || '01000000001';
    const password = process.env.OWNER_PASSWORD || crypto.randomBytes(6).toString('hex');
    auth.ensureOwner(db, { phone, password });
    ownerCreated = { phone, password };
}

const app = createApp({ db, adminKey, publicDir: path.join(root, 'public') });

const server = app.listen(port, () => {
    console.log('');
    console.log('  Basta is running');
    console.log(`  site       http://localhost:${port}`);
    console.log(`  admin      http://localhost:${port}/admin.html`);
    console.log(`  database   ${dbPath}${seeded.seeded ? ' (created and seeded)' : ''}`);
    console.log(`  menu       ${seeded.dishes} dishes`);
    console.log(`  admin key  ${adminKey.from}`);
    if (ownerCreated) {
        console.log('');
        console.log('  Owner account made just now (write this down, it is not shown again):');
        console.log(`  phone      ${ownerCreated.phone}`);
        console.log(`  password   ${ownerCreated.password}`);
        console.log('  Change it on the account page once you are in.');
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
