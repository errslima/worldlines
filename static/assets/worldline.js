// Where a worldline goes: turns the stays someone entered into one path through space-time.
//
// Each stay (the birth place and every other place) covers a span of time. A bare year covers
// the whole year, an exact date covers that day, "until now" (null) runs to today, and a stay
// with no end yet ('' or missing) is a single moment. Stays may be entered in any order and may
// overlap. At any moment the person is at the stay that started most recently among those
// covering that moment (ties: the shorter stay, then the one entered later). So a holiday inside
// a longer stay pulls the line away and back, and when two homes overlap the line moves to the
// newer one as soon as it starts. Moments no stay covers are travel: the line runs straight
// from one stay to the next.
//
// path() returns stops [years, place] sorted by time, years being fractional (2006.5 = mid 2006).
window.WorldlinePath = (() => {
  const DAY = 86400000;

  function yearsAt(ms) {
    const year = new Date(ms).getUTCFullYear();
    const start = Date.UTC(year, 0, 1);
    return year + (ms - start) / (Date.UTC(year + 1, 0, 1) - start);
  }

  // [start, end] in fractional years, or null if the value is not a year or a real date.
  function span(value) {
    if (/^\d{4}$/.test(value ?? '')) return [+value, +value + 1];
    if (/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) {
      const ms = Date.parse(value + 'T00:00:00Z');
      if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== value) return null;
      return [yearsAt(ms), yearsAt(ms + DAY)];
    }
    return null;
  }

  const placeKey = (place) => place.osm || `${place.lat},${place.lon}`;

  function stays({ birth, chapters = [] }, now) {
    const list = [];
    const add = (place, from, until, index) => {
      const first = span(from);
      if (!place || !first) return;
      let end;
      if (until === null) end = now;
      else if (until === undefined || until === '') end = first[0];
      else {
        const last = span(until);
        if (!last) return;
        end = last[1];
      }
      end = Math.min(end, now);
      if (end >= first[0]) list.push({ place, key: placeKey(place), start: first[0], end, index });
    };
    if (birth) add(birth.place, birth.date, birth.until, -1);
    chapters.forEach((chapter, i) => add(chapter.place, chapter.from, chapter.to, i));
    return list;
  }

  function visit(stops, time, stay) {
    const last = stops[stops.length - 1], before = stops[stops.length - 2];
    if (last && last[2] === stay.key && last[0] === time) return;
    // Extend a vertical run instead of adding points along it.
    if (last && before && last[2] === stay.key && before[2] === stay.key) {
      last[0] = time;
      return;
    }
    stops.push([time, stay.place, stay.key]);
  }

  function path(entry, now = yearsAt(Date.now())) {
    const all = stays(entry, now);
    const times = [...new Set(all.flatMap((stay) => [stay.start, stay.end]))].sort((a, b) => a - b);
    const stops = [];
    for (let i = 0; i + 1 < times.length; i++) {
      const from = times[i], to = times[i + 1], mid = (from + to) / 2;
      const here = all
        .filter((stay) => stay.start <= mid && mid <= stay.end)
        .sort((a, b) => b.start - a.start || (a.end - a.start) - (b.end - b.start) || b.index - a.index)[0];
      if (here) {
        visit(stops, from, here);
        visit(stops, to, here);
      }
    }
    if (!stops.length && all.length) stops.push([all[0].start, all[0].place, all[0].key]);
    return stops;
  }

  return { path, span, now: () => yearsAt(Date.now()) };
})();
