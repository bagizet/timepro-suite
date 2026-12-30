import { Fragment, useState } from "react";
import { area, pivot, splitOp } from "../utils/revision";

const sum = (rows, size) => Math.round(rows.filter((r) => r.size === size).reduce((t, r) => t + (Number(r.smv) || 0), 0) * 1000) / 1000;
// Biaya labor = menit × rate × (1 + FOH%); rate/FOH work center mengalahkan global
const money = (rows, size, { wcs, cost }) => Math.round(rows.filter((r) => r.size === size).reduce((t, r) => {
  const wc = wcs.find((w) => w.id === r.wcId);
  const rate = Number(wc?.rate) || Number(cost?.rate) || 0, foh = Number(wc?.foh) || Number(cost?.foh) || 0;
  return t + (Number(r.smv) || 0) * rate * (1 + foh / 100);
}, 0));

const Pair = ({ a, b }) => {
  const tone = a === b ? "" : Number(b) > Number(a) ? "up" : "down";
  return (<><td className="old">{a ?? "—"}</td><td className={tone}>{b ?? "—"}</td></>);
};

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
          <thead>
            <tr><th rowSpan={2}>No</th><th rowSpan={2}>Operasi</th><th rowSpan={2}>Work Center</th><th rowSpan={2}>Parent Code</th>
              {["Allowance %", ...sizes].map((h) => <th key={h} colSpan={2} className="group">{h}</th>)}</tr>
            <tr>{["Allowance %", ...sizes].map((h) => <Fragment key={h}><th>Lama</th><th>Baru</th></Fragment>)}</tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.element}>
                <td>{splitOp(r.element)[0]}</td><td>{splitOp(r.element)[1]}{r.removed ? " (dihapus)" : ""}</td><td>{r.wc}</td><td>{r.code}</td>
                <Pair a={old.get(r.element)?.allowance} b={r.allowance} />
                {sizes.map((s) => <Pair key={s} a={old.get(r.element)?.smv[s]} b={r.smv[s]} />)}
              </tr>
            ))}
            <tr className="total"><td colSpan={6}>Total SMV (menit)</td>{sizes.map((s) => <Pair key={s} a={sum(prev, s)} b={sum(next, s)} />)}</tr>
            <tr className="total"><td colSpan={6}>Biaya labor (Rp)</td>{sizes.map((s) => <Pair key={s} a={money(prev, s, info)} b={money(next, s, info)} />)}</tr>
          </tbody>
        </table>
      </div>
    </>
  );
}
