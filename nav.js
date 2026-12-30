/* Section menu: scroll to a section and mark the one on screen.
 * The address after # holds the shared setup, so the menu must not change it. */
(() => {
  const links = [...document.querySelectorAll('#top nav a')];
  const parts = links.map(a => document.querySelector(a.getAttribute('href')));
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const go = target => target.scrollIntoView({ behavior: calm.matches ? 'auto' : 'smooth' });

  links.forEach((a, i) => a.addEventListener('click', e => {
    e.preventDefault();
    if (i) go(parts[i]); else scrollTo({ top: 0, behavior: calm.matches ? 'auto' : 'smooth' });
  }));
  document.querySelector('.skip').addEventListener('click', e => {
    e.preventDefault();
    const panel = document.getElementById('panel');
    panel.tabIndex = -1; panel.focus(); go(panel);
  });

  let queued = false;
  function mark() {
    queued = false;
    let now = 0;
    parts.forEach((p, i) => { if (p.getBoundingClientRect().top < innerHeight * 0.35) now = i; });
    if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) now = parts.length - 1;
    links.forEach((a, i) => { if (i === now) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
  }
  addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(mark); } }, { passive: true });
  mark();
})();
