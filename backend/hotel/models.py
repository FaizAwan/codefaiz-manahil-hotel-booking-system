"""
Database models. Every business table has a tenant_id (ForeignKey to Tenant)
so one hotel can never read another hotel's rows.
"""
from django.contrib.auth.models import AbstractUser
from django.contrib.postgres.constraints import ExclusionConstraint
from django.contrib.postgres.fields import DateRangeField, RangeOperators
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q


class Tenant(models.Model):
    """One hotel / business that subscribes to the platform.
    expires_on is None until the first payment is confirmed."""
    name = models.CharField(max_length=150)
    email = models.EmailField(unique=True)
    plan = models.CharField(max_length=50, default="Pro")
    monthly_fee = models.DecimalField(max_digits=10, decimal_places=2, default=6000)
    expires_on = models.DateField(null=True, blank=True)
    is_suspended = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name


class User(AbstractUser):
    """Login account. Super admins have tenant=None; others belong to a tenant."""
    ROLE_CHOICES = [
        ("super_admin", "Super Admin"),
        ("receptionist", "Receptionist"),
        ("housekeeping", "Housekeeping"),
        ("guest", "Guest"),
    ]
    tenant = models.ForeignKey(Tenant, null=True, blank=True, on_delete=models.CASCADE, related_name="users")
    role = models.CharField(max_length=20, choices=ROLE_CHOICES, default="guest")


class Subscription(models.Model):
    """A monthly payment made by a tenant (online or bank transfer).
    Online methods become PAID only after a verified gateway callback.
    Bank transfers become PAID only after super admin approval."""
    METHOD_CHOICES = [("jazzcash", "JazzCash"), ("easypaisa", "EasyPaisa"), ("card", "Card"), ("bank", "Bank Transfer")]
    STATUS_CHOICES = [("PENDING", "Pending"), ("PAID", "Paid"), ("FAILED", "Failed")]
    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, related_name="subscriptions")
    amount = models.DecimalField(max_digits=10, decimal_places=2, default=6000)
    method = models.CharField(max_length=20, choices=METHOD_CHOICES)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default="PENDING")
    period_start = models.DateField()
    period_end = models.DateField()
    created_at = models.DateTimeField(auto_now_add=True)


class Room(models.Model):
    CLEANING_CHOICES = [("Clean", "Clean"), ("Dirty", "Dirty")]
    # Room.status tracks occupancy: available, occupied (checked in) or maintenance
    STATUS_CHOICES = [("available", "Available"), ("occupied", "Occupied"), ("maintenance", "Maintenance")]
    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, related_name="rooms")
    number = models.CharField(max_length=10)
    bed_type = models.CharField(max_length=30, default="Double Beds")
    capacity = models.PositiveSmallIntegerField(default=2)
    price = models.DecimalField(max_digits=10, decimal_places=2)
    cleaning = models.CharField(max_length=10, default="Clean", choices=CLEANING_CHOICES)
    status = models.CharField(max_length=12, default="available", choices=STATUS_CHOICES)

    class Meta:
        unique_together = ("tenant", "number")

    def __str__(self):
        return f"Room {self.number}"


class Guest(models.Model):
    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, related_name="guests")
    name = models.CharField(max_length=120)
    phone = models.CharField(max_length=30, blank=True)
    email = models.EmailField(blank=True)

    def __str__(self):
        return self.name


class Booking(models.Model):
    STATUS_CHOICES = [("CONFIRMED", "Confirmed"), ("CHECKED_IN", "Checked In"),
                      ("CHECKED_OUT", "Checked Out"), ("CANCELLED", "Cancelled")]
    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, related_name="bookings")
    room = models.ForeignKey(Room, on_delete=models.CASCADE, related_name="bookings")
    guest = models.ForeignKey(Guest, on_delete=models.CASCADE, related_name="bookings")
    check_in = models.DateField()
    check_out = models.DateField()
    # The stay as a date range. [check_in, check_out) means the night of check_out is free.
    stay = DateRangeField(editable=False, null=True)
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default="CONFIRMED")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(fields=["tenant", "check_in"], name="booking_tenant_checkin_idx"),
        ]
        constraints = [
            # DATABASE-LEVEL RULE: the same room can never have two overlapping stays
            # (ignoring cancelled bookings). PostgreSQL enforces this for every insert/update.
            ExclusionConstraint(
                name="no_overlapping_room_bookings",
                expressions=[("room", RangeOperators.EQUAL), ("stay", RangeOperators.OVERLAPS)],
                condition=~Q(status="CANCELLED"),
            ),
        ]

    def clean(self):
        if self.check_out and self.check_in and self.check_out <= self.check_in:
            raise ValidationError("Check-out must be after check-in.")

    def save(self, *args, **kwargs):
        from psycopg.types.range import DateRange
        self.stay = DateRange(self.check_in, self.check_out, "[)")
        super().save(*args, **kwargs)


class RoomService(models.Model):
    STATUS_CHOICES = [("PENDING", "Pending"), ("DONE", "Done")]
    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, related_name="services")
    room = models.ForeignKey(Room, on_delete=models.CASCADE, related_name="services")
    service_type = models.CharField(max_length=80)
    notes = models.TextField(blank=True)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default="PENDING")
    created_at = models.DateTimeField(auto_now_add=True)


class Payment(models.Model):
    STATUS_CHOICES = [("PAID", "Paid"), ("PENDING", "Pending")]
    METHOD_CHOICES = [("Cash", "Cash"), ("Card", "Card"), ("JazzCash", "JazzCash"),
                      ("EasyPaisa", "EasyPaisa"), ("Bank Transfer", "Bank Transfer")]
    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, related_name="payments")
    booking = models.ForeignKey(Booking, on_delete=models.CASCADE, related_name="payments")
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    method = models.CharField(max_length=20, default="Cash", choices=METHOD_CHOICES)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default="PAID")
    paid_on = models.DateField()


class ContactMessage(models.Model):
    """Saved from the public Contact Us form."""
    name = models.CharField(max_length=120)
    email = models.EmailField()
    subject = models.CharField(max_length=40, blank=True)
    message = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)