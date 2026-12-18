'use strict';

/* Small helpers shared by the three pages. */

/** 8500 -> "85.00 EGP". Money is stored in piastres, so it is only ever an
 *  integer until the moment it is printed. */
function formatEGP(cents) {
    return `${(cents / 100).toFixed(2)} EGP`;
}

/** Call the API and always resolve to { ok, status, data } so callers can show
 *  the server's own message instead of guessing what went wrong. */
async function api(path, options = {}) {
    const response = await fetch(path, {
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
        ...options
    });

    let data = null;
    try {
        data = await response.json();
    } catch (error) {
        data = null;
    }

    return { ok: response.ok, status: response.status, data };
}

/** The message to show a customer for a failed call. */
function errorMessage(result) {
    if (result.data && result.data.error && result.data.error.message) {
        return result.data.error.message;
    }
    return 'Something went wrong. Please try again.';
}

/** Show or hide a message under a form. */
function setFormError(element, message) {
    if (!message) {
        element.hidden = true;
        element.textContent = '';
        return;
    }
    element.hidden = false;
    element.textContent = message;
}

/** Replace a section with a confirmation card. */
function showConfirmation(container, { title, lines, note }) {
    container.hidden = false;
    container.innerHTML = '';

    const heading = document.createElement('h3');
    heading.textContent = title;
    container.appendChild(heading);

    const list = document.createElement('dl');
    for (const [label, value] of lines) {
        const term = document.createElement('dt');
        term.textContent = label;
        const detail = document.createElement('dd');
        detail.textContent = value;
        list.append(term, detail);
    }
    container.appendChild(list);

    if (note) {
        const paragraph = document.createElement('p');
        paragraph.className = 'confirmation-note';
        paragraph.textContent = note;
        container.appendChild(paragraph);
    }
}


/* ---- who is signed in ---------------------------------------------------
   One cached answer per page load, so the header, the checkout and the
   booking form all ask once. */

let userPromise = null;

function currentUser() {
    if (!userPromise) {
        userPromise = api('api/auth/me')
            .then((result) => (result.ok && result.data && result.data.user) || null)
            .catch(() => null);
    }
    return userPromise;
}

function forgetCurrentUser() {
    userPromise = null;
}

/** Put the signed-in person's first name in the header, where "Sign in" was. */
async function paintAccountLink() {
    const link = document.getElementById('account-link');
    if (!link) return;

    const user = await currentUser();
    if (!user) {
        link.textContent = 'Sign in';
        link.classList.remove('is-signed-in');
        link.removeAttribute('title');
        return;
    }

    link.textContent = user.name.split(' ')[0];
    link.title = `${user.name} — your account`;
    link.classList.add('is-signed-in');
}

/** Fill the name and phone we already know, without overwriting typing. */
async function prefillContact(form) {
    if (!form) return;
    const user = await currentUser();
    if (!user) return;

    for (const [field, value] of [['name', user.name], ['phone', user.phone]]) {
        const input = form.elements[field];
        if (input && !input.value && value) input.value = value;
    }
}

/** After signing in or out, ask again and repaint the header. */
async function refreshAccountLink() {
    forgetCurrentUser();
    await paintAccountLink();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', paintAccountLink);
} else {
    paintAccountLink();
}
