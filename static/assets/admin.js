// Moderation queue: list worldlines by status and approve or reject them.
(() => {
  const items = document.getElementById('items');
  const error = document.getElementById('admin-error');
  const tabs = [...document.querySelectorAll('[role=tab]')];
  let status = 'pending';

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) {
      if (name === 'class') node.className = value;
      else if (name === 'text') node.textContent = value;
      else node.setAttribute(name, value);
    }
    node.append(...children);
    return node;
  }

  function showError(message) {
    error.textContent = message;
    error.hidden = !message;
  }

  async function api(path, options) {
    const response = await fetch(path, options);
    if (response.status === 401) {
      location.reload();
      throw new Error('Your session has ended.');
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
    return data;
  }

  function place(p) {
    const map = `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}#map=16/${p.lat}/${p.lon}`;
    return [el('a', { href: map, target: '_blank', rel: 'noopener noreferrer', text: p.label }), ' ', el('span', { class: 'tag', text: p.precision })];
  }

  const birthStay = (birth) => ({ from: birth.date, to: birth.until, place: birth.place, birth: true });

  // A public name can be removed without rejecting its worldline.
  async function removeName(id, button) {
    button.disabled = true;
    try {
      await api(`api/worldlines/${encodeURIComponent(id)}/remove-name`, { method: 'POST' });
      await load();
    } catch (failure) {
      showError(failure.message);
      button.disabled = false;
    }
  }

  function card(worldline) {
    const actions = el('div', { class: 'actions' });
    for (const [target, label] of [['approved', 'Approve'], ['rejected', 'Reject'], ['pending', 'Back to pending']]) {
      if (target === worldline.status) continue;
      const button = el('button', { type: 'button', class: `button ${target === 'approved' ? 'primary' : 'secondary'}`, text: label });
      button.addEventListener('click', () => review(worldline.id, target, button));
      actions.append(button);
    }
    if (worldline.name) {
      const button = el('button', { type: 'button', class: 'button secondary', text: 'Remove name' });
      button.addEventListener('click', () => removeName(worldline.id, button));
      actions.append(button);
    }
    return el('article', { class: 'item' },
      el('header', {},
        el('code', { text: worldline.id }),
        worldline.updated_at
          ? el('time', { datetime: worldline.updated_at, text: `Edited ${new Date(worldline.updated_at).toLocaleString()}` })
          : el('time', { datetime: worldline.created_at, text: new Date(worldline.created_at).toLocaleString() })),
      el('p', {}, el('strong', { text: worldline.name ? `${worldline.name} · born ${worldline.birth.date}` : `Born ${worldline.birth.date}` })),
      el('ol', { class: 'timeline' }, ...[birthStay(worldline.birth), ...worldline.chapters].map((stay) =>
        el('li', {}, el('span', { class: 'when', text: `${stay.from} – ${stay.to ?? 'now'}` }), ...place(stay.place),
          stay.birth ? el('span', { class: 'fine', text: ' · birthplace' }) : ''))),
      actions);
  }

  function showCounts(counts) {
    for (const tab of tabs) tab.querySelector('.count').textContent = counts[tab.dataset.status];
  }

  async function load() {
    for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.status === status));
    try {
      const data = await api(`api/worldlines?status=${status}`);
      showCounts(data.counts);
      items.replaceChildren(...(data.items.length ? data.items.map(card) : [el('p', { class: 'fine', text: `No ${status} worldlines.` })]));
      showError('');
    } catch (failure) {
      showError(failure.message);
    }
  }

  async function review(id, target, button) {
    button.disabled = true;
    try {
      await api(`api/worldlines/${encodeURIComponent(id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: target }),
      });
      await load();
    } catch (failure) {
      showError(failure.message);
      button.disabled = false;
    }
  }

  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      status = tab.dataset.status;
      load();
    });
  }
  document.getElementById('logout').addEventListener('click', async () => {
    await fetch('api/logout', { method: 'POST' });
    location.reload();
  });
  load();
})();
