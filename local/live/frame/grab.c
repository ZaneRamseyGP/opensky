/* MIT. One lossless full output for the existing local review, never cached.
 * This executable has no input, audio or network control functionality.
 * If the current Wayland surface format is unfamiliar, let the caller use grim.
 */
#define _GNU_SOURCE
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <unistd.h>
#include <wayland-client.h>
#include "screencopy.h"
#ifdef OPENSKY_VIEW
#include "resize.h"
#endif
#ifdef OPENSKY_POINT
#include "point.h"
static struct point_request roi;
#endif

static struct wl_output *output;
static struct wl_shm *shm;
static struct zwlr_screencopy_manager_v1 *manager;
static const char *expected;
static bool name_ok, normal, finished, invert, swap;
static uint32_t outputs, cols, rows, stride, monitor_width, monitor_height;
static void *buffer;

static void bind_global(void *ctx, struct wl_registry *reg, uint32_t id,
                        const char *interface, uint32_t version) {
    if (!strcmp(interface,"wl_output")) {
        ++outputs;
        if (version >= 4) output = wl_registry_bind(reg,id,&wl_output_interface,4);
    } else if (!strcmp(interface,"wl_shm")) {
        shm = wl_registry_bind(reg,id,&wl_shm_interface,1);
    } else if (!strcmp(interface,"zwlr_screencopy_manager_v1")) {
        manager = wl_registry_bind(reg,id,&zwlr_screencopy_manager_v1_interface,1);
    }
}
static void removed(void *ctx, struct wl_registry *reg, uint32_t id) { exit(4); }
static void geom(void *ctx, struct wl_output *out, int32_t x, int32_t y,
                 int32_t w, int32_t h, int32_t subpixel, const char *make,
                 const char *model, int32_t transform) {
    normal = transform == WL_OUTPUT_TRANSFORM_NORMAL;
}
static void mode(void *ctx, struct wl_output *out, uint32_t flags, int32_t w, int32_t h, int32_t rate) {
    if (flags & WL_OUTPUT_MODE_CURRENT) { monitor_width=w; monitor_height=h; }
}
static void name(void *ctx, struct wl_output *out, const char *value) {
    name_ok = !strcmp(expected,value);
}
static void done(void *ctx, struct wl_output *out) {}
static void scale(void *ctx, struct wl_output *out, int32_t value) {}
static void description(void *ctx, struct wl_output *out, const char *value) {}
static void format(void *ctx, struct wl_shm *s, uint32_t fmt) {}
static void flags(void *ctx, struct zwlr_screencopy_frame_v1 *frame, uint32_t value) {
    invert = value & ZWLR_SCREENCOPY_FRAME_V1_FLAGS_Y_INVERT;
}
static void allocate(void *ctx, struct zwlr_screencopy_frame_v1 *frame, uint32_t fmt,
                     uint32_t width, uint32_t height, uint32_t pitch) {
#ifdef OPENSKY_POINT
    // A different output size is a failed identity check, never a format
    // fallback. No pixel request has been accepted for any other size.
    if (buffer || width!=roi.cols || height!=roi.rows ||
        width!=monitor_width || height!=monitor_height) exit(8);
#endif
    if (buffer || width!=monitor_width || height!=monitor_height ||
        !width || width>8192 || !height || height>8192 ||
        pitch<4*width || pitch%4 || (uint64_t)pitch*height>64*1024*1024) exit(5);
    swap = fmt==WL_SHM_FORMAT_XBGR8888 || fmt==WL_SHM_FORMAT_ABGR8888;
    if (!swap && fmt!=WL_SHM_FORMAT_XRGB8888 && fmt!=WL_SHM_FORMAT_ARGB8888) exit(6);
    int fd=memfd_create("opensky-frame",MFD_CLOEXEC);
    int len=pitch*height;
    if (fd<0 || ftruncate(fd,len)) exit(7);
    buffer=mmap(NULL,len,PROT_READ|PROT_WRITE,MAP_SHARED,fd,0);
    if (buffer==MAP_FAILED) exit(7);
    struct wl_shm_pool *pool=wl_shm_create_pool(shm,fd,len);
    if (!pool) exit(7);
    struct wl_buffer *target=wl_shm_pool_create_buffer(pool,0,width,height,pitch,fmt);
    wl_shm_pool_destroy(pool);
    close(fd);
    if (!target) exit(7);
    cols=width; rows=height; stride=pitch;
    zwlr_screencopy_frame_v1_copy(frame,target);
}
static void ready(void *ctx, struct zwlr_screencopy_frame_v1 *frame,
                  uint32_t high, uint32_t low, uint32_t nano) { finished=true; }
