/* Synthetic check. No compositor, window, file input or device access. */
#define _GNU_SOURCE
#include <assert.h>
#include <errno.h>
#include <limits.h>
#include <pthread.h>
#include <time.h>

// Only the caller starts workers. Inject startup failures without changing
// the release helper or exhausting actual system resources.
static unsigned start_attempts, fail_starts;
static int start_worker(pthread_t *id, const pthread_attr_t *attr,
                        void *(*entry)(void *), void *arg) {
    const unsigned n=start_attempts++;
    if(n<3 && (fail_starts & (1U<<n)))return EAGAIN;
    return pthread_create(id,attr,entry,arg);
}
#define pthread_create start_worker
#include "../live/frame/point.h"
#undef pthread_create

static void chart(uint8_t *p, uint32_t w, uint32_t h) {
    for (uint32_t y=0;y<h;y++) for (uint32_t x=0;x<w;x++) {
        uint8_t *pixel=p+4*(x+y*w);
        pixel[0]=(uint8_t)(13*x+19*y+17);
        pixel[1]=(uint8_t)(9*x+23*y+3);
        pixel[2]=(uint8_t)(21*x+7*y+11);
        pixel[3]=255;
    }
}

// Serial reference. Materialize all horizontal rows so neither the band
// boundaries nor the ring addressing are shared with the implementation.
static uint8_t *reference(const uint8_t *src, uint32_t w, uint32_t h, uint32_t pitch,
                          bool invert, bool swap, uint32_t dw, uint32_t dh) {
    Filter *x=malloc(dw*sizeof(*x)), *y=malloc(dh*sizeof(*y));
    uint8_t *rows=malloc((size_t)dw*h*4), *dest=malloc((size_t)dw*dh*4);
    assert(x && y && rows && dest && make_filters(x,w,dw) && make_filters(y,h,dh));
    for(uint32_t i=0;i<h;i++)
        h_vector(rows+i*dw*4,src+(invert?h-1-i:i)*pitch,x,dw);
    for(uint32_t i=0;i<dh;i++) {
        const uint8_t *lines[TAPS];
        for(int j=0;j<TAPS;j++)lines[j]=rows+(y[i].first+j)*dw*4;
        v_row(dest+i*dw*4,lines,y[i].k,dw*4,swap);
    }
    free(rows);free(x);free(y);
    return dest;
}

static void preview(uint32_t w, uint32_t h, unsigned workers) {
    const uint32_t pitch=4*w+36;
    uint32_t dw,dh;
    assert(view_shape(w,h,pitch,&dw,&dh));
    uint8_t *src=malloc((size_t)pitch*h);
    assert(src);
    chart(src,pitch/4,h);
    const unsigned failures[]={0,1,2,4,5,7};
    for(unsigned i=0;i<sizeof(failures)/sizeof(*failures);i++) {
        bool invert=i&1, swap=i&2;
        uint8_t *expected=reference(src,w,h,pitch,invert,swap,dw,dh);
        start_attempts=0;fail_starts=failures[i];
        uint8_t *actual=resize_fixed(src,w,h,pitch,invert,swap,dw,dh);
        assert(start_attempts==workers);
        assert(actual && !memcmp(actual,expected,(size_t)dw*dh*4));
        free(actual);free(expected);
    }
    free(src);
    fail_starts=0;
    printf("PREVIEW_EXACT %ux%u -> %ux%u with %u worker starts\n",w,h,dw,dh,workers);
}

static void verify(const struct point_request *r, bool emit) {
    uint32_t w=r->cols,h=r->rows,dw=0,dh=0;
    assert(view_shape(w,h,w*4,&dw,&dh));
    uint8_t *source=malloc((size_t)w*h*4);
    assert(source);
    chart(source,w,h);
    uint8_t *expected=reference(source,w,h,w*4,false,false,dw,dh);
    assert(expected);
    const uint32_t header[]={0x31504f42,w,h,dw,dh,r->x,r->y,r->width,r->height};
    const size_t preview=(size_t)dw*dh*4, region=(size_t)r->width*r->height*4;
    for (unsigned n=0;n<4;n++) {
        bool invert=(n&1)!=0, swap=(n&2)!=0;
        unsigned pitch=4*w+(n?28*n:0);
        uint8_t *other=malloc((size_t)pitch*h);
        assert(other);
        memset(other,0xec,(size_t)pitch*h);
        for(uint32_t y=0;y<h;y++)for(uint32_t x=0;x<w;x++){
            const uint8_t *p=source+4*(x+y*w);
            uint8_t *q=other+pitch*(invert?h-1-y:y)+4*x;
            q[0]=p[swap?2:0];
            q[1]=p[1];
            q[2]=p[swap?0:2];
            q[3]=(uint8_t)(x+5*y);
        }
        char *data=NULL;size_t length=0;
        FILE *stream=open_memstream(&data,&length);
        assert(stream);
        assert(point_write(stream,r,other,w,h,pitch,invert,swap)==0);
        assert(!fclose(stream));
        free(other);
        assert(length==sizeof(header)+preview+region);
        assert(!memcmp(header,data,sizeof(header)));
        assert(!memcmp(expected,data+sizeof(header),preview));
        const uint8_t *crop=(const uint8_t*)data+sizeof(header)+preview;
        for(uint32_t y=0;y<r->height;y++){
            const uint8_t *full=source+4*(w*(r->y+y)+r->x);
            assert(!memcmp(crop+4*y*r->width,full,r->width*4));
        }
        if(emit && n==3)assert(fwrite(data,length,1,stdout)==1 && !fflush(stdout));
        free(data);
    }
    if(!emit)printf("POINT_EXACT %ux%u (%u,%u %ux%u) four pitch/origin/order cases\n",
                    w,h,r->x,r->y,r->width,r->height);
    free(source);free(expected);
}

