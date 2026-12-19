#!/usr/bin/env python3
"""
Extracts the operator's writing profile from the collected history.

The idea: instead of describing your own voice from memory (which always comes out idealized),
measure how you REALLY write, in the messages you already sent. The report that
comes out of here fills in this folder's SKILL.md.

Important cutoff — pass --antes with the date the automation started sending
for you. After that date the `fromMe` messages are the AI's, and including them makes the
profile learn its own echo.

Usage:
    python3 extrair-voz.py --data data --antes 2026-06-01
    python3 extrair-voz.py --data data --antes 2026-06-01 --chats dm-5511999 grupo-x
"""

import argparse
import collections
import datetime
import json
import pathlib
import re

EMOJI = re.compile("[\U0001F300-\U0001FAFF☀-➿]")
RISO = re.compile(r"k{2,}|(?:ha){2,}|rs+", re.I)
GIRIA = re.compile(
    r"\b(mano|cara|po|vlw|tmj|bora|top|massa|show|blz|beleza|opa|eita|vish|"
    r"pqp|mds|slk|foda|caraca|nossa|uai|oxe|pera)\b",
    re.I,
)
TRABALHO = re.compile(
    r"\b(projeto|cliente|deploy|prazo|orçamento|proposta|contrato|entrega|"
    r"sistema|plataforma|pagamento|reunião|fatura)\b",
    re.I,
)


def carregar(data_dir, antes, chats):
    """Returns {slug: [my messages with text]} within the cutoff."""
    por_chat = {}
    for msgs in sorted(pathlib.Path(data_dir).glob("*/messages.jsonl")):
        slug = msgs.parent.name
        if chats and slug not in chats:
            continue
        minhas = []
        for linha in msgs.open(errors="ignore"):
            try:
                m = json.loads(linha)
            except json.JSONDecodeError:
                continue  # truncated line
            ts = m.get("timestamp") or ""
            if not ts or (antes and ts >= antes) or not m.get("fromMe"):
                continue
            texto = (m.get("text") or "").strip()
            if texto:
                minhas.append({"ts": ts, "t": texto})
        if minhas:
            minhas.sort(key=lambda x: x["ts"])
            por_chat[slug] = minhas
    return por_chat


def proporcao(textos, teste):
    return sum(1 for t in textos if teste(t)) / len(textos) * 100


def registro(textos):
    """High score = informal (laughter, slang, short bubble). Low = work register."""
    n = len(textos)
    riso = sum(1 for t in textos if RISO.search(t)) / n
    giria = sum(1 for t in textos if GIRIA.search(t)) / n
    trab = sum(1 for t in textos if TRABALHO.search(t)) / n
    curta = sum(1 for t in textos if len(t) < 20) / n
    return round(riso * 3 + giria * 1.5 + curta * 1.5 - trab * 4, 2)


def triagem(por_chat, minimo):
    print(f"\n{'='*70}\nTRIAGE — separate the chats by register before extracting\n{'='*70}")
    print("High score = personal/informal. Low score = work.")
    print("Run again with --chats <slugs> to extract each group separately.\n")
    print(f"{'score':>6} {'msgs':>6} {'avg':>6}  chat")
    linhas = []
    for slug, msgs in por_chat.items():
        if len(msgs) < minimo:
            continue
        textos = [m["t"] for m in msgs]
        medio = sum(len(t) for t in textos) // len(textos)
        linhas.append((registro(textos), len(textos), medio, slug))
    for score, n, medio, slug in sorted(linhas, reverse=True):
        print(f"{score:>6} {n:>6} {medio:>6}  {slug}")
    print(f"\n{len(linhas)} chats with at least {minimo} messages from you.")


def rajadas(por_chat, gap=90):
    """Consecutive bubbles from the same sender count as one burst."""
    tamanhos = collections.Counter()
    for msgs in por_chat.values():
        corrente = 1
        for a, b in zip(msgs, msgs[1:]):
            ta = datetime.datetime.fromisoformat(a["ts"].replace("Z", "+00:00"))
            tb = datetime.datetime.fromisoformat(b["ts"].replace("Z", "+00:00"))
            if (tb - ta).total_seconds() < gap:
                corrente += 1
            else:
                tamanhos[corrente] += 1
                corrente = 1
        tamanhos[corrente] += 1
    return tamanhos


