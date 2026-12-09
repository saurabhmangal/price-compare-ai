#!/bin/sh
# macOS / Linux: install the Price Compare AI helper. Extra arguments go to install.py
# (for example --claude /path/to/claude, --extension-id ID, --uninstall).
cd "$(dirname "$0")" || exit 1
PY="$(command -v python3 || true)"
if [ -z "$PY" ]; then
  echo "Python 3 is needed. macOS: run 'xcode-select --install' or install it from python.org. Linux: install python3."
  exit 1
fi
exec "$PY" install.py "$@"
