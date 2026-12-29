/* Types the text from standard input into the window that has the keyboard.
   Stands in for /usr/bin/wtype, which numbers its keys from the one that is Escape on a real
   keyboard. Some programs (LibreOffice, GTK 3) look a key up once more when they get round to
   it, and by then the usual layout is back: the first key of a text was an Escape for them and
   threw away what had been typed. So each sign has the key here that it has on a real keyboard,
   or that of another letter, and never one that does something by itself.
   The name stays "wtype": the desktop names the keyboard after it (see-show.js).
   With "-s" it types piece after piece, see stream(). */
#define _GNU_SOURCE
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <time.h>
#include <unistd.h>
#include <wayland-client.h>
#include <xkbcommon/xkbcommon.h>
#include "keyboard.h"

static struct wl_seat *seat;
static struct zwp_virtual_keyboard_manager_v1 *manager;

static void global(void *data, struct wl_registry *r, uint32_t id, const char *name, uint32_t version) {
    if (!strcmp(name, "wl_seat") && !seat) seat = wl_registry_bind(r, id, &wl_seat_interface, 1);
    if (!strcmp(name, "zwp_virtual_keyboard_manager_v1")) manager = wl_registry_bind(r, id, &zwp_virtual_keyboard_manager_v1_interface, 1);
}
static void gone(void *data, struct wl_registry *r, uint32_t id) {}

/* The keys that write something, with what they write alone and with Shift. */
static const struct { uint8_t code; char low, high; } keys[] = {
    {16,'q','Q'},{17,'w','W'},{18,'e','E'},{19,'r','R'},{20,'t','T'},{21,'y','Y'},{22,'u','U'},{23,'i','I'},{24,'o','O'},{25,'p','P'},
    {30,'a','A'},{31,'s','S'},{32,'d','D'},{33,'f','F'},{34,'g','G'},{35,'h','H'},{36,'j','J'},{37,'k','K'},{38,'l','L'},
    {44,'z','Z'},{45,'x','X'},{46,'c','C'},{47,'v','V'},{48,'b','B'},{49,'n','N'},{50,'m','M'},
    {2,'1','!'},{3,'2','@'},{4,'3','#'},{5,'4','$'},{6,'5','%'},{7,'6','^'},{8,'7','&'},{9,'8','*'},{10,'9','('},{11,'0',')'},
    {12,'-','_'},{13,'=','+'},{26,'[','{'},{27,']','}'},{43,'\\','|'},{39,';',':'},{40,'\'','"'},{41,'`','~'},{51,',','<'},{52,'.','>'},{53,'/','?'},
    /* These only for themselves. */
    {57,' ',0},{28,'\n',0},{15,'\t',0}};
enum { COUNT = sizeof keys / sizeof *keys, LETTERS = COUNT - 3 };
/* Delete has its real number too: looked up late, it is still that. */
enum { DELETE = 111 };

static uint32_t now(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec * 1000u + t.tv_nsec / 1000000u;
}

static int home(uint32_t c) {
    for (int k = 0; k < COUNT; k++) if ((uint32_t)keys[k].low == c || (keys[k].high && (uint32_t)keys[k].high == c)) return k;
    return -1;
}
/* Gives each sign of the text a key, as far as the keys go. Returns how many signs have one. */
static size_t deal(const uint32_t *text, size_t n, uint32_t *held, uint8_t *at) {
    /* No more different signs than there are letter keys: then there is one for each. */
    uint32_t seen[LETTERS];
    int many = 0;
    for (size_t i = 0; i < n; i++) {
        if (home(text[i]) >= LETTERS) continue;
        int k = 0;
        while (k < many && seen[k] != text[i]) k++;
        if (k < many) continue;
        if (many == LETTERS) { n = i; break; }
        seen[many++] = text[i];
    }
    memset(held, 0, COUNT * sizeof *held);
    /* First those that sit on their own key, so that no other takes it. */
    for (size_t i = 0; i < n; i++) {
        int k = home(text[i]);
        if (k >= 0 && !held[k]) held[k] = text[i];
    }
    for (size_t i = 0; i < n; i++) {
        int k = 0;
        while (k < COUNT && held[k] != text[i]) k++;
        if (k == COUNT) for (k = 0; held[k]; k++);
        held[k] = text[i];
        at[i] = k;
    }
    return n;
}

