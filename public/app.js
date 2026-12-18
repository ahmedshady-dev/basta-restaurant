'use strict';

/* The menu, the order drawer and the checkout.
 *
 * The menu is never hard-coded here: it is fetched from the API, which reads
 * the database. The cart lives in the browser until the order is placed, and
 * the server prices it again from its own copy of the menu. */

const CART_KEY = 'basta-cart-v1';

const menuList = document.getElementById('menu-list');
const menuStatus = document.getElementById('menu-status');
const cartLines = document.getElementById('cart-lines');
const cartTotal = document.getElementById('cart-total');
const cartPill = document.getElementById('cart-pill');
const cartCount = document.getElementById('cart-count');
const checkoutForm = document.getElementById('checkout-form');
const checkoutError = document.getElementById('checkout-error');
const checkoutSubmit = document.getElementById('checkout-submit');
const orderResult = document.getElementById('order-result');
const drawer = document.getElementById('cart-drawer');
const backdrop = document.getElementById('cart-backdrop');
const closeButton = document.getElementById('cart-close');
const hero = document.querySelector('.hero');

const dishes = new Map();
let cart = readCart();
let lastFocused = null;

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---- cart storage ------------------------------------------------------ */

function readCart() {
    try {
        const stored = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
        if (!Array.isArray(stored)) return [];
        return stored
            .filter((line) => line && Number.isInteger(line.dishId) && Number.isInteger(line.quantity))
            .map((line) => ({ dishId: line.dishId, quantity: Math.min(20, Math.max(1, line.quantity)) }));
    } catch (error) {
        return [];
    }
}

function writeCart() {
    try {
        localStorage.setItem(CART_KEY, JSON.stringify(cart));
    } catch (error) {
        /* private windows can refuse storage; the cart still works this visit */
    }
}

function cartQuantity() {
    return cart.reduce((sum, line) => sum + line.quantity, 0);
}

/* ---- the menu ---------------------------------------------------------- */

async function loadMenu() {
    const result = await api('api/menu');

    if (!result.ok || !result.data || !Array.isArray(result.data.categories)) {
        menuStatus.textContent = 'The menu could not be loaded. Is the server running?';
        return;
    }

    const categories = result.data.categories;
    let dishCount = 0;
    menuList.innerHTML = '';

    for (const category of categories) {
        const section = document.createElement('section');
        section.className = 'category reveal';

        const heading = document.createElement('h3');
        heading.className = 'category-title';
        heading.textContent = category.name;
        section.appendChild(heading);

        const grid = document.createElement('div');
        grid.className = 'dishes';

        for (const dish of category.dishes) {
            dishes.set(dish.id, dish);
            grid.appendChild(dishCard(dish));
            dishCount += 1;
        }

        section.appendChild(grid);
        menuList.appendChild(section);
    }

    menuStatus.textContent = `${dishCount} dishes in ${categories.length} sections, read from the database.`;
    observeReveals();
    renderCart();
}

function dishCard(dish) {
    const card = document.createElement('article');
    card.className = 'dish';

    const figure = document.createElement('figure');
    figure.className = 'dish-photo';

    if (dish.imageUrl) {
        const image = document.createElement('img');
        image.src = dish.imageUrl;
        image.alt = dish.name;
        image.width = 720;
        image.height = 540;
        image.loading = 'lazy';
        image.decoding = 'async';
        figure.appendChild(image);
    } else {
        figure.classList.add('empty');
        figure.setAttribute('aria-hidden', 'true');
        figure.textContent = dish.name.charAt(0);
    }

    const body = document.createElement('div');
    body.className = 'dish-body';

    const head = document.createElement('div');
    head.className = 'dish-head';

    const name = document.createElement('h4');
    name.className = 'dish-name';
    name.textContent = dish.name;

    if (dish.vegetarian) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = 'veg';
        name.appendChild(tag);
    }

    const price = document.createElement('span');
    price.className = 'dish-price';
    price.textContent = formatEGP(dish.priceCents);

    head.append(name, price);

    const text = document.createElement('p');
    text.className = 'dish-text';
    text.textContent = dish.description;

    const add = document.createElement('button');
    add.className = 'add';
    add.type = 'button';
    add.dataset.dishId = String(dish.id);
    add.textContent = 'Add to order';
    add.setAttribute('aria-label', `Add ${dish.name} to your order`);

    body.append(head, text, add);
    card.append(figure, body);
    return card;
}

