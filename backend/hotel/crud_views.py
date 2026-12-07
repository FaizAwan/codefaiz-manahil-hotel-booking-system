"""
Tenant-scoped CRUD API (rooms, guests, bookings, services, payments),
check-in / check-out, bills and the dashboard. Every query is filtered by
request.user.tenant, so a hotel only ever sees its own rows.
"""
import datetime
import json

from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Q, Sum
from django.http import JsonResponse
from django.views.decorators.http import require_http_methods

from .models import Booking, Guest, Payment, Room, RoomService
from .permissions import api_login_required, tenant_of
from .serializers import (booking_dict, guest_dict, payment_dict, require,
                          room_dict, service_dict, to_decimal)

CLEANING_VALUES = {"Clean", "Dirty"}
SERVICE_STATUS_VALUES = {"PENDING", "DONE"}
PAYMENT_METHOD_VALUES = {c for c, _ in Payment.METHOD_CHOICES}
PAYMENT_STATUS_VALUES = {"PAID", "PENDING"}


def _body(request):
    try:
        return json.loads(request.body or b"{}")
    except json.JSONDecodeError:
        return {}


def _search(qs, q, fields):
    if not q:
        return qs
    cond = Q()
    for f in fields:
        cond |= Q(**{f + "__icontains": q})
    return qs.filter(cond)


def _not_found():
    return JsonResponse({"error": "Not found."}, status=404)


def _fmt(d):
    """Format a date like '12 Mar 2026' for friendly messages."""
    return d.strftime("%d %b %Y")


def _parse_stay(d, existing=None):
    """Read check_in/check_out from the request, falling back to an existing booking."""
    ci = d.get("check_in") or (existing.check_in.isoformat() if existing else None)
    co = d.get("check_out") or (existing.check_out.isoformat() if existing else None)
    if not ci or not co:
        raise ValueError("Check-in and check-out dates are required.")
    check_in = datetime.date.fromisoformat(ci)
    check_out = datetime.date.fromisoformat(co)
    if check_out <= check_in:
        raise ValueError("Check-out must be after check-in.")
    return check_in, check_out


def _conflict_error(room, check_in, check_out, exclude_pk=None):
    """Explicit overlap check. Returns a friendly message if the room is taken, else None.
    Check-out day is exclusive, so a stay ending on the 12th does not clash with one starting on the 12th."""
    qs = Booking.objects.filter(room=room, check_in__lt=check_out, check_out__gt=check_in).exclude(status="CANCELLED")
    if exclude_pk:
        qs = qs.exclude(pk=exclude_pk)
    if qs.exists():
        return f"Room {room.number} is already booked from {_fmt(check_in)} to {_fmt(check_out)}. Please choose other dates or a different room."
    return None


def _bill(booking):
    """Compute nights, room charge, service charges, payments and balance for a booking."""
    nights = (booking.check_out - booking.check_in).days
    room_total = float(booking.room.price) * nights
    service_total = 0.0  # Service orders are priced in the room-service catalogue; kept as 0 here
    paid = Payment.objects.filter(booking=booking, status="PAID").aggregate(s=Sum("amount"))["s"] or 0
    paid = float(paid)
    total = room_total + service_total
    return {
        "booking_id": booking.id, "guest": booking.guest.name, "room": booking.room.number,
        "check_in": booking.check_in.isoformat(), "check_out": booking.check_out.isoformat(),
        "nights": nights, "rate": float(booking.room.price), "room_total": room_total,
        "service_total": service_total, "total": total, "paid": paid, "balance": round(total - paid, 2),
    }


# ---------- Rooms ----------
@api_login_required(roles=["receptionist", "housekeeping"])
@require_http_methods(["GET", "POST"])
def rooms(request):
    t = tenant_of(request)
    if request.method == "GET":
        qs = _search(Room.objects.filter(tenant=t), request.GET.get("q", ""), ["number", "bed_type"])
        return JsonResponse({"rooms": [room_dict(r) for r in qs.order_by("number")]})
    if request.user.role != "receptionist":
        return JsonResponse({"error": "Only the receptionist can add rooms."}, status=403)
    d = _body(request)
    try:
        require(d, "number", "price")
        cleaning = d.get("cleaning", "Clean")
        if cleaning not in CLEANING_VALUES:
            raise ValueError("Cleaning status must be Clean or Dirty.")
        room = Room.objects.create(tenant=t, number=d["number"], bed_type=d.get("bed_type", "Double Beds"),
                                   capacity=int(d.get("capacity") or 2), price=to_decimal(d["price"]),
                                   cleaning=cleaning)
    except IntegrityError:
        return JsonResponse({"error": "A room with this number already exists."}, status=400)
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)
    return JsonResponse({"ok": True, "item": room_dict(room), "message": "Room added."}, status=201)


