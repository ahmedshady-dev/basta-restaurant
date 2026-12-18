/* The static preview's stand-in for the API.
 *
 * The real site talks to Express, which talks to SQLite and keeps sessions in
 * a cookie. A static host can run neither, so this file answers the same
 * requests in the page: the menu comes from menu.json (exported from the real
 * database by build-preview.js), and the accounts, orders and bookings are
 * kept in this browser's localStorage so that what a customer orders shows up
 * on the restaurant side of the same browser.
 *
 * Nothing here is used by the real app: it is only copied into preview/.
 * Passwords are stored as plain text because this is a demo with made-up
 * accounts; the real app hashes them with scrypt and never sees them again. */
(function () {
    'use strict';

    window.__BASTA_PREVIEW__ = true;

    var realFetch = window.fetch.bind(window);
    var menu = null;
    var STORE_KEY = 'basta-preview-v3';

    /* The owner's address, put here by build-preview.js from config/owner.json.
       Signing in with it opens the restaurant side without a password, because
       this preview has no server to check one. The real app asks for it. */
    var OWNER = (window.__BASTA_OWNER__ && window.__BASTA_OWNER__.email)
        ? String(window.__BASTA_OWNER__.email).trim().toLowerCase()
        : '';

    var DEMO_USERS = [
        { id: 1, name: 'Mahmoud (owner)', email: 'owner@basta.demo', phone: '01000000001', password: 'owner12345', role: 'owner', active: true },
        { id: 2, name: 'Hassan (staff)', email: 'staff@basta.demo', phone: '01000000002', password: 'staff12345', role: 'staff', active: true },
        { id: 3, name: 'Nour (customer)', email: 'customer@basta.demo', phone: '01000000003', password: 'customer12345', role: 'customer', active: true }
    ];

    var state = {
        users: DEMO_USERS.slice(),
        orders: [],
        reservations: [],
        nextOrderId: 1,
        nextReservationId: 1,
        nextUserId: 4,
        sessionUserId: null
    };

    try {
        var stored = JSON.parse(window.localStorage.getItem(STORE_KEY) || 'null');
        if (stored && Array.isArray(stored.users)) {
            state = {
                users: stored.users,
                orders: stored.orders || [],
                reservations: stored.reservations || [],
                nextOrderId: stored.nextOrderId || 1,
                nextReservationId: stored.nextReservationId || 1,
                nextUserId: stored.nextUserId || 4,
                sessionUserId: stored.sessionUserId || null
            };
        }
    } catch (error) {
        /* private windows can refuse storage; the preview still works this visit */
    }

    function remember() {
        try {
            window.localStorage.setItem(STORE_KEY, JSON.stringify(state));
        } catch (error) {
            /* nothing to do */
        }
    }

    function json(body, status) {
        return Promise.resolve(new Response(JSON.stringify(body), {
            status: status || 200,
            headers: { 'Content-Type': 'application/json' }
        }));
    }

    function fail(status, code, message) {
        return json({ error: { code: code, message: message } }, status);
    }

    function reference(prefix) {
        var alphabet = 'ACDEFGHJKLMNPQRTUVWXY34679';
        var code = '';
        for (var i = 0; i < 5; i += 1) {
            code += alphabet[Math.floor(Math.random() * alphabet.length)];
        }
        return prefix + '-' + code;
    }

    function now() {
        return new Date().toISOString().slice(0, 19).replace('T', ' ');
    }

    function loadMenu() {
        if (menu) return Promise.resolve(menu);
        return realFetch('menu.json')
            .then(function (response) { return response.json(); })
            .then(function (data) { menu = data; return menu; });
    }

    function findDish(dishId) {
        for (var i = 0; i < menu.categories.length; i += 1) {
            var dishes = menu.categories[i].dishes;
            for (var j = 0; j < dishes.length; j += 1) {
                if (dishes[j].id === dishId) return dishes[j];
            }
        }
        return null;
    }

    /* ---- who is asking ------------------------------------------------- */

    function byEmail(email) {
        var wanted = String(email || '').trim().toLowerCase();
        if (!wanted) return null;
        for (var i = 0; i < state.users.length; i += 1) {
            if (String(state.users[i].email || '').toLowerCase() === wanted) return state.users[i];
        }
        return null;
    }

    function hasOwner() {
        for (var i = 0; i < state.users.length; i += 1) {
            if (state.users[i].role === 'owner') return true;
        }
        return false;
    }

    function byId(id) {
        for (var i = 0; i < state.users.length; i += 1) {
            if (state.users[i].id === id) return state.users[i];
        }
        return null;
    }

    function current() {
        var user = state.sessionUserId ? byId(state.sessionUserId) : null;
        return user && user.active ? user : null;
    }

    function publicUser(user) {
        return user
            ? { id: user.id, name: user.name, email: user.email, phone: user.phone || '', role: user.role }
            : null;
    }

    function isStaff(user) {
        return Boolean(user) && (user.role === 'owner' || user.role === 'staff');
    }

    /* The real server checks the key against ADMIN_KEY; the preview accepts any
       key, because there is no server to hold a secret. */
    function hasKey(options) {
        var headers = options.headers || {};
        var value = headers['x-admin-key'] || headers['X-Admin-Key'];
        return Boolean(value);
    }

    function guardStaff(options) {
        var user = current();
        return isStaff(user) || hasKey(options) ? user : null;
    }

    window.fetch = function (input, init) {
        var options = init || {};
        var raw = typeof input === 'string' ? input : input.url;
        var path = new URL(raw, window.location.href).pathname;
        var method = (options.method || 'GET').toUpperCase();
        var body = {};

        try {
            body = JSON.parse(options.body || '{}');
        } catch (error) {
            body = {};
        }

        /* -- accounts ---------------------------------------------------- */

        if (path.endsWith('/api/auth/me')) {
            return json({ user: publicUser(current()) });
        }

        if (path.endsWith('/api/auth/register') && method === 'POST') {
            var newEmail = String(body.email || '').trim().toLowerCase();
            var newPhone = String(body.phone || '').trim();
            if (!body.name || String(body.name).trim().length < 2) {
                return fail(400, 'invalid_name', 'Please give a name of at least two letters.');
            }
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(newEmail)) {
                return fail(400, 'invalid_email', 'Please give an email address we can reach you at.');
            }
            if (newPhone && !/^\+?[0-9][0-9 -]{7,18}$/.test(newPhone)) {
                return fail(400, 'invalid_phone', 'That phone number does not look right.');
            }
            if (!body.password || String(body.password).length < 8) {
                return fail(400, 'weak_password', 'Use at least 8 characters for the password.');
            }
            if (byEmail(newEmail)) {
                return fail(409, 'email_taken', 'That email already has an account. Sign in instead.');
            }

            var created = {
                id: state.nextUserId++,
                name: String(body.name).trim(),
                email: newEmail,
                phone: newPhone,
                password: String(body.password),
                role: (OWNER && newEmail === OWNER) || !hasOwner() ? 'owner' : 'customer',
                active: true
            };
            state.users.push(created);
            state.sessionUserId = created.id;
            remember();
            return json({ user: publicUser(created) }, 201);
        }

        if (path.endsWith('/api/auth/login') && method === 'POST') {
            var wantedEmail = String(body.email || '').trim().toLowerCase();
            var found = byEmail(wantedEmail);

            /* The owner's own address opens the restaurant side in the preview:
               there is no server here to hold a password for it. */
            if (!found && OWNER && wantedEmail === OWNER) {
                found = {
                    id: state.nextUserId++,
                    name: (window.__BASTA_OWNER__ && window.__BASTA_OWNER__.name) || 'Owner',
                    email: OWNER,
                    phone: '',
                    password: '',
                    role: 'owner',
                    active: true
                };
                state.users.push(found);
                remember();
            }

            var passwordOk = found && (found.password === body.password
                || (OWNER && wantedEmail === OWNER && !String(body.password || '')));

            if (!found || !passwordOk) {
                return fail(401, 'bad_credentials', 'That email and password do not match.');
            }
            if (!found.active) {
                return fail(403, 'account_disabled', 'That account has been switched off. Ask the restaurant.');
            }
            state.sessionUserId = found.id;
            remember();
            return json({ user: publicUser(found) });
        }

        if (path.endsWith('/api/auth/logout') && method === 'POST') {
            state.sessionUserId = null;
            remember();
            return json({ ok: true });
        }

        if (path.endsWith('/api/auth/password') && method === 'POST') {
            var me = current();
            if (!me) return fail(401, 'sign_in_required', 'Sign in first.');
            if (me.password !== body.currentPassword) {
                return fail(400, 'bad_password', 'That is not your current password.');
            }
            if (!body.password || String(body.password).length < 8) {
                return fail(400, 'weak_password', 'Use at least 8 characters for the new password.');
            }
            me.password = String(body.password);
            remember();
            return json({ ok: true });
        }

        /* -- the customer's own history ---------------------------------- */

        if (path.endsWith('/api/account/orders')) {
            var owner = current();
            if (!owner) return fail(401, 'sign_in_required', 'Sign in to see your account.');
            return json({
                orders: state.orders.filter(function (order) { return order.userId === owner.id; })
            });
        }

        if (path.endsWith('/api/account/reservations')) {
            var booker = current();
            if (!booker) return fail(401, 'sign_in_required', 'Sign in to see your account.');
            return json({
                reservations: state.reservations.filter(function (booking) { return booking.userId === booker.id; })
            });
        }

        /* -- menu and orders --------------------------------------------- */

        if (path.endsWith('/api/menu')) {
            return loadMenu().then(function (data) { return json(data); });
        }

        if (path.endsWith('/api/orders') && method === 'POST') {
            return loadMenu().then(function () {
                var items = [];
                var total = 0;
                var signedIn = current();

                for (var i = 0; i < body.items.length; i += 1) {
                    var dish = findDish(body.items[i].dishId);
                    if (!dish) return fail(400, 'unknown_dish', 'That dish is not on the menu.');
                    items.push({
                        dishId: dish.id,
                        name: dish.name,
                        unitPriceCents: dish.priceCents,
                        quantity: body.items[i].quantity
                    });
                    total += dish.priceCents * body.items[i].quantity;
                }

                var order = {
                    id: state.nextOrderId++,
                    reference: reference('BK'),
                    status: 'new',
                    customerName: body.customer.name,
                    phone: body.customer.phone,
                    note: body.note || '',
                    totalCents: total,
                    userId: signedIn ? signedIn.id : null,
                    account: signedIn ? signedIn.email : null,
                    accountEmail: signedIn ? signedIn.email : null,
                    createdAt: now(),
                    items: items
                };
                state.orders.unshift(order);
                remember();
                return json({ order: order }, 201);
            });
        }

        if (path.endsWith('/api/reservations') && method === 'POST') {
            var signedInBooker = current();
            var reservation = {
                id: state.nextReservationId++,
                reference: reference('TB'),
                name: body.name,
                phone: body.phone,
                date: body.date,
                time: body.time,
                partySize: body.partySize,
                note: body.note || '',
                status: 'booked',
                userId: signedInBooker ? signedInBooker.id : null,
                createdAt: now()
            };
            state.reservations.unshift(reservation);
            remember();
            return json({ reservation: reservation }, 201);
        }

        /* -- the restaurant side ----------------------------------------- */

        if (path.endsWith('/api/admin/orders') && method === 'GET') {
            if (!guardStaff(options)) return fail(401, 'unauthorized', 'Sign in with a staff or owner account to see this.');
            return json({ orders: state.orders });
        }

        if (path.endsWith('/api/admin/reservations') && method === 'GET') {
            if (!guardStaff(options)) return fail(401, 'unauthorized', 'Sign in with a staff or owner account to see this.');
            return json({ reservations: state.reservations });
        }

        if (path.indexOf('/api/admin/orders/') !== -1 && method === 'PATCH') {
            if (!guardStaff(options)) return fail(401, 'unauthorized', 'Sign in with a staff or owner account to see this.');
            var orderId = Number(path.split('/').pop());
            state.orders.forEach(function (order) {
                if (order.id === orderId) order.status = body.status;
            });
            remember();
            return json({ ok: true, status: body.status });
        }

        if (path.indexOf('/api/admin/reservations/') !== -1 && method === 'PATCH') {
            if (!guardStaff(options)) return fail(401, 'unauthorized', 'Sign in with a staff or owner account to see this.');
            var reservationId = Number(path.split('/').pop());
            state.reservations.forEach(function (booking) {
                if (booking.id === reservationId) booking.status = body.status;
            });
            remember();
            return json({ ok: true, status: body.status });
        }

        if (path.endsWith('/api/admin/summary')) {
            var viewer = current();
            if (!isStaff(viewer) && !hasKey(options)) {
                return fail(viewer ? 403 : 401, 'unauthorized', 'Only the owner can do that.');
            }
            if (viewer && viewer.role !== 'owner' && !hasKey(options)) {
                return fail(403, 'not_allowed', 'Only the owner can do that.');
            }

            var live = state.orders.filter(function (order) { return order.status !== 'cancelled'; });
            var today = live.filter(function (order) {
                return order.createdAt.slice(0, 10) === now().slice(0, 10);
            });

            return json({
                summary: {
                    orders: live.length,
                    revenueCents: live.reduce(function (sum, order) { return sum + order.totalCents; }, 0),
                    todayOrders: today.length,
                    todayRevenueCents: today.reduce(function (sum, order) { return sum + order.totalCents; }, 0),
                    openBookings: state.reservations.filter(function (b) { return b.status === 'booked'; }).length,
                    customers: state.users.filter(function (u) { return u.role === 'customer' && u.active; }).length
                }
            });
        }

        if (path.endsWith('/api/admin/users') && method === 'GET') {
            var looker = current();
            if (!isStaff(looker) && !hasKey(options)) {
                return fail(looker ? 403 : 401, 'unauthorized', 'Only the owner can do that.');
            }
            if (looker && looker.role !== 'owner' && !hasKey(options)) {
                return fail(403, 'not_allowed', 'Only the owner can do that.');
            }

            var order = { owner: 0, staff: 1, customer: 2 };
            var users = state.users.slice().sort(function (a, b) { return order[a.role] - order[b.role]; });

            return json({
                users: users.map(function (user) {
                    var mine = state.orders.filter(function (item) {
                        return item.userId === user.id && item.status !== 'cancelled';
                    });
                    return {
                        id: user.id,
                        name: user.name,
                        email: user.email,
                        phone: user.phone || '',
                        role: user.role,
                        active: user.active,
                        createdAt: user.createdAt || '',
                        orderCount: mine.length,
                        spendCents: mine.reduce(function (sum, item) { return sum + item.totalCents; }, 0)
                    };
                })
            });
        }

        if (path.endsWith('/api/admin/staff') && method === 'POST') {
            var boss = current();
            if (!isStaff(boss) && !hasKey(options)) {
                return fail(boss ? 403 : 401, 'unauthorized', 'Only the owner can do that.');
            }
            if (boss && boss.role !== 'owner' && !hasKey(options)) {
                return fail(403, 'not_allowed', 'Only the owner can do that.');
            }
            if (!body.name || String(body.name).trim().length < 2) {
                return fail(400, 'invalid_name', 'Please give the staff member a name.');
            }
            var staffEmail = String(body.email || '').trim().toLowerCase();
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(staffEmail)) {
                return fail(400, 'invalid_email', 'Give the staff member an email address to sign in with.');
            }
            if (byEmail(staffEmail)) {
                return fail(409, 'email_taken', 'That email already has an account.');
            }
            if (!body.password || String(body.password).length < 8) {
                return fail(400, 'weak_password', 'Use at least 8 characters for the password.');
            }

            var staff = {
                id: state.nextUserId++,
                name: String(body.name).trim(),
                email: staffEmail,
                phone: String(body.phone || '').trim(),
                password: String(body.password),
                role: 'staff',
                active: true
            };
            state.users.push(staff);
            remember();
            return json({ user: publicUser(staff) }, 201);
        }

        if (path.indexOf('/api/admin/users/') !== -1 && method === 'PATCH') {
            var changer = current();
            if (!isStaff(changer) && !hasKey(options)) {
                return fail(changer ? 403 : 401, 'unauthorized', 'Only the owner can do that.');
            }
            if (changer && changer.role !== 'owner' && !hasKey(options)) {
                return fail(403, 'not_allowed', 'Only the owner can do that.');
            }

            var target = byId(Number(path.split('/').pop()));
            if (!target) return fail(404, 'not_found', 'No account with that id.');
            if (target.role === 'owner') {
                return fail(400, 'not_allowed', 'The owner account cannot be switched off here.');
            }
            target.active = Boolean(body.active);
            if (!target.active && state.sessionUserId === target.id) state.sessionUserId = null;
            remember();
            return json({ ok: true, active: target.active });
        }

        return realFetch(input, init);
    };
})();
