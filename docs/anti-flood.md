# Anti-flood

Todo envio que passa pela API de controle do coletor (MCP, painel, API v1, scripts)
é avaliado antes de sair. A regra é simples: **ninguém atende no ritmo de uma
máquina**. Quem conversa por WhatsApp responde algumas mensagens por vez, não
responde o histórico inteiro de um grupo e não domina a conversa.

O que o operador digita no próprio celular não passa pela API e nunca é bloqueado.

## Regras

| Regra                                               | Grupo | Conversa (DM) |
| --------------------------------------------------- | ----- | ------------- |
| Intervalo mínimo entre envios ao mesmo chat         | 20 s  | 5 s           |
| Envios por chat em 10 min                           | 4     | 8             |
| Envios por chat em 1 hora                           | 12    | 30            |
| Envios automáticos por hora, somando todos os chats | 40    | 40            |

Só para envio automático em grupo:

- **Citação antiga:** não cita (reply) mensagem com mais de 30 min ou com mais de 40
  mensagens depois dela. Assunto antigo que ainda importa vai numa mensagem geral.
- **Respostas individuais:** 6 envios citando alguém por grupo, por hora.
- **Proporção:** na última hora, a conta fala no máximo 10% das vezes no grupo (mínimo
  de 3). Conta falas, não balões: mensagens seguidas da mesma pessoa, com menos de 2 min
  entre elas, são uma fala só, porque é assim que gente escreve. Só vale quando pelo
  menos 3 pessoas (fora a conta) falaram no grupo na última hora: grupo de atendimento
  com um ou dois clientes é conversa a dois, e ali quem segura o excesso é o ritmo.

Uma resposta citando a última mensagem recebida pode passar pela cota de citações
e pela regra de proporção quando a mensagem tem até 5 min e chegou depois do último
envio aceito no chat. As regras de ritmo da tabela continuam valendo.

Uma resposta conta como um envio, independente de quantos balões tenha. Uma entrega
substituída ou cancelada antes do primeiro balão devolve a vaga.

Envio de **pessoa pelo painel** (sessão de login, com `ator: painel`) tem o dobro do
ritmo e não passa pelas regras de conversa nem pelo bloqueio.

## Recusa

Nada é enviado e a API responde **429** com o motivo e o que fazer no lugar:

```json
{
  "error": "anti-flood (ritmo_10min): 4 envios para este grupo em 10 min (limite 4). Uma pessoa não responde nesse ritmo: consolide o que falta numa mensagem só, com os nomes se precisar, ou tente de novo em 3 min. Nada foi enviado.",
  "anti_flood": { "regra": "ritmo_10min", "requer_revisao": false, "limite": 4, "atual": 4, "libera_em": "2026-12-01T17:41:00.000Z" }
}
```

O MCP devolve `anti_flood` no erro estruturado de texto e mídia. Na API v1, seu
equivalente fica em `error.details.anti_flood`. Quando `requer_revisao` é `false`,
o agente usa o motivo e o horário indicado para reorganizar a resposta ou aguardar.

## Bloqueio

Três tentativas de citar mensagens confirmadas como antigas no mesmo chat em 60 min
bloqueiam a automação. A recusa que cria o bloqueio já retorna `bloqueado`, e o operador
recebe um aviso no self-chat. Recusas de intervalo, ritmo, cota de citações e
proporção limitam o envio atual.

Com `requer_revisao: true`, o retorno inclui as chamadas `ler` e `liberar` já
preenchidas para o chat, além da orientação para decidir. A IA compara as mensagens
recentes com o que já foi enviado. Se ainda houver uma resposta legítima pendente,
ela pode liberar aquele chat e tentar uma vez, respeitando o modo de envio.
O texto do erro também inclui a flag e a chamada de liberação para clientes antigos
que exibem apenas `error`.

Se chegar uma nova mensagem recente, o coletor reavalia o próximo envio pelas regras
normais. Se o envio for permitido, libera o chat automaticamente. O coletor também
reavalia uma resposta que cita diretamente a última mensagem recente ainda pendente.
Também é possível liberar:

- a IA, pela tool `liberar_anti_flood` do MCP (`grupo` = slug ou `todos`; sem grupo, lista os
  bloqueados). A recusa `bloqueado` já diz isso: junte o que falta numa mensagem só, libere e envie uma vez;
- a API: `GET /api/anti-flood` lista, `POST /api/anti-flood {"alvo": "<slug>"}` libera;
- o operador, respondendo no self-chat:

```
libera <slug do chat>
libera todos
```

O bloqueio cai sozinho depois de 12 horas (`bloqueio.expira_h`; `0` deixa só o
comando de liberação disponível). Depois disso a automação volta a passar pelas regras normais.

## Arquivos (em `DATA_DIR`)

- `anti-flood.json` (opcional): ajusta os limites. Só o que estiver no arquivo muda;
  `{"ativo": false}` desliga tudo. Exemplo:

  ```json
  { "grupo": { "por10min": 6, "porHora": 20 }, "contaPorHora": 80 }
  ```

  Campos: `grupo` (`intervaloMin_s`, `por10min`, `porHora`, `citacoesPorHora`,
  `citacaoIdadeMax_min`, `citacaoDistanciaMax`, `proporcaoMax`, `proporcaoPiso`, `proporcaoMinPessoas`),
  `dm` (`intervaloMin_s`, `por10min`, `porHora`), `contaPorHora`,
  `painelMultiplicador`, `bloqueio` (`recusas`, `janela_min`, `expira_h`). Lido na partida do coletor.

- `.anti-flood-estado.json`: envios recentes, recusas e bloqueios (o ritmo sobrevive
  a um restart).
- `.anti-flood.jsonl`: uma linha por recusa (chat, regra, limite, trecho do texto),
  para auditoria.
