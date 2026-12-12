(() => {
  function initJelly(hero) {
  if (hero.dataset.jellyReady === 'true') return;
  const canvas = hero.querySelector('.jelly-water') || hero.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  hero.dataset.jellyReady = 'true';
  const miniature = !hero.classList.contains('jelly-hero');
  const pointerArea = miniature ? hero.closest('.study-landing-main, .portal-content, .study-main') || document.body : hero;

  const palette = {
    outline: '#5964bc', dark: '#5964d6', mid: '#8995f5', light: '#adb9ff',
    glint: '#e5eaff', eye: '#28326c', blush: '#f9b3cb',
  };
  const bubbles = miniature ? [] : [
    {x:.62,y:.19,shape:'one',tone:.22}, {x:.86,y:.12,shape:'one',tone:.2},
    {x:.94,y:.33,shape:'ring',tone:.25}, {x:.7,y:.72,shape:'one',tone:.2},
    {x:.88,y:.82,shape:'ring',tone:.16}, {x:.56,y:.8,shape:'one',tone:.18},
    {x:.95,y:.63,shape:'one',tone:.25}, {x:.71,y:.31,shape:'star',tone:.48},
  ];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let position = null;
  let pointer = null;
  let cell = 6;
  let time = 0;
  let last = null;
  let visible = true;
  let frame = 0;
  let narrow = false;

  function spriteMask(x, y) {
    if (y < 1 || y > 14) return false;
    return ((x-12)/11.8)**2 + ((y-9)/8.6)**2 <= 1;
  }

  function rect(color, x, y, w = 1, h = 1) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), w, h);
  }

  function jelly(cx, cy, now) {
    const x = Math.round(cx) - 12;
    const y = Math.round(cy) - 12;
    const sway = reduced.matches ? 0 : now;
    ctx.globalAlpha = miniature || narrow || cx > canvas.width*.66 ? .93 : .53;

    const tentacles = [{x:4,len:8}, {x:8,len:10}, {x:12,len:12}, {x:16,len:10}, {x:20,len:7}];
    for (let i = 0; i < tentacles.length; i++) {
      const tail = tentacles[i];
      for (let step = 0; step < tail.len; step++) {
        const wobble = Math.round(Math.sin(sway*2.8 + i + step*.39)*(step*.22));
        const left = x+tail.x+wobble;
        rect(palette.dark, left, y+13+step, 2, 1);
        if (step < tail.len-2) rect(i%2 ? palette.light : palette.mid, left+1, y+13+step);
      }
    }
    for (let row = 1; row <= 14; row++) {
      for (let col = 0; col <= 24; col++) {
        if (!spriteMask(col, row)) continue;
        const outline = [[1,0], [-1,0], [0,1], [0,-1]].some(([dx,dy]) => !spriteMask(col+dx, row+dy));
        let fill = row>11 || col>19 ? palette.mid : palette.light;
        if (row < 6 && col < 16) fill = palette.glint;
        if (outline) fill = row<4 ? palette.mid : palette.outline;
        rect(fill, x+col, y+row);
      }
    }

    rect(palette.glint, x+5, y+6, 2, 1);
    const blink = !reduced.matches && now%4.8 > 4.62;
    const gaze = pointer ? Math.sign(pointer.x-cx) : 0;
    for (const eye of [7,16]) {
      rect(palette.eye, x+eye+gaze, y+8, blink ? 2 : 1, blink ? 1 : 2);
    }
    rect(palette.blush, x+4, y+11, 2, 1);
    rect(palette.blush, x+19, y+11, 2, 1);
    rect(palette.eye, x+11, y+11, 1, 1);
    rect(palette.eye, x+12, y+12, 2, 1);
    rect(palette.eye, x+14, y+11, 1, 1);
    ctx.globalAlpha = 1;
  }

  function draw() {
    if (!position) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const [index, bubble] of bubbles.entries()) {
      const x = Math.round(bubble.x*canvas.width);
      const y = Math.round(bubble.y*canvas.height + Math.sin(time*.85+index)*1.9);
      ctx.globalAlpha = bubble.tone;
      if (bubble.shape === 'ring') {
        rect(palette.mid,x-1,y-1,3); rect(palette.mid,x-1,y+1,3);
        rect(palette.mid,x-1,y); rect(palette.mid,x+1,y);
      } else if (bubble.shape === 'star') {
        rect(palette.mid,x-2,y,5); rect(palette.mid,x,y-2,1,5);
        rect(palette.glint,x,y);
      } else {
        rect(palette.mid,x,y);
      }
    }
    ctx.globalAlpha = 1;
    jelly(position.x, position.y, time);
  }

  function anchor() {
    if (miniature) return { x: 20, y: 17 };
    return {x:canvas.width*(narrow ? .73 : .81), y:canvas.height*(narrow ? .24 : .43)};
  }

  function resize() {
    if (miniature) {
      canvas.width = 40;
      canvas.height = 36;
      position = anchor();
      draw();
      return;
    }
    const box = hero.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) return;
    narrow = box.width <= 600;
    cell = Math.max(narrow ? 4 : 5, Math.min(8, Math.round(box.width/150)));
    canvas.width = Math.ceil(box.width/cell);
    canvas.height = Math.ceil(box.height/cell);
    pointer = null;
    position = anchor();
    draw();
  }

  function handlePointer(event) {
    if (reduced.matches || event.pointerType !== 'mouse') return;
    const box = pointerArea.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) return;
    if (miniature) {
      const center = anchor();
      const horizontal = (event.clientX - box.left) / box.width;
      const vertical = (event.clientY - box.top) / box.height;
      pointer = {
        x: center.x + 10 * (Math.max(0, Math.min(1, horizontal)) - .5),
        y: center.y + 4 * (Math.max(0, Math.min(1, vertical)) - .5),
      };
      return;
    }
    const px = (event.clientX-box.left)/cell;
    const py = (event.clientY-box.top)/cell;
    pointer = {x:Math.min(canvas.width-16, Math.max(16, px+4)), y:Math.min(canvas.height-19, Math.max(15, py+5))};
  }

  function tick(now) {
    frame = 0;
    if (!position || reduced.matches || !visible) return;
    const delta = last === null ? 16 : Math.min(48, now-last);
    last = now;
    time += delta/1000;
    const target = pointer || anchor();
    const ease = 1-Math.exp(-delta/165);
    position.x += (target.x-position.x)*ease;
    position.y += (target.y-position.y + Math.sin(time*2.2)*(miniature ? 1 : 1.6))*ease;
    draw();
    frame = requestAnimationFrame(tick);
  }

  function sync() {
    if (frame) cancelAnimationFrame(frame);
    last = null;
    frame = 0;
    if (position && !reduced.matches && visible) frame = requestAnimationFrame(tick);
    else if (position) { pointer = null; position = anchor(); draw(); }
  }

  pointerArea?.addEventListener('pointermove', handlePointer);
  pointerArea?.addEventListener('pointerleave', () => { pointer = null; });
  if (!miniature) {
    if (window.ResizeObserver) new ResizeObserver(() => { resize(); sync(); }).observe(hero);
    else window.addEventListener('resize', () => { resize(); sync(); });
  }
  reduced.addEventListener('change', sync);
  if (window.IntersectionObserver) {
    new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); }).observe(hero);
  }
  resize();
  sync();
  }
  document.querySelectorAll('.jelly-hero, .study-jelly, .tutor-mascot').forEach(initJelly);
})();
