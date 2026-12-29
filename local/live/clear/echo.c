// The microphone without what the speakers play. The sound that goes to the speakers is known, so
// only the way from there to the microphone has to be learned, and what arrives by it is taken
// off. The filter that calls use leaves words in pieces when somebody speaks over a video, and it is
// words that are needed here: so a voice stays as it is, and only what is quieter is turned down.
//
// A partitioned filter in the frequency domain, led as a Kalman filter (Enzner and Vary 2006,
// Kuech and others 2014). It learns fast while only the speakers are heard, and by itself hardly
// at all while somebody speaks.
#include "echo.h"
#include <math.h>
#include <stdlib.h>
#include <string.h>

#define M 256            // Samples in one step: 16 ms at 16 kHz.
#define N (2 * M)
#define F (M + 1)
#define P 24             // Steps the way can take, with its echoes: 384 ms.
#define STAY 0.9995f     // How sure it is that the way stays as it is.
#define LAG 1            // Steps that the sound is held back, so that the gate opens before a word.
#define BANDS 18
#define OVER 5.f         // How much more than the usual remainder is still taken for one.
#define LEAST 0.05f      // What stays of it then.

struct echo {
	float mic[M], ref[N], out[M];
	int fill;
	float xr[P][F], xi[P][F], wr[P][F], wi[P][F], p[P][F], near[F];
	int at, turn;
	float cs[N / 2], sn[N / 2];
	int flip[N];
	float line[LAG + 1][M];
	int head;
	double loud, said, leak;
	float win[N], olde[M], oldy[M], tail[M], es[F], ys[F], left[BANDS], keep[F];
	int hold;
	float gain;
};

static void fft(const struct echo *s, float *re, float *im, int back)
{
	for (int i = 0; i < N; i++) {
		int j = s->flip[i];
		if (j > i) {
			float t = re[i]; re[i] = re[j]; re[j] = t;
			t = im[i]; im[i] = im[j]; im[j] = t;
		}
	}
	for (int len = 2; len <= N; len <<= 1) {
		int half = len / 2, step = N / len;
		for (int i = 0; i < N; i += len)
			for (int k = 0; k < half; k++) {
				float c = s->cs[k * step], d = back ? s->sn[k * step] : -s->sn[k * step];
				float *ar = re + i + k, *ai = im + i + k, *br = ar + half, *bi = ai + half;
				float r = *br * c - *bi * d, q = *br * d + *bi * c;
				*br = *ar - r; *bi = *ai - q; *ar += r; *ai += q;
			}
	}
	if (back)
		for (int i = 0; i < N; i++) re[i] /= N;
}
// From the half that is kept to a real signal.
static void home(const struct echo *s, const float *hr, const float *hi, float *re)
{
	float im[N];
	for (int k = 0; k < F; k++) { re[k] = hr[k]; im[k] = hi[k]; }
	for (int k = F; k < N; k++) { re[k] = hr[N - k]; im[k] = -hi[N - k]; }
	fft(s, re, im, 1);
}

void echo_reset(struct echo *s)
{
	memset(s, 0, sizeof(*s));
	for (int i = 0; i < N / 2; i++) { s->cs[i] = cosf(2 * (float)M_PI * i / N); s->sn[i] = sinf(2 * (float)M_PI * i / N); }
	for (int i = 0, bits = __builtin_ctz(N); i < N; i++)
		for (int b = 0; b < bits; b++) if (i >> b & 1) s->flip[i] |= 1 << (bits - 1 - b);
	for (int p = 0; p < P; p++) for (int k = 0; k < F; k++) s->p[p][k] = 1.f;
	for (int i = 0; i < N; i++) s->win[i] = sinf((float)M_PI * (i + .5f) / N);
	for (int b = 0; b < BANDS; b++) s->left[b] = 1;
	for (int k = 0; k < F; k++) s->keep[k] = 1;
	s->leak = 1; s->gain = 1;
}
struct echo *echo_new(void)
{
	struct echo *s = malloc(sizeof(*s));
	if (s) echo_reset(s);
	return s;
}
void echo_free(struct echo *s) { free(s); }

