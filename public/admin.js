'use strict';

/* The restaurant side: the order and booking queues, the day's figures, and
 * the people who work here.
 *
 * Two ways in, both checked by the server on every call: a signed-in staff or
 * owner account, or the admin key the server was started with. Staff see the
 * queues; only the owner sees the figures and the people list. */

const KEY_STORAGE = 'basta-admin-key';

const gate = document.getElementById('gate');
const signinForm = document.getElementById('signin-form');
const keyForm = document.getElementById('key-form');
const signOutButton = document.getElementById('sign-out');
const adminError = document.getElementById('admin-error');
const who = document.getElementById('who');
const whoName = document.getElementById('who-name');
const whoRole = document.getElementById('who-role');
const whoMeta = document.getElementById('who-meta');
const demoBox = document.getElementById('demo-box');
const summarySection = document.getElementById('summary-section');
const statGrid = document.getElementById('stat-grid');
const ordersSection = document.getElementById('orders-section');
const reservationsSection = document.getElementById('reservations-section');
const peopleSection = document.getElementById('people-section');
const ordersTable = document.getElementById('orders-table');
const reservationsTable = document.getElementById('reservations-table');
const peopleTable = document.getElementById('people-table');
const staffForm = document.getElementById('staff-form');
const staffError = document.getElementById('staff-error');
const staffOk = document.getElementById('staff-ok');

let adminKey = sessionStorage.getItem(KEY_STORAGE) || '';
let me = null;

/* ---- talking to the API ------------------------------------------------ */

function adminApi(path, options = {}) {
    return api(path, {
        ...options,
        headers: {
            ...(adminKey ? { 'x-admin-key': adminKey } : {}),
            ...(options.headers || {})
        }
    });
}

async function loadSummary() {
    const result = await adminApi('api/admin/summary');
    if (!result.ok) return;
    renderSummary(result.data.summary);
}

async function loadOrders() {
    const result = await adminApi('api/admin/orders');
    if (!result.ok) {
        setFormError(adminError, errorMessage(result));
        if (result.status === 401) close();
        return;
    }
    setFormError(adminError, null);
    renderOrders(result.data.orders);
}

async function loadReservations() {
    const result = await adminApi('api/admin/reservations');
    if (!result.ok) {
        setFormError(adminError, errorMessage(result));
        if (result.status === 401) close();
        return;
    }
    setFormError(adminError, null);
    renderReservations(result.data.reservations);
}

async function loadPeople() {
    const result = await adminApi('api/admin/users');
    if (!result.ok) {
        /* staff get a 403 here: the people list is not theirs */
        peopleSection.hidden = result.status !== 403 ? false : true;
        return;
    }
    renderPeople(result.data.users);
}

async function loadAll() {
    ordersSection.hidden = false;
    reservationsSection.hidden = false;

    await Promise.all([loadOrders(), loadReservations()]);

    if (isOwner()) {
        summarySection.hidden = false;
        peopleSection.hidden = false;
        await Promise.all([loadSummary(), loadPeople()]);
    } else {
        summarySection.hidden = true;
        peopleSection.hidden = true;
    }
}

function isOwner() {
    if (me) return me.role === 'owner';
    return Boolean(adminKey);
}

/* ---- the tables -------------------------------------------------------- */

function cell(value, className) {
    const element = document.createElement('td');
    element.textContent = value;
    if (className) element.className = className;
    return element;
}

function statusCell(options, current, onChange) {
    const wrapper = document.createElement('td');
    const select = document.createElement('select');
    select.className = 'status-select';

    for (const option of options) {
        const element = document.createElement('option');
        element.value = option;
        element.textContent = option;
        if (option === current) element.selected = true;
        select.appendChild(element);
    }

    select.addEventListener('change', () => onChange(select.value));
    wrapper.appendChild(select);
    return wrapper;
}

