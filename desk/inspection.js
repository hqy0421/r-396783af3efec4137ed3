import { el, byId, stats, table, duration, quantity, options } from './elements.js';
import { columnMilestones, inspectAccounting, matchWrites, deliverySummary } from '../observe/analysis.js';
import { intervalBlock, waterfallBlock } from './waterfall.js';
import { receiptControl } from './receipt.js';

function summaryBlock(snapshot) {
  const summary = deliverySummary(snapshot);
  return stats([
    ['Body consumed', quantity(summary.byteCount)],
    ['Browser reads', summary.readCount],
    ['First body bytes', duration(summary.firstByte)],
    ['First column', duration(summary.firstColumn)],
    ['First seen', duration(summary.firstSeen)],
    ['Longest read gap', duration(summary.silence?.duration)],
    ['Body throughput', summary.throughput === null ? '—' : quantity(Math.round(summary.throughput)) + '/s'],
    ['Resource TTFB', duration(summary.waitingForBody)],
    ['Resource body', duration(summary.networkBody)],
    ['Unframed tail', quantity(summary.pendingBytes)],
  ]);
}

function columnsTable(snapshot, edition) {
  const rows = columnMilestones(snapshot, edition).map(column => [
    column.title,
    column.firstRead === null ? '—' : column.firstRead + 1,
    column.lastRead === null ? '—' : column.lastRead + 1,
    duration(column.arrived),
    duration(column.seen),
    duration(column.presentationLag),
    column.lastTier ?? '—',
  ]);
  return table(['Column', 'First read', 'Last read', 'Received', 'Seen', 'Gap', 'Visited'], rows,
    'Milestones from the browser request');
}

function resourceBlock(snapshot) {
  const container = el('section');
  container.append(el('h3', 'Network resource'));
  const resource = snapshot.resource;
  if (!resource) {
    container.append(el('p', snapshot.outcome
      ? 'No matching browser resource entry is available.'
      : 'The browser publishes this entry after transfer.'));
    return container;
  }
  container.append(stats([
    ['Transport', resource.protocol || 'unspecified'],
    ['Initiator', resource.initiator],
    ['Status', resource.status ?? '—'],
    ['Encoded body', quantity(resource.encoded)],
    ['Decoded body', quantity(resource.decoded)],
    ['Transfer size', quantity(resource.transferred)],
    ['Request start', duration(resource.request)],
    ['Response start', duration(resource.responseStart)],
    ['Response end', duration(resource.responseEnd)],
  ]));
  return container;
}

function readTable(coverage) {
  const rows = coverage.map(read => [
    read.read + 1,
    duration(read.at),
    '[' + read.start + ', ' + read.end + ')',
    [...new Set(read.pieces.map(piece => piece.part))].join(', ') || '—',
    read.pieces.map(piece => piece.write + 1).join(', ') || '—',
  ]);
  const wrapper = el('div', null, 'scroll-table');
  wrapper.append(table(['Read', 'Browser time', 'Byte range', 'Sender part', 'Write'], rows,
    'Body reads matched by byte offset'));
  return wrapper;
}

function journalBlock(snapshot) {
  const section = el('section');
  section.append(el('h3', 'Local sender'));
  const server = snapshot.server;
  if (!server) {
    section.append(el('p', 'Waiting for the local write journal.'));
    return section;
  }
  section.append(stats([
    ['State', server.state],
    ['Bytes written', quantity(server.writtenBytes)],
    ['Writes', server.actualWrites + ' / ' + server.plannedWrites],
    ['Backpressure', server.blockedWrites],
    ['First write', duration(server.firstWrite)],
    ['Last write', duration(server.lastWrite)],
  ]));
  const rows = server.writes.map(write => [
    write.index + 1,
    write.part,
    duration(write.scheduled),
    duration(write.at),
    quantity(write.end - write.start),
    write.final ? 'yes' : '—',
  ]);
  const wrapper = el('div', null, 'scroll-table');
  wrapper.append(table(['Write', 'Part', 'Plan', 'Sender time', 'Size', 'Part end'], rows,
    'Times from the sender opening the stream'));
  section.append(wrapper);
  return section;
}

