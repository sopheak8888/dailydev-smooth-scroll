// daily.dev Smooth Scroll
//
// Problem: daily.dev keeps all loaded feed pages in its React Query cache.
// Each new page makes React render every card again. The cost grows with
// each page, so a long scroll makes the page slow and then freeze.
//
// Fix: when the feed has more than MAX_PAGES pages, remove the oldest pages
// from the cache. Keep KEEP_PAGES pages. Then move the scroll position so
// the card on the screen stays in the same place.

(() => {
  'use strict';

  const MAX_PAGES = 10; // Trim when the feed has more pages than this (about 90 posts).
  const KEEP_PAGES = 6; // Number of newest pages to keep after a trim.
  const LOG = (...a) => console.debug('[smooth-scroll]', ...a);

  let client = null;
  let unsubscribe = null;
  let busy = false;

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

  // Return true when the query is an active infinite list.
  function isInfinite(query) {
    const data = query.state.data;
    return !!(data && Array.isArray(data.pages) && Array.isArray(data.pageParams));
  }

  function sameKey(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  // Get a stable ID for a card: the post link, or the first image source.
  function cardId(article) {
    const link = article.querySelector('a[href*="/posts/"]');
    if (link) return 'l:' + link.getAttribute('href');
    const img = article.querySelector('img[src]');
    if (img) return 'i:' + img.getAttribute('src');
    return null;
  }

  // Find the first card that is on the screen. Record its ID and position.
  function takeAnchor() {
    for (const article of document.querySelectorAll('article')) {
      const top = article.getBoundingClientRect().top;
      if (top >= 0 && top < innerHeight) {
        const id = cardId(article);
        if (id) return { id, top };
      }
    }
    return null;
  }

  function findById(id) {
    for (const article of document.querySelectorAll('article')) {
      if (cardId(article) === id) return article;
    }
    return null;
  }

  // Wait for React to remove the old cards. Then put the anchor card back
  // at its old position. Run in requestAnimationFrame, before the paint.
  function restoreAnchor(anchor, oldCount) {
    let frames = 0;
    const step = () => {
      frames++;
      const count = document.querySelectorAll('article').length;
      if (count < oldCount) {
        const el = findById(anchor.id);
        if (el) {
          const delta = el.getBoundingClientRect().top - anchor.top;
          if (Math.abs(delta) > 1) window.scrollBy(0, delta);
          LOG('scroll fixed by', Math.round(delta), 'px');
        }
        busy = false;
        return;
      }
      if (frames < 60) requestAnimationFrame(step);
      else busy = false;
    };
    requestAnimationFrame(step);
  }

  function trim(query) {
    const pages = query.state.data.pages.length;
    const drop = pages - KEEP_PAGES;
    if (drop <= 0) return;
    busy = true;

    const anchor = takeAnchor();
    const oldCount = document.querySelectorAll('article').length;

    client.setQueryData(query.queryKey, (d) => ({
      pages: d.pages.slice(drop),
      pageParams: d.pageParams.slice(drop),
    }));

    // The ads list has its own infinite query. Its key is "ads" plus the
    // feed key. Remove the same number of old pages to keep it in step.
    for (const q of client.getQueryCache().getAll()) {
      if (q.queryKey[0] === 'ads' && sameKey(q.queryKey.slice(1), query.queryKey) && isInfinite(q)) {
        const n = Math.min(drop, q.state.data.pages.length - 1);
        if (n > 0) {
          client.setQueryData(q.queryKey, (d) => ({
            pages: d.pages.slice(n),
            pageParams: d.pageParams.slice(n),
          }));
        }
      }
    }

    LOG(`removed ${drop} old pages from`, query.queryKey[0]);
    if (anchor) restoreAnchor(anchor, oldCount);
    else busy = false;
  }

  function check(query) {
    if (busy || !query || query.queryKey[0] === 'ads') return;
    if (!isInfinite(query) || query.getObserversCount() === 0) return;
    if (query.state.data.pages.length <= MAX_PAGES) return;
    if (query.state.fetchStatus !== 'idle') return;
    // Trim soon after the load ends. Do not wait for an idle period:
    // during a fast scroll the next load starts first, and a trim during a
    // load is not safe (the load writes back the old pages).
    setTimeout(() => {
      if (!busy && query.state.fetchStatus === 'idle' && query.state.data.pages.length > MAX_PAGES) {
        trim(query);
      }
    }, 50);
  }

  function attach() {
    const found = findQueryClient();
    if (!found || found === client) return !!found;
    if (unsubscribe) unsubscribe();
    client = found;
    unsubscribe = client.getQueryCache().subscribe((event) => {
      if (event && event.type === 'updated') check(event.query);
    });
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
