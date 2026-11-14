import React from 'react';
import type { LibraryHomeActionId, LibrarySuiteManifest } from '../../core/suite/suite.contract';

// src/library/suites/masonry/entry.ts
// 瀑布流 suite（v1）：只实现首页（高低错落的封面卡片墙，见 LibraryMasonryHome）；集合页与歌手页不声明，
// 由默认 suite（grid）渲染——registry 的回退。账户 surface 也不声明，登录弹窗与切换确认框回退网格。
// v1 不做批量选择与隐藏管理（见 LibraryMasonryHomeLists 的注释），所以首页只声明筛选与导入 / 刷新这几个动作。

const LibraryMasonryHome = React.lazy(() => import('./LibraryMasonryHome'));

// 首页（LibraryMasonryHome / LibraryMasonryDirectory）实际做到的动作，与列表套件同一组：
// - directory-filter：目录会话的筛选（命令面板的筛选框，瀑布流目录里共用 GridMap 的那一个）；
// - home-import-folder / home-refresh-folders / home-import-playlist：本地列表右上角的导入与刷新；
// - home-refresh-navidrome：Navidrome 列表右上角的刷新。
// 批选、隐藏管理、文件夹树都不在 v1 里，不声明——命令面板的目录动作因此不在瀑布流套件里出现。
const MASONRY_HOME_ACTIONS: readonly LibraryHomeActionId[] = [
    'directory-filter',
    'home-import-folder',
    'home-refresh-folders',
    'home-import-playlist',
    'home-refresh-navidrome',
];

const masonry: LibrarySuiteManifest = {
    id: 'masonry',
    labelKey: 'libraryTui.rendererMasonry',
    surfaces: {
        home: { component: LibraryMasonryHome, actions: MASONRY_HOME_ACTIONS },
    },
};

export default masonry;
