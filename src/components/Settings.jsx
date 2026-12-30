import { useState } from "react";
import { sendPasswordResetEmail } from "firebase/auth";
import { clearSmvStore } from "../services/smvStore";
import { install, installed } from "../utils/install";
import { useAuth } from "../context/AuthContext";
import { auth } from "../lib/firebase";

const THEMES = { hijau: "#13795b", biru: "#2563eb", ungu: "#7c3aed", abu: "#475569" };
const Row = ({ title, desc, children }) => (
  <div className="row"><div><b>{title}</b><small>{desc}</small></div><div className="seg">{children}</div></div>
);

export default function Settings({ value, onChange, onClose }) {
  const [msg, setMsg] = useState("");
  const [note, setNote] = useState("");
  const { user } = useAuth();
  const set = (k, v) => onChange({ ...value, [k]: v });
  const seg = (k, list) => list.map(([v, label]) => (
    <button key={label} className={value[k] === v ? "on" : ""} onClick={() => set(k, v)}>{label}</button>
  ));
  const reset = () => sendPasswordResetEmail(auth, auth.currentUser.email)
    .then(() => setMsg("Link terkirim, cek email."), () => setMsg("Gagal mengirim link."));
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header><b>Pengaturan</b><button onClick={onClose} aria-label="Tutup">✕</button></header>
        <Row title="Warna tema" desc="Warna aksen dan sidebar">
          {Object.entries(THEMES).map(([k, c]) => (
            <button key={k} aria-label={k} className={"dot" + (value.theme === k ? " on" : "")} style={{ background: c }} onClick={() => set("theme", k)} />
          ))}
        </Row>
        <Row title="Ukuran teks" desc="Skala tampilan">{seg("size", [["kecil", "Kecil"], ["normal", "Normal"], ["besar", "Besar"]])}</Row>
        <Row title="Animasi" desc="Matikan bila terasa berat">{seg("anim", [[true, "Aktif"], [false, "Mati"]])}</Row>
        <Row title="Format jam" desc="Jam di bagian atas">{seg("clock", [["24", "24 jam"], ["12", "12 jam"]])}</Row>
        <Row title="Logout otomatis" desc="Saat tidak ada aktivitas">{seg("idle", [[0, "Mati"], [15, "15 m"], [30, "30 m"], [60, "60 m"]])}</Row>
        <Row title="Kata sandi" desc={msg || "Link ganti dikirim ke email"}><button className="on" onClick={reset}>Kirim link</button></Row>
        <Row title="Data di perangkat" desc="Ambil ulang semua data SMV dari server">
          <button onClick={() => clearSmvStore().then(() => location.reload())}>Muat ulang data</button>
        </Row>
        <Row title="Pasang di HP" desc={note || "Buka dari layar utama seperti aplikasi biasa"}>
          {installed() ? <span>Sudah terpasang</span> : <button className="on" onClick={() => install().then(setNote)}>Pasang</button>}
        </Row>
        <Row title="Nama" desc="Akun yang sedang masuk">{user.name}</Row>
        <Row title="Email" desc="Dipakai untuk login">{user.email || "—"}</Row>
        <Row title="Peran" desc="Diatur oleh admin">{user.role.toUpperCase()}</Row>
        <footer>Tersimpan otomatis di perangkat ini<button onClick={onClose}>Selesai</button></footer>
      </div>
    </div>
  );
}