@api_login_required(roles=["receptionist", "housekeeping"])
@require_http_methods(["PUT", "DELETE"])
def room_detail(request, pk):
    t = tenant_of(request)
    room = Room.objects.filter(tenant=t, pk=pk).first()
    if not room:
        return _not_found()
    if request.method == "DELETE":
        if request.user.role != "receptionist":
            return JsonResponse({"error": "Only the receptionist can delete rooms."}, status=403)
        room.delete()
        return JsonResponse({"ok": True, "message": "Room deleted."})
    d = _body(request)
    try:
        cleaning = d.get("cleaning", room.cleaning)
        if cleaning not in CLEANING_VALUES:
            raise ValueError("Cleaning status must be Clean or Dirty.")
        # Housekeeping may only change cleaning status
        if request.user.role == "housekeeping":
            room.cleaning = cleaning
        else:
            room.number = d.get("number", room.number)
            room.bed_type = d.get("bed_type", room.bed_type)
            room.capacity = int(d.get("capacity") or room.capacity)
            if d.get("price"):
                room.price = to_decimal(d["price"])
            room.cleaning = cleaning
        room.save()
    except IntegrityError:
        return JsonResponse({"error": "A room with this number already exists."}, status=400)
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)
    return JsonResponse({"ok": True, "item": room_dict(room), "message": "Room updated."})


# ---------- Guests ----------
@api_login_required(roles=["receptionist"])
@require_http_methods(["GET", "POST"])
def guests(request):
    t = tenant_of(request)
    if request.method == "GET":
        qs = _search(Guest.objects.filter(tenant=t), request.GET.get("q", ""), ["name", "phone", "email"])
        return JsonResponse({"guests": [guest_dict(g) for g in qs.order_by("name")]})
    d = _body(request)
    try:
        require(d, "name")
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)
    g = Guest.objects.create(tenant=t, name=d["name"], phone=d.get("phone", ""), email=d.get("email", ""))
    return JsonResponse({"ok": True, "item": guest_dict(g), "message": "Guest added."}, status=201)


@api_login_required(roles=["receptionist"])
@require_http_methods(["PUT", "DELETE"])
def guest_detail(request, pk):
    t = tenant_of(request)
    g = Guest.objects.filter(tenant=t, pk=pk).first()
    if not g:
        return _not_found()
    if request.method == "DELETE":
        g.delete()
        return JsonResponse({"ok": True, "message": "Guest deleted."})
    d = _body(request)
    g.name = d.get("name", g.name)
    g.phone = d.get("phone", g.phone)
    g.email = d.get("email", g.email)
    g.save()
    return JsonResponse({"ok": True, "item": guest_dict(g), "message": "Guest updated."})


# ---------- Bookings ----------
@api_login_required(roles=["receptionist", "guest"])
@require_http_methods(["GET", "POST"])
def bookings(request):
    t = tenant_of(request)
    if request.method == "GET":
        qs = Booking.objects.filter(tenant=t).select_related("room", "guest")
        if request.user.role == "guest":
            # A guest only sees bookings made with their own email
            qs = qs.filter(guest__email=request.user.email)
        return JsonResponse({"bookings": [booking_dict(b) for b in qs.order_by("-check_in")]})

    d = _body(request)
    try:
        require(d, "room_id")
        check_in, check_out = _parse_stay(d)
        # Guests are resolved on the server. The client's guest_id is ignored.
        if request.user.role == "guest":
            guest, _ = Guest.objects.get_or_create(
                tenant=t, email=request.user.email,
                defaults={"name": request.user.get_full_name() or request.user.username})
        else:
            require(d, "guest_id")
            guest = Guest.objects.get(tenant=t, pk=d["guest_id"])
        # Transaction + row lock: two simultaneous requests for the same room queue up here.
        with transaction.atomic():
            room = Room.objects.select_for_update().get(tenant=t, pk=d["room_id"])
            conflict = _conflict_error(room, check_in, check_out)
            if conflict:
                return JsonResponse({"error": conflict}, status=409)
            booking = Booking.objects.create(tenant=t, room=room, guest=guest,
                                             check_in=check_in, check_out=check_out)
    except (Room.DoesNotExist, Guest.DoesNotExist):
        return JsonResponse({"error": "Room or guest not found."}, status=404)
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)
    except (ValidationError, IntegrityError):
        # The PostgreSQL exclusion constraint is the final safety net
        return JsonResponse({"error": "This room is already booked for some of those nights."}, status=409)
    return JsonResponse({"ok": True, "item": booking_dict(booking), "message": "Room booked!"}, status=201)


