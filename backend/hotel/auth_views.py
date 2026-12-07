"""Login, logout, signup and the public contact form."""
import datetime
import json

from django.contrib.auth import authenticate, login, logout
from django.db import transaction
from django.http import JsonResponse
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_POST

from .models import ContactMessage, Subscription, Tenant, User
from .serializers import require


def _body(request):
    try:
        return json.loads(request.body or b"{}")
    except json.JSONDecodeError:
        return None


def _is_blocked(tenant):
    """A tenant is blocked when suspended, never paid (expires_on is None) or expired."""
    if tenant.is_suspended or tenant.expires_on is None:
        return True
    return tenant.expires_on < datetime.date.today()


@ensure_csrf_cookie
def csrf(request):
    return JsonResponse({"ok": True})


@require_POST
def login_view(request):
    data = _body(request)
    if data is None:
        return JsonResponse({"error": "Invalid JSON."}, status=400)
    user = authenticate(request, username=data.get("email", ""), password=data.get("password", ""))
    # Keep the role check so each portal only opens for its own role
    if not user or (data.get("role") and user.role != data.get("role")):
        return JsonResponse({"error": "Wrong email, password or role."}, status=401)
    if user.role != "super_admin" and _is_blocked(user.tenant):
        return JsonResponse({
            "error": "Your subscription is unpaid or expired. Please renew.",
            "code": "subscription_required",
        }, status=403)
    login(request, user)
    return JsonResponse({"user": {"id": user.id, "name": user.get_full_name() or user.username,
                                  "role": user.role, "tenant_id": user.tenant_id, "email": user.email}})


@require_POST
def logout_view(request):
    logout(request)
    return JsonResponse({"ok": True})


@require_POST
def signup_view(request):
    """A hotel registers. The tenant is created UNPAID (expires_on=None) with a PENDING
    subscription. It is activated only by a verified gateway callback or super admin approval."""
    data = _body(request) or {}
    try:
        require(data, "hotel", "email", "password")
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)
    if len(data["password"]) < 6:
        return JsonResponse({"error": "Password must be at least 6 characters."}, status=400)
    if User.objects.filter(email=data["email"]).exists():
        return JsonResponse({"error": "Email already registered."}, status=400)

    method = data.get("pay_method", "card")
    if method not in dict(Subscription.METHOD_CHOICES):
        return JsonResponse({"error": "Unknown payment method."}, status=400)
    today = datetime.date.today()
    with transaction.atomic():
        tenant = Tenant.objects.create(name=data["hotel"], email=data["email"], expires_on=None)
        User.objects.create_user(username=data["email"], email=data["email"],
                                 password=data["password"], tenant=tenant, role="receptionist")
        Subscription.objects.create(tenant=tenant, amount=6000, method=method, status="PENDING",
                                    period_start=today, period_end=today + datetime.timedelta(days=30))
    return JsonResponse({"ok": True, "message": "Account created. Complete payment to activate it."},
                        status=201)


@require_POST
def contact_view(request):
    data = _body(request) or {}
    try:
        require(data, "name", "email", "message")
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)
    ContactMessage.objects.create(name=data["name"][:120], email=data["email"][:254],
                                  subject=data.get("subject", "")[:40], message=data["message"])
    return JsonResponse({"ok": True, "message": "Thanks! We will reply soon."}, status=201)