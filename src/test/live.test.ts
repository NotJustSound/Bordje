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
  const notices: string[] = [];
  const session = new LiveSession(
    (_path, onMessage) => {
      receive = onMessage;
      return { send: (data) => sent.push(JSON.parse(data)), close: () => {} };
    },
    'bob',
    { boardId: randomUUID(), board, revision: 'initial', role: 'editor' },
    {
      presence: (_peers, notice) => {
        if (notice) notices.push(notice);
      },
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
  return { sent, notices, session, welcome, message, grant, commit };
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
  test('concurrent geometry drag while draft lease is active rebases and stays unblocked', () => {
    const base = sample();
    const id = base.nodes[0].id;
    const { session, grant, commit } = room(base);
    try {
      session.draft(['geometry:' + id]);
      const peerBoard = applyOperation(base, {
        type: 'transform',
        items: [{ id, x: 100, y: 50 }],
      });
      commit(peerBoard, 1);
      const localDrop = applyOperation(base, {
        type: 'transform',
        items: [{ id, x: 240, y: 120 }],
      });
      session.edit(localDrop);
      assert.equal(session.blocked, false);
      const edit = grant();
      assert.equal(edit.base, 'r1');
      assert.deepEqual(session.board.layout.objects[id].x, 240);
      assert.deepEqual(session.board.layout.objects[id].y, 120);
      session.draft([]);
      commit(session.board, 2, edit.editId);
      assert.equal(session.pending, false);
      assert.equal(session.blocked, false);
      // Undo reverts to peer's committed position, not stale initial origin.
      const undone = session.history.reverse(session.board, true)!;
      assert.equal(undone.layout.objects[id].x, 100);
      assert.equal(undone.layout.objects[id].y, 50);
    } finally {
      session.stop();
    }
  });
  test('in-flight geometry edit rejected as stale rebases with a new editId and converges', () => {
    const base = sample();
    const id = base.nodes[0].id;
    const { session, grant, commit, message } = room(base);
    try {
      const localDrop = applyOperation(base, {
        type: 'transform',
        items: [{ id, x: 300, y: 90 }],
      });
      session.edit(localDrop);
      const first = grant();
      const peerBoard = applyOperation(base, {
        type: 'transform',
        items: [{ id, x: 120, y: 40 }],
      });
      commit(peerBoard, 1);
      assert.equal(session.blocked, false);
      message({
        type: 'rejected',
        editId: first.editId,
        reason: 'Another version was saved. Review your edits.',
      });
      assert.equal(session.blocked, false);
      assert.equal(session.pending, true);
      const retry = grant();
      assert.notEqual(retry.editId, first.editId);
      assert.equal(retry.base, 'r1');
      commit(localDrop, 2, retry.editId);
      assert.equal(session.pending, false);
      assert.equal(session.blocked, false);
      assert.equal(session.board.layout.objects[id].x, 300);
      assert.equal(session.board.layout.objects[id].y, 90);
    } finally {
      session.stop();
    }
  });
  test('geometry lease rejected because a peer holds the lock reverts cleanly without blocking', () => {
    const base = sample();
    const id = base.nodes[0].id;
    const { session, commit, message, notices, sent } = room(base);
    try {
      const localDrop = applyOperation(base, {
        type: 'transform',
        items: [{ id, x: 200, y: 200 }],
      });
      session.edit(localDrop);
      const request = sent.at(-1)!;
      assert.equal(request.type, 'lease');
      message({
        type: 'rejected',
        editId: request.editId,
        reason: 'Alice is editing this field.',
      });
      assert.equal(session.blocked, false);
      assert.equal(session.pending, false);
      assert.equal(session.board.layout.objects[id].x, 0);
      assert.equal(session.board.layout.objects[id].y, 0);
      assert.match(notices.at(-1) ?? '', /Alice/);
      assert.equal(session.history.reverse(session.board, true), undefined);
      const peerMove = applyOperation(base, {
        type: 'transform',
        items: [{ id, x: 400, y: 150 }],
      });
      commit(peerMove, 1);
      assert.equal(session.board.layout.objects[id].x, 400);
      assert.equal(session.board.layout.objects[id].y, 150);
    } finally {
      session.stop();
    }
  });
  test('geometry edit dropped after peer deletes target object stays unblocked', () => {
    const base = sample();
    const id = base.nodes[0].id;
    const { session, commit, notices } = room(base);
    try {
      session.draft(['geometry:' + id]);
      const deleted = applyOperation(base, { type: 'delete', ids: [id] });
      commit(deleted, 1);
      const localDrop = applyOperation(base, {
        type: 'transform',
        items: [{ id, x: 250, y: 250 }],
      });
      session.edit(localDrop);
      assert.equal(session.blocked, false);
      assert.equal(session.pending, false);
      assert.equal(session.board.nodes.length, 0);
      assert.match(notices.at(-1) ?? '', /removed or changed/i);
    } finally {
      session.stop();
    }
  });
  test('non-geometry conflict rejections still block for review', () => {
    const base = sample();
    const id = base.nodes[0].id;
    const { session, grant, message } = room(base);
    try {
      session.edit(
        applyOperation(base, {
          type: 'updateObject',
          id,
          changes: { text: 'Updated' },
        }),
      );
      const edit = grant();
      message({
        type: 'rejected',
        editId: edit.editId,
        reason: 'Another version was saved. Review your edits.',
      });
      assert.equal(session.blocked, true);
    } finally {
      session.stop();
    }
  });
});
