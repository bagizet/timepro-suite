import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { auth, db } from "../lib/firebase";
import {
  signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile,
} from "firebase/auth";
import { doc, setDoc, serverTimestamp } from "firebase/firestore";

export default function Login() {
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const nav = useNavigate();

  const submit = async (e) => {
    e.preventDefault();
    setErr(""); setBusy(true);
    try {
      if (mode === "login") {
        await signInWithEmailAndPassword(auth, email, password);
        nav("/");
      } else {
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        await updateProfile(cred.user, { displayName: name });
        await setDoc(doc(db, "users", cred.user.uid), {
          uid: cred.user.uid, name, email, role: "pending",
          createdAt: serverTimestamp(),
        });
        setMode("login");
        alert("Pendaftaran berhasil! Silakan login setelah admin menyetujui akunmu.");
      }
    } catch (e) {
      setErr(e.message.replace("Firebase: ", "").replace("auth/", ""));
    }
    setBusy(false);
  };

  return (
    <div className="login">
      <div className="bg" aria-hidden="true"><i /><i /><i /><div className="bars">{[35, 52, 44, 68, 58, 80, 62, 90, 70, 96, 76, 84].map((h, n) => <span key={n} style={{ height: h + "%", animationDelay: n * 0.15 + "s" }} />)}</div></div>
      <form onSubmit={submit}>
        <div className="logos"><img src="/logo.png" alt="Royal Corp" /><span /><img src="/timepro.svg" alt="TIMEPRO" /></div>
        <h1>TIMEPRO Suite</h1>
        <p className="tag">Production Engineering · Royal Corp</p>
        <p>{mode === "login" ? "Masuk ke akun Anda" : "Daftar akun baru"}</p>
        {mode === "register" && <input placeholder="Nama lengkap" value={name} onChange={(e) => setName(e.target.value)} required />}
        <input type="email" placeholder="Email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <input type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        {err && <p role="alert" style={{ color: "#b91c1c" }}>{err}</p>}
        <button className="primary" disabled={busy}>{busy ? "Memproses…" : mode === "login" ? "Masuk" : "Daftar"}</button>
        <button type="button" onClick={() => setMode(mode === "login" ? "register" : "login")}>
          {mode === "login" ? "Belum punya akun? Daftar" : "Sudah punya akun? Masuk"}
        </button>
      </form>
    </div>
  );
}
