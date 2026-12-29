/* Move-only Wayland virtual pointer for a confirmed destination, on whichever screen that is. */
#include <stdint.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <wayland-client.h>
#include "pointer.h"
#include "output.h"

static struct zwlr_virtual_pointer_manager_v1 *pointer_manager;
static struct zxdg_output_manager_v1 *output_manager;
enum { SCREENS = 16 };
static struct screen { struct wl_output *output; int32_t left, top, width, height; bool known; } screens[SCREENS];
static struct wl_seat *seat;
static int32_t left, top, width, height;
static int outputs, seats;
static bool removed;

static void global(void *data, struct wl_registry *registry, uint32_t id,
                   const char *interface, uint32_t version) {
    if (!strcmp(interface, "zwlr_virtual_pointer_manager_v1"))
        pointer_manager = wl_registry_bind(registry,id,&zwlr_virtual_pointer_manager_v1_interface,version < 2 ? version : 2);
    if (!strcmp(interface, "zxdg_output_manager_v1"))
        output_manager = wl_registry_bind(registry,id,&zxdg_output_manager_v1_interface,1);
    if (!strcmp(interface,"wl_output")) {
        if (outputs < SCREENS) screens[outputs].output = wl_registry_bind(registry, id, &wl_output_interface, 1);
        outputs++;
    }
    if (!strcmp(interface,"wl_seat")) {
        seat = wl_registry_bind(registry,id,&wl_seat_interface,1);
        seats++;
    }
}

static void lost(void *data, struct wl_registry *registry, uint32_t id) { removed=true; }
static void position(void *data, struct zxdg_output_v1 *o, int32_t x, int32_t y) {
    struct screen *s = data;
    s->left = x; s->top = y; s->known = true;
}
static void size(void *data, struct zxdg_output_v1 *o, int32_t w, int32_t h) {
    struct screen *s = data;
    s->width = w; s->height = h;
}
static void done(void *data, struct zxdg_output_v1 *o) {}

static const struct zxdg_output_v1_listener layout = {
    .logical_position = position, .logical_size = size, .done = done};
static void measure(void) {
    for (int i = 0; i < outputs; i++)
        zxdg_output_v1_add_listener(zxdg_output_manager_v1_get_xdg_output(output_manager, screens[i].output), &layout, &screens[i]);
}
/* The screen that a place is on. */
static struct screen *under(int32_t x, int32_t y) {
    for (int i = 0; i < outputs; i++) {
        struct screen *s = &screens[i];
        if (s->known && x >= s->left && y >= s->top && x < s->left + s->width && y < s->top + s->height) return s;
    }
    return NULL;
}

static int32_t coordinate(const char *s) {
    char *end;
    long n=strtol(s,&end,10);
    if (!*s || *end || n < INT32_MIN || n > INT32_MAX) exit(2);
    return (int32_t)n;
}

int main(int argc,char **argv) {
    if (argc!=3) { fputs("usage: move X Y\n",stderr); return 2; }
    int64_t x=coordinate(argv[1]), y=coordinate(argv[2]);
    struct wl_display *display=wl_display_connect(NULL);
    if (!display) return 3;
    struct wl_registry *registry=wl_display_get_registry(display);
    const struct wl_registry_listener reg={global,lost};
    wl_registry_add_listener(registry,&reg,NULL);
    if (wl_display_roundtrip(display)<0 || !pointer_manager || !output_manager ||
        !outputs || outputs>SCREENS || seats!=1 || removed) return 4;
    const int found=outputs;
    measure();
    if (wl_display_roundtrip(display)<0 || outputs!=found || seats!=1 || removed) return 5;
    struct screen *on=under(x,y);
    if (!on) return 6;
    /* One screen is the whole desktop. With several, the place is told on its own. */
    if (outputs>1 && wl_proxy_get_version((struct wl_proxy *)pointer_manager)<2) return 4;
    struct zwlr_virtual_pointer_v1 *pointer=outputs==1 ?
        zwlr_virtual_pointer_manager_v1_create_virtual_pointer(pointer_manager,seat) :
        zwlr_virtual_pointer_manager_v1_create_virtual_pointer_with_output(pointer_manager,seat,on->output);
    left=on->left; top=on->top; width=on->width; height=on->height;
    x-=left; y-=top;
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC,&ts);
    uint32_t ms=ts.tv_sec*1000+ts.tv_nsec/1000000;
    /* Send the centre of the logical pixel. Fractional coordinates at the
       left/top edge can truncate to the preceding pixel after scaling. */
    zwlr_virtual_pointer_v1_motion_absolute(pointer,ms,2*x+1,2*y+1,
        2u*(uint32_t)width,2u*(uint32_t)height);
    zwlr_virtual_pointer_v1_frame(pointer);
    if (wl_display_roundtrip(display)<0 || outputs!=found || seats!=1 || removed) return 7;
    zwlr_virtual_pointer_v1_destroy(pointer);
    wl_display_disconnect(display);
    return 0;
}
