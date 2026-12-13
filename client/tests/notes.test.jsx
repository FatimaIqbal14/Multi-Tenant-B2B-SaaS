// Multi-user UI tests for the collaborative notes panel. The network is replaced by an in-memory "hub" that behaves
// like the real server: it relays document updates and presence between connected clients, and can go offline.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ObservableV2 } from 'lib0/observable';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as Y from 'yjs';
import { describe, expect, test, vi } from 'vitest';
import CollaborativeNotes from '../src/components/CollaborativeNotes.jsx';
import ConnectionBanner from '../src/components/ConnectionBanner.jsx';

class Hub { members = new Set(); }

class FakeProvider extends ObservableV2 {
  constructor(hub, doc) {
    super();
    this.hub = hub; this.doc = doc;
    this.awareness = new awarenessProtocol.Awareness(doc);
    this.wsconnected = false; this.synced = false;
    hub.members.add(this);
    this.onDoc = (update, origin) => {
      if (origin === this || !this.wsconnected) return;
      for (const m of hub.members) if (m !== this && m.wsconnected) Y.applyUpdate(m.doc, update, m);
    };
    this.onAwareness = ({ added, updated, removed }, origin) => {
      if (origin === 'hub' || !this.wsconnected) return;
      const bytes = awarenessProtocol.encodeAwarenessUpdate(this.awareness, [...added, ...updated, ...removed]);
      for (const m of hub.members) if (m !== this && m.wsconnected) awarenessProtocol.applyAwarenessUpdate(m.awareness, bytes, 'hub');
    };
    doc.on('update', this.onDoc);
    this.awareness.on('update', this.onAwareness);
    setTimeout(() => this.connect(), 0);                       // after the hook has attached its listeners
  }

  connect() {
    if (this.wsconnected) return;
    this.wsconnected = true;
    this.emit('status', [{ status: 'connected' }]);
    for (const m of this.hub.members) {
      if (m === this || !m.wsconnected) continue;
      Y.applyUpdate(this.doc, Y.encodeStateAsUpdate(m.doc), m);
      Y.applyUpdate(m.doc, Y.encodeStateAsUpdate(this.doc), this);
      awarenessProtocol.applyAwarenessUpdate(this.awareness, awarenessProtocol.encodeAwarenessUpdate(m.awareness, [...m.awareness.getStates().keys()]), 'hub');
      awarenessProtocol.applyAwarenessUpdate(m.awareness, awarenessProtocol.encodeAwarenessUpdate(this.awareness, [...this.awareness.getStates().keys()]), 'hub');
    }
    this.synced = true;
    this.emit('sync', [true]);
  }

  disconnect() {
    if (!this.wsconnected) return;
    this.wsconnected = false; this.synced = false;
    for (const m of this.hub.members) {
      if (m === this) continue;
      awarenessProtocol.removeAwarenessStates(m.awareness, [this.doc.clientID], 'hub');
      awarenessProtocol.removeAwarenessStates(this.awareness, [m.doc.clientID], 'hub');
    }
    this.emit('connection-close', [null, this]);
    this.emit('status', [{ status: 'disconnected' }]);
    this.emit('sync', [false]);
  }

  destroy() { this.disconnect(); this.hub.members.delete(this); this.doc.off('update', this.onDoc); }
}

/** What the server does after persisting: tell everyone the state it has saved. */
function serverSaves(hub) {
  const merged = new Y.Doc();
  for (const m of hub.members) Y.applyUpdate(merged, Y.encodeStateAsUpdate(m.doc));
  const sv = Y.encodeStateVector(merged);
  for (const m of hub.members) if (m.wsconnected) m.emit('saved', [sv]);
}

const MAYA = { id: 'u-maya', name: 'Maya Okafor', color: '#E8590C' };
const PRIYA = { id: 'u-priya', name: 'Priya Nair', color: '#2F9E44' };

function setup() {
  const hub = new Hub();
  const providers = {};
  const open = (key, me, extra = {}) => {
    const view = render(<CollaborativeNotes bookingId="b1" me={me} createProvider={({ doc }) => { providers[key] = new FakeProvider(hub, doc); return providers[key]; }} {...extra} />);
    const box = within(view.container);
    return { ...view, box, textarea: () => box.getByLabelText('Booking notes'), status: () => box.getByTestId('save-status').textContent, typing: () => box.getByTestId('typing-indicator').textContent };
  };
  const maya = open('maya', MAYA);
  const priya = open('priya', PRIYA);
  return { hub, providers, maya, priya };
}
const ready = (...views) => Promise.all(views.map((v) => waitFor(() => expect(v.textarea().disabled).toBe(false))));
const type = (view, value) => fireEvent.change(view.textarea(), { target: { value } });

