// A microphone of its own for Opensky, "Opensky microphone": the usual one without what the speakers
// play at the moment (echo.c). It listens only while somebody records from it, and it ends when its
// standard input does, so with Opensky. On standard output it says "ready", and then, while it
// listens, what the speakers play: 16 kHz, mono, 16 bits.
//
// PipeWire has a module for this, but that throws away sound of the speakers whenever two blocks
// aren't equally long, and then the way to the microphone can't be learned. Here both sounds are put
// where the clock of the sound graph says they belong.
#include "echo.h"
#include <pipewire/pipewire.h>
#include <spa/param/audio/format-utils.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define RATE 16000
#define RING 32768          // 2 s
#define SLIP 48             // 3 ms: a block that is this far from its place was not the next one.
#define at(i) ((i) & (RING - 1))

struct side {
	struct pw_stream *stream;
	struct spa_hook hook;
	struct spa_io_position *clock;
	float ring[RING];
	int64_t end;            // Where its next sample belongs.
	int block, on;
};
static struct side mic, speakers;
static struct pw_stream *source;
static struct spa_hook source_hook;
static struct pw_main_loop *loop;
static struct echo *echo;
static float clean[RING];
static int64_t done, made, given, spare;
static int turns;
// What the speakers played, for index.js: from the sound thread to the one that writes it.
static int16_t played[RING];
static uint32_t put, sent;

