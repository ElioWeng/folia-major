import type { ProviderLyricsResult } from '../../../types/onlineMusic';
import { parseLyricsByFormat } from '../../../utils/lyrics/parserCore';
import { record } from './sodaWebNormalize';

// Parse Soda Web lyrics into the shared LyricData shape.
// The guowenye backend answers /lyric with plain LRC text ({ lrc }), and its song
// detail embeds the same text as lyric.content; the earlier design's lyric_entity
// shape is accepted too, in case a session bridge returns it later. No translation
// lines: this backend returns none, and word-by-word timings only exist for krc.
export function parseSodaWebLyrics(raw: unknown): ProviderLyricsResult {
    const info = record(raw);
    const entity = record(info.lyric_entity);
    const lyricField = info.lyric;
    const content = typeof info.lrc === 'string' ? info.lrc
        : typeof lyricField === 'string' ? lyricField
        : typeof record(lyricField).content === 'string' ? record(lyricField).content
        : typeof entity.content === 'string' ? entity.content : '';
    const cleaned = content.replace(/\u0000/g, '');
    if (!cleaned.trim()) return { lyrics: null, mainText: '', isPureMusic: false };
    const type = entity.type === 'krc' ? 'krc' : 'lrc';
    const lyrics = parseLyricsByFormat(type, cleaned);
    return { lyrics: lyrics.lines.length ? lyrics : null, mainText: cleaned,
        wordByWordText: type === 'krc' ? cleaned : null, translationText: null, isPureMusic: false };
}
