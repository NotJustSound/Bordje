import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { LiveSession, AuthorHistory } from '../board/live';
import { applyFields, changes, leases } from '../board/live-fields';
import {
  createBoard,
  defaultVisual,
  applyOperation,
  type Board,
} from '../board/model';

function sample() {
  return applyOperation(createBoard(randomUUID(), 'Original'), {
    type: 'addObject',
    node: { id: randomUUID(), text: 'Text' },
    visual: defaultVisual({ x: 0, y: 0 }),
  });
}
function room(board: Board) {
  let receive!: (data: string) => void;
  const sent: Record<string, unknown>[] = [];
  const session = new LiveSession(
    (_path, onMessage) => {
      receive = onMessage;
      return { send: (data) => sent.push(JSON.parse(data)), close: () => {} };
    },
    'bob',
    { boardId: randomUUID(), board, revision: 'initial', role: 'editor' },
    {
      presence: () => {},
      state: () => {},
      revoked: () => {},
    },
    randomUUID,
  );
  const message = (data: object) => receive(JSON.stringify(data));
  const welcome = (revision = 'initial', next = board, role = 'editor') =>
    message({
      type: 'welcome',
      role,
      epoch: randomUUID(),
      board: next,
      id: 'bob',
      revision,
      seq: 0,
    });
  session.start();
  const epoch = 'one';
  message({
    type: 'welcome',
    role: 'editor',
    epoch,
    board,
    id: 'bob',
    revision: 'initial',
    seq: 0,
  });
  function grant() {
    const request = sent[sent.length - 1];
    assert.equal(request.type, 'lease');
    message({ type: 'leased', editId: request.editId, tokens: ['token'] });
    const edit = sent[sent.length - 1];
    assert.equal(edit.type, 'edit');
    return edit;
  }
  const commit = (next: Board, seq: number, editId?: unknown) =>
    message({
      type: 'commit',
      epoch,
      seq,
      revision: 'r' + seq,
      board: next,
      id: editId ? 'bob' : 'alice',
      editId,
    });
  return { sent, session, welcome, message, grant, commit };
}

suite('Real-time cloud boards', () => {
  test('Undo reverses only local fields, including a complete batch, and checks peer changes', () => {
    const base = sample();
    const id = base.nodes[0].id;
    const local = applyOperation(
      { ...base, name: 'AI' },
      { type: 'updateObject', id, changes: { text: 'New' } },
    );
    const peer = applyOperation(local, {
      type: 'updateVisual',
      id,
      changes: { fill: '#112233' },
    });
    const history = new AuthorHistory();
    history.record(base, local);
    // Aborting a native operation before save must leave Undo available.
    history.reverse(peer, true);
    const undo = history.reverse(peer, true)!;
    assert.equal(undo.nodes[0].text, 'Text');
    assert.equal(undo.name, 'Original');
    assert.equal(undo.layout.objects[id].fill, '#112233');
    history.record(peer, undo);
    const redo = history.reverse(undo, false)!;
    assert.equal(redo.nodes[0].text, 'New');
    history.record(undo, redo);
    assert.throws(
      () => history.reverse({ ...redo, name: 'Edited elsewhere' }, true),
      /changed/,
    );
    const moved = applyOperation(base, {
      type: 'transform',
      items: [{ id, x: 3, y: 7 }],
    });
    assert.deepEqual(leases(changes(base, moved)), ['geometry:' + id]);
    assert.throws(() =>
      applyFields(base, [
        { key: 'node:' + randomUUID() + ':text', after: 'missing' },
      ]),
    );
  });
  test('attributed acknowledgements clear just their own edit and preserve a later draft', () => {
    const base = sample();
    const { session, grant, commit } = room(base);
    try {
      session.edit({ ...base, name: 'First' });
      const first = grant();
      session.edit({ ...base, name: 'Second' });
      assert.equal(session.recovery().length, 2);
      commit({ ...base, comment: 'Peer' }, 1);
      assert.equal(session.board.name, 'Second');
      commit({ ...base, comment: 'Peer', name: 'First' }, 2, first.editId);
      assert.equal(session.recovery().length, 1);
      assert.equal(session.board.comment, 'Peer');
      const second = grant();
      assert.equal(second.base, 'r2');
      commit({ ...base, comment: 'Peer', name: 'Second' }, 3, second.editId);
      assert.equal(session.pending, false);
      assert.equal(session.board.name, 'Second');
    } finally {
      session.stop();
    }
  });
  test('lost acknowledgement, restart, missed updates and downgrade keep input for review', () => {
    const base = sample();
    const { session, grant, commit, sent, welcome } = room(base);
    try {
      session.edit({ ...base, name: 'Pending' });
      grant();
      commit(base, 4);
      assert.equal(sent.at(-1)?.type, 'resync');
      welcome('new', { ...base, name: 'Maybe accepted' });
      assert.match(session.error, /may have succeeded/);
      session.flush();
      assert.equal(sent.filter((m) => m.type === 'edit').length, 1);
      welcome('latest', base, 'viewer');
      assert.equal(session.board.name, 'Original');
      assert.throws(() => session.edit(base), /view only/);
      assert.ok(session.pending);
      assert.deepEqual(session.recovery()[0].changes, [
        { key: 'board::name', after: 'Pending' },
      ]);
    } finally {
      session.stop();
    }
  });
  test('strict AI submission stays invisible until accepted and is atomic on conflict', async () => {
    const base = sample();
    const { session, grant, commit } = room(base);
    try {
      const batch = session.strict(base, {
        ...base,
        name: 'AI',
        comment: 'two fields',
      });
      assert.ok(grant().strict);
      assert.equal(session.board.name, base.name);
      commit({ ...base, comment: 'Peer' }, 1);
      await assert.rejects(batch, /Reread/);
      assert.equal(session.board.name, base.name);
      assert.ok(session.blocked);
    } finally {
      session.stop();
    }
  });
});
