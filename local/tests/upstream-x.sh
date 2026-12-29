#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD/tests/xvfb"
if [[ ! -x "$root/usr/bin/Xvfb" || ! -x "$root/usr/bin/xauth" ]]; then
  mkdir -m700 -p "$root"
  while read -r name hash url; do
    case $name in xorg-server-xvfb|libxmu|xorg-xauth) ;; *) continue;; esac
    [[ $url == https://* && $hash =~ ^[0-9a-f]{64}$ ]]
    archive="$root/${url##*/}"
    curl -fsSL --max-time 60 --retry 2 -o "$archive" "$url"
    echo "$hash  $archive" |sha256sum --check -
    bsdtar -xf "$archive" -C "$root" usr
  done < <(pacman -Sp --print-format '%n %h %l' xorg-server-xvfb)
fi
cd ..
bwrap --die-with-parent --new-session --unshare-all --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --ro-bind /etc /etc --dev /dev --proc /proc --tmpfs /tmp --dir /work --ro-bind "$PWD" /work --ro-bind "$root/usr" /xvfb --chdir /work --clearenv --setenv LANG C.UTF-8 --setenv HOME /tmp/home --setenv PATH /xvfb/bin:/usr/bin:/bin --setenv LD_LIBRARY_PATH /xvfb/lib --setenv CI true --setenv npm_config_offline true --setenv XDG_RUNTIME_DIR /tmp/runtime /usr/bin/bash -c 'set -eu; mkdir -m700 /tmp/home /tmp/runtime; dbus-run-session -- xvfb-run -a timeout 90 npm run smoke'
