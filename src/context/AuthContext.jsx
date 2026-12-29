import { loadSettings } from "../utils/settings";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { onAuthStateChanged, signOut, setPersistence, browserSessionPersistence } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "../lib/firebase";

import { invalidate } from "../services/db";

const AuthContext = createContext();
export const useAuth = () => useContext(AuthContext);


setPersistence(auth, browserSessionPersistence).catch((e) => console.error("setPersistence:", e));

const readCache = (uid) => {
  try { return JSON.parse(localStorage.getItem(`tp_profile_${uid}`) || "null"); } catch { return null; }
};
const writeCache = (uid, profile) => {
  try { localStorage.setItem(`tp_profile_${uid}`, JSON.stringify({ name: profile.name, role: profile.role, email: profile.email })); } catch { /* abaikan */ }
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const userRef = useRef(null);
  const idleRef = useRef(null);

  useEffect(() => { userRef.current = user; }, [user]);

  useEffect(() => {
    const startIdle = () => {
      clearTimeout(idleRef.current);
      const minutes = loadSettings().idle;
      if (!minutes) return;
      idleRef.current = setTimeout(() => {
        if (userRef.current) {
          alert("Sesi berakhir karena tidak ada aktivitas selama batas waktu yang diatur. Silakan login ulang.");
          signOut(auth);
        }
      }, minutes * 60 * 1000);
    };

    const unsub = onAuthStateChanged(auth, (fu) => {
      if (fu) {
        const cached = readCache(fu.uid);
        setUser({
          uid: fu.uid,
          email: fu.email || cached?.email || "",
          name: cached?.name || (fu.email || "").split("@")[0] || "User",
          role: cached?.role || "viewer",
        });
        startIdle();
        
        getDoc(doc(db, "users", fu.uid))
          .then((ud) => {
            const full = ud.exists()
              ? { uid: fu.uid, ...ud.data() }
              : { uid: fu.uid, role: "pending", name: cached?.name || "Unknown", email: fu.email };
            setUser(full);
            writeCache(fu.uid, full);
          })
          .catch((e) => console.error("Gagal mengambil role user:", e));
      } else {
        setUser(null);
        invalidate();
        clearTimeout(idleRef.current);
      }
      setLoading(false);
    });

    const onAct = () => startIdle();
    window.addEventListener("mousemove", onAct);
    window.addEventListener("keypress", onAct);
    window.addEventListener("click", onAct);
    window.addEventListener("scroll", onAct, true);

    return () => {
      unsub();
      clearTimeout(idleRef.current);
      window.removeEventListener("mousemove", onAct);
      window.removeEventListener("keypress", onAct);
      window.removeEventListener("click", onAct);
      window.removeEventListener("scroll", onAct, true);
    };
  }, []);

  const logout = () => {
    clearTimeout(idleRef.current);
    return signOut(auth);
  };

  return (
    <AuthContext.Provider value={{ user, loading, logout }}>
      {children}
    </AuthContext.Provider>
  );
}