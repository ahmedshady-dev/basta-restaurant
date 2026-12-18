/* The static preview's stand-in for the API.
 *
 * The real site talks to Express, which talks to SQLite. A static host can run
 * neither, so this file answers the same requests in the page: the menu comes
 * from menu.json (exported from the real database by build-preview.js), and
 * orders and bookings are kept in memory for the visit.
 *
 * Nothing here is used by the real app: it is only copied into preview/.
 */
(function () {
    'use strict';

    var realFetch = window.fetch.bind(window);
    var menu = null;
    var orders = [];
    var reservations = [];
    var nextOrderId = 1;
    var nextReservationId = 1;

    /* Kept in sessionStorage so the staff page can see what was ordered on the
       site in the same visit. It still disappears when the tab closes: this is
       a preview, not a database. */
    var STORE_KEY = 'basta-preview-store';

    try {
        var stored = JSON.parse(window.sessionStorage.getItem(STORE_KEY) || 'null');
        if (stored) {
            orders = stored.orders || [];
            reservations = stored.reservations || [];
            nextOrderId = stored.nextOrderId || 1;
            nextReservationId = stored.nextReservationId || 1;
        }
    } catch (error) {
        /* private windows can refuse storage; the preview still works */
    }

    function remember() {
        try {
            window.sessionStorage.setItem(STORE_KEY, JSON.stringify({
                orders: orders,
                reservations: reservations,
                nextOrderId: nextOrderId,
                nextReservationId: nextReservationId
            }));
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

    window.fetch = function (input, init) {
        var options = init || {};
        var raw = typeof input === 'string' ? input : input.url;
        var path = new URL(raw, window.location.href).pathname;
        var method = (options.method || 'GET').toUpperCase();

        if (path.endsWith('/api/menu')) {
            return loadMenu().then(function (data) { return json(data); });
        }

        if (path.endsWith('/api/orders') && method === 'POST') {
            return loadMenu().then(function () {
                var body = JSON.parse(options.body || '{}');
                var items = [];
                var total = 0;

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
                    id: nextOrderId++,
                    reference: reference('BK'),
                    status: 'new',
                    customerName: body.customer.name,
                    phone: body.customer.phone,
                    note: body.note || '',
                    totalCents: total,
                    createdAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
                    items: items
                };
                orders.unshift(order);
                remember();
                return json({ order: order }, 201);
            });
        }

        if (path.endsWith('/api/reservations') && method === 'POST') {
            var booking = JSON.parse(options.body || '{}');
            var reservation = {
                id: nextReservationId++,
                reference: reference('TB'),
                name: booking.name,
                phone: booking.phone,
                date: booking.date,
                time: booking.time,
                partySize: booking.partySize,
                note: booking.note || '',
                status: 'booked',
                createdAt: new Date().toISOString().slice(0, 19).replace('T', ' ')
            };
            reservations.unshift(reservation);
            remember();
            return json({ reservation: reservation }, 201);
        }

        if (path.endsWith('/api/admin/orders') && method === 'GET') {
            return json({ orders: orders });
        }

        if (path.endsWith('/api/admin/reservations') && method === 'GET') {
            return json({ reservations: reservations });
        }

        if (path.indexOf('/api/admin/orders/') !== -1 && method === 'PATCH') {
            var orderId = Number(path.split('/').pop());
            var status = JSON.parse(options.body || '{}').status;
            orders.forEach(function (order) {
                if (order.id === orderId) order.status = status;
            });
            remember();
            return json({ ok: true, status: status });
        }

        if (path.indexOf('/api/admin/reservations/') !== -1 && method === 'PATCH') {
            var reservationId = Number(path.split('/').pop());
            var nextStatus = JSON.parse(options.body || '{}').status;
            reservations.forEach(function (reservation) {
                if (reservation.id === reservationId) reservation.status = nextStatus;
            });
            remember();
            return json({ ok: true, status: nextStatus });
        }

        return realFetch(input, init);
    };
})();
