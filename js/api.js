/* =====================================================
   API CLIENT
   Talks to the Django JSON API (fetch + JSON, AJAX style).

   Fallback rules:
   - The local demo store is used ONLY when the server cannot be
     reached (network error) or when the page is opened with ?demo.
   - A reachable server that returns something other than JSON is an
     error, not a reason to pretend the data is saved.
   - 401 sends the user back to the login page.
   - 403 with code "subscription_required" opens the Subscription page.
   ===================================================== */

const API_BASE = '/api';
const LOCAL_KEY = 'StayCareDB_V4';
const DEMO_MODE = new URLSearchParams(location.search).has('demo');

/* ---------- Date helper ---------- */
function isoDate(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    return d.toISOString().slice(0, 10);
}

/* ---------- Seed data (demo) ---------- */
function seedDB() {
    return {
        tenants: [
            { id: 1, name: 'The Grand Plaza', email: 'admin@grandplaza.com', plan: 'Pro', status: 'ACTIVE', expires: isoDate(365), pay_method: 'card' },
            { id: 2, name: 'Lakeview Inn', email: 'info@lakeview.pk', plan: 'Pro', status: 'EXPIRED', expires: '2025-01-31', pay_method: 'bank' }
        ],
        users: [
            { id: 1, tenant_id: 1, role: 'receptionist', name: 'Ali Reception', email: 'reception@grandplaza.com', password: '123456' },
            { id: 2, tenant_id: 1, role: 'housekeeping', name: 'Sara Housekeeping', email: 'hk@grandplaza.com', password: '123456' },
            { id: 3, tenant_id: 1, role: 'guest', name: 'Usman Guest', email: 'guest@mail.com', password: '123456' },
            { id: 4, tenant_id: null, role: 'super_admin', name: 'Super Admin', email: 'admin@staycare.com', password: 'admin123' }
        ],
        rooms: [
            { id: 1, tenant_id: 1, number: '101', bed_type: 'King Bed', capacity: 2, price: 4500, cleaning: 'Clean', status: 'available' },
            { id: 2, tenant_id: 1, number: '102', bed_type: 'Double Beds', capacity: 4, price: 6000, cleaning: 'Dirty', status: 'available' },
            { id: 3, tenant_id: 1, number: '201', bed_type: 'Single', capacity: 1, price: 2500, cleaning: 'Clean', status: 'available' }
        ],
        guests: [
            { id: 3, tenant_id: 1, name: 'Usman Guest', phone: '0300-1111111', email: 'guest@mail.com' }
        ],
        bookings: [
            { id: 1, tenant_id: 1, room_id: 2, guest_id: 3, check_in: isoDate(0), check_out: isoDate(2), status: 'CONFIRMED' }
        ],
        services: [
            { id: 1, tenant_id: 1, room_id: 2, type: 'Extra Towels', notes: 'Two extra towels', status: 'PENDING' }
        ],
        payments: [
            { id: 1, tenant_id: 1, booking_id: 1, amount: 12000, method: 'Card', status: 'PAID', date: isoDate(0) }
        ],
        subscriptions: [
            { id: 1, tenant_id: 1, amount: 6000, method: 'Card', status: 'PAID', period: isoDate(0).slice(0, 7) },
            { id: 2, tenant_id: 2, amount: 6000, method: 'Bank Transfer', status: 'PENDING', period: isoDate(0).slice(0, 7) }
        ],
        contacts: [],
        nextId: 100
    };
}

function loadLocal() {
    let db = JSON.parse(localStorage.getItem(LOCAL_KEY) || 'null');
    if (!db) { db = seedDB(); localStorage.setItem(LOCAL_KEY, JSON.stringify(db)); }
    return db;
}
function saveLocal(db) { localStorage.setItem(LOCAL_KEY, JSON.stringify(db)); }
function nid(db) { db.nextId += 1; return db.nextId; }

/* ---------- Local business rules (mirror of the Django rules) ---------- */
// Check-out day is exclusive: [in, out) overlaps only if each starts before the other ends.
function overlaps(aIn, aOut, bIn, bOut) { return aIn < bOut && bIn < aOut; }

function localRoomFree(db, roomId, checkIn, checkOut, skipId) {
    return !db.bookings.some(b =>
        b.room_id === roomId && b.status !== 'CANCELLED' && b.id !== skipId &&
        overlaps(checkIn, checkOut, b.check_in, b.check_out));
}