function buildTable(headings, rows) {
    const table = document.createElement('table');
    table.className = 'table';

    const head = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const heading of headings) {
        const th = document.createElement('th');
        th.textContent = heading;
        headRow.appendChild(th);
    }
    head.appendChild(headRow);
    table.appendChild(head);

    const body = document.createElement('tbody');
    if (rows.length === 0) {
        const row = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = headings.length;
        td.className = 'empty';
        td.textContent = 'Nothing yet.';
        row.appendChild(td);
        body.appendChild(row);
    } else {
        for (const row of rows) body.appendChild(row);
    }
    table.appendChild(body);
    return table;
}

function renderOrders(orders) {
    const rows = orders.map((order) => {
        const row = document.createElement('tr');
        const dishes = order.items.map((item) => `${item.quantity} × ${item.name}`).join(', ');

        row.append(
            cell(order.reference, 'mono'),
            cell(order.createdAt, 'muted'),
            cell(order.customerName),
            cell(order.phone, 'mono'),
            cell(dishes, 'muted'),
            cell(formatEGP(order.totalCents), 'mono'),
            cell(order.accountEmail || (order.userId ? 'account' : 'guest'), 'account-tag'),
            statusCell(['new', 'preparing', 'done', 'cancelled'], order.status, async (status) => {
                const result = await adminApi(`api/admin/orders/${order.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ status })
                });
                if (!result.ok) setFormError(adminError, errorMessage(result));
                else loadOrders();
            })
        );
        return row;
    });

    ordersTable.innerHTML = '';
    ordersTable.appendChild(
        buildTable(['Order', 'Placed', 'Customer', 'Phone', 'Dishes', 'Total', 'Account', 'Status'], rows)
    );
}

function renderReservations(reservations) {
    const rows = reservations.map((booking) => {
        const row = document.createElement('tr');
        row.append(
            cell(booking.reference, 'mono'),
            cell(`${booking.date} ${booking.time}`, 'mono'),
            cell(booking.name),
            cell(booking.phone, 'mono'),
            cell(String(booking.partySize), 'mono'),
            cell(booking.note || '—', 'muted'),
            cell(booking.userId ? 'account' : 'guest', 'account-tag'),
            statusCell(['booked', 'seated', 'cancelled'], booking.status, async (status) => {
                const result = await adminApi(`api/admin/reservations/${booking.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ status })
                });
                if (!result.ok) setFormError(adminError, errorMessage(result));
                else loadReservations();
            })
        );
        return row;
    });

    reservationsTable.innerHTML = '';
    reservationsTable.appendChild(
        buildTable(['Booking', 'When', 'Name', 'Phone', 'People', 'Note', 'Account', 'Status'], rows)
    );
}

function renderSummary(summary) {
    const cards = [
        ['Orders today', String(summary.todayOrders)],
        ['Taken today', formatEGP(summary.todayRevenueCents)],
        ['Orders all time', String(summary.orders)],
        ['Bookings open', String(summary.openBookings)],
        ['Customers', String(summary.customers)]
    ];

    statGrid.innerHTML = '';
    for (const [label, value] of cards) {
        const card = document.createElement('div');
        card.className = 'stat';

        const figure = document.createElement('p');
        figure.className = 'stat-value';
        figure.textContent = value;

        const caption = document.createElement('p');
        caption.className = 'stat-label';
        caption.textContent = label;

        card.append(figure, caption);
        statGrid.appendChild(card);
    }
}

