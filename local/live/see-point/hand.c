/* One warm helper for see-point.js and see-window.js: pictures of the screen or
 * of one window, waiting until a picture stops changing, moving the pointer, and
 * a click that is only sent if the place looks exactly as it did in the picture
 * that was just checked. Starting a program for each of these took longer than
 * the work itself, and left a gap between the last look and the click.
 *
 * Commands are lines on stdin, answers are lines on stdout. Pixels go to fd 3, a
 * file without a name that only the caller has open. It decides nothing: what to
 * press and whether that is allowed is judged by the caller, every time.
 *
 *   S x y w h          picture of a part of the screen: rgb, then grey
 *   T id w h           picture of one window, drawn alone: four bytes a pixel. If it
 *                      is exactly twice w x h, every four pixels are made one
 *   Q id most          whether that window, drawn alone, still looks as in the last T, a
 *                      screen refresh later. If not, until two looks in a row agree
 *   W x y w h quiet first most n [x y w h]...   until nothing changed for "quiet" ms
 *   M x y              moves the pointer
 *   G x y w h          like S, and kept for the click
 *   C button times any  clicks if the place of G still looks the same, else as G.
 *                      "any" 1: also if not
 */
#define _GNU_SOURCE
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <time.h>
#include <unistd.h>
#include <poll.h>
#include <wayland-client.h>
#include "screencopy.h"
#include "pointer.h"
#include "output.h"
#include "list.h"
#include "source.h"
#include "capture.h"

#define MOST 16384
#define SIZE (400u*1024*1024)
struct image { uint32_t *px; size_t room; int w, h, stride; bool swap, invert; int fd; };
struct top { struct ext_foreign_toplevel_handle_v1 *h; char id[64]; struct top *next; };

static struct wl_display *dpy;
static struct wl_output *output;
static struct wl_seat *seat;
static struct wl_shm *shm;
static struct zwlr_screencopy_manager_v1 *copier;
static struct zwlr_virtual_pointer_manager_v1 *pointers;
static struct zwlr_virtual_pointer_v1 *pointer;
static struct zxdg_output_manager_v1 *logicals;
static struct ext_foreign_toplevel_list_v1 *list;
static struct ext_foreign_toplevel_image_capture_source_manager_v1 *sources;
static struct ext_image_copy_capture_manager_v1 *captures;
static struct top *tops;
/* Every screen of the desktop. The one that a place is on is the one in use. */
enum { SCREENS=16 };
static struct screen { struct wl_output *output; uint32_t id; struct zwlr_virtual_pointer_v1 *pointer; int left, top, width, height; bool placed; } screens[SCREENS], *on=screens;
static int outputs, found, seats, left, top_, width, height;
static bool removed_output;
static uint32_t *out;
static size_t out_room;

static uint32_t now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC,&t); return t.tv_sec*1000+t.tv_nsec/1000000; }
static double fine(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC,&t); return t.tv_sec*1e3+t.tv_nsec/1e6; }

/* ---- what there is ---- */
static void nothing() {}
static void top_closed(void *d, struct ext_foreign_toplevel_handle_v1 *h) {
    for (struct top **p=&tops;*p;p=&(*p)->next) if ((*p)->h==h) {
        struct top *t=*p; *p=t->next; ext_foreign_toplevel_handle_v1_destroy(h); free(t); return;
    }
}
static void top_id(void *d, struct ext_foreign_toplevel_handle_v1 *h, const char *id) {
    struct top *t=d; snprintf(t->id,sizeof t->id,"%s",id);
}
static const struct ext_foreign_toplevel_handle_v1_listener top_events={
    .closed=top_closed,.done=(void*)nothing,.title=(void*)nothing,.app_id=(void*)nothing,.identifier=top_id};
