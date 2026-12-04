import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { RoomEvent } from '@duoquest/game-schema';
import { getApi } from './api';
import { track } from './analytics';

export type ConnectionState = 'connected' | 'reconnecting' | 'offline';

/**
 * Room realtime hook (spec §10): events are hints; canonical state is always
 * refetched. Sequence numbers deduplicate stale events; reconnects resync.
 */
export function useRoomRealtime(roomId: string | undefined) {
  const queryClient = useQueryClient();
  const [connection, setConnection] = useState<ConnectionState>('connected');
  const lastSequence = useRef(0);
  const [lastEvent, setLastEvent] = useState<RoomEvent | null>(null);

  useEffect(() => {
    if (!roomId) return;
    const api = getApi();
    let disposed = false;

    const resync = () => {
      void queryClient.invalidateQueries({ queryKey: ['room', roomId] });
      track('state_resync_completed', { room_id: roomId });
    };

    const unsub = api.subscribeRoom(roomId, (ev) => {
      if (disposed) return;
      if (ev.sequence <= lastSequence.current) return;
      lastSequence.current = ev.sequence;
      setLastEvent(ev);
      // Canonical fetch on every accepted event — simple and gap-proof.
      void queryClient.invalidateQueries({ queryKey: ['room', roomId] });
    });

    const onOnline = () => {
      setConnection('connected');
      track('realtime_reconnected', { room_id: roomId });
      resync();
    };
    const onOffline = () => {
      setConnection('offline');
      track('realtime_disconnected', { room_id: roomId });
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') resync();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisible);
    if (!navigator.onLine) setConnection('offline');

    // Conservative heartbeat; presence is best-effort, never authorization.
    const heartbeat = setInterval(() => {
      if (navigator.onLine) void api.heartbeat(roomId).catch(() => {});
    }, 25_000);
    void api.heartbeat(roomId).catch(() => {});

    // Safety-net poll in case an event is missed (realtime is not guaranteed).
    const poll = setInterval(() => {
      if (navigator.onLine && document.visibilityState === 'visible') {
        void queryClient.invalidateQueries({ queryKey: ['room', roomId] });
      }
    }, 12_000);

    return () => {
      disposed = true;
      unsub();
      clearInterval(heartbeat);
      clearInterval(poll);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [roomId, queryClient]);

  return { connection, lastEvent };
}
