import React from 'react';
import type { LibraryHomeActionId, LibrarySuiteManifest } from '../../core/suite/suite.contract';

// src/library/suites/list/entry.ts
// 列表 suite（v1）：只实现首页（紧凑的行列表，见 LibraryListHome）；集合页与歌手页不声明，
// 由默认 suite（grid）渲染——registry 的回退。账户 surface 也不声明，登录弹窗与切换确认框回退网格。
// v1 不做批量选择与隐藏管理（见 LibraryListHomeLists 的注释），Enter 一族（Shift / Ctrl / Alt + Enter
// 的入队、播范围、开专辑 / 开歌手）也未接：列表行是卡片，没有 TUI 的 track 级动作，回调只是预留
// （见 useLibraryListKeyboard 的注释）；所以首页只声明筛选与导入 / 刷新这几个动作。

const LibraryListHome = React.lazy(() => import('./LibraryListHome'));

// 首页（LibraryListHome / LibraryListDirectory）实际做到的动作：
// - directory-filter：目录会话的筛选（命令面板的筛选框，列表目录里共用 GridMap 的那一个）；
// - home-import-folder / home-refresh-folders / home-import-playlist：本地列表右上角的导入与刷新；
// - home-refresh-navidrome：Navidrome 列表右上角的刷新。
// 批选、隐藏管理、文件夹树都不在 v1 里，不声明——命令面板的目录动作因此不在列表套件里出现。
const LIST_HOME_ACTIONS: readonly LibraryHomeActionId[] = [
    'directory-filter',
    'home-import-folder',
    'home-refresh-folders',
    'home-import-playlist',
    'home-refresh-navidrome',
];

const list: LibrarySuiteManifest = {
    id: 'list',
    labelKey: 'libraryTui.rendererList',
    surfaces: {
        home: { component: LibraryListHome, actions: LIST_HOME_ACTIONS },
    },
};

export default list;
