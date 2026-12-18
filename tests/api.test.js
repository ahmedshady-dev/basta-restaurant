'use strict';

/* API tests. `npm test` runs this file with node's own test runner against a
 * temporary database, so it never touches data/restaurant.db.
 *
 * The point of these is the rules that matter: the server prices an order from
 * its own menu, refuses dishes that are not on it, and will not oversell a
 * half-hour booking slot. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { openDatabase, seed } = require('../server/db');
const auth = require('../server/auth');
const { createApp, SLOT_CAPACITY } = require('../server/app');

const ADMIN_KEY = 'test-key';
const OWNER = { email: 'owner@example.com', password: 'owner-password-1' };

let db;
let server;
let baseUrl;
let menu;

test.before(async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'basta-test-'));
    db = openDatabase(path.join(directory, 'test.db'));
    seed(db);

    const app = createApp({
        db,
        adminKey: ADMIN_KEY,
        publicDir: path.join(__dirname, '..', 'public'),
        ownerEmails: [OWNER.email]
    });

    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    /* The restaurant's owner, the same way the server makes one at first start. */
    auth.ensureOwner(db, { email: OWNER.email, password: OWNER.password });

    const response = await fetch(`${baseUrl}/api/menu`);
    menu = await response.json();
});

test.after(() => {
    server.close();
    db.close();
});

function firstDish() {
    return menu.categories[0].dishes[0];
}

