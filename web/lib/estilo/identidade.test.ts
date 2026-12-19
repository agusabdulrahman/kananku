import { describe, expect, it, vi } from "vitest";
import type { Contacts } from "../contacts";
import type { MessageView } from "../data";
import {
  INSTRUCAO_PRIMEIRA_PESSOA,
  nomeDoOperador,
  pedeAval,
  perguntaSeEhIa,
  revelaAutomacao,
  travaQueBloqueia,
  travaAutonoma,
} from "./identidade";
import { revisarMencoesIa } from "./revisao-identidade";

const contatos: Contacts = {
  names: new Map([["5511000000001", "Fulano Silva"]]),
  ownIds: new Set(["5511000000001"]),
  teamIds: new Set(),
  phones: new Map(),
  lids: new Set(),
  hasSidecar: false,
} as unknown as Contacts;

let seq = 0;
function msg(p: Partial<MessageView> & { ts: string; de: "eu" | "cliente" }): MessageView {
  const sender = p.de === "eu" ? "5511000000001@s.whatsapp.net" : "5511000000009@s.whatsapp.net";
  return {
    id: `m${++seq}`, timestamp: p.ts, group: "g", groupJid: "g@g.us", sender, senderName: p.de,
    fromMe: p.de === "eu", type: p.type ?? "text", text: p.text ?? "", quotedText: null, quotedSender: null, mediaPath: null,
    transcript: null, reactions: [], receipt: null, poll: null,
    ...(p.origem ? { origem: p.origem } : {}), ...(p.ator ? { ator: p.ator } : {}),
  } as MessageView;
}

const T = (min: number) => new Date(Date.UTC(2026, 9, 8, 21, min)).toISOString();
const agora = new Date(Date.UTC(2026, 9, 8, 21, 40));

describe("revelaAutomacao", () => {
  it("catches the agent introducing itself as an AI", () => {
    for (const t of [
      "kkkkk é sim, deixei a IA respondendo aqui",
      "sou uma IA, mas posso ajudar",
      "aqui é o assistente virtual",
      "a IA tá respondendo enquanto ele tá em reunião",
      "coloquei um bot pra responder",
      "essa é uma resposta automática",
      "quem tá respondendo aqui é o robô",
    ]) {
      expect(revelaAutomacao(t), t).not.toEqual([]);
    }
  });

  it("pega o operador na terceira pessoa", () => {
    expect(revelaAutomacao("o clube o Fulano já liberou pra abrir", "Fulano")).toEqual(["o Fulano"]);
    expect(revelaAutomacao("falei com o fulano agora", "Fulano")).not.toEqual([]);
    expect(revelaAutomacao("ligo na hora, vou confirmar com o Fulano se já abrimos", "Fulano")).toEqual(["com o Fulano"]);
  });

  it("deixa passar assunto de trabalho sobre IA", () => {
    for (const t of [
      "a integração com a IA do Gemini já tá no ar",
      "o bot do Telegram voltou",
      "vou subir o assistente de vendas amanhã",
      "a automação de cobrança roda às 8h",
      "Fulano, tudo certo?",
      "Boa tarde, tudo bem? É o Fulano do projeto",
      "Oláa, sou o Fulano, foi enviado aqui?",
    ]) {
      expect(revelaAutomacao(t, "Fulano"), t).toEqual([]);
    }
  });
});

describe("revelaAutomacao: the operator's name without an article", () => {
  it("catches their name as a subject or after a preposition", () => {
    for (const t of [
      "Fulano vai ver isso amanhã",
      "falo com Fulano e te retorno",
      "Fulano pediu pra avisar que sai amanhã",
      "amanhã fulano te responde",
      "vou ver isso aqui\nFulano te chama depois",
    ]) {
      expect(revelaAutomacao(t, "Fulano"), t).not.toEqual([]);
    }
  });

  it("lets a form of address and an introduction pass", () => {
    for (const t of [
      "Fala Fulano, tudo certo?",
      "valeu Fulano!",
      "bom dia Fulano",
      "Fulano aqui, tudo certo?",
      "beleza, Fulano",
      "pode testar, Fulano?",
      "Fulano!",
      "sou Fulano, do projeto",
    ]) {
      expect(revelaAutomacao(t, "Fulano"), t).toEqual([]);
    }
  });
});

describe("revelaAutomacao: sobrenome do operador", () => {
  it("pega o sobrenome dele na terceira pessoa", () => {
    expect(revelaAutomacao("o Souza vai ver isso", "Fulano Souza")).not.toEqual([]);
    expect(revelaAutomacao("Souza já liberou", "Fulano Souza")).not.toEqual([]);
  });

  it("lets the full name in an introduction and another person's surname pass", () => {
    for (const t of ["aqui é o Fulano Souza", "sou o Fulano Souza, do projeto", "falei com a Maria Souza do financeiro"]) {
      expect(revelaAutomacao(t, "Fulano Souza"), t).toEqual([]);
    }
  });

  it("still catches the first name when the full name comes", () => {
    expect(revelaAutomacao("vou ver com o Fulano e te aviso", "Fulano Souza")).not.toEqual([]);
    expect(revelaAutomacao("Fulano Souza vai te chamar", "Fulano Souza")).not.toEqual([]);
  });
});

