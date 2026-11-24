import React from 'react';
import type { RowComponentProps } from 'react-window';
import { Disc3, Plus } from 'lucide-react';
import type { SongResult } from '../../../types';
import type { LibraryArtistAlbum } from '../../core/artist/artist.contract';
import { isSongUnavailable } from '../../../services/onlineMusic/songAvailability';
import { getSongArtistLabel } from '../../../services/onlineMusic/songMetadata';
import { formatTime } from '../../../utils/appPlaybackHelpers';
import { canResolveSongCatalogRef } from '../../../services/onlineMusic/catalogRefs';
import { resolveTrackAlbumLink, resolveTrackArtistLinks, type TrackArtistLink } from '../../core/shared/trackLinks';

// src/library/suites/list/LibraryListArtistRows.tsx
// 列表歌手页的两栏行：热门歌曲行（序号、歌名、歌手、专辑、时长，单击移动焦点，双击播放，行尾加号入队；
// 歌手 / 专辑名能解析出目录引用时是按钮）与专辑行（封面缩图、专辑名、年份 / 曲目数，单击移动焦点，双击打开）。
// 图标只用 lucide-react。

export const LIBRARY_LIST_ARTIST_SONG_COLUMNS = 'grid-cols-[2ch_5ch_minmax(0,3fr)_minmax(0,2fr)_minmax(0,2fr)_6ch_4ch]';
export const LIBRARY_LIST_ARTIST_ALBUM_COLUMNS = 'grid-cols-[48px_minmax(0,1fr)_auto]';
export const LIBRARY_LIST_ARTIST_ALBUM_ROW_HEIGHT = 56;

export type LibraryListArtistSongRowProps = {
    song: SongResult;
    index: number;
    entryKey: string;
    isFocused: boolean;
    accentBackground: string;
    accentColor: string;
    enqueueLabel: string;
    unavailableLabel: string;
    videoLabel: string;
    artistLinks: TrackArtistLink[];
    onOpenArtist?: (link: TrackArtistLink) => void;
    onOpenAlbum?: () => void;
    onFocus: () => void;
    onPlay: () => void;
    onEnqueue?: () => void;
};

export const LibraryListArtistSongRow: React.FC<LibraryListArtistSongRowProps> = ({
    song,
    index,
    entryKey,
    isFocused,
    accentBackground,
    accentColor,
    enqueueLabel,
    unavailableLabel,
    videoLabel,
    artistLinks,
    onOpenArtist,
    onOpenAlbum,
    onFocus,
    onPlay,
    onEnqueue,
}) => {
    const unavailable = isSongUnavailable(song);
    const tag = unavailable ? unavailableLabel : song.isVideo ? videoLabel : '';
    const hasArtistLink = artistLinks.some(link => link.targetId !== undefined);
    const albumName = song.album?.name || '';
    const canOpenAlbum = Boolean(onOpenAlbum && albumName && resolveTrackAlbumLink(song, canResolveSongCatalogRef));
    return (
        <div
            role="option"
            aria-selected={isFocused}
            data-list-row={index}
            data-library-entry={entryKey}
            className={`grid cursor-default select-none ${LIBRARY_LIST_ARTIST_SONG_COLUMNS} items-center gap-x-3 px-4 py-1 text-[13px]`}
            style={{ backgroundColor: isFocused ? accentBackground : undefined, opacity: unavailable ? 0.45 : undefined }}
            onClick={onFocus}
            onDoubleClick={onPlay}
        >
            <span style={{ color: isFocused ? accentColor : undefined }}>{isFocused ? '▸' : ''}</span>
            <span className="tabular-nums opacity-50">{index + 1}</span>
            <span className="truncate">
                {song.name}
                {tag ? <span className="opacity-70">{` (${tag})`}</span> : null}
            </span>
            <span className="truncate opacity-70">
                {hasArtistLink ? artistLinks.map((link, linkIndex) => (
                    <React.Fragment key={`${link.artist.id ?? 'artist'}-${linkIndex}`}>
                        {linkIndex > 0 ? ', ' : ''}
                        {link.targetId !== undefined ? (
                            <button
                                type="button"
                                data-list-link="artist"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    onOpenArtist?.(link);
                                }}
                                className="hover:underline hover:opacity-100"
                            >
                                {link.artist.name}
                            </button>
                        ) : link.artist.name}
                    </React.Fragment>
                )) : getSongArtistLabel(song)}
            </span>
            <span className="truncate opacity-55">
                {canOpenAlbum ? (
                    <button
                        type="button"
                        data-list-link="album"
                        onClick={(event) => {
                            event.stopPropagation();
                            onOpenAlbum?.();
                        }}
                        className="hover:underline hover:opacity-100"
                    >
                        {albumName}
                    </button>
                ) : albumName}
            </span>
            <span className="tabular-nums opacity-55">{formatTime((song.durationMs || 0) / 1000)}</span>
            <span>
                <button
                    type="button"
                    title={enqueueLabel}
                    aria-label={enqueueLabel}
                    onClick={(event) => {
                        event.stopPropagation();
                        onEnqueue?.();
                    }}
                    className="opacity-50 hover:opacity-100 disabled:opacity-20"
                    disabled={unavailable || !onEnqueue}
                >
                    <Plus size={15} />
                </button>
            </span>
        </div>
    );
};

export type LibraryListArtistAlbumRowProps = {
    albums: LibraryArtistAlbum[];
    entryKeys: string[];
    focusedRow: number;
    accentBackground: string;
    accentColor: string;
    onFocusRow: (row: number) => void;
    onOpenRow?: (row: number) => void;
};

export const LibraryListArtistAlbumRow = ({
    index,
    style,
    albums,
    entryKeys,
    focusedRow,
    accentBackground,
    accentColor,
    onFocusRow,
    onOpenRow,
}: RowComponentProps<LibraryListArtistAlbumRowProps>): React.ReactElement | null => {
    const album = albums[index];
    if (!album) return null;
    const isFocused = index === focusedRow;
    const year = album.publishedAt ? new Date(album.publishedAt).getFullYear() : undefined;
    return (
        <div
            role="option"
            aria-selected={isFocused}
            data-list-row={index}
            data-library-entry={entryKeys[index]}
            className={`grid cursor-default select-none ${LIBRARY_LIST_ARTIST_ALBUM_COLUMNS} items-center gap-x-3 px-4`}
            style={{ ...style, backgroundColor: isFocused ? accentBackground : undefined }}
            onClick={() => onFocusRow(index)}
            onDoubleClick={() => onOpenRow?.(index)}
        >
            <span className="relative h-12 w-12 shrink-0 overflow-hidden rounded-md">
                {album.coverUrl ? (
                    <img src={album.coverUrl} alt="" className="h-full w-full object-cover" loading="lazy" />
                ) : (
                    <span className="flex h-full w-full items-center justify-center opacity-40">
                        <Disc3 size={20} />
                    </span>
                )}
            </span>
            <span className="min-w-0">
                <span className="block truncate text-[14px] leading-5" style={isFocused ? { color: accentColor } : undefined}>
                    {album.name}
                </span>
                <span className="block truncate text-[12px] leading-5 opacity-55">
                    {[year ? String(year) : null, album.trackCount !== undefined ? String(album.trackCount) : null].filter(Boolean).join(' · ')}
                </span>
            </span>
            <span className="tabular-nums text-[12px] opacity-55">
                {album.trackCount !== undefined ? album.trackCount : ''}
            </span>
        </div>
    );
};
