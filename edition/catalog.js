import { readFileSync } from 'node:fs';

function requiredText(value, field) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError('Missing text for ' + field);
  }
  return value.trim();
}

function identifier(value, field) {
  const text = requiredText(value, field);
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(text)) {
    throw new RangeError('Invalid identifier for ' + field);
  }
  return text;
}

function pairIdentifier(value, field) {
  const text = String(value).trim();
  if (!/^[a-z][a-z0-9_-]{0,39}$/.test(text)) {
    throw new RangeError('Invalid identifier for ' + field);
  }
  return text;
}

function sequence(value, field) {
  if (!Array.isArray(value) || !value.length) {
    throw new TypeError('Expected a nonempty list for ' + field);
  }
  return value;
}

function paragraphs(value, field) {
  return sequence(value, field).map((line, index) => {
    return requiredText(line, field + '[' + index + ']');
  });
}

function uniqueById(records, field) {
  const index = new Map();
  for (const record of records) {
    if (index.has(record.id)) {
      throw new Error('Duplicate ' + field + ' ' + record.id);
    }
    index.set(record.id, record);
  }
  return index;
}

function normalizeCard(card) {
  if (typeof card.required !== 'boolean') {
    throw new TypeError('Card must specify whether it is required');
  }
  const id = identifier(card.id, 'column');
  const body = paragraphs(card.body, id + '.body');
  const notes = paragraphs(card.notes, id + '.notes');
  const pair = card.pair == null ? null : pairIdentifier(card.pair, id + '.pair');
  return {
    id,
    title: requiredText(card.title, 'title'),
    eyebrow: requiredText(card.eyebrow, 'eyebrow'),
    abstract: requiredText(card.abstract, 'abstract'),
    digest: requiredText(card.digest, 'digest'),
    required: card.required,
    pair,
    body,
    notes,
  };
}

function normalizeEdition(record) {
  const cards = sequence(record.cards, 'cards').map(normalizeCard);
  uniqueById(cards, 'card');
  if (!cards.some(card => card.required)) {
    throw new Error('An edition needs at least one required column');
  }
  const pairs = new Map();
  for (const card of cards) {
    if (card.pair === null) {
      continue;
    }
    const members = pairs.get(card.pair);
    if (members) {
      members.push(card.id);
    } else {
      pairs.set(card.pair, [card.id]);
    }
  }
  for (const [pair, members] of pairs) {
    if (members.length !== 2) {
      throw new Error('Pair ' + pair + ' must contain exactly two columns');
    }
  }
  return {
    id: identifier(record.id, 'edition'),
    title: requiredText(record.title, 'edition.title'),
    series: requiredText(record.series, 'edition.series'),
    description: requiredText(record.description, 'edition.description'),
    date: requiredText(record.date, 'edition.date'),
    cards,
  };
}

export function cardIndex(card) {
  return {
    id: card.id,
    title: card.title,
    eyebrow: card.eyebrow,
    digest: card.digest,
    required: card.required,
    pair: card.pair,
  };
}

export class EditionCatalog {
  constructor(records) {
    const editions = sequence(records, 'editions').map(normalizeEdition);
    this.editions = uniqueById(editions, 'edition');
  }

  list() {
    return Array.from(this.editions.values(), edition => ({
      id: edition.id,
      title: edition.title,
      series: edition.series,
      date: edition.date,
      description: edition.description,
      columns: edition.cards.length,
    }));
  }

  get(id) {
    const edition = this.editions.get(id);
    if (!edition) {
      throw new RangeError('Unknown edition ' + id);
    }
    return edition;
  }

  describe(id) {
    const edition = this.get(id);
    return {
      id: edition.id,
      title: edition.title,
      series: edition.series,
      description: edition.description,
      date: edition.date,
      cards: edition.cards.map(cardIndex),
    };
  }

  card(editionId, id) {
    const edition = this.get(editionId);
    const card = edition.cards.find(item => item.id === id);
    if (!card) {
      throw new RangeError('Unknown column ' + id);
    }
    return card;
  }

  pair(editionId, pairId) {
    const edition = this.get(editionId);
    const cards = edition.cards.filter(card => card.pair === pairId);
    if (cards.length !== 2) {
      throw new RangeError('Unknown pair ' + pairId);
    }
    return cards;
  }
}

export function openCatalog() {
  const path = new URL('../samples/editions.json', import.meta.url);
  return new EditionCatalog(JSON.parse(readFileSync(path, 'utf8')));
}
