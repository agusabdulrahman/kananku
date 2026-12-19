# Anti-flood

Every send that goes through the collector's control API (MCP, panel, API v1,
scripts) is evaluated before it goes out. The rule is simple: **nobody answers at
the pace of a machine**. A person chatting on WhatsApp replies a few messages at
a time, does not answer a group's whole history and does not dominate the
conversation.

What the operator types on their own phone does not go through the API and is
never blocked.

## Rules

| Rule                                                  | Group | Conversation (DM) |
| ----------------------------------------------------- | ----- | ----------------- |
| Minimum interval between sends to the same chat       | 20 s  | 5 s               |
| Sends per chat in 10 min                              | 4     | 8                 |
| Sends per chat in 1 hour                              | 12    | 30                |
| Automatic sends per hour, summed across all chats     | 40    | 40                |

Only for automatic sends in a group:

- **Old quote:** it does not quote (reply to) a message that is more than 30 min
  old or has more than 40 messages after it. An old topic that still matters goes
  in a general message.
- **Individual replies:** 6 sends quoting someone per group, per hour.
- **Proportion:** in the last hour, the account speaks at most 10% of the time in
  the group (minimum of 3). It counts turns, not bubbles: consecutive messages
  from the same person, less than 2 min apart, are a single turn, because that is
  how people write. It only applies when at least 3 people (besides the account)
  spoke in the group in the last hour: a support group with one or two clients is
  a two-way conversation, and there the pacing is what holds back excess.

A reply quoting the last received message may pass the quote quota and the
proportion rule when the message is at most 5 min old and arrived after the last
send accepted in the chat. The pacing rules in the table still apply.

A reply counts as one send, regardless of how many bubbles it has. A delivery
that is replaced or cancelled before the first bubble gives the slot back.

A send by a **person through the panel** (login session, with `ator: painel`)
gets double the pace and does not go through the conversation rules or the block.

## Refusal

Nothing is sent and the API answers **429** with the reason and what to do
instead:

```json
{
  "error": "anti-flood (ritmo_10min): 4 sends to this group in 10 min (limit 4). A person does not reply at this pace: consolidate what is missing into a single message, with names if needed, or try again in 3 min. Nothing was sent.",
  "anti_flood": { "regra": "ritmo_10min", "requer_revisao": false, "limite": 4, "atual": 4, "libera_em": "2026-12-01T17:41:00.000Z" }
}
```

The MCP returns `anti_flood` in the structured error for text and media. In API
v1, its equivalent is in `error.details.anti_flood`. When `requer_revisao` is
`false`, the agent uses the reason and the indicated time to reorganize the reply
or wait.

## Block

Three attempts to quote messages confirmed as old in the same chat within 60 min
block automation. The refusal that creates the block already returns `bloqueado`,
and the operator gets a notice in the self-chat. Refusals for interval, pacing,
quote quota and proportion only limit the current send.

With `requer_revisao: true`, the return includes the `ler` and `liberar` calls
already filled in for the chat, plus guidance for deciding. The AI compares the
recent messages with what was already sent. If a legitimate reply is still
pending, it may release that chat and try once, respecting the send mode. The
error text also includes the flag and the release call for older clients that
display only `error`.

If a new recent message arrives, the collector re-evaluates the next send under
the normal rules. If the send is allowed, it releases the chat automatically. The
collector also re-evaluates a reply that directly quotes the last pending recent
message. It can also be released by:

- the AI, through the MCP tool `liberar_anti_flood` (`grupo` = slug or `todos`;
  without a group, it lists the blocked ones). The `bloqueado` refusal already
  says so: combine what is missing into a single message, release and send once;
- the API: `GET /api/anti-flood` lists, `POST /api/anti-flood {"alvo": "<slug>"}` releases;
- the operator, replying in the self-chat:

```
libera <chat slug>
libera todos
```

The block expires on its own after 12 hours (`bloqueio.expira_h`; `0` leaves only
the release command available). After that, automation goes through the normal
rules again.

## Files (in `DATA_DIR`)

- `anti-flood.json` (optional): adjusts the limits. Only what is in the file
  changes; `{"ativo": false}` turns everything off. Example:

  ```json
  { "grupo": { "por10min": 6, "porHora": 20 }, "contaPorHora": 80 }
  ```

  Fields: `grupo` (`intervaloMin_s`, `por10min`, `porHora`, `citacoesPorHora`,
  `citacaoIdadeMax_min`, `citacaoDistanciaMax`, `proporcaoMax`, `proporcaoPiso`, `proporcaoMinPessoas`),
  `dm` (`intervaloMin_s`, `por10min`, `porHora`), `contaPorHora`,
  `painelMultiplicador`, `bloqueio` (`recusas`, `janela_min`, `expira_h`). Read when the collector starts.

- `.anti-flood-estado.json`: recent sends, refusals and blocks (the pacing
  survives a restart).
- `.anti-flood.jsonl`: one line per refusal (chat, rule, limit, text excerpt),
  for auditing.
