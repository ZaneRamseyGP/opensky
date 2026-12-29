#!/bin/bash
set -eu
ulimit -c 0
[[ $HOME == /sandbox && ! -e /dev/input && ! -e /dev/dri/card0 && ! -e /run/user && ! -e /home && -z ${WAYLAND_DISPLAY:-} && -z ${DISPLAY:-} ]]
echo 'private:x:1000:1000:private:/sandbox:/bin/bash' > /etc/passwd
mkdir -m700 /run/w
export WESTON_MODULE_MAP="headless-backend.so=/check/local/usr/lib/libweston-15/headless-backend.so;gl-renderer.so=/check/local/usr/lib/libweston-15/gl-renderer.so;kiosk-shell.so=/check/local/usr/lib/weston/kiosk-shell.so" WESTON_DATA_DIR=/check/local/usr/share/weston
weston --no-config --backend=headless --width=3456 --height=2234 --fake-seat --renderer=gl --shell=kiosk --socket=wayland-8 >wlog 2>&1 &
wpid=$!
for i in {1..35};do
   [[ -S /run/w/wayland-8 ]] && break
   kill -0 "$wpid" 2>/dev/null||break
   sleep .1
done
if [[ ! -S /run/w/wayland-8 ]];then tail -28 wlog;exit 1;fi
grep -iE 'renderer|dma|GL vendor' wlog|tail -8
export WAYLAND_DISPLAY=wayland-8
LD_LIBRARY_PATH=/check/local/aq:$LD_LIBRARY_PATH Hyprland -c /check/conf.lua >log 2>&1 &
pid=$!
for i in {1..60};do
   [[ -s /run/w/session ]] && break
   kill -0 "$pid" 2>/dev/null||break
   sleep .1
done
if [[ ! -s /run/w/session ]]; then 
   grep -E 'xdg_wm_base|wl_seat|zwp_linux_dmabuf|[Ee]rror' log|tail -10
   tail -14 log;exit 1
fi
read -r HYPRLAND_INSTANCE_SIGNATURE DISPLAY WAYLAND_DISPLAY < /run/w/session
export HYPRLAND_INSTANCE_SIGNATURE DISPLAY WAYLAND_DISPLAY
[[ -n $HYPRLAND_INSTANCE_SIGNATURE && $WAYLAND_DISPLAY != wayland-8 && -S /run/w/$WAYLAND_DISPLAY && $DISPLAY =~ ^:[0-9]+$ ]]
hyprctl -j monitors|jq 'map({name,width,height,scale})'
hyprctl configerrors
hyprctl -j monitors | jq -e 'length==1 and .[0].name=="WAYLAND-1" and .[0].width==3456 and .[0].height==2234 and .[0].scale==2' >/dev/null
# Direct headless startup produces a transient start-hyprland warning.
# Clear it before launching the fixture so it cannot expire mid-approval.
hyprctl dismissnotify
mkdir -p /sandbox/.local
ln -s /opt /sandbox/.local/opt
ln -s /tools /sandbox/.local/bin
if [[ -x /tools/opensky ]]; then
  mkdir -p /sandbox/.local/share/{muse-glimmer,voxtype/models}
  ln -s /opt/llama-b13520 /sandbox/.local/share/muse-glimmer/llama-b13520
  ln -s /opt/base.en.bin /sandbox/.local/share/voxtype/models/ggml-base.en.bin
  export NO_PROXY=127.0.0.1,localhost
fi
cd /opt/opensky/local
ln -s /py/bin/python3.13 benchmarks/venv/bin/python
printf 'home = /py/bin\ninclude-system-site-packages = false\n' > benchmarks/venv/pyvenv.cfg
export XDG_CURRENT_DESKTOP=Hyprland XDG_SESSION_DESKTOP=Hyprland
if [[ $# == 0 ]];then
    set -- /electron/electron --disable-gpu --ozone-platform=x11 --user-data-dir=/sandbox/el /check/mock.cjs
fi
exec "$@"
