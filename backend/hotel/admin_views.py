"""Super Admin API: manage tenants, subscriptions and bank-transfer approvals."""
import datetime
import json

from django.http import JsonResponse
from django.views.decorators.http import require_http_methods

from .models import Subscription, Tenant
from .permissions import api_login_required


@api_login_required(roles=["super_admin"])
@require_http_methods(["GET"])
def tenants(request):
    rows = [{"id": t.id, "name": t.name, "email": t.email, "plan": t.plan,
             "expires": t.expires_on.isoformat() if t.expires_on else "",
             "status": "SUSPENDED" if (t.is_suspended or t.expires_on is None) else "ACTIVE"}
            for t in Tenant.objects.all()]
    return JsonResponse({"tenants": rows})


@api_login_required(roles=["super_admin"])
@require_http_methods(["POST"])
def toggle_tenant(request):
    d = json.loads(request.body or b"{}")
    t = Tenant.objects.filter(pk=d.get("id")).first()
    if not t:
        return JsonResponse({"error": "Tenant not found."}, status=404)
    t.is_suspended = not t.is_suspended
    t.save()
    return JsonResponse({"ok": True, "message": "Tenant " + ("suspended." if t.is_suspended else "activated.")})


@api_login_required(roles=["super_admin"])
@require_http_methods(["GET"])
def subscriptions(request):
    rows = [{"id": s.id, "tenant": s.tenant.name, "amount": float(s.amount), "method": s.get_method_display(),
             "period": s.period_start.strftime("%b %Y"), "status": s.status}
            for s in Subscription.objects.select_related("tenant").order_by("-created_at")]
    return JsonResponse({"subscriptions": rows})


@api_login_required(roles=["super_admin"])
@require_http_methods(["POST"])
def approve_subscription(request):
    """Super admin approves a bank transfer: payment becomes PAID and the tenant is renewed 30 days."""
    d = json.loads(request.body or b"{}")
    s = Subscription.objects.select_related("tenant").filter(pk=d.get("id")).first()
    if not s:
        return JsonResponse({"error": "Payment not found."}, status=404)
    s.status = "PAID"
    s.save()
    t = s.tenant
    t.is_suspended = False
    t.expires_on = datetime.date.today() + datetime.timedelta(days=30)
    t.save()
    return JsonResponse({"ok": True, "message": "Payment approved. Tenant activated."})