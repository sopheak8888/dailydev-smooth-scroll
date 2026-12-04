// daily.dev Smooth Scroll
//
// Problem: daily.dev keeps all loaded feed pages in its React Query cache.
// Each new page makes React render every card again. The cost grows with
// each page, so a long scroll makes the page slow and then freeze.
//
// Fix: show only a window of pages. Keep the other pages in memory as data,
// not as cards.
// - Scroll down past MAX_PAGES: move the oldest pages to the "above" store.
// - Scroll up to the first card: move pages back from the "above" store.
//   If the window gets too large, move the newest pages to the "below" store.
// - Scroll down again: when the site asks for the next page and the "below"
//   store has pages, give back those pages. Do not ask the server.
// After each change, move the scroll position so the card on the screen
// stays in the same place.

(() => {
  'use strict';

  const MAX_PAGES = 10; // Largest number of pages to show (about 90 posts).
  const KEEP_PAGES = 6; // Number of pages to keep after a trim.
  const RESTORE_PAGES = 3; // Number of pages to move back in one step.
  const TOP_MARGIN = 1.5; // Restore when the first card is this many screens away.
  const LOG = (...a) => console.debug('[smooth-scroll]', ...a);
  const PATCHED = Symbol('smoothScrollPatched');

  let client = null;
  let unsubscribe = null;
  let busy = false;

  // One record for each feed query key.
  // above: pages removed from the start, in feed order.
  // below: pages removed from the end, in feed order.
  // adsAbove: ads pages removed together with the "above" feed pages.
  const stores = new Map();

  function storeFor(query) {
    const key = JSON.stringify(query.queryKey);
    if (!stores.has(key)) {
      stores.set(key, { above: [], below: [], adsAbove: [], firstParam: query.state.data.pageParams[0] });
    }
    return stores.get(key);
  }

  // Find the QueryClient. Walk the React fiber tree from the root element.
  function findQueryClient() {
    const root = document.getElementById('__next');
    if (!root) return null;
    const key = Object.keys(root).find((k) => k.startsWith('__reactContainer$'));
    if (!key) return null;
    const stack = [root[key]];
    let count = 0;
    while (stack.length && count < 100000) {
      const fiber = stack.pop();
      count++;
      if (!fiber) continue;
      const props = fiber.memoizedProps;
      if (props && props.client && typeof props.client.getQueryCache === 'function') {
        return props.client;
      }
      if (fiber.sibling) stack.push(fiber.sibling);
      if (fiber.child) stack.push(fiber.child);
    }
    return null;
  }

  function isInfinite(query) {
    const data = query && query.state.data;
    return !!(data && Array.isArray(data.pages) && Array.isArray(data.pageParams));
  }

  function isFeed(query) {
    return isInfinite(query) && query.queryKey[0] !== 'ads' && query.getObserversCount() > 0;
  }

  function adsQueryFor(query) {
    const feedKey = JSON.stringify(query.queryKey);
    return client.getQueryCache().getAll().find(
      (q) => q.queryKey[0] === 'ads' && JSON.stringify(q.queryKey.slice(1)) === feedKey && isInfinite(q)
    );
  }

  // The feed that is on the screen now: the active feed query with the most pages.
  function activeFeed() {
    if (!client) return null;
    let best = null;
    for (const q of client.getQueryCache().getAll()) {
      if (isFeed(q) && (!best || q.state.data.pages.length > best.state.data.pages.length)) best = q;
    }
    return best;
  }

  // ---- Scroll anchor ----

  function cardId(article) {
    const link = article.querySelector('a[href*="/posts/"]');
    if (link) return 'l:' + link.getAttribute('href');
    const img = article.querySelector('img[src]');
    if (img) return 'i:' + img.getAttribute('src');
    return null;
  }

  function firstCardId() {
    for (const a of document.querySelectorAll('article')) {
      const id = cardId(a);
      if (id) return id;
    }
    return null;
  }

  // Use a post card on the screen as the anchor. Ad cards move when the ads
  // list changes, so use an ad card only when no post card is on the screen.
  function takeAnchor() {
    let fallback = null;
    for (const article of document.querySelectorAll('article')) {
      const top = article.getBoundingClientRect().top;
      if (top < 0 || top >= innerHeight) continue;
      const id = cardId(article);
      if (!id) continue;
      if (id.startsWith('l:')) return { id, top, firstId: firstCardId() };
      if (!fallback) fallback = { id, top, firstId: firstCardId() };
    }
    return fallback;
  }

  function findById(id) {
    for (const article of document.querySelectorAll('article')) {
      if (cardId(article) === id) return article;
    }
    return null;
  }

  // Wait for React to change the first card. Then put the anchor card back
  // at its old position. Run in requestAnimationFrame, before the paint.
  function restoreAnchor(anchor) {
    if (!anchor) {
      busy = false;
      return;
    }
    let frames = 0;
    const step = () => {
      frames++;
      if (firstCardId() !== anchor.firstId) {
        const el = findById(anchor.id);
        if (el) {
          const delta = el.getBoundingClientRect().top - anchor.top;
          if (Math.abs(delta) > 1) window.scrollBy(0, delta);
        }
        busy = false;
        return;
      }
      if (frames < 60) requestAnimationFrame(step);
      else busy = false;
    };
    requestAnimationFrame(step);
  }

  // ---- Cache changes ----

  function setPages(query, pages, pageParams) {
    client.setQueryData(query.queryKey, { pages, pageParams });
  }

  // Move the oldest pages of the feed to the "above" store.
  function trimTop(query) {
    const data = query.state.data;
    const drop = data.pages.length - KEEP_PAGES;
    if (drop <= 0) return;
    const store = storeFor(query);
    busy = true;
    const anchor = takeAnchor();

    for (let i = 0; i < drop; i++) store.above.push({ page: data.pages[i], param: data.pageParams[i] });
    setPages(query, data.pages.slice(drop), data.pageParams.slice(drop));

    // Keep the ads list in step with the feed.
    const ads = adsQueryFor(query);
    if (ads) {
      const ad = ads.state.data;
      const n = Math.min(drop, ad.pages.length - 1);
      if (n > 0) {
        for (let i = 0; i < n; i++) store.adsAbove.push({ page: ad.pages[i], param: ad.pageParams[i] });
        client.setQueryData(ads.queryKey, { pages: ad.pages.slice(n), pageParams: ad.pageParams.slice(n) });
      }
    }

    LOG(`stored ${drop} pages above (above: ${store.above.length}, below: ${store.below.length})`);
    restoreAnchor(anchor);
  }

  // Move pages back from the "above" store. If the window gets too large,
  // move the newest pages to the "below" store.
  function restoreTop(query) {
    const store = storeFor(query);
    if (!store.above.length) return;
    busy = true;
    const anchor = takeAnchor();
    const data = query.state.data;

    const back = store.above.splice(-RESTORE_PAGES);
    let pages = back.map((x) => x.page).concat(data.pages);
    let params = back.map((x) => x.param).concat(data.pageParams);

    const extra = pages.length - MAX_PAGES;
    if (extra > 0) {
      const cut = pages.length - extra;
      const moved = pages.slice(cut).map((page, i) => ({ page, param: params[cut + i] }));
      store.below = moved.concat(store.below);
      pages = pages.slice(0, cut);
      params = params.slice(0, cut);
    }
    setPages(query, pages, params);

    const ads = adsQueryFor(query);
    if (ads && store.adsAbove.length) {
      const adBack = store.adsAbove.splice(-back.length);
      client.setQueryData(ads.queryKey, (d) => ({
        pages: adBack.map((x) => x.page).concat(d.pages),
        pageParams: adBack.map((x) => x.param).concat(d.pageParams),
      }));
    }

    LOG(`restored ${back.length} pages above (above: ${store.above.length}, below: ${store.below.length})`);
    restoreAnchor(anchor);
  }

  // Give back pages from the "below" store, in place of a server request.
  function restoreBottom(query) {
    const store = storeFor(query);
    const next = store.below.splice(0, RESTORE_PAGES);
    const data = query.state.data;
    setPages(
      query,
      data.pages.concat(next.map((x) => x.page)),
      data.pageParams.concat(next.map((x) => x.param))
    );
    LOG(`restored ${next.length} pages below (above: ${store.above.length}, below: ${store.below.length})`);
  }

  // Replace fetchNextPage on the observer. When the "below" store has pages,
  // use them. Else, ask the server as usual.
  function patchObserver(query) {
    for (const obs of query.observers) {
      if (obs[PATCHED] || typeof obs.fetchNextPage !== 'function') continue;
      const original = obs.fetchNextPage;
      const patched = function (...args) {
        const q = obs.getCurrentQuery ? obs.getCurrentQuery() : query;
        const store = stores.get(JSON.stringify(q.queryKey));
        if (store && store.below.length && isInfinite(q)) {
          restoreBottom(q);
          return Promise.resolve(obs.getCurrentResult());
        }
        return original.apply(this, args);
      };
      obs.fetchNextPage = patched;
      const result = obs.getCurrentResult && obs.getCurrentResult();
      if (result && !Object.isFrozen(result)) {
        try {
          result.fetchNextPage = patched;
        } catch (e) {
          /* The next result object takes the new function. */
        }
      }
      obs[PATCHED] = true;
    }
  }

  // ---- Triggers ----

  function onQueryUpdate(query) {
    if (!isFeed(query)) return;
    patchObserver(query);

    // The site loaded the feed again from the start (new tab, refresh).
    // The stores are old now, so clear them.
    const store = storeFor(query);
    const first = query.state.data.pageParams[0];
    // When the "above" store has pages, the feed must not start at page 1.
    if (store.above.length && JSON.stringify(first) === JSON.stringify(store.firstParam)) {
      store.above = [];
      store.below = [];
      store.adsAbove = [];
      LOG('feed loaded again, stores cleared');
    }

    if (busy || query.state.data.pages.length <= MAX_PAGES) return;
    if (query.state.fetchStatus !== 'idle') return;
    // Trim soon after the load ends. During a load a trim is not safe,
    // because the load writes back the old pages.
    setTimeout(() => {
      if (!busy && query.state.fetchStatus === 'idle' && query.state.data.pages.length > MAX_PAGES) {
        trimTop(query);
      }
    }, 50);
  }

  // On scroll up: when the first card comes near, restore pages above it.
  let scrollQueued = false;
  let lastY = window.scrollY;
  function onScroll() {
    if (scrollQueued) return;
    scrollQueued = true;
    requestAnimationFrame(() => {
      scrollQueued = false;
      const goingUp = window.scrollY < lastY;
      lastY = window.scrollY;
      if (busy || !goingUp) return;
      const query = activeFeed();
      if (!query || query.state.fetchStatus !== 'idle') return;
      const store = storeFor(query);
      if (!store.above.length) return;
      const first = document.querySelector('article');
      if (!first) return;
      if (first.getBoundingClientRect().top > -innerHeight * TOP_MARGIN) restoreTop(query);
    });
  }
  window.addEventListener('scroll', onScroll, { passive: true });

  function attach() {
    const found = findQueryClient();
    if (!found || found === client) return !!found;
    if (unsubscribe) unsubscribe();
    client = found;
    stores.clear();
    unsubscribe = client.getQueryCache().subscribe((event) => {
      if (event && (event.type === 'updated' || event.type === 'observerAdded')) onQueryUpdate(event.query);
    });
    const feed = activeFeed();
    if (feed) patchObserver(feed);
    LOG('attached to QueryClient');
    return true;
  }

  // The app can load late or remount. Try to attach until it works, and
  // check again from time to time.
  let tries = 0;
  const timer = setInterval(() => {
    tries++;
    if (attach() && tries > 5) {
      clearInterval(timer);
      setInterval(attach, 10000);
    }
  }, 1000);
})();