static void top_new(void *d, struct ext_foreign_toplevel_list_v1 *l, struct ext_foreign_toplevel_handle_v1 *h) {
    struct top *t=calloc(1,sizeof *t); if (!t) exit(7);
    t->h=h; t->next=tops; tops=t; ext_foreign_toplevel_handle_v1_add_listener(h,&top_events,t);
}
static const struct ext_foreign_toplevel_list_v1_listener list_events={.toplevel=top_new,.finished=(void*)nothing};
static void global(void *d, struct wl_registry *r, uint32_t id, const char *n, uint32_t v) {
    if (!strcmp(n,"wl_output")) {
        if (outputs<SCREENS) screens[outputs].id=id, screens[outputs].output=wl_registry_bind(r,id,&wl_output_interface,1);
        outputs++;
    }
    else if (!strcmp(n,"wl_seat")) { seats++; seat=wl_registry_bind(r,id,&wl_seat_interface,1); }
    else if (!strcmp(n,"wl_shm")) shm=wl_registry_bind(r,id,&wl_shm_interface,1);
    else if (!strcmp(n,"zwlr_screencopy_manager_v1")) copier=wl_registry_bind(r,id,&zwlr_screencopy_manager_v1_interface,1);
    else if (!strcmp(n,"zwlr_virtual_pointer_manager_v1")) pointers=wl_registry_bind(r,id,&zwlr_virtual_pointer_manager_v1_interface,v<2?v:2);
    else if (!strcmp(n,"zxdg_output_manager_v1")) logicals=wl_registry_bind(r,id,&zxdg_output_manager_v1_interface,1);
    else if (!strcmp(n,"ext_foreign_toplevel_list_v1")) {
        list=wl_registry_bind(r,id,&ext_foreign_toplevel_list_v1_interface,1);
        ext_foreign_toplevel_list_v1_add_listener(list,&list_events,NULL);
    }
    else if (!strcmp(n,"ext_foreign_toplevel_image_capture_source_manager_v1")) sources=wl_registry_bind(r,id,&ext_foreign_toplevel_image_capture_source_manager_v1_interface,1);
    else if (!strcmp(n,"ext_image_copy_capture_manager_v1")) captures=wl_registry_bind(r,id,&ext_image_copy_capture_manager_v1_interface,1);
}
static void lost(void *d, struct wl_registry *r, uint32_t id) { for (int i=0;i<outputs&&i<SCREENS;i++) if (id==screens[i].id) removed_output=true; }
static void at(void *d, struct zxdg_output_v1 *o, int32_t x, int32_t y) { struct screen *s=d; s->left=x; s->top=y; s->placed=true; }
static void size(void *d, struct zxdg_output_v1 *o, int32_t w, int32_t h) { struct screen *s=d; s->width=w; s->height=h; }
/* False when the place is on none of them. The last one then stays in use. */
static bool use(int x, int y) {
    for (int i=0;i<found;i++) {
        struct screen *s=&screens[i];
        if (x<s->left||y<s->top||x>=s->left+s->width||y>=s->top+s->height) continue;
        on=s; output=s->output; pointer=s->pointer; left=s->left; top_=s->top; width=s->width; height=s->height;
        return true;
    }
    return false;
}
static const struct wl_registry_listener globals={global,lost};
static const struct zxdg_output_v1_listener layout={.logical_position=at,.logical_size=size,.done=(void*)nothing,.name=(void*)nothing,.description=(void*)nothing};