menuList.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-dish-id]');
    if (!button) return;

    const dishId = Number(button.dataset.dishId);
    if (!dishes.has(dishId)) return;

    const line = cart.find((entry) => entry.dishId === dishId);
    if (line) {
        line.quantity = Math.min(20, line.quantity + 1);
    } else {
        cart.push({ dishId, quantity: 1 });
    }

    writeCart();
    renderCart();
    bumpCount();

    button.textContent = 'Added';
    button.classList.add('added');
    window.setTimeout(() => {
        button.textContent = 'Add to order';
        button.classList.remove('added');
    }, 1200);
});

function bumpCount() {
    cartCount.classList.remove('bump');
    /* force the animation to restart when the same element is bumped again */
    void cartCount.offsetWidth;
    cartCount.classList.add('bump');
}

/* ---- the drawer -------------------------------------------------------- */

function openDrawer() {
    if (cartQuantity() === 0) return;
    lastFocused = document.activeElement;
    backdrop.hidden = false;
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    cartPill.setAttribute('aria-expanded', 'true');
    document.body.style.overflow = 'hidden';
    window.requestAnimationFrame(() => backdrop.classList.add('open'));
    closeButton.focus({ preventScroll: true });
}

function closeDrawer() {
    if (!drawer.classList.contains('open')) return;
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    cartPill.setAttribute('aria-expanded', 'false');
    backdrop.classList.remove('open');
    document.body.style.overflow = '';
    window.setTimeout(() => {
        backdrop.hidden = true;
    }, reducedMotion ? 0 : 280);
    if (lastFocused && typeof lastFocused.focus === 'function') {
        lastFocused.focus({ preventScroll: true });
    }
}

cartPill.addEventListener('click', openDrawer);
closeButton.addEventListener('click', closeDrawer);
backdrop.addEventListener('click', closeDrawer);

document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && drawer.classList.contains('open')) {
        closeDrawer();
    }
});

/* Keep the tab inside the drawer while it is open. */
drawer.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    const focusable = drawer.querySelectorAll('button, input, select, textarea, a[href]');
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
    }
});

/* ---- the cart ---------------------------------------------------------- */

function renderCart() {
    const count = cartQuantity();
    cartCount.textContent = String(count);
    cartPill.hidden = count === 0;

    if (count === 0 && drawer.classList.contains('open')) closeDrawer();

    const lines = cart
        .map((line) => ({ line, dish: dishes.get(line.dishId) }))
        .filter((entry) => entry.dish);

    cartLines.innerHTML = '';
    let total = 0;

    if (lines.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'cart-empty';
        empty.textContent = 'Your order is empty. Add something from the menu.';
        cartLines.appendChild(empty);
        cartTotal.textContent = formatEGP(0);
        return;
    }

    for (const { line, dish } of lines) {
        const lineTotal = dish.priceCents * line.quantity;
        total += lineTotal;

        const row = document.createElement('div');
        row.className = 'cart-line';

        if (dish.imageUrl) {
            const thumb = document.createElement('img');
            thumb.className = 'cart-thumb';
            thumb.src = dish.imageUrl;
            thumb.alt = '';
            thumb.width = 56;
            thumb.height = 56;
            row.appendChild(thumb);
        } else {
            const thumb = document.createElement('span');
            thumb.className = 'cart-thumb empty';
            thumb.setAttribute('aria-hidden', 'true');
            thumb.textContent = dish.name.charAt(0);
            row.appendChild(thumb);
        }

        const body = document.createElement('div');
        body.className = 'cart-line-body';

        const name = document.createElement('span');
        name.className = 'cart-line-name';
        name.textContent = dish.name;

        const unit = document.createElement('span');
        unit.className = 'cart-line-unit';
        unit.textContent = `${formatEGP(dish.priceCents)} each`;

        body.append(name, unit);

        const quantity = document.createElement('div');
        quantity.className = 'qty';
        quantity.dataset.dishId = String(dish.id);
        quantity.innerHTML = `
            <button type="button" data-action="decrease" aria-label="One fewer ${dish.name}">−</button>
            <span aria-live="polite">${line.quantity}</span>
            <button type="button" data-action="increase" aria-label="One more ${dish.name}">+</button>
        `;

        const price = document.createElement('span');
        price.className = 'cart-line-price';
        price.textContent = formatEGP(lineTotal);

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'remove';
        remove.dataset.action = 'remove';
        remove.dataset.dishId = String(dish.id);
        remove.textContent = 'Remove';

        row.append(body, quantity, price, remove);
        cartLines.appendChild(row);
    }

    cartTotal.textContent = formatEGP(total);
}

