from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("pii", "0001_initial")]

    operations = [
        migrations.AddField(
            model_name="identity",
            name="avatar",
            field=models.TextField(blank=True, default=""),
        ),
    ]
