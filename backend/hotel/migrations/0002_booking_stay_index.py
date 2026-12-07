# Adds an index for fast date lookups on bookings (tenant + check_in).
# Applied after 0001_initial, so existing databases are updated safely.
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("hotel", "0001_initial")]

    operations = [
        migrations.AddIndex(
            model_name="booking",
            index=models.Index(fields=["tenant", "check_in"], name="booking_tenant_checkin_idx"),
        ),
    ]