import React, { memo, useState } from 'react';
import { Music2 } from 'lucide-react';
import type { SongResult } from '../../types';
import { getSongArtistLabel } from '../../services/onlineMusic/songMetadata';
import { usePlaybackStore } from '../../stores/usePlaybackStore';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';
import { scratchpadCoverUrl } from '../app/scratchpad/scratchpadCover';
import { liquidGlassClass } from '../app/liquidGlass/liquidGlass';

// src/components/playback-history/ListeningSongRow.tsx
// 听歌统计与推荐里的一行歌：封面、歌名、歌手与一行说明，右边一个数字（收听次数之类）。
// 点一行插进队列播放（和「最近播放」页同一套动作）。

type ListeningSongRowProps = {
    song: SongResult;
    /** 歌手下面的一行说明（推荐理由、来源等）。 */
    detail: string;
    /** 右边的一小段数字或文字，没有就不显示。 */
    badge?: string;
    onPlay: (song: SongResult) => void;
};

export const ListeningSongRow: React.FC<ListeningSongRowProps> = memo(({ song, detail, badge, onPlay }) => {
    const currentSong = usePlaybackStore(state => state.currentSong);
    const [coverFailed, setCoverFailed] = useState(false);
    const coverUrl = coverFailed ? undefined : scratchpadCoverUrl(song, 40);
    const isPlaying = currentSong !== null && getPlaybackSongKey(currentSong) === getPlaybackSongKey(song);
    const artistLabel = getSongArtistLabel(song);
    return (
        <div
            role="button"
            tabIndex={0}
            onClick={() => onPlay(song)}
            onKeyDown={event => {
                if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) {
                    event.preventDefault();
                    onPlay(song);
                }
            }}
            className={`st-t-fast group relative flex cursor-pointer items-center gap-3 rounded-lg py-1 pl-3 pr-1.5 transition-colors ${liquidGlassClass('row', { press: true })} ${isPlaying ? 'bg-[var(--st-fill)]' : 'hover:bg-[var(--st-fill)] focus-visible:bg-[var(--st-fill)]'}`}
        >
            {isPlaying && <span aria-hidden className="absolute inset-y-2 left-0 w-[3px] rounded-r-sm bg-[var(--st-accent)]" />}
            {coverUrl ? (
                <img
                    src={coverUrl}
                    alt=""
                    onError={() => setCoverFailed(true)}
                    className="h-10 w-10 shrink-0 rounded-md object-cover"
                />
            ) : (
                <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-[var(--st-fill2)] text-[color:var(--st-t3)]">
                    <Music2 size={18} />
                </span>
            )}
            <div className="min-w-0 flex-1">
                <div className={`truncate text-[13px] leading-[19px] ${isPlaying ? 'font-semibold' : ''}`}>{song.name}</div>
                <div className="truncate text-xs leading-[17px] text-[color:var(--st-t3)]">
                    {artistLabel}{detail ? ` · ${detail}` : ''}
                </div>
            </div>
            {badge && (
                <span className="shrink-0 tabular-nums text-xs leading-[17px] text-[color:var(--st-t3)]">{badge}</span>
            )}
        </div>
    );
});
