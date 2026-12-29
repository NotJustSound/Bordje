import { useEffect, useRef, useState } from 'react';
import { useReactFlow, ViewportPortal } from '@xyflow/react';
import type { Activity, Peer } from '../../board/live';
import type { HostMessage } from '../../board/protocol/messages';
import { vscode } from '../vscode-api';

const colours = ['#1677c7', '#ab4cbd', '#168471', '#c05323', '#7255d9'];
function colour(id: string) {
  return colours[
    Array.from(id).reduce((sum, c) => sum + c.charCodeAt(0), 0) % colours.length
  ];
}

// Keep pointer traffic out of the editor's graph and history.
export function Presence({
  selection,
  editing,
  preview,
  geometryLocks,
  onPeerLocks,
  readOnly,
}: {
  selection: string;
  editing?: string;
  preview: Activity['preview'];
  geometryLocks: string[];
  onPeerLocks: (ids: string[]) => void;
  readOnly: boolean;
}) {
  const flow = useReactFlow();
  const [peers, setPeers] = useState<Peer[]>([]);
  const [notice, setNotice] = useState('');
  const [comment, setComment] = useState<string>();
  const active = useRef<string>(undefined);
  const activity = useRef<Activity>({ selection: [], preview: [] });
  const schedule = useRef(() => {});
  const onPeerLocksRef = useRef(onPeerLocks);
  onPeerLocksRef.current = onPeerLocks;
  const lastLocks = useRef('');
  const geometry = [
    ...new Set([...geometryLocks, ...preview.map((item) => item.id)]),
  ]
    .map((id) => 'geometry:' + id)
    .join(',');
  useEffect(() => {
    let timer: number | undefined;
    let stale: number | undefined;
    schedule.current = () => {
      timer ??= window.setTimeout(() => {
        timer = undefined;
        vscode.postMessage({ type: 'activity', activity: activity.current });
      }, 55);
    };
    const receive = ({ data }: MessageEvent<HostMessage>) => {
      if (data.type !== 'presence') return;
      setPeers(data.peers);
      setNotice(data.notice ?? '');
      const locked = [
        ...new Set(
          data.peers.flatMap((peer) =>
            peer.locks
              .filter((lock) => lock.startsWith('geometry:'))
              .map((lock) => lock.slice(9))
              .filter(Boolean),
          ),
        ),
      ].sort();
      const lockedKey = locked.join(',');
      if (lockedKey !== lastLocks.current) {
        lastLocks.current = lockedKey;
        onPeerLocksRef.current(locked);
      }
      clearTimeout(stale);
      stale = window.setTimeout(() => {
        setPeers((previous) =>
          previous.map((peer) => ({
            ...peer,
            cursor: undefined,
            preview: [],
            locks: [],
          })),
        );
        if (lastLocks.current) {
          lastLocks.current = '';
          onPeerLocksRef.current([]);
        }
      }, 10500);
    };
    const move = (event: PointerEvent) => {
      activity.current.cursor = flow.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      schedule.current();
    };
    const focus = (event: FocusEvent) => {
      const target = event.target;
      setComment(
        event.type !== 'focusin'
          ? undefined
          : target instanceof HTMLInputElement &&
              target.classList.contains('board-name')
            ? 'name:'
            : target instanceof HTMLTextAreaElement &&
                target.matches('.inspector textarea')
              ? 'comment:'
              : target instanceof HTMLTextAreaElement &&
                  target.id.startsWith('comment-')
                ? 'comment:' + target.id.slice(8)
                : undefined,
      );
    };
    const input = (event: Event) => {
      const target = event.target;
      if (
        active.current &&
        (target instanceof HTMLTextAreaElement ||
          target instanceof HTMLInputElement) &&
        (target.matches('.inline-text,.board-name,.inspector textarea') ||
          target.id.startsWith('comment-'))
      )
        vscode.postMessage({
          type: 'draftInput',
          field: active.current,
          value: target.value,
        });
    };
    window.addEventListener('input', input);
    window.addEventListener('message', receive);
    window.addEventListener('pointermove', move);
    window.addEventListener('focusin', focus);
    window.addEventListener('focusout', focus);
    return () => {
      clearTimeout(timer);
      clearTimeout(stale);
      window.removeEventListener('input', input);
      window.removeEventListener('message', receive);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('focusin', focus);
      window.removeEventListener('focusout', focus);
      if (lastLocks.current) {
        lastLocks.current = '';
        onPeerLocksRef.current([]);
      }
    };
  }, [flow]);
  useEffect(() => {
    const fields = readOnly
      ? []
      : comment
        ? [comment]
        : editing
          ? [editing]
          : geometry
            ? geometry.split(',')
            : [];
    active.current = readOnly ? undefined : (comment ?? editing);
    vscode.postMessage({ type: 'draft', fields });
  }, [editing, geometry, readOnly, comment]);
  useEffect(() => {
    activity.current.selection = JSON.parse(selection).slice(0, 100);
    activity.current.preview = readOnly ? [] : preview;
    schedule.current();
  }, [selection, preview, readOnly]);
  if (!peers.length && !notice) return null;
  return (
    <>
      <aside className="live-roster" aria-label="On this board">
        {peers.map((p) => (
          <span
            className="live-peer"
            key={p.id}
            style={{ borderColor: colour(p.id) }}
          >
            {p.name}
            {p.role === 'viewer'
              ? ' · viewing'
              : p.locks.length
                ? ' · editing ' + p.locks[0].split(':')[0]
                : ''}
          </span>
        ))}
        {notice && <span role="alert">{notice}</span>}
      </aside>
      <ViewportPortal>
        {peers.map((peer) => {
          const color = colour(peer.id);
          const bounds = peer.selection.flatMap((id) => {
            const node = flow.getNode(id);
            return node
              ? [
                  {
                    id,
                    ...node.position,
                    width: node.measured?.width,
                    height: node.measured?.height,
                  },
                ]
              : [];
          });
          return (
            <div key={peer.id} className="live-overlay" style={{ color }}>
              {[...bounds, ...peer.preview].map(
                ({ id, x, y, width, height }, i) => (
                  <div
                    key={id + i}
                    className="live-bounds"
                    style={{
                      left: x,
                      top: y,
                      width,
                      height,
                      borderStyle: i >= bounds.length ? 'dashed' : 'solid',
                    }}
                  />
                ),
              )}
              {peer.cursor && (
                <div
                  className="live-cursor"
                  style={{ left: peer.cursor.x, top: peer.cursor.y }}
                >
                  <svg width="16" height="19" viewBox="0 0 16 19">
                    <path
                      d="M1 1L15 12L8 13L4 18Z"
                      fill="currentColor"
                      stroke="white"
                    />
                  </svg>
                  <span style={{ background: color }}>{peer.name}</span>
                </div>
              )}
            </div>
          );
        })}
      </ViewportPortal>
    </>
  );
}
