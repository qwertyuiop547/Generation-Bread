import os

from django.conf import settings
from django.core.asgi import get_asgi_application
from channels.routing import ProtocolTypeRouter, URLRouter
from channels.security.websocket import OriginValidator

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'spylt_backend.settings')

django_asgi_app = get_asgi_application()

import accounts.routing
from accounts.ws_auth import JwtAuthMiddlewareStack

_ws_allowed_origins = list(
    dict.fromkeys(
        [
            *getattr(settings, "CORS_ALLOWED_ORIGINS", []),
            *(
                f"https://{h}"
                for h in getattr(settings, "ALLOWED_HOSTS", [])
                if h and h != "*" and not h.startswith(".")
            ),
            *(
                f"http://{h}"
                for h in getattr(settings, "ALLOWED_HOSTS", [])
                if h and h != "*" and not h.startswith(".")
            ),
        ]
    )
)

application = ProtocolTypeRouter({
    "http": django_asgi_app,
    "websocket": OriginValidator(
        JwtAuthMiddlewareStack(
            URLRouter(
                accounts.routing.websocket_urlpatterns
            )
        ),
        _ws_allowed_origins,
    ),
})
