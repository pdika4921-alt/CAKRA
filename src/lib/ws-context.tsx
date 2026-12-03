import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { getAuthToken } from "./api";
import { wsUrl } from "./api-base";
import { useAuth } from "./auth-context";

export interface WsEventMessage {
  event: string;
  payload: unknown;
  timestamp?: string;
}

interface SosAlarmState {
  id: number;
  status: string;
  escalation_level: number;
}

interface WsContextValue {
  connected: boolean;
  lastEvent: WsEventMessage | null;
  activeSosBanner: {
    id: number;
    ticket_no?: string | null;
    guard_name: string;
    site_name: string;
    escalation_level: number;
    note?: string;
    status: string;
  } | null;
  /** Alarm yang belum direspon. Dipakai untuk bunyi berulang. */
  sosAlarm: SosAlarmState | null;
  dismissSosBanner: () => void;
  setSosAlarmStatus: (id: number, status: string) => void;
}

const WsContext = createContext<WsContextValue>({
  connected: false,
  lastEvent: null,
  activeSosBanner: null,
  sosAlarm: null,
  dismissSosBanner: () => {},
  setSosAlarmStatus: () => {},
});

export function WsProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [connected, setConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState<WsEventMessage | null>(null);
  const [activeSosBanner, setActiveSosBanner] =
    useState<WsContextValue["activeSosBanner"]>(null);
  const [sosAlarm, setSosAlarm] = useState<SosAlarmState | null>(null);
  const retryRef = useRef(1000);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const token = getAuthToken();
    if (!user || !token) {
      setConnected(false);
      return;
    }

    let unmounted = false;
    let socket: WebSocket | null = null;

    const connect = () => {
      if (unmounted) return;
      const url = new URL(wsUrl("/ws"));
      url.searchParams.set("token", token);
      socket = new WebSocket(url.toString());

      socket.onopen = () => {
        retryRef.current = 1000;
        setConnected(true);
      };

      socket.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(evt.data) as WsEventMessage;
          setLastEvent(parsed);
          if (parsed.event === "sos:triggered") {
            const payload = parsed.payload as NonNullable<
              WsContextValue["activeSosBanner"]
            >;
            setActiveSosBanner(payload);
            setSosAlarm({
              id: payload.id,
              status: payload.status || "active",
              escalation_level: payload.escalation_level || 1,
            });
          } else if (parsed.event === "sos:updated") {
            const p = parsed.payload as {
              id: number;
              status?: string;
              escalation_level?: number;
            };
            if (p.status === "resolved") {
              setActiveSosBanner((prev) => (prev?.id === p.id ? null : prev));
            } else {
              setActiveSosBanner((prev) =>
                prev && prev.id === p.id ? { ...prev, ...p } : prev,
              );
            }
            // Status selain "active" berarti sudah ada yang merespon.
            if (p.status && p.status !== "active") {
              setSosAlarm((prev) => (prev?.id === p.id ? null : prev));
            } else if (p.escalation_level) {
              setSosAlarm((prev) =>
                prev && prev.id === p.id
                  ? { ...prev, escalation_level: p.escalation_level! }
                  : prev,
              );
            }
          }
        } catch {
          // ignore malformed ws frame
        }
      };

      socket.onclose = () => {
        setConnected(false);
        if (!unmounted) {
          const delay = Math.min(10000, retryRef.current);
          retryRef.current = delay * 1.5;
          timerRef.current = window.setTimeout(connect, delay);
        }
      };
    };

    connect();

    return () => {
      unmounted = true;
      if (timerRef.current) clearTimeout(timerRef.current);
      socket?.close();
    };
  }, [user]);

  return (
    <WsContext.Provider
      value={{
        connected,
        lastEvent,
        activeSosBanner,
        sosAlarm,
        dismissSosBanner: () => setActiveSosBanner(null),
        setSosAlarmStatus: (id, status) =>
          setSosAlarm((prev) =>
            prev && prev.id === id && status !== "active" ? null : prev,
          ),
      }}
    >
      {children}
    </WsContext.Provider>
  );
}

export function useWs() {
  return useContext(WsContext);
}
