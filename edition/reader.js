function readingSection(card, tier) {
  const heading = {
    id: card.id,
    title: card.title,
    eyebrow: card.eyebrow,
  };
  if (tier === 'digest') {
    return {
      ...heading,
      paragraphs: [card.digest],
      notes: [],
    };
  }
  return {
    ...heading,
    paragraphs: [card.abstract, ...card.body],
    notes: [...card.notes],
  };
}

export function materializeReading(catalog, request) {
  const edition = catalog.get(request.edition);
  const base = {
    edition: edition.id,
    publication: edition.title,
    date: edition.date,
    tier: request.tier,
  };
  if (request.tier === 'volume') {
    const sections = edition.cards
      .filter(card => card.required)
      .map(card => readingSection(card, 'full'));
    return {
      ...base,
      title: edition.title + ' · Collected reading',
      sections,
    };
  }
  if (request.tier === 'pair') {
    if (!request.pair) {
      throw new TypeError('Expected one pair');
    }
    const detail = request.detailTier ?? 'full';
    if (!['full', 'digest'].includes(detail)) {
      throw new TypeError('Pair detail must be full or digest');
    }
    const cards = catalog.pair(request.edition, request.pair);
    return {
      ...base,
      detail,
      title: cards.map(card => card.title).join(' · ') + ' · Paired reading',
      sections: cards.map(card => readingSection(card, detail)),
    };
  }
  if (!['full', 'digest'].includes(request.tier)) {
    throw new RangeError('Unknown reading tier');
  }
  const card = catalog.card(request.edition, request.column);
  return {
    ...base,
    title: card.title,
    sections: [readingSection(card, request.tier)],
  };
}
