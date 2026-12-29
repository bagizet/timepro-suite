import { useEffect, useState } from "react";

export default function Clock({ format }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  return (
    <div className="clock">
      <b>{now.toLocaleTimeString("id-ID", { hour12: format === "12" })}</b>
      <small>{now.toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</small>
    </div>
  );
}
