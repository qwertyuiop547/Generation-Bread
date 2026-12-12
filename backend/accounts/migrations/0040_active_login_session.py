import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('accounts', '0039_order_delivery_address')]

    operations = [
        migrations.CreateModel(
            name='ActiveLoginSession',
            fields=[
                ('session_key', models.CharField(max_length=32)),
                ('expires_at', models.DateTimeField()),
                ('user', models.OneToOneField(
                    primary_key=True,
                    serialize=False,
                    on_delete=django.db.models.deletion.CASCADE,
                    to=settings.AUTH_USER_MODEL,
                )),
            ],
        ),
    ]
