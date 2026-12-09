import { columnAccess, volumeAccess, accessCounts } from '../reading/access.js';
import { chooseReading } from '../reading/navigation.js';
import { byId, el, button, setButton } from './elements.js';

function stateLabel(column, access) {
  if (column.visible) {
    return 'In window';
  }
  if (column.firstVisible !== null) {
    return 'Previously seen';
  }
  if (column.receipt) {
    return 'Received';
  }
  if (access.tier === 'digest') {
    return 'Digest only';
  }
  return 'Awaiting bytes';
}

export class ColumnIndex {
  constructor({ read, reveal }) {
    this.read = read;
    this.reveal = reveal;
    this.index = byId('index');
    this.rows = new Map();
    this.next = byId('next');
    this.volume = byId('volume');
    this.reason = byId('volume-note');
    this.status = byId('status');
    this.next.addEventListener('click', () => read({ kind: 'continue' }));
    this.volume.addEventListener('click', () => read({ kind: 'volume' }));
  }

  build(book) {
    this.rows.clear();
    this.index.replaceChildren();
    for (const column of book.columns.values()) {
      const row = el('div', null, 'index-row');
      row.dataset.column = column.id;
      const label = el('div', null, 'index-label');
      const state = el('span');
      label.append(el('b', column.title), state);
      const open = button('Read column', () => {
        const access = columnAccess(book, column.id);
        if (access.tier) {
          this.read({ kind: 'column', column: column.id });
        } else if (column.receipt) {
          this.reveal(column.id);
        }
      });
      open.dataset.action = 'open';
      const pocket = button('Pocket digest', () => {
        this.read({ kind: 'pocket', column: column.id });
      });
      pocket.dataset.action = 'pocket';
      row.append(label, open, pocket);
      this.index.append(row);
      this.rows.set(column.id, { row, state, open });
    }
  }

  render(book, history) {
    const counts = accessCounts(book);
    this.status.textContent = [
      book.phase,
      counts.arrived + '/' + counts.total + ' received',
      counts.full + ' ready',
      counts.digest + ' digest only',
    ].join(' · ');
    for (const column of book.columns.values()) {
      const row = this.rows.get(column.id);
      const access = columnAccess(book, column.id);
      row.row.dataset.tier = access.tier ?? 'waiting';
      row.state.textContent = stateLabel(column, access);
      row.open.textContent = access.label;
      setButton(row.open, Boolean(access.tier || column.receipt), access.reason);
    }
    const next = chooseReading(book, history, { kind: 'continue' });
    setButton(this.next, Boolean(next.route), next.reason);
    const volume = volumeAccess(book);
    setButton(this.volume, volume.ready, volume.reason);
    this.reason.textContent = volume.reason;
  }
}

export class ReadingWindow {
  constructor() {
    this.root = byId('window');
    this.publication = byId('publication');
    this.articles = new Map();
  }

  reset(edition) {
    this.publication.textContent = edition.title;
    this.articles.clear();
    this.root.replaceChildren();
    this.root.scrollTop = 0;
    this.root.dataset.edition = edition.id;
  }

  append(frame) {
    const node = frame.article;
    if (frame.kind === 'column') {
      this.articles.set(frame.column, node);
    }
    this.root.append(node);
    return node;
  }

  reveal(id) {
    const node = this.articles.get(id);
    if (node) {
      const offset = node.getBoundingClientRect().top - this.root.getBoundingClientRect().top;
      this.root.scrollTo({ top: this.root.scrollTop + offset - this.root.clientTop });
    }
  }
}