@api_login_required(roles=["receptionist"])
@require_http_methods(["PUT", "DELETE"])
def booking_detail(request, pk):
    t = tenant_of(request)
    b = Booking.objects.select_related("room", "guest").filter(tenant=t, pk=pk).first()
    if not b:
        return _not_found()
    if request.method == "DELETE":
        b.delete()
        return JsonResponse({"ok": True, "message": "Booking deleted."})
    d = _body(request)
    try:
        new_status = d.get("status")
        if new_status and new_status not in dict(Booking.STATUS_CHOICES):
            raise ValueError("Unknown booking status.")
        check_in, check_out = _parse_stay(d, existing=b)
        with transaction.atomic():
            room = Room.objects.select_for_update().get(tenant=t, pk=d.get("room_id") or b.room_id)
            conflict = _conflict_error(room, check_in, check_out, exclude_pk=b.pk)
            if conflict:
                return JsonResponse({"error": conflict}, status=409)

            if new_status == "CHECKED_IN":
                room.status = "occupied"
                room.save(update_fields=["status"])
            if new_status == "CHECKED_OUT":
                # Check-out is blocked while a balance is due
                balance = _bill(b)["balance"]
                if balance > 0:
                    return JsonResponse({"error": f"Balance of PKR {balance:,.0f} is still due. Record the payment before check-out."}, status=400)
                room.status = "available"
                room.cleaning = "Dirty"
                room.save(update_fields=["status", "cleaning"])

            if new_status:
                b.status = new_status
            b.room = room
            b.check_in, b.check_out = check_in, check_out
            b.clean()
            b.save()  # the exclusion constraint guards against double booking
    except Room.DoesNotExist:
        return JsonResponse({"error": "Room not found."}, status=404)
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)
    except (ValidationError, IntegrityError):
        return JsonResponse({"error": "This room is already booked for some of those nights."}, status=409)
    return JsonResponse({"ok": True, "item": booking_dict(b), "message": "Booking updated."})


@api_login_required(roles=["receptionist", "guest"])
@require_http_methods(["GET"])
def bill(request, pk):
    """Itemised bill for one booking. Guests may only open their own bill."""
    t = tenant_of(request)
    b = Booking.objects.select_related("room", "guest").filter(tenant=t, pk=pk).first()
    if not b:
        return _not_found()
    if request.user.role == "guest" and b.guest.email != request.user.email:
        return JsonResponse({"error": "You do not have permission for this bill."}, status=403)
    return JsonResponse({"bill": _bill(b), "hotel": t.name})


# ---------- Room service ----------
@api_login_required(roles=["receptionist", "housekeeping"])
@require_http_methods(["GET", "POST"])
def services(request):
    t = tenant_of(request)
    if request.method == "GET":
        qs = RoomService.objects.filter(tenant=t).select_related("room")
        return JsonResponse({"services": [service_dict(s) for s in qs.order_by("-created_at")]})
    if request.user.role != "receptionist":
        return JsonResponse({"error": "Only the receptionist can create requests."}, status=403)
    d = _body(request)
    try:
        require(d, "room_id", "type")
        room = Room.objects.get(tenant=t, pk=d["room_id"])
    except Room.DoesNotExist:
        return JsonResponse({"error": "Room not found."}, status=404)
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)
    s = RoomService.objects.create(tenant=t, room=room, service_type=d["type"], notes=d.get("notes", ""))
    return JsonResponse({"ok": True, "item": service_dict(s), "message": "Sent to housekeeping."}, status=201)


