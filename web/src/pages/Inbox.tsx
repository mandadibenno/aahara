import { useEffect } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useNotifications, useUserId } from "../lib/hooks.ts";
import { supabase } from "../lib/supabase.ts";
import { relativeTime } from "../lib/format.ts";
import { Card, Empty, Loading } from "../components/ui.tsx";
import { PageHeader } from "../components/brand.tsx";

export function Inbox() {
  const uid = useUserId();
  const qc = useQueryClient();
  const { data, isLoading } = useNotifications();
  const visible = (data ?? []).filter((n) => n.status !== "skipped");

  useEffect(() => {
    if (!visible.some((n) => !n.read_at)) return;
    void supabase.from("notifications").update({ read_at: new Date().toISOString() }).eq("user_id", uid).is("read_at", null)
      .then(() => qc.invalidateQueries({ queryKey: ["notifications"] }));
  }, [visible, uid, qc]);

  const skipped = (data ?? []).filter((n) => n.status === "skipped").length;
  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="Inbox" title="Notifications" />
      {isLoading ? <Loading /> : visible.length === 0 ? (
        <Empty illo="bell" title="All quiet for now">Plans, report results and reminders will appear here.</Empty>
      ) : (
        <Card className="list">
          {visible.map((n) => (
            <div key={n.id} className="list-item">
              <div className="grow">
                <div className="row between"><span className="title">{n.title}</span><span className="xs muted">{relativeTime(n.created_at)}</span></div>
                {n.body && <p className="small muted">{n.body}</p>}
                {n.url && <Link to={n.url} className="small">Open</Link>}
              </div>
            </div>
          ))}
        </Card>
      )}
      {skipped > 0 && <p className="xs muted center">{skipped} reminders were skipped because you were already on track.</p>}
    </div>
  );
}
