import { DeskClient } from '../intake/client.js';
import { ReadingHistory } from '../reading/history.js';
import { ReaderNavigation } from '../reading/navigation.js';
import { RunArchive } from '../observe/comparison.js';
import { DeskSession } from './session.js';
import { ColumnIndex, ReadingWindow } from './columns.js';
import { ReaderDialog, HistoryPanel } from './reader.js';
import { InspectionPanel } from './inspection.js';
import { byId, failMessage, options } from './elements.js';

function sessionStorageOrNull() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

class DispatchDesk {
  constructor() {
    this.client = new DeskClient();
    this.history = new ReadingHistory(sessionStorageOrNull());
    this.navigation = new ReaderNavigation(this.client, this.history);
    this.archive = new RunArchive();
    this.window = new ReadingWindow();
    this.session = null;
    this.reservation = null;
    this.sequence = 0;
    this.paint = null;
    this.editionPicker = byId('edition');
    this.profilePicker = byId('profile');
    this.receiveButton = byId('start');
    this.stopButton = byId('stop');
    this.index = new ColumnIndex({
      read: intent => this.open(intent).catch(failMessage),
      reveal: id => this.window.reveal(id),
    });
    this.dialog = new ReaderDialog(() => this.navigation.close());
    this.historyPanel = new HistoryPanel(this.history, () => this.forget());
    this.inspection = new InspectionPanel(() => this.schedule());
    this.controls = byId('controls');
    this.controls.addEventListener('submit', event => {
      event.preventDefault();
      this.receive().catch(failMessage);
    });
    this.stopButton.addEventListener('click', () => this.stop());
    this.profilePicker.addEventListener('change', () => this.describe());
    this.editionPicker.addEventListener('change', () => this.describe());
    window.addEventListener('pagehide', event => {
      if (!event.persisted) {
        this.dispose();
      }
    });
  }

  async start() {
    this.catalog = await this.client.catalog();
    options(this.editionPicker, this.catalog.editions.map(edition => [edition.id, edition.title]));
    options(this.profilePicker, this.catalog.profiles.map(profile => [profile.id, profile.label]));
    this.describe();
    this.receiveButton.disabled = false;
  }

  describe() {
    const edition = this.catalog.editions.find(item => item.id === this.editionPicker.value);
    const profile = this.catalog.profiles.find(item => item.id === this.profilePicker.value);
    byId('profile-note').textContent = edition.description + ' ' + profile.note;
  }

  stop() {
    this.reservation?.abort();
    this.session?.stop();
  }

  dispose() {
    this.sequence++;
    this.reservation?.abort();
    this.session?.detach();
    this.navigation.close();
    if (this.paint !== null) {
      cancelAnimationFrame(this.paint);
      this.paint = null;
    }
  }

  schedule() {
    if (this.paint !== null) {
      return;
    }
    this.paint = requestAnimationFrame(() => {
      this.paint = null;
      this.render();
    });
  }

  render() {
    const session = this.session;
    if (!session) {
      return;
    }
    this.stopButton.disabled = !this.reservation && session.book.isTerminal();
    this.index.render(session.book, this.history);
    this.historyPanel.show(session.book);
    this.inspection.show(session.trace, session.edition, this.archive);
    if (this.reservation) {
      byId('status').textContent = 'Reserving a local dispatch';
    }
  }

  async receive() {
    const sequence = ++this.sequence;
    this.reservation?.abort();
    this.dialog.close();
    this.navigation.close();
    byId('notice').hidden = true;
    const request = new AbortController();
    this.reservation = request;
    this.stopButton.disabled = false;
    byId('status').textContent = 'Reserving a local dispatch';
    try {
      const reservation = await this.client.reserve(
        this.editionPicker.value,
        this.profilePicker.value,
        request.signal,
      );
      if (sequence !== this.sequence) {
        return;
      }
      const previous = this.session;
      previous?.detach();
      if (previous?.trace.outcome) {
        this.archive.retain(previous.trace, previous.edition);
      }
      const session = new DeskSession(this.client, reservation, this.window, () => {
        if (session === this.session && !session.detached) {
          this.schedule();
        }
      });
      this.session = session;
      session.mount();
      this.index.build(session.book);
      this.reservation = null;
      this.render();
      await session.receive();
      this.archive.retain(session.trace, session.edition);
      if (sequence === this.sequence) {
        this.render();
      }
    } catch (error) {
      if (sequence === this.sequence && !request.signal.aborted) {
        throw error;
      }
    } finally {
      if (this.reservation === request) {
        this.reservation = null;
        this.stopButton.disabled = true;
        if (!this.session) {
          byId('status').textContent = 'No active dispatch';
        } else {
          this.render();
        }
      }
    }
  }

  async open(intent) {
    const session = this.session;
    if (!session || session.detached) {
      return;
    }
    const result = await this.navigation.open(session.book, intent);
    if (!result || session !== this.session || session.detached) {
      return;
    }
    if (result.content) {
      session.trace.visit(result.route);
      this.dialog.show(result.content);
    } else {
      byId('status').textContent = result.reason;
    }
    this.schedule();
  }

  forget() {
    if (this.session) {
      this.history.forget(this.session.edition.id);
      this.schedule();
    }
  }
}

const desk = new DispatchDesk();
desk.start().catch(failMessage);