describe('collaborative notes (two users)', () => {
  test('what one user types appears for the other, and the box is disabled until the first sync', async () => {
    const { maya, priya } = setup();
    expect(maya.textarea().disabled).toBe(true);
    await ready(maya, priya);

    type(maya, 'Patient prefers mornings.');
    await waitFor(() => expect(priya.textarea().value).toBe('Patient prefers mornings.'));
    type(priya, 'Patient prefers mornings. Bring X-rays.');
    await waitFor(() => expect(maya.textarea().value).toBe('Patient prefers mornings. Bring X-rays.'));
    expect(maya.box.getByText('39/2000')).toBeTruthy();
  });

  test('presence avatars list everyone (you first); typing indicator appears and clears by itself', async () => {
    const { maya, priya } = setup();
    await ready(maya, priya);

    await waitFor(() => expect(priya.box.getByRole('group', { name: 'People here now: Priya Nair (you), Maya Okafor' })).toBeTruthy());
    expect(maya.box.getByRole('group', { name: 'People here now: Maya Okafor (you), Priya Nair' })).toBeTruthy();

    type(maya, 'typing…');
    await waitFor(() => expect(priya.typing()).toBe('Maya is typing…'));
    expect(maya.typing()).toBe('');                                  // you never see yourself typing
    await waitFor(() => expect(priya.typing()).toBe(''), { timeout: 4000 });
  });

  test('edits from both users accumulate, and your caret stays where it was when someone edits before it', async () => {
    const { maya, priya } = setup();
    await ready(maya, priya);
    type(maya, 'Hello world');
    await waitFor(() => expect(priya.textarea().value).toBe('Hello world'));

    type(priya, 'Hello big world');                                  // Priya inserts a word...
    await waitFor(() => expect(maya.textarea().value).toBe('Hello big world'));
    type(maya, `${maya.textarea().value}!`);                         // ...Maya adds to it
    await waitFor(() => expect(priya.textarea().value).toBe('Hello big world!'));

    priya.textarea().focus();
    priya.textarea().setSelectionRange(8, 8);                        // Priya's caret is inside "big"
    type(maya, `>> ${maya.textarea().value}`);                       // Maya inserts 3 characters BEFORE it
    await waitFor(() => expect(priya.textarea().value).toBe('>> Hello big world!'));
    expect(priya.textarea().selectionStart).toBe(11);                // 8 + 3: the caret moved with the text
  });

  test('auto-save status: Saving… until the server confirms, then All changes saved', async () => {
    const { hub, maya, priya } = setup();
    await ready(maya, priya);
    expect(maya.status()).toBe('All changes saved');
    type(maya, 'draft');
    await waitFor(() => expect(maya.status()).toBe('Saving…'));
    expect(priya.status()).toBe('All changes saved');                // Priya has nothing unsaved of her own
    act(() => serverSaves(hub));
    await waitFor(() => expect(maya.status()).toBe('All changes saved'));
  });

  test('going offline: banner + status, typing continues locally, and everything merges on reconnect', async () => {
    const onUnsynced = vi.fn();
    const hub = new Hub(); const providers = {};
    const mk = (key, me, extra) => {
      const v = render(<CollaborativeNotes bookingId="b1" me={me} createProvider={({ doc }) => (providers[key] = new FakeProvider(hub, doc))} {...extra} />);
      const box = within(v.container);
      return { box, textarea: () => box.getByLabelText('Booking notes'), status: () => box.getByTestId('save-status').textContent };
    };
    const maya = mk('maya', MAYA, { onUnsyncedChange: onUnsynced });
    const priya = mk('priya', PRIYA);
    await ready(maya, priya);
    type(maya, 'base ');
    await waitFor(() => expect(priya.textarea().value).toBe('base '));
    act(() => serverSaves(hub));                                     // "base " is safely stored before the connection drops
    await waitFor(() => expect(maya.status()).toBe('All changes saved'));

    act(() => providers.maya.disconnect());                           // Maya's connection drops
    await waitFor(() => expect(maya.status()).toBe('Offline'));
    expect(maya.box.getByText(/live connection lost/i)).toBeTruthy();
    expect(maya.box.getByRole('button', { name: 'Retry now' })).toBeTruthy();
    expect(maya.textarea().disabled).toBe(false);                    // she can keep typing

    type(maya, 'base OFFLINE-MAYA');
    type(priya, 'base ONLINE-PRIYA');
    await waitFor(() => expect(maya.status()).toBe('Offline: changes pending'));
    expect(onUnsynced).toHaveBeenLastCalledWith(true);               // lets the app warn before closing the dialog
    expect(maya.textarea().value).not.toContain('ONLINE-PRIYA');
    await waitFor(() => expect(priya.box.getByRole('group', { name: 'People here now: Priya Nair (you)' })).toBeTruthy());   // Maya left her presence

    await userEvent.click(maya.box.getByRole('button', { name: 'Retry now' }));   // (the real provider also retries on its own)
    await waitFor(() => expect(maya.textarea().value).toBe(priya.textarea().value));
    expect(maya.textarea().value).toContain('OFFLINE-MAYA');
    expect(maya.textarea().value).toContain('ONLINE-PRIYA');
    expect(maya.box.queryByText(/live connection lost/i)).toBeNull();
    await waitFor(() => expect(maya.status()).toBe('Saving…'));
    act(() => serverSaves(hub));
    await waitFor(() => expect(maya.status()).toBe('All changes saved'));
    expect(onUnsynced).toHaveBeenLastCalledWith(false);
  });

  test('a terminal close (booking deleted) locks the notes and explains why', async () => {
    const { providers, maya, priya } = setup();
    await ready(maya, priya);
    act(() => providers.maya.emit('closed', [{ code: 4404, reason: 'Booking deleted' }, providers.maya]));
    await waitFor(() => expect(maya.box.getByRole('alert').textContent).toMatch(/deleted/i));
    expect(maya.textarea().disabled).toBe(true);
    expect(maya.status()).toBe('Unavailable');
  });
});

describe('offline banner', () => {
  test('appears when the browser goes offline and disappears when it is back', async () => {
    render(<ConnectionBanner />);
    expect(screen.queryByRole('status')).toBeNull();
    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(await screen.findByText(/you’re offline/i)).toBeTruthy();
    act(() => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(screen.queryByText(/you’re offline/i)).toBeNull());
  });
});