// As far as both are there. Speakers that are asleep aren't waited for: both come in the same round.
static void work(void)
{
	int64_t to = SPA_MIN(mic.end, SPA_MAX(speakers.end, mic.end - 2 * mic.block));
	if (to - done > RING / 2 || done > mic.end) done = to;
	while (done < to) {
		float m[256], s[256], o[256];
		int n = SPA_MIN(to - done, 256);
		for (int i = 0; i < n; i++) {
			m[i] = mic.ring[at(done + i)]; s[i] = speakers.ring[at(done + i)];
			mic.ring[at(done + i)] = speakers.ring[at(done + i)] = 0;
		}
		echo_run(echo, m, s, o, n);
		for (int i = 0; i < n; i++) {
			clean[at(made + i)] = o[i];
			played[at(put + i)] = SPA_CLAMPF(s[i], -1.f, 1.f) * 32767;
		}
		__atomic_store_n(&put, put + n, __ATOMIC_RELEASE);
		done += n;
		made += n;
	}
}
static void hear(void *data)
{
	struct side *it = data;
	struct pw_buffer *b = pw_stream_dequeue_buffer(it->stream);
	if (!b) return;
	struct spa_data *d = &b->buffer->datas[0];
	const float *x = d->data ? SPA_PTROFF(d->data, SPA_MIN(d->chunk->offset, d->maxsize), const float) : NULL;
	int n = x ? SPA_MIN(d->chunk->size, d->maxsize) / sizeof(float) : 0;
	if (it->clock && it->clock->clock.rate.denom) {
		int64_t place = (int64_t)((double)it->clock->clock.position * RATE * it->clock->clock.rate.num / it->clock->clock.rate.denom);
		if (!it->on || place - it->end > SLIP || it->end - place > SLIP) it->end = place;
		it->on = 1;
	}
	n = SPA_MIN(n, RING / 4);
	for (int i = 0; i < n; i++) it->ring[at(it->end + i)] = x[i];
	it->end += n;
	it->block = n;
	pw_stream_queue_buffer(it->stream, b);
	work();
}
static void clocked(void *data, uint32_t id, void *area, uint32_t size)
{
	if (id == SPA_IO_Position) ((struct side *)data)->clock = area;
}
static void give(void *data)
{
	struct pw_buffer *b = pw_stream_dequeue_buffer(source);
	if (!b) return;
	struct spa_data *d = &b->buffer->datas[0];
	int n = d->data ? d->maxsize / sizeof(float) : 0;
	if (b->requested && (int)b->requested < n) n = b->requested;
	// What is said has to get there soon. After a gap there is more in hand than needed: what was
	// left over each time for two seconds is dropped, but for 8 ms.
	if (made - given > RING / 2 || given > made) given = SPA_MAX(made - 2 * n, 0);
	int wait = made - given < n;
	float *y = d->data;
	for (int i = 0; i < n; i++) y[i] = wait ? 0 : clean[at(given + i)];
	if (!wait) given += n;
	spare = SPA_MIN(spare, made - given);
	if ((turns += n) >= 2 * RATE) {
		if (spare > RATE / 60) given += spare - RATE / 125;
		spare = RING;
		turns = 0;
	}
	d->chunk->offset = 0;
	d->chunk->stride = sizeof(float);
	d->chunk->size = n * sizeof(float);
	pw_stream_queue_buffer(source, b);
}
static int plug(struct pw_stream *s, enum pw_direction way, enum pw_stream_flags more);
// The real microphone is taken only while somebody records from this one. The state of the stream
// doesn't tell: it goes on for as long as anything plays.
static void listen(int on)
{
	static int open;
	struct side *both[] = { &mic, &speakers };
	if (on == open) return;
	open = on;
	for (int i = 0; i < 2; i++) {
		if (!on) pw_stream_disconnect(both[i]->stream);
		both[i]->on = both[i]->block = 0;
		both[i]->clock = NULL;
		if (on && plug(both[i]->stream, PW_DIRECTION_INPUT, PW_STREAM_FLAG_AUTOCONNECT) < 0) pw_main_loop_quit(loop);
	}
}
static uint32_t links[64];
static int linked;
static void linking(void *data, uint32_t id, uint32_t rights, const char *type, uint32_t version, const struct spa_dict *props)
{
	const char *from = props && !strcmp(type, PW_TYPE_INTERFACE_Link) ? spa_dict_lookup(props, PW_KEY_LINK_OUTPUT_NODE) : NULL;
	if (!from || linked == 64 || (uint32_t)atoi(from) != pw_stream_get_node_id(source)) return;
	links[linked++] = id;
	listen(1);
}
static void unlinking(void *data, uint32_t id)
{
	for (int i = 0; i < linked; i++)
		if (links[i] == id) { links[i] = links[--linked]; break; }
	if (!linked) listen(0);
}
static const struct pw_registry_events watching = { PW_VERSION_REGISTRY_EVENTS, .global = linking, .global_remove = unlinking };
static void changed(void *data, enum pw_stream_state old, enum pw_stream_state now, const char *error)
{
	if (now == PW_STREAM_STATE_ERROR) pw_main_loop_quit(loop);
	if (now == PW_STREAM_STATE_PAUSED && old == PW_STREAM_STATE_CONNECTING) { puts("ready"); fflush(stdout); }
}
static void lost(void *data, enum pw_stream_state old, enum pw_stream_state now, const char *error)
{
	if (now == PW_STREAM_STATE_ERROR) pw_main_loop_quit(loop);
}
static const struct pw_stream_events hearing = { PW_VERSION_STREAM_EVENTS, .process = hear, .io_changed = clocked, .state_changed = lost };
static const struct pw_stream_events giving = { PW_VERSION_STREAM_EVENTS, .process = give, .state_changed = changed };

