export const boundary = '<!--sf-frame-end-->\n';
const encoder = new TextEncoder();

export function escapeText(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function element(tag, text) {
  return '<' + tag + '>' + escapeText(text) + '</' + tag + '>';
}

function envelope(editionId, kind, attributes, children) {
  const entries = Object.entries({
    'data-edition': editionId,
    'data-kind': kind,
    ...attributes,
  });
  const opening = entries.map(([name, value]) => {
    return name + '="' + escapeText(value) + '"';
  });
  return '<article ' + opening.join(' ') + '>\n' +
    children.join('\n') + '\n</article>\n' + boundary;
}

export function coverFrame(edition) {
  const children = [
    element('small', edition.series),
    element('h2', edition.title),
    element('p', edition.description),
    element('time', edition.date),
  ];
  return envelope(edition.id, 'cover', {}, children);
}

export function columnFrame(edition, card) {
  const children = [
    element('small', card.eyebrow),
    element('h3', card.title),
    element('p', card.abstract),
    ...card.body.map(line => element('p', line)),
  ];
  return envelope(edition.id, 'column', { 'data-column': card.id }, children);
}

export function sealFrame(edition, count) {
  return envelope(edition.id, 'seal', { 'data-count': count }, [
    element('small', 'End of dispatch'),
    element('p', String(count) + ' columns transmitted.'),
  ]);
}

export function encodeEdition(edition, cards) {
  const pieces = [{
    kind: 'cover',
    id: 'cover',
    html: coverFrame(edition),
  }];
  for (const card of cards) {
    pieces.push({
      kind: 'column',
      id: card.id,
      html: columnFrame(edition, card),
    });
  }
  pieces.push({
    kind: 'seal',
    id: 'seal',
    html: sealFrame(edition, cards.length),
  });
  return pieces.map(piece => ({
    id: piece.id,
    kind: piece.kind,
    bytes: encoder.encode(piece.html),
  }));
}
