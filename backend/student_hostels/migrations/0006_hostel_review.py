import django.db.models.deletion  # noqa: F401
from django.db import migrations, models


def approve_existing(apps, schema_editor):
    """Hostels that were already live before review existed stay live."""
    apps.get_model("student_hostels", "StudentHostel").objects.update(verified=True)


class Migration(migrations.Migration):

    dependencies = [
        ("student_hostels", "0005_hostel_listed_by"),
    ]

    operations = [
        migrations.AddField(
            model_name="studenthostel",
            name="verified",
            field=models.BooleanField(default=False),
        ),
        migrations.RunPython(approve_existing, migrations.RunPython.noop),
    ]
