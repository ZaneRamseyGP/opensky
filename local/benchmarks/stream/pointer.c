#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <linux/input-event-codes.h>
#include <wayland-client.h>
#include "wlr-virtual-pointer-unstable-v1-client-protocol.h"
static struct zwlr_virtual_pointer_manager_v1 *mgr;
static struct wl_seat *seat;
static void add(void *d, struct wl_registry *r, uint32_t n, const char *iface, uint32_t v) {
    if (!strcmp(iface,"zwlr_virtual_pointer_manager_v1"))
        mgr=wl_registry_bind(r,n,&zwlr_virtual_pointer_manager_v1_interface,1);
    if (!strcmp(iface,"wl_seat")) seat=wl_registry_bind(r,n,&wl_seat_interface,1);
}
static void removed(void *d, struct wl_registry *r, uint32_t n) {}
static uint32_t now(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC,&ts);
    return ts.tv_sec*1000+ts.tv_nsec/1000000;
}
int main(void) {
    const char *dir=getenv("XDG_RUNTIME_DIR"), *display=getenv("WAYLAND_DISPLAY");
    if (!dir || strncmp(dir,"/tmp/opensky-test.",18) || !display ||
        strncmp(display,"wayland-",8) || strchr(display,'/') || getenv("WAYLAND_SOCKET")) return 2;
    struct wl_display *d=wl_display_connect(NULL);
    if (!d) return 3;
    struct wl_registry *r=wl_display_get_registry(d);
    struct wl_registry_listener listener={add,removed};
    wl_registry_add_listener(r,&listener,NULL);
    if (wl_display_roundtrip(d)<0 || !mgr || !seat) return 4;
    struct zwlr_virtual_pointer_v1 *p=zwlr_virtual_pointer_manager_v1_create_virtual_pointer(mgr,seat);
    if (wl_display_roundtrip(d)<0) return 5;
    puts("ready"); fflush(stdout);
    int x,y;
    while (scanf("%d%d",&x,&y)==2) {
        if (x<0 || y<0 || x>=1280 || y>=800) continue;
        zwlr_virtual_pointer_v1_motion_absolute(p,now(),x,y,1280,800);
        zwlr_virtual_pointer_v1_frame(p);
        zwlr_virtual_pointer_v1_button(p,now(),BTN_LEFT,WL_POINTER_BUTTON_STATE_PRESSED);
        zwlr_virtual_pointer_v1_frame(p);
        zwlr_virtual_pointer_v1_button(p,now(),BTN_LEFT,WL_POINTER_BUTTON_STATE_RELEASED);
        zwlr_virtual_pointer_v1_frame(p);
        if (wl_display_roundtrip(d)<0) return 6;
    }
    wl_display_disconnect(d);
    return 0;
}
