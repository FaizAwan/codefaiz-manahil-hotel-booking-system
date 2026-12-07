"""
Tenant-scoped CRUD API (rooms, guests, bookings, services, payments)
and the dashboard. Every query is filtered by request.user.tenant,
so a hotel only ever sees its own rows.
"""
import datetime
import json

from django.db import IntegrityError, transaction
from django.db.models import Q, Sum
from django.http import JsonResponse
from django.views.decorators.http import require_http_methods

from .models import Booking, Guest, Payment, Room, RoomService
from .permissions import api_login_required, tenant_of
from .serializers import (booking_dict, guest_dict, payment_dict, require,
                          room_dict, service_dict, to_decimal)

DOUBLE_BOOKING_MSG = "This room is already booked for some of those nights. Please choose other dates or a different room."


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
        room = Room.objects.create(tenant=t, number=d["number"], bed_type=d.get("bed_type", "Double Beds"),
                                   capacity=int(d.get("capacity") or 2), price=to_decimal(d["price"]),
                                   cleaning=d.get("cleaning", "Clean"))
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
        # Housekeeping may only change cleaning status
        if request.user.role == "housekeeping":
            room.cleaning = d.get("cleaning", room.cleaning)
        else:
            room.number = d.get("number", room.number)
            room.bed_type = d.get("bed_type", room.bed_type)
            room.capacity = int(d.get("capacity") or room.capacity)
            if d.get("price"):
                room.price = to_decimal(d["price"])
            room.cleaning = d.get("cleaning", room.cleaning)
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
            qs = qs.filter(guest__email=request.user.email)
        return JsonResponse({"bookings": [booking_dict(b) for b in qs.order_by("-check_in")]})

    d = _body(request)
    try:
        require(d, "room_id", "guest_id")
        check_in, check_out = _parse_stay(d)
        # Transaction + row lock: two simultaneous requests for the same room queue up here.
        with transaction.atomic():
            room = Room.objects.select_for_update().get(tenant=t, pk=d["room_id"])
            guest = Guest.objects.get(tenant=t, pk=d["guest_id"])
            booking = Booking.objects.create(tenant=t, room=room, guest=guest,
                                             check_in=check_in, check_out=check_out)
    except (Room.DoesNotExist, Guest.DoesNotExist):
        return JsonResponse({"error": "Room or guest not found."}, status=404)
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)
    except IntegrityError:
        # The PostgreSQL exclusion constraint is the final safety net
        return JsonResponse({"error": DOUBLE_BOOKING_MSG}, status=409)
    return JsonResponse({"ok": True, "item": booking_dict(booking), "message": "Room booked!"}, status=201)


@api_login_required(roles=["receptionist"])
@require_http_methods(["PUT", "DELETE"])
def booking_detail(request, pk):
    t = tenant_of(request)
    b = Booking.objects.filter(tenant=t, pk=pk).first()
    if not b:
        return _not_found()
    if request.method == "DELETE":
        b.delete()
        return JsonResponse({"ok": True, "message": "Booking deleted."})
    d = _body(request)
    try:
        check_in, check_out = _parse_stay(d, existing=b)
        with transaction.atomic():
            room = Room.objects.select_for_update().get(tenant=t, pk=d.get("room_id") or b.room_id)
            if d.get("status") in dict(Booking.STATUS_CHOICES):
                b.status = d["status"]
            b.room = room
            b.check_in, b.check_out = check_in, check_out
            b.clean()
            b.save()  # the exclusion constraint guards against double booking
    except Room.DoesNotExist:
        return JsonResponse({"error": "Room not found."}, status=404)
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)
    except IntegrityError:
        return JsonResponse({"error": DOUBLE_BOOKING_MSG}, status=409)
    return JsonResponse({"ok": True, "item": booking_dict(b), "message": "Booking updated."})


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
    s.status = d.get("status", s.status)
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
        booking = Booking.objects.get(tenant=t, pk=d["booking_id"])
        p = Payment.objects.create(tenant=t, booking=booking, amount=to_decimal(d["amount"]),
                                   method=d.get("method", "Cash"), status=d.get("status", "PAID"),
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
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)
    p.method = d.get("method", p.method)
    p.status = d.get("status", p.status)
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