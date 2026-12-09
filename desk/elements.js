export function el(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined && text !== null) {
    element.textContent = String(text);
  }
  if (className) {
    element.className = className;
  }
  return element;
}

export function byId(id) {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error('Desk is missing ' + id);
  }
  return element;
}

export function button(text, action, className) {
  const element = el('button', text, className);
  element.type = 'button';
  element.addEventListener('click', action);
  return element;
}

export function options(select, entries, selected = select.value) {
  const fragment = new DocumentFragment();
  for (const [value, title] of entries) {
    const option = el('option', title);
    option.value = value;
    fragment.append(option);
  }
  select.replaceChildren(fragment);
  if (entries.some(([value]) => value === selected)) {
    select.value = selected;
  }
}

export function setButton(element, enabled, reason) {
  element.disabled = !enabled;
  element.title = reason;
}

export function duration(value) {
  if (!Number.isFinite(value)) {
    return '—';
  }
  if (Math.abs(value) >= 1000) {
    return (value / 1000).toFixed(2) + ' s';
  }
  return value.toFixed(1) + ' ms';
}

export function quantity(value) {
  if (!Number.isFinite(value)) {
    return '—';
  }
  if (value < 1024) {
    return value + ' B';
  }
  return (value / 1024).toFixed(1) + ' KiB';
}

export function table(headings, rows, caption) {
  const element = el('table');
  if (caption) {
    element.append(el('caption', caption));
  }
  const head = element.createTHead();
  const header = head.insertRow();
  for (const heading of headings) {
    const th = el('th', heading);
    th.scope = 'col';
    header.append(th);
  }
  const body = element.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const value of row) {
      tr.append(el('td', value));
    }
  }
  return element;
}

export function stats(items) {
  const list = el('dl', null, 'metrics');
  for (const [label, value] of items) {
    const pair = el('div');
    pair.append(el('dt', label), el('dd', value));
    list.append(pair);
  }
  return list;
}

export function failMessage(error) {
  const message = byId('notice');
  message.textContent = error.message || String(error);
  message.hidden = false;
}
