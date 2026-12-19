Fase 2 (sisa)

1. Judul test: sekitar 840 judul it/describe masih Portugis, ditambah sekitar 130 komentar di file test.
2. Dokumen: docs/\*.md, README.md, CONTRIBUTING.pt-BR.md.
3. File skill: .claude/skills dan .agents/skills. Teks pembungkusnya saya terjemahkan. Contoh kalimat Portugis untuk klien Brasil tetap, supaya cara AI menulis ke klien tidak berubah.
4. Nama identifier internal: nama fungsi, variabel dan tipe seperti mensagensDaConversa dan ultimaLeitura, di sekitar 700 file. Ini yang paling berisiko, jadi saya kerjakan per batch kecil dan cek typecheck setiap kali. Nama field data yang tersimpan di disk tidak saya ubah di sini.

Fase 3 5. Rename route, tool MCP dan field API:

- Route: /atendimento dan /equipe.
- Tool MCP: ler_mensagens, responder, dan seterusnya.
- Field API dan field data tersimpan: origem, texto, legenda, dan nilai Você.
- Nama lama tetap jalan sebagai alias, dan data lama tetap terbaca.
- Referensi di CLAUDE.md, AGENTS.md dan skill ikut diperbarui.

Penutup 6. Verifikasi akhir: jalankan seluruh test dan bandingkan dengan baseline. Dua smoke test mcp-server.test.ts perlu dicek ulang karena startup server hampir kena batas waktu 20 detik. 7. PR: push branch feature/english-migration lalu buka PR ke dev.

Yang sudah selesai: semua teks yang terlihat pengguna (fase 1), serta komentar kode di scripts/, packages/mcp, web/mcp, proxy.ts dan file konfigurasi (fase 2a).

Saya lanjut dengan judul test dulu, lalu dokumen, kecuali kamu mau urutan lain.
