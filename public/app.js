const $ = (id) => document.getElementById(id);
const authForm = $('auth-form');
const bookingForm = $('booking-form');
let signingUp = false;

async function api(method, path, body) {
  const response = await fetch(`/api${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 204) return null;
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

function showMessage(text, isError = false) {
  $('message').textContent = text;
  $('message').className = isError ? 'error' : '';
  $('message').hidden = !text;
}

// Runs a form or button action once at a time and shows any error.
async function run(button, action) {
  button.disabled = true;
  showMessage('');
  try {
    await action();
  } catch (error) {
    if (error.status === 401) showLogIn();
    showMessage(error.message, true);
  } finally {
    button.disabled = false;
  }
}

const formatDay = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const formatTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const timeRange = (b) => `${formatTime.format(new Date(b.startsAt))} – ${formatTime.format(new Date(b.endsAt))}`;

// textContent is used everywhere, so user input is never treated as HTML.
function fillList(list, items, emptyText, build) {
  const rows = items.map((item) => {
    const row = document.createElement('li');
    build(row, item);
    return row;
  });
  if (rows.length === 0) {
    const row = document.createElement('li');
    row.className = 'empty';
    row.textContent = emptyText;
    rows.push(row);
  }
  list.replaceChildren(...rows);
}

async function loadBusy() {
  const { room, date } = bookingForm.elements;
  if (!room.value || !date.value) return;
  const wanted = `${room.value} ${date.value}`;
  const from = new Date(`${date.value}T00:00`); // midnight in the visitor's time zone
  const to = new Date(from);
  to.setDate(to.getDate() + 1);
  const query = new URLSearchParams({ from: from.toISOString(), to: to.toISOString() });
  const busy = await api('GET', `/rooms/${room.value}/busy?${query}`);
  if (wanted !== `${room.value} ${date.value}`) return; // the choice changed meanwhile
  fillList($('busy'), busy, 'Nothing booked yet', (row, b) => { row.textContent = timeRange(b); });
}

async function loadMine() {
  const mine = await api('GET', '/bookings');
  fillList($('mine'), mine, 'No bookings yet', (row, booking) => {
    const label = document.createElement('span');
    label.textContent = `${booking.roomName}, ${formatDay.format(new Date(booking.startsAt))}, ${timeRange(booking)}`;
    row.append(label);
    if (new Date(booking.startsAt) <= new Date()) return; // already started
    const button = document.createElement('button');
    button.className = 'plain';
    button.textContent = 'Cancel';
    button.addEventListener('click', () => run(button, async () => {
      await api('DELETE', `/bookings/${booking.id}`);
      await Promise.all([loadMine(), loadBusy()]);
      showMessage('Booking cancelled.');
    }));
    row.append(button);
  });
}

function showLogIn() {
  $('account').hidden = true;
  $('booking-area').hidden = true;
  authForm.hidden = false;
}

async function showBooking(user) {
  authForm.hidden = true;
  authForm.reset();
  $('user-name').textContent = user.name;
  $('account').hidden = false;
  $('booking-area').hidden = false;

  const rooms = await api('GET', '/rooms');
  bookingForm.elements.room.replaceChildren(
    ...rooms.map((room) => new Option(`${room.name} (${room.capacity} people)`, room.id)),
  );
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const pad = (n) => String(n).padStart(2, '0');
  bookingForm.elements.date.value =
    `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`;
  await Promise.all([loadMine(), loadBusy()]);
}

$('auth-switch').addEventListener('click', () => {
  signingUp = !signingUp;
  const label = signingUp ? 'Create an account' : 'Log in';
  $('auth-title').textContent = label;
  $('auth-submit').textContent = label;
  $('auth-switch').textContent = signingUp ? 'I already have an account' : 'Create an account';
  $('name-field').hidden = !signingUp;
  authForm.elements.name.required = signingUp;
  authForm.elements.password.autocomplete = signingUp ? 'new-password' : 'current-password';
  showMessage('');
});

authForm.addEventListener('submit', (event) => {
  event.preventDefault();
  run($('auth-submit'), async () => {
    const { name, email, password } = Object.fromEntries(new FormData(authForm));
    const user = signingUp
      ? await api('POST', '/signup', { name, email, password })
      : await api('POST', '/login', { email, password });
    await showBooking(user);
  });
});

bookingForm.addEventListener('submit', (event) => {
  event.preventDefault();
  run(event.submitter, async () => {
    const { room, date, time, minutes } = bookingForm.elements;
    const startsAt = new Date(`${date.value}T${time.value}`);
    const endsAt = new Date(startsAt.getTime() + Number(minutes.value) * 60000);
    try {
      await api('POST', '/bookings', {
        roomId: Number(room.value),
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
      });
      showMessage('Room booked.');
    } finally {
      await Promise.all([loadMine(), loadBusy()]);
    }
  });
});

const reloadBusy = () => loadBusy().catch((error) => showMessage(error.message, true));
bookingForm.elements.room.addEventListener('change', reloadBusy);
bookingForm.elements.date.addEventListener('change', reloadBusy);

$('logout').addEventListener('click', () => run($('logout'), async () => {
  await api('POST', '/logout');
  showLogIn();
}));

// On page load: are we already logged in?
api('GET', '/me').then(showBooking).catch((error) => {
  showLogIn();
  if (error.status !== 401) showMessage(error.message, true);
});
