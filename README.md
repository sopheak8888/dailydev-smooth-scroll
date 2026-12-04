# daily.dev Smooth Scroll

A Chrome extension that keeps the daily.dev feed fast during long scrolls.

## Problem

daily.dev keeps all loaded feed pages in memory. Each new page makes React render every card again. The cost grows with each page. After a long scroll, each load can freeze the page for about 1 second, and memory use can go above 800 MB.

## Fix

- `trim.js` removes the oldest feed pages when the feed has more than 10 pages. It keeps the 6 newest pages. It keeps the card on the screen in the same position.
- `feed.css` tells the browser to skip render work for cards off the screen.

Measured results after a long scroll:

| Metric | Without fix | With fix |
|---|---|---|
| Worst freeze per load | 900–1200 ms | about 240 ms |
| JS memory | about 817 MB | about 100 MB |

## Install

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked**.
4. Select this folder.
5. Reload daily.dev.

## Settings

Change `MAX_PAGES` and `KEEP_PAGES` at the top of `trim.js` to keep more or fewer posts.

## Limits

- Posts that the extension removes do not show when you scroll back up.
- The extension reads the internal state of the site. A large site update can stop the trim. If this occurs, the feed works as before, without the fix.
