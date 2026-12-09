import { encodeEdition } from './frames.js';

const profiles = new Map([
  ['field', {
    label: 'Field delivery',
    note: 'Cover, then individual columns with a short interval.',
    gap: 160, slice: 256, pause: 8,
  }],
  ['narrow', {
    label: 'Narrow crossing',
    note: 'Small writes spread each column over multiple reads.',
    gap: 95, slice: 47, pause: 17,
  }],
  ['bundle', {
    label: 'Grouped mail',
    note: 'The cover travels first, all remaining cards travel together.',
    gap: 250, slice: Infinity, pause: 0,
  }],
  ['extract', {
    label: 'Short dispatch',
    note: 'The final required column is available as a digest only.',
    gap: 95, slice: 211, pause: 7,
  }],
  ['broken', {
    label: 'Interrupted crossing',
    note: 'The body closes in the middle of the second column.',
    gap: 120, slice: 111, pause: 7,
  }],
]);

export function listProfiles() {
  return Array.from(profiles, ([id, profile]) => ({
    id,
    label: profile.label,
    note: profile.note,
  }));
}

function selectColumns(edition, profile) {
  if (profile !== 'extract') {
    return edition.cards;
  }
  const omitted = edition.cards.filter(card => card.required).at(-1);
  return edition.cards.filter(card => card !== omitted);
}

function splitWrites(frame, profile, interrupted) {
  const writes = [];
  const limit = interrupted
    ? Math.max(1, Math.floor(frame.bytes.length / 2))
    : frame.bytes.length;
  for (let start = 0; start < limit; start += profile.slice) {
    const end = Math.min(start + profile.slice, limit);
    writes.push({
      part: frame.id,
      kind: frame.kind,
      delay: start === 0 ? profile.gap : profile.pause,
      bytes: frame.bytes.subarray(start, end),
      final: end === frame.bytes.length,
    });
  }
  return writes;
}

function groupBody(writes) {
  const body = writes.slice(1);
  const bytes = Buffer.concat(body.map(write => write.bytes));
  return [
    writes[0],
    {
      part: 'body',
      kind: 'bundle',
      delay: body[0].delay,
      bytes,
      final: true,
    },
  ];
}

export function compileDelivery(edition, profileId) {
  const profile = profiles.get(profileId);
  if (!profile) {
    throw new RangeError('Unknown delivery profile ' + profileId);
  }
  const cards = selectColumns(edition, profileId);
  const frames = encodeEdition(edition, cards);
  const writes = [];
  for (const [index, frame] of frames.entries()) {
    const cut = profileId === 'broken' && index === Math.min(2, cards.length);
    writes.push(...splitWrites(frame, profile, cut));
    if (cut) {
      break;
    }
  }
  const delivery = profileId === 'bundle' ? groupBody(writes) : writes;
  delivery[0].delay = 0;
  let offset = 0;
  let elapsed = 0;
  const steps = delivery.map((write, index) => {
    const start = offset;
    elapsed += write.delay;
    offset += write.bytes.byteLength;
    return {
      ...write,
      index,
      start,
      end: offset,
      scheduled: elapsed,
    };
  });
  return {
    edition: edition.id,
    profile: profileId,
    bytes: offset,
    steps,
    sealed: profileId !== 'broken',
    duration: elapsed,
  };
}
