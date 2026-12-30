import type { Txn } from "../lib/types";
import { money, stamp } from "../lib/format";
import { cx, PartyCell, Score, SortHead, Status } from "./ui";
import { useWorkbench } from "./Workbench";

export function TxnTable({ items, sort, order, onSort, compact, action }: { items: Txn[]; sort?: string; order?: string; onSort?: (id: string) => void; compact?: boolean; action?: (t: Txn) => React.ReactNode }) {
  const { openTxn, txn } = useWorkbench();
  const head = (id: string, text: string, right = false) => onSort ? <SortHead id={id} sort={sort!} order={order!} onSort={onSort} right={right}>{text}</SortHead> : <th style={right ? { textAlign: "right" } : undefined}>{text}</th>;
  return (
    <div className="overflow-x-auto"><table className="data">
      <thead><tr>{head("id", "Transaction")}{head("sender", "Sender")}{head("receiver", "Receiver")}{head("amount", "Amount", true)}{head("timestamp", "Time")}{!compact && head("type", "Type")}{head("score", "Risk")}{!compact && head("status", "Status")}{action && <th />}</tr></thead>
      <tbody>{items.map((t) => (
        <tr key={t.id} className={cx("row", txn === t.id && "on")} tabIndex={0} onClick={() => openTxn(t.id)} onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && openTxn(t.id)}>
          <td className="mono whitespace-nowrap">{t.id}</td><td className="max-w-[210px]"><PartyCell p={t.sender} /></td><td className="max-w-[210px]"><PartyCell p={t.receiver} /></td>
          <td className={cx("num text-right font-medium", t.status === "Reversed" && "text-muted line-through")}>{money(t.amount)}</td><td className="mono whitespace-nowrap text-soft">{stamp(t.timestamp)}</td>
          {!compact && <td>{t.type}</td>}<td><Score value={t.score} band={t.band} /></td>{!compact && <td><Status value={t.status} /></td>}{action && <td onClick={(e) => e.stopPropagation()}>{action(t)}</td>}
        </tr>))}</tbody>
    </table></div>
  );
}
