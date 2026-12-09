import { byId, el, table } from './elements.js';

const tierNames = {
  digest: 'Pocket digest',
  full: 'Column reading',
  volume: 'Collected edition',
};

function renderSection(section, heading) {
  const article = el('article');
  article.dataset.column = section.id;
  article.append(el('small', section.eyebrow));
  if (heading) {
    article.append(el('h3', section.title));
  }
  for (const paragraph of section.paragraphs) {
    article.append(el('p', paragraph));
  }
  if (section.notes.length) {
    const notes = el('ul');
    for (const note of section.notes) {
      notes.append(el('li', note));
    }
    article.append(notes);
  }
  return article;
}

export class ReaderDialog {
  constructor(onClose) {
    this.dialog = byId('reader');
    this.body = byId('reader-body');
    this.title = byId('reader-title');
    this.tier = byId('reader-tier');
    byId('return').addEventListener('click', () => this.close());
    this.dialog.addEventListener('close', () => {
      if (!this.dialog.open) {
        onClose();
      }
    });
  }

  show(content) {
    this.title.textContent = content.title;
    this.dialog.dataset.tier = content.tier;
    this.tier.textContent = tierNames[content.tier] + ' · ' + content.date;
    const sections = content.sections.map(section => {
      return renderSection(section, content.tier === 'volume');
    });
    this.body.replaceChildren(...sections);
    if (!this.dialog.open) {
      this.dialog.showModal();
    }
    this.dialog.scrollTop = 0;
  }

  close() {
    if (this.dialog.open) {
      this.dialog.close();
    }
  }
}

export class HistoryPanel {
  constructor(history, forget) {
    this.history = history;
    this.list = byId('history');
    this.forget = byId('forget');
    this.forget.addEventListener('click', forget);
    this.clock = new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }

  show(book) {
    const visits = this.history.forEdition(book.edition.id);
    this.forget.disabled = visits.length === 0;
    if (!visits.length) {
      this.list.replaceChildren(el('p', 'No reading visits for this edition.'));
      return;
    }
    const rows = [...visits].reverse().map(visit => {
      const column = book.columns.get(visit.column);
      return [
        this.clock.format(visit.at),
        column?.title ?? book.edition.title,
        tierNames[visit.tier],
        visit.run.slice(0, 8),
      ];
    });
    const view = table(['Visited', 'Reading', 'Edition form', 'Dispatch'], rows);
    this.list.replaceChildren(view);
    if (!this.history.persistent) {
      this.list.append(el('p', 'Visits are available for this page session.'));
    }
  }
}
