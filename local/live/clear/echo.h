// See echo.c.
struct echo;
struct echo *echo_new(void);
void echo_reset(struct echo *s);
void echo_free(struct echo *s);
void echo_run(struct echo *s, const float *mic, const float *ref, float *out, unsigned n);
