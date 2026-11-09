import type { OnlinePlaybackProvider, ProviderAudioSource } from '../../../types/onlineMusic';
import { normalizeSodaWebSong, sodaWebSongId } from './sodaWebNormalize';
import { requestSodaWeb } from './sodaWebTransport';

// Soda Web's playback side: one song's detail by id and its audio address.
// Route A: both go through requestSodaWeb, which throws until a backend is deployed (see
// sodaWebTransport.ts). Only standard quality is declared: no higher quality has a legal
// source, and the desktop adapter declares standard only for the same reason.
export const sodaWebPlayback: OnlinePlaybackProvider = {
    audioQualityLevels: ['standard'],
    // A VIP song's clip plays because third-party players get its whole audio encrypted only, not because of the account.
    previewNoticeKey: 'status.songVipFullUnavailable',
    async getSongDetail(id) {
        const raw = await requestSodaWeb('song_detail', { id: String(id) });
        return normalizeSodaWebSong(raw);
    },
    async getAudioSource(song, quality) {
        return requestSodaWeb<ProviderAudioSource>('audio', { id: sodaWebSongId(song), quality });
    },
    getAvailability() {
        // No playability check exists yet (Route B's check_tracks); nothing is known either way.
        return { state: 'unknown' };
    },
};
