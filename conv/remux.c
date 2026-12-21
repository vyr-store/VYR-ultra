// Mirrors `ffmpeg -itsscale 2 -i IN -c copy OUT.mp4` (FFmpeg 7.1 CLI, single input,
// default stream selection, no other options) using libavformat directly.
#include <libavformat/avformat.h>
#include <libavcodec/avcodec.h>
#include <libavutil/mathematics.h>
#include <stdio.h>
#include <string.h>

#ifdef __EMSCRIPTEN__
#include <emscripten.h>
// JS side: receives every output write (pos, ptr, len) and packet source info.
EM_JS(void, js_write, (double pos, const uint8_t *buf, int len), { Module.onWrite(pos, buf, len); });
EM_JS(void, js_pkt, (int out_idx, double src_pos, int size), { Module.onPkt(out_idx, src_pos, size); });
EM_JS(void, js_mark, (void), { Module.onTrailer(); });
EM_JS(void, js_progress, (double done), { if (Module.onProgress) Module.onProgress(done); });
static int64_t opos = 0, oend = 0;
static int w_cb(void *o, const uint8_t *buf, int n) { js_write((double)opos, buf, n); opos += n; if (opos > oend) oend = opos; return n; }
static int64_t s_cb(void *o, int64_t off, int wh) {
    wh &= ~AVSEEK_FORCE;
    if (wh == AVSEEK_SIZE) return oend;
    if (wh == SEEK_SET) opos = off; else if (wh == SEEK_CUR) opos += off; else if (wh == SEEK_END) opos = oend + off;
    return opos;
}
#endif

static double TS_SCALE = 2.0;

typedef struct { int in_idx; int is_audio; int64_t last_mux_dts; int64_t rescale_last; int started; } OS;

