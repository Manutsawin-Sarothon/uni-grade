// Rounded-bezel refraction, inspired by Glisse. The frost in CSS is the fallback.
const svgNS = 'http://www.w3.org/2000/svg';
const reducedEffects = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)');
const filterHost = document.createElementNS(svgNS, 'svg');
const canvas = document.createElement('canvas');
const context = canvas.getContext('2d');
const filterScale = 24;

function addSvg(parent, tag, attributes) {
  const node = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  parent.append(node);
  return node;
}

function updateBezel(surface, filter, map) {
  const { width, height } = surface.getBoundingClientRect();
  if (!width || !height || reducedEffects.matches) return;

  const radius = Math.min(parseFloat(getComputedStyle(surface).borderTopLeftRadius), width / 2, height / 2);
  const band = Math.min(14, height / 4);
  // Sample in CSS pixels at half resolution. The SVG scales the map back to the surface.
  canvas.width = Math.ceil(width / 2);
  canvas.height = Math.ceil(height / 2);
  const pixels = context.createImageData(canvas.width, canvas.height);

  for (let row = 0; row < canvas.height; row++) {
    const y = (row + .5) * height / canvas.height - height / 2;
    const dy = Math.abs(y) - height / 2 + radius;
    for (let column = 0; column < canvas.width; column++) {
      const x = (column + .5) * width / canvas.width - width / 2;
      const dx = Math.abs(x) - width / 2 + radius;
      const cornerX = Math.max(dx, 0);
      const cornerY = Math.max(dy, 0);
      const cornerDistance = Math.hypot(cornerX, cornerY);
      const depth = radius - cornerDistance - Math.min(Math.max(dx, dy), 0);
      const bend = Math.max(0, 1 - Math.abs(depth) / band) ** 2;
      const normalX = cornerDistance ? cornerX / cornerDistance : Number(dx > dy);
      const normalY = cornerDistance ? cornerY / cornerDistance : Number(dy >= dx);
      const index = (row * canvas.width + column) * 4;
      pixels.data[index] = 128 - Math.sign(x) * normalX * bend * 123;
      pixels.data[index + 1] = 128 - Math.sign(y) * normalY * bend * 123;
      pixels.data[index + 3] = 255;
    }
  }

  context.putImageData(pixels, 0, 0);
  map.setAttribute('width', width);
  map.setAttribute('height', height);
  map.setAttribute('href', canvas.toDataURL());
  surface.style.setProperty('--nav-refraction', `url(#${filter.id}) blur(4px) saturate(1.22)`);
}

if (context && 'ResizeObserver' in window && CSS.supports('backdrop-filter', 'url("#test")') &&
    navigator.vendor === 'Google Inc.' && 'chrome' in window) {
  filterHost.setAttribute('width', '0');
  filterHost.setAttribute('height', '0');
  filterHost.setAttribute('aria-hidden', 'true');
  filterHost.style.position = 'absolute';
  const defs = addSvg(filterHost, 'defs', {});
  document.body.append(filterHost);

  for (const [index, surface] of [...document.querySelectorAll('#apple-dock, #top-nav .top-bar')].entries()) {
    const filter = addSvg(defs, 'filter', {
      id: `unigrade-bezel-${index}`, x: '0%', y: '0%', width: '100%', height: '100%',
      'color-interpolation-filters': 'sRGB'
    });
    const map = addSvg(filter, 'feImage', { x: 0, y: 0, preserveAspectRatio: 'none', result: 'bezel' });
    addSvg(filter, 'feDisplacementMap', { in: 'SourceGraphic', in2: 'bezel', scale: filterScale, xChannelSelector: 'R', yChannelSelector: 'G' });

    const update = () => updateBezel(surface, filter, map);
    new ResizeObserver(update).observe(surface);
    reducedEffects.addEventListener('change', update);
  }
}

const dock = document.getElementById('apple-dock');
const tabs = [...dock.querySelectorAll('.dock-item[data-view]')];
const touchDock = matchMedia('(max-width: 900px)');
let gesture;
let suppressClick = false;

function finishDockDrag() {
  gesture = undefined;
  dock.classList.remove('is-dragging');
  dock.style.removeProperty('--dock-drag-offset');
}

dock.addEventListener('pointerdown', event => {
  if (!event.isPrimary) return;
  suppressClick = false;
  const tab = event.target.closest('.dock-item[data-view]');
  if (!touchDock.matches || event.pointerType === 'mouse' || !tab) return;

  gesture = {
    id: event.pointerId,
    tab,
    startX: event.clientX,
    startY: event.clientY,
    index: tabs.indexOf(tab),
    width: tab.getBoundingClientRect().width,
    dragging: false
  };
});

dock.addEventListener('pointermove', event => {
  if (gesture?.id !== event.pointerId) return;
  const dx = event.clientX - gesture.startX;
  const dy = event.clientY - gesture.startY;

  if (!gesture.dragging) {
    if (Math.abs(dx) < 7 || Math.abs(dx) <= Math.abs(dy)) return;
    gesture.dragging = true;
    gesture.tab.setPointerCapture(event.pointerId);
    dock.classList.add('is-dragging');
  }

  const offset = Math.min(tabs.length - 1, Math.max(0, gesture.index + dx / gesture.width));
  dock.style.setProperty('--dock-drag-offset', `${offset * 100}%`);
});

dock.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  if (!gesture.dragging) {
    finishDockDrag();
    return;
  }

  const offset = gesture.index + (event.clientX - gesture.startX) / gesture.width;
  const index = Math.min(tabs.length - 1, Math.max(0, Math.round(offset)));
  suppressClick = true;
  finishDockDrag();
  // Reuse the click path for history, unsaved drafts, modal dismissal and focus.
  tabs[index].click();
});

for (const type of ['pointercancel', 'lostpointercapture']) {
  dock.addEventListener(type, event => {
    if (gesture?.id === event.pointerId) finishDockDrag();
  });
}

dock.addEventListener('click', event => {
  if (suppressClick && event.isTrusted && event.detail > 0) {
    suppressClick = false;
    event.stopImmediatePropagation();
  }
}, { capture: true });

touchDock.addEventListener('change', finishDockDrag);
