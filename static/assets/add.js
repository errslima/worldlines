// Add-my-worldline form: birth stay, other dated places with place search, live preview and submission.
(() => {
  const API = '../api/';
  const { path, span, now } = WorldlinePath;
  const today = new Date().toISOString().slice(0, 10);
  const language = (navigator.language || 'en').slice(0, 2).toLowerCase();
  let ids = 0;
  const nextId = (prefix) => `${prefix}-${++ids}`;

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) {
      if (value === false || value == null) continue;
      if (name === 'class') node.className = value;
      else if (name === 'text') node.textContent = value;
      else node.setAttribute(name, value === true ? '' : value);
    }
    node.append(...children);
    return node;
  }

  // null is "until now"; otherwise a year or exact date between 1880 and today.
  const validDate = (value) => value === null || (span(value) !== null && value >= '1880' && value.slice(0, 10) <= today);

  // A year, or an exact date after "Exact date" is pressed; optionally an "until now" box (value null).
  function dateField(labelText, { nowLabel = null, onChange }) {
    const yearId = nextId('year'), exactId = nextId('exact');
    const label = el('label', { for: yearId, text: labelText });
    const year = el('input', { id: yearId, type: 'text', inputmode: 'numeric', maxlength: '4', placeholder: 'Year', autocomplete: 'off', class: 'year' });
    const exact = el('input', { id: exactId, type: 'date', min: '1880-01-01', max: today, hidden: true, class: 'exact' });
    const toggle = el('button', { type: 'button', class: 'link', text: 'Exact date' });
    const field = el('div', { class: 'field date-field' }, label, el('div', { class: 'date' }, year, exact, toggle));
    let current = null, isExact = false;
    if (nowLabel) {
      current = el('input', { type: 'checkbox' });
      field.append(el('label', { class: 'check' }, current, nowLabel));
      current.addEventListener('change', () => {
        year.disabled = exact.disabled = toggle.disabled = current.checked;
        onChange();
      });
    }

    function setExact(on) {
      isExact = on;
      year.hidden = on;
      exact.hidden = !on;
      label.htmlFor = on ? exactId : yearId;
      toggle.textContent = on ? 'Year only' : 'Exact date';
    }

    toggle.addEventListener('click', () => {
      setExact(!isExact);
      if (!isExact && exact.value) year.value = exact.value.slice(0, 4);
      (isExact ? exact : year).focus();
      onChange();
    });
    year.addEventListener('input', () => {
      year.value = year.value.replace(/\D/g, '');
      onChange();
    });
    exact.addEventListener('input', () => onChange());

    return {
      element: field,
      value: () => (current?.checked ? null : isExact ? exact.value : year.value.trim()),
      set(value) {
        if (current) {
          current.checked = value === null;
          year.disabled = exact.disabled = toggle.disabled = current.checked;
        }
        if (value && value.length === 10) {
          setExact(true);
          exact.value = value;
        } else {
          setExact(false);
          year.value = value || '';
        }
      },
      focus: () => (isExact ? exact : year).focus(),
      invalid(on) {
        for (const input of [year, exact]) input.setAttribute('aria-invalid', String(on));
      },
    };
  }

  // Type-ahead search over real addresses and cities; only a chosen suggestion counts.
  function placeField(labelText, { onChange }) {
    const id = nextId('place'), listId = id + '-list';
    const input = el('input', {
      id, type: 'text', role: 'combobox', autocomplete: 'off', spellcheck: 'false',
      'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': listId,
      placeholder: 'Start typing an address or city',
    });
    const badge = el('span', { class: 'tag badge', hidden: true });
    const list = el('ul', { id: listId, role: 'listbox', class: 'suggestions', hidden: true });
    const field = el('div', { class: 'field' }, el('label', { for: id, text: labelText }), el('div', { class: 'place' }, input, badge, list));
    let selected = null, results = [], active = -1, timer = 0, controller = null;

    function close() {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      active = -1;
    }

    function message(text) {
      list.replaceChildren(el('li', { class: 'message', text }));
      list.hidden = false;
    }

    function show() {
      if (!results.length) return message('No matching address or city found.');
      list.replaceChildren(...results.map((place, i) => {
        const option = el('li', { id: `${listId}-${i}`, role: 'option', 'aria-selected': 'false' },
          el('span', { text: place.label }), el('span', { class: 'tag', text: place.precision }));
        option.addEventListener('mousedown', (event) => {
          event.preventDefault();
          choose(i);
        });
        return option;
      }));
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
    }

    function highlight(i) {
      active = i;
      [...list.children].forEach((option, n) => option.setAttribute('aria-selected', String(n === i)));
      input.setAttribute('aria-activedescendant', `${listId}-${i}`);
      list.children[i].scrollIntoView({ block: 'nearest' });
    }

    function set(place) {
      selected = place || null;
      input.value = selected ? selected.label : '';
      badge.textContent = selected ? selected.precision : '';
      badge.hidden = !selected;
      input.setAttribute('aria-invalid', 'false');
    }

    function choose(i) {
      set(results[i]);
      close();
      onChange();
    }

    async function search(query) {
      if (document.activeElement !== input) return;
      controller?.abort();
      controller = new AbortController();
      message('Searching…');
      try {
        const response = await fetch(`${API}places?q=${encodeURIComponent(query)}&lang=${language}`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Place search failed.');
        if (document.activeElement !== input) return;
        results = data;
        show();
      } catch (error) {
        if (error.name !== 'AbortError') message(error instanceof TypeError ? 'Place search could not be reached.' : error.message);
      }
    }

    input.addEventListener('input', () => {
      selected = null;
      badge.hidden = true;
      results = [];
      clearTimeout(timer);
      const query = input.value.trim();
      if (query.length < 3) {
        controller?.abort();
        close();
      } else {
        timer = setTimeout(() => search(query), 250);
      }
      onChange();
    });
    input.addEventListener('keydown', (event) => {
      const open = !list.hidden && results.length;
      if (event.key === 'ArrowDown' && open) {
        event.preventDefault();
        highlight((active + 1) % results.length);
      } else if (event.key === 'ArrowUp' && open) {
        event.preventDefault();
        highlight((active - 1 + results.length) % results.length);
      } else if (event.key === 'Enter' && (open || !selected)) {
        // Never submit the form from an unconfirmed place.
        event.preventDefault();
        if (open && active >= 0) choose(active);
      } else if (event.key === 'Escape') {
        close();
      }
    });
    input.addEventListener('blur', close);

    return {
      element: field,
      value: () => selected,
      typed: () => input.value.trim() !== '',
      set,
      focus: () => input.focus(),
      invalid: (on) => input.setAttribute('aria-invalid', String(on)),
    };
  }

  const form = document.getElementById('worldline');
  const formError = document.getElementById('form-error');
  const submitButton = document.getElementById('submit');
  const addButton = document.getElementById('add-chapter');
  const chapterList = document.getElementById('chapters');
  const nameInput = document.getElementById('name');
  const chapters = [];

  const birthDate = dateField('Birth date', { onChange: update });
  const birthPlace = placeField('Birth place', { onChange: update });
  const birthUntil = dateField('Moved out', { nowLabel: 'Still living there', onChange: movedOut });
  document.getElementById('birth').append(birthDate.element, birthPlace.element, birthUntil.element);

  // Place 1 starts where the birth stay ended until the visitor sets its own start.
  function movedOut() {
    const first = chapters[0];
    if (first && !first.fromEdited) first.from.set(birthUntil.value() || '');
    update();
  }

  // A place row nobody started filling in (prefilled start aside) is ignored.
  const isEmpty = (chapter) => !chapter.place.typed() && chapter.to.value() === ''
    && (chapter.from.value() === '' || !chapter.fromEdited);
  const filled = () => chapters.filter((chapter) => !isEmpty(chapter));

  function renumber() {
    chapters.forEach((chapter, i) => {
      chapter.title.textContent = `Place ${i + 1}`;
    });
    addButton.textContent = chapters.length ? 'Add another place' : 'Add a place';
  }

  function addChapter() {
    const chapter = { fromEdited: false };
    chapter.place = placeField('Address or city', { onChange: update });
    chapter.from = dateField('From', {
      onChange: () => {
        chapter.fromEdited = true;
        update();
      },
    });
    chapter.to = dateField('Until', { nowLabel: 'Until now', onChange: update });
    chapter.title = el('h4');
    chapter.remove = el('button', { type: 'button', class: 'link', text: 'Remove' });
    chapter.element = el('li', { class: 'chapter' },
      el('div', { class: 'chapter-head' }, chapter.title, chapter.remove),
      chapter.place.element,
      el('div', { class: 'dates' }, chapter.from.element, chapter.to.element));
    chapter.remove.addEventListener('click', () => {
      chapters.splice(chapters.indexOf(chapter), 1);
      chapter.element.remove();
      renumber();
      update();
    });
    // Most people add places in order, so start where the previous stay ended.
    const previousEnd = chapters.length ? chapters[chapters.length - 1].to.value() : birthUntil.value();
    if (previousEnd) chapter.from.set(previousEnd);
    chapters.push(chapter);
    chapterList.append(chapter.element);
    renumber();
    return chapter;
  }

  addButton.addEventListener('click', () => addChapter().place.focus());

  function entry() {
    return {
      name: nameInput.value.trim() || null,
      birth: { date: birthDate.value(), place: birthPlace.value(), until: birthUntil.value() },
      chapters: filled().map((chapter) => ({ place: chapter.place.value(), from: chapter.from.value(), to: chapter.to.value() })),
    };
  }

  const cube = WorldlineCube(document.getElementById('preview'));
  const previewEmpty = document.getElementById('preview-empty');

  // Fit the visitor's places into the cube floor and their life into its height.
  function update() {
    // Once the visitor has seen an error, keep the marks and message current as they fix things.
    if (!formError.hidden) {
      const problems = check();
      showError(problems.length ? problems[0][1] : '');
    }
    const stops = path(entry());
    previewEmpty.hidden = stops.length > 0;
    if (!stops.length) return cube.setLines([]);

    const t0 = stops[0][0], t1 = Math.max(now(), stops[stops.length - 1][0]);
    const lats = stops.map(([, place]) => place.lat);
    const shrink = Math.cos(((Math.min(...lats) + Math.max(...lats)) / 2) * Math.PI / 180);
    const xs = stops.map(([, place]) => place.lon * shrink);
    const midX = (Math.min(...xs) + Math.max(...xs)) / 2, midY = (Math.min(...lats) + Math.max(...lats)) / 2;
    const extent = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...lats) - Math.min(...lats), .18);
    const scale = 1.55 / extent;
    cube.setLines(
      [stops.map(([t, place], i) => [(t - t0) / (t1 - t0 || 1), (xs[i] - midX) * scale, -(place.lat - midY) * scale])],
      { startYear: Math.floor(t0), endYear: Math.floor(t1), years: t1 - t0 },
    );
  }

  function check() {
    const problems = [];
    const need = (ok, field, message) => {
      field.invalid(!ok);
      if (!ok) problems.push([field, message]);
    };
    const flag = (field, message) => {
      field.invalid(true);
      problems.push([field, message]);
    };
    need(birthDate.value() !== null && validDate(birthDate.value()), birthDate, 'Enter your birth year or birth date.');
    need(!!birthPlace.value(), birthPlace, 'Choose your birth place from the suggestions.');
    need(validDate(birthUntil.value()), birthUntil, 'Enter when you moved out of your birth place, or tick "Still living there".');
    const born = span(birthDate.value()), out = span(birthUntil.value());
    if (born && out && out[1] < born[0]) flag(birthUntil, 'You moved out of your birth place before your birth date.');
    for (const chapter of filled()) {
      const name = chapter.title.textContent;
      need(!!chapter.place.value(), chapter.place, `${name}: choose an address or city from the suggestions.`);
      need(chapter.from.value() !== null && validDate(chapter.from.value()), chapter.from, `${name}: enter when you moved there.`);
      need(validDate(chapter.to.value()), chapter.to, `${name}: enter when you left, or tick "Until now".`);
      const from = span(chapter.from.value()), to = span(chapter.to.value());
      if (from && to && to[1] < from[0]) flag(chapter.to, `${name}: ends before it starts.`);
      if (from && born && from[1] < born[0]) flag(chapter.from, `${name}: starts before your birth date.`);
    }
    for (const chapter of chapters.filter(isEmpty)) {
      for (const field of [chapter.place, chapter.from, chapter.to]) field.invalid(false);
    }
    return problems;
  }

  function showError(message) {
    formError.textContent = message;
    formError.hidden = !message;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const problems = check();
    if (problems.length) {
      showError(problems[0][1]);
      problems[0][0].focus();
      return;
    }
    showError('');
    const label = submitButton.textContent;
    submitButton.disabled = true;
    submitButton.textContent = claimCode ? 'Saving…' : 'Adding…';
    try {
      const body = { website: form.elements.website.value, ...entry() };
      const data = claimCode ? await post('claim/save', { ...body, code: claimCode }) : await post('worldlines', body);
      if (!claimCode) showDone(data);
      else if (data.status === 'approved') showFinished('Your changes have been saved', 'They are on the map now.', data.id);
      else showFinished('Your changes have been saved', 'Your worldline stays off the map.');
    } catch (error) {
      showError(error.message);
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = label;
    }
  });

  async function post(path, body) {
    let response;
    try {
      response = await fetch(API + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error('Could not reach the server. Check your connection and try again.');
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
    return data;
  }

  // A worldline's own page, where it is shown alone on the map.
  const linePage = (id) => new URL(`../line/${id}`, location.href).href;

  function showFinished(title, lead, id) {
    for (const section of ['claim', 'add']) document.getElementById(section).hidden = true;
    document.getElementById('edited').hidden = false;
    document.getElementById('edited-title').textContent = title;
    document.getElementById('edited-lead').textContent = lead;
    const see = document.getElementById('see-edited');
    see.hidden = !id;
    if (id) see.href = linePage(id);
    window.scrollTo(0, 0);
    document.getElementById('edited-title').focus();
  }

  // Editing (served at edit/): the claim code unlocks a worldline, which fills this same form.
  let claimCode = null;

  function fill({ name, birth, chapters: stays }) {
    nameInput.value = name || '';
    birthDate.set(birth.date);
    birthPlace.set(birth.place);
    birthUntil.set(birth.until ?? null);
    for (const chapter of chapters.splice(0)) chapter.element.remove();
    for (const stay of stays) {
      const chapter = addChapter();
      chapter.place.set(stay.place);
      chapter.from.set(stay.from);
      chapter.fromEdited = true;
      chapter.to.set(stay.to);
    }
    if (!chapters.length) addChapter();
    update();
  }

  function startEditing() {
    const claimSection = document.getElementById('claim');
    const claimForm = document.getElementById('claim-form');
    const claimInput = document.getElementById('claim-input');
    const claimError = document.getElementById('claim-error');
    const deleteButton = document.getElementById('delete');
    document.title = 'Edit my worldline · The worldlines project';
    document.getElementById('add').hidden = true;
    claimSection.hidden = false;
    claimInput.focus();

    claimForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      claimError.hidden = true;
      const button = claimForm.querySelector('button');
      button.disabled = true;
      try {
        const worldline = await post('claim', { code: claimInput.value });
        claimCode = claimInput.value;
        fill(worldline);
        const rejected = worldline.status === 'rejected';
        const shown = rejected ? 'It was not approved for the map.'
          : worldline.status === 'pending' ? 'It is waiting for review.' : 'It is on the map now.';
        document.getElementById('form-title').textContent = 'Edit my worldline';
        document.getElementById('form-lead').textContent = `${shown} Change anything below and save.`;
        submitButton.textContent = 'Save changes';
        document.getElementById('submit-note').textContent = rejected
          ? 'It stays off the map after saving.' : 'Saved changes appear on the map right away.';
        deleteButton.hidden = false;
        claimSection.hidden = true;
        document.getElementById('add').hidden = false;
        document.getElementById('form-title').focus();
      } catch (error) {
        claimError.textContent = error.message;
        claimError.hidden = false;
      } finally {
        button.disabled = false;
      }
    });

    deleteButton.addEventListener('click', async () => {
      if (!confirm('Delete your worldline? This cannot be undone.')) return;
      deleteButton.disabled = true;
      try {
        await post('claim/delete', { code: claimCode });
        showFinished('Your worldline has been deleted', 'It has been removed from the worldlines project.');
      } catch (error) {
        showError(error.message);
        deleteButton.disabled = false;
      }
    });
  }

  function showDone({ id, claim_code: code }) {
    let saved = false;
    const status = document.getElementById('saved-status');
    const markSaved = (text) => {
      saved = true;
      status.textContent = text;
    };
    const text = [
      'The worldlines project',
      new URL('../', location.href).href,
      '',
      `Public ID: ${id}`,
      `Your worldline: ${linePage(id)}`,
      `Secret claim code: ${code}`,
      `Added: ${today}`,
      '',
      'Keep this code private. It is the only way to link this worldline to your identity later,',
      'and it cannot be recovered if you lose it.',
      '',
    ].join('\n');

    document.getElementById('add').hidden = true;
    document.getElementById('done').hidden = false;
    document.getElementById('public-id').textContent = id;
    document.getElementById('see-new').href = linePage(id);
    document.getElementById('claim-code').textContent = code;

    document.getElementById('copy').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(code);
        markSaved('Copied to the clipboard.');
      } catch {
        getSelection().selectAllChildren(document.getElementById('claim-code'));
        status.textContent = 'Copying failed. The code is selected: copy it with your keyboard.';
      }
    });
    document.getElementById('download').addEventListener('click', () => {
      const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
      const link = el('a', { href: url, download: `worldline-${id}.txt` });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      markSaved('Downloaded.');
    });
    window.addEventListener('beforeunload', (event) => {
      if (!saved) event.preventDefault();
    });
    window.scrollTo(0, 0);
    document.getElementById('done-title').focus();
  }

  addChapter();
  update();
  if (/\/edit\/$/.test(location.pathname)) startEditing();
})();
