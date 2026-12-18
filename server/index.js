'use strict';

/* Start the server.
 *
 *   npm start                      -> http://localhost:3000
 *   PORT=8080 npm start            -> another port
 *   ADMIN_KEY=secret npm start     -> the key the admin page needs
 *   DB_PATH=/tmp/test.db npm start -> another database file
 *   OWNER_EMAILS=a@x.com npm start -> more owner addresses, on top of config/owner.json
 *
 * On first start it creates the database, its tables, the menu and the owner
 * account, so there is nothing to set up by hand. */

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

/* Who owns the restaurant. The address lives in one place, config/owner.json,
   and OWNER_EMAILS can add more without touching the file. Any account with
   one of these addresses is the owner; there is no other way to be one. */
function readOwnerConfig() {
    const file = process.env.OWNER_CONFIG || path.join(root, 'config', 'owner.json');
    try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        return { name: parsed.name || 'Restaurant owner', email: auth.normaliseEmail(parsed.email) };
    } catch (error) {
        return { name: 'Restaurant owner', email: '' };
    }
}

const db = openDatabase(dbPath);
const seeded = seed(db);
const adminKey = resolveAdminKey();

const ownerConfig = readOwnerConfig();
const ownerEmails = auth.ownerEmails([
    ownerConfig.email,
    ...auth.ownerEmails(process.env.OWNER_EMAILS)
]);

/* The restaurant needs an owner before anyone can sign in. The account is made
   once, for the address in config/owner.json, with OWNER_PASSWORD or a
   generated password that is printed here and nowhere else. */
let ownerCreated = null;
if (!db.prepare("SELECT id FROM users WHERE role = 'owner' LIMIT 1").get() && ownerEmails.length > 0) {
    const email = ownerEmails[0];
    const password = process.env.OWNER_PASSWORD || crypto.randomBytes(6).toString('hex');
    auth.ensureOwner(db, { email, password, name: ownerConfig.name });
    ownerCreated = { email, password };
}

const app = createApp({ db, adminKey, publicDir: path.join(root, 'public'), ownerEmails });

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
        console.log(`  email      ${ownerCreated.email}`);
        console.log(`  password   ${ownerCreated.password}`);
        console.log('  Change it on the account page once you are in.');
    }
    if (ownerEmails.length === 0) {
        console.log('');
        console.log('  No owner address set. Put yours in config/owner.json, or the first');
        console.log('  account to sign up becomes the owner.');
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