/* ---- pictures ---- */
static bool room(struct image *m, int w, int h, int stride, uint32_t fmt) {
    if (w<1||h<1||w>MOST||h>MOST||stride<4*w||stride%4||(size_t)stride*h>SIZE) return false;
    m->swap = fmt==WL_SHM_FORMAT_XBGR8888||fmt==WL_SHM_FORMAT_ABGR8888;
    if (!m->swap&&fmt!=WL_SHM_FORMAT_XRGB8888&&fmt!=WL_SHM_FORMAT_ARGB8888) return false;
    size_t need=(size_t)stride*h;
    if (need>m->room) {
        if (m->px) munmap(m->px,m->room), close(m->fd);
        m->px=NULL; m->room=0;
        m->fd=memfd_create("opensky-hand",MFD_CLOEXEC);
        if (m->fd<0||ftruncate(m->fd,need)) return false;
        m->px=mmap(NULL,need,PROT_READ|PROT_WRITE,MAP_SHARED,m->fd,0);
        if (m->px==MAP_FAILED) { m->px=NULL; return false; }
        m->room=need;
    }
    m->w=w; m->h=h; m->stride=stride; m->invert=false;
    return true;
}
static struct wl_buffer *buffer_of(struct image *m, uint32_t fmt) {
    struct wl_shm_pool *pool=wl_shm_create_pool(shm,m->fd,m->room);
    struct wl_buffer *b=wl_shm_pool_create_buffer(pool,0,m->w,m->h,m->stride,fmt);
    wl_shm_pool_destroy(pool);
    return b;
}
struct shot { struct image *m; int state; struct wl_buffer *b; };
static void s_buffer(void *d, struct zwlr_screencopy_frame_v1 *f, uint32_t fmt, uint32_t w, uint32_t h, uint32_t stride) {
    struct shot *s=d;
    if (s->b||s->state) return;
    if (!room(s->m,w,h,stride,fmt)) { s->state=-1; return; }
    s->b=buffer_of(s->m,fmt);
    zwlr_screencopy_frame_v1_copy(f,s->b);
}
static void s_flags(void *d, struct zwlr_screencopy_frame_v1 *f, uint32_t flags) { ((struct shot*)d)->m->invert=flags&1; }
static void s_ready(void *d, struct zwlr_screencopy_frame_v1 *f, uint32_t a, uint32_t b, uint32_t c) { ((struct shot*)d)->state=1; }
static void s_failed(void *d, struct zwlr_screencopy_frame_v1 *f) { ((struct shot*)d)->state=-1; }
static const struct zwlr_screencopy_frame_v1_listener shot_events={.buffer=s_buffer,.flags=s_flags,.ready=s_ready,.failed=s_failed};
/* Waits for an answer of the compositor, never longer than a second. */
static bool turn(int *state, double end) {
    while (!*state) {
        while (wl_display_prepare_read(dpy)) if (wl_display_dispatch_pending(dpy)<0) exit(8);
        if (*state) { wl_display_cancel_read(dpy); break; }
        wl_display_flush(dpy);
        int ms=(int)(end-fine());
        struct pollfd p={wl_display_get_fd(dpy),POLLIN,0};
        if (ms<=0||poll(&p,1,ms)<=0) { wl_display_cancel_read(dpy); return false; }
        if (wl_display_read_events(dpy)<0||wl_display_dispatch_pending(dpy)<0) exit(8);
    }
    return *state==1;
}
static bool shoot(struct image *m, int x, int y, int w, int h) {
    if (!copier||w<1||h<1) return false;
    use(x+w/2,y+h/2);
    struct shot s={m,0,NULL};
    struct zwlr_screencopy_frame_v1 *f=zwlr_screencopy_manager_v1_capture_output_region(copier,0,output,x-left,y-top_,w,h);
    zwlr_screencopy_frame_v1_add_listener(f,&shot_events,&s);
    bool ok=turn(&s.state,fine()+1000);
    zwlr_screencopy_frame_v1_destroy(f);
    if (s.b) wl_buffer_destroy(s.b);
    return ok;
}
struct window { int w,h,state,done; uint32_t fmt; bool has; };
static void c_size(void *d, struct ext_image_copy_capture_session_v1 *s, uint32_t w, uint32_t h) { struct window *c=d; c->w=w; c->h=h; }
static void c_shm(void *d, struct ext_image_copy_capture_session_v1 *s, uint32_t fmt) {
    struct window *c=d;
    if (!c->has&&(fmt==WL_SHM_FORMAT_XRGB8888||fmt==WL_SHM_FORMAT_ARGB8888||fmt==WL_SHM_FORMAT_XBGR8888||fmt==WL_SHM_FORMAT_ABGR8888)) c->fmt=fmt, c->has=true;
}
static void c_done(void *d, struct ext_image_copy_capture_session_v1 *s) { struct window *c=d; if (!c->done) c->done=1; }
static void c_stopped(void *d, struct ext_image_copy_capture_session_v1 *s) { struct window *c=d; c->done=-1; c->state=-1; }
static const struct ext_image_copy_capture_session_v1_listener session_events={.buffer_size=c_size,.shm_format=c_shm,.dmabuf_device=(void*)nothing,.dmabuf_format=(void*)nothing,.done=c_done,.stopped=c_stopped};
static bool turned;
static void f_transform(void *d, struct ext_image_copy_capture_frame_v1 *f, uint32_t t) { turned=t!=0; }
static void f_ready(void *d, struct ext_image_copy_capture_frame_v1 *f) { ((struct window*)d)->state=1; }
static void f_failed(void *d, struct ext_image_copy_capture_frame_v1 *f, uint32_t why) { ((struct window*)d)->state=-1; }
static const struct ext_image_copy_capture_frame_v1_listener frame_events={.transform=f_transform,.damage=(void*)nothing,.presentation_time=(void*)nothing,.ready=f_ready,.failed=f_failed};
static bool alone(struct image *m, const char *id) {
    if (!sources||!captures||!list) return false;
    if (wl_display_roundtrip(dpy)<0) exit(8);
    struct top *t=tops; while (t&&strcmp(t->id,id)) t=t->next;
    if (!t) return false;
    struct window c={0};
    double end=fine()+1000;
    struct ext_image_capture_source_v1 *src=ext_foreign_toplevel_image_capture_source_manager_v1_create_source(sources,t->h);
    struct ext_image_copy_capture_session_v1 *s=ext_image_copy_capture_manager_v1_create_session(captures,src,0);
    ext_image_copy_capture_session_v1_add_listener(s,&session_events,&c);
    bool ok=turn(&c.done,end)&&c.has&&room(m,c.w,c.h,4*c.w,c.fmt);
    if (ok) {
        turned=false;
        struct wl_buffer *b=buffer_of(m,c.fmt);
        struct ext_image_copy_capture_frame_v1 *f=ext_image_copy_capture_session_v1_create_frame(s);
        ext_image_copy_capture_frame_v1_add_listener(f,&frame_events,&c);
        ext_image_copy_capture_frame_v1_attach_buffer(f,b);
        ext_image_copy_capture_frame_v1_damage_buffer(f,0,0,c.w,c.h);
        ext_image_copy_capture_frame_v1_capture(f);
        ok=turn(&c.state,end)&&!turned;
        ext_image_copy_capture_frame_v1_destroy(f);
        wl_buffer_destroy(b);
    }
    ext_image_copy_capture_session_v1_destroy(s);
    ext_image_capture_source_v1_destroy(src);
    return ok;
}