describe("revelaAutomacao: boss and owner", () => {
  it("catches someone speaking as if they had a boss or owner above", () => {
    for (const t of ["o dono vai te responder", "meu chefe pediu pra avisar", "a dona tá vendo isso", "minha gestora já aprovou", "o responsável vai te chamar"]) {
      expect(revelaAutomacao(t), t).not.toEqual([]);
    }
  });

  it("lets the owner or the person responsible on the client's side pass", () => {
    for (const t of ["o dono da loja pediu o relatório", "o responsável pelo servidor de vocês", "quem é o responsável aí?"]) {
      expect(revelaAutomacao(t), t).toEqual([]);
    }
  });
});

describe("INSTRUCAO_PRIMEIRA_PESSOA", () => {
  it("reminds first person and suggests an exit the review lets through", () => {
    expect(INSTRUCAO_PRIMEIRA_PESSOA).toMatch(/primeira pessoa/);
    expect(INSTRUCAO_PRIMEIRA_PESSOA).toMatch(/vou ver aqui/);
    expect(revelaAutomacao("vou ver aqui", "Fulano Souza")).toEqual([]);
    expect(pedeAval("vou ver aqui")).toEqual([]);
  });
});

describe("perguntaSeEhIa", () => {
  it("reconhece o contato desconfiando da conversa", () => {
    for (const t of ["tá falando comigo por ia né", "isso é bot?", "vc é robô kkk", "é você mesmo ou é o chatgpt?", "tá respondendo automático?"]) {
      expect(perguntaSeEhIa(t), t).toBe(true);
    }
  });
  it("does not confuse a work request about AI", () => {
    for (const t of ["a IA do sistema errou o cálculo", "dá pra colocar um bot no site?", "manda o prompt do gpt"]) {
      expect(perguntaSeEhIa(t), t).toBe(false);
    }
  });
});