// What stays of the speakers after the filter is quieter than a voice, but not silent, and then
// nobody can tell when the person has finished. In each narrow band where there is no more than
// usually stays, it is turned down. Where a voice is louder, nothing changes.
static int band(int k) { return k < 24 ? k / 4 : k < 72 ? 6 + (k - 24) / 8 : k < 168 ? 12 + (k - 72) / 24 : 16 + (k >= 212); }
static void soften(struct echo *s, float *e, const float *y)
{
	float re[N], im[N], er[F], ei[F];
	for (int i = 0; i < M; i++) {
		re[i] = s->olde[i] * s->win[i]; re[M + i] = e[i] * s->win[M + i];
		im[i] = s->oldy[i] * s->win[i]; im[M + i] = y[i] * s->win[M + i];
	}
	memcpy(s->olde, e, sizeof(s->olde));
	memcpy(s->oldy, y, sizeof(s->oldy));
	// Two real signals in one go.
	fft(s, re, im, 0);
	float eb[BANDS] = {0}, yb[BANDS] = {0};
	for (int k = 0; k < F; k++) {
		int j = (N - k) % N;
		er[k] = (re[k] + re[j]) / 2; ei[k] = (im[k] - im[j]) / 2;
		float yr = (im[k] + im[j]) / 2, yi = (re[j] - re[k]) / 2;
		s->es[k] = 0.5f * s->es[k] + 0.5f * (er[k] * er[k] + ei[k] * ei[k]);
		s->ys[k] = 0.6f * s->ys[k] + 0.4f * (yr * yr + yi * yi);
		eb[band(k)] += s->es[k]; yb[band(k)] += s->ys[k];
	}
	for (int b = 0; b < BANDS; b++) {
		if (yb[b] < 1e-5f) continue;
		float now = eb[b] / yb[b];
		s->left[b] = now < s->left[b] ? 0.8f * s->left[b] + 0.2f * now : s->left[b] * 1.004f;
		if (s->left[b] > 1) s->left[b] = 1;
	}
	for (int k = 0; k < F; k++) {
		float g = 1 - OVER * s->left[band(k)] * s->ys[k] / (s->es[k] + 1e-12f);
		if (g < LEAST) g = LEAST;
		s->keep[k] = g > s->keep[k] ? g : 0.5f * s->keep[k] + 0.5f * g;
		er[k] *= s->keep[k]; ei[k] *= s->keep[k];
	}
	home(s, er, ei, re);
	for (int i = 0; i < M; i++) { e[i] = s->tail[i] + re[i] * s->win[i]; s->tail[i] = re[M + i] * s->win[M + i]; }
}