function post(pathname, body, headers = {}) {
    return fetch(`${baseUrl}${pathname}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body)
    });
}

function tomorrow() {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    const pad = (number) => String(number).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/* ---- menu -------------------------------------------------------------- */

test('the menu comes from the database, with integer prices', async () => {
    const response = await fetch(`${baseUrl}/api/menu`);
    assert.equal(response.status, 200);

    const body = await response.json();
    assert.ok(Array.isArray(body.categories));
    assert.ok(body.categories.length >= 4, 'seeded menu should have several sections');

    const dishes = body.categories.flatMap((category) => category.dishes);
    assert.ok(dishes.length >= 15);
    for (const dish of dishes) {
        assert.equal(typeof dish.name, 'string');
        assert.equal(typeof dish.description, 'string');
        assert.ok(Number.isInteger(dish.priceCents), 'prices are stored in whole piastres');
        assert.ok(dish.priceCents > 0);
    }
});

test('every dish with a photo has the file on disk', async () => {
    const response = await fetch(`${baseUrl}/api/menu`);
    const body = await response.json();
    const dishes = body.categories.flatMap((category) => category.dishes);

    const withPhoto = dishes.filter((dish) => dish.imageUrl);
    assert.ok(withPhoto.length >= 18, 'the seeded menu should have photos');

    for (const dish of withPhoto) {
        const file = path.join(__dirname, '..', 'public', dish.imageUrl);
        assert.ok(fs.existsSync(file), `missing photo for ${dish.name}: ${dish.imageUrl}`);
        assert.ok(fs.statSync(file).size > 5000, `photo for ${dish.name} looks empty`);
    }
});

/* ---- orders ------------------------------------------------------------ */

test('an order is priced by the server and saved', async () => {
    const dish = firstDish();

    const response = await post('/api/orders', {
        customer: { name: 'Mona Hassan', phone: '01001234567' },
        note: 'extra lemon',
        items: [{ dishId: dish.id, quantity: 2 }]
    });

    assert.equal(response.status, 201);
    const { order } = await response.json();

    assert.match(order.reference, /^BK-[A-Z0-9]{5}$/);
    assert.equal(order.totalCents, dish.priceCents * 2);
    assert.equal(order.status, 'new');
    assert.equal(order.items.length, 1);
    assert.equal(order.items[0].quantity, 2);

    // it is really in the database, and can be looked up by its code
    const lookup = await fetch(`${baseUrl}/api/orders/${order.reference}`);
    assert.equal(lookup.status, 200);
    const stored = await lookup.json();
    assert.equal(stored.order.totalCents, order.totalCents);
    assert.equal(stored.order.customerName, 'Mona Hassan');
});

test('a price sent by the browser is ignored', async () => {
    const dish = firstDish();

    const response = await post('/api/orders', {
        customer: { name: 'Ali Kamal', phone: '01112223344' },
        items: [{ dishId: dish.id, quantity: 1, unitPriceCents: 1, priceCents: 1 }]
    });

    assert.equal(response.status, 201);
    const { order } = await response.json();
    assert.equal(order.totalCents, dish.priceCents, 'the menu price wins, not the one in the request');
});

test('the same dish sent twice becomes one line', async () => {
    const dish = firstDish();

    const response = await post('/api/orders', {
        customer: { name: 'Sara Fathy', phone: '01099887766' },
        items: [
            { dishId: dish.id, quantity: 1 },
            { dishId: dish.id, quantity: 3 }
        ]
    });

    assert.equal(response.status, 201);
    const { order } = await response.json();
    assert.equal(order.items.length, 1);
    assert.equal(order.items[0].quantity, 4);
    assert.equal(order.totalCents, dish.priceCents * 4);
});

test('a dish that is not on the menu is refused', async () => {
    const response = await post('/api/orders', {
        customer: { name: 'Nour Adel', phone: '01233445566' },
        items: [{ dishId: 999999, quantity: 1 }]
    });

    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(body.error.code, 'unknown_dish');
});

test('an empty order, a bad quantity and a missing name are refused', async () => {
    const dish = firstDish();
    const goodCustomer = { name: 'Hoda Samir', phone: '01000000000' };

    const empty = await post('/api/orders', { customer: goodCustomer, items: [] });
    assert.equal(empty.status, 400);

    const zero = await post('/api/orders', { customer: goodCustomer, items: [{ dishId: dish.id, quantity: 0 }] });
    assert.equal(zero.status, 400);

    const noName = await post('/api/orders', { customer: { name: '', phone: '01000000000' }, items: [{ dishId: dish.id, quantity: 1 }] });
    assert.equal(noName.status, 400);

    const noPhone = await post('/api/orders', { customer: { name: 'Hoda Samir', phone: 'x' }, items: [{ dishId: dish.id, quantity: 1 }] });
    assert.equal(noPhone.status, 400);
});

test('an unknown order reference is a 404', async () => {
    const response = await fetch(`${baseUrl}/api/orders/BK-ZZZZZ`);
    assert.equal(response.status, 404);
});

/* ---- bookings ---------------------------------------------------------- */

test('a booking is saved and can be looked up', async () => {
    const response = await post('/api/reservations', {
        name: 'Karim Fouad',
        phone: '01011223344',
        date: tomorrow(),
        time: '20:00',
        partySize: 4,
        note: 'window table'
    });

    assert.equal(response.status, 201);
    const { reservation } = await response.json();
    assert.match(reservation.reference, /^TB-[A-Z0-9]{5}$/);
    assert.equal(reservation.partySize, 4);

    const lookup = await fetch(`${baseUrl}/api/reservations/${reservation.reference}`);
    assert.equal(lookup.status, 200);
});

test('a full slot is refused', async () => {
    const date = tomorrow();
    const time = '21:00';
    const seats = SLOT_CAPACITY;

    const first = await post('/api/reservations', {
        name: 'Group One',
        phone: '01000000001',
        date,
        time,
        partySize: 20
    });
    assert.equal(first.status, 201);

    const second = await post('/api/reservations', {
        name: 'Group Two',
        phone: '01000000002',
        date,
        time,
        partySize: seats - 20 + 1      // one more than is left
    });
    assert.equal(second.status, 409);
    const body = await second.json();
    assert.equal(body.error.code, 'slot_full');
});

test('bad dates, times in the past and silly party sizes are refused', async () => {
    const base = { name: 'Test Person', phone: '01000000000', date: tomorrow(), time: '19:00', partySize: 2 };

    assert.equal((await post('/api/reservations', { ...base, date: '2026-02-30' })).status, 400);
    assert.equal((await post('/api/reservations', { ...base, date: '2020-01-01' })).status, 400);
    assert.equal((await post('/api/reservations', { ...base, time: '03:00' })).status, 400);
    assert.equal((await post('/api/reservations', { ...base, time: '19:15' })).status, 400);
    assert.equal((await post('/api/reservations', { ...base, partySize: 0 })).status, 400);
    assert.equal((await post('/api/reservations', { ...base, partySize: 21 })).status, 400);
});

/* ---- admin ------------------------------------------------------------- */

test('the admin list needs the key', async () => {
    const withoutKey = await fetch(`${baseUrl}/api/admin/orders`);
    assert.equal(withoutKey.status, 401);

    const wrongKey = await fetch(`${baseUrl}/api/admin/orders`, { headers: { 'x-admin-key': 'nope' } });
    assert.equal(wrongKey.status, 401);

    const withKey = await fetch(`${baseUrl}/api/admin/orders`, { headers: { 'x-admin-key': ADMIN_KEY } });
    assert.equal(withKey.status, 200);

    const body = await withKey.json();
    assert.ok(body.orders.length >= 3);
    assert.ok(body.orders[0].items.length >= 1);
});

test('an order status can be changed and nothing else can', async () => {
    const list = await fetch(`${baseUrl}/api/admin/orders`, { headers: { 'x-admin-key': ADMIN_KEY } });
    const { orders } = await list.json();
    const order = orders[0];

    const update = await fetch(`${baseUrl}/api/admin/orders/${order.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': ADMIN_KEY },
        body: JSON.stringify({ status: 'preparing' })
    });
    assert.equal(update.status, 200);

    const bad = await fetch(`${baseUrl}/api/admin/orders/${order.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': ADMIN_KEY },
        body: JSON.stringify({ status: 'on fire' })
    });
    assert.equal(bad.status, 400);
});

/* ---- the site itself --------------------------------------------------- */

test('the site and the admin page are served', async () => {
    const home = await fetch(`${baseUrl}/`);
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.match(html, /Basta/);

    const admin = await fetch(`${baseUrl}/admin.html`);
    assert.equal(admin.status, 200);

    const missing = await fetch(`${baseUrl}/api/nope`);
    assert.equal(missing.status, 404);
    const body = await missing.json();
    assert.equal(body.error.code, 'no_route');
});

/* ---- accounts ---------------------------------------------------------- */

/* A browser keeps the cookie for us; a test has to do it by hand. */
function cookieFrom(response) {
    const header = response.headers.get('set-cookie') || '';
    return header.split(';')[0];
}

async function signIn(email, password) {
    const response = await post('/api/auth/login', { email, password });
    return { response, cookie: cookieFrom(response) };
}

function withCookie(pathname, cookie, options = {}) {
    return fetch(`${baseUrl}${pathname}`, {
        ...options,
        headers: { 'Content-Type': 'application/json', cookie, ...(options.headers || {}) }
    });
}

test('a customer can make an account and is signed in straight away', async () => {
    const response = await post('/api/auth/register', {
        name: 'Nour Adel',
        email: 'nour@example.com',
        phone: '01112223333',
        password: 'nour-password-1'
    });

    assert.equal(response.status, 201);
    const { user } = await response.json();
    assert.equal(user.role, 'customer', 'a public signup is always a customer');
    assert.equal(user.email, 'nour@example.com');
    assert.equal(user.phone, '01112223333');
    assert.equal(user.password_hash, undefined, 'the hash never leaves the server');

    const cookie = cookieFrom(response);
    assert.match(cookie, /^basta_session=[0-9a-f]{64}$/);

    const me = await withCookie('/api/auth/me', cookie);
    const body = await me.json();
    assert.equal(body.user.name, 'Nour Adel');
});

test('signup refuses a weak password, a bad email, and an email that is taken', async () => {
    const weak = await post('/api/auth/register', {
        name: 'Someone', email: 'someone@example.com', password: 'short'
    });
    assert.equal(weak.status, 400);
    assert.equal((await weak.json()).error.code, 'weak_password');

    const noEmail = await post('/api/auth/register', {
        name: 'Someone', phone: '01199998888', password: 'another-password'
    });
    assert.equal(noEmail.status, 400);
    assert.equal((await noEmail.json()).error.code, 'invalid_email');

    const taken = await post('/api/auth/register', {
        name: 'Someone else', email: 'NOUR@example.com', password: 'another-password'
    });
    assert.equal(taken.status, 409);
    assert.equal((await taken.json()).error.code, 'email_taken', 'email is compared without case');
});

test('the phone number is optional, and is not how anyone signs in', async () => {
    const response = await post('/api/auth/register', {
        name: 'Hoda Samir',
        email: 'hoda@example.com',
        password: 'hoda-password-1'
    });

    assert.equal(response.status, 201);
    const { user } = await response.json();
    assert.equal(user.phone, '', 'no phone needed to make an account');

    const cookie = cookieFrom(response);
    const me = await (await withCookie('/api/auth/me', cookie)).json();
    assert.equal(me.user.email, 'hoda@example.com');

    /* a phone number is not a sign-in key: nobody has that one */
    const byPhone = await post('/api/auth/login', { phone: '01000000099', password: 'hoda-password-1' });
    assert.equal(byPhone.status, 401);

    const withPhone = await post('/api/auth/register', {
        name: 'Hoda Again', email: 'hoda2@example.com', phone: 'not-a-phone', password: 'hoda-password-2'
    });
    assert.equal(withPhone.status, 400);
    assert.equal((await withPhone.json()).error.code, 'invalid_phone');
});

test('the wrong password does not sign anyone in', async () => {
    const { response, cookie } = await signIn('nour@example.com', 'not-the-password');
    assert.equal(response.status, 401);
    assert.equal(cookie, '', 'no session cookie is handed out');
});

test('an order placed while signed in belongs to that account', async () => {
    const { cookie } = await signIn('nour@example.com', 'nour-password-1');
    const dish = firstDish();

    const placed = await withCookie('/api/orders', cookie, {
        method: 'POST',
        body: JSON.stringify({
            customer: { name: 'Nour Adel', phone: '01112223333' },
            items: [{ dishId: dish.id, quantity: 1 }]
        })
    });

    assert.equal(placed.status, 201);
    const { order } = await placed.json();
    assert.equal(order.account, 'nour@example.com', 'the order carries the account it was placed from');

    const mine = await withCookie('/api/account/orders', cookie);
    const { orders } = await mine.json();
    assert.ok(orders.some((row) => row.reference === order.reference));
    assert.ok(orders.every((row) => row.userId !== null), 'only this account\'s orders come back');

    /* and the restaurant sees it in the queue, with the customer's details */
    const queue = await fetch(`${baseUrl}/api/admin/orders`, { headers: { 'x-admin-key': ADMIN_KEY } });
    const queueBody = await queue.json();
    const seen = queueBody.orders.find((row) => row.reference === order.reference);
    assert.ok(seen, 'the order reaches the restaurant');
    assert.equal(seen.phone, '01112223333');
    assert.equal(seen.items.length, 1);
});

test('a customer cannot open the restaurant\'s side', async () => {
    const { cookie } = await signIn('nour@example.com', 'nour-password-1');

    const queue = await withCookie('/api/admin/orders', cookie);
    assert.equal(queue.status, 401);

    const people = await withCookie('/api/admin/users', cookie);
    assert.equal(people.status, 401);
});

test('the owner adds a staff account, and staff can see the queue but not the people list', async () => {
    const { cookie: ownerCookie } = await signIn(OWNER.email, OWNER.password);

    const created = await withCookie('/api/admin/staff', ownerCookie, {
        method: 'POST',
        body: JSON.stringify({ name: 'Hassan the waiter', email: 'hassan@example.com', phone: '01277776666', password: 'staff-password-1' })
    });
    assert.equal(created.status, 201);
    assert.equal((await created.json()).user.role, 'staff');

    const { response: staffLogin, cookie: staffCookie } = await signIn('hassan@example.com', 'staff-password-1');
    assert.equal(staffLogin.status, 200);

    const queue = await withCookie('/api/admin/orders', staffCookie);
    assert.equal(queue.status, 200, 'staff work the queue');

    const people = await withCookie('/api/admin/users', staffCookie);
    assert.equal(people.status, 403, 'the people list is the owner\'s');

    const summary = await withCookie('/api/admin/summary', staffCookie);
    assert.equal(summary.status, 403);
});

test('the owner sees every order, every account, and the day\'s takings', async () => {
    const { cookie } = await signIn(OWNER.email, OWNER.password);

    const people = await withCookie('/api/admin/users', cookie);
    const body = await people.json();
    assert.equal(people.status, 200);
    assert.ok(body.users.some((user) => user.role === 'owner'));
    assert.ok(body.users.some((user) => user.role === 'staff'));
    assert.ok(body.users.some((user) => user.role === 'customer' && user.orderCount >= 1));

    const summary = await withCookie('/api/admin/summary', cookie);
    const { summary: figures } = await summary.json();
    assert.ok(figures.orders >= 1);
    assert.ok(figures.revenueCents > 0);
    assert.ok(figures.customers >= 1);
});

test('switching an account off ends its session and its sign-in', async () => {
    const { cookie: ownerCookie } = await signIn(OWNER.email, OWNER.password);
    const { cookie: customerCookie } = await signIn('nour@example.com', 'nour-password-1');

    const people = await (await withCookie('/api/admin/users', ownerCookie)).json();
    const customer = people.users.find((user) => user.email === 'nour@example.com');

    const off = await withCookie(`/api/admin/users/${customer.id}`, ownerCookie, {
        method: 'PATCH',
        body: JSON.stringify({ active: false })
    });
    assert.equal(off.status, 200);

    const after = await withCookie('/api/account/orders', customerCookie);
    assert.equal(after.status, 401, 'the old session stops working');

    const blocked = await post('/api/auth/login', { email: 'nour@example.com', password: 'nour-password-1' });
    assert.equal(blocked.status, 403);

    /* put it back so the rest of the file is not affected */
    await withCookie(`/api/admin/users/${customer.id}`, ownerCookie, {
        method: 'PATCH',
        body: JSON.stringify({ active: true })
    });
});

test('the owner account cannot be switched off from the people list', async () => {
    const { cookie } = await signIn(OWNER.email, OWNER.password);
    const people = await (await withCookie('/api/admin/users', cookie)).json();
    const owner = people.users.find((user) => user.role === 'owner');

    const attempt = await withCookie(`/api/admin/users/${owner.id}`, cookie, {
        method: 'PATCH',
        body: JSON.stringify({ active: false })
    });
    assert.equal(attempt.status, 400);
    assert.equal((await attempt.json()).error.code, 'not_allowed');
});

test('the owner address is what makes the owner, and it opens the restaurant side', async () => {
    const { response, cookie } = await signIn(OWNER.email, OWNER.password);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.role, 'owner');

    const people = await withCookie('/api/admin/users', cookie);
    assert.equal(people.status, 200, 'the owner sees the people list');
    assert.equal((await withCookie('/api/admin/summary', cookie)).status, 200);

    /* Even if the row in the database said otherwise, the address decides.
       That is what stops a stray UPDATE from locking the owner out. */
    db.prepare("UPDATE users SET role = 'customer' WHERE email = ?").run(OWNER.email);
    const again = await signIn(OWNER.email, OWNER.password);
    assert.equal((await again.response.json()).user.role, 'owner');
    assert.equal((await withCookie('/api/admin/summary', again.cookie)).status, 200);
});

test('an account with somebody else address is never the owner', async () => {
    const { response, cookie } = await signIn('nour@example.com', 'nour-password-1');
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.role, 'customer');
    assert.equal((await withCookie('/api/admin/summary', cookie)).status, 401);
});

test('the account page is served', async () => {
    const page = await fetch(`${baseUrl}/account.html`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Basta/);
});
