/* One held Wayland virtual pointer for one reviewed drag: X1 Y1 to X2 Y2.
   It says one line at a time: "S" at the start, "M X Y" after each small move,
   "H" at the end, then "D" dropped or "B" went back. The caller answers "P" to
   press, "M" for each move once the pointer is seen exactly there, and "G" to
   let go. So a push by a person can't hide behind the next move.
   Any other byte, a closed pipe, a signal or silence puts the pointer back at
   the start before the button is let go, so nothing is dropped elsewhere.
   With only X1 Y1 it goes there and lets go of a button that a killed helper
   left down. It never presses then. */
#include <errno.h>
#include <poll.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <wayland-client.h>
#include "pointer.h"
#include "output.h"

enum { LEFT = 0x110, STEPS = 8, MOST_STEPS = 30, STEP_PX = 40, STEP_MS = 16, EDGE = 12, BEGIN_MS = 100, REST_MS = 100, ANSWER_MS = 1600 };
static struct zwlr_virtual_pointer_manager_v1 *pointer_manager;
static struct zxdg_output_manager_v1 *output_manager;
static struct zwlr_virtual_pointer_v1 *pointer;
static struct wl_display *display;
enum { SCREENS = 16 };
static struct screen { struct wl_output *output; int32_t left, top, width, height; bool known; } screens[SCREENS];
static struct wl_seat *seat;
static int32_t left, top, width, height;
static int outputs, seats, found;
static bool removed;
static volatile sig_atomic_t stopped;

static void global(void *data, struct wl_registry *registry, uint32_t id,
                   const char *interface, uint32_t version) {
    if (!strcmp(interface, "zwlr_virtual_pointer_manager_v1"))
        pointer_manager = wl_registry_bind(registry, id, &zwlr_virtual_pointer_manager_v1_interface, version < 2 ? version : 2);
    if (!strcmp(interface, "zxdg_output_manager_v1"))
        output_manager = wl_registry_bind(registry, id, &zxdg_output_manager_v1_interface, 1);
    if (!strcmp(interface, "wl_output")) {
        if (outputs < SCREENS) screens[outputs].output = wl_registry_bind(registry, id, &wl_output_interface, 1);
        outputs++;
    }
    if (!strcmp(interface, "wl_seat")) {
        seat = wl_registry_bind(registry, id, &wl_seat_interface, 1);
        seats++;
    }
}
static void lost(void *data, struct wl_registry *registry, uint32_t id) { removed = true; }
static void position(void *data, struct zxdg_output_v1 *o, int32_t x, int32_t y) {
    struct screen *s = data;
    s->left = x; s->top = y; s->known = true;
}
static void size(void *data, struct zxdg_output_v1 *o, int32_t w, int32_t h) {
    struct screen *s = data;
    s->width = w; s->height = h;
}
static void done(void *data, struct zxdg_output_v1 *o) {}
static void stop(int number) { stopped = 1; }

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
    errno = 0;
    long n = strtol(s, &end, 10);
    if (!*s || *end || errno || n < -100000 || n > 100000) exit(2);
    return (int32_t)n;
}
static uint32_t now(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}
static bool settled(void) {
    return wl_display_roundtrip(display) >= 0 && outputs == found && seats == 1 && !removed;
}
static bool move(int32_t x, int32_t y) {
    /* The centre of the logical pixel, as in move.c. */
    zwlr_virtual_pointer_v1_motion_absolute(pointer, now(), 2 * x + 1, 2 * y + 1,
                                            2u * (uint32_t)width, 2u * (uint32_t)height);
    zwlr_virtual_pointer_v1_frame(pointer);
    return settled();
}
/* The place goes along with the button: a hand on the mouse can push the pointer in between. */
static bool button(bool down, int32_t x, int32_t y) {
    zwlr_virtual_pointer_v1_motion_absolute(pointer, now(), 2 * x + 1, 2 * y + 1,
                                            2u * (uint32_t)width, 2u * (uint32_t)height);
    zwlr_virtual_pointer_v1_frame(pointer);
    zwlr_virtual_pointer_v1_button(pointer, now(), LEFT,
        down ? WL_POINTER_BUTTON_STATE_PRESSED : WL_POINTER_BUTTON_STATE_RELEASED);
    zwlr_virtual_pointer_v1_frame(pointer);
    return settled();
}
/* Waits, and says whether the caller sent anything or went away meanwhile. */
static bool quiet(int ms) {
    const uint32_t end = now() + ms;
    for (int32_t rest = ms; rest > 0; rest = (int32_t)(end - now())) {
        struct pollfd in = {.fd = STDIN_FILENO, .events = POLLIN};
        int n = poll(&in, 1, rest);
        if (stopped || n > 0 || (n < 0 && errno != EINTR)) return false;
    }
    return !stopped;
}
static bool answer(char wanted) {
    struct pollfd in = {.fd = STDIN_FILENO, .events = POLLIN};
    char byte;
    return poll(&in, 1, ANSWER_MS) == 1 && !stopped && read(STDIN_FILENO, &byte, 1) == 1 && byte == wanted;
}
static bool say(char byte) { return dprintf(STDOUT_FILENO, "%c\n", byte) == 2; }
/* Rests a moment, then asks whether the pointer is still where it was put. */
static bool untouched(int32_t x, int32_t y, int ms) {
    return quiet(ms) && dprintf(STDOUT_FILENO, "M %d %d\n", x + left, y + top) > 0 && answer('M');
}

