"""Helpers that check the logged-in user's role and tenant on every request."""
from functools import wraps

from django.http import JsonResponse


def api_login_required(roles=None):
    """Decorator: user must be logged in and (optionally) have one of the roles."""
    def decorator(view):
        @wraps(view)
        def wrapper(request, *args, **kwargs):
            u = request.user
            if not u.is_authenticated:
                return JsonResponse({"error": "Please login first."}, status=401)
            if roles and u.role not in roles:
                return JsonResponse({"error": "You do not have permission for this."}, status=403)
            return view(request, *args, **kwargs)
        return wrapper
    return decorator


def tenant_of(request):
    """Return the tenant of the logged-in user (never trusts the client)."""
    return request.user.tenant