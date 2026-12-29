#!/usr/bin/bash
# Only inside run.sh's networkless namespace with /sandbox as a fresh home.
set -euo pipefail
[[ $HOME == /sandbox && $XDG_RUNTIME_DIR == /run/w && ! -d /home && ! -d /run/user &&
   -z ${DBUS_SESSION_BUS_ADDRESS:-} && -z ${AT_SPI_BUS_ADDRESS:-} &&
   -S /run/w/wayland-8 && -f /check/inner.sh && ! -e /etc/machine-id ]]
dbus-uuidgen >/etc/machine-id
unset NO_AT_BRIDGE
export ACCESSIBILITY_ENABLED=1 GTK_MODULES=atk-bridge
exec 3>&2
exec dbus-run-session -- /usr/bin/bash -ec '
  gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus \
    --method org.freedesktop.DBus.Properties.Set org.a11y.Status IsEnabled "<true>" >/dev/null
  exec "$@" 2>&3 3>&-
' _ "$@" 2>/tmp/a11y-lab.log