/* ---------- Session helpers (shared with the app) ---------- */
function getSession() { return JSON.parse(sessionStorage.getItem('staycare_user') || 'null'); }

function getCookie(name) {
    const m = document.cookie.match('(^|;)\\s*' + name + '\\s*=\\s*([^;]+)');
    return m ? m[2] : null;
}

/* ---------- Error helper ---------- */
function apiError(message, status, code) {
    return Object.assign(new Error(message), { status, code });
}

/* ---------- Central response handling ---------- */
function handleAuthFailure(status, data) {
    if (status === 401) {
        sessionStorage.removeItem('staycare_user');
        // Send the user back to the login page (hash route, stays inside the sub-folder)
        if (!location.hash.startsWith('#login')) location.hash = '#login';
        if (typeof window.__showLoginPage === 'function') window.__showLoginPage();
    }
    if (status === 403 && data && data.code === 'subscription_required') {
        if (typeof window.__showSubscriptionPage === 'function') window.__showSubscriptionPage();
    }
}

/* ---------- Public API used by the app ---------- */
const API = {
    /** Send a JSON request to the server. Uses the local demo store only if the server is unreachable or ?demo is set. */
    async request(method, path, body) {
        if (DEMO_MODE) return localHandle(method, path, body);

        let res;
        try {
            res = await fetch(API_BASE + path, {
                method,
                headers: { 'Content-Type': 'application/json', 'X-CSRFToken': getCookie('csrftoken') || '' },
                credentials: 'same-origin',
                body: body ? JSON.stringify(body) : undefined
            });
        } catch (networkErr) {
            // Server not reachable at all: fall back to the local demo store
            return localHandle(method, path, body);
        }

        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
            // A server answered but not with JSON. Do NOT pretend the save worked.
            throw apiError('The server returned an unexpected response. Please try again later.', res.status);
        }
        const data = await res.json();
        if (!res.ok) {
            handleAuthFailure(res.status, data);
            throw apiError(data.error || 'Request failed', res.status, data.code);
        }
        return data;
    }
};

