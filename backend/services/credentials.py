"""
services.credentials — a technician's private credential documents (photos of an ID card, diploma or licence).

They are stored outside the publicly served MEDIA_ROOT. The API gives the technician and admins short-lived signed links
to view them; nobody else is ever given one, and the public directory never lists them.
"""
from django.conf import settings
from django.core import signing
from django.core.files.base import ContentFile

TOKEN_SALT = "services.technician-credential"
TOKEN_MAX_AGE_SECONDS = 10 * 60
MAX_CREDENTIALS = 10
ALLOWED_TYPES = {"image/jpeg", "image/png", "image/webp"}
MAX_BYTES = 10 * 1024 * 1024


class CredentialError(Exception):
    pass


def add_credential(profile, file):
    """Checks the upload really is a photo (metadata such as GPS is stripped) and keeps it privately."""
    from uploads.services import UnsupportedMediaTypeError, inspect_and_clean

    from .models import TechnicianCredentialFile

    if file.content_type not in ALLOWED_TYPES:
        raise CredentialError("Upload a JPG, PNG or WebP photo of your document.")
    if file.size > MAX_BYTES:
        raise CredentialError(f"That file is {file.size // 1024 // 1024} MB. The limit is {MAX_BYTES // 1024 // 1024} MB.")
    if profile.credential_files.count() >= MAX_CREDENTIALS:
        raise CredentialError(f"You can keep at most {MAX_CREDENTIALS} documents. Remove one first.")
    try:
        cleaned = inspect_and_clean(file)
    except UnsupportedMediaTypeError as e:
        raise CredentialError(str(e))
    cleaned.seek(0)
    credential = TechnicianCredentialFile(profile=profile, content_type=file.content_type)
    credential.file.save("document", ContentFile(cleaned.read()), save=False)
    credential.save()
    return credential


def remove_credential(profile, credential_id) -> bool:
    from django.core.exceptions import ValidationError

    try:
        credential = profile.credential_files.filter(pk=credential_id).first()
    except (ValidationError, ValueError):
        return False
    if credential is None:
        return False
    credential.delete()
    return True


def make_link(credential) -> str:
    """A link that shows this one file for ten minutes; only handed to the technician and to admins."""
    token = signing.dumps({"f": str(credential.pk)}, salt=TOKEN_SALT)
    return f"{settings.BACKEND_BASE_URL.rstrip('/')}/api/technician-credential-file/?token={token}"


def credential_for_token(token: str):
    """The credential a valid, unexpired link points at, or None."""
    from django.core.exceptions import ValidationError

    from .models import TechnicianCredentialFile

    try:
        data = signing.loads(token or "", salt=TOKEN_SALT, max_age=TOKEN_MAX_AGE_SECONDS)
        return TechnicianCredentialFile.objects.filter(pk=data["f"]).first()
    except (signing.BadSignature, KeyError, ValidationError, ValueError):
        return None


def has_credentials(profile) -> bool:
    """Documents an admin can review: private files, or links saved before documents were kept privately."""
    return bool(profile.credential_urls) or profile.credential_files.exists()
