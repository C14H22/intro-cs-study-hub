(() => {
  const structure = document.querySelector('.knowledge-structure');
  if (!structure) return;
  const map = structure.querySelector('.group-map');
  const canvas = map.querySelector('.map-lines');
  const root = map.querySelector('.group-root');
  const viewButtons = [...structure.querySelectorAll('[data-map-view]')];
  const groups = [...structure.querySelectorAll('.map-group')];
  const cards = [...document.querySelectorAll('.point-card')];
  function drawBranches() {
    const bounds = map.getBoundingClientRect();
    if (map.dataset.mapLayout !== 'map' || !bounds.width || !bounds.height) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const scale = window.devicePixelRatio || 1;
    canvas.width = Math.round(bounds.width * scale);
    canvas.height = Math.round(bounds.height * scale);
    ctx.scale(scale, scale);

    const rootBox = root.getBoundingClientRect();
    const style = getComputedStyle(map);
    const vertical = style.getPropertyValue('--map-vertical').trim() === '1';
    const centerY = rootBox.top + rootBox.height / 2 - bounds.top;
    const centerX = rootBox.left + rootBox.width / 2 - bounds.left;
    const paint = [...groups].sort((a, b) =>
      Number(a.getAttribute('aria-pressed') === 'true') - Number(b.getAttribute('aria-pressed') === 'true')
    );
    for (const group of paint) {
      const dot = group.querySelector('.selection-mark').getBoundingClientRect();
      const x = dot.left + dot.width / 2 - bounds.left;
      const y = dot.top + dot.height / 2 - bounds.top;
      const direction = x < centerX ? -1 : 1;
      const fromX = vertical ? centerX : centerX + direction * (rootBox.width / 2 + 9);
      const fromY = vertical ? rootBox.bottom + 6 - bounds.top : centerY + Math.sign(y - centerY) * 6;
      const bendX = (fromX + x) / 2;
      const bendY = (fromY + y) / 2;
      const active = group.getAttribute('aria-pressed') === 'true';
      ctx.strokeStyle = style.getPropertyValue(active ? '--blue' : '--map-stroke').trim();
      ctx.lineWidth = active ? 1.7 : 1;
      ctx.beginPath();
      ctx.moveTo(fromX, fromY);
      if (vertical) ctx.bezierCurveTo(fromX, bendY, x, bendY, x, y);
      else ctx.bezierCurveTo(bendX, fromY, bendX, y, x, y);
      ctx.stroke();
    }
  }

  function select(group) {
    if (!group) return;
    const ids = group.dataset.pointIds.split(' ');
    groups.forEach(button => button.setAttribute('aria-pressed', String(button === group)));
    cards.forEach(card => { card.hidden = !ids.includes(card.id); });
    drawBranches();
  }
  function locate(focus = true) {
    let id = ''; try { id = decodeURIComponent(location.hash.slice(1)); } catch {}
    const card = cards.find(c => c.id === id);
    const group = groups.find(b => b.dataset.pointIds.split(' ').includes(id)) || groups[0];
    select(group);
    if (card && focus) { card.scrollIntoView({ block: 'start' }); card.focus({ preventScroll: true }); }
  }
  groups.forEach(button => button.addEventListener('click', () => {
    select(button);
    const id = button.dataset.pointIds.split(' ')[0];
    history.replaceState(null, '', location.pathname + location.search + '#' + id);
    document.dispatchEvent(new CustomEvent('study:scope', { detail: { chapter: id.split('-k')[0], point: id } }));
  }));
  viewButtons.forEach(button => button.addEventListener('click', () => {
    map.dataset.mapLayout = button.dataset.mapView;
    viewButtons.forEach(view => view.setAttribute('aria-pressed', String(view === button)));
    drawBranches();
  }));
  if (typeof ResizeObserver === 'function') new ResizeObserver(drawBranches).observe(map);
  else addEventListener('resize', drawBranches);
  document.fonts?.ready.then(drawBranches);
  new MutationObserver(drawBranches).observe(document.documentElement, { attributeFilter: ['data-theme'] });
  addEventListener('hashchange', () => locate());
  locate(Boolean(location.hash));
})();
