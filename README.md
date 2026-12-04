# daily.dev Smooth Scroll

A Chrome extension that keeps the daily.dev feed fast during long scrolls.

## Problem

daily.dev keeps all loaded feed pages in memory. Each new page makes React render every card again. The cost grows with each page. After a long scroll, each load can freeze the page for about 1 second, and memory use can go above 800 MB.

## Fix

- `trim.js` shows only a window of feed pages. It keeps the other pages in memory as data, not as cards.
  - When you scroll down past 10 pages, it moves the oldest pages to memory.
  - When you scroll back up, it puts those pages back. You do not lose posts.
  - When the window gets too large, it moves the newest pages to memory. When you scroll down again, it gives back those pages. It does not send a new request to the server.
  - After each change, it keeps the card on the screen in the same position.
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

Change these values at the top of `trim.js`:

- `MAX_PAGES`: the largest number of pages on the screen.
- `KEEP_PAGES`: the number of pages to keep after a trim.
- `RESTORE_PAGES`: the number of pages to put back in one step.

## Limits

- The stored pages stay in memory only on the current page. A page reload starts the feed again.
- The extension reads the internal state of the site. A large site update can stop the trim. If this occurs, the feed works as before, without the fix.
