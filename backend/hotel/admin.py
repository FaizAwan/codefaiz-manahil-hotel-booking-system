from django.contrib import admin

from .models import Booking, ContactMessage, Guest, Payment, Room, RoomService, Subscription, Tenant, User

for model in [Tenant, User, Subscription, Room, Guest, Booking, RoomService, Payment, ContactMessage]:
    admin.site.register(model)