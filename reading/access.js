export function columnAccess(book, id) {
  const column = book.column(id);
  if (column.firstVisible !== null) {
    return {
      tier: 'full',
      label: 'Read column',
      reason: 'The delivered column entered the reading window',
    };
  }
  if (column.receipt) {
    return {
      tier: null,
      label: 'Reveal column',
      reason: 'Scroll the delivered column into the reading window',
    };
  }
  if (book.isTerminal()) {
    return {
      tier: 'digest',
      label: 'Read digest',
      reason: 'Dispatch closed before this column arrived',
    };
  }
  return {
    tier: null,
    label: 'In transit',
    reason: 'Waiting for a complete column',
  };
}

export function pairAccess(book, pairId) {
  const members = book.edition.cards
    .filter(card => card.pair === pairId)
    .map(card => book.column(card.id));
  if (members.length !== 2) {
    throw new RangeError('Pair is outside this edition');
  }
  const complete = members.every(column => column.firstVisible !== null);
  if (complete) {
    return {
      tier: 'full',
      label: 'Read pair',
      reason: 'Both paired columns entered the reading window',
      columns: members.map(column => column.id),
    };
  }
  const labels = members.map(column => column.title).join(' and ');
  if (book.isTerminal()) {
    return {
      tier: 'digest',
      label: 'Read pair digest',
      reason: 'Dispatch closed before both paired columns arrived: ' + labels,
      columns: members.map(column => column.id),
    };
  }
  const unseen = members
    .filter(column => column.firstVisible === null)
    .map(column => column.title);
  return {
    tier: null,
    label: 'Read pair',
    reason: 'Waiting for the paired columns to enter the window: ' + unseen.join(', '),
    columns: members.map(column => column.id),
  };
}

export function volumeAccess(book) {
  const missing = [];
  const unseen = [];
  for (const column of book.columns.values()) {
    if (!column.required) {
      continue;
    }
    if (!column.receipt) {
      missing.push(column.id);
    } else if (column.firstVisible === null) {
      unseen.push(column.id);
    }
  }
  const ready = book.phase === 'sealed' && !missing.length && !unseen.length;
  let reason;
  if (book.phase === 'reading' || book.phase === 'opening') {
    reason = 'Waiting for the dispatch seal';
  } else if (book.phase !== 'sealed') {
    reason = 'An unfinished dispatch cannot be collected';
  } else if (missing.length) {
    reason = 'Missing required columns: ' + missing.join(', ');
  } else if (unseen.length) {
    reason = 'Reveal required columns: ' + unseen.join(', ');
  } else {
    reason = 'All required columns have reached the reader';
  }
  return { ready, missing, unseen, reason };
}

export function accessCounts(book) {
  const counts = {
    full: 0,
    digest: 0,
    waiting: 0,
    arrived: 0,
    onscreen: 0,
    total: book.columns.size,
  };
  for (const column of book.columns.values()) {
    const access = columnAccess(book, column.id);
    counts[access.tier ?? 'waiting']++;
    counts.arrived += Number(Boolean(column.receipt));
    counts.onscreen += Number(column.visible);
  }
  return counts;
}