function renderPeople(users) {
    const rows = users.map((user) => {
        const row = document.createElement('tr');

        const action = document.createElement('td');
        if (user.role === 'owner') {
            action.textContent = '—';
            action.className = 'muted';
        } else {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'button small';
            button.textContent = user.active ? 'Switch off' : 'Switch on';
            button.addEventListener('click', async () => {
                const result = await adminApi(`api/admin/users/${user.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ active: !user.active })
                });
                if (!result.ok) setFormError(adminError, errorMessage(result));
                else loadPeople();
            });
            action.appendChild(button);
        }

        row.append(
            cell(user.name),
            cell(user.email, 'mono'),
            cell(user.phone || '—', 'mono'),
            cell(user.role, 'role-tag'),
            cell(String(user.orderCount), 'mono'),
            cell(formatEGP(user.spendCents), 'mono'),
            cell(user.active ? 'active' : 'off', 'account-tag'),
            action
        );
        return row;
    });

    peopleTable.innerHTML = '';
    peopleTable.appendChild(
        buildTable(['Name', 'Email', 'Phone', 'Role', 'Orders', 'Spent', 'Account', ''], rows)
    );
}

/* ---- signing in -------------------------------------------------------- */

function open(user) {
    me = user;
    gate.hidden = true;
    who.hidden = false;

    whoName.textContent = user ? user.name : 'Admin key';
    whoRole.textContent = user ? (user.role === 'owner' ? 'Owner' : 'Staff') : 'Owner (admin key)';
    whoMeta.textContent = user
        ? `${user.email} · ${user.role === 'owner' ? 'everything, including the people list' : 'the order and booking queues'}`
        : 'signed in with the admin key';

    refreshAccountLink();
    loadAll();
}

function close() {
    me = null;
    adminKey = '';
    sessionStorage.removeItem(KEY_STORAGE);
    gate.hidden = false;
    who.hidden = true;
    summarySection.hidden = true;
    ordersSection.hidden = true;
    reservationsSection.hidden = true;
    peopleSection.hidden = true;
    refreshAccountLink();
}

signinForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(adminError, null);

    const form = new FormData(signinForm);
    const result = await api('api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
            email: String(form.get('email') || '').trim(),
            password: String(form.get('password') || '')
        })
    });

    if (!result.ok) {
        setFormError(adminError, errorMessage(result));
        return;
    }

    if (result.data.user.role === 'customer') {
        setFormError(adminError, 'That is a customer account. It can see its own orders on the account page, not the restaurant side.');
        return;
    }

    signinForm.reset();
    open(result.data.user);
});

keyForm.addEventListener('submit', (event) => {
    event.preventDefault();
    adminKey = keyForm.elements.key.value.trim();
    if (!adminKey) {
        setFormError(adminError, 'Type the admin key first.');
        return;
    }
    sessionStorage.setItem(KEY_STORAGE, adminKey);
    keyForm.reset();
    open(null);
});

signOutButton.addEventListener('click', async () => {
    await api('api/auth/logout', { method: 'POST' });
    close();
    setFormError(adminError, null);
});

staffForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(staffError, null);
    staffOk.hidden = true;

    const form = new FormData(staffForm);
    const result = await adminApi('api/admin/staff', {
        method: 'POST',
        body: JSON.stringify({
            name: String(form.get('name') || '').trim(),
            email: String(form.get('email') || '').trim(),
            phone: String(form.get('phone') || '').trim(),
            password: String(form.get('password') || '')
        })
    });

    if (!result.ok) {
        setFormError(staffError, errorMessage(result));
        return;
    }

    staffOk.hidden = false;
    staffOk.textContent = `Staff account made: ${result.data.user.name}, signs in with ${result.data.user.email}. Give them the password you typed.`;
    staffForm.reset();
    loadPeople();
});

document.getElementById('refresh-orders').addEventListener('click', loadOrders);
document.getElementById('refresh-reservations').addEventListener('click', loadReservations);

demoBox.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-demo-email]');
    if (!button) return;
    signinForm.elements.email.value = button.dataset.demoEmail;
    signinForm.elements.password.value = button.dataset.demoPassword;
    signinForm.elements.password.focus();
});

/* ---- on load: is somebody already signed in? --------------------------- */

(async function start() {
    if (window.__BASTA_PREVIEW__) demoBox.hidden = false;

    const user = await currentUser();
    if (user && (user.role === 'owner' || user.role === 'staff')) {
        open(user);
        return;
    }

    if (adminKey) {
        /* A key kept from earlier in the session: prove it before showing
           anything, so a wrong key does not look like an empty restaurant. */
        const check = await adminApi('api/admin/orders');
        if (check.ok) {
            open(null);
        } else {
            close();
        }
        return;
    }

    gate.hidden = false;
})();
