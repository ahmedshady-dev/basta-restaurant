'use strict';

/* The API and the static site, in one Express app.
 *
 * Every route is small on purpose: validate the request, ask the database,
 * answer. The rules that matter are here rather than in the browser, because
 * a browser can be changed and the server cannot:
 *
 *   - the price of a dish comes from the database, never from the request
 *   - the total is added up on the server
 *   - a dish that is not on the menu cannot be ordered
 *   - a booking is refused if that half-hour slot is already full
 */

const path = require('node:path');
const express = require('express');
const auth = require('./auth');

const MAX_PARTY_SIZE = 20;
const SLOT_CAPACITY = 24;          // guests the kitchen seats in one half-hour
const OPENING_TIME = '12:00';
const LAST_SITTING = '22:30';

/* ---- small helpers ------------------------------------------------------ */

function fail(res, status, code, message, details) {
    const body = { error: { code, message } };
    if (details) body.error.details = details;
    return res.status(status).json(body);
}

function text(value, maxLength) {
    if (typeof value !== 'string') return '';
    return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function isEmail(value) {
    return auth.isEmail(value);
}

function isPhone(value) {
    return typeof value === 'string' && /^\+?[0-9][0-9 -]{7,18}$/.test(value.trim());
}

function isRealDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isSlotTime(value) {
    if (typeof value !== 'string' || !/^\d{2}:\d{2}$/.test(value)) return false;
    const [hours, minutes] = value.split(':').map(Number);
    if (minutes % 30 !== 0) return false;
    const minutesFromOpen = (hours * 60 + minutes) - (Number(OPENING_TIME.slice(0, 2)) * 60 + Number(OPENING_TIME.slice(3)));
    const minutesToLast = (Number(LAST_SITTING.slice(0, 2)) * 60 + Number(LAST_SITTING.slice(3))) - (hours * 60 + minutes);
    return minutesFromOpen >= 0 && minutesToLast >= 0;
}

function todayString() {
    const now = new Date();
    const pad = (number) => String(number).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/* A short code a customer can read out over the phone: no letters that look
   like digits, and a uniqueness check so two orders never share one. */
function newReference(db, table, prefix) {
    const alphabet = 'ACDEFGHJKLMNPQRTUVWXY34679';
    const statement = db.prepare(`SELECT 1 AS taken FROM ${table} WHERE reference = ?`);
    for (;;) {
        let code = '';
        for (let i = 0; i < 5; i += 1) {
            code += alphabet[Math.floor(Math.random() * alphabet.length)];
        }
        const reference = `${prefix}-${code}`;
        if (!statement.get(reference)) return reference;
    }
}

/* ---- the app ------------------------------------------------------------ */

function createApp({ db, adminKey, publicDir, ownerEmails = [] }) {
    /* The owner's addresses, from OWNER_EMAILS and config/owner.json. An
       account with one of these addresses is the owner; nothing else is. */
    const owners = auth.ownerEmails(ownerEmails);

    function settleRole(user) {
        if (!user) return user;
        if (owners.includes(auth.normaliseEmail(user.email)) && user.role !== 'owner') {
            db.prepare("UPDATE users SET role = 'owner' WHERE id = ?").run(user.id);
            return { ...user, role: 'owner' };
        }
        return user;
    }

    const app = express();
    app.disable('x-powered-by');
    app.use(express.json({ limit: '64kb' }));

    /* Every request knows who is asking. Nothing is trusted from the browser
       beyond the session token in an HttpOnly cookie. */
    app.use((req, res, next) => {
        const token = auth.readCookies(req.headers.cookie)[auth.SESSION_COOKIE] || '';
        req.sessionToken = token;
        req.user = auth.readSession(db, token);
        next();
    });

    /* -- menu ------------------------------------------------------------ */

    const menuStatement = db.prepare(`
        SELECT c.id AS categoryId, c.name AS categoryName, c.slug AS categorySlug,
               d.id, d.name, d.description, d.price_cents AS priceCents, d.vegetarian, d.image
        FROM categories c
        JOIN dishes d ON d.category_id = c.id
        WHERE d.available = 1
        ORDER BY c.position, d.position, d.id
    `);

    app.get('/api/menu', (req, res) => {
        const categories = [];
        const byId = new Map();

        for (const row of menuStatement.all()) {
            if (!byId.has(row.categoryId)) {
                const category = {
                    id: row.categoryId,
                    name: row.categoryName,
                    slug: row.categorySlug,
                    dishes: []
                };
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

        res.json({ categories });
    });

    app.get('/api/health', (req, res) => {
        const dishes = db.prepare('SELECT COUNT(*) AS count FROM dishes').get().count;
        const orders = db.prepare('SELECT COUNT(*) AS count FROM orders').get().count;
        res.json({ ok: true, dishes, orders });
    });

    /* -- orders ---------------------------------------------------------- */

    const findDish = db.prepare('SELECT id, name, price_cents FROM dishes WHERE id = ? AND available = 1');

    app.post('/api/orders', (req, res) => {
        const body = req.body || {};
        const customer = body.customer || {};
        const name = text(customer.name, 60);
        const phone = text(customer.phone, 20);
        const note = text(body.note, 300);

        if (name.length < 2) {
            return fail(res, 400, 'invalid_name', 'Please give a name of at least two letters.');
        }
        if (!isPhone(phone)) {
            return fail(res, 400, 'invalid_phone', 'Please give a phone number we can call.');
        }
        if (!Array.isArray(body.items) || body.items.length === 0) {
            return fail(res, 400, 'empty_order', 'An order needs at least one dish.');
        }
        if (body.items.length > 30) {
            return fail(res, 400, 'too_many_items', 'An order can hold at most 30 different dishes.');
        }

        /* The same dish sent twice is one line with the quantities added up,
           and the price always comes from the database. */
        const lines = new Map();
        for (const item of body.items) {
            const dishId = Number(item && item.dishId);
            const quantity = Number(item && item.quantity);

            if (!Number.isInteger(dishId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
                return fail(res, 400, 'invalid_item', 'Each dish needs a whole quantity between 1 and 20.');
            }

            const dish = findDish.get(dishId);
            if (!dish) {
                return fail(res, 400, 'unknown_dish', `Dish ${dishId} is not on the menu.`, { dishId });
            }

            const existing = lines.get(dish.id);
            if (existing) {
                existing.quantity = Math.min(20, existing.quantity + quantity);
            } else {
                lines.set(dish.id, { dishId: dish.id, name: dish.name, unitPriceCents: dish.price_cents, quantity });
            }
        }

        const items = [...lines.values()];
        const totalCents = items.reduce((sum, line) => sum + line.unitPriceCents * line.quantity, 0);

        const insertOrder = db.prepare(`
            INSERT INTO orders (reference, customer_name, phone, note, total_cents, user_id)
            VALUES (?, ?, ?, ?, ?, ?)
        `);
        const insertItem = db.prepare(`
            INSERT INTO order_items (order_id, dish_id, name, unit_price_cents, quantity)
            VALUES (?, ?, ?, ?, ?)
        `);

        const create = db.transaction(() => {
            const reference = newReference(db, 'orders', 'BK');
            const { lastInsertRowid } = insertOrder.run(reference, name, phone, note, totalCents,
                                                       req.user ? req.user.id : null);
            for (const line of items) {
                insertItem.run(lastInsertRowid, line.dishId, line.name, line.unitPriceCents, line.quantity);
            }
            return { id: Number(lastInsertRowid), reference };
        });

        const created = create();
        res.status(201).json({
            order: {
                id: created.id,
                reference: created.reference,
                status: 'new',
                account: req.user ? req.user.email : null,
                customerName: name,
                phone,
                note,
                totalCents,
                items
            }
        });
    });

    const orderStatement = db.prepare('SELECT * FROM orders WHERE reference = ?');
    const orderItemsStatement = db.prepare('SELECT dish_id AS dishId, name, unit_price_cents AS unitPriceCents, quantity FROM order_items WHERE order_id = ?');

    const accountEmailStatement = db.prepare('SELECT email FROM users WHERE id = ?');

    function readOrder(row) {
        const account = row.user_id ? accountEmailStatement.get(row.user_id) : null;
        return {
            id: row.id,
            reference: row.reference,
            status: row.status,
            customerName: row.customer_name,
            phone: row.phone,
            accountEmail: account ? account.email : null,
            note: row.note,
            totalCents: row.total_cents,
            userId: row.user_id,
            createdAt: row.created_at,
            items: orderItemsStatement.all(row.id)
        };
    }

    app.get('/api/orders/:reference', (req, res) => {
        const row = orderStatement.get(req.params.reference.toUpperCase());
        if (!row) return fail(res, 404, 'not_found', 'No order with that reference.');
        res.json({ order: readOrder(row) });
    });

    /* -- reservations ---------------------------------------------------- */

    const guestsInSlot = db.prepare(`
        SELECT COALESCE(SUM(party_size), 0) AS guests
        FROM reservations
        WHERE date = ? AND time = ? AND status = 'booked'
    `);

    app.post('/api/reservations', (req, res) => {
        const body = req.body || {};
        const name = text(body.name, 60);
        const phone = text(body.phone, 20);
        const date = text(body.date, 10);
        const time = text(body.time, 5);
        const partySize = Number(body.partySize);
        const note = text(body.note, 300);

        if (name.length < 2) {
            return fail(res, 400, 'invalid_name', 'Please give a name of at least two letters.');
        }
        if (!isPhone(phone)) {
            return fail(res, 400, 'invalid_phone', 'Please give a phone number we can call.');
        }
        if (!isRealDate(date)) {
            return fail(res, 400, 'invalid_date', 'Please pick a real date, written YYYY-MM-DD.');
        }
        if (date < todayString()) {
            return fail(res, 400, 'date_in_past', 'That date has already gone.');
        }
        if (!isSlotTime(time)) {
            return fail(res, 400, 'invalid_time', `We seat people between ${OPENING_TIME} and ${LAST_SITTING}, every half hour.`);
        }
        if (!Number.isInteger(partySize) || partySize < 1 || partySize > MAX_PARTY_SIZE) {
            return fail(res, 400, 'invalid_party', `A booking is for 1 to ${MAX_PARTY_SIZE} people.`);
        }

        const book = db.transaction(() => {
            const { guests } = guestsInSlot.get(date, time);
            if (guests + partySize > SLOT_CAPACITY) {
                return { full: true, guests };
            }
            const reference = newReference(db, 'reservations', 'TB');
            const { lastInsertRowid } = db.prepare(`
                INSERT INTO reservations (reference, name, phone, date, time, party_size, note, user_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `).run(reference, name, phone, date, time, partySize, note,
                   req.user ? req.user.id : null);
            return { id: Number(lastInsertRowid), reference };
        });

        const result = book();
        if (result.full) {
            return fail(res, 409, 'slot_full', 'That time is fully booked. Please pick another.', { guests: result.guests });
        }

        res.status(201).json({
            reservation: {
                id: result.id,
                reference: result.reference,
                name,
                phone,
                date,
                time,
                partySize,
                note,
                status: 'booked'
            }
        });
    });

    const reservationStatement = db.prepare('SELECT * FROM reservations WHERE reference = ?');

    function readReservation(row) {
        return {
            id: row.id,
            reference: row.reference,
            name: row.name,
            phone: row.phone,
            date: row.date,
            time: row.time,
            partySize: row.party_size,
            note: row.note,
            status: row.status,
            userId: row.user_id,
            createdAt: row.created_at
        };
    }

    app.get('/api/reservations/:reference', (req, res) => {
        const row = reservationStatement.get(req.params.reference.toUpperCase());
        if (!row) return fail(res, 404, 'not_found', 'No booking with that reference.');
        res.json({ reservation: readReservation(row) });
    });

    /* -- accounts -------------------------------------------------------- */

    function publicUser(user) {
        return user
            ? { id: user.id, name: user.name, email: user.email, phone: user.phone || '', role: user.role }
            : null;
    }

    function startSession(res, userId) {
        const { token } = auth.createSession(db, userId);
        res.setHeader('Set-Cookie', auth.sessionCookie(token));
    }

    app.get('/api/auth/me', (req, res) => {
        res.json({ user: publicUser(req.user) });
    });

    app.post('/api/auth/register', (req, res) => {
        const body = req.body || {};
        const name = text(body.name, 60);
        const email = auth.normaliseEmail(body.email);
        const phone = text(body.phone, 20);
        const password = typeof body.password === 'string' ? body.password : '';

        if (name.length < 2) {
            return fail(res, 400, 'invalid_name', 'Please give a name of at least two letters.');
        }
        if (!isEmail(email)) {
            return fail(res, 400, 'invalid_email', 'Please give an email address we can reach you at.');
        }
        if (phone && !isPhone(phone)) {
            return fail(res, 400, 'invalid_phone', 'That phone number does not look right. Leave it empty if you would rather not give one.');
        }
        if (password.length < 8) {
            return fail(res, 400, 'weak_password', 'Use at least 8 characters for the password.');
        }
        if (auth.findByEmail(db, email)) {
            return fail(res, 409, 'email_taken', 'That email already has an account. Sign in instead.');
        }

        /* Anyone who signs up here is a customer, unless the address is the
           owner's or there is no owner yet (a fresh install with nobody to
           hand the keys to: the first account becomes the owner). Staff are
           made by the owner, never by whoever fills in a public form. */
        const ownerExists = db.prepare("SELECT 1 AS yes FROM users WHERE role = 'owner' LIMIT 1").get();
        const role = owners.includes(email) || !ownerExists ? 'owner' : 'customer';

        const id = auth.createUser(db, { name, email, phone: phone || null, password, role });
        startSession(res, id);
        res.status(201).json({ user: publicUser(auth.findByEmail(db, email)) });
    });

    app.post('/api/auth/login', (req, res) => {
        const body = req.body || {};
        const email = auth.normaliseEmail(body.email);
        const password = typeof body.password === 'string' ? body.password : '';
        const found = auth.findByEmail(db, email);

        if (!found || !auth.verifyPassword(password, found.password_hash, found.password_salt)) {
            return fail(res, 401, 'bad_credentials', 'That email and password do not match.');
        }
        if (found.active !== 1) {
            return fail(res, 403, 'account_disabled', 'That account has been switched off. Ask the restaurant.');
        }

        const user = settleRole(found);
        startSession(res, user.id);
        res.json({ user: publicUser(user) });
    });

    app.post('/api/auth/password', (req, res) => {
        if (!req.user) return fail(res, 401, 'sign_in_required', 'Sign in first.');
        const body = req.body || {};
        const current = typeof body.currentPassword === 'string' ? body.currentPassword : '';
        const next = typeof body.password === 'string' ? body.password : '';

        const row = db.prepare('SELECT password_hash, password_salt FROM users WHERE id = ?').get(req.user.id);
        if (!auth.verifyPassword(current, row.password_hash, row.password_salt)) {
            return fail(res, 400, 'bad_password', 'That is not your current password.');
        }
        if (next.length < 8) {
            return fail(res, 400, 'weak_password', 'Use at least 8 characters for the new password.');
        }

        const { hash, salt } = auth.hashPassword(next);
        db.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?')
            .run(hash, salt, req.user.id);
        res.json({ ok: true });
    });

    app.post('/api/auth/logout', (req, res) => {
        auth.destroySession(db, req.sessionToken);
        res.setHeader('Set-Cookie', auth.sessionCookie('', { clear: true }));
        res.json({ ok: true });
    });

    /* -- the customer's own orders --------------------------------------- */

    function requireCustomer(req, res, next) {
        if (!req.user) return fail(res, 401, 'sign_in_required', 'Sign in to see your account.');
        return next();
    }

    app.get('/api/account/orders', requireCustomer, (req, res) => {
        const rows = db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 100')
            .all(req.user.id);
        res.json({ orders: rows.map(readOrder) });
    });

    app.get('/api/account/reservations', requireCustomer, (req, res) => {
        const rows = db.prepare('SELECT * FROM reservations WHERE user_id = ? ORDER BY date DESC, time DESC LIMIT 100')
            .all(req.user.id);
        res.json({ reservations: rows.map(readReservation) });
    });

    /* -- who may look at the restaurant's side ---------------------------- */

    function keyMatches(req) {
        return Boolean(adminKey) && req.get('x-admin-key') === adminKey;
    }

    function isStaff(req) {
        return Boolean(req.user) && (req.user.role === 'owner' || req.user.role === 'staff');
    }

    function isOwner(req) {
        return Boolean(req.user) && req.user.role === 'owner';
    }

    /* The staff queue is open to a signed-in staff or owner account, and to the
       admin key, which is how the server has always been opened locally. */
    function requireStaff(req, res, next) {
        if (isStaff(req) || keyMatches(req)) return next();
        return fail(res, 401, 'unauthorized', 'Sign in with a staff or owner account to see this.');
    }

    /* The people list and adding staff are the owner's alone. The admin key
       counts as the owner, because it is the key the restaurant itself holds. */
    function requireOwner(req, res, next) {
        if (isOwner(req) || keyMatches(req)) return next();
        if (isStaff(req)) return fail(res, 403, 'not_allowed', 'Only the owner can do that.');
        return fail(res, 401, 'unauthorized', 'Sign in with the owner account to see this.');
    }

    app.get('/api/admin/orders', requireStaff, (req, res) => {
        const rows = db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 200').all();
        res.json({ orders: rows.map(readOrder) });
    });

    app.patch('/api/admin/orders/:id', requireStaff, (req, res) => {
        const allowed = ['new', 'preparing', 'done', 'cancelled'];
        const status = text((req.body || {}).status, 20);
        if (!allowed.includes(status)) {
            return fail(res, 400, 'invalid_status', `Status must be one of: ${allowed.join(', ')}.`);
        }
        const { changes } = db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, Number(req.params.id));
        if (!changes) return fail(res, 404, 'not_found', 'No order with that id.');
        res.json({ ok: true, status });
    });

    app.get('/api/admin/reservations', requireStaff, (req, res) => {
        const rows = db.prepare('SELECT * FROM reservations ORDER BY date DESC, time DESC LIMIT 200').all();
        res.json({ reservations: rows.map(readReservation) });
    });

    app.patch('/api/admin/reservations/:id', requireStaff, (req, res) => {
        const allowed = ['booked', 'seated', 'cancelled'];
        const status = text((req.body || {}).status, 20);
        if (!allowed.includes(status)) {
            return fail(res, 400, 'invalid_status', `Status must be one of: ${allowed.join(', ')}.`);
        }
        const { changes } = db.prepare('UPDATE reservations SET status = ? WHERE id = ?').run(status, Number(req.params.id));
        if (!changes) return fail(res, 404, 'not_found', 'No booking with that id.');
        res.json({ ok: true, status });
    });

    /* -- the owner's side ------------------------------------------------ */

    app.get('/api/admin/summary', requireOwner, (req, res) => {
        const all = db.prepare(`
            SELECT COUNT(*) AS orders, COALESCE(SUM(total_cents), 0) AS revenue
            FROM orders WHERE status != 'cancelled'
        `).get();
        const today = db.prepare(`
            SELECT COUNT(*) AS orders, COALESCE(SUM(total_cents), 0) AS revenue
            FROM orders WHERE status != 'cancelled' AND date(created_at) = date('now')
        `).get();
        const bookings = db.prepare("SELECT COUNT(*) AS count FROM reservations WHERE status = 'booked'").get();
        const customers = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'customer' AND active = 1").get();

        res.json({
            summary: {
                orders: all.orders,
                revenueCents: all.revenue,
                todayOrders: today.orders,
                todayRevenueCents: today.revenue,
                openBookings: bookings.count,
                customers: customers.count
            }
        });
    });

    app.get('/api/admin/users', requireOwner, (req, res) => {
        const rows = db.prepare(`
            SELECT u.id, u.name, u.email, u.phone, u.role, u.active, u.created_at AS createdAt,
                   (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS orderCount,
                   (SELECT COALESCE(SUM(o.total_cents), 0) FROM orders o
                     WHERE o.user_id = u.id AND o.status != 'cancelled') AS spendCents
            FROM users u
            ORDER BY CASE u.role WHEN 'owner' THEN 0 WHEN 'staff' THEN 1 ELSE 2 END, u.id
        `).all();

        res.json({
            users: rows.map((row) => ({
                id: row.id,
                name: row.name,
                email: row.email,
                phone: row.phone || '',
                role: row.role,
                active: row.active === 1,
                createdAt: row.createdAt,
                orderCount: row.orderCount,
                spendCents: row.spendCents
            }))
        });
    });

    app.post('/api/admin/staff', requireOwner, (req, res) => {
        const body = req.body || {};
        const name = text(body.name, 60);
        const email = auth.normaliseEmail(body.email);
        const phone = text(body.phone, 20);
        const password = typeof body.password === 'string' ? body.password : '';

        if (name.length < 2) {
            return fail(res, 400, 'invalid_name', 'Please give the staff member a name.');
        }
        if (!isEmail(email)) {
            return fail(res, 400, 'invalid_email', 'Give the staff member an email address to sign in with.');
        }
        if (phone && !isPhone(phone)) {
            return fail(res, 400, 'invalid_phone', 'That phone number does not look right.');
        }
        if (password.length < 8) {
            return fail(res, 400, 'weak_password', 'Use at least 8 characters for the password.');
        }
        if (auth.findByEmail(db, email)) {
            return fail(res, 409, 'email_taken', 'That email already has an account.');
        }

        const id = auth.createUser(db, { name, email, phone: phone || null, password, role: 'staff' });
        res.status(201).json({ user: { id, name, email, phone: phone || '', role: 'staff' } });
    });

    app.patch('/api/admin/users/:id', requireOwner, (req, res) => {
        const body = req.body || {};
        if (typeof body.active !== 'boolean') {
            return fail(res, 400, 'invalid_request', 'Send { "active": true } or { "active": false }.');
        }

        const target = db.prepare('SELECT id, role FROM users WHERE id = ?').get(Number(req.params.id));
        if (!target) return fail(res, 404, 'not_found', 'No account with that id.');
        if (target.role === 'owner') {
            return fail(res, 400, 'not_allowed', 'The owner account cannot be switched off here.');
        }

        db.prepare('UPDATE users SET active = ? WHERE id = ?').run(body.active ? 1 : 0, target.id);
        if (!body.active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
        res.json({ ok: true, active: body.active });
    });

    /* -- the site -------------------------------------------------------- */

    if (publicDir) {
        app.use(express.static(publicDir));
    }

    app.use('/api', (req, res) => fail(res, 404, 'no_route', `There is no ${req.method} ${req.originalUrl}.`));

    // eslint-disable-next-line no-unused-vars
    app.use((error, req, res, next) => {
        if (error && error.type === 'entity.parse.failed') {
            return fail(res, 400, 'invalid_json', 'The request body is not valid JSON.');
        }
        console.error(error);
        return fail(res, 500, 'server_error', 'Something broke on our side.');
    });

    return app;
}

module.exports = { createApp, MAX_PARTY_SIZE, SLOT_CAPACITY, OPENING_TIME, LAST_SITTING };
