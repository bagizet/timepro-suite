import { useState } from "react";
import { area, pivot } from "../utils/revision";

const sum = (rows, size) => Math.round(rows.filter((r) => r.size === size).reduce((t, r) => t + (Number(r.smv) || 0), 0) * 1000) / 1000;
const Cell = ({ a, b }) => (a === b ? <td>{b ?? "—"}</td> : (
  <td className={Number(b) > Number(a) ? "up" : "down"}><s>{a ?? "—"}</s> <b>{b ?? "—"}</b></td>
));

export default function RevCompare({ title, prev, next, info }) {
  const [onlyChanged, setOnly] = useState(true);
  const sizes = [...new Set([...prev, ...next].map((r) => r.size))].sort((a, b) => area(a) - area(b));
  const before = pivot(prev, info), after = pivot(next, info);
  const old = new Map(before.map((r) => [r.element, r]));
  const all = [...after, ...before.filter((r) => !after.some((x) => x.element === r.element)).map((r) => ({ ...r, smv: {}, removed: true }))];
  const changed = (r) => sizes.some((s) => old.get(r.element)?.smv[s] !== r.smv[s]);
  const list = onlyChanged ? all.filter(changed) : all;
  return (
    <>
      <div className="bar">
        <h3>{title}: {all.filter(changed).length} operasi berubah</h3>
        <label><input type="checkbox" checked={onlyChanged} onChange={(e) => setOnly(e.target.checked)} /> Hanya yang berubah</label>
      </div>
      <div className="scroll">
        <table>
          <thead><tr><th>Operasi</th><th>Work Center</th><th>Parent Code</th><th>Allowance %</th>{sizes.map((s) => <th key={s}>{s}</th>)}</tr></thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.element}>
                <td>{r.element}{r.removed ? " (dihapus)" : ""}</td><td>{r.wc}</td><td>{r.code}</td>
                <Cell a={old.get(r.element)?.allowance} b={r.allowance} />
                {sizes.map((s) => <Cell key={s} a={old.get(r.element)?.smv[s]} b={r.smv[s]} />)}
              </tr>
            ))}
            <tr className="total"><td colSpan={4}>Total SMV (menit)</td>{sizes.map((s) => <Cell key={s} a={sum(prev, s)} b={sum(next, s)} />)}</tr>
          </tbody>
        </table>
      </div>
    </>
  );
}
