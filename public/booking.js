'use strict';

/* The booking form. Same idea as the order form: the browser sends what the
 * customer typed, and the server decides whether the slot has room. */

const bookingForm = document.getElementById('booking-form');
const bookingError = document.getElementById('booking-error');
const bookingSubmit = document.getElementById('booking-submit');
const bookingResult = document.getElementById('booking-result');
const timeSelect = bookingForm.elements.time;
const dateInput = bookingForm.elements.date;

prefillContact(bookingForm);

/** Every half hour from 12:00 to 22:30, the same range the server enforces. */
function fillTimeSlots() {
    for (let minutes = 12 * 60; minutes <= 22 * 60 + 30; minutes += 30) {
        const hours = String(Math.floor(minutes / 60)).padStart(2, '0');
        const rest = String(minutes % 60).padStart(2, '0');
        const option = document.createElement('option');
        option.value = `${hours}:${rest}`;
        option.textContent = `${hours}:${rest}`;
        timeSelect.appendChild(option);
    }
    timeSelect.value = '20:00';
}

function todayString() {
    const now = new Date();
    const pad = (number) => String(number).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

fillTimeSlots();
dateInput.min = todayString();

bookingForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(bookingError, null);

    const form = new FormData(bookingForm);
    const name = String(form.get('name') || '').trim();
    const phone = String(form.get('phone') || '').trim();
    const date = String(form.get('date') || '');
    const time = String(form.get('time') || '');
    const partySize = Number(form.get('partySize'));
    const note = String(form.get('note') || '').trim();

    if (name.length < 2) {
        setFormError(bookingError, 'Please write your name.');
        return;
    }
    if (phone.length < 8) {
        setFormError(bookingError, 'Please write a phone number we can call.');
        return;
    }
    if (!date) {
        setFormError(bookingError, 'Please pick a date.');
        return;
    }
    if (!Number.isInteger(partySize) || partySize < 1 || partySize > 20) {
        setFormError(bookingError, 'A table is for 1 to 20 people.');
        return;
    }

    bookingSubmit.disabled = true;
    bookingSubmit.textContent = 'Booking…';

    const result = await api('api/reservations', {
        method: 'POST',
        body: JSON.stringify({ name, phone, date, time, partySize, note })
    });

    bookingSubmit.disabled = false;
    bookingSubmit.textContent = 'Book a table';

    if (!result.ok) {
        setFormError(bookingError, errorMessage(result));
        return;
    }

    const reservation = result.data.reservation;
    bookingForm.reset();
    dateInput.min = todayString();
    timeSelect.value = '20:00';

    showConfirmation(bookingResult, {
        title: `Table booked — ${reservation.reference}`,
        lines: [
            ['When', `${reservation.date} at ${reservation.time}`],
            ['People', String(reservation.partySize)],
            ['Name', reservation.name],
            ['Phone', reservation.phone]
        ],
        note: `Saved to the database as booking #${reservation.id}. Show this code when you arrive.`
    });
    bookingResult.scrollIntoView({ block: 'center', behavior: 'smooth' });
});
