// One short-lived Wayland idle notification. No keyboard or pointer objects.
#define _POSIX_C_SOURCE 200809L
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/time.h>
#include <unistd.h>
#include <wayland-client.h>
#include "idle.h"

struct observer {
    struct wl_seat *seat;
    struct ext_idle_notifier_v1 *notifier;
    uint32_t seat_id, notifier_id, version;
    bool idle, invalid, gated;
};

static void global(void *data, struct wl_registry *registry, uint32_t id,
                   const char *name, uint32_t version) {
    struct observer *state = data;
    if (!strcmp(name, wl_seat_interface.name)) {
        // With multiple seats we cannot know which one controls the action.
        if (state->seat) {
            state->invalid = true;
            return;
        }
        state->seat = wl_registry_bind(registry, id, &wl_seat_interface, 1);
        state->seat_id = id;
    } else if (!strcmp(name, ext_idle_notifier_v1_interface.name) && !state->notifier) {
        state->version = version < 2 ? version : 2;
#ifndef EXT_IDLE_NOTIFIER_V1_GET_INPUT_IDLE_NOTIFICATION_SINCE_VERSION
        state->version = 1;
#endif
        state->notifier = wl_registry_bind(registry, id,
            &ext_idle_notifier_v1_interface, state->version);
        state->notifier_id = id;
    }
}

static void removed(void *data, struct wl_registry *registry, uint32_t id) {
    (void)registry;
    struct observer *state = data;
    if (id == state->seat_id || id == state->notifier_id) state->invalid = true;
}
static void idled(void *data, struct ext_idle_notification_v1 *notice) {
    (void)notice;
    ((struct observer *)data)->idle = true;
}
static void resumed(void *data, struct ext_idle_notification_v1 *notice) {
    (void)notice;
    struct observer *state = data;
    state->idle = false;
    // The approved page may now be stale. A second idle event must not
    // rehabilitate this particular observation, even in the same dispatch.
    if (state->gated) state->invalid = true;
}
static const struct wl_registry_listener registry_listener = {global, removed};
static const struct ext_idle_notification_v1_listener listener = {idled, resumed};

int main(int argc, char **argv) {
    // The capability probe is local. It never opens a compositor connection.
    if (argc == 2 && !strcmp(argv[1], "--gate-version"))
        return write(STDOUT_FILENO, "G1\n", 3) == 3 ? 0 : 2;
    bool gated = argc == 3 && !strcmp(argv[2], "--gate");
    if ((!gated && argc != 2) || strlen(argv[1]) > 4 ||
        strspn(argv[1], "0123456789") != strlen(argv[1])) return 2;
    unsigned long ms = strtoul(argv[1], NULL, 10);
    if (ms < 1 || ms > 1400) return 2;
    // Bound connect, round trips and dispatch even if the caller disappears.
    const struct itimerval limit = {.it_value = {.tv_sec=1, .tv_usec=400000}};
    if (setitimer(ITIMER_REAL, &limit, NULL)) return 2;
    struct wl_display *display = wl_display_connect(NULL);
    if (!display) return 2;
    struct observer state = {.gated = gated};
    struct ext_idle_notification_v1 *notice = NULL;
    int result = 2;
    struct wl_registry *registry = wl_display_get_registry(display);
    if (!registry || wl_registry_add_listener(registry, &registry_listener, &state) < 0 ||
        wl_display_roundtrip(display) < 0 || !state.seat || !state.notifier || state.invalid)
        goto done;
#ifdef EXT_IDLE_NOTIFIER_V1_GET_INPUT_IDLE_NOTIFICATION_SINCE_VERSION
    if (state.version >= 2)
        notice = ext_idle_notifier_v1_get_input_idle_notification(state.notifier, ms, state.seat);
    else
#endif
        notice = ext_idle_notifier_v1_get_idle_notification(state.notifier, ms, state.seat);
    if (!notice || ext_idle_notification_v1_add_listener(notice, &listener, &state) < 0)
        goto done;
    while (!state.invalid) {
        if (wl_display_dispatch(display) < 0) break;
        if (gated && state.idle && !state.invalid) {
            // The caller sends one fixed byte and EOF after the page matches.
            // If idle came first, the notification remains subscribed here.
            // The roundtrip below drains *all* intervening resume and removal
            // events before returning a result. The watchdog bounds both.
            char byte;
            if (read(STDIN_FILENO, &byte, 1) != 1 || byte != 'G' ||
                read(STDIN_FILENO, &byte, 1) != 0)
                break;
        }
        // Don't accept a stale idle event if activity resumed in transit.
        if (state.idle && wl_display_roundtrip(display) < 0) break;
        if (state.idle && !state.invalid) {
            result = 0;
            break;
        }
    }
done:
    if (notice) ext_idle_notification_v1_destroy(notice);
    if (state.notifier) ext_idle_notifier_v1_destroy(state.notifier);
    if (state.seat) wl_seat_destroy(state.seat);
    if (registry) wl_registry_destroy(registry);
    wl_display_disconnect(display);
    if (gated && !result && write(STDOUT_FILENO, "Y", 1) != 1) return 2;
    return result;
}