static void failed(void *ctx, struct zwlr_screencopy_frame_v1 *frame) { exit(8); }

int main(int argc, char **argv) {
#ifdef OPENSKY_POINT
    if (!point_parse(argc,argv,&roi) || isatty(1)) return 2;
#else
    if (argc!=2 || !*argv[1] || isatty(1)) return 2;
#endif
    alarm(3);
    expected=argv[1];
    struct wl_display *d=wl_display_connect(NULL);
    if (!d) return 3;
    const struct wl_registry_listener globals={bind_global,removed};
    struct wl_registry *reg=wl_display_get_registry(d);
    wl_registry_add_listener(reg,&globals,NULL);
    if (wl_display_roundtrip(d)<0 || outputs!=1 || !output || !manager || !shm) return 4;
    const struct wl_output_listener monitor={geom,mode,done,scale,name,description};
    const struct wl_shm_listener formats={format};
    wl_output_add_listener(output,&monitor,NULL);
    wl_shm_add_listener(shm,&formats,NULL);
    if (wl_display_roundtrip(d)<0 || !name_ok || !normal || outputs!=1) return 4;
#ifdef OPENSKY_POINT
    if (monitor_width!=roi.cols || monitor_height!=roi.rows) return 4;
#endif
    struct zwlr_screencopy_frame_v1 *frame=
        zwlr_screencopy_manager_v1_capture_output(manager,0,output);
    const struct zwlr_screencopy_frame_v1_listener events={
        .buffer=allocate,.flags=flags,.ready=ready,.failed=failed
    };
    if (!frame || zwlr_screencopy_frame_v1_add_listener(frame,&events,NULL)) return 8;
    while (!finished) if (wl_display_dispatch(d)<0) return 8;
    if (!buffer || outputs!=1 || !normal || cols!=monitor_width || rows!=monitor_height) return 8;
    wl_display_disconnect(d);
#ifdef OPENSKY_POINT
    int result=point_write(stdout,&roi,buffer,cols,rows,stride,invert,swap);
    if (result!=POINT_RAW) return result;
#elif defined(OPENSKY_VIEW)
    // Keep the existing raw mode for every other operation. If the optional
    // scale is unavailable, use the same verified lossless frame below.
    uint32_t dw,dh;
    if (view_shape(cols,rows,stride,&dw,&dh)) {
        uint8_t *view=resize_fixed(buffer,cols,rows,stride,invert,swap,dw,dh);
        if (view) {
            const uint32_t scaled[]={0x31564f42,cols,rows,dw,dh};
            size_t size=(size_t)dw*dh*4;
            bool sent=fwrite(scaled,sizeof scaled,1,stdout)==1 &&
                      fwrite(view,size,1,stdout)==1 && !fflush(stdout);
            free(view);
            return sent ? 0 : 9;
        }
    }
#endif
    const uint32_t header[]={0x31474f42,cols,rows};
    if (fwrite(header,sizeof header,1,stdout)!=1) return 9;
    for (uint32_t y=0;y<rows;y++) {
        uint32_t *line=(uint32_t *)((uint8_t *)buffer+(invert?rows-1-y:y)*stride);
        if (swap) {
            for(uint32_t i=0;i<cols;i++){
                uint32_t p=line[i];
                line[i]=0xff000000U|((p&255U)<<16)|(p&0xff00U)|((p>>16)&255U);
            }
        } else {
            for(uint32_t i=0;i<cols;i++) line[i]|=0xff000000U;
        }
        if (fwrite(line,4,cols,stdout)!=cols) return 9;
    }
    return fflush(stdout)!=0;
}
