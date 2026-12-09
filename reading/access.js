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