static xkb_keysym_t symbol(uint32_t c) { return c == '\n' ? XKB_KEY_Return : c == '\t' ? XKB_KEY_Tab : xkb_utf32_to_keysym(c); }
static int layout(struct zwp_virtual_keyboard_v1 *kb, const uint32_t *held) {
    char *map = NULL;
    size_t size = 0;
    FILE *f = open_memstream(&map, &size);
    if (!f) return 0;
    fputs("xkb_keymap {\nxkb_keycodes \"o\" {\nminimum = 8;\nmaximum = 255;\n", f);
    for (int k = 0; k < COUNT; k++) if (held[k]) fprintf(f, "<K%d> = %d;\n", keys[k].code, keys[k].code + 8);
    fprintf(f, "<DELE> = %d;\n", DELETE + 8);
    fputs("};\nxkb_types \"o\" { include \"complete\" };\nxkb_compatibility \"o\" { include \"complete\" };\nxkb_symbols \"o\" {\n", f);
    for (int k = 0; k < COUNT; k++) if (held[k]) {
        char name[64];
        if (xkb_keysym_get_name(symbol(held[k]), name, sizeof name) <= 0) return 0;
        fprintf(f, "key <K%d> {[ %s ]};\n", keys[k].code, name);
    }
    fputs("key <DELE> {[ Delete ]};\n};\n};\n", f);
    fclose(f);
    int fd = memfd_create("keys", MFD_CLOEXEC);
    if (fd < 0 || write(fd, map, size + 1) != (ssize_t)size + 1) return 0;
    zwp_virtual_keyboard_v1_keymap(kb, WL_KEYBOARD_KEYMAP_FORMAT_XKB_V1, fd, size + 1);
    close(fd);
    free(map);
    return 1;
}

/* The next sign of UTF-8 text, 0 at its end or where it is broken. */
static uint32_t sign(const unsigned char **p, const unsigned char *end) {
    const unsigned char *s = *p;
    if (s >= end) return 0;
    int more = *s < 0x80 ? 0 : *s >> 5 == 6 ? 1 : *s >> 4 == 14 ? 2 : *s >> 3 == 30 ? 3 : -1;
    if (more < 0 || s + more >= end) return 0;
    uint32_t c = more ? *s & (0x3f >> more) : *s;
    for (int i = 1; i <= more; i++) {
        if (s[i] >> 6 != 2) return 0;
        c = c << 6 | (s[i] & 0x3f);
    }
    *p = s + more + 1;
    return c;
}

/* Several pieces with one keyboard, for the cells of a sheet. On standard input, each closed by a
   zero byte: first all signs that will come, then the pieces. A dot on standard output says that
   the keyboard is there, and one after each piece that it was typed. It ends between two pieces,
   when the input does, and the keys keep their meaning until then: a program that is behind looks
   them up late. DEL is the key Delete here.
   A piece that begins with the byte 1 is not typed here. This keyboard only becomes the one that
   counts, and tells the numbers of the keys for it: the desktop can press those in a window that
   isn't in front. */
