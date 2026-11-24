import React from 'react';
import type { LibraryAccountActionId } from '../../core/account/account.contract';
import type { LibraryActionId, LibraryArtistActionId, LibraryHomeActionId, LibrarySuiteManifest } from '../../core/suite/suite.contract';

// src/library/suites/masonry/entry.ts
// 瀑布流 suite：首页是高低错落的封面卡片墙（见 LibraryMasonryHome），集合页是曲目的卡片墙
// （LibraryMasonryCollection），歌手页是热门歌曲行列表与专辑卡片墙（LibraryMasonryArtist），
// 账户 surface 是待确认切换的确认框（LibraryMasonryAccount）。P8 起四个 surface 都声明，不再回退网格。
// - 首页（LibraryMasonryHome / LibraryMasonryDirectory）实际做到的动作：
//   - directory-filter：目录会话的筛选（命令面板的筛选框，瀑布流目录里共用 GridMap 的那一个）；
//   - directory-select / directory-play-selection / directory-enqueue-selection / directory-create-playlist /
//     directory-remove-selection：本地文件夹 / 专辑 / 歌手 section 的批量选择与批量动作（卡片封面上的复选框、
//     Insert、Ctrl+A、Ctrl+Enter 播范围、顶栏按钮）；
//   - directory-rescan-root / directory-remove-root / directory-clear-ignore：焦点导入根 / 被忽略文件夹上的动作；
//   - directory-manage-hidden / directory-toggle-hidden：管理隐藏视图与焦点条目的隐藏 / 取消隐藏；
//   - home-import-folder / home-refresh-folders / home-import-playlist：本地列表右上角的导入与刷新；
//   - home-refresh-navidrome：Navidrome 列表右上角的刷新。
//   文件夹树展开不在瀑布流里，不声明——目录按分组平铺。
// - 集合页（LibraryMasonryCollection）：播放 / 入队焦点卡与范围、筛选、本地排序、重新拉取、续传；
//   变更动作：Delete 删焦点条目（每日推荐是不喜欢）、订阅星标 / 改名 / 删除集合、卡片上的手动匹配，
//   来源维护（重扫、导出、编辑实体、整理）经命令面板。卡片上的歌手 / 专辑名在能解析出目录引用时是按钮，
//   Alt+Enter / Alt+Shift+Enter 打开焦点卡的专辑 / 歌手（嵌套压栈，返回时焦点回到这一张卡）。
//   不声明 add-to-playlist / create-playlist / save-to-playlist / collect(-scope) / daily-date / set-cover：
//   加入歌单要一个歌单选择器、每日推荐日期要一个日期选择器、设封面要一个封面选择器，瀑布流还没有。
// - 歌手页（LibraryMasonryArtist）：Enter 播放焦点热门歌曲（以可播放的热门歌曲为队列）、Shift+Enter 入队，
//   Ctrl+Enter 播放全部、Ctrl+Shift+Enter 加入热门歌曲；命令面板筛选专辑；状态栏的重新加载与「重试」
//   （加载失败从头、专辑分页失败从失败处续）；本地歌手的编辑（宿主的实体对话框）；Enter / 单击打开专辑，
//   歌曲行上的歌手 / 专辑链接打开嵌套的歌手页 / 专辑；在线歌手的「全部歌曲」压进一层 artist_songs 集合。
// - 账户（LibraryMasonryAccount 与首页在线页签的平台列表）：全部 7 个动作都实现。
//   - account-switch-confirm：确认框里的切换确认，Enter / Esc（LibraryMasonryAccount，ConfirmDialog）。
//   - account-select / account-logout：首页在线页签的平台列表（未登录时就是页签内容，已登录时 F2 打开），Enter 选平台、
//     Delete 登出当前且已登录的平台。
//   - account-login / account-login-method / account-login-diagnostics / account-backend-restart：选未登录的平台打开共用的
//     登录窗口（src/components/login），选方式、失败详情与诊断、本地服务重启都在窗口里。

const LibraryMasonryHome = React.lazy(() => import('./LibraryMasonryHome'));
const LibraryMasonryCollection = React.lazy(() => import('./LibraryMasonryCollection'));
const LibraryMasonryArtist = React.lazy(() => import('./LibraryMasonryArtist'));
const LibraryMasonryAccount = React.lazy(() => import('./LibraryMasonryAccount'));

const MASONRY_HOME_ACTIONS: readonly LibraryHomeActionId[] = [
    'directory-filter',
    'directory-select',
    'directory-play-selection',
    'directory-enqueue-selection',
    'directory-create-playlist',
    'directory-remove-selection',
    'directory-rescan-root',
    'directory-remove-root',
    'directory-clear-ignore',
    'directory-manage-hidden',
    'directory-toggle-hidden',
    'home-import-folder',
    'home-refresh-folders',
    'home-import-playlist',
    'home-refresh-navidrome',
];

const MASONRY_COLLECTION_ACTIONS: readonly LibraryActionId[] = [
    'play',
    'enqueue',
    'play-scope',
    'enqueue-scope',
    'filter',
    'sort',
    'reload',
    'resume-sync',
    'remove-entry',
    'subscribe',
    'rename',
    'delete-collection',
    'resync-folder',
    'resync-all-folders',
    'export-playlist',
    'edit-entity',
    'organize-song-info',
    'match-song',
    'open-album',
    'open-artist',
];

const MASONRY_ARTIST_ACTIONS: readonly LibraryArtistActionId[] = [
    'play',
    'enqueue',
    'play-scope',
    'enqueue-scope',
    'filter',
    'reload',
    'resume-sync',
    'edit-entity',
    'open-album',
    'open-artist',
    'open-all-songs',
];

const MASONRY_ACCOUNT_ACTIONS: readonly LibraryAccountActionId[] = [
    'account-login',
    'account-login-method',
    'account-switch-confirm',
    'account-select',
    'account-logout',
    'account-login-diagnostics',
    'account-backend-restart',
];

const masonry: LibrarySuiteManifest = {
    id: 'masonry',
    labelKey: 'libraryTui.rendererMasonry',
    surfaces: {
        home: { component: LibraryMasonryHome, actions: MASONRY_HOME_ACTIONS },
        collection: { component: LibraryMasonryCollection, actions: MASONRY_COLLECTION_ACTIONS },
        artist: { component: LibraryMasonryArtist, actions: MASONRY_ARTIST_ACTIONS },
        account: { component: LibraryMasonryAccount, actions: MASONRY_ACCOUNT_ACTIONS },
    },
};

export default masonry;
