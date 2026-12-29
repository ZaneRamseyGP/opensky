#!/bin/bash
set -eu
cd "$(dirname "$0")"
exec ../headless-test.sh env GIO_USE_VFS=local GDK_BACKEND=wayland NO_AT_BRIDGE=1 ../benchmarks/venv/bin/python -B test_capture.py
