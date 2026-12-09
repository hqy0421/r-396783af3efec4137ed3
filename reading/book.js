const terminal = new Set(['sealed', 'partial', 'failed', 'cancelled']);

function newColumn(card, position) {
  return {
    ...card,
    position,
    receipt: null,
    visible: false,
    firstVisible: null,
    lastTransition: null,
  };
}

export class DispatchBook {
  constructor(run, edition) {
    this.run = { ...run };
    this.edition = edition;
    this.columns = new Map(edition.cards.map((card, index) => [
      card.id,
      newColumn(card, index),
    ]));
    this.phase = 'opening';
    this.cover = false;
    this.seal = false;
    this.reason = 'Opening the dispatch';
    this.change = 0;
  }

  start() {
    if (this.phase !== 'opening') {
      throw new Error('Dispatch headers already received');
    }
    this.phase = 'reading';
    this.reason = 'Receiving progressive HTML';
    this.change++;
  }

  column(id) {
    const column = this.columns.get(id);
    if (!column) {
      throw new RangeError('Column is outside this edition');
    }
    return column;
  }

  arrive(frame, at) {
    if (this.phase !== 'reading') {
      throw new Error('Article outside receiving phase');
    }
    if (frame.kind === 'cover') {
      this.cover = true;
    } else if (frame.kind === 'seal') {
      this.seal = true;
    } else {
      const column = this.column(frame.column);
      column.receipt = {
        ordinal: frame.ordinal,
        start: frame.start,
        end: frame.end,
        at,
      };
    }
    this.change++;
  }

  expose(id, visible, at) {
    const column = this.column(id);
    if (!column.receipt || column.visible === visible) {
      return false;
    }
    column.visible = visible;
    column.lastTransition = at;
    if (visible && column.firstVisible === null) {
      column.firstVisible = at;
    }
    this.change++;
    return true;
  }

  finish(outcome) {
    if (!terminal.has(outcome.state) || terminal.has(this.phase)) {
      throw new Error('Invalid dispatch completion');
    }
    this.phase = outcome.state;
    this.reason = outcome.reason;
    this.change++;
  }

  isTerminal() {
    return terminal.has(this.phase);
  }

  snapshot() {
    return {
      edition: this.edition.id,
      run: this.run.id,
      phase: this.phase,
      cover: this.cover,
      seal: this.seal,
      reason: this.reason,
      columns: [...this.columns.values()].map(column => ({
        ...column,
        receipt: column.receipt && { ...column.receipt },
      })),
    };
  }
}
