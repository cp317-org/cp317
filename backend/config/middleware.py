from django.utils.cache import add_never_cache_headers


class PrivateResponseMiddleware:
    """Keep API data and session cookies out of browser and proxy caches."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        if request.path == "/api" or request.path.startswith(("/api/", "/admin/")):
            add_never_cache_headers(response)
        return response