/* ---------- Local request handler (same routes as the Django API) ---------- */
function localHandle(method, path, body = {}) {
    const db = loadLocal();
    const session = getSession();
    const tid = session ? session.tenant_id : null;
    const [, res, id] = path.match(/^\/([a-z_]+)\/?(\d+)?/) || [];
    const numId = id ? Number(id) : null;
    const notFound = () => apiError('Not found', 404);
    // Tenant rows are only ever visible to a logged-in user that belongs to a tenant
    const scoped = arr => arr.filter(r => r.tenant_id === tid);

    /* Public / auth */
    if (path === '/auth/login/' && method === 'POST') {
        const u = db.users.find(x => x.email === body.email && x.password === body.password &&
            (body.role === 'super_admin' ? x.role === 'super_admin' : x.role === body.role));
        if (!u) throw apiError('Wrong email, password or role.', 401);
        if (u.role !== 'super_admin') {
            const t = db.tenants.find(t => t.id === u.tenant_id);
            // Unpaid (no expiry) or expired or suspended tenants are blocked
            if (!t || t.status !== 'ACTIVE' || !t.expires || t.expires < isoDate(0)) {
                throw apiError('Your subscription is unpaid or expired. Please renew.', 403, 'subscription_required');
            }
        }
        const user = { id: u.id, name: u.name, role: u.role, tenant_id: u.tenant_id, email: u.email };
        sessionStorage.setItem('staycare_user', JSON.stringify(user));
        return { user };
    }
    if (path === '/auth/signup/' && method === 'POST') {
        if (db.users.some(u => u.email === body.email)) throw apiError('Email already registered.', 400);
        const pay = body.pay_method || 'card';
        // Unpaid until a verified gateway callback or super admin approval
        const t = { id: nid(db), name: body.hotel, email: body.email, plan: 'Pro', status: 'SUSPENDED', expires: null, pay_method: pay };
        db.tenants.push(t);
        db.users.push({ id: nid(db), tenant_id: t.id, role: 'receptionist', name: body.hotel + ' Reception', email: body.email, password: body.password });
        db.subscriptions.push({ id: nid(db), tenant_id: t.id, amount: 6000, method: pay, status: 'PENDING', period: isoDate(0).slice(0, 7) });
        saveLocal(db);
        return { ok: true, message: 'Account created. Complete payment to activate it.' };
    }
    if (path === '/auth/logout/' && method === 'POST') { sessionStorage.removeItem('staycare_user'); return { ok: true }; }
    if (path === '/contact/' && method === 'POST') {
        db.contacts.push({ id: nid(db), ...body, created: isoDate(0) });
        saveLocal(db);
        return { ok: true, message: 'Thanks! We will reply soon.' };
    }

    /* Everything below needs a logged-in session */
    if (!session) throw apiError('Please login first.', 401);

    /* Super admin */
    if (path.startsWith('/admin/')) {
        if (session.role !== 'super_admin') throw apiError('Forbidden', 403);
        if (path === '/admin/tenants/' && method === 'GET') return { tenants: db.tenants };
        if (path === '/admin/subscriptions/' && method === 'GET') {
            return { subscriptions: db.subscriptions.map(s => ({ ...s, tenant: (db.tenants.find(t => t.id === s.tenant_id) || {}).name })) };
        }
        if (path === '/admin/subscriptions/approve/' && method === 'POST') {
            const s = db.subscriptions.find(x => x.id === body.id);
            if (!s) throw notFound();
            s.status = 'PAID';
            const t = db.tenants.find(t => t.id === s.tenant_id);
            if (t) { t.status = 'ACTIVE'; t.expires = isoDate(30); }
            saveLocal(db);
            return { ok: true, message: 'Payment approved. Tenant activated.' };
        }
        if (path === '/admin/tenants/toggle/' && method === 'POST') {
            const t = db.tenants.find(x => x.id === body.id);
            if (!t) throw notFound();
            t.status = t.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
            saveLocal(db);
            return { ok: true, message: 'Tenant ' + (t.status === 'ACTIVE' ? 'activated.' : 'suspended.') };
        }
        throw notFound();
    }

    /* Tenant routes: a user without a tenant must never see tenant data */
    if (tid === null || tid === undefined) {
        throw apiError('This account is not linked to a hotel.', 403);
    }

    /* Tenant-scoped dashboard */
    if (res === 'dashboard' && method === 'GET') {
        const rooms = scoped(db.rooms), bookings = scoped(db.bookings), guests = scoped(db.guests);
        const payments = scoped(db.payments), services = scoped(db.services);
        const today = isoDate(0);
        return {
            rooms: rooms.length,
            guests: guests.length,
            bookings: bookings.length,
            checked_in: bookings.filter(b => b.status === 'CHECKED_IN').length,
            revenue: payments.filter(p => p.status === 'PAID').reduce((s, p) => s + Number(p.amount), 0),
            pending_services: services.filter(s => s.status === 'PENDING').length,
            dirty_rooms: rooms.filter(r => r.cleaning === 'Dirty').length,
            arrivals_today: bookings.filter(b => b.check_in === today).length
        };
    }

    /* Tenant-scoped CRUD: every query is filtered by tenant_id */
    const table = { rooms: 'rooms', guests: 'guests', bookings: 'bookings', services: 'services', payments: 'payments' }[res];
    if (!table) throw notFound();

    if (method === 'GET') {
        let items = scoped(db[table]);
        const q = (new URLSearchParams(path.split('?')[1] || '')).get('q');
        if (q) items = items.filter(r => JSON.stringify(r).toLowerCase().includes(q.toLowerCase()));
        return { [table]: items };
    }
    if (method === 'POST') {
        const row = { id: nid(db), tenant_id: tid, ...body };
        if (table === 'bookings') {
            if (!localRoomFree(db, Number(row.room_id), row.check_in, row.check_out)) {
                throw apiError('This room is already booked for some of those nights.', 409);
            }
            row.status = 'CONFIRMED';
        }
        db[table].push(row); saveLocal(db);
        return { ok: true, item: row, message: 'Saved successfully.' };
    }
    if (method === 'PUT' && numId) {
        const row = db[table].find(r => r.id === numId && r.tenant_id === tid);
        if (!row) throw notFound();
        if (table === 'bookings' && body.check_in && body.check_out &&
            !localRoomFree(db, Number(body.room_id || row.room_id), body.check_in, body.check_out, numId)) {
            throw apiError('This room is already booked for some of those nights.', 409);
        }
        Object.assign(row, body); saveLocal(db);
        return { ok: true, item: row, message: 'Updated successfully.' };
    }
    if (method === 'DELETE' && numId) {
        db[table] = db[table].filter(r => !(r.id === numId && r.tenant_id === tid));
        saveLocal(db);
        return { ok: true, message: 'Deleted successfully.' };
    }
    throw notFound();
}