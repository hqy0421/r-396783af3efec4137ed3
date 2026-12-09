import { el, duration, quantity, table } from './elements.js';
import { browserWaterfall, auditIntervals } from '../observe/waterfall.js';

const legendItems = [
  ['waiting', 'Response wait'],
  ['receiving', 'Transfer or read'],
  ['arrival', 'Whole article'],
  ['exposure', 'In view'],
  ['visit', 'Opened reading'],
  ['headers', 'Headers'],
  ['terminal', 'Body ended'],
];

function position(value, max) {
  return 100 * Math.max(0, Math.min(max, value)) / max + '%';
}

function legend() {
  const items = el('ul', null, 'waterfall-legend');
  for (const [track, label] of legendItems) {
    const li = el('li');
    li.append(el('span', null, 'chip ' + track), document.createTextNode(label));
    items.append(li);
  }
  return items;
}

function labels(ticks, max) {
  const track = el('div', null, 'waterfall-ticks');
  for (const tick of ticks) {
    const label = el('span', duration(tick));
    label.style.left = position(tick, max);
    track.append(label);
  }
  return track;
}

function eventText(event) {
  const start = duration(event.from);
  const when = event.to === event.from ? start : start + ' – ' + duration(event.to);
  return [event.label, when, event.detail].filter(Boolean).join(' · ');
}

function marker(event, max) {
  const point = event.to === event.from;
  const element = el('span', null, 'bar ' + event.track + (point ? ' point' : ''));
  element.title = eventText(event);
  element.style.left = position(event.from, max);
  if (!point) {
    element.style.width = position(event.to - event.from, max);
  }
  return element;
}

function lane(row, max, ticks) {
  const line = el('div', null, 'waterfall-row');
  const heading = el('span', row.label, 'waterfall-label');
  const track = el('div', null, 'waterfall-track');
  for (const tick of ticks.slice(1, -1)) {
    const guide = el('span', null, 'guide');
    guide.style.left = position(tick, max);
    track.append(guide);
  }
  for (const event of row.events) {
    track.append(marker(event, max));
  }
  line.append(heading, track);
  return line;
}

function detailsView(rows) {
  const details = el('details');
  details.append(el('summary', 'Read times as a table'));
  const entries = rows.flatMap(row => row.events.map(event => [
    row.label,
    event.label,
    duration(event.from),
    event.from === event.to ? '—' : duration(event.to),
    event.detail || '—',
  ]));
  const wrapper = el('div', null, 'scroll-table');
  if (entries.length) {
    wrapper.append(table(['Lane', 'Observation', 'Start', 'End', 'Range'], entries));
  } else {
    wrapper.append(el('p', 'The browser has not recorded timing yet.'));
  }
  details.append(wrapper);
  return details;
}

export function waterfallBlock(snapshot, edition) {
  const data = browserWaterfall(snapshot, edition);
  const section = el('section');
  section.append(el('h3', 'Arrival and reading timeline'), legend());
  const chart = el('div', null, 'waterfall');
  chart.setAttribute('aria-hidden', 'true');
  chart.append(labels(data.ticks, data.max));
  for (const row of data.rows) {
    chart.append(lane(row, data.max, data.ticks));
  }
  section.append(chart, detailsView(data.rows));
  return section;
}

export function intervalBlock(snapshot, covering) {
  const state = auditIntervals(snapshot, covering);
  const container = el('section');
  container.append(el('h3', 'Byte reconciliation'));
  if (state.matched === null) {
    container.append(el('p', 'Sender offsets are unavailable.'));
  } else {
    container.append(el('p', [
      quantity(state.matched) + ' matched',
      quantity(state.unread) + ' sent beyond browser coverage',
      quantity(state.missing) + ' read without a write',
    ].join(' · ')));
  }
  if (state.issues.length) {
    const list = el('ul');
    for (const issue of state.issues) {
      list.append(el('li', issue));
    }
    container.append(list);
  }
  return container;
}