/* ---- giving them out ---- */
static bool space(size_t need) {
    if (need<=out_room) return true;
    if (out) munmap(out,out_room);
    out=NULL; out_room=0;
    if (need>SIZE||ftruncate(3,need)) return false;
    out=mmap(NULL,need,PROT_READ|PROT_WRITE,MAP_SHARED,3,0);
    if (out==MAP_FAILED) { out=NULL; return false; }
    out_room=need;
    return true;
}
static const uint32_t *row(const struct image *m, int y) { return (const uint32_t *)((const uint8_t *)m->px+(size_t)(m->invert?m->h-1-y:y)*m->stride); }
static bool give(const struct image *m) {
    size_t n=(size_t)m->w*m->h;
    if (!space(4*n)) return false;
    uint8_t *rgb=(uint8_t *)out, *grey=rgb+3*n;
    int r0=m->swap?0:16, b0=16-r0;
    for (int y=0;y<m->h;y++) {
        const uint32_t *p=row(m,y);
        uint8_t *q=rgb+(size_t)3*y*m->w, *g=grey+(size_t)y*m->w;
        for (int x=0;x<m->w;x++) {
            uint32_t v=p[x]; unsigned r=(v>>r0)&255, k=(v>>8)&255, b=(v>>b0)&255;
            q[3*x]=r; q[3*x+1]=k; q[3*x+2]=b;
            g[x]=(r*77+k*150+b*29)>>8;
        }
    }
    return true;
}
static bool give4(const struct image *m) {
    size_t n=(size_t)m->w*m->h;
    if (!space(4*n)) return false;
    for (int y=0;y<m->h;y++) {
        const uint32_t *p=row(m,y); uint32_t *q=out+(size_t)y*m->w;
        if (m->swap) for (int x=0;x<m->w;x++) q[x]=p[x]&0xffffffu;
        else for (int x=0;x<m->w;x++) { uint32_t v=p[x]; q[x]=((v>>16)&255)|(v&0xff00)|((v&255)<<16); }
    }
    return true;
}
/* Four pixels become one, as a person sees them at this size. */
static bool give4half(const struct image *m) {
    int w=m->w/2, h=m->h/2;
    if (!space(4*(size_t)w*h)) return false;
    for (int y=0;y<h;y++) {
        const uint8_t *p=(const uint8_t *)row(m,2*y), *s=(const uint8_t *)row(m,2*y+1); uint8_t *q=(uint8_t *)(out+(size_t)y*w);
        int r=m->swap?0:2, b=2-r;
        for (int x=0;x<w;x++) {
            q[4*x]=(p[8*x+r]+p[8*x+4+r]+s[8*x+r]+s[8*x+4+r]+2)>>2;
            q[4*x+1]=(p[8*x+1]+p[8*x+5]+s[8*x+1]+s[8*x+5]+2)>>2;
            q[4*x+2]=(p[8*x+b]+p[8*x+4+b]+s[8*x+b]+s[8*x+4+b]+2)>>2;
            q[4*x+3]=0;
        }
    }
    return true;
}
static inline int far_(uint32_t a, uint32_t b) {
    int m=0;
    for (int s=0;s<24;s+=8) { int d=(int)((a>>s)&255)-(int)((b>>s)&255); if (d<0) d=-d; if (d>m) m=d; }
    return m;
}
/* How many pixels are different, and the box around them. */
/* The last faint part of a fade is not waited for: that takes 100 ms and more. */
#define FAINT 28
static long differs(const struct image *a, const struct image *b, int tol, long most, int box[4]) {
    if (a->w!=b->w||a->h!=b->h||a->swap!=b->swap) return 1L<<40;
    long n=0;
    box[0]=a->w; box[1]=a->h; box[2]=-1; box[3]=-1;
    for (int y=0;y<a->h;y++) {
        const uint32_t *p=row(a,y), *q=row(b,y);
        if (!memcmp(p,q,4*(size_t)a->w)) continue;
        for (int x=0;x<a->w;x++) if (((p[x]^q[x])&0xffffff)&&far_(p[x],q[x])>tol) {
            n++;
            if (x<box[0]) box[0]=x;
            if (x>box[2]) box[2]=x;
            if (y<box[1]) box[1]=y;
            if (y>box[3]) box[3]=y;
            if (n>most&&box[2]-box[0]>8) return n;
        }
    }
    return n;
}
static void blank(struct image *m, double s, int x, int y, int w, int h, int X, int Y) {
    int a=(x-X)*s, b=(y-Y)*s, c=(x+w-X)*s, d=(y+h-Y)*s;
    if (a<0) a=0;
    if (b<0) b=0;
    if (c>m->w) c=m->w;
    if (d>m->h) d=m->h;
    for (int j=b;j<d;j++) for (int i=a;i<c;i++) ((uint32_t *)row(m,j))[i]=0;
}

