/* =====================================================
   APP: routing, auth, public site, role dashboards,
   CRUD screens, search, check-in/out, bills, reports.
   ===================================================== */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => 'PKR ' + Number(n || 0).toLocaleString();
const pill = (text, color) => `<span class="pill ${color}">${esc(text)}</span>`;

/* ---------- Toast (aria-live region) ---------- */
function toast(msg, isError = false) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.toggle('error', isError);
    el.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add('hidden'), 3200);
}

/* ---------- Session ---------- */
const Session = {
    get() { return JSON.parse(sessionStorage.getItem('staycare_user') || 'null'); },
    set(u) { sessionStorage.setItem('staycare_user', JSON.stringify(u)); },
    clear() { sessionStorage.removeItem('staycare_user'); }
};

/* ---------- Public routing (hash based) ---------- */
const Router = {
    publicPages: ['home', 'features', 'services', 'about', 'contact', 'login', 'signup', 'subscription'],
    go(route) {
        const page = this.publicPages.includes(route) ? route : 'home';
        $$('.page-section').forEach(s => s.classList.add('hidden'));
        const target = $('#page-' + page) || $('#page-home');
        target.classList.remove('hidden');
        $$('.nav-links a[data-route]').forEach(a => a.classList.toggle('active', a.dataset.route === page));
        if (page === 'login' || page === 'signup') Auth.setMode(page);
        $('#nav-links').classList.remove('open');
        window.scrollTo(0, 0);
    }
};

/* Hooks used by api.js when the server says 401 or subscription_required */
window.__showLoginPage = () => {
    $('#app-shell').classList.add('hidden');
    $('#public-view').classList.remove('hidden');
    $('#public-nav').classList.remove('hidden');
    $('#site-footer').classList.remove('hidden');
    Router.go('login');
};
window.__showSubscriptionPage = () => {
    $('#app-shell').classList.add('hidden');
    $('#public-view').classList.remove('hidden');
    $('#public-nav').classList.remove('hidden');
    $('#site-footer').classList.remove('hidden');
    Router.go('subscription');
};

/* ---------- Auth ---------- */
const Auth = {
    mode: 'login',
    setMode(mode) {
        this.mode = mode;
        const isSignup = mode === 'signup';
        $('#auth-title').textContent = isSignup ? 'Create Your Hotel Account' : 'Login';
        $('#auth-subtitle').textContent = isSignup ? 'Start your PKR 6,000/month plan' : 'Sign in to your hotel account';
        $('#auth-submit').textContent = isSignup ? 'Sign Up & Continue' : 'Login';
        $('#field-hotel').classList.toggle('hidden', !isSignup);
        $('#field-role').classList.toggle('hidden', isSignup);
        $('#auth-switch').innerHTML = isSignup
            ? 'Already have an account? <a data-route="login">Login</a>'
            : 'New hotel? <a data-route="signup">Create an account</a>';
        $('#auth-password').value = '';
    },
    async submit(e) {
        e.preventDefault();
        const btn = $('#auth-submit');
        const email = $('#auth-email').value.trim();
        const password = $('#auth-password').value;
        if (!email || password.length < 6) { toast('Enter a valid email and a password of 6+ characters.', true); return; }
        Busy.start(btn);
        try {
            if (this.mode === 'signup') {
                const hotel = $('#auth-hotel').value.trim();
                if (!hotel) { toast('Please enter your hotel name.', true); return; }
                const res = await API.request('POST', '/auth/signup/', { hotel, email, password, pay_method: 'card' });
                toast(res.message);
                Router.go('subscription');
                return;
            }
            const role = $('#auth-role').value;
            const res = await API.request('POST', '/auth/login/', { email, password, role });
            Session.set(res.user);
            toast('Welcome, ' + res.user.name + '!');
            App.start();
        } catch (err) {
            if (err.code === 'subscription_required') { Router.go('subscription'); return; }
            toast(err.message, true);
        } finally {
            Busy.stop(btn);
        }
    },
    async logout() {
        try { await API.request('POST', '/auth/logout/'); } catch (_) { /* ignore: we still clear locally */ }
        Session.clear();
        window.__showLoginPage();
        location.hash = '#home';
        Router.go('home');
    }
};

