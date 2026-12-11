(() => {
  const structure = document.querySelector('.knowledge-structure');
  if (!structure) return;
  const groups = [...structure.querySelectorAll('.map-group')];
  const cards = [...document.querySelectorAll('.point-card')];
  function select(group, focus = false) {
    if (!group) return;
    const ids = group.dataset.pointIds.split(' ');
    groups.forEach(button => button.setAttribute('aria-pressed', String(button === group)));
    cards.forEach(card => { card.hidden = !ids.includes(card.id); });
    if (focus) { const card = document.getElementById(ids[0]); card?.scrollIntoView({ block: 'start' }); card?.focus({ preventScroll: true }); }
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
  document.querySelectorAll('[data-map-view]').forEach(button => button.addEventListener('click', () => {
    structure.querySelector('.group-map').dataset.mapLayout = button.dataset.mapView;
    document.querySelectorAll('[data-map-view]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
  }));
  addEventListener('hashchange', () => locate());
  locate(Boolean(location.hash));
})();