/* ---- the pointer ---- */
static bool hand(void) {
    if (pointer) return true;
    if (!pointers||outputs!=found||seats!=1) return false;
    /* One screen is the whole desktop. With several, the place is told on its own. */
    if (outputs>1&&wl_proxy_get_version((struct wl_proxy *)pointers)<2) return false;
    pointer=on->pointer=outputs==1?zwlr_virtual_pointer_manager_v1_create_virtual_pointer(pointers,seat)
        :zwlr_virtual_pointer_manager_v1_create_virtual_pointer_with_output(pointers,seat,on->output);
    return wl_display_roundtrip(dpy)>=0;
}
/* From the pixel beside, always: see pointer/move.c. */
static int at_x=-1, at_y=-1;
static bool move(int x, int y) {
    use(x,y);
    x-=left; y-=top_;
    at_x=at_y=-1;
    if (x<0||y<0||x>=width||y>=height||!hand()) return false;
    uint32_t t=now();
    zwlr_virtual_pointer_v1_motion_absolute(pointer,t,2*(x?x-1:x+1)+1,2*y+1,2u*width,2u*height);
    zwlr_virtual_pointer_v1_frame(pointer);
    zwlr_virtual_pointer_v1_motion_absolute(pointer,t,2*x+1,2*y+1,2u*width,2u*height);
    zwlr_virtual_pointer_v1_frame(pointer);
    at_x=x; at_y=y;
    return wl_display_roundtrip(dpy)>=0;
}
/* The person may have pushed the pointer since. Place and press go out together, so that
 * nothing comes between them. */
