// Each open combination keeps its own keyboard and lanes. Only the selected one
// hosts the live controls, which follow the Korg's single temporary buffer.
import { displayName, filterCombis } from '../nav.js';

// `saved` (the last session's open combinations) is restored once; `remember` gets the list after every change.
export function mountWorkspace(root, { el, combis, getData, selection, controls, live, names, preview, activate, request,
  saved = [], remember = () => {} }) {
  const cards = new Map();
  const byId = new Map(combis.map(c => [c.id, c]));
  const button = (label, className, onclick) => {
    const b = el('button', { type: 'button', className }, label);
    b.onclick = onclick;
    return b;
  };
  const search = el('input', { type: 'search', placeholder: 'Search name, number or category', 'aria-label': 'Find a combination' });
  const results = el('div', { className: 'layer-results' });
  const picker = el('dialog', { className: 'layer-picker', 'aria-label': 'Add combination' },
    el('div', { className: 'layer-tools' }, search, button('Cancel', 'quiet', () => picker.close())), results);
  function filter() {
    const query = search.value.trim();
    const data = getData();
    const list = query ? filterCombis(combis, { query }, data) : combis;
    results.replaceChildren(...list.map(c => button(
      c.id + '   ' + displayName(c, data) + (cards.has(c.id) ? '   · Open' : ''), '', () => {
        picker.close();
        open(c.id);
      })));
    if (!list.length) results.textContent = 'No matching combinations';
    results.scrollTop = 0;
  }
  search.oninput = filter;
  search.onkeydown = e => { if (e.key === 'Enter') results.querySelector('button')?.click(); };
  const add = button('+ Add combination', 'quiet layer-add', () => {
    search.value = '';
    filter();
    picker.showModal();
    search.focus();
  });
  const collapse = button('Collapse all', 'quiet collapse-all', () => {
    for (const card of cards.values()) expand(card, false);
  });
  let restoring = false;
  const persist = () => {
    if (!restoring) remember([...cards.values()].map(c => ({ id: c.id, expanded: !c.content.hidden })));
  };
  const empty = el('p', {}, 'Pick a combination first or use Add combination to inspect its layers.');
  const stack = el('div', { className: 'layer-stack' });
  root.replaceChildren(el('div', { className: 'layer-tools' }, add, collapse, names), picker, empty, stack);

  function expand(card, expanded) {
    card.content.hidden = !expanded;
    card.toggle.setAttribute('aria-expanded', String(expanded));
    if (card.active) controls.hidden = !expanded;
    persist();
    if (expanded) request(card);
  }

  function ensure(id) {
    if (cards.has(id)) return cards.get(id);
    const toggle = button('', 'layers-lcd', () => expand(card, content.hidden));
    const code = el('span', { className: 'layers-id' }, id);
    const name = el('span', { className: 'layers-name' });
    toggle.append(code, name);
    const play = button('Select', 'quiet layer-select', () => activate(card));
    const close = button('×', 'quiet layer-remove', () => {
      cards.delete(id);
      section.remove();
      empty.hidden = cards.size > 0;
      persist();
      add.focus();
    });
    close.setAttribute('aria-label', 'Remove ' + id + ' from Layers');
    const header = el('div', { className: 'layers-top' }, toggle, play, close);
    const content = el('div', { className: 'layer-content' });
    const section = el('section', { className: 'layer-card', dataset: { id } }, header, content);
    const card = { id, toggle, name, play, close, header, content, section, record: null, error: '', active: false };
    cards.set(id, card);
    stack.append(section);
    empty.hidden = true;
    toggle.setAttribute('aria-expanded', 'true');
    persist();
    return card;
  }

  function update(activeId) {
    for (const card of cards.values()) {
      const { id, section, header, play, close, content } = card;
      card.name.textContent = displayName(byId.get(id), getData());
      card.active = id === activeId;
      if (!card.active && controls.parentNode === header) controls.remove();
      section.classList.toggle('is-live', card.active);
      play.textContent = selection.current === id ? 'Selected' : 'Select';
      play.disabled = selection.current === id;
      if (card.active) {
        if (controls.parentNode !== header) header.insertBefore(controls, close);
        controls.hidden = content.hidden;
        if (live.parentNode !== content) content.replaceChildren(live);
      } else if (!content.hidden) {
        preview(card);
      } else if (content.contains(live)) {
        content.replaceChildren();
      }
    }
  }

  function reveal(card) {
    card.toggle.focus({ preventScroll: true });
    card.section.scrollIntoView({ block: card.record ? 'nearest' : 'start' });
  }
  function open(id) {
    const card = ensure(id);
    expand(card, true);
    reveal(card);
  }
  // Last session's cards come back as they were; reading them is left to the panel (only expanded ones, tab shown).
  restoring = true;
  for (const { id, expanded } of saved) {
    if (!byId.has(id)) continue;
    const card = ensure(id);
    card.content.hidden = !expanded;
    card.toggle.setAttribute('aria-expanded', String(expanded));
  }
  restoring = false;

  return { cards, ensure, update, open };
}
