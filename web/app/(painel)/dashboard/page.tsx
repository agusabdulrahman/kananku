import { CabecalhoPagina, Card, CorpoPagina, Grade12, Segmentado, Icone } from "@/app/components/ui";
import { montarDashboardAtual } from "@/lib/dashboard-atual";
import { conversasDaRequisicao } from "@/lib/caixa-dados";
import { sinaisDoDia } from "@/lib/hoje";
import { buildInbox } from "@/lib/inbox";
import { PERIODOS, periodoDe, rodapesDosIndicadores } from "@/lib/painel";
import { painelAtual } from "@/lib/painel-atual";
import { readTriage } from "@/lib/triage";
import {
  Barrinhas,
  EscalaCalor,
  FaixasResposta,
  Indicador,
  MaisAtivos,
  MapaCalor,
  QuemRespondeuRosca,
  TempoGrande,
} from "./Blocos";
import { DashboardView } from "./DashboardView";
import { GraficoColunas, GraficoLinha } from "./Graficos";

export const dynamic = "force-dynamic";

const numero = new Intl.NumberFormat("en-US");
const umaCasa = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
/** Indicator bars: the last two weeks. */
const BARRINHAS = 14;

/** How support is going: volume, speed, who replies and what was delivered; and the contracts. */
export default async function PainelPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const periodo = periodoDe((await searchParams).periodo);
  const grupos = await conversasDaRequisicao();
  const [p, dados, inbox, triagem] = await Promise.all([
    painelAtual(periodo),
    montarDashboardAtual(),
    buildInbox({ grupos }),
    readTriage(),
  ]);
  const rodapes = rodapesDosIndicadores(p);
  const sinais = sinaisDoDia(dados.linhas, inbox, Date.now(), {
    sinaisIgnorados: triagem.sinaisIgnorados,
    muted: triagem.muted,
  });
  const fotos = Object.fromEntries(grupos.map((g) => [g.slug, g.avatarPath]));
  const dias = `${periodo} days`;

  return (
    <CorpoPagina>
      <CabecalhoPagina
        titulo="Dashboard"
        subtitulo="How support is going: volume, speed, who replies and what was delivered."
        acoes={
          <Segmentado
            rotulo="Period"
            valor={String(periodo)}
            opcoes={PERIODOS.map((n) => ({ valor: String(n), rotulo: `${n} days`, href: `/dashboard?periodo=${n}` }))}
          />
        }
      />
      <Grade12 className="max-[860px]:gap-3.5">
        <Card largura="p" altura="compacta" icone={<Icone nome="chat" />} titulo="Messages received" meta={dias}>
          <Indicador
            grande={numero.format(p.recebidas.total)}
            rodape={rodapes.recebidas}
            barras={<Barrinhas valores={p.recebidas.serie.slice(-BARRINHAS)} cor="var(--color-accent)" />}
          />
        </Card>
        <Card largura="p" altura="compacta" icone={<Icone nome="clock" />} titulo="First reply" meta="median">
          <Indicador
            grande={<TempoGrande ms={p.primeiraResposta.medianaMs} />}
            rodape={rodapes.resposta}
            barras={
              <Barrinhas valores={p.primeiraResposta.serieMediana.slice(-BARRINHAS).map((v) => v ?? 0)} cor="var(--color-ok)" />
            }
          />
        </Card>
        <Card largura="p" altura="compacta" icone={<Icone nome="package" />} titulo="Deliveries" meta={p.entregas.nomeMes}>
          <Indicador
            grande={numero.format(p.entregas.atual)}
            rodape={rodapes.entregas}
            barras={<Barrinhas valores={p.entregas.meses.map((m) => m.n)} cor="var(--color-accent)" />}
          />
        </Card>

        <Card
          largura="g"
          altura="padrao"
          icone={<Icone nome="activity" />}
          titulo="Message volume"
          meta="received per day"
          acoes={
            <span className="flex gap-3.5 text-[12px] text-fg-faint max-[860px]:hidden">
              <span className="inline-flex items-center gap-1.5">
                <i aria-hidden className="inline-block w-3.5 border-t-2 border-accent" />
                last {dias}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <i aria-hidden className="inline-block w-3.5 border-t-2 border-dashed border-fg-mute" />
                {dias} before
              </span>
            </span>
          }
        >
          <GraficoLinha atual={p.recebidas.serie} anterior={p.recebidas.serieAnterior} dias={p.dias} periodo={periodo} />
        </Card>
        <Card largura="p" altura="padrao" icone={<Icone nome="clock" />} titulo="First reply time" meta={dias}>
          <FaixasResposta faixas={p.faixas} total={p.primeiraResposta.total} />
        </Card>

        <Card largura="p" altura="padrao" icone={<Icone nome="users" />} titulo="Who replied" meta={dias}>
          <QuemRespondeuRosca quem={p.quem} />
        </Card>
        <Card largura="p" altura="padrao" icone={<Icone nome="flag" />} titulo="Most active clients" meta={`messages, ${dias}`}>
          <MaisAtivos itens={p.maisAtivos} />
        </Card>
        <Card
          largura="p"
          altura="padrao"
          icone={<Icone nome="package" />}
          titulo="Deliveries per month"
          meta={p.entregas.media !== null ? `average ${umaCasa.format(p.entregas.media)}` : "last 12 months"}
        >
          <GraficoColunas meses={p.entregas.meses} media={p.entregas.media} />
        </Card>

        <Card
          largura="inteiro"
          icone={<Icone nome="grid-heat" />}
          titulo="When clients write"
          meta={<span className="max-[860px]:hidden">messages per hour, last {dias}</span>}
          acoes={<EscalaCalor />}
        >
          <MapaCalor calor={p.calor} />
        </Card>

        <DashboardView dados={dados} sinais={sinais} fotos={fotos} />
      </Grade12>
    </CorpoPagina>
  );
}
