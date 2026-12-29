#!/usr/bin/env bash
set -euo pipefail
[[ "$PWD" == /opt/opensky/local && $HOME == /sandbox && $XDG_RUNTIME_DIR == /run/w &&
   ! -e /dev/input && ! -e /dev/dri/card0 && ! -e /run/user && ! -e /home &&
   ! -e /opt/llama-b13520 && ! -e /opt/omlx-fast && ! -e /tools/opensky &&
   -f /check/inner.sh && -n $HYPRLAND_INSTANCE_SIGNATURE &&
   -n $WAYLAND_DISPLAY && $WAYLAND_DISPLAY != wayland-8 && $DISPLAY =~ ^:[0-9]+$ ]]
ip -j addr | jq -e 'map(.ifname)==["lo"]' >/dev/null
hyprctl -j clients | jq -e 'length==0' >/dev/null
hyprctl -j monitors | jq -e 'length==1 and .[0].name=="WAYLAND-1" and .[0].width==3456 and .[0].height==2234 and .[0].scale==2' >/dev/null
[[ $1 == 1 || $1 == 2 ]]
export OPENSKY_PRIVATE_LAB=yes BENCH_SCALE=$1 GDK_SCALE=$1
width=$((1280*$1))
height=$((800*$1))
hyprctl eval "hl.monitor({output='WAYLAND-1',mode='${width}x${height}',position='auto',scale=$1})"
hyprctl eval 'hl.config({misc={disable_hyprland_logo=true,disable_splash_rendering=true,background_color=0xff141414}})'
hyprctl eval 'hl.window_rule({name="green-test",match={title="^Synthetic green fixture$"},float=true,border_size=0,no_shadow=true,no_blur=true,rounding=0,move={43,157},size={150,150}})'
sleep .45
hyprctl -j monitors | jq -e "length==1 and .[0].width==$width and .[0].height==$height and .[0].scale==$1" >/dev/null
extra=()
case "${2:-}" in '') ;; --shift-title) extra+=(--shift-title) ;; *) exit 2 ;; esac
exec /electron/electron --disable-gpu --ozone-platform=x11 --force-device-scale-factor="$1" --user-data-dir=/tmp/opensky-target-bench tests/geometry-bench/measure.cjs "${extra[@]}"
