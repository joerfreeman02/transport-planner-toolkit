"""Change only named environment keys in tests, preserving inherited Git configuration."""
from contextlib import contextmanager
import os


@contextmanager
def scoped_environment(values):
    missing = object()
    previous = {key: os.environ.get(key, missing) for key in values}
    try:
        os.environ.update(values)
        yield
    finally:
        for key, value in previous.items():
            if value is missing:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
