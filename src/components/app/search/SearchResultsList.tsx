import React, { useEffect, useMemo, useRef, useState } from 'react';
import { List, useListRef } from 'react-window';
import type { UnifiedSong } from '../../../types';
import type { MediaId, OmniCollection } from '../../../types/onlineMusic';
import { useMediaQuery } from '../../../hooks/useMediaQuery';
import { subscribeConfirmedPlaybackStatus } from '../../../services/onlineMusic/confirmedPlaybackStatus';
import { SHORT_VIEWPORT_QUERY, getSearchRowHeights } from './searchRowHeights';
import SearchResultRow from './SearchResultRow';
import SearchCollectionRow from './SearchCollectionRow';

// src/components/app/search/SearchResultsList.tsx

/** 结果到了之后这么久，行的入场动画放完：再滚出来的行不再滑入（search.css 的 data-search-entered）。 */
const ROW_REVEAL_MS = 1000;

type SongHandlers = {
    /** 点一行播时，附上整页结果：方案 A 下整页入队（见 handleSearchResultPlay）。 */
    onPlayTrack: (track: UnifiedSong, pageTracks?: UnifiedSong[]) => void;
    onAddTrackToQueue: (track: UnifiedSong) => void;
    onCollectTrack?: (track: UnifiedSong) => void;
    canSaveTrackToPlaylist?: (track: UnifiedSong) => boolean;
    onSaveTrackToPlaylist?: (track: UnifiedSong) => void;
    onOpenArtist: (track: UnifiedSong, artistName: string, artistId?: MediaId, entityId?: string) => void;
    onOpenAlbum: (track: UnifiedSong, albumName: string, albumId?: MediaId, entityId?: string) => void;
};

type SearchResultsListProps = SongHandlers & {
    /** 单曲结果；搜专辑、歌单时给 collections。 */
    tracks?: UnifiedSong[];
    collections?: OmniCollection[];
    /** 换了这组结果（来源、种类或词变了）就再放一次入场动画。 */
    revealKey: string;
    scrollTop: number;
    onScrollTopChange: (scrollTop: number) => void;
    /** 列表滚动时的实时位置（不经过防抖）：搜索页矮视口下用它把页眉一起收走。 */
    onListScroll?: (scrollTop: number) => void;
    onOpenCollection: (collection: OmniCollection) => void;
};

type SongRowProps = SongHandlers & { tracks: UnifiedSong[] };
type CollectionRowProps = { collections: OmniCollection[]; onOpenCollection: (collection: OmniCollection) => void };

const SongRow = ({ index, style, tracks, ...handlers }: { index: number; style: React.CSSProperties } & SongRowProps) => (
    <SearchResultRow track={tracks[index]} index={index} style={style} {...handlers} />
);

const CollectionRow = ({ index, style, collections, onOpenCollection }: { index: number; style: React.CSSProperties } & CollectionRowProps) => (
    <SearchCollectionRow collection={collections[index]} index={index} style={style} onOpenCollection={onOpenCollection} />
);

const SearchResultsList: React.FC<SearchResultsListProps> = ({
    tracks,
    collections,
    revealKey,
    scrollTop,
    onScrollTopChange,
    onListScroll,
    onPlayTrack,
    onAddTrackToQueue,
    onCollectTrack,
    canSaveTrackToPlaylist,
    onSaveTrackToPlaylist,
    onOpenArtist,
    onOpenAlbum,
    onOpenCollection,
}) => {
    const listRef = useListRef(null);
    const latestScrollTopRef = useRef(scrollTop);
    const commitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    // 矮视口下行高收一档（64/72），和 search.css 里的收紧规则配成一套。
    const isShortViewport = useMediaQuery(SHORT_VIEWPORT_QUERY);
    const rowHeights = getSearchRowHeights(isShortViewport);
    // 入场放完的是哪一组结果：换组的那一次渲染里就不相等，行从第一帧起带着动画。
    const [enteredKey, setEnteredKey] = useState<string | null>(null);
    // A verdict recorded for a song re-renders the rows: a mounted row computed its tag
    // before the verdict existed, and without this it keeps that tag until a fresh search
    // re-mounts it. The version itself is only a memo dependency below.
    const [verdictVersion, setVerdictVersion] = useState(0);
    useEffect(() => subscribeConfirmedPlaybackStatus(() => setVerdictVersion(version => version + 1)), []);
    const isCollectionList = Boolean(collections);
    const rowCount = collections ? collections.length : tracks?.length ?? 0;
    const songRowProps = useMemo<SongRowProps>(() => ({
        tracks: tracks ?? [],
        // 行只点一首歌：把整页结果一起交给播放入口，由它整页入队；行本身不知道队列。
        onPlayTrack: (track) => onPlayTrack(track, tracks ?? []),
        onAddTrackToQueue,
        onCollectTrack,
        canSaveTrackToPlaylist,
        onSaveTrackToPlaylist,
        onOpenArtist,
        onOpenAlbum,
        // eslint-disable-next-line react-hooks/exhaustive-deps -- verdictVersion only busts this memo: a new verdict must rebuild the props so mounted rows recompute their tag
    }), [canSaveTrackToPlaylist, onAddTrackToQueue, onCollectTrack, onOpenAlbum, onOpenArtist, onPlayTrack, onSaveTrackToPlaylist, tracks, verdictVersion]);
    const collectionRowProps = useMemo<CollectionRowProps>(() => ({
        collections: collections ?? [],
        onOpenCollection,
    }), [collections, onOpenCollection]);

    useEffect(() => {
        const element = listRef.current?.element;
        if (element && Math.abs(element.scrollTop - scrollTop) > 1) {
            element.scrollTop = scrollTop;
        }
        latestScrollTopRef.current = scrollTop;
    }, [listRef, scrollTop, tracks, collections]);

    useEffect(() => {
        const timer = setTimeout(() => setEnteredKey(revealKey), ROW_REVEAL_MS);
        return () => clearTimeout(timer);
    }, [revealKey]);

    useEffect(() => () => {
        if (commitTimerRef.current) {
            clearTimeout(commitTimerRef.current);
        }
        onScrollTopChange(latestScrollTopRef.current);
    }, [onScrollTopChange]);

    const handleScroll = (event: React.UIEvent<HTMLDivElement>) => {
        latestScrollTopRef.current = event.currentTarget.scrollTop;
        onListScroll?.(event.currentTarget.scrollTop);
        if (commitTimerRef.current) {
            clearTimeout(commitTimerRef.current);
        }
        commitTimerRef.current = setTimeout(() => {
            onScrollTopChange(latestScrollTopRef.current);
        }, 120);
    };

    return (
        <div className="search-list h-full w-full" data-search-entered={enteredKey === revealKey ? '' : undefined}>
            {isCollectionList ? (
                <List
                    listRef={listRef}
                    rowCount={rowCount}
                    rowHeight={rowHeights.collection}
                    rowComponent={CollectionRow as any}
                    rowProps={collectionRowProps}
                    overscanCount={6}
                    className="custom-scrollbar"
                    style={{ height: '100%', width: '100%' }}
                    onScroll={handleScroll}
                />
            ) : (
                <List
                    listRef={listRef}
                    rowCount={rowCount}
                    rowHeight={rowHeights.song}
                    rowComponent={SongRow as any}
                    rowProps={songRowProps}
                    overscanCount={6}
                    className="custom-scrollbar"
                    style={{ height: '100%', width: '100%' }}
                    onScroll={handleScroll}
                />
            )}
        </div>
    );
};

export default SearchResultsList;
