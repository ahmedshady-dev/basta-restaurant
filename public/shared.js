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