static void reject(void) {
    struct point_request good={3456,2234,3400,2200,56,34}, req;
    char *valid[]={"grab-point","screen","3456","2234","3400","2200","56","34"};
    assert(point_parse(8,valid,&req));
    assert(!memcmp(&good,&req,sizeof(good)));
    for(int n=0;n<=10;n++)if(n!=8) assert(!point_parse(n,valid,&req));
    char *bad[]={"","-1","3.4","001","0x11"," 5","99999","8193","6 ","NaN","12\n","1e2","+12","4294967296"};
    for(int i=2;i<8;i++)for(size_t j=0;j<sizeof(bad)/sizeof(*bad);j++) {
        char *save=valid[i];
        valid[i]=bad[j];
        assert(!point_parse(8,valid,&req));
        valid[i]=save;
    }
    uint8_t byte=0; // No rejection path is allowed to consult this pixel.
    char *data=NULL;size_t length=0;
    FILE *stream=open_memstream(&data,&length);assert(stream);
    struct point_request invalid[]={
       {0,2234,0,0,1,2},{3456,0,0,0,1,2},{3456,2234,0,0,0,123},
       {3456,2234,0,0,1,0},{3456,2234,3456,0,1,1},{3456,2234,0,2234,1,1},
       {3456,2234,3401,2200,56,34},{3456,2234,3400,2201,56,34},
       {3456,2234,UINT32_MAX,0,1,2},{3456,2234,0,0,UINT32_MAX,2},
       {8193,1,0,0,1,1},{8192,8192,0,0,1,1}
    };
    for(size_t i=0;i<sizeof(invalid)/sizeof(*invalid);i++) {
        struct point_request *r=invalid+i;
        assert(!point_bounds(r));
        assert(point_write(stream,r,&byte,r->cols,r->rows,r->cols*4,false,false)==8);
    }
    assert(point_write(stream,&good,&byte,3456,2233,3456*4,false,false)==8);
    assert(point_write(stream,&good,&byte,3455,2234,3456*4,false,false)==8);
    assert(point_write(stream,&good,&byte,3456,2234,3456*4-4,false,false)==8);
    assert(point_write(stream,&good,&byte,3456,2234,3456*4+1,false,false)==8);
    assert(point_write(stream,&good,&byte,3456,2234,UINT32_MAX-3,false,false)==8);
    assert(point_write(stream,&good,NULL,3456,2234,3456*4,false,false)==8);
    struct point_request unsupported[]={
        {3456,2234,0,0,3456,2234},
        {2560,1600,0,0,2400,1500},
        {2304,1292,0,0,30,10},
        {1280,800,0,0,15,9}
    };
    for(size_t i=0;i<sizeof(unsupported)/sizeof(*unsupported);i++){
        struct point_request *r=unsupported+i;
        assert(point_write(stream,r,&byte,r->cols,r->rows,r->cols*4,false,false)==POINT_RAW);
    }
    assert(!fclose(stream) && !length);
    free(data);
}
int main(int argc,char **argv) {
    bool emit=argc==2 && !strcmp(argv[1],"--emit-synthetic");
    if (!emit && argc!=1)return 2;
    const struct point_request cases[]={
        {3456,2234,3379,2197,77,37},
        {2560,1600,0,0,1,1},
        {2560,1600,130,171,897,239},
        {3456,2234,0,5,3456,37}
    };
    if (emit) {verify(&cases[0],true);return 0;}
    reject();
    preview(1468,99,0);
    preview(64,3600,0);
    preview(3599,2531,3);
    preview(2531,3599,3);
    for(size_t k=0;k<sizeof(cases)/sizeof(*cases);k++)verify(&cases[k],false);
    puts("POINT_SAFE malformed inputs, size limits, exact region and fallback OK");
    return 0;
}