cartLines.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;

    const dishId = Number(button.dataset.dishId);
    const line = cart.find((entry) => entry.dishId === dishId);
    if (!line) return;

    if (button.dataset.action === 'increase') {
        line.quantity = Math.min(20, line.quantity + 1);
    } else if (button.dataset.action === 'decrease') {
        line.quantity -= 1;
        if (line.quantity < 1) cart = cart.filter((entry) => entry.dishId !== dishId);
    } else if (button.dataset.action === 'remove') {
        cart = cart.filter((entry) => entry.dishId !== dishId);
    }

    writeCart();
    renderCart();
});

/* ---- checkout ---------------------------------------------------------- */

checkoutForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(checkoutError, null);

    if (cart.length === 0) return;

    const form = new FormData(checkoutForm);
    const name = String(form.get('name') || '').trim();
    const phone = String(form.get('phone') || '').trim();
    const note = String(form.get('note') || '').trim();

    if (name.length < 2) {
        setFormError(checkoutError, 'Please write your name.');
        return;
    }
    if (phone.length < 8) {
        setFormError(checkoutError, 'Please write a phone number we can call.');
        return;
    }

    checkoutSubmit.disabled = true;
    checkoutSubmit.textContent = 'Placing…';

    const result = await api('api/orders', {
        method: 'POST',
        body: JSON.stringify({
            customer: { name, phone },
            note,
            items: cart.map((line) => ({ dishId: line.dishId, quantity: line.quantity }))
        })
    });

    checkoutSubmit.disabled = false;
    checkoutSubmit.textContent = 'Place order';

    if (!result.ok) {
        setFormError(checkoutError, errorMessage(result));
        return;
    }

    const order = result.data.order;
    cart = [];
    writeCart();
    renderCart();
    closeDrawer();
    checkoutForm.reset();

    showConfirmation(orderResult, {
        title: `Order ${order.reference} received`,
        lines: [
            ['Total', formatEGP(order.totalCents)],
            ['Dishes', String(order.items.reduce((sum, item) => sum + item.quantity, 0))],
            ['Name', order.customerName],
            ['Phone', order.phone]
        ],
        note: `Saved to the database as order #${order.id}. We will call ${order.phone} to confirm.`
    });
    orderResult.scrollIntoView({ block: 'center', behavior: reducedMotion ? 'auto' : 'smooth' });
});

/* ---- entrance and scroll reveals --------------------------------------- */

function observeReveals() {
    const items = document.querySelectorAll('.reveal:not(.is-visible)');

    if (reducedMotion || !('IntersectionObserver' in window)) {
        items.forEach((item) => item.classList.add('is-visible'));
        return;
    }

    const observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
        }
    }, { rootMargin: '0px 0px -12% 0px', threshold: 0.08 });

    items.forEach((item) => observer.observe(item));
}

if (hero) {
    if (reducedMotion) {
        hero.classList.add('is-ready');
    } else {
        window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => hero.classList.add('is-ready'));
        });
    }
}

observeReveals();
loadMenu();
prefillContact(checkoutForm);