static void button(uint32_t code, bool down) {
    if (down&&at_x>=0) {
        zwlr_virtual_pointer_v1_motion_absolute(pointer,now(),2*at_x+1,2*at_y+1,2u*width,2u*height);
        zwlr_virtual_pointer_v1_frame(pointer);
    }
    zwlr_virtual_pointer_v1_button(pointer,now(),code,down?WL_POINTER_BUTTON_STATE_PRESSED:WL_POINTER_BUTTON_STATE_RELEASED);
    zwlr_virtual_pointer_v1_frame(pointer);
    if (wl_display_roundtrip(dpy)<0) exit(8);
}

int main(int argc, char **argv) {
    dpy=wl_display_connect(NULL);
    if (!dpy) return 3;
    struct wl_registry *reg=wl_display_get_registry(dpy);
    wl_registry_add_listener(reg,&globals,NULL);
    if (wl_display_roundtrip(dpy)<0||!outputs||outputs>SCREENS||!shm||!logicals) return 4;
    found=outputs;
    for (int i=0;i<found;i++) zxdg_output_v1_add_listener(zxdg_output_manager_v1_get_xdg_output(logicals,screens[i].output),&layout,&screens[i]);
    if (wl_display_roundtrip(dpy)<0) return 5;
    for (int i=0;i<found;i++) if (!screens[i].placed) return 5;
    use(screens[0].left,screens[0].top);
    static struct image one, two, kept, fresh, whole[2];
    double taken=0; int lies=0, dense=1;
    int gx=0,gy=0,gw=0,gh=0;
    char line[2048];
    setvbuf(stdout,NULL,_IOLBF,0);
    printf("ready %d\n",sources&&captures&&list?1:0);
    /* Reads the commands itself, so that events of the desktop don't pile up. */
    size_t have=0;
    for (;;) {
        char *nl;
        while (!(nl=memchr(line,'\n',have))) {
            if (have==sizeof line) return 2;
            wl_display_dispatch_pending(dpy); wl_display_flush(dpy);
            struct pollfd p[2]={{0,POLLIN,0},{wl_display_get_fd(dpy),POLLIN,0}};
            if (poll(p,2,-1)<0) return 2;
            if (p[1].revents&&wl_display_dispatch(dpy)<0) return 8;
            if (p[0].revents) {
                ssize_t n=read(0,line+have,sizeof line-have);
                if (n<=0) return 0; /* The caller is gone. No button is ever held here. */
                have+=n;
            }
        }
        *nl=0;
        char cmd=line[0]; const char *s=line+1;
        int x,y,w,h,used=0;
        double t0=fine();
        if (removed_output||outputs!=found) return 6;
        if (cmd=='S'&&sscanf(s,"%d %d %d %d",&x,&y,&w,&h)==4) {
            if (shoot(&one,x,y,w,h)&&give(&one)) printf("P %d %d %.1f\n",one.w,one.h,fine()-t0); else puts("E");
        } else if (cmd=='T'&&strlen(s)>1&&strlen(s)<60) {
            char id[64]; w=h=0; sscanf(s,"%63s %d %d",id,&w,&h);
            struct image *m=&whole[lies];
            bool ok=alone(m,id), half=ok&&w>0&&m->w==2*w&&m->h==2*h;
            taken=ok?fine():0; dense=half?2:1;
            if (ok&&(half?give4half(m):give4(m))) printf("P %d %d %.1f\n",half?w:m->w,half?h:m->h,fine()-t0); else puts("E");
        } else if (cmd=='Q'&&strlen(s)>1&&strlen(s)<60) {
            char id[64]; int most=0, changes=0; bool same=false, ok=taken>0&&sscanf(s,"%63s %d",id,&most)==2&&most<=1000;
            /* What fades in changes a little with every refresh, and all of it counts here. */
            while (ok) {
                double rest=18-(fine()-taken);
                if (rest>0) usleep(rest*1000);
                struct pollfd in={0,POLLIN,0};
                if (changes&&poll(&in,1,0)>0) break;
                struct image *a=&whole[!lies], *c=&whole[lies];
                if (!(ok=alone(a,id))) break;
                taken=fine();
                int b[4]={0,0,MOST,MOST};
                same=differs(c,a,2,6,b)<=6||(b[2]-b[0]<3*dense&&b[3]-b[1]<48*dense);
                if (same) break;
                changes++, lies=!lies;
                if (taken-t0>=most) break;
            }
            if (ok) printf("Q %d %d %.1f\n",same,changes,fine()-t0); else puts("E");
        } else if (cmd=='G'&&sscanf(s,"%d %d %d %d",&gx,&gy,&gw,&gh)==4) {
            if (shoot(&kept,gx,gy,gw,gh)&&give(&kept)) printf("P %d %d %.1f\n",kept.w,kept.h,fine()-t0); else { gw=0; puts("E"); }
        } else if (cmd=='M'&&sscanf(s,"%d %d",&x,&y)==2) puts(move(x,y)?"Y":"E");
        else if (cmd=='C'&&sscanf(s,"%d %d %d",&x,&y,&w)==3&&(x==0x110||x==0x111)&&y>=1&&y<=3&&gw) {
            int b[4];
            if (!hand()||!shoot(&fresh,gx,gy,gw,gh)) { puts("E"); goto next; }
            double seen=fine();
            if (!w&&differs(&kept,&fresh,8,12,b)>12) {
                struct image k=kept; kept=fresh; fresh=k;
                if (give(&kept)) printf("N %d %d %.1f\n",kept.w,kept.h,fine()-t0); else puts("E");
                goto next;
            }
            button(x,true);
            double sent=fine();
            for (int i=0;;) {
                usleep(6000); button(x,false);
                if (++i==y) break;
                usleep(35000); button(x,true);
            }
            gw=0; /* One look, one click. */
            printf("Y %.1f %.1f\n",sent-seen,fine()-t0);
        } else if (cmd=='W') {
            int quiet,first,most,n;
            if (sscanf(s,"%d %d %d %d %d %d %d %d%n",&x,&y,&w,&h,&quiet,&first,&most,&n,&used)!=8||n<0||n>16||most>5000) { puts("E"); goto next; }
            int skip[16][4]; const char *q=s+used;
            for (int i=0;i<n;i++) { if (sscanf(q,"%d %d %d %d%n",&skip[i][0],&skip[i][1],&skip[i][2],&skip[i][3],&used)!=4) { n=i; break; } q+=used; }
            double last=t0; int frames=0, changes=0; bool calm=false, turned=false;
            while (fine()-t0<most) {
                double begun=fine();
                /* Whoever waits for it says that it no longer matters. */
                struct pollfd in={0,POLLIN,0};
                if (poll(&in,1,0)>0) break;
                /* Held against the picture of the last change, not the last one: a menu
                 * that fades changes too little from one picture to the next. */
                struct image *c=turned?&one:&two, *a=frames?(turned?&two:&one):c;
                if (!shoot(a,x,y,w,h)) { frames=-1; break; }
                double k=(double)a->w/w;
                for (int i=0;i<n;i++) blank(a,k,skip[i][0],skip[i][1],skip[i][2],skip[i][3],x,y);
                int b[4];
                if (frames) {
                    long d=differs(a,c,FAINT,6,b);
                    /* A caret that blinks is no change. */
                    if (d>6&&!(b[2]-b[0]<3*k&&b[3]-b[1]<48*k)) last=begun, changes++, turned=!turned;
                }
                frames++;
                double since=begun-last;
                if (frames>1&&since>=(changes?quiet:first)) { calm=true; break; }
                double rest=12-(fine()-begun);
                if (rest>0) usleep(rest*1000);
            }
            if (frames<0) puts("E"); else printf("W %d %d %d %.1f\n",calm,changes,frames,fine()-t0);
        } else if (cmd!='X') puts("E"); /* X only ends a W, and gets no answer. */
next:
        have-=nl+1-line;
        memmove(line,nl+1,have);
    }
}
