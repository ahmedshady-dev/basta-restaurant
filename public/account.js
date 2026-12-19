'use strict';

/* The account page: sign in, sign up, and the customer's own orders.
 *
 * It is the same API the rest of the site uses. The page never decides who
 * anybody is; it asks /api/auth/me and draws whatever comes back. */

const signedOut = document.getElementById('signed-out');
const signedIn = document.getElementById('signed-in');
const loginForm = document.getElementById('login-form');
const registerForm = document.getElementById('register-form');
const authError = document.getElementById('auth-error');
const accountName = document.getElementById('account-name');
const accountRole = document.getElementById('account-role');
const accountMeta = document.getElementById('account-meta');
const roleBanner = document.getElementById('role-banner');
const roleBannerText = document.getElementById('role-banner-text');
const myOrders = document.getElementById('my-orders');
const myBookings = document.getElementById('my-bookings');
const passwordForm = document.getElementById('password-form');
const passwordError = document.getElementById('password-error');
const passwordOk = document.getElementById('password-ok');
const signOutButton = document.getElementById('sign-out');
const demoBox = document.getElementById('demo-box');

const ROLE_LABEL = {
    owner: 'Owner',
    staff: 'Staff',
    customer: 'Customer'
};

/* ---- drawing the page -------------------------------------------------- */

function showSignedOut() {
    signedOut.hidden = false;
    signedIn.hidden = true;
}

async function showSignedIn(user) {
    signedOut.hidden = true;
    signedIn.hidden = false;

    accountName.textContent = user.name;
    accountRole.textContent = ROLE_LABEL[user.role] || 'Account';
    accountMeta.textContent = [user.email, user.phone].filter(Boolean).join(' · ') + ' · signed in';

    if (user.role === 'owner' || user.role === 'staff') {
        roleBanner.hidden = false;
        roleBannerText.textContent = user.role === 'owner'
            ? 'You are signed in as the owner. The restaurant side shows every order and booking, the day\'s takings, and the people who work here.'
            : 'You are signed in as staff. The restaurant side shows the orders and bookings waiting to be handled.';
    } else {
        roleBanner.hidden = true;
    }

    await Promise.all([loadOrders(), loadBookings()]);
}

/* ---- the customer's own history ---------------------------------------- */

function table(headings, rows) {
    const wrapper = document.createElement('div');
    wrapper.className = 'table-wrap';

    const element = document.createElement('table');
    element.className = 'table';

    const head = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const heading of headings) {
        const th = document.createElement('th');
        th.textContent = heading;
        headRow.appendChild(th);
    }
    head.appendChild(headRow);
    element.appendChild(head);

    const body = document.createElement('tbody');
    if (rows.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = headings.length;
        cell.className = 'empty';
        cell.textContent = 'Nothing yet.';
        row.appendChild(cell);
        body.appendChild(row);
    } else {
        for (const row of rows) body.appendChild(row);
    }
    element.appendChild(body);
    wrapper.appendChild(element);
    return wrapper;
}

function cell(value, className) {
    const element = document.createElement('td');
    element.textContent = value;
    if (className) element.className = className;
    return element;
}

async function loadOrders() {
    const result = await api('api/account/orders');
    myOrders.innerHTML = '';

    if (!result.ok) {
        myOrders.appendChild(table(['Orders'], []));
        return;
    }

    const rows = result.data.orders.map((order) => {
        const row = document.createElement('tr');
        row.append(
            cell(order.reference, 'mono'),
            cell(order.createdAt, 'muted'),
            cell(order.items.map((item) => `${item.quantity} × ${item.name}`).join(', '), 'muted'),
            cell(formatEGP(order.totalCents), 'mono'),
            cell(order.status, 'status-tag')
        );
        return row;
    });

    myOrders.appendChild(table(['Order', 'When', 'Dishes', 'Total', 'Status'], rows));
}

async function loadBookings() {
    const result = await api('api/account/reservations');
    myBookings.innerHTML = '';

    if (!result.ok) {
        myBookings.appendChild(table(['Bookings'], []));
        return;
    }

    const rows = result.data.reservations.map((booking) => {
        const row = document.createElement('tr');
        row.append(
            cell(booking.reference, 'mono'),
            cell(`${booking.date} ${booking.time}`, 'mono'),
            cell(String(booking.partySize), 'mono'),
            cell(booking.note || '—', 'muted'),
            cell(booking.status, 'status-tag')
        );
        return row;
    });

    myBookings.appendChild(table(['Booking', 'When', 'People', 'Note', 'Status'], rows));
}

/* ---- signing in and out ------------------------------------------------ */

async function start() {
    await paintAccountLink();
    const user = await currentUser();
    if (user) {
        await showSignedIn(user);
    } else {
        showSignedOut();
        if (window.__BASTA_PREVIEW__) demoBox.hidden = false;
    }
}

loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(authError, null);

    const form = new FormData(loginForm);
    const email = String(form.get('email') || '').trim();
    const password = String(form.get('password') || '');

    if (!email) {
        setFormError(authError, 'Type your email address.');
        return;
    }

    const result = await api('api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password })
    });

    if (!result.ok) {
        setFormError(authError, errorMessage(result));
        return;
    }

    loginForm.reset();
    await refreshAccountLink();
    await start();
});

registerForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(authError, null);

    const form = new FormData(registerForm);
    const name = String(form.get('name') || '').trim();
    const email = String(form.get('email') || '').trim();
    const phone = String(form.get('phone') || '').trim();
    const password = String(form.get('password') || '');

    if (name.length < 2) {
        setFormError(authError, 'Please write your name.');
        return;
    }
    if (!email.includes('@')) {
        setFormError(authError, 'Please write an email address you can sign in with.');
        return;
    }
    if (password.length < 8) {
        setFormError(authError, 'Use at least 8 characters for the password.');
        return;
    }

    const result = await api('api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ name, email, phone, password })
    });

    if (!result.ok) {
        setFormError(authError, errorMessage(result));
        return;
    }

    registerForm.reset();
    await refreshAccountLink();
    await start();
});

signOutButton.addEventListener('click', async () => {
    await api('api/auth/logout', { method: 'POST' });
    await refreshAccountLink();
    await start();
});

passwordForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(passwordError, null);
    passwordOk.hidden = true;

    const form = new FormData(passwordForm);
    const result = await api('api/auth/password', {
        method: 'POST',
        body: JSON.stringify({
            currentPassword: String(form.get('currentPassword') || ''),
            password: String(form.get('password') || '')
        })
    });

    if (!result.ok) {
        setFormError(passwordError, errorMessage(result));
        return;
    }

    passwordForm.reset();
    passwordOk.hidden = false;
});

/* The demo buttons only exist in the static preview, where there is no server
   to sign in to. The three account buttons fill the form; "Sign in as owner"
   signs in as the made-up owner in one step and opens the restaurant side. */
demoBox.addEventListener('click', async (event) => {
    const signIn = event.target.closest('button[data-demo-signin-email]');
    if (signIn) {
        setFormError(authError, null);
        const result = await api('api/auth/login', {
            method: 'POST',
            body: JSON.stringify({
                email: signIn.dataset.demoSigninEmail,
                password: signIn.dataset.demoSigninPassword
            })
        });
        if (!result.ok) {
            setFormError(authError, errorMessage(result));
            return;
        }
        window.location.href = 'admin.html';
        return;
    }

    const button = event.target.closest('button[data-demo-email]');
    if (!button) return;
    loginForm.elements.email.value = button.dataset.demoEmail;
    loginForm.elements.password.value = button.dataset.demoPassword;
    loginForm.elements.password.focus();
});

start();
