// Simpan ajakan pasang dari browser agar bisa dipicu dari menu Pengaturan.
let prompt = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); prompt = e; });

export const installed = () => window.matchMedia("(display-mode: standalone)").matches;

export const install = async () => {
  if (!prompt) return "Buka menu browser (⋮), lalu pilih \"Install aplikasi\" atau \"Tambahkan ke layar utama\". Di iPhone: Bagikan > Tambah ke Layar Utama.";
  prompt.prompt();
  const { outcome } = await prompt.userChoice;
  prompt = null;
  return outcome === "accepted" ? "Aplikasi sedang dipasang." : "Pemasangan dibatalkan.";
};
