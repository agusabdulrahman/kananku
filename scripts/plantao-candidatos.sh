#!/bin/sh
# Candidatos de chat pro plantão: ranqueia os chats da nuvem por similaridade
# com os tokens dados (ex.: nome do projeto/pasta) e por atividade recente.
# Uso: plantao-candidatos.sh [token ...]     (sem token = mais ativos)
# Saída: até 4 linhas "slug | nome | ultima_msg", melhor primeiro.
# Requer WAC_CLOUD_URL/USER/PASS (ou WAC_PESSOAL_URL/USER/PASS com PLANTAO_CLOUD=pessoal).

set -u
for ARG do
  case "$ARG" in
    -h|--help)
      cat <<'EOF'
uso: plantao-candidatos.sh [token ...]
     plantao-candidatos.sh -h | --help

Ranqueia os chats da nuvem por similaridade com os tokens dados (ou por atividade
recente, se nenhum token for passado) e imprime até 4 candidatos.

Variáveis de ambiente:
  WAC_CLOUD_URL/USER/PASS    credenciais do coletor principal; sem WAC_CLOUD_URL no env,
                             carrega o 1º arquivo que existir: WAC_ENV_FILE, .env da raiz, ~/.wacrew/env
  WAC_ENV_FILE               arquivo de credenciais alternativo
  PLANTAO_CLOUD=pessoal      troca pro coletor pessoal (trio WAC_PESSOAL_URL/USER/PASS)
EOF
      exit 0
      ;;
  esac
done

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

if [ -z "${WAC_CLOUD_URL:-}" ]; then
  for ARQ in ${WAC_ENV_FILE:+"$WAC_ENV_FILE"} "$ROOT/.env" "${HOME:-}/.wacrew/env"; do
    if [ -f "$ARQ" ]; then
      set -a
      # shellcheck disable=SC1090
      . "$ARQ"
      set +a
      break
    fi
  done
fi

CLOUD="${PLANTAO_CLOUD:-principal}"
USER_VAR="WAC_CLOUD_USER"
PASS_VAR="WAC_CLOUD_PASS"
if [ "$CLOUD" = "pessoal" ]; then
  : "${WAC_PESSOAL_URL:?WAC_PESSOAL_URL not configured (personal collector trio in the root .env)}"
  WAC_CLOUD_URL="$WAC_PESSOAL_URL"
  WAC_CLOUD_USER="${WAC_PESSOAL_USER:?WAC_PESSOAL_USER not configured}"
  WAC_CLOUD_PASS="${WAC_PESSOAL_PASS:?WAC_PESSOAL_PASS not configured}"
  USER_VAR="WAC_PESSOAL_USER"
  PASS_VAR="WAC_PESSOAL_PASS"
fi

: "${WAC_CLOUD_URL:?WAC_CLOUD_URL not configured (set it in the root .env or in ~/.wacrew/env)}"
: "${WAC_CLOUD_USER:?WAC_CLOUD_USER not configured}"
: "${WAC_CLOUD_PASS:?WAC_CLOUD_PASS not configured}"

TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT

HTTP_CODE="$(curl -sS --fail -o "$TMP" -w '%{http_code}' -u "$WAC_CLOUD_USER:$WAC_CLOUD_PASS" "$WAC_CLOUD_URL/api/groups/summary" 2>/dev/null)"
CURL_RC=$?
if [ "$CURL_RC" -ne 0 ]; then
  case "$HTTP_CODE" in
    401|403)
      echo "painel respondeu $HTTP_CODE: verifique $USER_VAR/$PASS_VAR" >&2
      ;;
    000|"")
      echo "could not connect to the panel ($WAC_CLOUD_URL)" >&2
      ;;
    *)
      echo "painel respondeu HTTP $HTTP_CODE em $WAC_CLOUD_URL/api/groups/summary" >&2
      ;;
  esac
  exit 1
fi

python3 -c '
import json, sys, unicodedata
from difflib import SequenceMatcher

def norm(s):
    s = unicodedata.normalize("NFD", (s or "").lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    return "".join(c if c.isalnum() else " " for c in s).strip()

tokens = [norm(t) for t in sys.argv[1:] if norm(t)]
chats = json.load(sys.stdin)

def score(g):
    alvo = norm(str(g.get("name", ""))) + " " + norm(g.get("slug", ""))
    s = 0.0
    for t in tokens:
        if t and t in alvo:
            s += 100
        s += max(
            (SequenceMatcher(None, t, p).ratio() for p in alvo.split() or [""]),
            default=0,
        ) * 50
    if not g.get("slug", "").startswith("dm-"):
        s += 5  # leve preferência por grupo sobre DM
    return s

# similaridade manda; atividade recente desempata (e vira o critério sem tokens)
chats.sort(key=lambda g: (score(g) if tokens else 0, g.get("lastTimestamp") or ""), reverse=True)
for g in chats[:4]:
    print(g.get("slug"), "|", g.get("name"), "|", (g.get("lastTimestamp") or "?")[:16])
' "$@" < "$TMP"
