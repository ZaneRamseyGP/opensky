/* MIT. One-shot, lossless pixel region alongside the normal resized preview.
 * This header has no display or input API. The caller supplies the verified,
 * single capture. Never read pixels from more than one frame.
 */
#ifndef OPENSKY_FRAME_POINT_H
#define OPENSKY_FRAME_POINT_H

#include "resize.h"

struct point_request {
    uint32_t cols, rows, x, y, width, height;
};

static bool point_number(const char *s, uint32_t *out) {
    if (!s || !s[0] || (s[0]=='0' && s[1])) return false;
    uint32_t value=0;
    for (size_t i=0;s[i];i++) {
        if (i>=4 || s[i]<'0' || s[i]>'9') return false;
        value=value*10+(uint32_t)(s[i]-'0');
    }
    if (value>8192) return false;
    *out=value;
    return true;
}

static bool point_bounds(const struct point_request *r) {
    return r && r->cols && r->rows && r->cols<=8192 && r->rows<=8192 &&
           (uint64_t)r->cols*r->rows*4<=64*1024*1024 &&
           r->width && r->height && r->width<=r->cols && r->height<=r->rows &&
           r->x<=r->cols-r->width && r->y<=r->rows-r->height;
}

static bool point_parse(int argc, char **argv, struct point_request *r) {
    return argc==8 && argv[1] && *argv[1] &&
           point_number(argv[2],&r->cols) && point_number(argv[3],&r->rows) &&
           point_number(argv[4],&r->x) && point_number(argv[5],&r->y) &&
           point_number(argv[6],&r->width) && point_number(argv[7],&r->height) &&
           point_bounds(r);
}

// Only fall back to the original lossless emitter before writing anything.
enum { POINT_RAW = -1 };

static int point_write(FILE *out, const struct point_request *r, const uint8_t *src,
                       uint32_t cols, uint32_t rows, uint32_t pitch, bool invert, bool swap) {
    if (!out || !src || !point_bounds(r) || r->cols!=cols || r->rows!=rows ||
        pitch<4*cols || pitch%4 || (uint64_t)pitch*rows>64*1024*1024) return 8;
    if (!((cols==3456 && rows==2234) || (cols==2560 && rows==1600)))
        return POINT_RAW;

    uint32_t dw,dh;
    if (!view_shape(cols,rows,pitch,&dw,&dh)) return POINT_RAW;
    // Sending a large region alongside a preview could cost more than raw.
    // Count the six extra header words as pixels in the byte budget.
    if ((uint64_t)dw*dh+(uint64_t)r->width*r->height+6 >= (uint64_t)cols*rows)
        return POINT_RAW;
    uint8_t *view=resize_fixed(src,cols,rows,pitch,invert,swap,dw,dh);
    if (!view) return POINT_RAW;

    const uint32_t header[]={0x31504f42,cols,rows,dw,dh,r->x,r->y,r->width,r->height};
    bool sent=fwrite(header,sizeof header,1,out)==1 &&
              fwrite(view,(size_t)dw*dh*4,1,out)==1;
    free(view);
    if (!sent) return 9;
    uint32_t line[8192];
    for (uint32_t i=0;i<r->height;i++) {
        const uint32_t y=r->y+i;
        const uint8_t *row=src+(size_t)(invert?rows-1-y:y)*pitch+4*r->x;
        for (uint32_t x=0;x<r->width;x++) {
            uint32_t p;
            memcpy(&p,row+4*x,4);
            if (swap) p=((p&255U)<<16)|(p&0xff00U)|((p>>16)&255U);
            line[x]=p|0xff000000U;
        }
        if (fwrite(line,4,r->width,out)!=r->width) return 9;
    }
    return fflush(out) ? 9 : 0;
}
#endif
