import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { GroupConfig } from './groups';

describe('GroupConfig — stable slug per jid', () => {
  let path: string;

  beforeEach(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wac-groups-'));
    path = join(dir, 'groups.config.json');
  });

  it('the first sync persists the slug derived from the name at the time', async () => {
    const cfg = new GroupConfig(path);
    await cfg.load();
    await cfg.sync([{ id: '1@g.us', name: 'Acme App 🤝 Contoso' }]);

    const disk = JSON.parse(await readFile(path, 'utf8'));
    expect(disk).toEqual([
      { id: '1@g.us', name: 'Acme App 🤝 Contoso', watch: false, slug: 'acme-app-contoso' },
    ]);
  });

  it('rename updates the name but KEEPS the slug (identity, not nickname)', async () => {
    const cfg = new GroupConfig(path);
    await cfg.load();
    await cfg.sync([{ id: '1@g.us', name: 'Acme App 🤝 Contoso' }]);
    await cfg.sync([{ id: '1@g.us', name: 'Acme App 🤝 Contoso RENOMEADO' }]);

    const disk = JSON.parse(await readFile(path, 'utf8'));
    expect(disk[0].name).toBe('Acme App 🤝 Contoso RENOMEADO');
    expect(disk[0].slug).toBe('acme-app-contoso');
    expect(cfg.slugOf('1@g.us')).toBe('acme-app-contoso');
  });

  it('legacy config (no slug) gets the slug from the name in the file, not the new one', async () => {
    await writeFile(
      path,
      `${JSON.stringify([{ id: '1@g.us', name: 'Nome Antigo', watch: true }], null, 2)}\n`,
    );
    const cfg = new GroupConfig(path);
    await cfg.load();
    await cfg.sync([{ id: '1@g.us', name: 'Nome Novo' }]);

    const disk = JSON.parse(await readFile(path, 'utf8'));
    expect(disk[0]).toEqual({ id: '1@g.us', name: 'Nome Novo', watch: true, slug: 'nome-antigo' });
  });

  it('sync preserves watch and slugMap exposes jid→slug', async () => {
    const cfg = new GroupConfig(path);
    await cfg.load();
    await cfg.sync([
      { id: '1@g.us', name: 'Grupo Um' },
      { id: '2@g.us', name: 'Grupo Dois' },
    ]);
    // turns watch on by editing the file (as the panel does) and reloads
    const disk = JSON.parse(await readFile(path, 'utf8'));
    disk[disk.findIndex((e: { id: string }) => e.id === '1@g.us')].watch = true;
    await writeFile(path, JSON.stringify(disk));
    await cfg.load();
    await cfg.sync([{ id: '1@g.us', name: 'Grupo Um Renomeado' }]);

    expect(cfg.isWatched('1@g.us')).toBe(true);
    expect(Object.fromEntries(cfg.slugMap())).toEqual({
      '1@g.us': 'grupo-um',
      '2@g.us': 'grupo-dois',
    });
  });
});