static int plug(struct pw_stream *s, enum pw_direction way, enum pw_stream_flags more)
{
	uint8_t room[1024];
	struct spa_pod_builder b = SPA_POD_BUILDER_INIT(room, sizeof(room));
	const struct spa_pod *p = spa_format_audio_raw_build(&b, SPA_PARAM_EnumFormat,
		&SPA_AUDIO_INFO_RAW_INIT(.format = SPA_AUDIO_FORMAT_F32, .rate = RATE, .channels = 1, .position = { SPA_AUDIO_CHANNEL_MONO }));
	return pw_stream_connect(s, way, PW_ID_ANY, PW_STREAM_FLAG_MAP_BUFFERS | PW_STREAM_FLAG_RT_PROCESS | more, &p, 1);
}
static void tell(void *data, uint64_t times)
{
	uint32_t to = __atomic_load_n(&put, __ATOMIC_ACQUIRE);
	if (to - sent > RING / 2) sent = to - RING / 2;
	while (sent != to) {
		uint32_t n = SPA_MIN(to - sent, RING - at(sent));
		if (write(1, played + at(sent), n * 2) != (ssize_t)n * 2) { pw_main_loop_quit(loop); return; }
		sent += n;
	}
}
static void over(void *data, int fd, uint32_t mask)
{
	char c[64];
	if (mask & (SPA_IO_HUP | SPA_IO_ERR) || read(fd, c, sizeof(c)) <= 0) pw_main_loop_quit(loop);
}
static void quit(void *data, int number) { pw_main_loop_quit(loop); }

#define GROUP PW_KEY_NODE_GROUP, "opensky-clear", PW_KEY_NODE_LINK_GROUP, "opensky-clear"
int main(int argc, char **argv)
{
	pw_init(&argc, &argv);
	loop = pw_main_loop_new(NULL);
	struct pw_loop *l = pw_main_loop_get_loop(loop);
	struct pw_context *context = pw_context_new(l, pw_properties_new("context.num-data-loops", "1", NULL), 0);
	struct pw_core *core = context ? pw_context_connect(context, NULL, 0) : NULL;
	echo = echo_new();
	if (!core || !echo) return 1;
	mic.stream = pw_stream_new(core, "Opensky", pw_properties_new(PW_KEY_NODE_NAME, "opensky-mic-in",
		PW_KEY_MEDIA_TYPE, "Audio", PW_KEY_MEDIA_CATEGORY, "Capture", PW_KEY_NODE_PASSIVE, "true", GROUP, NULL));
	speakers.stream = pw_stream_new(core, "Opensky speakers", pw_properties_new(PW_KEY_NODE_NAME, "opensky-mic-speakers",
		PW_KEY_MEDIA_TYPE, "Audio", PW_KEY_MEDIA_CATEGORY, "Capture", PW_KEY_STREAM_CAPTURE_SINK, "true",
		PW_KEY_NODE_PASSIVE, "true", GROUP, NULL));
	// Last of all to be anybody's usual microphone.
	source = pw_stream_new(core, "Opensky microphone", pw_properties_new(PW_KEY_NODE_NAME, "opensky-clear-mic",
		PW_KEY_NODE_DESCRIPTION, "Opensky microphone", PW_KEY_MEDIA_CLASS, "Audio/Source", PW_KEY_NODE_VIRTUAL, "true",
		PW_KEY_NODE_LATENCY, "256/16000", PW_KEY_PRIORITY_SESSION, "1", PW_KEY_PRIORITY_DRIVER, "1", GROUP, NULL));
	pw_stream_add_listener(mic.stream, &mic.hook, &hearing, &mic);
	pw_stream_add_listener(speakers.stream, &speakers.hook, &hearing, &speakers);
	pw_stream_add_listener(source, &source_hook, &giving, NULL);
	if (plug(source, PW_DIRECTION_OUTPUT, 0) < 0) return 1;
	static struct spa_hook hook;
	struct pw_registry *registry = pw_core_get_registry(core, PW_VERSION_REGISTRY, 0);
	pw_registry_add_listener(registry, &hook, &watching, NULL);
	pw_loop_add_io(l, 0, SPA_IO_IN | SPA_IO_HUP | SPA_IO_ERR, false, over, NULL);
	struct timespec soon = { 0, 50 * SPA_NSEC_PER_MSEC };
	pw_loop_update_timer(l, pw_loop_add_timer(l, tell, NULL), &soon, &soon, false);
	pw_loop_add_signal(l, SIGTERM, quit, NULL);
	pw_loop_add_signal(l, SIGINT, quit, NULL);
	pw_main_loop_run(loop);
	pw_context_destroy(context);
	return 0;
}
