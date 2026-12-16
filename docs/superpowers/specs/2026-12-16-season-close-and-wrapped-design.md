# Encerramento de Temporada + Retrospectiva (Wrapped) — Design

**Data:** 2026-12-16
**Status:** aprovado em 2026-12-16 — entrega em 2 partes (ver "Ordem de entrega")

## Intenção

A temporada 2026 do Brasileirão acabou (rodada 38 finalizada em 2026-12-03). Hoje não existe o conceito de "temporada encerrada": só a flag `seasons.is_active`, e enquanto ela está ligada o `OpenRoundJob` continua batendo na football-data a cada 30min. O usuário quer:

1. **Encerrar a temporada** com uma mensagem no grupo anunciando o campeão (com ênfase) e o pódio, fechando o ciclo.
2. **Uma retrospectiva individual estilo Spotify Wrapped**, enviada no privado de cada participante, em tom de zoeira mas entregando estatísticas reais, escrita por uma IA (Google Gemini, plano gratuito) a partir dos dados do banco.

## Goals

- Um comando admin encerra a temporada: posta o campeão + pódio + classificação final no grupo, desliga a temporada e nunca reposta.
- Um comando admin dispara a retrospectiva: para cada participante, calcula estatísticas do banco, pede ao Gemini que escreva o texto e envia direto no privado.
- Toda estatística citada na retrospectiva vem do banco. A IA só escreve.
- A retrospectiva deixa claro que os dados começam na rodada 14 (antes disso o bolão era tocado manualmente pelo Gualter — vira piada leve sobre ele esquecer de abrir as rodadas).

## Non-goals

- Não haverá prévia/aprovação armazenada: o texto gerado **não** é salvo no banco; vai direto pro participante. (Decisão do usuário.)
- Sem contexto pessoal dos participantes (time de coração, apelidos, piadas internas). A única piada "de contexto" é a do Gualter. (Decisão do usuário.)
- Sem imagens/cards — só texto no WhatsApp.
- Sem abertura de temporada nova (2027) nesse trabalho.
- Sem detecção automática de fim de temporada: os disparos são manuais.

## Anti-goals (falha mesmo que "funcione")

- A retrospectiva citar um número, percentual ou comparação que não está nos dados.
- Piada preconceituosa (origem, região, raça, religião, gênero, orientação, classe, deficiência, etc.). Humor ácido é bem-vindo; preconceito não.
- Postar o encerramento duas vezes no grupo, ou mandar a retrospectiva duas vezes pra mesma pessoa.
- Anunciar o campeão errado (desempate é por placares exatos — confirmado pelo usuário).

## Dados de produção relevantes (consultados em 2026-12-16)

- 1 temporada (`Brasileirão Série A 2026`, `is_active=true`), 25 rounds `finished` (14 a 38).
- Palpites persistidos a partir da **rodada 14**; 154 palpites em 23 rodadas. As rodadas 22 e 23 existem mas não têm nenhum palpite: o bot estava fora do ar e o usuário **confirmou que ninguém palpitou nelas** (nem no grupo) — não há pontos faltando, o ranking está correto.
- Rodadas 1–13 só existem como `scores.baseline_points` / `baseline_exact_scores_count`.
- 7 participantes, todos com `whatsapp_number` e `whatsapp_lid`.
- Ranking final: Davi 24 pts (4 exatos) · Helvécio 24 (3) · Gualter 23 (2) · Lennon 18 (2) · Marcelo 18 (2) · Froydeh 18 (1) · Bruno 13 (1). Campeão decidido no desempate.
- `guesses.updated_at` é tocado pelo finalize → **não** serve pra estatística de "mudou de palpite". `guesses.created_at` é preservado pelo upsert (`existing.merge`) → serve pra "antecedência do palpite".

## Abordagens consideradas (texto da retrospectiva)

| | Abordagem | Trade-off |
|---|---|---|
| A | Templates fixos + piadas escolhidas por regra | Previsível, testável, sem dependência; piadas repetitivas |
| **B** | **Código calcula stats; uma IA escreve o texto** | Mais engraçado e variado; dependência externa, texto não-determinístico, risco de inventar número |
| C | Cards em imagem (story) | Mais "Spotify"; de longe o mais caro (lib de imagem, envio de mídia no Baileys, Docker) |

**Escolhida: B** (decisão do usuário). Os riscos de B são mitigados por: stats calculadas 100% no código, prompt com regras explícitas, structured output e uma validação automática de números (ver "Guarda de números").

