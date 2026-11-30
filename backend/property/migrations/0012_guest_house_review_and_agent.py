import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


def approve_existing(apps, schema_editor):
    """Guest houses that were already live before review existed stay live."""
    apps.get_model("property", "GuestHouseLodge").objects.update(verified=True)


class Migration(migrations.Migration):

    dependencies = [
        ("property", "0011_unlisted_by_owner"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.AddField(
            model_name="guesthouselodge",
            name="verified",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="guesthouselodge",
            name="listed_by",
            field=models.ForeignKey(
                blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL,
                related_name="guest_houses_listed_for_landlords", to=settings.AUTH_USER_MODEL,
            ),
        ),
        migrations.RunPython(approve_existing, migrations.RunPython.noop),
    ]
