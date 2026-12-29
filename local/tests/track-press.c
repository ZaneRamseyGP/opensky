/* Inert paint-and-count GTK fixture. Never supplies the target coordinates
 * to the tracking client. Only a real GTK left button event can advance. */
#include <gtk/gtk.h>
#include <gdk/gdkwayland.h>
#include <inttypes.h>
#include <stdio.h>
#include <time.h>
#include "presentation.h"

static struct wp_presentation *presentation;
static int clock_id = -1;
static GRand *rng;
static unsigned scene;
static int cell = 8 * 16 + 8; /* Fixed calibration, (640,400), 50 x 50 */
static gboolean calibrated, pending, shown;
static uint64_t deadline;

static uint64_t now(void) {
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC, &t)) exit(4);
    return (uint64_t)t.tv_sec * 1000000000 + t.tv_nsec;
}
static void clock_event(void *data, struct wp_presentation *p, uint32_t id) {
    clock_id = id;
}
static const struct wp_presentation_listener clocks = {clock_event};
static void global(void *data, struct wl_registry *registry, uint32_t id,
                   const char *name, uint32_t version) {
    if (!strcmp(name, wp_presentation_interface.name)) {
        presentation = wl_registry_bind(registry, id, &wp_presentation_interface, 1);
        wp_presentation_add_listener(presentation, &clocks, NULL);
    }
}
static void removed(void *data, struct wl_registry *registry, uint32_t id) {}
static const struct wl_registry_listener globals = {global, removed};
static void sync_output(void *data, struct wp_presentation_feedback *f, struct wl_output *out) {}
static void presented(void *data, struct wp_presentation_feedback *f,
                      uint32_t hi, uint32_t lo, uint32_t ns, uint32_t refresh,
                      uint32_t seq_hi, uint32_t seq_lo, uint32_t flags) {
    if (GPOINTER_TO_UINT(data) != scene || shown || pending) {
        fprintf(stderr, "Unexpected presentation id=%u scene=%u shown=%d pending=%d\n",
                GPOINTER_TO_UINT(data), scene, shown, pending);
        exit(5);
    }
    uint64_t stamp = (((uint64_t)hi << 32) | lo) * 1000000000 + ns;
    if (scene == 1) deadline = stamp + 60000000000ULL;
    shown = TRUE;
    printf("P %u %" PRIu64 "\n", scene, stamp);
    wp_presentation_feedback_destroy(f);
}
static void discarded(void *data, struct wp_presentation_feedback *f) {
    fprintf(stderr, "Discarded presentation %u\n", GPOINTER_TO_UINT(data));
    exit(6);
}
static const struct wp_presentation_feedback_listener events = {sync_output, presented, discarded};

static int left(void) { return 240 + 50 * (cell % 16); }
static int top(void) { return 50 * (cell / 16); }
static void next(GtkWidget *win) {
    int previous = cell;
    do { cell = g_rand_int_range(rng, 0, 256); } while (cell == previous);
    ++scene;
    pending = TRUE;
    shown = FALSE;
    gtk_widget_queue_draw(win);
}
static gboolean draw(GtkWidget *win, cairo_t *c, gpointer data) {
    if (gtk_widget_get_allocated_width(win) != 1280 ||
        gtk_widget_get_allocated_height(win) != 800) return FALSE;
    cairo_set_source_rgb(c, 0, 0, 0);
    cairo_paint(c);
    cairo_set_source_rgb(c, 20./255, 26./255, 37./255);
    cairo_rectangle(c, 240, 0, 800, 800);
    cairo_fill_preserve(c);
    cairo_clip(c);
    cairo_set_source_rgb(c, 86./255, 103./255, 133./255);
    cairo_set_line_width(c, 2);
    for (int n = 0; n <= 16; ++n) {
        cairo_move_to(c, 240 + 50*n, 0);
        cairo_line_to(c, 240 + 50*n, 800);
        cairo_move_to(c, 240, 50*n);
        cairo_line_to(c, 1040, 50*n);
    }
    cairo_stroke(c);
    if (!calibrated) return FALSE;
    cairo_set_source_rgb(c, 54./255, 150./255, 252./255);
    cairo_rectangle(c, left(), top(), 50, 50);
    cairo_fill(c);
    if (pending) {
        pending = FALSE;
        printf("D %u %" PRIu64 "\n", scene, now());
        struct wl_surface *surface = gdk_wayland_window_get_wl_surface(gtk_widget_get_window(win));
        struct wp_presentation_feedback *frame = wp_presentation_feedback(presentation, surface);
        if (!frame || wp_presentation_feedback_add_listener(frame, &events, GUINT_TO_POINTER(scene)))
            exit(7);
    }
    return FALSE;
}
static gboolean button(GtkWidget *win, GdkEventButton *ev, gpointer data) {
    uint64_t stamp = now();
    if (ev->type != GDK_BUTTON_PRESS) return TRUE; /* GTK double/triple notifications */
    /* The private compositor has no keyboard. GTK keyboard activation can
     * remain false even though the focused fullscreen surface is the pointer
     * recipient. Check that exact mapped window and the delivering device.
     * The sender separately checks Sway focus and identity for every press. */
    GdkDevice *device = gdk_event_get_source_device((GdkEvent *)ev);
    gboolean own = gtk_widget_get_mapped(win) && ev->window == gtk_widget_get_window(win) &&
                   gtk_widget_get_allocated_width(win) == 1280 &&
                   gtk_widget_get_allocated_height(win) == 800;
    gboolean mouse = device && gdk_device_get_source(device) == GDK_SOURCE_MOUSE;
    if (ev->send_event || ev->button != 1 || !scene || !shown || !deadline ||
        !own || !mouse || ev->x < 0 || ev->y < 0 || ev->x >= 1280 || ev->y >= 800) {
        fprintf(stderr, "Unexpected GTK event scene=%u shown=%d button=%u synthetic=%d own=%d mouse=%d x=%.2f y=%.2f\n",
                scene, shown, ev->button, ev->send_event, own, mouse, ev->x, ev->y);
        exit(8);
    }
    int x = (int)ev->x, y = (int)ev->y;
    int hit = x >= left() && x < left()+50 && y >= top() && y < top()+50;
    printf("B %u %" PRIu64 " %d %d %d\n", scene, stamp, x, y, hit);
    if (hit && stamp < deadline) next(win);
    return TRUE;
}

