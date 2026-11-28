from rest_framework.throttling import AnonRateThrottle, UserRateThrottle


class AIBurstThrottle(UserRateThrottle):
    scope = "ai_burst"


class AIHourlyThrottle(UserRateThrottle):
    scope = "ai_hourly"


class LoginThrottle(AnonRateThrottle):
    scope = "login"

    def get_cache_key(self, request, view):
        # Include attempts made with an existing session as well as anonymous ones.
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}

class APIKeyCreateThrottle(UserRateThrottle):
    scope = "api_key_create"


class ChatGPTConnectThrottle(UserRateThrottle):
    scope = "chatgpt_connect"


class ChatGPTPairThrottle(UserRateThrottle):
    scope = "chatgpt_pair"