#ifdef __EMSCRIPTEN__
EMSCRIPTEN_KEEPALIVE
#endif
int run(const char *in, const char *out)
{
    AVFormatContext *ic = NULL, *oc = NULL;
    AVPacket *pkt = av_packet_alloc();
    int ret;
#ifdef __EMSCRIPTEN__
    opos = oend = 0;
#endif
    if (!pkt) return -900;
    if ((ret = avformat_open_input(&ic, in, NULL, NULL)) < 0) return -1000 + ret;
    if ((ret = avformat_find_stream_info(ic, NULL)) < 0) return -2000 + ret;

    // input ts_offset (no -ss, no -copyts): -(start_time)
    int64_t ts_offset = ic->start_time != AV_NOPTS_VALUE ? -ic->start_time : 0;

    // default stream selection: best video (area), best audio (channels)
    int vbest = -1, abest = -1, vscore = 0, ascore = 0;
    for (int i = 0; i < ic->nb_streams; i++) {
        AVStream *st = ic->streams[i];
        if (st->codecpar->codec_type == AVMEDIA_TYPE_VIDEO) {
            int score = st->codecpar->width * st->codecpar->height
                + 100000000 * !!(st->event_flags & AVSTREAM_EVENT_FLAG_NEW_PACKETS)
                + 5000000 * !!(st->disposition & AV_DISPOSITION_DEFAULT);
            if (st->disposition & AV_DISPOSITION_ATTACHED_PIC) score = 1;
            if (score > vscore) { vscore = score; vbest = i; }
        } else if (st->codecpar->codec_type == AVMEDIA_TYPE_AUDIO) {
            int score = st->codecpar->ch_layout.nb_channels
                + 100000000 * !!(st->event_flags & AVSTREAM_EVENT_FLAG_NEW_PACKETS)
                + 5000000 * !!(st->disposition & AV_DISPOSITION_DEFAULT);
            if (score > ascore) { ascore = score; abest = i; }
        }
    }
    if (vbest < 0) return -3000;

    if ((ret = avformat_alloc_output_context2(&oc, NULL, "mp4", out)) < 0) return -4000 + ret;
    OS os[2]; int nos = 0;
    int *map = av_malloc_array(ic->nb_streams ? ic->nb_streams : 1, sizeof(*map));
    if (!map) return -4100;
    for (unsigned i = 0; i < ic->nb_streams; i++) map[i] = -1;
    int sel[2] = { vbest, abest };
    for (int k = 0; k < 2; k++) {
        if (sel[k] < 0) continue;
        AVStream *ist = ic->streams[sel[k]];
        AVStream *ost = avformat_new_stream(oc, NULL);
        AVCodecParameters *par = avcodec_parameters_alloc();
        AVCodecContext *cc = avcodec_alloc_context3(NULL);
        if (!ost || !par || !cc) return -4200;
        if (avcodec_parameters_to_context(cc, ist->codecpar) < 0 ||
            avcodec_parameters_from_context(par, cc) < 0) return -4300;
        avcodec_free_context(&cc);
        // codec tag handling as in streamcopy_init (par->codec_tag starts at 0 there)
        {
            uint32_t codec_tag = 0, tmp;
            const struct AVCodecTag *const *ct = oc->oformat->codec_tag;
            if (!ct || av_codec_get_id(ct, par->codec_tag) == par->codec_id ||
                !av_codec_get_tag2(ct, par->codec_id, &tmp))
                codec_tag = par->codec_tag;
            par->codec_tag = codec_tag;
        }
        ost->avg_frame_rate = ist->avg_frame_rate;
        ost->time_base = av_add_q(ist->time_base, (AVRational){0, 1});
        if (par->codec_type == AVMEDIA_TYPE_AUDIO) {
            if ((par->block_align == 1 || par->block_align == 1152 || par->block_align == 576) &&
                par->codec_id == AV_CODEC_ID_MP3) par->block_align = 0;
            if (par->codec_id == AV_CODEC_ID_AC3) par->block_align = 0;
        } else if (par->codec_type == AVMEDIA_TYPE_VIDEO) {
            AVRational sar = ist->sample_aspect_ratio.num ? ist->sample_aspect_ratio : par->sample_aspect_ratio;
            ost->sample_aspect_ratio = par->sample_aspect_ratio = sar;
            ost->r_frame_rate = ist->r_frame_rate;
        }
        av_dict_copy(&ost->metadata, ist->metadata, AV_DICT_DONT_OVERWRITE);
        ost->disposition = ist->disposition;
        avcodec_parameters_copy(ost->codecpar, par);
        avcodec_parameters_free(&par);
        os[nos] = (OS){ sel[k], ost->codecpar->codec_type == AVMEDIA_TYPE_AUDIO, AV_NOPTS_VALUE, AV_NOPTS_VALUE, 0 };
        map[sel[k]] = nos++;
    }
    for (int i = 0; i < ic->nb_streams; i++) if (map[i] < 0) ic->streams[i]->discard = AVDISCARD_ALL;

    av_dict_copy(&oc->metadata, ic->metadata, AV_DICT_DONT_OVERWRITE);
    av_dict_set(&oc->metadata, "creation_time", NULL, 0);
    av_dict_set(&oc->metadata, "company_name", NULL, 0);
    av_dict_set(&oc->metadata, "product_name", NULL, 0);
    av_dict_set(&oc->metadata, "product_version", NULL, 0);
    av_dict_set(&oc->metadata, "encoder", LIBAVFORMAT_IDENT, 0);

#ifdef __EMSCRIPTEN__
    unsigned char *iobuf = av_malloc(1 << 16);
    oc->pb = avio_alloc_context(iobuf, 1 << 16, 1, NULL, NULL, w_cb, s_cb);
    oc->pb->seekable = AVIO_SEEKABLE_NORMAL;
#else
    if ((ret = avio_open(&oc->pb, out, AVIO_FLAG_WRITE)) < 0) return -5000 + ret;
#endif
    if ((ret = avformat_write_header(oc, NULL)) < 0) return -6000 + ret;

    int64_t total = ic->duration > 0 ? ic->duration : 0;
    while (av_read_frame(ic, pkt) >= 0) {
        int oi = pkt->stream_index < (int)ic->nb_streams ? map[pkt->stream_index] : -1;
        if (oi < 0) { av_packet_unref(pkt); continue; }
        OS *s = &os[oi];
        AVStream *ist = ic->streams[pkt->stream_index], *ost = oc->streams[oi];
        AVRational tb = ist->time_base;
        // ts_fixup
        if (pkt->dts != AV_NOPTS_VALUE) pkt->dts += av_rescale_q(ts_offset, AV_TIME_BASE_Q, tb);
        if (pkt->pts != AV_NOPTS_VALUE) pkt->pts += av_rescale_q(ts_offset, AV_TIME_BASE_Q, tb);
        if (pkt->pts != AV_NOPTS_VALUE) pkt->pts *= TS_SCALE;
        if (pkt->dts != AV_NOPTS_VALUE) pkt->dts *= TS_SCALE;
        // of_streamcopy
        if (!s->started && !(pkt->flags & AV_PKT_FLAG_KEY)) { av_packet_unref(pkt); continue; }
        if (s->is_audio && pkt->dts != AV_NOPTS_VALUE) pkt->pts = pkt->dts;
        s->started = 1;
        // mux_fixup_ts
        if (s->is_audio) {
            int duration = av_get_audio_frame_duration2(ost->codecpar, pkt->size);
            if (!duration) duration = ost->codecpar->frame_size;
            pkt->dts = av_rescale_delta(tb, pkt->dts, (AVRational){1, ost->codecpar->sample_rate}, duration,
                                        &s->rescale_last, ost->time_base);
            pkt->pts = pkt->dts;
            pkt->duration = av_rescale_q(pkt->duration, tb, ost->time_base);
        } else
            av_packet_rescale_ts(pkt, tb, ost->time_base);
        pkt->time_base = ost->time_base;
        if (pkt->dts != AV_NOPTS_VALUE && pkt->pts != AV_NOPTS_VALUE && pkt->dts > pkt->pts) {
            pkt->pts = pkt->dts = pkt->pts + pkt->dts + s->last_mux_dts + 1
                - FFMIN3(pkt->pts, pkt->dts, s->last_mux_dts + 1)
                - FFMAX3(pkt->pts, pkt->dts, s->last_mux_dts + 1);
        }
        if (pkt->dts != AV_NOPTS_VALUE && s->last_mux_dts != AV_NOPTS_VALUE) {
            int64_t max = s->last_mux_dts + !(oc->oformat->flags & AVFMT_TS_NONSTRICT);
            if (pkt->dts < max) {
                if (pkt->pts >= pkt->dts) pkt->pts = FFMAX(pkt->pts, max);
                pkt->dts = max;
            }
        }
        s->last_mux_dts = pkt->dts;
        pkt->stream_index = oi;
#ifdef __EMSCRIPTEN__
        js_pkt(oi, (double)pkt->pos, pkt->size);
        if (total) js_progress((double)av_rescale_q(pkt->dts, ost->time_base, AV_TIME_BASE_Q) / TS_SCALE / total);
#endif
        if ((ret = av_interleaved_write_frame(oc, pkt)) < 0) return -7000 + ret;
    }
#ifdef __EMSCRIPTEN__
    js_mark();
#endif
    if ((ret = av_write_trailer(oc)) < 0) return -8000 + ret;
#ifdef __EMSCRIPTEN__
    avio_flush(oc->pb);
    avio_context_free(&oc->pb);
#else
    avio_closep(&oc->pb);
#endif
    avformat_free_context(oc);
    avformat_close_input(&ic);
    av_packet_free(&pkt);
    av_free(map);
    return 0;
}

#ifndef __EMSCRIPTEN__
int main(int argc, char **argv) { int r = run(argv[1], argv[2]); if (r) fprintf(stderr, "err %d\n", r); return r != 0; }
#endif