static gboolean command(GIOChannel *channel, GIOCondition flags, gpointer win) {
    gchar *line = NULL;
    GIOStatus status = g_io_channel_read_line(channel, &line, NULL, NULL, NULL);
    if (status != G_IO_STATUS_NORMAL) {
        fprintf(stderr, "Board control stream closed, status=%d flags=%d\n", status, flags);
        gtk_main_quit();
        return G_SOURCE_REMOVE;
    }
    if (!calibrated && !strcmp(line, "prime\n")) {
        calibrated = pending = TRUE;
        gtk_widget_queue_draw(win);
    } else if (calibrated && !scene && shown && !strcmp(line, "start\n")) {
        next(win);
    } else {
        fprintf(stderr, "Unexpected board command, calibrated=%d scene=%u shown=%d\n", calibrated, scene, shown);
        exit(9);
    }
    g_free(line);
    return G_SOURCE_CONTINUE;
}

int main(int argc, char **argv) {
    if (argc != 3 || g_strcmp0(g_getenv("OPENSKY_TEST_SCOPE"), "track-press") ||
        g_strcmp0(g_getenv("GDK_BACKEND"), "wayland") ||
        !g_getenv("XDG_RUNTIME_DIR") || !g_str_has_prefix(g_getenv("XDG_RUNTIME_DIR"), "/tmp/opensky-test.") ||
        !g_str_has_prefix(argv[1], "Opensky inert grid ")) return 2;
    char *end;
    unsigned long seed = strtoul(argv[2], &end, 10);
    if (*end || !seed || seed > 999999999) return 2;
    rng = g_rand_new_with_seed((guint32)seed);
    setvbuf(stdout, NULL, _IOLBF, 0);
    g_set_prgname("opensky-track-press");
    gtk_init(NULL, NULL);
    struct wl_display *display = gdk_wayland_display_get_wl_display(gdk_display_get_default());
    struct wl_registry *registry = wl_display_get_registry(display);
    wl_registry_add_listener(registry, &globals, NULL);
    if (wl_display_roundtrip(display) < 0 || wl_display_roundtrip(display) < 0 ||
        !presentation || clock_id != CLOCK_MONOTONIC) {
        fputs("Monotonic wp_presentation is required.\n", stderr);
        return 3;
    }
    GtkWidget *win = gtk_window_new(GTK_WINDOW_TOPLEVEL);
    gtk_window_set_title(GTK_WINDOW(win), argv[1]);
    gtk_window_set_decorated(GTK_WINDOW(win), FALSE);
    gtk_window_fullscreen(GTK_WINDOW(win));
    gtk_widget_add_events(win, GDK_BUTTON_PRESS_MASK);
    g_signal_connect_after(win, "draw", G_CALLBACK(draw), NULL);
    g_signal_connect(win, "button-press-event", G_CALLBACK(button), NULL);
    gtk_widget_show_all(win);
    GdkCursor *blank = gdk_cursor_new_for_display(gdk_display_get_default(), GDK_BLANK_CURSOR);
    gdk_window_set_cursor(gtk_widget_get_window(win), blank);
    GIOChannel *input = g_io_channel_unix_new(0);
    g_io_add_watch(input, G_IO_IN | G_IO_HUP | G_IO_ERR, command, win);
    gtk_main();
    return 0;
}
