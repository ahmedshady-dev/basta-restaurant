'use strict';

/* The menu, the cart and the checkout.
 *
 * The menu is never hard-coded here: it is fetched from /api/menu, which reads
 * it from the database. The cart lives in the browser (localStorage) until the
 * customer places the order, and then the server prices it again from its own
 * copy of the menu — the prices in this file are only for showing. */

const CART_KEY = 'basta-cart-v1';

const menuList = document.getElementById('menu-list');
const menuStatus = document.getElementById('menu-status');
const orderSection = document.getElementById('order');
const cartLines = document.getElementById('cart-lines');
const cartTotal = document.getElementById('cart-total');
const cartPill = document.getElementById('cart-pill');
const cartCount = document.getElementById('cart-count');
const checkoutForm = document.getElementById('checkout-form');
const checkoutError = document.getElementById('checkout-error');
const checkoutSubmit = document.getElementById('checkout-submit');
const orderResult = document.getElementById('order-result');

const dishes = new Map();
let cart = readCart();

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
        /* Private windows can refuse storage. The cart still works for this visit. */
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
        section.className = 'category';

        const heading = document.createElement('h3');
        heading.className = 'category-title';
        heading.textContent = category.name;
        section.appendChild(heading);

        for (const dish of category.dishes) {
            dishes.set(dish.id, dish);
            section.appendChild(dishRow(dish));
            dishCount += 1;
        }

        menuList.appendChild(section);
    }

    menuStatus.textContent = `${dishCount} dishes in ${categories.length} sections, read from the database.`;
    renderCart();
}

function dishRow(dish) {
    const row = document.createElement('article');
    row.className = 'dish';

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

    body.append(head, text);

    const add = document.createElement('button');
    add.className = 'add';
    add.type = 'button';
    add.dataset.dishId = String(dish.id);
    add.textContent = 'Add';
    add.setAttribute('aria-label', `Add ${dish.name} to your order`);

    row.append(body, add);
    return row;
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

    button.textContent = 'Added';
    button.classList.add('added');
    window.setTimeout(() => {
        button.textContent = 'Add';
        button.classList.remove('added');
    }, 1100);
});

/* ---- the cart ---------------------------------------------------------- */

function renderCart() {
    const count = cartQuantity();
    cartCount.textContent = String(count);
    cartPill.hidden = count === 0;

    const lines = cart
        .map((line) => ({ line, dish: dishes.get(line.dishId) }))
        .filter((entry) => entry.dish);

    if (lines.length === 0) {
        orderSection.hidden = true;
        cartLines.innerHTML = '';
        cartTotal.textContent = formatEGP(0);
        return;
    }

    orderSection.hidden = false;
    cartLines.innerHTML = '';
    let total = 0;

    for (const { line, dish } of lines) {
        const lineTotal = dish.priceCents * line.quantity;
        total += lineTotal;

        const row = document.createElement('div');
        row.className = 'cart-line';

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
        quantity.innerHTML = `
            <button type="button" data-action="decrease" aria-label="One fewer ${dish.name}">−</button>
            <span aria-live="polite">${line.quantity}</span>
            <button type="button" data-action="increase" aria-label="One more ${dish.name}">+</button>
        `;
        quantity.dataset.dishId = String(dish.id);

        const linePrice = document.createElement('span');
        linePrice.className = 'cart-line-price';
        linePrice.textContent = formatEGP(lineTotal);

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'remove';
        remove.dataset.action = 'remove';
        remove.dataset.dishId = String(dish.id);
        remove.textContent = 'Remove';

        row.append(body, quantity, linePrice, remove);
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
    orderResult.scrollIntoView({ block: 'center', behavior: 'smooth' });
});

loadMenu();