static int stream(struct wl_display *display, struct zwp_virtual_keyboard_v1 *kb) {
    static unsigned char raw[1 << 14];
    static uint32_t text[1 << 14];
    static uint8_t at[1 << 14];
    uint32_t held[COUNT];
    size_t size = 0;
    for (int first = 1;; ) {
        unsigned char *zero = memchr(raw, 0, size);
        if (!zero) {
            ssize_t got = size < sizeof raw ? read(0, raw + size, sizeof raw - size) : -1;
            if (got <= 0) return got < 0 || size ? 5 : 0;
            size += got;
            continue;
        }
        const unsigned char *p = raw;
        size_t n = 0;
        const int apart = !first && *p == 1;
        if (apart) p++;
        while (p < zero) {
            uint32_t c = sign(&p, zero);
            if ((c < 0x20 && c != '\n' && c != '\t') || (c != 0x7f && xkb_utf32_to_keysym(c) == XKB_KEY_NoSymbol) || (c == 0x7f && first)) return 2;
            text[n++] = c;
        }
        if (first) {
            /* One layout for all of it, or none. */
            if (!n || deal(text, n, held, at) != n || !layout(kb, held) || wl_display_roundtrip(display) < 0) return 2;
            first = 0;
        } else {
            for (size_t i = 0; i < n; i++) {
                int k = 0;
                while (text[i] != 0x7f && k < COUNT && held[k] != text[i]) k++;
                if (k == COUNT) return 2;
                at[i] = text[i] == 0x7f ? DELETE : keys[k].code;
            }
            if (apart) {
                static char said[8 * (1 << 14)];
                size_t long_ = 0;
                for (size_t i = 0; i < n; i++) long_ += sprintf(said + long_, "%d ", at[i] + 8);
                zwp_virtual_keyboard_v1_modifiers(kb, 0, 0, 0, 0);
                if (wl_display_roundtrip(display) < 0 || write(1, said, long_) != (ssize_t)long_) return 5;
            } else for (size_t i = 0; i < n; i++)
                for (int down = 1; down >= 0; down--) {
                    zwp_virtual_keyboard_v1_key(kb, now(), at[i], down ? WL_KEYBOARD_KEY_STATE_PRESSED : WL_KEYBOARD_KEY_STATE_RELEASED);
                    if (wl_display_roundtrip(display) < 0) return 5;
                    usleep(2000);
                }
        }
        if (write(1, ".", 1) != 1) return 5;
        size -= zero + 1 - raw;
        memmove(raw, zero + 1, size);
    }
}

int main(int argc, char **argv) {
    int many_pieces = argc > 1 && !strcmp(argv[1], "-s");
    static unsigned char raw[1 << 18];
    static uint32_t text[1 << 18];
    static uint8_t at[1 << 18];
    size_t size = many_pieces ? 0 : fread(raw, 1, sizeof raw, stdin), n = 0;
    if (size == sizeof raw) return 2;
    const unsigned char *p = raw, *end = raw + size;
    /* Nothing is typed unless all of it can be. */
    while (p < end) {
        uint32_t c = sign(&p, end);
        if (c == '\r') continue;
        if ((c < 0x20 && c != '\n' && c != '\t') || c == 0x7f || xkb_utf32_to_keysym(c) == XKB_KEY_NoSymbol) return 2;
        text[n++] = c;
    }
    if (!n && !many_pieces) return 0;
    struct wl_display *display = wl_display_connect(NULL);
    if (!display) return 3;
    static const struct wl_registry_listener listener = {global, gone};
    wl_registry_add_listener(wl_display_get_registry(display), &listener, NULL);
    if (wl_display_roundtrip(display) < 0 || !seat || !manager) return 4;
    struct zwp_virtual_keyboard_v1 *kb = zwp_virtual_keyboard_manager_v1_create_virtual_keyboard(manager, seat);
    int code = many_pieces ? stream(display, kb) : 0;
    uint32_t held[COUNT];
    for (size_t from = 0; from < n;) {
        size_t many = deal(text + from, n - from, held, at);
        if (!many || !layout(kb, held) || wl_display_roundtrip(display) < 0) return 5;
        for (size_t i = 0; i < many; i++)
            for (int down = 1; down >= 0; down--) {
                zwp_virtual_keyboard_v1_key(kb, now(), keys[at[i]].code, down ? WL_KEYBOARD_KEY_STATE_PRESSED : WL_KEYBOARD_KEY_STATE_RELEASED);
                if (wl_display_roundtrip(display) < 0) return 5;
                usleep(2000);
            }
        from += many;
    }
    zwp_virtual_keyboard_v1_destroy(kb);
    wl_display_roundtrip(display);
    wl_display_disconnect(display);
    return code;
}
