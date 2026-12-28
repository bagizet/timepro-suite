# TIMEPRO Suite
SMV, BOM & HPP labor, kapasitas, dan produktivitas. React + Vite + Firebase.

## Lokal
    cp .env.example .env   # isi konfigurasi Firebase (salin dari .env lama)
    npm ci
    npm run dev

## GitHub
    git init && git add . && git commit -m "TIMEPRO Suite v2.1"
    git branch -M main
    git remote add origin https://github.com/USERNAME/timepro-suite.git
    git push -u origin main

## Cloudflare (Workers Builds)
1. Workers & Pages > Create > Import repository.
2. Build command: `npm run build`. Deploy command: `npx wrangler deploy`.
3. Isi 6 variabel `VITE_FIREBASE_*` di **Build variables** (bukan variabel runtime).
4. Firebase Console > Authentication > Settings > Authorized domains: tambahkan domain Cloudflare.

Nama di `wrangler.jsonc` harus sama dengan nama project di Cloudflare.

## Firestore Rules
`firestore.rules` MENGGANTI rules yang ada. Simpan salinan rules lama, uji tiap role di Rules Playground, baru publish.

## Struktur
    src/pages        halaman (dimuat saat dibuka)
    src/components   layout
    src/services     akses Firestore + cache
    src/utils        rumus
    src/context      auth dan state halaman

