import { describe, expect, it } from 'vitest';
import { normalizeNeteaseSong } from '@/services/onlineMusic/netease/neteaseProvider';
import { getProviderSongMetadata } from '@/services/onlineMusic/songMetadata';
import { getSizedCoverUrl } from '@/utils/coverUrl';

// test/unit/onlineMusic/neteaseSearchCover.test.ts
//
// Reproduction for Ma's 2026-12-06 report: searching 邓紫棋 on the NetEase tab shows a broken
// "?" cover on most rows (and a blank box on 光年之外). The raw cloudsearch answers below are the
// real ones from the api-enhanced proxy for that query (songCount 226): every one of the four rows
// carries al.picUrl. The test pins the whole row pipeline — normalize -> song metadata -> sized
// cover URL — to the loadable https URL the <img> actually receives.

const rawSongs = [
    {
        id: 30612793,
        name: '多远都要在一起',
        dt: 216880,
        fee: 1,
        t: 0,
        ar: [{ id: 7763, name: 'G.E.M.邓紫棋', tns: [], alias: ['G.E.M.', 'Gloria Tang'] }],
        al: { id: 3189002, name: '新的心跳', picUrl: 'http://p4.music.126.net/kVwk6b8Qdya8oDyGDcyAVA==/1364493930777368.jpg', pic: 1364493930777368 },
    },
    {
        id: 2083785152,
        name: '唯一',
        dt: 253735,
        fee: 1,
        t: 0,
        ar: [{ id: 7763, name: 'G.E.M.邓紫棋', tns: [], alias: ['G.E.M.', 'Gloria Tang'] }],
        al: { id: 174925713, name: 'T.I.M.E.', picUrl: 'http://p3.music.126.net/aJWtwvdYRXvKUpAE2C6NoA==/109951168919708423.jpg', pic: 109951168919708420 },
    },
    {
        id: 449818741,
        name: '光年之外',
        dt: 235505,
        fee: 1,
        t: 0,
        ar: [{ id: 7763, name: 'G.E.M.邓紫棋', tns: [], alias: ['G.E.M.', 'Gloria Tang'] }],
        al: { id: 35093341, name: '光年之外', picUrl: 'http://p4.music.126.net/fkqFqMaEt0CzxYS-0NpCog==/18587244069235039.jpg', pic: 18587244069235039 },
    },
    {
        id: 234015,
        name: 'A.I.N.Y. 爱你',
        dt: 226800,
        fee: 1,
        t: 0,
        ar: [{ id: 7763, name: 'G.E.M.邓紫棋', tns: [], alias: ['G.E.M.', 'Gloria Tang'] }],
        al: { id: 23505, name: '18', picUrl: 'http://p4.music.126.net/dXDhqpTwGojlB6GOmmjtNw==/109951172128634262.jpg', pic: 109951172128634262 },
    },
];

const expectedCover = (host: string, hash: string, file: string) => (
    `https://${host}.music.126.net/${hash}/${file}?param=120y120`
);

describe('netease search result covers', () => {
    it('keeps every searched song cover through normalize -> metadata -> sized URL', () => {
        const expected = [
            expectedCover('p4', 'kVwk6b8Qdya8oDyGDcyAVA==', '1364493930777368.jpg'),
            expectedCover('p3', 'aJWtwvdYRXvKUpAE2C6NoA==', '109951168919708423.jpg'),
            expectedCover('p4', 'fkqFqMaEt0CzxYS-0NpCog==', '18587244069235039.jpg'),
            expectedCover('p4', 'dXDhqpTwGojlB6GOmmjtNw==', '109951172128634262.jpg'),
        ];
        rawSongs.forEach((raw, index) => {
            const track = normalizeNeteaseSong(raw);
            const metadata = getProviderSongMetadata(track);
            expect(metadata.coverUrl).toBe(expected[index].split('?')[0]);
            expect(getSizedCoverUrl(metadata.coverUrl, 120)).toBe(expected[index]);
        });
    });

    it('re-normalizing an already normalized song keeps its cover', () => {
        const track = normalizeNeteaseSong(rawSongs[2]);
        const again = normalizeNeteaseSong(track as unknown as Record<string, unknown>);
        expect(again.album.coverUrl).toBe('https://p4.music.126.net/fkqFqMaEt0CzxYS-0NpCog==/18587244069235039.jpg');
        expect(getProviderSongMetadata(again).coverUrl).toBe('https://p4.music.126.net/fkqFqMaEt0CzxYS-0NpCog==/18587244069235039.jpg');
    });
});