---

## Parte 1 — Encerramento da temporada

### Schema

Migration `0014_add_closed_at_to_seasons.ts`: `seasons.closed_at timestamptz NULL`. Temporada encerrada ⇔ `closed_at IS NOT NULL`.

### Fluxo — `POST /seasons/:id/close` (admin)

`SeasonCloserService.close(seasonId)`:

1. `notifier.isReady()` falso → **503** (padrão dos jobs: offline não muda estado).
2. `db.transaction`: carrega a season com `forUpdate`.
   - não existe → 404
   - `closed_at` preenchido → **409** "temporada já encerrada"
   - existe round da season com status ≠ `finished` → **409** listando quais (decisão da implementação: o round só vira `finished` pelo finalizer, depois do match; a checagem separada do match foi descartada)
3. Monta o ranking com `scoreRepository.listBySeasonWithUser` + `sortRanking` (pontos desc, placares exatos desc).
4. Posta `seasonClosedMessage(...)` no grupo **dentro da transação** (gate dentro da trx, como o `RoundCandidatePickService`). Se o envio lançar, a transação dá rollback e nada muda.
5. Marca `closed_at = now()` e `is_active = false`; commit.
6. Responde 200 com `{ seasonId, closedAt, ranking }`.

Desligar `is_active` tira a season do `OpenRoundJob`, `CloseRoundJob`, `SyncScoresJob` e `MatchReminderJob` (todos filtram por `is_active=true`).

### Template `season_closed.ts`

```
🏆 FIM DE TEMPORADA — Brasileirão Série A 2026 🏆

👑 CAMPEÃO: Davi 🤴🏽
24 pts · 4 placares exatos
Levou no desempate! 🔥

🥈 Helvécio 🥶 — 24 pts (3 exatos)
🥉 Gualter 🫪 — 23 pts (2 exatos)

Classificação final:
4. Lennon 🤤 — 18 pts (2 exatos)
...
7. Bruno 🍆 — 13 pts (1 exato)

Temporada encerrada. Até 2027! 👋
```

- "Levou no desempate! 🔥" só quando 1º e 2º empatam em pontos.
- Usa os mesmos helpers de pluralização de `match_finished.ts` (`ptsLabel`, `exactScoresLabel`) — extrair pra um módulo comum se necessário.
- Com menos de 3 participantes, o pódio mostra só quem existe e o bloco "Classificação final" some.
- **Minha decisão — posições com empate total:** participantes com mesmos pontos **e** mesmos exatos dividem a posição (ranking de competição: 1, 2, 3, 4, 4, 6). Em 2026 isso acontece de verdade: Lennon e Marcelo (18 pts, 2 exatos) aparecem ambos como "4.". Dentro de um empate total, a ordem de exibição é alfabética (determinística). Medalhas seguem a posição: quem divide o 3º leva 🥉 junto; empate total no 1º → título dividido ("👑 CAMPEÕES: A e B"). Um helper puro compartilhado (`assignPositions(sortRanking(...))`) calcula as posições e é usado tanto pelo template quanto pelo `WrappedStats`.

---

## Parte 2 — Retrospectiva (Wrapped)

### Componentes

| Componente | Onde | Papel |
|---|---|---|
| `SeasonWrappedRepository` (ou métodos nos repos existentes) | `app/repositories/` | Uma query por season trazendo todos os palpites com match/round/user; scores com user |
| `buildWrappedStats()` | `app/services/season_wrapped_stats.ts` | **Função pura**: recebe palpites + matches + scores, devolve `WrappedStats` por participante. Testada unitariamente |
| `WrappedWriter` (port abstrata) | `app/integrations/ai/wrapped_writer.ts` | `write(stats): Promise<string>` |
| `GeminiWrappedWriter` | `app/integrations/ai/` | Impl real com o SDK oficial do Gemini (`@google/genai`) |
| `FakeWrappedWriter` | `tests/helpers/` | Devolve um texto fixo; usado via `container.swap` |
| `wrappedNumberGuard()` | `app/services/` | Função pura: valida que todo número do texto existe nos stats |
| `SeasonWrappedService` | `app/services/` | Orquestra: stats → writer → guarda → envio → marca enviado |
| Provider | `providers/` | Registra `GeminiWrappedWriter` quando há `GEMINI_API_KEY`; senão um writer "desligado" que lança erro explícito |

### Schema

