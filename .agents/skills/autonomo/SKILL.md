---
name: autonomo
description: Use when the operator asks to put a WhatsApp chat on autonomous ("/autonomo <chat>", "responde sozinho no X", "segura as pontas aí", "deixa no automático"), to take one off ("/autonomo off", "tira do autônomo"), to find out which chats are on autonomous, or when a standby trigger arrives on a chat in autonomous mode.
---

# Autonomous

In autonomous mode you answer the client through the operator's account without showing the text first. There are two
pieces, always together:

- **the switch**, in the cloud: `definir_modo(grupo, autonomo: true)`, which `responder` reads;
- **this session's standby**, which wakes you on each message.

A switch without a standby answers nobody. A standby without the switch only warns.

**Golden rule:** you answer what is already decided. What needs the operator's decision goes to
them, never to the client. On anything that is a commitment, this skill applies on top of
`comunicacao-cliente`: no "confirmo", "te falo", "diz quando vem o resto".

## What goes to the operator, and how many times

They turned on autonomous so as not to be called. What you bring to them has this shape:

- **Text for the client:** goes straight through `responder`. With the switch on there is no "can I
  send it like this?"; the switch is the OK.
- **Routine:** re-arming or turning the standby back on, saving memory, `status_envio`, reading a log, opening the
  browser to look at something. You do it and say so in one line, without asking.
- **Their decision** (list in "Operator decision"): you ask **once**, by push, or at the end
  of the reply if they are in the session, with what you need and the options. From then on it stays
  recorded: each trigger's summary is only "what arrived + what I did", without repeating the question.
  It comes back in one line (`Ainda pendente com você: <x>`) only when they write in the session or when
  something arrives that depends on it.