def perfil(por_chat):
    textos = [m["t"] for msgs in por_chat.values() for m in msgs]
    n = len(textos)
    if not n:
        print("No messages within the cutoff. Check --data and --antes.")
        return

    print(f"\n{'='*70}\nPROFILE — {n} messages from you, {len(por_chat)} chats\n{'='*70}")

    tam = sorted(len(t) for t in textos)
    print(f"\n## Bubble size")
    print(f"  median {tam[n//2]} · p25 {tam[n//4]} · p75 {tam[3*n//4]} · p95 {tam[int(.95*n)]}")

    r = rajadas(por_chat)
    total_r = sum(r.values())
    media_r = sum(k * v for k, v in r.items()) / total_r
    print(f"\n## Burst (consecutive bubbles, gap < 90s)")
    print(f"  average {media_r:.2f} bubbles · " + " · ".join(
        f"{k}: {v/total_r*100:.0f}%" for k, v in sorted(r.items())[:5]))

    print(f"\n## Punctuation and case (fill in the SKILL.md table with this)")
    for rotulo, teste in [
        ("no final punctuation", lambda t: t[-1] not in ".?!…"),
        ("final period", lambda t: t.endswith(".") and not t.endswith("...")),
        ("question mark", lambda t: t.endswith("?")),
        ("comma", lambda t: "," in t),
        ("initial capital", lambda t: t[:1].isupper()),
        ("all lowercase", lambda t: t == t.lower() and any(c.isalpha() for c in t)),
        ("emoji", lambda t: bool(EMOJI.search(t))),
        ("laughter", lambda t: bool(RISO.search(t))),
        ("multi-line", lambda t: "\n" in t),
    ]:
        print(f"  {rotulo:>22}: {proporcao(textos, teste):.0f}%")

    print(f"\n## Abbreviation — count both sides before choosing one")
    baixo = [t.lower() for t in textos]
    def conta(p):
        return sum(len(re.findall(rf"\b{p}\b", t)) for t in baixo)
    for a, b in [("vc", "você"), ("q", "que"), ("pra", "para"), ("pq", "porque"),
                 ("tb", "também"), ("n", "não"), ("to", "estou"), ("ta", "está")]:
        print(f"  {a}={conta(a):<5} {b}={conta(b)}")

    print(f"\n## Frequency cap — no marker should become a catchphrase")
    primeiras = collections.Counter()
    for t in textos:
        w = re.split(r"[\s,!?.]+", t.strip().lower())[0][:12]
        if w:
            primeiras[w] += 1
    total_p = sum(primeiras.values())
    topo, qtd = primeiras.most_common(1)[0]
    print(f"  {len(primeiras)} distinct openings · the most common ('{topo}') is only {qtd/total_p*100:.1f}%")
    print("  top 15: " + " · ".join(f"{k} {v/total_p*100:.1f}%" for k, v in primeiras.most_common(15)))

    print(f"\n## Opening: first contact vs continuation")
    prim, cont = [], []
    for msgs in por_chat.values():
        prim.append(msgs[0]["t"])
        cont.extend(m["t"] for m in msgs[1:])
    for rotulo, pool in [("1st contact", prim), ("continuation", cont)]:
        if not pool:
            continue
        marca = {p: proporcao(pool, lambda t, p=p: t.lower().startswith(p))
                 for p in ("opa", "olá", "ola", "oi", "bom dia", "boa tarde", "boa noite", "fala")}
        print(f"  {rotulo:>12} (n={len(pool)}): " +
              " · ".join(f"{k} {v:.0f}%" for k, v in marca.items() if v >= 1))

    print(f"\n## Emoji used (the palette is closed — outside it gives you away)")
    emo = collections.Counter(e for t in textos for e in EMOJI.findall(t))
    print("  " + (" ".join(f"{k}×{v}" for k, v in emo.most_common(12)) or "(none)"))

    print(f"\n## Laughter, exactly as you write it")
    riso = collections.Counter(r for t in textos for r in RISO.findall(t.lower()))
    print("  " + (" · ".join(f"'{k}' ×{v}" for k, v in riso.most_common(8)) or "(none)"))

    print(f"\n## Most used words")
    palavras = collections.Counter()
    for t in baixo:
        palavras.update(re.findall(r"[a-zà-ú0-9']+", t))
    print("  " + ", ".join(f"{k}({v})" for k, v in palavras.most_common(40)))

    print(f"\n## Messages you repeat most")
    repetidas = collections.Counter(t.lower() for t in textos if len(t) < 40)
    print("  " + ", ".join(f'"{k}"×{v}' for k, v in repetidas.most_common(15)))

    print("\nNow read 30–40 of your real bursts before writing SKILL.md —")
    print("statistics give the proportions, but the rhythm and the way of turning a sentence")
    print("only show up by reading. Copy REAL examples into the skill, do not invent sentences.\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", default="data", help="collector directory (default: data)")
    ap.add_argument("--antes", default=None, metavar="YYYY-MM-DD",
                    help="use only messages BEFORE this date — the date the "
                         "automation started sending for you")
    ap.add_argument("--chats", nargs="*", default=None,
                    help="restrict to these slugs (use after triage)")
    ap.add_argument("--min", type=int, default=25,
                    help="minimum number of your messages for a chat to enter triage")
    ap.add_argument("--triagem", action="store_true",
                    help="only lists the chats by register, without extracting the profile")
    args = ap.parse_args()

    por_chat = carregar(args.data, args.antes, set(args.chats) if args.chats else None)
    if not por_chat:
        print(f"Nothing found in {args.data}/*/messages.jsonl within the cutoff.")
        return
    if args.triagem or not args.chats:
        triagem(por_chat, args.min)
    if not args.triagem:
        perfil(por_chat)


if __name__ == "__main__":
    main()
