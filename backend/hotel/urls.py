from django.urls import path

from . import admin_views, auth_views, crud_views

urlpatterns = [
    # Auth & public
    path("auth/csrf/", auth_views.csrf),
    path("auth/login/", auth_views.login_view),
    path("auth/logout/", auth_views.logout_view),
    path("auth/signup/", auth_views.signup_view),
    path("contact/", auth_views.contact_view),

    # Tenant-scoped CRUD (receptionist, housekeeping, guest)
    path("dashboard/", crud_views.dashboard),
    path("rooms/", crud_views.rooms),
    path("rooms/<int:pk>/", crud_views.room_detail),
    path("guests/", crud_views.guests),
    path("guests/<int:pk>/", crud_views.guest_detail),
    path("bookings/", crud_views.bookings),
    path("bookings/<int:pk>/", crud_views.booking_detail),
    path("bookings/<int:pk>/bill/", crud_views.bill),
    path("services/", crud_views.services),
    path("services/<int:pk>/", crud_views.service_detail),
    path("payments/", crud_views.payments),
    path("payments/<int:pk>/", crud_views.payment_detail),

    # Super admin
    path("admin/tenants/", admin_views.tenants),
    path("admin/tenants/toggle/", admin_views.toggle_tenant),
    path("admin/subscriptions/", admin_views.subscriptions),
    path("admin/subscriptions/approve/", admin_views.approve_subscription),
]