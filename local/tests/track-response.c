/* Draw only the private GTK fixture. D = painted, P = presented, X = discarded.
 * wp_presentation gives the compositor timestamp of the particular commit
 * containing the target, independently of capture and the observer process. */
#include <gtk/gtk.h>
#include <gdk/gdkwayland.h>
#include <inttypes.h>
#include <stdio.h>
#include <time.h>
#include "presentation.h"

static struct wp_presentation *presentation;
static int presentation_clock = -1;
static gboolean grid, draw_only, pending;
static guint id;
static int x, y, other_x, other_y;

static void clock_id(void *data, struct wp_presentation *p, uint32_t clock) {
    presentation_clock = clock;
}
static const struct wp_presentation_listener clock_listener = {clock_id};

static void bind_global(void *data, struct wl_registry *r, uint32_t name,
                        const char *interface, uint32_t version) {
    if (!strcmp(interface, wp_presentation_interface.name)) {
        presentation = wl_registry_bind(r, name, &wp_presentation_interface, 1);
        wp_presentation_add_listener(presentation, &clock_listener, NULL);
    }
}
static void removed(void *data, struct wl_registry *r, uint32_t name) {}
static const struct wl_registry_listener registry_listener = {bind_global, removed};

static void sync_output(void *data, struct wp_presentation_feedback *f,
                        struct wl_output *output) {}
static void presented(void *data, struct wp_presentation_feedback *f,
                      uint32_t high, uint32_t low, uint32_t ns, uint32_t refresh,
                      uint32_t seq_hi, uint32_t seq_lo, uint32_t flags) {
    uint64_t seconds = ((uint64_t)high << 32) | low;
    printf("P %u %" PRIu64 "\n", GPOINTER_TO_UINT(data), seconds * 1000000000 + ns);
    wp_presentation_feedback_destroy(f);
}
static void discarded(void *data, struct wp_presentation_feedback *f) {
    printf("X %u 0\n", GPOINTER_TO_UINT(data));
    wp_presentation_feedback_destroy(f);
}
static const struct wp_presentation_feedback_listener feedback_listener = {
    sync_output, presented, discarded
};

static void text(cairo_t *c, int left, int baseline, int size, const char *label) {
    cairo_select_font_face(c, "sans", CAIRO_FONT_SLANT_NORMAL, CAIRO_FONT_WEIGHT_NORMAL);
    cairo_set_font_size(c, size);
    cairo_move_to(c, left, baseline);
    cairo_show_text(c, label);
}

static void target(cairo_t *c, int left, int top) {
    if (left < 0) return;
    if (grid) {
        cairo_set_source_rgb(c, 54./255, 150./255, 252./255);
        cairo_rectangle(c, left, top, 50, 50);
    } else {
        cairo_set_source_rgb(c, .12, .35, .8);
        cairo_rectangle(c, left, top, 156, 48);
    }
    cairo_fill(c);
    if (!grid) {
        cairo_set_source_rgb(c, 1, 1, 1);
        text(c, left + 47, top + 31, 19, "Export");
    }
}

static gboolean draw(GtkWidget *window, cairo_t *c, gpointer data) {
    if (gtk_widget_get_allocated_width(window) != 1280 ||
        gtk_widget_get_allocated_height(window) != 800) return FALSE;
    if (grid) {
        cairo_set_source_rgb(c, .08, .10, .15);
        cairo_paint(c);
        cairo_set_source_rgb(c, .34, .4, .52);
        for (int n = 0; n <= 16; ++n) {
            cairo_move_to(c, 240 + 50*n, 0);
            cairo_line_to(c, 240 + 50*n, 800);
            cairo_move_to(c, 240, 50*n);
            cairo_line_to(c, 1040, 50*n);
        }
        cairo_stroke(c);
    } else {
        cairo_set_source_rgb(c, .97, .98, 1.);
        cairo_paint(c);
        cairo_set_source_rgb(c, .12, .16, .21);
        text(c, 80, 70, 26, "Personal workspace");
        text(c, 80, 121, 19, "Report settings");
        cairo_set_source_rgb(c, .08, .45, .38);
        cairo_rectangle(c, 944, 84, 156, 48);
        cairo_fill(c);
        cairo_set_source_rgb(c, 1, 1, 1);
        text(c, 992, 115, 19, "Cancel");
    }
    if (id) {
        target(c, x, y);
        target(c, other_x, other_y);
    }
    if (pending) {
        pending = FALSE;
        struct timespec now;
        clock_gettime(CLOCK_MONOTONIC, &now);
        printf("D %u %" PRIu64 "\n", id, (uint64_t)now.tv_sec * 1000000000 + now.tv_nsec);
        if (!draw_only) {
            struct wl_surface *surface =
                gdk_wayland_window_get_wl_surface(gtk_widget_get_window(window));
            struct wp_presentation_feedback *f = wp_presentation_feedback(presentation, surface);
            wp_presentation_feedback_add_listener(f, &feedback_listener, GUINT_TO_POINTER(id));
        }
    }
    return FALSE;
}

static gboolean read_scene(GIOChannel *in, GIOCondition flags, gpointer window) {
    gchar *line = NULL;
    if (pending || g_io_channel_read_line(in, &line, NULL, NULL, NULL) != G_IO_STATUS_NORMAL ||
        sscanf(line, "%u %d %d %d %d", &id, &x, &y, &other_x, &other_y) != 5) {
        g_free(line);
        gtk_main_quit();
        return G_SOURCE_REMOVE;
    }
    g_free(line);
    pending = TRUE;
    gtk_widget_queue_draw(window);
    return G_SOURCE_CONTINUE;
}

int main(int argc, char **argv) {
    if (argc != 3 || g_strcmp0(g_getenv("GDK_BACKEND"), "wayland") ||
        !g_getenv("XDG_RUNTIME_DIR") || !g_str_has_prefix(g_getenv("XDG_RUNTIME_DIR"), "/tmp/opensky-test."))
        return 2;
    grid = !strcmp(argv[1], "grid");
    draw_only = !strcmp(argv[2], "draw");
    setvbuf(stdout, NULL, _IOLBF, 0);
    gtk_init(&argc, &argv);
    if (!draw_only) {
        struct wl_display *display = gdk_wayland_display_get_wl_display(gdk_display_get_default());
        struct wl_registry *registry = wl_display_get_registry(display);
        wl_registry_add_listener(registry, &registry_listener, NULL);
        if (wl_display_roundtrip(display) < 0 || wl_display_roundtrip(display) < 0 ||
            !presentation || presentation_clock != CLOCK_MONOTONIC) {
            fputs("Monotonic wp_presentation unavailable. Use --draw-time for draw-only timing.\n", stderr);
            return 3;
        }
    }
    GtkWidget *window = gtk_window_new(GTK_WINDOW_TOPLEVEL);
    gtk_window_set_decorated(GTK_WINDOW(window), FALSE);
    gtk_window_fullscreen(GTK_WINDOW(window));
    g_signal_connect_after(window, "draw", G_CALLBACK(draw), NULL);
    gtk_widget_show_all(window);
    GdkCursor *blank = gdk_cursor_new_for_display(gdk_display_get_default(), GDK_BLANK_CURSOR);
    gdk_window_set_cursor(gtk_widget_get_window(window), blank);
    GIOChannel *in = g_io_channel_unix_new(0);
    g_io_add_watch(in, G_IO_IN | G_IO_HUP | G_IO_ERR, read_scene, window);
    gtk_main();
    return 0;
}