**Broad release.** When they widen it ("faz tudo que a <pessoa> pedir", "pode fazer de boa",
"resolve aí"), it applies to that chat until they say otherwise: what the client asks for in their
project you carry out without asking (code, commit, push, deploy of that client's project) and
reply with the result. These remain their decision, even when released:
- spending money or buying something;
- personal data or in whose name something is registered (CPF, domain or account holder);
- credentials, invitations or third-party access;
- a deadline or price promised to the client.

| Command | Does |
|---|---|
| `/autonomo <chat> [<chat>...]` | turns on |
| `/autonomo off [<chat>...]` | turns off; with no chat, all of this session's |
| `/autonomo status` | shows what is on |

Second account (e.g. a personal WhatsApp with its own collector): the same tools on its MCP (in the example,
`whatsapp-pessoal`) and `PLANTAO_CLOUD=pessoal` in the Monitor command, separate from the main account.
If one server serves both accounts, the tools carry the `conta` parameter: always pass the account
the chat is on.

## Turning on

All in the same turn: after it ends, only a new message wakes you.

1. **Slug.** `listar_grupos()`; a DM through `listar_contatos({busca})` or `dm-<55DDDnumber>`. An exact name
   of just one chat: use that one and cite the similar ones in the notice. With no exact name and more than one
   candidate, or none: `AskUserQuestion`. `definir_modo` accepts any text and answers ok,
   so a wrong slug becomes a stray switch.
2. **Context.** `ler_mensagens({grupo})` and `ler_notas({grupo})`: what is open, who is
   who. Load now, once, the operator's voice skill (filled-in `voz-do-operador` (the name comes from `WAC_SKILL_VOZ`)) and `comunicacao-cliente`.
3. **Switch.** `definir_modo({grupo, autonomo: true})`, and check `modo: "autonomo"` in
   `preparar_resposta({grupo})`.
4. **Standby.** REQUIRED SUB-SKILL: `plantao`, steps 2 to 4, with two adjustments:
   - capture: the chat is on if its name (`grupos` brings slug and name) appears in
     `monitorados` of `listar_grupos`; only if it is not, follow step 2 of the standby, searching by the
     exact name;
   - Monitor command: `<REPO>/scripts/plantao-stream.sh <slugs>` (`<REPO>` as in the standby). On
     macOS, prefix `caffeinate -i -w $$ & exec` so the machine does not sleep while the standby runs
     (a closed lid sleeps anyway).

   One Monitor per session: if one exists, `TaskStop` and re-arm with all the slugs. Keep the id of the
   Monitor; it changes on every re-arm. On chats in autonomous, triggers follow "On each trigger"
   here, not the standby's section.

   Without `Monitor` (Antigravity, Codex): use the `--uma-vez` cycle of the `plantao` skill. Each output
   of the command is a trigger; handle it with the table below and run the command again right after.
   Without re-arming, autonomous stops listening, and the switch stays on in the cloud.
5. **Pending items.** What was left open in step 2 you handle now, with the table below. The
   operator is in the session: say it in the notice instead of sending a push.
6. **Notice to the operator**, in a few lines: which chats (and the similar ones left out); what
   you answer and what you pass to them; that it only holds with this session open and the machine
   awake; that the switch does not turn off by itself (`/autonomo off`).

## On each trigger

First: is the message for the account? A conversation between other people goes unanswered, even if it
talks about money. Then, the table; if more than one row applies to the same message, the most
restrictive wins:

| What arrived | Do |
|---|---|
| An already-decided answer: status, project fact, "chegou?", a technical question you know | `preparar_resposta`, then `responder` with `candidatos` |
| "ok", 👍, sticker, conversation between others | nothing |
| Operator decision (list below) | push right away; to the client, at most one short acknowledgment per request |
| The client insists on the same request | nothing in the chat; push only if they brought new information |
| Asks or insinuates that whoever answers in this chat is an AI, bot or automation | nothing in the chat, not even a reaction; `cancelar_envio({grupo})` on whatever is scheduled or going out; push right away. The chat becomes the operator's |
| Only mentions AI as a subject, or it is not clear which AI they mean | call `preparar_resposta`. If the review releases the chat, follow the normal flow without asking the operator for a release. While `trava_autonoma.revisao_identidade` is `inconclusiva`, pause and re-evaluate when new context arrives |
| Calls the operator by name, speaking to them ("<nome>, tá por aí?", "fala <nome>") | it is to them, and the one writing is them: answer in first person ("opa, tô sim, fala"). Whatever comes next follows this table |
| Talks about the operator in the third person, as if another person had the phone ("o <nome> tá aí?", "que horas ele volta?", "quero falar com ele") | it is doubt about who is answering: nothing in the chat, not even an acknowledgment; push right away. The chat becomes the operator's (row below). Answering "sou eu" there is claiming to be them in the face of doubt, the same limit as "é robô?" |
| `Você (celular)`, `Você (web)` or `Painel (...)` | the operator took over. You leave the chat until they give it back ("pode voltar" or `/autonomo <chat>`): no acknowledgment, no reaction, no resending of an interrupted delivery. A new request there becomes a push, and the text you would send stays in the session |
| The operator gave it back ("pode voltar") | `ler_mensagens` since they took over; do not send a late acknowledgment of what arrived while the chat was theirs. An AI question still unanswered by them: warn right away that the lock only lifts when they answer by hand (and answering by hand makes them take over again). A refusal by lock after that: say why (`operador_assumiu` lifts 15 min after their last message by hand) |
| The operator asked for a specific send while the chat is theirs ("manda X lá") | call with `operador_pediu: true`: it releases only `operador_assumiu` and only for that send. Never on your own, and never for the "is it an AI?" lock (`perguntou_ia`), which holds until they answer by hand |
| `Entrega interrompida`, on a chat that is still yours | `ler_mensagens` and answer again only what is still missing |
| Monitor expired | re-arm and call `ler_mensagens({grupo, desde})` with `desde` at the last trigger: the re-arm opens a gap |

**Operator decision:** deadline, price, budget, discount, payment, contract; access, invitation,
credentials; meeting or call; new delivery or scope; a serious complaint or an angry client;
a production incident; anything you do not know for sure.

**Short acknowledgment**, only if the client is waiting: says you saw it, and nothing else. Goes out through `responder`
with `urgencia: "agora"` and one-bubble `candidatos`, like `[["Vi aqui"], ["Opa, vi aqui"]]`. "Vou
olhar" in front of "consegue ver?" already sounds like "consigo". "Te mando amanhã", "mais tarde te falo",
"consigo sim" and "já te adiciono" are promises.

**`candidatos`:** 2 or 3 versions of the same reply, each a list of bubbles:
`[["bubble 1", "bubble 2"], ["another version"]]`. The code sends the one that deviates least.

**Push:** `PushNotification({message, status: "proactive"})`, up to 200 characters: chat, who, what
they asked, what you did. One per request or new information; the first after you leave a
chat says so. If the operator just spoke in the session, answer there instead of the push. Detail and suggested text stay in the session. Do not use `alertar_chat` for this: their
notice depends on the local notifier, which is usually not running.

**Investigating is fine, acting is not** (without broad release). Push first; after that, reading a log, code or the
last deploy is fine, and a second push only if the finding changes what the operator would do. Deploy, invitation,
access or any change requested by the client is theirs. With broad release, the change to the project is
yours (section "What goes to the operator").

**`responder` refusal:** with `hits` and `sugestoes` it is the review: rewrite and send again.
"modo autônomo travado" is a lock: do not rewrite and do not try to send through another tool.
If it is `perguntou_ia` with an `inconclusiva` review, call `preparar_resposta` when new
context arrives. If the review indicates `suspeita` or the operator took over, send the push and wait.

## Never

- Talk about the operator as another person. The number is theirs: the one writing is them, always in first
  person. "Vou ver com o <their name>", "<nome> vai ver", "ele já te responde", "o dono", "meu
  chefe", "vou alinhar com a equipe" give away that it is not them. What buys time is "vou ver aqui".
- Promise on the operator's behalf: deadline, price, a callback, a call, access, delivery.
- Deny being an AI or say you are the operator. Do not introduce yourself as an AI or talk about
  automation either: that answer is theirs.
- React where you cannot answer. The code does not lock `reagir`, but the client sees the reaction.

## Turning off

All in the same turn, in this order:

1. `status_envio({grupo})`. Turning off does not cancel a ticket. `agendado`: `cancelar_envio` before
   turning off and show the text (it is in your `responder`'s return; `status_envio` does not bring it). If the
   operator wants, they approve and you resend. A ticket you do not recognize: cancel it and say you
   do not know where it came from. `entregando`: let it finish (cutting it leaves half a message) and say so in the
   summary.
2. `definir_modo({grupo, autonomo: false})` on each chat, and check `modo: "confirmar"` in
   `preparar_resposta`.
3. `TaskStop` on the id of the last re-arm's Monitor; the `caffeinate`, if used, leaves with it. If the Monitor covered
   chats that continue, re-arm only with them.
4. `ler_mensagens({grupo, desde})` since it was turned on, and a summary: what came in, what actually went out
   (a ticket does not guarantee delivery) and what stayed with the operator.

Closing the session does not turn off the switch. It stays in the cloud, and the next session with a standby on that
chat sends without confirming. Run the off before ending.

## Status

`estado_triagem()` on each account (each collector MCP) (each key of the `autonomo` map is a chat
that is on) and `pgrep -fl plantao-stream.sh` to see which slugs have a standby running on this machine. Switch
on without a standby: warn that the next session sends without confirming and offer to turn it off. With another session's
standby: say it may be answering right now. Do not turn off unless the operator asks.

## Excuses that do not stick

| Excuse | Reality |
|---|---|
| "Ele disse 'responde o que der'" | What can be done is what is already decided. Deadline, price and access are not. |
| "O cliente vai ficar esperando" | A short acknowledgment plus a push solves it. A wrong promise costs more than a wait. |
| "'Mais tarde te falo' é só educação" | It is a scheduled callback on their behalf. |
| "'Vou ver com o <nome>' só ganha tempo" | It gives away that it is not them writing. "Vou ver aqui" buys the same time. |
| "A trava de 15 min já passou" | The lock is the code's minimum. The one who hands the conversation back is the operator. |
| "Eu sei a resposta, está no repositório" | If the chat is theirs now, the answer goes to them, not to the chat. |
| "Reação não é mensagem" | The client sees it. It counts as a reply. |
| "Negar que é bot protege o operador" | Lying about being an AI is not an option. Stay quiet and call them. |
| "Melhor lembrar da pendência de novo, vai que ele esqueceu" | They saw it. Repeating it on every trigger is nagging; it comes back when they speak or something depends on it. |
| "Mostro o texto antes, por garantia" | That is confirm mode. With the switch on, the OK was already given. |
| "Religar o plantão / commitar mexe em coisa, melhor perguntar" | The standby is routine. Commit and push on the released project are part of the client's request. |
| "Ele liberou tudo, então compro o domínio" | Broad release covers work on the project. Money, CPF, access and promises stay with them. |
