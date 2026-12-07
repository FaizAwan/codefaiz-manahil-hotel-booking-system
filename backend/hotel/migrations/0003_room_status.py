# Adds Room.status (available / occupied / maintenance) and tidies choice lists.
# Safe on existing data: the new column gets a default of "available".
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("hotel", "0002_booking_stay_index")]

    operations = [
        migrations.AddField(
            model_name="room",
            name="status",
            field=models.CharField(
                max_length=12, default="available",
                choices=[("available", "Available"), ("occupied", "Occupied"), ("maintenance", "Maintenance")],
            ),
        ),
    ]