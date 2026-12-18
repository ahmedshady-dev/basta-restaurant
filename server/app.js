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

function createApp({ db, adminKey, publicDir }) {
    const app = express();
    app.disable('x-powered-by');
    app.use(express.json({ limit: '64kb' }));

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
            INSERT INTO orders (reference, customer_name, phone, note, total_cents)
            VALUES (?, ?, ?, ?, ?)
        `);
        const insertItem = db.prepare(`
            INSERT INTO order_items (order_id, dish_id, name, unit_price_cents, quantity)
            VALUES (?, ?, ?, ?, ?)
        `);

        const create = db.transaction(() => {
            const reference = newReference(db, 'orders', 'BK');
            const { lastInsertRowid } = insertOrder.run(reference, name, phone, note, totalCents);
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

    function readOrder(row) {
        return {
            id: row.id,
            reference: row.reference,
            status: row.status,
            customerName: row.customer_name,
            phone: row.phone,
            note: row.note,
            totalCents: row.total_cents,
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
                INSERT INTO reservations (reference, name, phone, date, time, party_size, note)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `).run(reference, name, phone, date, time, partySize, note);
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
            createdAt: row.created_at
        };
    }

    app.get('/api/reservations/:reference', (req, res) => {
        const row = reservationStatement.get(req.params.reference.toUpperCase());
        if (!row) return fail(res, 404, 'not_found', 'No booking with that reference.');
        res.json({ reservation: readReservation(row) });
    });

    /* -- admin ----------------------------------------------------------- */

    function requireAdmin(req, res, next) {
        if (!adminKey) {
            return fail(res, 503, 'admin_disabled', 'The admin key is not set on this server.');
        }
        if (req.get('x-admin-key') !== adminKey) {
            return fail(res, 401, 'unauthorized', 'That admin key is not right.');
        }
        return next();
    }

    app.get('/api/admin/orders', requireAdmin, (req, res) => {
        const rows = db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 200').all();
        res.json({ orders: rows.map(readOrder) });
    });

    app.patch('/api/admin/orders/:id', requireAdmin, (req, res) => {
        const allowed = ['new', 'preparing', 'done', 'cancelled'];
        const status = text((req.body || {}).status, 20);
        if (!allowed.includes(status)) {
            return fail(res, 400, 'invalid_status', `Status must be one of: ${allowed.join(', ')}.`);
        }
        const { changes } = db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, Number(req.params.id));
        if (!changes) return fail(res, 404, 'not_found', 'No order with that id.');
        res.json({ ok: true, status });
    });

    app.get('/api/admin/reservations', requireAdmin, (req, res) => {
        const rows = db.prepare('SELECT * FROM reservations ORDER BY date DESC, time DESC LIMIT 200').all();
        res.json({ reservations: rows.map(readReservation) });
    });

    app.patch('/api/admin/reservations/:id', requireAdmin, (req, res) => {
        const allowed = ['booked', 'seated', 'cancelled'];
        const status = text((req.body || {}).status, 20);
        if (!allowed.includes(status)) {
            return fail(res, 400, 'invalid_status', `Status must be one of: ${allowed.join(', ')}.`);
        }
        const { changes } = db.prepare('UPDATE reservations SET status = ? WHERE id = ?').run(status, Number(req.params.id));
        if (!changes) return fail(res, 404, 'not_found', 'No booking with that id.');
        res.json({ ok: true, status });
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