Migration `0015_add_wrapped_sent_at_to_scores.ts`: `scores.wrapped_sent_at timestamptz NULL`. Não guarda texto (decisão do usuário) — só marca **que** já foi enviado, pra re-execução não duplicar.

### Fluxo — `POST /seasons/:id/wrapped` (admin)

Body opcional: `{ userId?: string, dryRun?: boolean }`.

Validações síncronas:
- season não encerrada (`closed_at` nulo) → **409**
- writer desligado (sem `GEMINI_API_KEY`) → **503**
- `dryRun` sem `userId` → **422**
- `dryRun=false` e WhatsApp não pronto → **503**

**`dryRun=true`** (síncrono): gera a retrospectiva de **um** participante, passa pela guarda e devolve `{ stats, message }` no corpo. Não envia, não marca. Serve pra validar o prompt com dado real em produção sem mandar nada a ninguém.

**Envio** (`dryRun` ausente/falso): responde **202** e processa em background (a geração com Opus leva dezenas de segundos por pessoa — não cabe num request síncrono). Para cada participante com score na season, `wrapped_sent_at` nulo e `whatsappTarget` não nulo (filtrado por `userId` se informado), **em sequência**:

1. calcula stats
2. `writer.write(stats)` → `string` (uma mensagem só)
3. guarda de números; se falhar, **gera de novo uma vez**; se falhar de novo, loga `error` com os números ofensores e **pula** o participante (não envia texto com número inventado)
4. envia **uma única mensagem** com `client.sendToUser(user.whatsappTarget, message)`
5. marca `scores.wrapped_sent_at = now()`

Falha em um participante é logada e não interrompe os demais. Re-chamar o endpoint envia só pra quem ficou pendente.

**Mensagem única (decisão do usuário):** a retrospectiva sai numa mensagem só, dividida em seções. Isso elimina o envio parcial: ou a pessoa recebe tudo e é marcada, ou o envio lança e ela continua pendente pra próxima chamada. (O Baileys não lança quando a entrega falha, então "enviado" é melhor esforço.)

**Minha decisão — concorrência:** enquanto um envio está em andamento, uma nova chamada (não-`dryRun`) recebe **409** (trava em memória no service; a API roda em processo único). Uso recomendado: primeiro `dryRun` com o seu `userId`, depois envio real só pra você (`userId`), depois o envio geral.

**Minha decisão:** endpoints HTTP só, sem ace commands. Em produção a API está no ar com o Baileys conectado, e um ace command abriria uma segunda sessão Baileys (quebra o pareamento).

### Estatísticas (`WrappedStats`)

Tudo calculado no código. "Período rastreado" = rounds da season que têm ao menos um palpite de alguém (exclui 22 e 23). Placar exato é `is_exact`; pontos já incluem multiplicador.

```ts
interface WrappedStats {
  season: {
    name: string               // "Brasileirão Série A 2026"
    year: number
    firstTrackedRound: number  // 14
    lastRound: number          // 38
    trackedRoundsCount: number // 23
    participantsCount: number
    championName: string       // "Davi" (ou nomes, se dividido)
    previousOrganizerName: 'Gualter'
  }
  participant: {
    name: string
    finalPosition: number
    isChampion: boolean
    totalPoints: number          // ano todo (inclui baseline)
    exactScoresTotal: number     // ano todo (inclui baseline)
    decidedByTiebreak: boolean   // empatou em pontos com um vizinho e o desempate (exatos) separou
    sharedPosition: boolean      // empate total: divide a posição com outro participante
  }
  tracked: {                     // só do período rastreado
    guessesCount: number
    roundsMissed: number         // rounds rastreados em que ele não palpitou
    points: number
    exactHits: number
    outcomeHits: number          // pontuou sem cravar
    zeroes: number
    longestZeroStreak: number    // rounds consecutivos em que palpitou e fez 0
    longestScoringStreak: number
    avgHoursBeforeKickoff: number // 1 casa decimal, de created_at
    mostRepeatedScore: { score: string; times: number } | null // "2x1"; null se nenhum repetiu
    betDistribution: { home: number; draw: number; away: number }
    avgGoalsGuessed: number       // 1 casa decimal
    highlights: Array<{           // até 3, priorizando only_scorer > exact > double_round
      round: number
      match: string               // "Coritiba 1x3 Palmeiras"
      guess: string               // "1x3"
      points: number
      kind: 'exact' | 'only_scorer' | 'double_round'
    }>
    lowlights: Array<{            // até 2: rounds em que todo mundo pontuou menos ele
      round: number; match: string; guess: string
    }>
  }
  realWorld: {                    // jogos da rodada no período rastreado
    outcomeDistribution: { home: number; draw: number; away: number }
    avgGoals: number
  }
  groupRanks: {                   // posição dele no grupo em cada stat (1 = maior valor)
    trackedPoints: number
    exactHits: number
    zeroes: number
    avgHoursBeforeKickoff: number // 1 = palpita mais cedo
  }
}
```

