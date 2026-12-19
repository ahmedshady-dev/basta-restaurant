'use strict';

/* Build a static preview of the site into preview/.
 *
 *   npm run preview
 *
 * A host that only serves files cannot run Express or SQLite, so this copies
 * public/ and adds two things: menu.json, exported from the real database, and
 * preview-api.js, which answers the API calls in the page. It is a way to look
 * at the interface, not a second version of the app: orders and bookings in the
 * preview are not saved anywhere. */

const fs = require('node:fs');
const path = require('node:path');
const { openDatabase, seed } = require('../server/db');

const root = path.join(__dirname, '..');
const publicDir = path.join(root, 'public');
const outDir = path.join(root, 'preview');

/* ---- the menu, straight out of a seeded database ------------------------ */

const db = openDatabase(':memory:');
seed(db);

const rows = db.prepare(`
    SELECT c.id AS categoryId, c.name AS categoryName, c.slug AS categorySlug,
           d.id, d.name, d.description, d.price_cents AS priceCents, d.vegetarian, d.image
    FROM categories c
    JOIN dishes d ON d.category_id = c.id
    WHERE d.available = 1
    ORDER BY c.position, d.position, d.id
`).all();
db.close();

const categories = [];
const byId = new Map();
for (const row of rows) {
    if (!byId.has(row.categoryId)) {
        const category = { id: row.categoryId, name: row.categoryName, slug: row.categorySlug, dishes: [] };
        byId.set(row.categoryId, category);
        categories.push(category);
    }
    byId.get(row.categoryId).dishes.push({
        id: row.id,
        name: row.name,
        description: row.description,
        priceCents: row.priceCents,
        vegetarian: row.vegetarian === 1,
        imageUrl: row.image ? `images/${row.image}` : null
    });
}

/* ---- copy the site ----------------------------------------------------- */

fs.rmSync(outDir, { recursive: true, force: true });
fs.cpSync(publicDir, outDir, { recursive: true });

fs.writeFileSync(path.join(outDir, 'menu.json'), `${JSON.stringify({ categories }, null, 2)}\n`);
fs.copyFileSync(path.join(__dirname, 'preview-api.js'), path.join(outDir, 'preview-api.js'));

/* ---- tell the visitor what they are looking at ------------------------- */

/* The preview carries no owner address at all. The accounts here are the
   made-up demo ones in preview-api.js, and "Sign in as owner" uses one of them;
   nothing about the deployment, and nobody's real address, is written into
   preview/. */
const BANNER = `
<div class="preview-banner" role="note">
    <strong>Static preview.</strong> The menu is exported from the app's database. Accounts, orders and bookings here live in this browser only:
    order as the customer, then sign in as the owner or staff and the order is waiting for them.
    Every account here is a made-up demo one, and "Sign in as owner" opens the restaurant side with one of them; the real app asks for a password.
    Run the app locally for the real thing — the setup is in the README.
</div>
`;

/* Beacon (and most static hosts) cache .css and .js for an hour, so a
   republished file can sit behind an old copy. A hash on the reference makes
   each new build a new URL. */
const crypto = require('node:crypto');

function withHashes(html, directory) {
    return html.replace(/(href|src)="([a-z-]+\.(?:css|js))"/g, (match, attribute, file) => {
        const bytes = fs.readFileSync(path.join(directory, file));
        const hash = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 8);
        return `${attribute}="${file}?v=${hash}"`;
    });
}

const BANNER_CSS = `
/* added by scripts/build-preview.js, only in the preview */
.preview-banner {
    padding: 12px 20px;
    border-bottom: 1px solid rgba(61, 125, 255, 0.45);
    background: #1a1613;
    color: #d8c9b6;
    font-size: 13px;
    line-height: 20px;
    text-align: center;
}
.preview-banner strong { color: #e9a13b; }
`;

for (const page of ['index.html', 'account.html', 'admin.html']) {
    const file = path.join(outDir, page);
    let html = fs.readFileSync(file, 'utf8');
    html = html
        .replace('<body>', `<body>${BANNER}`)
        .replace('<body class="admin-page">', `<body class="admin-page">${BANNER}`)
        .replace('<body class="account-page">', `<body class="account-page">${BANNER}`);
    html = html.replace('<script src="shared.js"></script>', `<script src="preview-api.js"></script>\n<script src="shared.js"></script>`);
    fs.writeFileSync(file, withHashes(html, outDir));
}

fs.appendFileSync(path.join(outDir, 'styles.css'), BANNER_CSS);

const dishCount = categories.reduce((sum, category) => sum + category.dishes.length, 0);
console.log(`preview built in ${outDir} — ${dishCount} dishes in ${categories.length} sections`);
