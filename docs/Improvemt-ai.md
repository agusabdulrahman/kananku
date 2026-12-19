# Improvement AI (auto-send)

## TODO: isolasi info antar-grup dan penyaring info sensitif

Konteks: balasan otomatis (`web/lib/auto-resposta.ts`, prompt di `web/lib/copilot.ts`) membaca
memori per chat. Aturan yang diinginkan: info dari satu grup (financial, HR, IT, operator, dst.)
tidak boleh bocor ke grup lain, dan info penting/sensitif tidak boleh diberikan ke klien.

### Kondisi sekarang
- [x] Pesan dan `groupMemory` dibaca per `slug`, jadi sudah terisolasi per grup.
- [ ] `sharedMemory` (PROJECT MEMORY) dibaca dari folder `memorySources[slug]`. Kalau folder yang
      sama dihubungkan ke banyak grup, isinya bisa dipakai model di grup mana pun.
- [ ] Tidak ada aturan kerahasiaan di prompt `sugerir` maupun di kode. Review gaya dan postur
      tidak menilai kerahasiaan.

### Yang perlu dikerjakan
1. Aturan kerahasiaan di prompt `sugerir` (`copilot.ts`): jangan sebut data dari grup lain,
   jangan beri info internal (gaji, rekening, kontrak, harga internal, data HR/financial).
2. Pengaman di kode sebelum kirim (`replyAutomatically`): kalau balasan memuat topik/kata kunci
   sensitif, status `held` dengan alasan `sensitive_info`, dan operator dikabari di self-chat.
3. Daftar topik/kata kunci sensitif yang bisa dikonfigurasi (perlu diputuskan isinya).
4. Opsi memori bersama per chat: tampilkan peringatan di panel kalau satu sumber memori
   dihubungkan ke lebih dari satu grup.
5. Tes: balasan yang memuat kata sensitif ditahan, dan memori grup A tidak muncul di prompt grup B.

### Sementara (workaround)
- Jangan hubungkan sumber memori bersama ke grup klien. Pakai memori per grup.
- Hidupkan auto-send hanya di grup yang memorinya bersih dari data sensitif.


sekarang bautkan readme yang khush bahs untuk architenture
agent gimna cara kerja gimana self lerning, react
agentya, looping engineering dll, conneksi ke mpc dll atau
data dll