import os

# Importing the package runs landrush/__init__.py, which refuses to boot
# without SECRET_KEY (unless FLASK_DEBUG is set). The game-rules tests only
# touch model/field, but importing them pulls in the package, so give it a
# throwaway key.
os.environ.setdefault("SECRET_KEY", "test")