function reviewNotes(snapshot) {
  const list = el('ul');
  for (const item of inspectAccounting(snapshot)) {
    list.append(el('li', item.subject + ' · ' + item.detail));
  }
  for (const note of snapshot.notes) {
    list.append(el('li', note));
  }
  return list;
}

function comparisonBlock(archive, snapshot, edition, selected, choose) {
  const section = el('section');
  section.append(el('h3', 'Compare dispatches'));
  const candidates = archive.candidates(snapshot);
  if (!candidates.length) {
    section.append(el('p', 'Complete two deliveries of this edition to compare their arrival times.'));
    return section;
  }
  const picker = el('select');
  const entries = candidates.map(entry => [
    entry.snapshot.id,
    entry.snapshot.profile + ' · ' + entry.snapshot.id.slice(0, 8),
  ]);
  options(picker, entries, selected || entries.at(-1)[0]);
  picker.addEventListener('change', () => choose(picker.value));
  const label = el('label', 'Compare this dispatch with');
  label.append(picker);
  section.append(label);
  const result = archive.compare(picker.value, snapshot, edition);
  if (result) {
    section.append(stats([
      ['Read difference', result.readDelta],
      ['Byte difference', result.byteDelta + ' B'],
      ['First byte change', duration(result.firstByteDelta)],
      ['First seen change', duration(result.firstSeenDelta)],
    ]));
    const rows = result.rows.map(row => [
      row.title,
      duration(row.previousArrival),
      duration(row.currentArrival),
      duration(row.arrivalDelta),
      duration(row.seenDelta),
    ]);
    section.append(table(['Column', 'Previous', 'Current', 'Arrival change', 'Seen change'],
      rows, result.before + ' → ' + result.after));
  }
  return section;
}

export class InspectionPanel {
  constructor(refresh) {
    this.panel = byId('diagnostics');
    this.container = byId('measurements');
    this.selection = null;
    this.mode = 'overview';
    this.refresh = refresh;
    this.panel.addEventListener('toggle', refresh);
  }

  show(trace, edition, archive) {
    if (!this.panel.open) {
      return;
    }
    const snapshot = trace.snapshot();
    const scrollPositions = [...this.container.querySelectorAll('.scroll-table')].map(node => node.scrollTop);
    const expanded = this.container.querySelector('details')?.open;
    const focusKey = this.container.contains(document.activeElement)
      ? document.activeElement.dataset.focus
      : null;
    const select = el('select');
    select.dataset.focus = 'measurement-view';
    options(select, [
      ['overview', 'Arrival and presentation'],
      ['reads', 'Transport reads and writes'],
      ['network', 'Browser resource entry'],
      ['timeline', 'Browser timeline'],
      ['compare', 'Compare two deliveries'],
    ], this.mode);
    select.addEventListener('change', () => {
      this.mode = select.value;
      this.refresh();
    });
    const label = el('label', 'Measurement view');
    label.append(select);
    const toolbar = el('div', null, 'actions');
    const save = receiptControl(snapshot, edition);
    save.dataset.focus = 'save-receipt';
    toolbar.append(label, save);
    this.container.replaceChildren(toolbar);
    if (this.mode === 'overview') {
      this.container.append(summaryBlock(snapshot), columnsTable(snapshot, edition));
    } else if (this.mode === 'reads') {
      const coverage = matchWrites(snapshot);
      this.container.append(readTable(coverage), journalBlock(snapshot), intervalBlock(snapshot, coverage));
    } else if (this.mode === 'network') {
      this.container.append(resourceBlock(snapshot), reviewNotes(snapshot));
    } else if (this.mode === 'timeline') {
      this.container.append(waterfallBlock(snapshot, edition));
    } else {
      this.container.append(comparisonBlock(archive, snapshot, edition, this.selection, id => {
        this.selection = id;
        this.refresh();
      }));
    }
    const details = this.container.querySelector('details');
    if (details && expanded !== undefined) {
      details.open = expanded;
    }
    for (const [index, node] of [...this.container.querySelectorAll('.scroll-table')].entries()) {
      node.scrollTop = scrollPositions[index] ?? 0;
    }
    if (focusKey) {
      for (const control of this.container.querySelectorAll('[data-focus]')) {
        if (control.dataset.focus === focusKey) {
          control.focus({ preventScroll: true });
        }
      }
    }
  }
}
