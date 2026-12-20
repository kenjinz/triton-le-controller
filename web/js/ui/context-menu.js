// A small right-click menu, one at a time. openContextMenu(event, [{ label, action, disabled? }]) shows it at the
// pointer (or under the element, for the keyboard's Menu key / Shift+F10); a click outside, Esc, scrolling or another
// window closes it.

let current = null;

export function closeContextMenu() {
  if (!current) return;
  current.remove();
  current = null;
  document.removeEventListener('pointerdown', onOutside, true);
  document.removeEventListener('keydown', onKey, true);
  window.removeEventListener('blur', closeContextMenu);
  window.removeEventListener('resize', closeContextMenu);
  document.removeEventListener('scroll', closeContextMenu, true);
}

function onOutside(e) { if (current && !current.contains(e.target)) closeContextMenu(); }

function onKey(e) {
  if (!current) return;
  const items = [...current.querySelectorAll('button:not(:disabled)')];
  const i = items.indexOf(document.activeElement);
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeContextMenu(); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); items[(i + 1) % items.length]?.focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); items[(i - 1 + items.length) % items.length]?.focus(); }
}

export function openContextMenu(event, items) {
  event.preventDefault();
  closeContextMenu();
  const menu = document.createElement('div');
  menu.className = 'context-menu';
  menu.setAttribute('role', 'menu');
  for (const item of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.textContent = item.label;
    b.disabled = Boolean(item.disabled);
    if (item.className) b.classList.add(item.className);
    b.addEventListener('click', () => { closeContextMenu(); item.action(); });
    menu.append(b);
  }
  document.body.append(menu);
  current = menu;

  let x = event.clientX, y = event.clientY;
  if (!x && !y && event.target?.getBoundingClientRect) {   // opened from the keyboard
    const r = event.target.getBoundingClientRect();
    x = r.left + 12; y = r.bottom;
  }
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - height - 4))}px`;
  menu.querySelector('button:not(:disabled)')?.focus();

  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('blur', closeContextMenu);
  window.addEventListener('resize', closeContextMenu);
  document.addEventListener('scroll', closeContextMenu, true);
  return menu;
}
