(() => {
  const shell = document.querySelector('.study-shell');
  if (!shell) return;
  const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
  const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} };
  const mobile = () => matchMedia('(max-width:760px)').matches;
  const toggles = [...document.querySelectorAll('[data-sidebar-toggle]')];
  function sidebar(open) {
    if (!mobile()) document.documentElement.dataset.sidebar = open ? 'expanded' : 'collapsed';
    document.body.classList.toggle('sidebar-visible', mobile() && open);
    document.body.classList.toggle('sidebar-collapsed', !mobile() && !open);
    toggles.forEach(b => b.setAttribute('aria-expanded', String(open)));
    if (!mobile()) write('cs-sidebar-open', open);
  }
  sidebar(mobile() ? false : read('cs-sidebar-open', true));
  toggles.forEach(b => b.addEventListener('click', () => sidebar(mobile() ? !document.body.classList.contains('sidebar-visible') : document.body.classList.contains('sidebar-collapsed'))));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && mobile()) sidebar(false); });
  document.addEventListener('click', e => { if (mobile() && !e.target.closest('.study-sidebar,[data-sidebar-toggle]')) sidebar(false); });
  const themeButton = document.querySelector('[data-theme-toggle]');
  function labelTheme() { if (themeButton) themeButton.textContent = document.documentElement.dataset.theme === 'dark' ? '浅色外观' : '深色外观'; }
  themeButton?.addEventListener('click', () => { const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = theme; try { localStorage.setItem('cs-theme', theme); } catch {} labelTheme(); });
  labelTheme();
  const expanded = read('cs-expanded-chapters', []);
  document.querySelectorAll('[data-nav-chapter]').forEach(el => {
    if (expanded.includes(el.dataset.navChapter)) el.open = true;
    el.addEventListener('toggle', () => { if (shell.isConnected) write('cs-expanded-chapters', [...shell.querySelectorAll('[data-nav-chapter][open]')].map(n => n.dataset.navChapter)); });
  });
  const expandedGroups = read('cs-expanded-groups', []);
  document.querySelectorAll('[data-nav-group]').forEach(el => {
    if (expandedGroups.includes(el.dataset.navGroup)) el.open = true;
    el.addEventListener('toggle', () => {
      if (shell.isConnected) write('cs-expanded-groups', [...shell.querySelectorAll('[data-nav-group][open]')].map(n => n.dataset.navGroup));
    });
  });
  function scope(chapter, point = '') {
    const valid = [...document.querySelectorAll('[data-scope-chapter]')].some(a => a.dataset.scopeChapter === chapter);
    if (chapter && !valid) return;
    if (shell.dataset.module === 'learn') {
      point = [...document.querySelectorAll('[data-scope-point]')].some(link =>
        link.dataset.scopePoint === point && link.dataset.scopeChapter === chapter
      ) ? point : '';
    }
    shell.dataset.chapter = chapter; shell.dataset.knowledge = point;
    document.querySelectorAll('[data-scope-chapter]').forEach(a => {
      const active = a.dataset.scopeChapter === chapter && (shell.dataset.module !== 'learn' || (point ? a.dataset.scopePoint === point : !a.dataset.scopePoint));
      if (active) {
        a.setAttribute('aria-current', 'location');
        let ancestor = a.parentElement;
        while (ancestor && ancestor !== shell) {
          if (ancestor.tagName === 'DETAILS') ancestor.open = true;
          ancestor = ancestor.parentElement;
        }
      } else a.removeAttribute('aria-current');
    });
    document.querySelectorAll('[data-nav-group]').forEach(group => {
      group.dataset.activeGroup = String([...group.querySelectorAll('[data-scope-point]')].some(a => a.dataset.scopePoint === point && a.dataset.scopeChapter === chapter));
    });
    document.querySelectorAll('[data-module-link]').forEach(a => {
      if (!chapter) {
        a.href = a.dataset.moduleHome;
        return;
      }
      const type = a.dataset.moduleLink;
      const url = new URL(type === 'learn' ? '/chapters/' + chapter : type === 'slides' ? '/slides/' + chapter : '/quiz', location.origin);
      if (type === 'learn' && point) url.hash = point;
      else {
        if (type === 'quiz') {
          url.searchParams.set('chapter_id', chapter);
          if (point) url.searchParams.set('type', 'all');
        }
        if (point) url.searchParams.set('knowledge_id', point);
      }
      a.href = url.pathname + url.search + url.hash;
    });
  }
  function fromLocation() {
    let point = shell.dataset.knowledge || '';
    try { if (shell.dataset.module === 'learn' && location.hash) point = decodeURIComponent(location.hash.slice(1)); } catch {}
    scope(shell.dataset.chapter, point);
  }
  fromLocation();
  addEventListener('hashchange', fromLocation);
  document.addEventListener('study:scope', e => scope(e.detail.chapter, e.detail.point));
  const reader = document.querySelector('[data-pdf-url]');
  if (reader) {
    const input = document.getElementById('pdf-page');
    function jump(value) {
      const page = Math.max(1, Math.min(10000, parseInt(value, 10) || 1));
      input.value = page;
      document.getElementById('course-pdf').src = reader.dataset.pdfUrl + '#page=' + page;
      document.querySelector('[data-pdf-open]').href = reader.dataset.pdfUrl + '#page=' + page;
      const url = new URL(location.href); url.searchParams.set('page', page); history.replaceState(null, '', url.pathname + url.search);
      document.querySelector('[data-pdf-previous]').disabled = page === 1;
    }
    document.querySelector('[data-pdf-jump]').addEventListener('click', () => jump(input.value));
    input.addEventListener('keydown', e => { if (e.key === 'Enter') jump(input.value); });
    document.querySelector('[data-pdf-previous]').addEventListener('click', () => jump(Number(input.value) - 1));
    document.querySelector('[data-pdf-next]').addEventListener('click', () => jump(Number(input.value) + 1));
    document.querySelector('[data-pdf-previous]').disabled = Number(input.value) === 1;
  }
})();
