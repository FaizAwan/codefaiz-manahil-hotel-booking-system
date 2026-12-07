"""Converts model rows to plain dicts for JSON responses, and validates input."""
from decimal import Decimal, InvalidOperation


def room_dict(r):
    return {"id": r.id, "number": r.number, "bed_type": r.bed_type, "capacity": r.capacity,
            "price": float(r.price), "cleaning": r.cleaning, "status": r.status}


def guest_dict(g):
    return {"id": g.id, "name": g.name, "phone": g.phone, "email": g.email}


def booking_dict(b):
    return {"id": b.id, "room_id": b.room_id, "guest_id": b.guest_id,
            "check_in": b.check_in.isoformat(), "check_out": b.check_out.isoformat(), "status": b.status}


def service_dict(s):
    return {"id": s.id, "room_id": s.room_id, "type": s.service_type, "notes": s.notes, "status": s.status}


def payment_dict(p):
    return {"id": p.id, "booking_id": p.booking_id, "amount": float(p.amount), "method": p.method,
            "status": p.status, "date": p.paid_on.isoformat()}


def to_decimal(value):
    try:
        d = Decimal(str(value))
        if d < 0:
            raise ValueError
        return d
    except (InvalidOperation, ValueError):
        raise ValueError("Amount must be a positive number.")


def require(data, *fields):
    missing = [f for f in fields if not str(data.get(f, "")).strip()]
    if missing:
        raise ValueError("Missing required fields: " + ", ".join(missing))