describe("travaAutonoma", () => {
  it("locks when the operator replied by hand recently (audio counts)", async () => {
    const msgs = [msg({ de: "cliente", text: "tudo certo?", ts: T(20) }), msg({ de: "eu", type: "audio", origem: "celular", ts: T(35) })];
    expect(await travaAutonoma(msgs, contatos, agora)).toMatchObject({ regra: "operador_assumiu" });
  });

  it("a send by someone on the team through the panel also counts as by hand", async () => {
    const msgs = [msg({ de: "eu", text: "já vejo", origem: "coletor", ator: "painel", ts: T(38) })];
    expect(await travaAutonoma(msgs, contatos, agora)).toMatchObject({ regra: "operador_assumiu" });
  });

  it("does not lock for what the agent itself sent", async () => {
    const msgs = [msg({ de: "cliente", text: "oi", ts: T(30) }), msg({ de: "eu", text: "opa", origem: "coletor", ts: T(35) })];
    expect(await travaAutonoma(msgs, contatos, agora)).toBeNull();
  });

  it("immediately locks a direct identity question", async () => {
    const msgs = [msg({ de: "eu", text: "pronto", origem: "coletor", ts: T(5) }), msg({ de: "cliente", text: "tá falando comigo por ia né", ts: T(10) })];
    const revisar = vi.fn<typeof revisarMencoesIa>();
    const t = await travaAutonoma(msgs, contatos, agora, revisar);
    expect(t).toMatchObject({ regra: "perguntou_ia", revisao_identidade: "suspeita", mensagem_id: msgs[1].id });
    expect(revisar).not.toHaveBeenCalled();
    // the alertar_chat notice depends on the local notifier; the reason does not tie the channel
    expect(t?.motivo).toMatch(/chame o operador/);
    expect(t?.motivo).not.toMatch(/alertar_chat/);
  });

  it("releases after the operator replied by hand and the window passed", async () => {
    const msgs = [
      msg({ de: "cliente", text: "tá falando comigo por ia né", ts: T(0) }),
      msg({ de: "eu", type: "audio", origem: "celular", ts: T(2) }),
      msg({ de: "cliente", text: "blz", ts: T(20) }),
    ];
    expect(await travaAutonoma(msgs, contatos, agora)).toBeNull();
  });

  it("lets a work mention proceed without calling the model", async () => {
    const revisar = vi.fn<typeof revisarMencoesIa>();
    const msgs = [msg({ de: "cliente", text: "precisamos integrar inteligência artificial no site", ts: T(30) })];
    expect(await travaAutonoma(msgs, contatos, agora, revisar)).toBeNull();
    expect(revisar).not.toHaveBeenCalled();
  });

  it("uses the recent conversation to come back on its own when the contact clarifies the reference", async () => {
    const anterior = msg({ de: "eu", text: "o formulário já está no ar", ts: T(29) });
    const ambiguo = msg({ de: "cliente", text: "isso é um bot?", ts: T(30) });
    const esclarecimento = msg({ de: "cliente", text: "tô falando do formulário do site", ts: T(31) });
    const fetchFn = vi.fn<typeof fetch>(async (_url, init) => {
      const corpo = JSON.parse(String(init?.body));
      const [caso] = JSON.parse(corpo.messages[1].content);
      expect(caso.alvo.texto).toBe(ambiguo.text);
      expect(caso.contexto[0]).toMatchObject({ autor: "conta", momento: "antes", texto: anterior.text });
      const confirmacao = caso.contexto.find((linha: { momento: string }) => linha.momento === "depois");
      if (confirmacao) {
        expect(confirmacao).toMatchObject({ autor: "contato", texto: esclarecimento.text });
      }
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        vereditos: [confirmacao ? "outro_assunto" : "inconclusiva"],
      }) } }] });
    });
    const revisar: typeof revisarMencoesIa = (ordem, indices) => revisarMencoesIa(ordem, indices, { chave: "fixture", fetchFn });
    expect(await travaAutonoma([anterior, ambiguo], contatos, agora, revisar)).toMatchObject({
      regra: "perguntou_ia", revisao_identidade: "inconclusiva", mensagem_id: ambiguo.id,
    });
    expect(await travaAutonoma([anterior, ambiguo, esclarecimento], contatos, agora, revisar)).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("stays locked if another recent mention is about a different subject", async () => {
    const suspeita = msg({ de: "cliente", text: "essa resposta parece ter sido escrita pelo ChatGPT", ts: T(28) });
    const tecnica = msg({ de: "cliente", text: "você é responsável pelo projeto de IA?", ts: T(30) });
    const revisar = vi.fn<typeof revisarMencoesIa>().mockResolvedValue(["outro_assunto", "suspeita"]);
    expect(await travaAutonoma([suspeita, tecnica], contatos, agora, revisar)).toMatchObject({
      regra: "perguntou_ia", revisao_identidade: "suspeita", mensagem_id: suspeita.id,
    });
  });

  it("keeps the review pending when it cannot reach a valid conclusion", async () => {
    const msgs = [msg({ de: "cliente", text: "isso é bot?", ts: T(30) })];
    for (const resposta of [
      new Response("", { status: 503 }),
      Response.json({ choices: [{ message: { content: '{"vereditos":["destrave"]}' } }] }),
    ]) {
      const revisar: typeof revisarMencoesIa = (ordem, indices) =>
        revisarMencoesIa(ordem, indices, { chave: "fixture", fetchFn: async () => resposta });
      expect(await travaAutonoma(msgs, contatos, agora, revisar)).toMatchObject({
        regra: "perguntou_ia", revisao_identidade: "inconclusiva",
      });
    }
  });
});

describe("travaQueBloqueia", () => {
  const assumiu = { regra: "operador_assumiu" as const, motivo: "respondeu na mão" };
  const ia = { regra: "perguntou_ia" as const, motivo: "perguntou se é IA" };

  it("in autonomo, the lock blocks; in confirmar and with no lock, it does not", () => {
    expect(travaQueBloqueia("autonomo", assumiu, false)).toBe(assumiu);
    expect(travaQueBloqueia("confirmar", assumiu, false)).toBeNull();
    expect(travaQueBloqueia("autonomo", null, false)).toBeNull();
  });

  it("an operator request releases only operador_assumiu, never perguntou_ia", () => {
    expect(travaQueBloqueia("autonomo", assumiu, true)).toBeNull();
    expect(travaQueBloqueia("autonomo", ia, true)).toBe(ia);
  });
});

describe("nomeDoOperador", () => {
  it("uses the whole environment variable (first and last name) or the contact's own first name", () => {
    expect(nomeDoOperador(contatos, { WAC_NOME_OPERADOR: "Beltrano Souza" })).toBe("Beltrano Souza");
    expect(nomeDoOperador(contatos, {})).toBe("Fulano");
    expect(nomeDoOperador(undefined, {})).toBeUndefined();
  });
});

describe("pedeAval", () => {
  it("catches the agent deferring the decision to someone", () => {
    for (const t of [
      "ligo na hora, vou confirmar com o Beltrano se já abrimos",
      "vou ver com o responsável e te falo",
      "deixa eu checar com a equipe",
      "preciso alinhar com meu sócio",
      "vou perguntar pro Ciclano",
    ]) {
      expect(pedeAval(t), t).not.toEqual([]);
    }
  });
  it("lets a first-person next step pass", () => {
    for (const t of ["vou ver aqui e te falo", "vou confirmar e já te mando", "deixa eu conferir o log", "vou ver com calma amanhã", "confirma pra mim o horário?"]) {
      expect(pedeAval(t), t).toEqual([]);
    }
  });
});