int main(int argc, char **argv) {
    if (argc != 5 && argc != 3) { fputs("usage: drag X1 Y1 [X2 Y2]\n", stderr); return 2; }
    int32_t x1 = coordinate(argv[1]), y1 = coordinate(argv[2]);
    int32_t x2 = argc == 3 ? x1 : coordinate(argv[3]), y2 = argc == 3 ? y1 : coordinate(argv[4]);
    struct sigaction action = {.sa_handler = stop};
    sigaction(SIGTERM, &action, NULL);
    sigaction(SIGINT, &action, NULL);
    sigaction(SIGHUP, &action, NULL);
    sigaction(SIGALRM, &action, NULL);
    signal(SIGPIPE, SIG_IGN);
    alarm(6); /* Never hold the button for long, whatever happens. */
    display = wl_display_connect(NULL);
    if (!display) return 3;
    struct wl_registry *registry = wl_display_get_registry(display);
    const struct wl_registry_listener reg = {global, lost};
    wl_registry_add_listener(registry, &reg, NULL);
    if (wl_display_roundtrip(display) < 0 || !pointer_manager || !output_manager ||
        !outputs || outputs > SCREENS || seats != 1 || removed) return 4;
    found = outputs;
    measure();
    if (!settled()) return 5;
    struct screen *on = under(x1, y1);
    if (!on) return 6;
    /* One screen is the whole desktop. With several, the places are told on their own. */
    if (outputs > 1 && wl_proxy_get_version((struct wl_proxy *)pointer_manager) < 2) return 4;
    pointer = outputs == 1 ?
        zwlr_virtual_pointer_manager_v1_create_virtual_pointer(pointer_manager, seat) :
        zwlr_virtual_pointer_manager_v1_create_virtual_pointer_with_output(pointer_manager, seat, on->output);
    if (!settled()) return 5;
    left = on->left; top = on->top; width = on->width; height = on->height;
    x1 -= left; x2 -= left; y1 -= top; y2 -= top;
    if (x1 < 0 || y1 < 0 || x1 >= width || y1 >= height ||
        x2 < 0 || y2 < 0 || x2 >= width || y2 >= height) return 6;
    if (argc == 3) {
        const struct timespec pause = {.tv_nsec = 40000000};
        const bool there = move(x1, y1);
        nanosleep(&pause, NULL);
        return button(false, x1, y1) && there ? 0 : 7;
    }
    const int dx = x2 - x1, dy = y2 - y1;
    const int far = abs(dx) > abs(dy) ? abs(dx) : abs(dy);
    if (far < EDGE) return 6;
    if (!move(x1, y1) || !say('S') || !answer('P')) return 7;

    int32_t x = x1, y = y1;
    bool good = button(true, x1, y1) && untouched(x1, y1, 50);
    /* Small first moves, so the app sees a drag and not a slow click. */
    for (int i = 1; good && i <= 3; i++) {
        x = x1 + dx * EDGE * i / (3 * far);
        y = y1 + dy * EDGE * i / (3 * far);
        good = move(x, y) && untouched(x, y, STEP_MS);
    }
    /* The app only now begins its own drag. Moves sent before it has are lost. */
    good = good && untouched(x, y, BEGIN_MS);
    const int32_t from_x = x, from_y = y;
    const int steps = far / STEP_PX < STEPS ? STEPS : far / STEP_PX > MOST_STEPS ? MOST_STEPS : far / STEP_PX;
    for (int i = 1; good && i <= steps; i++) {
        x = from_x + (x2 - from_x) * i / steps;
        y = from_y + (y2 - from_y) * i / steps;
        good = move(x, y) && untouched(x, y, STEP_MS);
    }
    /* An app that was busy may have missed the last ones, and hears nothing
       from a pointer at rest. A few tiny moves tell it where the pointer is. */
    const int back_x = abs(dx) > abs(dy) ? (dx > 0 ? -2 : 2) : 0;
    const int back_y = abs(dx) > abs(dy) ? 0 : (dy > 0 ? -2 : 2);
    for (int i = 0; good && i < 4; i++) {
        x = i % 2 ? x2 : x2 + back_x;
        y = i % 2 ? y2 : y2 + back_y;
        good = move(x, y) && untouched(x, y, STEP_MS);
    }
    good = good && quiet(REST_MS) && say('H') && answer('G');
    if (!good) {
        const int32_t at_x = x, at_y = y;
        /* Quickly: a person who says stop expects it to be over at once. */
        for (int i = 1; i <= 4; i++) {
            move(at_x + (x1 - at_x) * i / 4, at_y + (y1 - at_y) * i / 4);
            const struct timespec pause = {.tv_nsec = 8000000};
            nanosleep(&pause, NULL);
        }
        const struct timespec pause = {.tv_nsec = 40000000};
        nanosleep(&pause, NULL);
    }
    const bool released = good ? button(false, x2, y2) : button(false, x1, y1);
    say(good && released ? 'D' : 'B');
    zwlr_virtual_pointer_v1_destroy(pointer);
    wl_display_roundtrip(display);
    wl_display_disconnect(display);
    return good && released ? 0 : 8;
}
