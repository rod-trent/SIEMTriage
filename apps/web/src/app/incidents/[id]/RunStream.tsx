"use client";
import { useEffect, useState } from "react";

interface StreamItem {
  seq?: number;
  kind: string;
  toolName?: string;
  text?: string;
  status?: string;
  message?: string;
}

export default function RunStream({
  runId,
  initialStatus,
}: {
  runId: string;
  initialStatus: string;
}) {
  const [items, setItems] = useState<StreamItem[]>([]);
  const [status, setStatus] = useState(initialStatus);
  const [done, setDone] = useState(initialStatus === "closed" || initialStatus === "escalated" || initialStatus === "error");

  useEffect(() => {
    if (done) return;
    const es = new EventSource(`/api/runs/${runId}/stream`);
    es.onmessage = (e) => {
      try {
        const event = JSON.parse(e.data) as StreamItem;
        if (event.kind === "status" && event.status) setStatus(event.status);
        if (event.kind === "done") {
          setDone(true);
          es.close();
          return;
        }
        setItems((prev) => [...prev, event]);
      } catch {
        /* ignore */
      }
    };
    es.onerror = () => {
      es.close();
      setDone(true);
    };
    return () => es.close();
  }, [runId, done]);

  return (
    <div className="space-y-2 text-sm">
      <div className="text-xs text-muted">
        status: <span className="text-text">{status}</span>
      </div>
      <ul className="space-y-1 font-mono text-xs leading-relaxed max-h-[500px] overflow-y-auto">
        {items.map((it, i) => {
          if (it.kind === "tool_use") {
            return (
              <li key={i} className="text-muted">
                → <span className="text-text">{it.toolName}</span>
              </li>
            );
          }
          if (it.kind === "thought") {
            return (
              <li key={i} className="text-text whitespace-pre-wrap">
                {it.text}
              </li>
            );
          }
          if (it.kind === "error") {
            return (
              <li key={i} className="text-tp">
                ! {it.message}
              </li>
            );
          }
          return null;
        })}
      </ul>
    </div>
  );
}