static void step(struct echo *s)
{
	float re[N], im[N] = {0}, yr[F] = {0}, yi[F] = {0}, er[N] = {0}, ei[N] = {0}, y[N], e[M];
	memcpy(re, s->ref, sizeof(re));
	fft(s, re, im, 0);
	s->at = (s->at + P - 1) % P;
	memcpy(s->xr[s->at], re, sizeof(float) * F);
	memcpy(s->xi[s->at], im, sizeof(float) * F);
	double play = 0;
	for (int i = 0; i < M; i++) play += s->ref[M + i] * (double)s->ref[M + i];
	for (int p = 0; p < P; p++) {
		const float *xr = s->xr[(s->at + p) % P], *xi = s->xi[(s->at + p) % P], *wr = s->wr[p], *wi = s->wi[p];
		for (int k = 0; k < F; k++) { yr[k] += xr[k] * wr[k] - xi[k] * wi[k]; yi[k] += xr[k] * wi[k] + xi[k] * wr[k]; }
	}
	home(s, yr, yi, y);
	double heard = 0, guess = 0, left = 0;
	for (int i = 0; i < M; i++) {
		e[i] = s->mic[i] - y[M + i];
		heard += s->mic[i] * (double)s->mic[i]; guess += y[M + i] * (double)y[M + i]; left += e[i] * (double)e[i];
	}
	// It made things louder: it is wrong at the moment, and the microphone is right as it is.
	if (left > heard * 1.05) { memcpy(e, s->mic, sizeof(e)); }
	for (int i = 0; i < M; i++) er[M + i] = s->mic[i] - y[M + i];
	fft(s, er, ei, 0);

	// ---- Learning ----
	float any = 0, wide[F];
	for (int k = 0; k < F; k++) {
		float now = er[k] * er[k] + ei[k] * ei[k];
		s->near[k] = 0.8f * s->near[k] + 0.2f * now;
		wide[k] = now > s->near[k] ? now : s->near[k];
	}
	float gr[F], gi[F];
	float sum[F];
	for (int k = 0; k < F; k++) {
		sum[k] = 0;
		for (int p = 0; p < P; p++) {
			int q = (s->at + p) % P;
			sum[k] += s->p[p][k] * (s->xr[q][k] * s->xr[q][k] + s->xi[q][k] * s->xi[q][k]);
		}
		any += sum[k];
	}
	if (any > 1e-9f)
		for (int p = 0; p < P; p++) {
			int q = (s->at + p) % P;
			const float *xr = s->xr[q], *xi = s->xi[q];
			for (int k = 0; k < F; k++) {
				float mu = s->p[p][k] / (0.5f * sum[k] + wide[k] + 1e-7f), x2 = xr[k] * xr[k] + xi[k] * xi[k];
				gr[k] = mu * (xr[k] * er[k] + xi[k] * ei[k]);
				gi[k] = mu * (xr[k] * ei[k] - xi[k] * er[k]);
				float keep = 1 - 0.5f * mu * x2;
				if (keep < 0) keep = 0;
				s->p[p][k] = STAY * STAY * keep * s->p[p][k] + (1 - STAY * STAY) * (s->wr[p][k] * s->wr[p][k] + s->wi[p][k] * s->wi[p][k] + 1e-6f);
			}
			// Only as long as one step: the rest belongs to the next part.
			float t[N], ti[N] = {0};
			home(s, gr, gi, t);
			memset(t + M, 0, sizeof(float) * M);
			fft(s, t, ti, 0);
			for (int k = 0; k < F; k++) { s->wr[p][k] += t[k]; s->wi[p][k] += ti[k]; }
		}

	// ---- What is left of the speakers alone ----
	// How much is left while nobody speaks is known from the quietest moments. As long as there is no
	// more than that, nothing is passed on; a voice is passed on as it is.
	s->loud = 0.7 * s->loud + 0.3 * guess;
	s->said = 0.7 * s->said + 0.3 * left;
	double floor_ = M * 1e-7;
	if (s->loud > floor_ * 10) {
		double now = s->said / s->loud;
		s->leak = now < s->leak ? 0.7 * s->leak + 0.3 * now : s->leak * 1.004;
		if (s->leak > 1) s->leak = 1;
		if (s->said > s->loud * s->leak * 8 + floor_) { if (++s->turn >= 2) s->hold = 22; }
		else s->turn = 0;
	} else s->hold = 22;
	if (play < floor_ && s->loud <= floor_ * 10) s->hold = 22;
	float to = s->hold > 0 ? 1.f : 0.f;
	if (s->hold > 0) s->hold--;
	soften(s, e, y + M);
	memcpy(s->line[s->head], e, sizeof(e));
	s->head = (s->head + 1) % (LAG + 1);
	float *old = s->line[s->head], from = s->gain;
	for (int i = 0; i < M; i++) s->out[i] = old[i] * (from + (to - from) * i / M);
	s->gain = to;
}

// Any number of samples at once. What comes out is M + LAG * M samples behind.
void echo_run(struct echo *s, const float *mic, const float *ref, float *out, unsigned n)
{
	for (unsigned i = 0; i < n; i++) {
		out[i] = s->out[s->fill];
		s->mic[s->fill] = mic[i];
		s->ref[M + s->fill] = ref[i];
		if (++s->fill == M) {
			step(s);
			memmove(s->ref, s->ref + M, sizeof(float) * M);
			s->fill = 0;
		}
	}
}
