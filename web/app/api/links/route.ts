import { NextResponse } from "next/server";
import { listGroups } from "@/lib/data";
import {
  githubValido,
  type LinkEntry,
  type LinkTipo,
  mesclarLink,
  readLinks,
  removeLink,
  writeClientFiles,
  writeLink,
} from "@/lib/links";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Indexed links + all the collected chats (groups AND DMs) for the screen dropdown.
 * Uses listGroups() — readGroupsWithTags() would only bring groups, and a link may be
 * for a DM (e.g.: the client contact).
 */
export async function GET() {
  const [links, chats] = await Promise.all([readLinks(), listGroups()]);
  const opcoes = chats.map((c) => ({
    slug: c.slug,
    name: c.name,
    messageCount: c.messageCount,
    tipo: c.slug.startsWith("dm-") ? ("dm" as const) : ("grupo" as const),
  }));
  return NextResponse.json({ links, chats: opcoes });
}

interface PostBody {
  slug?: string;
  repoPath?: string;
  cliente?: string;
  tipo?: string;
  notas?: string;
  /**
   * Indexes the link without touching the client repo. Needed when the panel runs
   * on another machine (cloud): the operator repo does not exist on the server
   * filesystem, and requiring it to exist even prevented writing the index, which is local
   * to the panel. Whoever sends this has already written `.claude/whatsapp.json` and the CLAUDE.md
   * block on their side.
   */
  indexOnly?: boolean;
  github?: string;
}

const TIPOS: LinkTipo[] = ["grupo", "dm", "projeto"];

export async function POST(req: Request) {
  let body: PostBody;
  try {
    body = (await req.json()) as PostBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const slug = body.slug?.trim();
  const repoPath = body.repoPath?.trim();
  if (!slug) return NextResponse.json({ error: "slug ausente" }, { status: 400 });
  if (!repoPath) return NextResponse.json({ error: "repoPath ausente" }, { status: 400 });

  const novo: LinkEntry = {
    repoPath,
    cliente: body.cliente?.trim() ?? "",
    tipo: TIPOS.includes(body.tipo as LinkTipo) ? (body.tipo as LinkTipo) : "projeto",
    notas: body.notas?.trim() ?? "",
  };

  const githubInformado = body.github !== undefined;
  const github = body.github?.trim();
  if (githubInformado && github) {
    if (!githubValido(github)) {
      return NextResponse.json({ error: "github deve ser owner/repo" }, { status: 400 });
    }
    novo.github = github;
  }

  // Partial body: a POST that only changes the notes, for example, must not erase
  // the already-indexed github/brainDir — mesclarLink preserves what did not come.
  const existente = (await readLinks())[slug];
  const entry = mesclarLink(existente, novo, githubInformado);

  try {
    // Without indexOnly, writes the repo side first: if the repoPath is
    // invalid, fails BEFORE dirtying the central index.
    if (body.indexOnly !== true) await writeClientFiles(slug, entry);
    await writeLink(slug, entry);
  } catch (e) {
    const message = e instanceof Error ? e.message : "failed to save the link";
    // The common case of this failure is the panel being on another machine than the repo.
    // Saying only "does not exist" makes the client conclude the panel is out and
    // give up on the index; the way out is indexOnly, so it goes along with the error.
    const dica = message.includes("does not exist")
      ? " — if the panel runs on another machine, write the repo files on your side and retry with \"indexOnly\": true"
      : "";
    return NextResponse.json({ error: `${message}${dica}` }, { status: 400 });
  }

  return NextResponse.json({ links: await readLinks(), indexOnly: body.indexOnly === true });
}

export async function DELETE(req: Request) {
  const slug = new URL(req.url).searchParams.get("slug")?.trim();
  if (!slug) return NextResponse.json({ error: "slug ausente" }, { status: 400 });
  await removeLink(slug);
  return NextResponse.json({ links: await readLinks() });
}
