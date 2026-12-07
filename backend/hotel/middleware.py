"""
SubscriptionMiddleware: blocks tenant users whose subscription is unpaid
or expired. Super admins and public pages are never blocked.
"""
import datetime

from django.http import JsonResponse


class SubscriptionMiddleware:
    # Routes that must stay reachable even when a tenant is blocked
    OPEN_PREFIXES = ("/api/auth/", "/api/contact/", "/admin/", "/static/")

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.path.startswith(self.OPEN_PREFIXES) or not request.path.startswith("/api/"):
            return self.get_response(request)

        user = getattr(request, "user", None)
        if user and user.is_authenticated and user.tenant_id:
            t = user.tenant
            expired = t.expires_on is not None and t.expires_on < datetime.date.today()
            if t.is_suspended or expired:
                return JsonResponse(
                    {"error": "Your subscription is unpaid or expired. Please renew to continue.",
                     "code": "subscription_required"},
                    status=403,
                )
        return self.get_response(request)