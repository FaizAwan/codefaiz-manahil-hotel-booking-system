/* =====================================================
   API CLIENT
   Talks to the Django JSON API (fetch + JSON, AJAX style).
   If the backend is not running (for example in the live
   preview), it automatically uses a localStorage store that
   follows the same rules, so the whole app still works.
   ===================================================== */

const API_BASE = '/api';
const LOCAL_KEY = 'StayCareDB_V2';

/* ---------- Seed data (demo) ---------- */
function seedDB() {
    return {
        tenants: [
            { id: 1, name: 'The Grand Plaza', email: 'admin@grandplaza.com', plan: 'Pro', status: 'ACTIVE', expires: '2026-12-31', pay_method: 'card' },
            { id: 2, name: 'Lakeview Inn', email: 'info@lakeview.pk', plan: 'Pro', status: 'EXPIRED', expires: '2025-01-31', pay_method: 'bank' }
        ],
        users: [
            { id: 1, tenant_id: 1, role: 'receptionist', name: 'Ali Reception', email: 'reception@grandplaza.com', password: '123456' },
            { id: 2, tenant_id: 1, role: 'housekeeping', name: 'Sara Housekeeping', email: 'hk@grandplaza.com', password: '123456' },
            { id: 3, tenant_id: 1, role: 'guest', name: 'Usman Guest', email: 'guest@mail.com', password: '123456' },
            { id: 4, tenant_id: null, role: 'super_admin', name: 'Super Admin', email: 'admin@staycare.com', password: 'admin123' }
        ],
        rooms: [
            { id: 1, tenant_id: 1, number: '101', bed_type: 'King Bed', capacity: 2, price: 4500, cleaning: 'Clean' },
            { id: 2, tenant_id: 1, number: '102', bed_type: 'Double Beds', capacity: 4, price: 6000, cleaning: 'Dirty' },
            { id: 3, tenant_id: 1, number: '201', bed_type: 'Single', capacity: 1, price: 2500, cleaning: 'Clean' }
        ],
        guests: [
            { id: 1, tenant_id: 1, name: 'Usman Guest', phone: '0300-1111111', email: 'guest@mail.com' }
        ],
        bookings: [
            { id: 1, tenant_id: 1, room_id: 2, guest_id: 1, check_in: '2026-05-10', check_out: '2026-05-12', status: 'CONFIRMED' }
        ],
        services: [
            { id: 1, tenant_id: 1, room_id: 2, type: 'Extra Towels', notes: 'Two extra towels', status: 'PENDING' }
        ],
        payments: [
            { id: 1, tenant_id: 1, booking_id: 1, amount: 12000, method: 'Card', status: 'PAID', date: '2026-05-10' }
        ],
        subscriptions: [
            { id: 1, tenant_id: 1, amount: 6000, method: 'Card', status: 'PAID', period: '2026-05' },
            { id: 2, tenant_id: 2, amount: 6000, method: 'Bank Transfer', status: 'PENDING', period: '2026-05' }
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
function overlaps(aIn, aOut, bIn, bOut) { return aIn < bOut && bIn < aOut; }

function localRoomFree(db, roomId, checkIn, checkOut, skipId) {
    return !db.bookings.some(b =>
        b.room_id === roomId && b.status !== 'CANCELLED' && b.id !== skipId &&
        overlaps(checkIn, checkOut, b.check_in, b.check_out));
}

/* ---------- Public API used by the app ---------- */
const API = {
    /** Send a JSON request. Falls back to the local store when offline. */
    async request(method, path, body) {
        try {
            const res = await fetch(API_BASE + path, {
                method,
                headers: { 'Content-Type': 'application/json', 'X-CSRFToken': getCookie('csrftoken') || '' },
                credentials: 'same-origin',
                body: body ? JSON.stringify(body) : undefined
            });
            if (res.status === 404 && !res.headers.get('content-type')?.includes('json')) throw new Error('offline');
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: res.status });
            return data;
        } catch (err) {
            if (err.status) throw err;          // real API error: show it
            return localHandle(method, path, body);  // backend unreachable: local store
        }
    }
};

function getCookie(name) {
    const m = document.cookie.match('(^|;)\\s*' + name + '\\s*=\\s*([^;]+)');
    return m ? m[2] : null;
}

/* ---------- Local request handler (same routes as the Django API) ---------- */
function localHandle(method, path, body) {
    const db = loadLocal();
    const session = JSON.parse(sessionStorage.getItem('staycare_user') || 'null');
    const tid = session && session.tenant_id;
    const [, res, id] = path.match(/^\/([a-z_]+)\/?(\d+)?/) || [];
    const numId = id ? Number(id) : null;
    const scoped = arr => arr.filter(r => r.tenant_id === tid);

    // Public / auth
    if (path === '/auth/login/' && method === 'POST') {
        const u = db.users.find(x => x.email === body.email && x.password === body.password &&
            (body.role === 'super_admin' ? x.role === 'super_admin' : x.role === body.role));
        if (!u) throw Object.assign(new Error('Wrong email, password or role.'), { status: 401 });
        if (u.role !== 'super_admin') {
            const t = db.tenants.find(t => t.id === u.tenant_id);
            if (!t || t.status !== 'ACTIVE') throw Object.assign(new Error('Your subscription is unpaid or expired. Please renew.'), { status: 403 });
        }
        const user = { id: u.id, name: u.name, role: u.role, tenant_id: u.tenant_id, email: u.email };
        sessionStorage.setItem('staycare_user', JSON.stringify(user));
        return { user };
    }
    if (path === '/auth/signup/' && method === 'POST') {
        if (db.users.some(u => u.email === body.email)) throw Object.assign(new Error('Email already registered.'), { status: 400 });
        const t = { id: nid(db), name: body.hotel, email: body.email, plan: 'Pro', status: 'ACTIVE', expires: '2026-12-31', pay_method: body.pay_method || 'card' };
        db.tenants.push(t);
        const u = { id: nid(db), tenant_id: t.id, role: 'receptionist', name: body.hotel + ' Reception', email: body.email, password: body.password };
        db.users.push(u);
        db.subscriptions.push({ id: nid(db), tenant_id: t.id, amount: 6000, method: body.pay_method || 'Card', status: body.pay_method === 'bank' ? 'PENDING' : 'PAID', period: '2026-05' });
        saveLocal(db);
        return { ok: true, message: 'Account created. Please login.' };
    }
    if (path === '/auth/logout/' && method === 'POST') { sessionStorage.removeItem('staycare_user'); return { ok: true }; }
    if (path === '/contact/' && method === 'POST') {
        db.contacts.push({ id: nid(db), ...body, created: new Date().toISOString().slice(0, 10) });
        saveLocal(db);
        return { ok: true, message: 'Thanks! We will reply soon.' };
    }

    // Everything below needs a logged-in session
    if (!session) throw Object.assign(new Error('Please login first.'), { status: 401 });

    // Super admin
    if (path.startsWith('/admin/')) {
        if (session.role !== 'super_admin') throw Object.assign(new Error('Forbidden'), { status: 403 });
        if (path === '/admin/tenants/' && method === 'GET') return { tenants: db.tenants };
        if (path === '/admin/subscriptions/' && method === 'GET') return { subscriptions: db.subscriptions.map(s => ({ ...s, tenant: (db.tenants.find(t => t.id === s.tenant_id) || {}).name })) };
        if (path === '/admin/subscriptions/approve/' && method === 'POST') {
            const s = db.subscriptions.find(x => x.id === body.id);
            if (s) { s.status = 'PAID'; const t = db.tenants.find(t => t.id === s.tenant_id); if (t) { t.status = 'ACTIVE'; t.expires = '2026-12-31'; } }
            saveLocal(db); return { ok: true, message: 'Payment approved. Tenant activated.' };
        }
        if (path === '/admin/tenants/toggle/' && method === 'POST') {
            const t = db.tenants.find(x => x.id === body.id);
            if (t) t.status = t.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
            saveLocal(db); return { ok: true, message: 'Tenant status updated.' };
        }
        throw Object.assign(new Error('Not found'), { status: 404 });
    }

    // Tenant-scoped CRUD: every query is filtered by tenant_id
    if (res === 'dashboard' && method === 'GET') {
        const rooms = scoped(db.rooms), bookings = scoped(db.bookings), guests = scoped(db.guests);
        const payments = scoped(db.payments), services = scoped(db.services);
        const today = new Date().toISOString().slice(0, 10);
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

    const table = { rooms: 'rooms', guests: 'guests', bookings: 'bookings', services: 'services', payments: 'payments' }[res];
    if (!table) throw Object.assign(new Error('Not found'), { status: 404 });

    if (method === 'GET') {
        let items = scoped(db[table]);
        const q = (new URLSearchParams(path.split('?')[1] || '')).get('q');
        if (q) items = items.filter(r => JSON.stringify(r).toLowerCase().includes(q.toLowerCase()));
        return { [table]: items };
    }
    if (method === 'POST') {
        const row = { id: nid(db), tenant_id: tid, ...body };
        if (table === 'bookings') {
            if (!localRoomFree(db, Number(row.room_id), row.check_in, row.check_out)) throw Object.assign(new Error('This room is already booked for those nights.'), { status: 409 });
            row.status = 'CONFIRMED';
        }
        db[table].push(row); saveLocal(db);
        return { ok: true, item: row, message: 'Saved successfully.' };
    }
    if (method === 'PUT' && numId) {
        const row = db[table].find(r => r.id === numId && r.tenant_id === tid);
        if (!row) throw Object.assign(new Error('Not found'), { status: 404 });
        if (table === 'bookings' && !localRoomFree(db, Number(body.room_id), body.check_in, body.check_out, numId)) throw Object.assign(new Error('This room is already booked for those nights.'), { status: 409 });
        Object.assign(row, body); saveLocal(db);
        return { ok: true, item: row, message: 'Updated successfully.' };
    }
    if (method === 'DELETE' && numId) {
        db[table] = db[table].filter(r => !(r.id === numId && r.tenant_id === tid));
        saveLocal(db);
        return { ok: true, message: 'Deleted successfully.' };
    }
    throw Object.assign(new Error('Not found'), { status: 404 });
}