Campos vazios (`null`, arrays vazios, `0` em streaks) são enviados assim mesmo; o prompt manda não comentar o que veio vazio.

### Chamada ao Gemini (plano gratuito)

Decidido em 2026-12-16: o usuário não tem acesso pago à API do Claude; usa o **Google Gemini no plano gratuito** (chave do Google AI Studio, sem billing).

- SDK oficial `@google/genai`, versão com release ≥ 14 dias (régua do projeto), **pinada exata**. Confirmar a API do SDK na documentação oficial na hora do plano — não assumir de memória.
- Modelo: o Flash mais recente disponível no plano gratuito, confirmado no painel de limites do AI Studio na hora do plano; nome do modelo em config (env `GEMINI_MODEL` com default), pra trocar sem deploy de código.
- **Structured output** (`responseMimeType: "application/json"` + `responseSchema`): `{ message: string }`. O código valida que não veio vazio e que tem no máximo ~3500 caracteres (acima disso, trata como reprovação da guarda e gera de novo uma vez).
- **Filtros de segurança do Gemini:** o humor ácido e o duplo sentido com o emoji podem ser bloqueados. Configurar os `safetySettings` no limiar menos restritivo que o plano permitir; resposta bloqueada (`finishReason` de segurança ou sem texto) é tratada como falha do participante (loga e pula; fica pendente pra próxima chamada).
- **Limites do plano gratuito** (baixos e variáveis — fontes falavam de ~20 a ~1.500 requisições/dia no Flash): o envio é sequencial; um 429 encerra o lote atual (loga e para), e quem não recebeu fica pendente pra próxima chamada do endpoint. Testar com `dryRun` num dia e enviar no outro se o limite diário for apertado.
- Env: `GEMINI_API_KEY` (opcional) e `GEMINI_MODEL` (opcional, com default) em `start/env.ts`. Em produção vão no `.env` da VM / secrets do deploy (atualizar `docs/runbooks/github-secrets.md` se o deploy injeta env).
- Privacidade: no plano gratuito o Google pode usar o conteúdo pra melhorar produtos e com revisão humana. O usuário **aceitou enviar nomes e emojis** (são só primeiro nome + emoji) junto com as estatísticas. Nunca telefone, lid ou ID.

### Guarda de números (`wrappedNumberGuard`)

Extrai todo número inteiro ou decimal do texto gerado (incluindo os de placares como "2x1") e confere se cada um aparece em algum lugar do JSON de stats (incluindo dentro de strings como `"2x1"` e `"Coritiba 1x3 Palmeiras"`), mais `{2026, 2027}`. Qualquer número fora do conjunto reprova. Não pega comparação inventada sem número, mas barra percentual, média e contagem inventados — os casos mais prováveis.

### Prompt (para validação do usuário)

**System:**