@api_login_required(roles=["receptionist", "housekeeping"])
@require_http_methods(["PUT", "DELETE"])
def service_detail(request, pk):
    t = tenant_of(request)
    s = RoomService.objects.filter(tenant=t, pk=pk).first()
    if not s:
        return _not_found()
    if request.method == "DELETE":
        if request.user.role != "receptionist":
            return JsonResponse({"error": "Only the receptionist can delete requests."}, status=403)
        s.delete()
        return JsonResponse({"ok": True, "message": "Request deleted."})
    d = _body(request)
    new_status = d.get("status", s.status)
    if new_status not in SERVICE_STATUS_VALUES:
        return JsonResponse({"error": "Status must be PENDING or DONE."}, status=400)
    s.status = new_status
    if request.user.role == "receptionist":
        s.service_type = d.get("type", s.service_type)
        s.notes = d.get("notes", s.notes)
    s.save()
    return JsonResponse({"ok": True, "item": service_dict(s), "message": "Service updated."})


# ---------- Payments / bills ----------
@api_login_required(roles=["receptionist"])
@require_http_methods(["GET", "POST"])
def payments(request):
    t = tenant_of(request)
    if request.method == "GET":
        qs = _search(Payment.objects.filter(tenant=t), request.GET.get("q", ""), ["method", "status"])
        return JsonResponse({"payments": [payment_dict(p) for p in qs.order_by("-paid_on")]})
    d = _body(request)
    try:
        require(d, "booking_id", "amount", "date")
        method = d.get("method", "Cash")
        status = d.get("status", "PAID")
        if method not in PAYMENT_METHOD_VALUES:
            raise ValueError("Unknown payment method.")
        if status not in PAYMENT_STATUS_VALUES:
            raise ValueError("Payment status must be PAID or PENDING.")
        booking = Booking.objects.get(tenant=t, pk=d["booking_id"])
        p = Payment.objects.create(tenant=t, booking=booking, amount=to_decimal(d["amount"]),
                                   method=method, status=status,
                                   paid_on=datetime.date.fromisoformat(d["date"]))
    except Booking.DoesNotExist:
        return JsonResponse({"error": "Booking not found."}, status=404)
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)
    return JsonResponse({"ok": True, "item": payment_dict(p), "message": "Payment recorded."}, status=201)


@api_login_required(roles=["receptionist"])
@require_http_methods(["PUT", "DELETE"])
def payment_detail(request, pk):
    t = tenant_of(request)
    p = Payment.objects.filter(tenant=t, pk=pk).first()
    if not p:
        return _not_found()
    if request.method == "DELETE":
        p.delete()
        return JsonResponse({"ok": True, "message": "Payment deleted."})
    d = _body(request)
    try:
        p.amount = to_decimal(d["amount"]) if d.get("amount") else p.amount
        method = d.get("method", p.method)
        status = d.get("status", p.status)
        if method not in PAYMENT_METHOD_VALUES:
            raise ValueError("Unknown payment method.")
        if status not in PAYMENT_STATUS_VALUES:
            raise ValueError("Payment status must be PAID or PENDING.")
        p.method, p.status = method, status
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)
    p.save()
    return JsonResponse({"ok": True, "item": payment_dict(p), "message": "Payment updated."})


# ---------- Dashboard ----------
@api_login_required(roles=["receptionist", "housekeeping"])
def dashboard(request):
    t = tenant_of(request)
    today = datetime.date.today()
    revenue = Payment.objects.filter(tenant=t, status="PAID").aggregate(s=Sum("amount"))["s"] or 0
    return JsonResponse({
        "rooms": Room.objects.filter(tenant=t).count(),
        "guests": Guest.objects.filter(tenant=t).count(),
        "bookings": Booking.objects.filter(tenant=t).count(),
        "checked_in": Booking.objects.filter(tenant=t, status="CHECKED_IN").count(),
        "arrivals_today": Booking.objects.filter(tenant=t, check_in=today).count(),
        "revenue": float(revenue),
        "pending_services": RoomService.objects.filter(tenant=t, status="PENDING").count(),
        "dirty_rooms": Room.objects.filter(tenant=t, cleaning="Dirty").count(),
    })