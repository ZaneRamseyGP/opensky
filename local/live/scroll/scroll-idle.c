// One short-lived Wayland inactivity subscription. No input device objects.
// R = initially ready. Each subsequent ? requires a fresh sync before Y.
// Every exit, EOF or protocol error invalidates the entire observation.
#define _GNU_SOURCE
#include <poll.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>
#include <wayland-client.h>
#include "idle.h"

enum { IDLE_MS = 160, START_MS = 1400, LIMIT_S = 45 };

struct observer {
    struct wl_seat *seat;
    struct ext_idle_notifier_v1 *notifier;
    uint32_t seat_id, notifier_id, version;
    bool idle, invalid;
};

static int64_t now_ms(void) {
    struct timespec t;
    if (clock_gettime(CLOCK_BOOTTIME, &t)) _exit(2);
    return (int64_t)t.tv_sec * 1000 + t.tv_nsec / 1000000;
}

static void added(void *data, struct wl_registry *reg, uint32_t id,
                  const char *name, uint32_t version) {
    struct observer *s = data;
    if (!strcmp(name, wl_seat_interface.name)) {
        if (s->seat || !version) {
            s->invalid = true;
            return;
        }
        s->seat = wl_registry_bind(reg, id, &wl_seat_interface, 1);
        s->seat_id = id;
        if (!s->seat) s->invalid = true;
    } else if (!strcmp(name, ext_idle_notifier_v1_interface.name)) {
        if (s->notifier || !version) {
            s->invalid = true;
            return;
        }
        s->version = version < 2 ? version : 2;
#ifndef EXT_IDLE_NOTIFIER_V1_GET_INPUT_IDLE_NOTIFICATION_SINCE_VERSION
        s->version = 1;
#endif
        s->notifier = wl_registry_bind(reg, id, &ext_idle_notifier_v1_interface, s->version);
        s->notifier_id = id;
        if (!s->notifier) s->invalid = true;
    }
}

static void removed(void *data, struct wl_registry *reg, uint32_t id) {
    (void)reg;
    struct observer *s = data;
    if (id == s->seat_id || id == s->notifier_id) s->invalid = true;
}

static void idled(void *data, struct ext_idle_notification_v1 *notice) {
    (void)notice;
    struct observer *s = data;
    if (s->idle) s->invalid = true;
    s->idle = true;
}

static void resumed(void *data, struct ext_idle_notification_v1 *notice) {
    (void)notice;
    // Permanent veto, even if another idle arrives in this same dispatch.
    ((struct observer *)data)->invalid = true;
}

static const struct wl_registry_listener registry_listener = {added, removed};
static const struct ext_idle_notification_v1_listener activity = {idled, resumed};

static bool pipe_or_socket(int fd) {
    struct stat st;
    return !fstat(fd, &st) && (S_ISFIFO(st.st_mode) || S_ISSOCK(st.st_mode));
}

static bool confirm(struct wl_display *display, struct observer *s,
                    int64_t deadline, char reply) {
    // Order this answer after all earlier resume and global-removal events.
    if (wl_display_roundtrip(display) < 0 || s->invalid || !s->idle ||
        wl_display_get_error(display) || now_ms() >= deadline) return false;
    // Never acknowledge an already closed channel or a queued second query.
    struct pollfd fds[] = {{0, POLLIN, 0}, {1, POLLOUT, 0},
                           {wl_display_get_fd(display), 0, 0}};
    if (poll(fds, 3, 0) != 1 || fds[1].revents != POLLOUT) return false;
    return write(STDOUT_FILENO, &reply, 1) == 1;
}

static void watch(struct wl_display *display, struct observer *s, int64_t start) {
    const int64_t expires = start + LIMIT_S * 1000;
    // The protocol observes at least 160 ms of uninterrupted inactivity.
    // Also enforce this interval locally if the compositor starts out idle.
    const int64_t earliest = now_ms() + IDLE_MS + 1;
    bool ready = false;
    struct pollfd fds[] = {{0, POLLIN, 0}, {1, 0, 0},
                           {wl_display_get_fd(display), POLLIN, 0}};
    for (;;) {
        const int64_t deadline = ready ? expires : start + START_MS;
        if (s->invalid || wl_display_flush(display) < 0) return;
        int64_t now = now_ms();
        if (now >= deadline) return;
        if (!ready && s->idle && now >= earliest) {
            if (!confirm(display, s, deadline, 'R')) return;
            ready = true;
            continue;
        }
        int64_t wake = !ready && s->idle && earliest < deadline ? earliest : deadline;
        if (poll(fds, 3, (int)(wake - now)) < 0) return;
        for (int i = 0; i < 3; i++)
            if (fds[i].revents & (POLLERR | POLLHUP | POLLNVAL)) return;
        // On simultaneous input and request, process compositor events first.
        if ((fds[2].revents & POLLIN) &&
            (wl_display_dispatch(display) < 0 || s->invalid)) return;
        if (fds[0].revents & POLLIN) {
            char bytes[2];
            if (!ready || read(STDIN_FILENO, bytes, sizeof bytes) != 1 ||
                bytes[0] != '?' || !confirm(display, s, deadline, 'Y')) return;
        }
    }
}

int main(int argc, char **argv) {
    (void)argv;
    const int64_t start = now_ms();
    // This watchdog also bounds a stalled connect or compositor round trip.
    sigset_t set;
    if (argc != 1 || !pipe_or_socket(0) || !pipe_or_socket(1) ||
        getenv("WAYLAND_SOCKET") || !getenv("XDG_RUNTIME_DIR") ||
        !getenv("WAYLAND_DISPLAY") || !*getenv("WAYLAND_DISPLAY") ||
        signal(SIGALRM, SIG_DFL) == SIG_ERR || sigemptyset(&set) ||
        sigaddset(&set, SIGALRM) || sigprocmask(SIG_UNBLOCK, &set, NULL)) return 2;
    alarm(LIMIT_S);
    struct wl_display *display = wl_display_connect(NULL);
    if (!display) return 2;
    struct observer s = {0};
    struct ext_idle_notification_v1 *notice = NULL;
    struct wl_registry *reg = wl_display_get_registry(display);
    if (!reg || wl_registry_add_listener(reg, &registry_listener, &s) < 0 ||
        wl_display_roundtrip(display) < 0 || !s.seat || !s.notifier || s.invalid)
        goto done;
#ifdef EXT_IDLE_NOTIFIER_V1_GET_INPUT_IDLE_NOTIFICATION_SINCE_VERSION
    if (s.version >= 2)
        notice = ext_idle_notifier_v1_get_input_idle_notification(s.notifier, IDLE_MS, s.seat);
    else
#endif
        notice = ext_idle_notifier_v1_get_idle_notification(s.notifier, IDLE_MS, s.seat);
    if (notice && ext_idle_notification_v1_add_listener(notice, &activity, &s) == 0)
        watch(display, &s, start);
done:
    if (notice) ext_idle_notification_v1_destroy(notice);
    if (s.notifier) ext_idle_notifier_v1_destroy(s.notifier);
    if (s.seat) wl_seat_destroy(s.seat);
    if (reg) wl_registry_destroy(reg);
    wl_display_disconnect(display);
    return 2;
}
