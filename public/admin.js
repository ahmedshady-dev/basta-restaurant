'use strict';

/* The staff view. It only ever reads and updates statuses; the data comes from
 * the same API the public pages use, with the admin key in a header. */

const KEY_STORAGE = 'basta-admin-key';

const keyForm = document.getElementById('key-form');
const keyInput = keyForm.elements.key;
const signOut = document.getElementById('sign-out');
const adminError = document.getElementById('admin-error');
const ordersSection = document.getElementById('orders-section');
const reservationsSection = document.getElementById('reservations-section');
const ordersTable = document.getElementById('orders-table');
const reservationsTable = document.getElementById('reservations-table');

let adminKey = sessionStorage.getItem(KEY_STORAGE) || '';

/* ---- talking to the API ------------------------------------------------ */

async function adminApi(path, options = {}) {
    return api(path, {
        ...options,
        headers: { 'x-admin-key': adminKey, ...(options.headers || {}) }
    });
}

async function loadOrders() {
    const result = await adminApi('api/admin/orders');
    if (!result.ok) {
        setFormError(adminError, errorMessage(result));
        if (result.status === 401) signOutNow();
        return;
    }
    setFormError(adminError, null);
    renderOrders(result.data.orders);
}

async function loadReservations() {
    const result = await adminApi('api/admin/reservations');
    if (!result.ok) {
        setFormError(adminError, errorMessage(result));
        if (result.status === 401) signOutNow();
        return;
    }
    setFormError(adminError, null);
    renderReservations(result.data.reservations);
}

async function loadAll() {
    ordersSection.hidden = false;
    reservationsSection.hidden = false;
    await Promise.all([loadOrders(), loadReservations()]);
}

/* ---- tables ------------------------------------------------------------ */

function cell(text, className) {
    const element = document.createElement('td');
    element.textContent = text;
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
        buildTable(['Order', 'Placed', 'Customer', 'Phone', 'Dishes', 'Total', 'Status'], rows)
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
        buildTable(['Booking', 'When', 'Name', 'Phone', 'People', 'Note', 'Status'], rows)
    );
}

/* ---- the key ----------------------------------------------------------- */

function signOutNow() {
    adminKey = '';
    sessionStorage.removeItem(KEY_STORAGE);
    ordersSection.hidden = true;
    reservationsSection.hidden = true;
}

keyForm.addEventListener('submit', (event) => {
    event.preventDefault();
    adminKey = keyInput.value.trim();
    if (!adminKey) {
        setFormError(adminError, 'Type the admin key first.');
        return;
    }
    sessionStorage.setItem(KEY_STORAGE, adminKey);
    loadAll();
});

signOut.addEventListener('click', () => {
    signOutNow();
    setFormError(adminError, null);
    keyInput.value = '';
});

document.getElementById('refresh-orders').addEventListener('click', loadOrders);
document.getElementById('refresh-reservations').addEventListener('click', loadReservations);

if (adminKey) {
    keyInput.value = adminKey;
    loadAll();
}