/* ---------- Busy state for buttons (disabled + spinner) ---------- */
const Busy = {
    start(btn) {
        if (!btn) return;
        btn.dataset.label = btn.textContent;
        btn.disabled = true;
        btn.setAttribute('aria-busy', 'true');
        btn.innerHTML = '<span class="spinner" aria-hidden="true"></span> Please wait...';
    },
    stop(btn) {
        if (!btn) return;
        btn.disabled = false;
        btn.removeAttribute('aria-busy');
        if (btn.dataset.label) btn.textContent = btn.dataset.label;
    }
};

/* ---------- Modal (generic CRUD form) with focus trap, Esc and focus return ---------- */
const Modal = {
    current: null,
    lastFocus: null,
    open({ title, fields, values = {}, onSave }) {
        this.current = onSave;
        this.lastFocus = document.activeElement;
        $('#modal-title').textContent = title;
        $('#modal-fields').innerHTML = fields.map(f => {
            const v = values[f.name] ?? '';
            if (f.type === 'select') {
                return `<div class="form-group"><label class="form-label" for="f-${f.name}">${f.label}</label>
                <select id="f-${f.name}" name="${f.name}" class="form-control">
                ${f.options.map(o => `<option value="${esc(o.value)}" ${String(o.value) === String(v) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
                </select></div>`;
            }
            return `<div class="form-group"><label class="form-label" for="f-${f.name}">${f.label}</label>
            <input id="f-${f.name}" name="${f.name}" type="${f.type || 'text'}" class="form-control" value="${esc(v)}" ${f.required ? 'required' : ''} placeholder="${esc(f.placeholder || '')}"></div>`;
        }).join('');
        $('#modal').classList.remove('hidden');
        setTimeout(() => $('#modal-fields input, #modal-fields select')?.focus(), 50);
    },
    close() {
        $('#modal').classList.add('hidden');
        this.current = null;
        if (this.lastFocus && this.lastFocus.focus) this.lastFocus.focus();
    },
    trapKeys(e) {
        if ($('#modal').classList.contains('hidden')) return;
        if (e.key === 'Escape') { e.preventDefault(); this.close(); return; }
        if (e.key !== 'Tab') return;
        const focusable = $$('#modal button, #modal input, #modal select, #modal textarea')
            .filter(el => !el.disabled && el.offsetParent !== null);
        if (!focusable.length) return;
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    },
    async submit(e) {
        e.preventDefault();
        const saveBtn = $('#modal-save');
        const data = {};
        $$('#modal-fields [name]').forEach(el => data[el.name] = el.value.trim());
        const required = $$('#modal-fields [required]');
        if (required.some(el => !el.value.trim())) { toast('Please fill in all required fields.', true); return; }
        Busy.start(saveBtn);
        try {
            await this.current(data);
            this.close();
        } catch (err) {
            toast(err.message, true);
        } finally {
            Busy.stop(saveBtn);
        }
    }
};

/* ---------- Role menus ---------- */
const MENUS = {
    receptionist: [
        ['dashboard', 'Dashboard'], ['rooms', 'Rooms'], ['guests', 'Guests'], ['bookings', 'Bookings & Check-in'],
        ['services', 'Room Service'], ['payments', 'Bills & Payments'], ['reports', 'Reports']
    ],
    housekeeping: [['dashboard', 'Dashboard'], ['rooms', 'My Rooms (Cleaning)'], ['services', 'Service Requests']],
    guest: [['dashboard', 'My Stay'], ['book', 'Book a Room'], ['mybookings', 'My Bookings & Bills']],
    super_admin: [['dashboard', 'Dashboard'], ['tenants', 'Tenants'], ['payments', 'Subscriptions & Payments']]
};

/* ---------- Row actions (check-in, check-out, mark clean/done) ----------
   Each action receives the row object directly from the list, so it never
   depends on a previous render's data. */
const RowActions = {
    async run(action, item, reload) {
        try {
            if (action === 'checkin' || action === 'checkout') {
                const status = action === 'checkin' ? 'CHECKED_IN' : 'CHECKED_OUT';
                await API.request('PUT', '/bookings/' + item.id + '/', { status });
                toast(action === 'checkin' ? 'Guest checked in.' : 'Guest checked out. Bill is ready to print.');
            } else if (action === 'bill') {
                App.printBill(item.id);
                return;
            } else if (action === 'done') {
                await API.request('PUT', '/services/' + item.id + '/', { status: 'DONE' });
                toast('Service completed.');
            } else if (action === 'clean') {
                const cleaning = item.cleaning === 'Clean' ? 'Dirty' : 'Clean';
                await API.request('PUT', '/rooms/' + item.id + '/', { cleaning });
                toast('Room marked ' + cleaning + '.');
            }
            reload();
        } catch (err) { toast(err.message, true); }
    }
};

/* ---------- App (logged-in area) ---------- */
const App = {
    current: 'dashboard',
    start() {
        const user = Session.get();
        if (!user) return;
        $('#public-view').classList.add('hidden');
        $('#public-nav').classList.add('hidden');
        $('#site-footer').classList.add('hidden');
        $('#app-shell').classList.remove('hidden');
        $('#side-user').textContent = user.name + ' (' + user.role.replace('_', ' ') + ')';
        this.buildMenu(user.role);
        this.show('dashboard');
    },
    buildMenu(role) {
        $('#side-menu').innerHTML = (MENUS[role] || []).map(([key, label]) =>
            `<button data-screen="${key}">${label}</button>`).join('');
    },
    show(screen) {
        this.current = screen;
        $$('#side-menu button').forEach(b => b.classList.toggle('active', b.dataset.screen === screen));
        const user = Session.get();
        const renderers = {
            dashboard: () => this.dashboard(user),
            rooms: () => Screens.rooms(user),
            guests: () => Screens.guests(),
            bookings: () => Screens.bookings(),
            services: () => Screens.services(user),
            payments: () => user.role === 'super_admin' ? Screens.subscriptions() : Screens.payments(),
            reports: () => Screens.reports(),
            book: () => Screens.guestBook(user),
            mybookings: () => Screens.myBookings(user),
            tenants: () => Screens.tenants()
        };
        (renderers[screen] || renderers.dashboard)();
    },
    async dashboard(user) {
        if (user.role === 'super_admin') return Screens.adminDashboard();
        const main = $('#app-main');
        main.innerHTML = `<div class="app-header"><h1>Dashboard</h1></div><div id="dash-body" class="empty">Loading...</div>`;
        try {
            const d = await API.request('GET', '/dashboard/');
            $('#dash-body').outerHTML = `
            <div class="stats">
                <div class="stat"><div class="stat-label">Rooms</div><div class="stat-value">${d.rooms}</div></div>
                <div class="stat"><div class="stat-label">Guests</div><div class="stat-value">${d.guests}</div></div>
                <div class="stat"><div class="stat-label">Bookings</div><div class="stat-value">${d.bookings}</div></div>
                <div class="stat"><div class="stat-label">Checked In Now</div><div class="stat-value">${d.checked_in}</div></div>
                <div class="stat"><div class="stat-label">Arrivals Today</div><div class="stat-value">${d.arrivals_today}</div></div>
                <div class="stat"><div class="stat-label">Revenue (Paid)</div><div class="stat-value money">${money(d.revenue)}</div></div>
                <div class="stat"><div class="stat-label">Pending Services</div><div class="stat-value">${d.pending_services}</div></div>
                <div class="stat"><div class="stat-label">Dirty Rooms</div><div class="stat-value">${d.dirty_rooms}</div></div>
            </div>
            <div class="panel"><h2>Welcome, ${esc(user.name)}</h2>
            <p class="muted">Use the menu on the left to manage rooms, bookings, services and bills. Every change is saved instantly without reloading the page.</p></div>`;
        } catch (err) { toast(err.message, true); }
    },
    printBill(bookingId) {
        // Opens the print-only bill for one booking, fetched from the server
        API.request('GET', '/bookings/' + bookingId + '/bill/').then(res => {
            const b = res.bill;
            const area = $('#print-area');
            area.innerHTML = `
                <h2>${esc(res.hotel)} – Bill</h2>
                <p>Guest: <strong>${esc(b.guest)}</strong> · Room ${esc(b.room)}</p>
                <p>${esc(b.check_in)} to ${esc(b.check_out)} (${b.nights} night${b.nights === 1 ? '' : 's'})</p>
                <table><tbody>
                <tr><th>Room charge (${b.nights} × ${money(b.rate)})</th><td>${money(b.room_total)}</td></tr>
                <tr><th>Services</th><td>${money(b.service_total)}</td></tr>
                <tr><th>Total</th><td>${money(b.total)}</td></tr>
                <tr><th>Paid</th><td>${money(b.paid)}</td></tr>
                <tr><th>Balance due</th><td><strong>${money(b.balance)}</strong></td></tr>
                </tbody></table>`;
            area.classList.add('print-visible');
            window.print();
            area.classList.remove('print-visible');
        }).catch(err => toast(err.message, true));
    }
};

/* ---------- Screens (CRUD pages) ---------- */
const Screens = {
    _items: [],
    _reload: null,

    /** Shared list renderer: toolbar with search + Add, table with edit/delete/actions */
    list({ title, columns, path, addLabel, fields, rowKey = 'id', extraActions = null, addable = true }) {
        const main = $('#app-main');
        main.innerHTML = `
            <div class="app-header"><h1>${title}</h1></div>
            <div class="toolbar no-print">
                <input id="search" class="form-control" placeholder="Search..." aria-label="Search">
                ${addable ? `<button class="btn btn-primary" id="add-btn">+ ${addLabel}</button>` : ''}
            </div>
            <div class="table-wrap"><table><thead><tr>${columns.map(c => `<th>${c.label}</th>`).join('')}<th class="no-print">Actions</th></tr></thead>
            <tbody id="rows"><tr><td colspan="${columns.length + 1}" class="empty">Loading...</td></tr></tbody></table></div>`;

        const load = async (q = '') => {
            try {
                const res = await API.request('GET', path + (q ? '?q=' + encodeURIComponent(q) : ''));
                const items = res[Object.keys(res)[0]] || [];
                this._items = items;
                $('#rows').innerHTML = items.length ? items.map(item => `<tr>
                    ${columns.map(c => `<td>${c.cell ? c.cell(item) : esc(item[c.key])}</td>`).join('')}
                    <td class="no-print"><div class="actions">
                        ${extraActions ? extraActions(item) : ''}
                        ${fields ? `<button class="btn btn-outline btn-small" data-edit="${item[rowKey]}">Edit</button>` : ''}
                        <button class="btn btn-danger btn-small" data-del="${item[rowKey]}">Delete</button>
                    </div></td></tr>`).join('')
                    : `<tr><td colspan="${columns.length + 1}" class="empty">No records found.</td></tr>`;
            } catch (err) { toast(err.message, true); }
        };
        this._reload = () => load($('#search') ? $('#search').value : '');

        let timer;
        $('#search').addEventListener('input', e => { clearTimeout(timer); timer = setTimeout(() => load(e.target.value), 250); });
        if (addable && $('#add-btn')) $('#add-btn').onclick = () => {
            Modal.open({ title: 'Add ' + addLabel, fields, onSave: async data => {
                const res = await API.request('POST', path, data);
                toast(res.message);
                this._reload();
            }});
        };

        // One delegated handler per list
        main.onclick = async e => {
            const t = e.target;
            if (t.dataset.edit && fields) {
                const item = this._items.find(i => String(i[rowKey]) === t.dataset.edit);
                if (!item) return;
                Modal.open({ title: 'Edit ' + addLabel, fields, values: item, onSave: async data => {
                    const res = await API.request('PUT', path + item[rowKey] + '/', data);
                    toast(res.message);
                    this._reload();
                }});
            } else if (t.dataset.del) {
                if (!confirm('Delete this record? This cannot be undone.')) return;
                try {
                    const res = await API.request('DELETE', path + t.dataset.del + '/');
                    toast(res.message);
                    this._reload();
                } catch (err) { toast(err.message, true); }
            } else if (t.dataset.action) {
                const item = this._items.find(i => String(i[rowKey]) === t.dataset.id);
                if (item) RowActions.run(t.dataset.action, item, () => this._reload());
            }
        };
        load();
    },

    rooms(user) {
        const isHK = user.role === 'housekeeping';
        this.list({
            title: isHK ? 'Room Cleaning Status' : 'Rooms', path: '/rooms/', addLabel: 'Room',
            addable: !isHK,
            columns: [
                { label: 'Room', key: 'number' }, { label: 'Bed', key: 'bed_type' },
                { label: 'Capacity', key: 'capacity' }, { label: 'Price / Night', cell: r => money(r.price) },
                { label: 'Cleaning', cell: r => pill(r.cleaning, r.cleaning === 'Clean' ? 'green' : 'red') }
            ],
            fields: isHK ? null : [
                { name: 'number', label: 'Room Number', required: true, placeholder: 'e.g. 101' },
                { name: 'bed_type', label: 'Bed Type', type: 'select', options: [{ value: 'Single', label: 'Single' }, { value: 'Double Beds', label: 'Double Beds' }, { value: 'King Bed', label: 'King Bed' }] },
                { name: 'capacity', label: 'Max Guests', type: 'number', required: true },
                { name: 'price', label: 'Price Per Night (PKR)', type: 'number', required: true },
                { name: 'cleaning', label: 'Cleaning Status', type: 'select', options: [{ value: 'Clean', label: 'Clean' }, { value: 'Dirty', label: 'Dirty' }] }
            ],
            extraActions: r => isHK ? `<button class="btn btn-outline btn-small" data-action="clean" data-id="${r.id}">Mark ${r.cleaning === 'Clean' ? 'Dirty' : 'Clean'}</button>` : ''
        });
    },

    guests() {
        this.list({
            title: 'Guests', path: '/guests/', addLabel: 'Guest',
            columns: [{ label: 'Name', key: 'name' }, { label: 'Phone', key: 'phone' }, { label: 'Email', key: 'email' }],
            fields: [
                { name: 'name', label: 'Full Name', required: true },
                { name: 'phone', label: 'Phone', placeholder: '0300-0000000' },
                { name: 'email', label: 'Email', type: 'email' }
            ]
        });
    },

    async bookings() {
        const rooms = (await API.request('GET', '/rooms/')).rooms;
        const guests = (await API.request('GET', '/guests/')).guests;
        const roomName = id => (rooms.find(r => r.id == id) || {}).number || '—';
        const guestName = id => (guests.find(g => g.id == id) || {}).name || '—';
        const statusColor = s => ({ CONFIRMED: 'blue', CHECKED_IN: 'green', CHECKED_OUT: 'gray', CANCELLED: 'red' }[s] || 'gray');
        this.list({
            title: 'Bookings & Check-in / Check-out', path: '/bookings/', addLabel: 'Booking',
            columns: [
                { label: 'Guest', cell: b => esc(guestName(b.guest_id)) },
                { label: 'Room', cell: b => esc(roomName(b.room_id)) },
                { label: 'Check-In', key: 'check_in' }, { label: 'Check-Out', key: 'check_out' },
                { label: 'Status', cell: b => pill(b.status.replace('_', ' '), statusColor(b.status)) }
            ],
            fields: [
                { name: 'guest_id', label: 'Guest', type: 'select', required: true, options: guests.map(g => ({ value: g.id, label: g.name })) },
                { name: 'room_id', label: 'Room', type: 'select', required: true, options: rooms.map(r => ({ value: r.id, label: 'Room ' + r.number + ' (' + r.bed_type + ')' })) },
                { name: 'check_in', label: 'Check-In Date', type: 'date', required: true },
                { name: 'check_out', label: 'Check-Out Date', type: 'date', required: true }
            ],
            extraActions: b => {
                if (b.status === 'CONFIRMED') return `<button class="btn btn-outline btn-small" data-action="checkin" data-id="${b.id}">Check-In</button>`;
                if (b.status === 'CHECKED_IN') return `<button class="btn btn-outline btn-small" data-action="checkout" data-id="${b.id}">Check-Out</button>
                    <button class="btn btn-outline btn-small" data-action="bill" data-id="${b.id}">Bill</button>`;
                return `<button class="btn btn-outline btn-small" data-action="bill" data-id="${b.id}">Bill</button>`;
            }
        });
    },

    async services(user) {
        const isHK = user.role === 'housekeeping';
        const rooms = (await API.request('GET', '/rooms/')).rooms;
        const roomNo = id => (rooms.find(r => r.id == id) || {}).number || id;
        this.list({
            title: isHK ? 'Service Requests' : 'Room Service', path: '/services/', addLabel: 'Service Request',
            addable: !isHK,
            columns: [
                { label: 'Room', cell: s => esc(roomNo(s.room_id)) },
                { label: 'Service', key: 'type' }, { label: 'Notes', key: 'notes' },
                { label: 'Status', cell: s => pill(s.status, s.status === 'DONE' ? 'green' : 'yellow') }
            ],
            fields: [
                { name: 'room_id', label: 'Room', type: 'select', required: true, options: rooms.map(r => ({ value: r.id, label: 'Room ' + r.number })) },
                { name: 'type', label: 'Service Type', required: true, placeholder: 'e.g. Extra Towels' },
                { name: 'notes', label: 'Instructions' },
                { name: 'status', label: 'Status', type: 'select', options: [{ value: 'PENDING', label: 'Pending' }, { value: 'DONE', label: 'Done' }] }
            ],
            extraActions: s => s.status === 'PENDING' ? `<button class="btn btn-outline btn-small" data-action="done" data-id="${s.id}">Mark Done</button>` : ''
        });
    },

    payments() {
        this.list({
            title: 'Bills & Payments', path: '/payments/', addLabel: 'Payment',
            columns: [
                { label: 'Booking', cell: p => '#' + p.booking_id }, { label: 'Amount', cell: p => money(p.amount) },
                { label: 'Method', key: 'method' }, { label: 'Date', key: 'date' },
                { label: 'Status', cell: p => pill(p.status, p.status === 'PAID' ? 'green' : 'yellow') }
            ],
            fields: [
                { name: 'booking_id', label: 'Booking ID', type: 'number', required: true },
                { name: 'amount', label: 'Amount (PKR)', type: 'number', required: true },
                { name: 'method', label: 'Method', type: 'select', options: [
                    { value: 'Cash', label: 'Cash' }, { value: 'Card', label: 'Card' }, { value: 'JazzCash', label: 'JazzCash' },
                    { value: 'EasyPaisa', label: 'EasyPaisa' }, { value: 'Bank Transfer', label: 'Bank Transfer' }] },
                { name: 'status', label: 'Status', type: 'select', options: [{ value: 'PAID', label: 'Paid' }, { value: 'PENDING', label: 'Pending' }] },
                { name: 'date', label: 'Date', type: 'date', required: true }
            ]
        });
    },

    reports() {
        const main = $('#app-main');
        main.innerHTML = `<div class="app-header"><h1>Reports</h1>
            <button class="btn btn-primary no-print" id="print-btn">🖨️ Print Report</button></div>
            <div class="panel" id="report-panel"><h2>Hotel Summary Report</h2><div id="report-body" class="empty">Loading...</div></div>`;
        $('#print-btn').onclick = () => window.print();
        Promise.all([API.request('GET', '/dashboard/'), API.request('GET', '/payments/'), API.request('GET', '/bookings/')])
            .then(([d, pay, bk]) => {
                $('#report-body').outerHTML = `
                <table><tbody>
                <tr><th>Total rooms</th><td>${d.rooms}</td></tr>
                <tr><th>Total guests</th><td>${d.guests}</td></tr>
                <tr><th>Total bookings</th><td>${bk.bookings.length}</td></tr>
                <tr><th>Revenue (paid)</th><td>${money(d.revenue)}</td></tr>
                <tr><th>Payments recorded</th><td>${pay.payments.length}</td></tr>
                </tbody></table>
                <p class="muted" style="margin-top:1rem">Generated ${new Date().toLocaleString()}</p>`;
            }).catch(err => toast(err.message, true));
    },

    async guestBook(user) {
        const main = $('#app-main');
        main.innerHTML = `<div class="app-header"><h1>Book a Room Online</h1></div>
            <div class="card narrow"><form id="book-form" novalidate>
            <div class="form-group"><label class="form-label" for="gb-room">Room</label><select id="gb-room" class="form-control"><option value="">Loading rooms...</option></select></div>
            <div class="form-group"><label class="form-label" for="gb-in">Check-In</label><input type="date" id="gb-in" class="form-control" required></div>
            <div class="form-group"><label class="form-label" for="gb-out">Check-Out</label><input type="date" id="gb-out" class="form-control" required></div>
            <button class="btn btn-primary btn-block" id="gb-submit">Book Now</button></form></div>`;
        API.request('GET', '/rooms/').then(res => {
            $('#gb-room').innerHTML = '<option value="">Select a room</option>' + res.rooms.map(r => `<option value="${r.id}">Room ${esc(r.number)} – ${esc(r.bed_type)} – ${money(r.price)}/night</option>`).join('');
        }).catch(err => toast(err.message, true));
        $('#book-form').onsubmit = async e => {
            e.preventDefault();
            const btn = $('#gb-submit');
            const room_id = $('#gb-room').value, check_in = $('#gb-in').value, check_out = $('#gb-out').value;
            if (!room_id || !check_in || !check_out) return toast('Please fill in all fields.', true);
            if (check_out <= check_in) return toast('Check-out must be after check-in.', true);
            Busy.start(btn);
            try {
                // guest_id is NOT sent: the server resolves the guest from the logged-in user
                const res = await API.request('POST', '/bookings/', { room_id: Number(room_id), check_in, check_out });
                toast(res.message || 'Booked!');
                this.myBookings(user);
            } catch (err) { toast(err.message, true); }
            finally { Busy.stop(btn); }
        };
    },

    myBookings(user) {
        const main = $('#app-main');
        main.innerHTML = `<div class="app-header"><h1>My Bookings & Bills</h1></div><div class="table-wrap"><table>
            <thead><tr><th>Room</th><th>Check-In</th><th>Check-Out</th><th>Status</th><th>Bill</th></tr></thead>
            <tbody id="my-rows"><tr><td colspan="5" class="empty">Loading...</td></tr></tbody></table></div>`;
        Promise.all([API.request('GET', '/bookings/'), API.request('GET', '/rooms/')]).then(([res, rooms]) => {
            // The server already limits a guest to their own bookings, so every row is shown here
            const list = res.bookings;
            $('#my-rows').innerHTML = list.length ? list.map(b => {
                const room = rooms.rooms.find(r => r.id == b.room_id) || {};
                return `<tr><td>Room ${esc(room.number || '')}</td><td>${esc(b.check_in)}</td><td>${esc(b.check_out)}</td>
                <td>${pill(b.status.replace('_', ' '), 'blue')}</td>
                <td><button class="btn btn-outline btn-small" data-print="${b.id}">Print Bill</button></td></tr>`;
            }).join('') : '<tr><td colspan="5" class="empty">No bookings yet.</td></tr>';
            $('#my-rows').onclick = e => {
                if (e.target.dataset.print) App.printBill(e.target.dataset.print);
            };
        }).catch(err => toast(err.message, true));
    },

    adminDashboard() {
        const main = $('#app-main');
        main.innerHTML = `<div class="app-header"><h1>Super Admin Dashboard</h1></div><div id="ad-body" class="empty">Loading...</div>`;
        Promise.all([API.request('GET', '/admin/tenants/'), API.request('GET', '/admin/subscriptions/')]).then(([t, s]) => {
            const active = t.tenants.filter(x => x.status === 'ACTIVE').length;
            const revenue = s.subscriptions.filter(x => x.status === 'PAID').reduce((sum, x) => sum + x.amount, 0);
            const pending = s.subscriptions.filter(x => x.status === 'PENDING').length;
            $('#ad-body').outerHTML = `<div class="stats">
                <div class="stat"><div class="stat-label">Tenants</div><div class="stat-value">${t.tenants.length}</div></div>
                <div class="stat"><div class="stat-label">Active</div><div class="stat-value">${active}</div></div>
                <div class="stat"><div class="stat-label">Monthly Revenue</div><div class="stat-value money">${money(revenue)}</div></div>
                <div class="stat"><div class="stat-label">Pending Bank Approvals</div><div class="stat-value">${pending}</div></div></div>`;
        }).catch(err => toast(err.message, true));
    },

    tenants() {
        const main = $('#app-main');
        main.innerHTML = `<div class="app-header"><h1>Tenants</h1></div>
            <div class="table-wrap"><table><thead><tr><th>Hotel</th><th>Email</th><th>Plan</th><th>Expires</th><th>Status</th><th>Action</th></tr></thead>
            <tbody id="t-rows"></tbody></table></div>`;
        API.request('GET', '/admin/tenants/').then(res => {
            $('#t-rows').innerHTML = res.tenants.map(t => `<tr>
                <td>${esc(t.name)}</td><td>${esc(t.email)}</td><td>${esc(t.plan)}</td><td>${esc(t.expires || '—')}</td>
                <td>${pill(t.status, t.status === 'ACTIVE' ? 'green' : 'red')}</td>
                <td><button class="btn btn-outline btn-small" data-toggle="${t.id}">${t.status === 'ACTIVE' ? 'Suspend' : 'Activate'}</button></td></tr>`).join('');
            $('#t-rows').onclick = async e => {
                const id = e.target.dataset.toggle;
                if (!id) return;
                try { const r = await API.request('POST', '/admin/tenants/toggle/', { id: Number(id) }); toast(r.message); this.tenants(); }
                catch (err) { toast(err.message, true); }
            };
        }).catch(err => toast(err.message, true));
    },

    subscriptions() {
        const main = $('#app-main');
        main.innerHTML = `<div class="app-header"><h1>Subscriptions & Payments</h1></div>
            <div class="table-wrap"><table><thead><tr><th>Tenant</th><th>Amount</th><th>Method</th><th>Period</th><th>Status</th><th>Action</th></tr></thead>
            <tbody id="s-rows"></tbody></table></div>`;
        API.request('GET', '/admin/subscriptions/').then(res => {
            $('#s-rows').innerHTML = res.subscriptions.map(s => `<tr>
                <td>${esc(s.tenant || '—')}</td><td>${money(s.amount)}</td><td>${esc(s.method)}</td><td>${esc(s.period)}</td>
                <td>${pill(s.status, s.status === 'PAID' ? 'green' : 'yellow')}</td>
                <td>${s.status === 'PENDING' ? `<button class="btn btn-primary btn-small" data-approve="${s.id}">Approve</button>` : '—'}</td></tr>`).join('');
            $('#s-rows').onclick = async e => {
                const id = e.target.dataset.approve;
                if (!id) return;
                try { const r = await API.request('POST', '/admin/subscriptions/approve/', { id: Number(id) }); toast(r.message); this.subscriptions(); }
                catch (err) { toast(err.message, true); }
            };
        }).catch(err => toast(err.message, true));
    }
};

/* ---------- Event wiring ---------- */
document.addEventListener('DOMContentLoaded', () => {
    // Public navigation (data-route on any element) and side menu
    document.addEventListener('click', e => {
        const el = e.target.closest('[data-route]');
        if (el) {
            e.preventDefault();
            location.hash = '#' + el.dataset.route;
            Router.go(el.dataset.route);
        }
        const screen = e.target.closest('#side-menu button');
        if (screen) App.show(screen.dataset.screen);
    });

    document.addEventListener('keydown', e => Modal.trapKeys(e));

    $('#menu-toggle').onclick = () => $('#nav-links').classList.toggle('open');
    $('#auth-form').addEventListener('submit', e => Auth.submit(e));
    $('#logout-btn').onclick = () => Auth.logout();

    $('#contact-form').addEventListener('submit', async e => {
        e.preventDefault();
        const btn = e.target.querySelector('button[type="submit"]');
        const body = {
            name: $('#contact-name').value.trim(), email: $('#contact-email').value.trim(),
            subject: $('#contact-subject').value, message: $('#contact-msg').value.trim()
        };
        if (!body.name || !body.email || !body.message) return toast('Please fill in all fields.', true);
        Busy.start(btn);
        try { const r = await API.request('POST', '/contact/', body); toast(r.message); e.target.reset(); }
        catch (err) { toast(err.message, true); }
        finally { Busy.stop(btn); }
    });

    $('#modal-form').addEventListener('submit', e => Modal.submit(e));
    $('#modal-close').onclick = () => Modal.close();
    $('#modal-cancel').onclick = () => Modal.close();
    $('#modal').addEventListener('click', e => { if (e.target.id === 'modal') Modal.close(); });

    // Start: show the logged-in app if a session exists, else the public site
    const hash = (location.hash || '#home').slice(1);
    if (Session.get()) App.start();
    else Router.go(hash);
});

window.addEventListener('hashchange', () => {
    if (!Session.get()) Router.go((location.hash || '#home').slice(1));
});