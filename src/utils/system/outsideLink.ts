// src/utils/system/outsideLink.ts
// Opening a page outside the app, the one place that knows how: the desktop app hands the address
// to the system browser (a plain link would load it inside the app's own window), the web build
// opens a new tab.

/** Whether an outside address has to be handed to the desktop app instead of followed. */
export const opensThroughDesktopApp = (): boolean => Boolean(window.electron?.openExternalUrl);

/**
 * Opens `url` outside the app. For a button or a row; text that is a link uses the settings kit's Link.
 * The promise ends when the desktop app has taken the address (at once in the web build) and
 * rejects when the address could not be taken — the desktop app refused it, or the browser
 * blocked the new tab: a place that tells of that waits for it or catches it.
 */
export const openOutsideLink = async (url: string): Promise<void> => {
    if (window.electron?.openExternalUrl) {
        await window.electron.openExternalUrl(url);
        return;
    }
    // window.open returns null when the browser blocks the popup, and throws nothing:
    // without this the caller would never know the tab never opened.
    if (!window.open(url, '_blank', 'noopener,noreferrer')) {
        throw new Error('window.open returned null: the browser blocked the new tab');
    }
};

/**
 * Navigates this tab to `url`. Unlike `openOutsideLink`, this never opens a new
 * tab, so it is never blocked by a popup blocker and needs no user gesture —
 * use it when the flow must leave this page and come back here (an OAuth
 * authorize redirect whose return lands back on this origin). The caller must
 * not expect to run after this returns: the page unloads.
 */
export const navigateThisTabTo = (url: string): void => {
    window.location.assign(url);
};
