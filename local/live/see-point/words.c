/* The installed text reader (tesseract), kept running. Starting it takes longer
 * than most of what it reads here. One picture after another on stdin:
 *   "mode width height\n" and then width x height grey bytes
 * and for each one on stdout: "length\n" and then the same table that
 *   tesseract stdin stdout -l eng --psm mode tsv
 * writes, without its first line. "-1\n" when it could not read. It opens no
 * file but its own letters, and keeps nothing of a picture. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <tesseract/capi.h>
#include <leptonica/allheaders.h>

int main(void) {
    TessBaseAPI *api=TessBaseAPICreate();
    char line[64];
    if (!api||TessBaseAPIInit3(api,NULL,"eng")) return 3;
    /* One small picture now, so that the first real one doesn't wait. */
    puts("ready"); fflush(stdout);
    while (fgets(line,sizeof line,stdin)) {
        int mode,w,h;
        if (sscanf(line,"%d %d %d",&mode,&w,&h)!=3||mode<0||mode>13||w<1||h<1||w>16384||h>16384) return 2;
        size_t n=(size_t)w*h;
        unsigned char *px=malloc(n);
        if (!px||fread(px,1,n,stdin)!=n) return 2;
        PIX *pix=pixCreate(w,h,8);
        if (!pix) return 7;
        l_uint32 *data=pixGetData(pix); int wpl=pixGetWpl(pix);
        for (int y=0;y<h;y++) for (int x=0;x<w;x++) SET_DATA_BYTE(data+y*(size_t)wpl,x,px[y*(size_t)w+x]);
        free(px);
        TessBaseAPISetPageSegMode(api,(TessPageSegMode)mode);
        TessBaseAPISetImage2(api,pix);
        char *text=TessBaseAPIRecognize(api,NULL)?NULL:TessBaseAPIGetTsvText(api,0);
        if (text) { size_t m=strlen(text); printf("%zu\n",m); fwrite(text,1,m,stdout); TessDeleteText(text); }
        else puts("-1");
        fflush(stdout);
        TessBaseAPIClear(api);
        TessBaseAPIClearAdaptiveClassifier(api);
        pixDestroy(&pix);
    }
    return 0;
}
