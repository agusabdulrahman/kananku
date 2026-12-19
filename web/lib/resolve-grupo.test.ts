import { describe, expect, it } from 'vitest';
import { type GroupRef, matchGrupo, slugDoChat } from './resolve-grupo';

// Mirrors real groups from groups.config.json (id+name, no slug).
const GROUPS: GroupRef[] = [
  { id: '120363000000000003@g.us', name: 'Teste' },
  { id: '120363000000000001@g.us', name: 'Acme Corp' },
  { id: '120363000000000002@g.us', name: 'Contoso' },
];

describe('matchGrupo', () => {
  it('casa por nome EXATO', () => {
    expect(matchGrupo('Teste', GROUPS)?.id).toBe('120363000000000003@g.us');
  });

  it('casa por jid', () => {
    expect(matchGrupo('120363000000000001@g.us', GROUPS)?.name).toBe('Acme Corp');
  });

  it('matches by plain SLUG (the bug that burned: lowercase "teste")', () => {
    // before, responder({grupo:"teste"}) failed silently because the name is "Teste"
    expect(matchGrupo('teste', GROUPS)?.id).toBe('120363000000000003@g.us');
  });

  it('matches by SLUG of a name with emoji/accent/multiple words (the time bomb)', () => {
    // real group whose name has the 🤝 emoji — slug becomes acme-corp
    expect(matchGrupo('acme-corp', GROUPS)?.id).toBe('120363000000000001@g.us');
    expect(matchGrupo('contoso', GROUPS)?.id).toBe('120363000000000002@g.us');
  });

  it('does NOT invent a destination for a nonexistent group', () => {
    expect(matchGrupo('naoexiste-xyz', GROUPS)).toBeNull();
  });

  it('matches by the PERSISTED slug when the group was renamed', () => {
    const renamed: GroupRef[] = [
      { id: '9@g.us', name: 'Acme Corp ATÉ 16/08', slug: 'acme-corp' },
    ];
    // slug antigo (persistido) continua resolvendo…
    expect(matchGrupo('acme-corp', renamed)?.id).toBe('9@g.us');
    // …and the NEW name's slug also resolves (whoever only saw the current name is not stuck)
    expect(matchGrupo('acme-corp-ate-16-08', renamed)?.id).toBe('9@g.us');
  });
});

describe('slugDoChat', () => {
  const renamed: GroupRef[] = [{ id: '9@g.us', name: 'Acme Corp ATÉ 16/08', slug: 'acme-corp' }];

  it('translates the new name of a renamed group to the stable slug and warns', () => {
    expect(slugDoChat('Acme Corp ATÉ 16/08', renamed)).toEqual({
      slug: 'acme-corp',
      nota_slug: 'reading "acme-corp" (stable slug of "Acme Corp ATÉ 16/08")',
    });
  });

  it('translates the jid to the stable slug', () => {
    expect(slugDoChat('9@g.us', renamed).slug).toBe('acme-corp');
  });

  it('does not add a note when the input is already the slug', () => {
    expect(slugDoChat('acme-corp', renamed)).toEqual({ slug: 'acme-corp' });
  });

  it('returns the input when the group does not exist (without inventing a destination)', () => {
    expect(slugDoChat('naoexiste-xyz', renamed)).toEqual({ slug: 'naoexiste-xyz' });
  });
});
