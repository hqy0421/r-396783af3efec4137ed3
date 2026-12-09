import { columnAccess, volumeAccess, pairAccess } from './access.js';

function destination(book, column, tier, pair = null, detail = null) {
  return {
    run: book.run.id,
    edition: book.edition.id,
    column,
    pair,
    tier,
    detail,
  };
}

export function chooseReading(book, history, intent) {
  if (intent.kind === 'volume') {
    const access = volumeAccess(book);
    return {
      route: access.ready ? destination(book, null, 'volume') : null,
      reason: access.reason,
    };
  }
  if (intent.kind === 'continue') {
    let waiting = 0;
    for (const column of book.columns.values()) {
      if (history.visited(book.edition.id, column.id)) {
        continue;
      }
      const access = columnAccess(book, column.id);
      if (access.tier) {
        return {
          route: destination(book, column.id, access.tier),
          reason: access.reason,
        };
      }
      waiting++;
    }
    return {
      route: null,
      reason: waiting
        ? 'Unread columns have not reached the reading window'
        : 'This edition has no unread columns',
    };
  }
  if (intent.kind === 'pair') {
    const access = pairAccess(book, intent.pair);
    return {
      route: access.tier
        ? destination(book, null, 'pair', intent.pair, access.tier)
        : null,
      reason: access.reason,
    };
  }
  const column = book.column(intent.column);
  if (intent.kind === 'pocket') {
    return {
      route: destination(book, column.id, 'digest'),
      reason: 'The catalogue supplies a pocket digest',
    };
  }
  if (intent.kind !== 'column') {
    throw new Error('Unknown reader operation');
  }
  const access = columnAccess(book, column.id);
  return {
    route: access.tier ? destination(book, column.id, access.tier) : null,
    reason: access.reason,
  };
}

export class ReaderNavigation {
  constructor(client, history) {
    this.client = client;
    this.history = history;
    this.generation = 0;
    this.pending = null;
    this.current = null;
  }

  close() {
    this.generation++;
    this.pending?.abort();
    this.pending = null;
    this.current = null;
  }

  async open(book, intent) {
    this.close();
    const decision = chooseReading(book, this.history, intent);
    if (!decision.route) {
      return decision;
    }
    const generation = this.generation;
    const controller = new AbortController();
    this.pending = controller;
    try {
      const route = decision.route;
      const content = await this.client.reading(route, controller.signal);
      if (generation !== this.generation) {
        return null;
      }
      if (content.edition !== route.edition || content.tier !== route.tier) {
        throw new Error('Reading response does not match the request');
      }
      if (route.pair) {
        if (content.detail !== route.detail) {
          throw new Error('Reading response does not match the paired detail');
        }
        const expected = book.edition.cards
          .filter(card => card.pair === route.pair)
          .map(card => card.id);
        const ids = content.sections.map(section => section.id);
        if (ids.length !== expected.length ||
            ids.some((id, index) => id !== expected[index])) {
          throw new Error('Reading response does not match the paired columns');
        }
      } else if (route.column && content.sections[0]?.id !== route.column) {
        throw new Error('Reading response does not match the request');
      }
      this.current = { route, content };
      this.history.record(route);
      return {
        route,
        content,
        reason: decision.reason,
      };
    } catch (error) {
      if (controller.signal.aborted) {
        return null;
      }
      throw error;
    } finally {
      if (generation === this.generation) {
        this.pending = null;
      }
    }
  }
}
