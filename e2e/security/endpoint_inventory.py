"""Run with the BACKEND's Python (it imports the app). Prints every HTTP route as JSON: method, path, whether it
requires a signed-in user / a reviewer, and whether its handler calls the rate limiter.

The caller sets DATABASE_URL / SECRET_KEY to throwaway values, so importing the app touches no real data.
"""

import inspect
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))

from fastapi.routing import APIRoute  # noqa: E402

try:
    from fastapi.routing import _iter_routes_with_context  # noqa: E402
except ImportError:
    _iter_routes_with_context = None

from app.api.deps import get_current_user, get_reviewer  # noqa: E402
from app.main import app  # noqa: E402


def calls(dependant) -> set:
    if dependant is None:
        return set()
    found = {dependant.call}
    for d in dependant.dependencies:
        found |= calls(d)
    return found


def iter_api_routes(routes):
    if _iter_routes_with_context is not None:
        for route, ctx in _iter_routes_with_context(routes):
            if isinstance(route, APIRoute):
                path = ctx.path if ctx is not None else route.path
                dependant = ctx.dependant if ctx is not None and ctx.dependant is not None else route.dependant
                yield route, path, dependant
    else:
        for route in routes:
            if isinstance(route, APIRoute):
                yield route, route.path, route.dependant


rows = []
for route, path, dependant in iter_api_routes(app.routes):
    deps = calls(dependant)
    try:
        source = inspect.getsource(route.endpoint)
    except (OSError, TypeError):
        source = ""
    for method in sorted(route.methods or ()):
        rows.append({
            "method": method, "path": path, "handler": f"{route.endpoint.__module__}.{route.endpoint.__name__}",
            "auth": get_current_user in deps, "reviewer": get_reviewer in deps,
            "rate_limited": "enforce(" in source, "file": inspect.getsourcefile(route.endpoint) or "",
            "line": inspect.getsourcelines(route.endpoint)[1] if source else 0,
        })
print(json.dumps(rows))
