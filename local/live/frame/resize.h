/* MIT. Separable, normalized, opaque BGRA Lanczos3 downsampling on ARM64.
 * All coefficients and rows are private to this one resize.
 * No display access or frame buffer is retained between calls.
 */
#ifndef OPENSKY_RESIZE_H
#define OPENSKY_RESIZE_H
#include <math.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <stdbool.h>
#include <string.h>
#include <arm_neon.h>
#define TAPS 16
#define SHIFT 14
#define ONE (1<<SHIFT)
typedef struct {
    uint32_t first;
    int16_t k[TAPS];
} Filter;
static float sinc3(float x) {
    if (fabsf(x)>=3.f) return 0.f;
    if (fabsf(x)<1.e-5f) return 1.f;
    float a=x*(float)M_PI;
    // Preserve evaluation order. Reassociating this product changes
    // individual fixed-point coefficients on some display sizes.
    float b=a/3.f;
    return ((sinf(a)/a)*sinf(b))/b;
}
// Each source tap spans one packed pixel in the x axis and one pixel
// row in the y axis. Normalize a clipped filter at boundaries. Round off
// into the center coefficient to preserve flat regions exactly.
static bool make_filters(Filter *all, int width, int count) {
    if (count<1 || count>=width || width<16) return false;
    float scale=(float)count/width, inv=1.f/scale, support=3.f/scale;
    for(int i=0;i<count;i++) {
        Filter *f=all+i;
        float mid=(i+.5f)*inv;
        int start=(int)floorf(mid-support), end=(int)ceilf(mid+support);
        if(start<0)start=0;
        if(end>=width)end=width-1;
        int centre=start+(end-start+1)/2;
        while(start<end&&fabsf((start+.5f-mid)*scale)>=3.f)start++;
        while(end>start&&fabsf((end+.5f-mid)*scale)>=3.f)end--;
        if(end-start>=TAPS || centre<start || centre>end)return false;
        f->first=start>width-TAPS? width-TAPS:start;
        if(f->first+TAPS>(uint32_t)width || (i>0 && f->first<all[i-1].first))return false;
        float sum=0, taps[TAPS]={0};
        for(int j=start;j<=end;j++) {
            float val=sinc3((j+.5f-mid)*scale);
            taps[j-f->first]=val;
            sum+=val;
        }
        if(!(sum>0))return false;
        int residue=ONE;
        for(int j=0;j<TAPS;j++) {
            int v=(int)(ONE*(taps[j]/sum));
            if(v<-32768||v>32767)return false;
            f->k[j]=v;
            residue-=v;
        }
        int at=centre-f->first;
        int value=residue+f->k[at];
        if(value<-32768||value>32767)return false;
        f->k[at]=value;
    }
    return true;
}
static inline uint8_t clamp(int value) {
    value>>=SHIFT;
    return value<0?0:value>255?255:value;
}
// Four independent lanes per color. Even the conservative bound of
// 16 * 32768 * 255 fits in int32. All full loads are inside the source row.
static inline int32x4_t packed(uint8x16_t p, int16x8_t low, int16x8_t high) {
    int16x8_t a=vreinterpretq_s16_u16(vmovl_u8(vget_low_u8(p)));
    int16x8_t b=vreinterpretq_s16_u16(vmovl_high_u8(p));
    int32x4_t acc=vmull_s16(vget_low_s16(a),vget_low_s16(low));
    acc=vmlal_high_s16(acc,a,low);
    acc=vmlal_s16(acc,vget_low_s16(b),vget_low_s16(high));
    return vmlal_high_s16(acc,b,high);
}
static inline void h_vector(uint8_t *out, const uint8_t *line, const Filter *filters, int width) {
    for (int x=0;x<width;x++) {
        const Filter *f=filters+x;
        uint8x16x4_t p=vld4q_u8(line+4*f->first);
        int32x4_t a,b,c;
        int16x8_t lo=vld1q_s16(f->k), hi=vld1q_s16(f->k+8);
        a=packed(p.val[0],lo,hi);
        b=packed(p.val[1],lo,hi);
        c=packed(p.val[2],lo,hi);
        int32x4_t ab=vpaddq_s32(a,b);
        int32x4_t ca=vpaddq_s32(c,vdupq_n_s32(255*ONE/4));
        uint16x4_t scaled=vqshrun_n_s32(vpaddq_s32(ab,ca),SHIFT);
        uint8x8_t px=vqmovn_u16(vcombine_u16(scaled,scaled));
        uint32_t rgba=vget_lane_u32(vreinterpret_u32_u8(px),0);
        memcpy(out+4*x,&rgba,4);
    }
}
static inline void v_row(uint8_t *dest,const uint8_t *const *lines,const int16_t *k,int n, bool swap) {
    int i=0;
    for(;i+16<=n;i+=16) {
        int32x4_t a=vdupq_n_s32(0),b=a,c=a,d=a;
        for(int j=0;j<TAPS;j++){
            uint8x16_t p=vld1q_u8(lines[j]+i);
            int16x8_t lo=vreinterpretq_s16_u16(vmovl_u8(vget_low_u8(p)));
            int16x8_t hi=vreinterpretq_s16_u16(vmovl_high_u8(p));
            a=vmlal_n_s16(a,vget_low_s16(lo),k[j]);
            b=vmlal_high_n_s16(b,lo,k[j]);
            c=vmlal_n_s16(c,vget_low_s16(hi),k[j]);
            d=vmlal_high_n_s16(d,hi,k[j]);
        }
        uint16x8_t ab=vcombine_u16(vqshrun_n_s32(a,SHIFT),vqshrun_n_s32(b,SHIFT));
        uint16x8_t cd=vcombine_u16(vqshrun_n_s32(c,SHIFT),vqshrun_n_s32(d,SHIFT));
        uint8x16_t px=vcombine_u8(vqmovn_u16(ab),vqmovn_u16(cd));
        if(swap){
            const uint8x16_t shuffle={2,1,0,3,6,5,4,7,10,9,8,11,14,13,12,15};
            px=vqtbl1q_u8(px,shuffle);
        }
        vst1q_u8(dest+i,px);
    }
    for(;i<n;i+=4) {
        for(int c=0;c<3;c++){
            int sum=0;
            for(int j=0;j<TAPS;j++)sum+=lines[j][i+c]*k[j];
            dest[i+(swap?2-c:c)]=clamp(sum);
        }
        dest[i+3]=255;
    }
}
// Positive integer rounding matches Electron's native resize. Use only
// a bounded near-1440 ratio, preserving enough support for every filter.
static bool view_shape(uint32_t w, uint32_t h, uint32_t pitch, uint32_t *dw, uint32_t *dh) {
    const uint32_t longside=w>h?w:h;
    if(w<64 || h<64 || longside<=1440 || longside>3600 ||
       pitch<4*w || pitch%4 || (uint64_t)pitch*h>64*1024*1024)return false;
    *dw=(w*1440u + longside/2)/longside;
    *dh=(h*1440u + longside/2)/longside;
    return *dw>0 && *dh>0 && *dw<w && *dh<h && *dw<=1440 && *dh<=1440;
}
// Divide only destination rows. Adjacent bands recompute their overlap
// from the same immutable source and filters, each in its own 16-row ring.
struct resize_band {
    const uint8_t *src;
    const Filter *x,*y;
    uint8_t *dest,*ring;
    uint32_t pitch,h,dw,lo,hi;
    bool invert,swap;
};
static void *resize_rows(void *arg) {
    const struct resize_band *b=arg;
    const uint32_t stride=4*b->dw;
    // Ring offsets are absolute source row indices, even in later bands.
    uint32_t loaded=b->y[b->lo].first;
    for(uint32_t row=b->lo;row<b->hi;row++){
        const Filter *f=b->y+row;
        while(loaded<f->first+TAPS) {
            const uint8_t *p=b->src+b->pitch*(b->invert?b->h-1-loaded:loaded);
            uint8_t *out=b->ring+stride*(loaded%TAPS);
            h_vector(out,p,b->x,b->dw);
            loaded++;
        }
        const uint8_t *lines[TAPS];
        for(int j=0;j<TAPS;j++)lines[j]=b->ring+stride*((f->first+j)%TAPS);
        v_row(b->dest+row*stride,lines,f->k,stride,b->swap);
    }
    return NULL;
}
static uint8_t *resize_fixed(const uint8_t *src, uint32_t w, uint32_t h, uint32_t pitch,
                             bool invert, bool swap, uint32_t dw, uint32_t dh) {
    uint32_t expected_w,expected_h;
    if(!src || !view_shape(w,h,pitch,&expected_w,&expected_h) ||
       dw!=expected_w || dh!=expected_h)return NULL;
    enum { MAX_BANDS=4 };
    const uint32_t bands=dw*dh>=512*1024 ? MAX_BANDS : 1;
    const size_t ring_bytes=dw*4*TAPS;
    Filter *x=malloc(dw*sizeof(*x)), *y=malloc(dh*sizeof(*y));
    uint8_t *dest=malloc((size_t)dw*dh*4), *rings=malloc(bands*ring_bytes);
    if(!x||!y||!dest||!rings||!make_filters(x,w,dw)||!make_filters(y,h,dh)){
        free(x);free(y);free(dest);free(rings);return NULL;
    }
    struct resize_band jobs[MAX_BANDS];
    pthread_t workers[MAX_BANDS-1];
    uint32_t started=0;
    for(uint32_t i=0;i<bands;i++) {
        jobs[i]=(struct resize_band){
            .src=src,.x=x,.y=y,.dest=dest,.ring=rings+i*ring_bytes,
            .pitch=pitch,.h=h,.dw=dw,.lo=dh*i/bands,.hi=dh*(i+1)/bands,
            .invert=invert,.swap=swap
        };
        // The caller handles the last band and any failed thread starts.
        if(i+1==bands || pthread_create(&workers[started],NULL,resize_rows,&jobs[i]))
            resize_rows(&jobs[i]);
        else started++;
    }
    for(uint32_t i=0;i<started;i++) {
        void *status;
        // Never release shared storage or emit a frame if a worker may
        // still be using it. This is a one-shot helper with no prior output.
        if(pthread_join(workers[i],&status) || status) _Exit(8);
    }
    free(x);free(y);free(rings);return dest;
}
#endif