```
Você escreve a "Retrospectiva Palpites" de um participante de um bolão do Brasileirão entre amigos, que é enviada no privado dele pelo WhatsApp — no espírito do Spotify Wrapped.

Você recebe um JSON com as estatísticas do participante. Escreva a retrospectiva seguindo estas regras.

DADOS
- Use somente números e fatos que estão no JSON. Não calcule nada novo, não arredonde de outro jeito, não crie percentuais, médias, rankings ou comparações que não estejam lá.
- Se um campo vier vazio, nulo ou zerado (por exemplo, sem destaques ou sem placar repetido), simplesmente não fale dele.
- Os campos de "tracked" cobrem só da rodada firstTrackedRound em diante. totalPoints, exactScoresTotal e finalPosition valem para o ano todo. Não misture os dois.
- Em highlights, o campo kind diz por que aquele jogo virou destaque: only_scorer = ele foi o único do grupo a pontuar naquele jogo; exact = cravou o placar exato; double_round = pontuou numa rodada dobrada, em que os pontos valem em dobro. Use o kind pra contar a história do destaque.
- Em lowlights estão os jogos em que todo mundo do grupo pontuou, menos ele.
- Nunca escreva no texto os nomes dos campos do JSON (como highlights, lowlights, kind, tracked ou groupRanks); fale do que eles significam.
- Não cite outros participantes pelo nome, exceto o campeão (championName) e o previousOrganizerName na abertura.

TOM
- Zoeira de grupo de amigos: humor ácido, descontraído e sem papas na língua, com estatística de verdade. Pode zoar pesado os palpites, o desempenho no bolão e o emoji que o participante escolheu. Nada de piada engessada ou de tiozão.
- O limite é o preconceito: nunca faça piada com origem, região, sotaque, raça, religião, gênero, orientação sexual, classe social, idade, deficiência, aparência ou corpo. Sem palavrão. Duplo sentido é liberado só na piada com o emoji do participante, sem ser explícito.
- Para quem foi mal, a zoeira é carinhosa e termina pra cima. Para o campeão, celebre de verdade. Se a posição foi decidida no desempate (decidedByTiebreak), explore isso. Se ele divide a posição com alguém (sharedPosition), diga que terminou empatado naquela posição, sem dizer com quem.

FORMATO
- Português do Brasil, formatação do WhatsApp (*negrito*, _itálico_), emojis com moderação.
- Revise a ortografia antes de responder.
- Uma única mensagem de no máximo uns 3000 caracteres, dividida em seções curtas, cada uma começando com um título em *negrito* com emoji e separadas por uma linha em branco, nesta ordem:
  1. Abertura: "Sua Retrospectiva Palpites {year}" com o nome do participante, e o aviso de que os dados começam na rodada firstTrackedRound — antes disso o bolão era tocado na mão pelo previousOrganizerName, com uma piada leve sobre ele esquecer de abrir as rodadas. (Se o participante for o próprio previousOrganizerName, faça a piada com ele mesmo, no mesmo tom carinhoso.)
  2. Os números do ano: posição final, pontos, placares exatos e o resumo do período rastreado.
  3. Estilo de palpite: placar de estimação e perfil (mandante/empate/visitante, gols), comparando com o mundo real.
  4. Momentos de glória e de vergonha (highlights e lowlights).
  5. Como ele se saiu no grupo (groupRanks).
  6. Encerramento: um "título" engraçado pro ano dele e uma despedida até 2027.
```

**User:** o JSON `WrappedStats` do participante, serializado.

### Testes

- Unit: `buildWrappedStats` (streaks, highlights `only_scorer`, rounds sem palpite de ninguém fora do período, `created_at` → horas, empates no `groupRanks`); `wrappedNumberGuard` (aceita números dos stats, reprova percentual inventado, aceita placar "2x1"); `seasonClosedMessage` (desempate, título dividido, < 3 participantes).
- Functional: `POST /seasons/:id/close` (200, 409 já encerrada, 409 round aberto, 503 WhatsApp off, rollback quando `sendToGroup` lança, `is_active=false`); `POST /seasons/:id/wrapped` (409 não encerrada, 503 sem writer, dryRun devolve a mensagem sem enviar/marcar, envio marca `wrapped_sent_at`, re-chamada não reenvia, guarda reprovando duas vezes pula sem enviar, falha num user não para os outros). Usa `FakeWhatsAppClient` e `FakeWrappedWriter`.
- Nenhum teste chama a API real do Gemini.

## Ordem de entrega

1. **Parte 1 — Encerramento da temporada** (migration `closed_at`, `SeasonCloserService`, template, endpoint). Não depende de nada externo; vira o Plano 11.1.
2. **Parte 2 — Retrospectiva.** Provedor: **Google Gemini, plano gratuito** (decidido em 2026-12-16). Depende de o usuário criar a chave no Google AI Studio. Se o plano gratuito não servir (limite ou filtro de segurança bloqueando demais), a abordagem A é o plano B natural, reaproveitando `buildWrappedStats` e a guarda. Vira o Plano 11.2.

Observação interna (não vai pro prompt nem pro participante): as rodadas 22 e 23 não têm palpite porque o bot estava fora do ar; o usuário confirmou que ninguém palpitou nelas. Elas ficam fora do período rastreado e não aparecem na retrospectiva.

## Deixado pro builder

- Nomes exatos de arquivos/classes/métodos de repositório, mantendo as convenções do `apps/api/CLAUDE.md`.
- Como o background do envio é disparado (promise solta com `catch` logado é suficiente; nada de fila).
- Se o processamento em background espera alguns segundos entre um participante e outro.
- Presenter da resposta do `close` e do `dryRun`.
- Detalhes do JSON schema do structured output.
