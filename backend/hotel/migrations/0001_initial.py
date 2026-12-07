# Generated initial schema. Run `python manage.py makemigrations hotel` if you change models.
import django.contrib.postgres.constraints
import django.contrib.postgres.fields.ranges
import django.db.models.deletion
import django.contrib.auth.models
import django.contrib.auth.validators
import django.utils.timezone
from django.db import migrations, models
import django.contrib.postgres.operations


class Migration(migrations.Migration):
    initial = True
    dependencies = [("auth", "0012_alter_user_first_name_max_length")]

    operations = [
        django.contrib.postgres.operations.BtreeGistExtension(),
        migrations.CreateModel(
            name="Tenant",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False)),
                ("name", models.CharField(max_length=150)),
                ("email", models.EmailField(max_length=254, unique=True)),
                ("plan", models.CharField(default="Pro", max_length=50)),
                ("monthly_fee", models.DecimalField(decimal_places=2, default=6000, max_digits=10)),
                ("expires_on", models.DateField(blank=True, null=True)),
                ("is_suspended", models.BooleanField(default=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
            ],
        ),
        migrations.CreateModel(
            name="User",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False)),
                ("password", models.CharField(max_length=128)),
                ("last_login", models.DateTimeField(blank=True, null=True)),
                ("is_superuser", models.BooleanField(default=False)),
                ("username", models.CharField(max_length=150, unique=True)),
                ("first_name", models.CharField(blank=True, max_length=150)),
                ("last_name", models.CharField(blank=True, max_length=150)),
                ("email", models.EmailField(blank=True, max_length=254)),
                ("is_staff", models.BooleanField(default=False)),
                ("is_active", models.BooleanField(default=True)),
                ("date_joined", models.DateTimeField(default=django.utils.timezone.now)),
                ("role", models.CharField(choices=[("super_admin", "Super Admin"), ("receptionist", "Receptionist"), ("housekeeping", "Housekeeping"), ("guest", "Guest")], default="guest", max_length=20)),
                ("groups", models.ManyToManyField(blank=True, to="auth.group")),
                ("user_permissions", models.ManyToManyField(blank=True, to="auth.permission")),
                ("tenant", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.CASCADE, related_name="users", to="hotel.tenant")),
            ],
            options={"abstract": False},
            managers=[("objects", django.contrib.auth.models.UserManager())],
        ),
        migrations.CreateModel(
            name="Subscription",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False)),
                ("amount", models.DecimalField(decimal_places=2, default=6000, max_digits=10)),
                ("method", models.CharField(choices=[("jazzcash", "JazzCash"), ("easypaisa", "EasyPaisa"), ("card", "Card"), ("bank", "Bank Transfer")], max_length=20)),
                ("status", models.CharField(choices=[("PENDING", "Pending"), ("PAID", "Paid"), ("FAILED", "Failed")], default="PENDING", max_length=10)),
                ("period_start", models.DateField()),
                ("period_end", models.DateField()),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("tenant", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="subscriptions", to="hotel.tenant")),
            ],
        ),
        migrations.CreateModel(
            name="Room",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False)),
                ("number", models.CharField(max_length=10)),
                ("bed_type", models.CharField(default="Double Beds", max_length=30)),
                ("capacity", models.PositiveSmallIntegerField(default=2)),
                ("price", models.DecimalField(decimal_places=2, max_digits=10)),
                ("cleaning", models.CharField(choices=[("Clean", "Clean"), ("Dirty", "Dirty")], default="Clean", max_length=10)),
                ("tenant", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="rooms", to="hotel.tenant")),
            ],
            options={"unique_together": {("tenant", "number")}},
        ),
        migrations.CreateModel(
            name="Guest",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False)),
                ("name", models.CharField(max_length=120)),
                ("phone", models.CharField(blank=True, max_length=30)),
                ("email", models.EmailField(blank=True, max_length=254)),
                ("tenant", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="guests", to="hotel.tenant")),
            ],
        ),
        migrations.CreateModel(
            name="Booking",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False)),
                ("check_in", models.DateField()),
                ("check_out", models.DateField()),
                ("stay", django.contrib.postgres.fields.ranges.DateRangeField(editable=False, null=True)),
                ("status", models.CharField(choices=[("CONFIRMED", "Confirmed"), ("CHECKED_IN", "Checked In"), ("CHECKED_OUT", "Checked Out"), ("CANCELLED", "Cancelled")], default="CONFIRMED", max_length=12)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("guest", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="bookings", to="hotel.guest")),
                ("room", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="bookings", to="hotel.room")),
                ("tenant", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="bookings", to="hotel.tenant")),
            ],
            options={"constraints": [
                django.contrib.postgres.constraints.ExclusionConstraint(
                    name="no_overlapping_room_bookings",
                    expressions=[("room", "="), ("stay", "&&")],
                    condition=~models.Q(status="CANCELLED"),
                )
            ]},
        ),
        migrations.CreateModel(
            name="RoomService",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False)),
                ("service_type", models.CharField(max_length=80)),
                ("notes", models.TextField(blank=True)),
                ("status", models.CharField(choices=[("PENDING", "Pending"), ("DONE", "Done")], default="PENDING", max_length=10)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("room", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="services", to="hotel.room")),
                ("tenant", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="services", to="hotel.tenant")),
            ],
        ),
        migrations.CreateModel(
            name="Payment",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False)),
                ("amount", models.DecimalField(decimal_places=2, max_digits=10)),
                ("method", models.CharField(default="Cash", max_length=20)),
                ("status", models.CharField(choices=[("PAID", "Paid"), ("PENDING", "Pending")], default="PAID", max_length=10)),
                ("paid_on", models.DateField()),
                ("booking", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="payments", to="hotel.booking")),
                ("tenant", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="payments", to="hotel.tenant")),
            ],
        ),
        migrations.CreateModel(
            name="ContactMessage",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False)),
                ("name", models.CharField(max_length=120)),
                ("email", models.EmailField(max_length=254)),
                ("subject", models.CharField(blank=True, max_length=40)),
                ("message", models.TextField()),
                ("created_at", models.DateTimeField(auto_now_add=True)),
            ],
        ),
    ]