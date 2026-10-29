"""Wait for readiness during Compose startup, then exit; never poll after success."""

import json
import time
from urllib.error import URLError
from urllib.request import urlopen


def wait_for_api(url="http://backend:8000/api/health/", attempts=30):
    for attempt in range(attempts):
        try:
            with urlopen(url, timeout=3) as response:
                if json.load(response) == {"status": "ok", "database": "ok"}:
                    return
        except (URLError, OSError, ValueError):
            pass
        if attempt + 1 < attempts:
            time.sleep(2)
    raise SystemExit("API did not become ready during startup. Check backend logs.")


if __name__ == "__main__":
    wait_for_api()
    print("API ready. Startup check complete; no ongoing polling.")
