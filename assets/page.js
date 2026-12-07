/* Scavelo: script shared by the service pages and the 404 page.
   The home page keeps its own inline script (it also runs the proposal tabs and the contact form).
   Load i18n/i18n.js (and, on a translated copy, that language's file) before this file. */
(function () {
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  /* The page is already written in its language; a translated copy also loads its language file before this script */
  const lang = ScaveloI18n.pageLang(), dict = lang === 'en' ? null : (window.SCAVELO_I18N[lang] || null);
  const t = en => (dict && dict.strings[en]) || en;

  /* ---- Header: hairline once the page scrolls, dark glass over dark sections ---- */
  const nav = document.getElementById('nav'), menuBtn = document.getElementById('menu-btn'), links = document.getElementById('links');
  const darkZones = [...document.querySelectorAll('.dark, footer')];
  function markNav() {
    nav.classList.toggle('scrolled', scrollY > 4);
    const y = nav.offsetHeight / 2;
    const overDark = !links.classList.contains('open') && darkZones.some(z => { const r = z.getBoundingClientRect(); return r.top <= y && r.bottom >= y; });
    nav.classList.toggle('on-dark', overDark);
  }
  markNav(); addEventListener('scroll', markNav, { passive: true }); addEventListener('resize', markNav);

  /* ---- Mobile menu ---- */
  function setMenu(open) {
    links.classList.toggle('open', open);
    document.documentElement.classList.toggle('menu-open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
    menuBtn.setAttribute('aria-label', t(open ? 'Close menu' : 'Open menu'));
    markNav();
  }
  menuBtn.addEventListener('click', () => {
    const open = !links.classList.contains('open'); setMenu(open);
    if (open) links.querySelector('a').focus({ preventScroll: true });
  });
  links.querySelectorAll('a').forEach(a => a.addEventListener('click', () => setMenu(false)));
  addEventListener('keydown', e => { if (e.key === 'Escape' && links.classList.contains('open')) { setMenu(false); menuBtn.focus(); } });
  matchMedia('(min-width: 901px)').addEventListener('change', e => { if (e.matches) setMenu(false); });

  /* ---- Reveal on scroll ---- */
  const revealables = document.querySelectorAll('.reveal,.viz,.steps');
  if ('IntersectionObserver' in window && !reduceMotion) {
    const io = new IntersectionObserver(es => es.forEach(en => { if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); } }), { rootMargin: '0px 0px -8% 0px', threshold: .08 });
    revealables.forEach(el => io.observe(el));
  } else revealables.forEach(el => el.classList.add('in'));

  /* ---- Subtle parallax on the illustrations ---- */
  const floaters = [...document.querySelectorAll('[data-parallax]')];
  if (floaters.length && !reduceMotion) {
    const wide = matchMedia('(min-width: 735px)'); let ticking = false;
    const run = () => {
      ticking = false; const vh = innerHeight;
      floaters.forEach(el => {
        if (!wide.matches) { el.style.transform = ''; return; }
        const r = el.parentElement.getBoundingClientRect();
        if (r.bottom < -200 || r.top > vh + 200) return;
        const max = +(el.dataset.max || 26);
        const off = Math.max(-max, Math.min(max, ((r.top + r.height / 2) - vh / 2) * parseFloat(el.dataset.parallax)));
        el.style.transform = `translate3d(0,${off.toFixed(1)}px,0)`;
      });
    };
    const queue = () => { if (!ticking) { ticking = true; requestAnimationFrame(run); } };
    addEventListener('scroll', queue, { passive: true }); addEventListener('resize', queue); run();
  }

  /* ---- Language menu: every language has its own copy of this page (see tools/build-languages.js); the menu opens it ---- */
  ScaveloI18n.mountMenu(document.getElementById('lang'), ScaveloI18n.go);
  ScaveloI18n.setCurrent(lang);
  ScaveloI18n.followChoice();
})();
